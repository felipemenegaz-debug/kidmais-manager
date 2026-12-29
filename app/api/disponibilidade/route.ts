import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import type { HorarioCandidatoPublico } from "@/lib/disponibilidade/services/models";
import { aplicarOferta, ofertasDoIntervalo } from "@/lib/comercial/oferta-intervalo";
import { NextRequest, NextResponse } from "next/server";
import {
  consultarDisponibilidadeData,
  consultarDisponibilidadePeriodo,
  duracaoAceita,
  isAvailabilityServiceError,
} from "@/lib/disponibilidade/services";
import { escopoPublico } from "@/lib/disponibilidade/escopo";
import { codigoEmpresaDoPedido, escopoCotacaoPublica } from "@/lib/comercial/cotacao-publica";
import type { DbExecutor, DbQueryResult } from "@/lib/db/contracts";
import { db } from "@/lib/db/postgres";
import { SONDAGEM_AGENDA_UNIDADES } from "@/lib/db/sondagens-catalogo";
import { carregarEmpresasAtivasPor, limitarPublico as limitarPublicoGeral } from "@/lib/http/limite-publico";
import { convidadosDaConsulta } from "@/lib/fechamentos/convidados-consulta";
import { combinadosPublicos } from "@/lib/agenda/combinados-publicos";
import { descontosPublicosDaEmpresa } from "@/lib/comercial/descontos-dia-publico";
import { descontosDaDonaNoPainel } from "@/lib/comercial/descontos-dia";
import { promocoesPublicasDaEmpresa } from "@/lib/comercial/promocoes-pacote-db";
import { formaSomaDia, lerRegrasPagamento, REGRAS_LEGADAS } from "@/lib/comercial/regras-pagamento";
import { lerConfigLegada } from "@/lib/disponibilidade/config-legada-armazem";
import { consultaCancelada, limiteDaDisponibilidade, type PedidoLimitado } from "@/lib/disponibilidade/limite-consultas";
import type { MOTIVOS_RECUSA_DISPONIBILIDADE } from "@/lib/log/eventos";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Apenas sondagens de catálogo sem parâmetros, repetidas na resolução do escopo público ou na agenda. A da 062 é a
// sondagem única 062+139 de escopo.ts (U2r, 01/12/2026), reconhecida pelo texto exato.
const consultasDeCatalogo = [
  /^SELECT to_regprocedure\('public\.kidmais094_conflito_ocupacao\([^']+\)'\) IS NOT NULL AS ok$/,
  /^SELECT \(SELECT count\(\*\)::int FROM \(VALUES .* AS e\(nome, h\) JOIN pg_proc[\s\S]* AS marcador114$/,
  /^SELECT to_regclass\('public\.assinatura_contratacoes'\) IS NOT NULL\s+AND to_regclass\('public\.assinatura_isencoes'\) IS NOT NULL\s+AND to_regclass\('public\.assinatura_fundadores'\) IS NOT NULL AS instalado074$/,
];

// Toda consulta do GET passa pelo limite compartilhado do processo (lib/disponibilidade/limite-consultas.ts): no
// máximo 4 em voo somando todos os pedidos, inclusive a carga de empresas do limite público.
const pedidosAdmitidos = new WeakMap<object, PedidoLimitado>();

// Recusas sem erro que viram 5xx (fila cheia, pedido cancelado): uma linha de motivo fixo por resposta, sem dado do pedido.
// O motivo é da enumeração declarada em lib/log/eventos.ts; status e código saem em chaves próprias.
function registrarRecusa(motivo: (typeof MOTIVOS_RECUSA_DISPONIBILIDADE)[number], status: number, codigo?: string) {
  registrar("[Kidmais Disponibilidade API]", "recusa", codigo ? { motivo, status, codigo } : { motivo, status }, "erro");
}

function disponibilidadeOcupada() {
  registrarRecusa("fila cheia", 503, "DISPONIBILIDADE_OCUPADA");
  return NextResponse.json(
    { ok: false, erro: "Muitas pessoas estão consultando a agenda agora. Tente novamente em alguns segundos.", codigo: "DISPONIBILIDADE_OCUPADA" },
    { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } },
  );
}

function erroDaConsulta() {
  return NextResponse.json(
    {
      ok: false,
      erro: "Não foi possível consultar a disponibilidade agora. Tente novamente.",
      codigo: "ERRO_CONSULTA_DISPONIBILIDADE",
    },
    { status: 500 },
  );
}

/**
 * Limite público com a admissão ANTES dele: com o registro de empresas frio, o limite público carrega as empresas
 * ativas pelo banco; aqui essa carga sai pelo limite de consultas, na reserva do pedido que a disparou. Pedido já
 * abortado = nenhuma consulta; fila cheia = 503 sem consultar nada. O executor só é criado quando a carga é pedida e
 * dentro dela (sem DATABASE_URL, a carga falha como antes e o código segue desconhecido). A reserva fica para o GET;
 * em 429 ou erro, é devolvida aqui.
 *
 * A carga NÃO é cancelável (decisão de Felipe, 08/12/2026, r5): é UMA para todos os pedidos que a esperam, de qualquer
 * rota pública (lib/http/empresas-publicas.ts), um SELECT pequeno no máximo a cada 30 s e sempre pelo limite de 4. Se o
 * cliente que a disparou desistir, ela roda mesmo assim e serve aos outros e aos próximos. O pedido que a disparou espera
 * o fim dela antes de seguir para o GET, então a reserva dele (que a carga usa) só é encerrada depois. Cada tentativa de
 * cancelar parte da carga abria um caso novo (r2 a r4 do Astra); o custo aceito é essa consulta única.
 */
async function limitarPublico(request: NextRequest, grupo: "LEITURA") {
  if (request.signal?.aborted) {
    registrarRecusa("pedido cancelado antes da admissão", 500);
    return erroDaConsulta();
  }
  const pedido = limiteDaDisponibilidade.entrarPedido();
  if (!pedido) return disponibilidadeOcupada();
  try {
    // async: db() que lança (sem DATABASE_URL) vira carga falha no registro, nunca exceção fora do try.
    const resposta = await limitarPublicoGeral(request, grupo, async (limite) =>
      carregarEmpresasAtivasPor(pedido.executor(db()), limite),
    );
    if (resposta) pedido.encerrar();
    else pedidosAdmitidos.set(request, pedido);
    return resposta;
  } catch (erro) {
    pedido.encerrar();
    throw erro;
  }
}

function conexaoDaConsulta(pedido: PedidoLimitado, signal?: AbortSignal): () => DbExecutor {
  const executor = pedido.executor(db(), signal);
  const catalogo = new Map<string, Promise<DbQueryResult<object>>>();
  const leitura: DbExecutor = {
    query<Row extends object>(sql: string, params?: readonly unknown[]) {
      if (params?.length || (sql !== SONDAGEM_AGENDA_UNIDADES && !consultasDeCatalogo.some(padrao => padrao.test(sql)))) {
        return executor.query<Row>(sql, params);
      }
      const lida = catalogo.get(sql);
      if (lida) return lida as Promise<DbQueryResult<Row>>;
      const consulta = executor.query<Row>(sql, params);
      catalogo.set(sql, consulta);
      return consulta;
    },
  };
  return () => leitura;
}

type ComercialLegado = {
  pacoteOverrides?: Array<{
    data: string;
    horario: "almoco" | "noite";
    pacote: string;
    status: "liberado" | "consulta" | "excecao" | "bloqueado";
    motivo?: string;
  }>;
  descontos?: Array<{
    data: string;
    horario: "almoco" | "noite";
    pacote: string;
    percentual: number;
    titulo?: string;
  }>;
};

async function lerComercialPublico(conexao: DbExecutor) {
  // 128: banco quando a linha existe; senão o arquivo do disco (até a cópia). Arquivo ausente ou ilegível já vira listas
  // vazias dentro de lerConfigLegada; erro do banco NÃO vira vazio: sobe para o GET, que responde erro em vez de uma
  // agenda sem as regras comerciais.
  const parsed = (await lerConfigLegada(conexao)) as ComercialLegado;

  return {
    // Motivos/observações internas não saem pela API pública.
    pacoteOverrides: (parsed.pacoteOverrides ?? []).map((item) => ({
      data: item.data,
      horario: item.horario,
      pacote: item.pacote,
      status: item.status,
    })),
    descontos: (parsed.descontos ?? []).map((item) => ({
      data: item.data,
      horario: item.horario,
      pacote: item.pacote,
      percentual: item.percentual,
      titulo: item.titulo,
    })),
  };
}

export const GET = rota("/api/disponibilidade", async function GET(request: NextRequest) {
  const limite = await limitarPublico(request, "LEITURA");
  if (limite) return limite;
  // Reservado no limitarPublico local acima. Sem reserva (não deveria acontecer), recusa como fila cheia.
  const pedido = pedidosAdmitidos.get(request);
  pedidosAdmitidos.delete(request);
  if (!pedido) return disponibilidadeOcupada();
  try {
    const { searchParams } = new URL(request.url);
    const data = searchParams.get("data")?.trim();
    const inicio = searchParams.get("inicio")?.trim();
    const fim = searchParams.get("fim")?.trim();
    // S-C: convidados opcionais (1..1000); ausente = resposta de antes; inválido = 400.
    const convidados = convidadosDaConsulta(searchParams.get("convidados"));
    if (convidados === null) {
      return NextResponse.json(
        { ok: false, erro: "Informe a quantidade de convidados com um número inteiro de 1 a 1000.", codigo: "PARAMETROS_INVALIDOS" },
        { status: 400 },
      );
    }
    const db = conexaoDaConsulta(pedido, request.signal);
    // 2c-2: duração da festa (minutos) para os inícios do horário livre; sem ela, 4 horas.
    // E2b: o combinado conta como opção só com combinadosPublicos; desligado, as opções de antes (sem o campo).
    const saloesLivres = new Map<HorarioCandidatoPublico, string[]>();
    const opcoes = {
      duracaoMinutos: duracaoAceita(searchParams.get("duracao")), ...(convidados ? { convidados, saloesLivres } : {}),
      ...((await combinadosPublicos(db())) ? { incluirCombinados: true } : {}),
      executorComSondagensReutilizadas: db(),
    };
    // Endereço da empresa (/b/<código>): mesma regra da cotação pública; sem código, só a configuração do servidor.
    const codigo = codigoEmpresaDoPedido(request.nextUrl);
    const escopo = codigo === null
      ? await escopoPublico(db)
      : await escopoCotacaoPublica(db, codigo).then(({ empresaId, estabelecimentoId }) => ({ empresaId, estabelecimentoId }));

    const [resultado, comercial] = await Promise.all([
      data
        ? consultarDisponibilidadeData(data, undefined, undefined, escopo, opcoes)
        : inicio && fim
          ? consultarDisponibilidadePeriodo(inicio, fim, undefined, undefined, escopo, opcoes)
          : Promise.reject(
              new Error(
                "Informe data=YYYY-MM-DD ou inicio=YYYY-MM-DD&fim=YYYY-MM-DD.",
              ),
            ),
      // Ajustes do arquivo legado são da instalação (endereço atual); nunca aparecem no endereço de outra empresa.
      // D4: no endereço da empresa, os descontos por dia vêm das regras dela (as mesmas que a cotação aplica).
      // Endereço atual (Kidmais, 18/11/2026): também as regras da empresa dona da agenda, com a chave no id V1 que a tela
      // usa (e os extras da dona pelo código, F2). Com o campo, a tela ignora o 15% fixo e os descontos de data do arquivo; sem
      // empresa no escopo, sem o campo, e a tela segue pelo caminho antigo.
      // Fase 2 (154): as promoções de pacote da empresa vão junto (`promocoes`, só quando há alguma), nos dois endereços;
      // a tela soma ao desconto do dia como a cotação faz.
      // `pixAvista` (29/12/2026): o desconto do Pix à vista que o servidor cobra (sem a 077, o legado), para o selo do
      // cliente. Só com convidados (a agenda do cliente): as outras telas não usam e não pagam as duas leituras.
      Promise.all([
        codigo === null
          ? Promise.all([lerComercialPublico(db()), escopo.empresaId ? descontosPublicosDaEmpresa(db(), escopo.empresaId) : Promise.resolve(null)])
              .then(([legado, descontosEmpresa]) => ({ ...legado, ...(descontosEmpresa ? { descontosEmpresa: descontosDaDonaNoPainel(descontosEmpresa) } : {}) }))
          : (escopo.empresaId ? descontosPublicosDaEmpresa(db(), escopo.empresaId) : Promise.resolve(null)).then((descontosEmpresa) => ({
              pacoteOverrides: [], descontos: [], ...(descontosEmpresa ? { descontosEmpresa } : {}),
            })),
        promocoesPublicasDaEmpresa(db(), escopo.empresaId),
        convidados && escopo.empresaId ? lerRegrasPagamento(db(), escopo.empresaId).then((regras) => regras ?? REGRAS_LEGADAS) : Promise.resolve(null),
      ]).then(([base, promocoes, pagamento]) => ({ ...base, ...(promocoes ? { promocoes } : {}),
        ...(pagamento && pagamento.pixAvistaPercentual > 0 ? { pixAvista: { percentual: pagamento.pixAvistaPercentual, somaDia: formaSomaDia(pagamento, "PIX_AVISTA") } } : {}) })),
    ]);

    const ofertas = convidados && escopo.empresaId && (data || (inicio && fim))
      ? await ofertasDoIntervalo(db(), escopo.empresaId, codigo === null, data || inicio!, data || fim!, convidados, saloesLivres.size > 0)
      : [];
    const dias = convidados
      ? Array.isArray(resultado)
        ? resultado.map(dia => aplicarOferta(dia, ofertas, codigo === null, convidados, saloesLivres))
        : aplicarOferta(resultado, ofertas, codigo === null, convidados, saloesLivres)
      : resultado;
    return NextResponse.json(
      { ok: true, data: dias, comercial },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isAvailabilityServiceError(error)) {
      registrarFalhaDeServico("[Kidmais Disponibilidade API]", error, error.httpStatus);
      return NextResponse.json(
        {
          ok: false,
          erro: error.message,
          codigo: error.code,
          detalhes: error.details ?? null,
        },
        { status: error.httpStatus },
      );
    }

    if (error instanceof Error && error.message.startsWith("Informe data=")) {
      return NextResponse.json(
        {
          ok: false,
          erro: error.message,
          codigo: "PARAMETROS_INVALIDOS",
        },
        { status: 400 },
      );
    }

    // Pedido cancelado pelo cliente: ninguém lê esta resposta; não é erro, só a recusa limitada com motivo fixo.
    if (consultaCancelada(error)) registrarRecusa("consulta cancelada pelo cliente", 500);
    else registrar("[Kidmais Disponibilidade API]", "erro não tratado", { erro: error }, "erro");
    return erroDaConsulta();
  } finally {
    // Depois da 1ª falha do Promise.all, os ramos pendentes não iniciam consultas novas; a vaga do pedido volta quando
    // as consultas já iniciadas terminarem.
    pedido.encerrar();
  }
});
