import { dataIsoValida } from "@/lib/disponibilidade/services/horario.utils";
import { ofertasDoIntervalo } from "@/lib/comercial/oferta-intervalo";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db/postgres";
import { codigoEmpresaDoPedido, escopoCotacaoPublica } from "@/lib/comercial/cotacao-publica";
import { apiErrorResponse } from "@/lib/http/api-response";
import { limitarPublico } from "@/lib/http/limite-publico";
import { pacotesDaOfertaPublica, precoMinimo, precosPublicosDeHoje } from "@/lib/comercial/oferta-publica";
import { lerRegrasPagamento } from "@/lib/comercial/regras-pagamento";
import { lerRegrasDisponibilidadePacote } from "@/lib/comercial/disponibilidade-pacote-publica";
import { pacoteExtraDaDona } from "@/lib/comercial/pacotes-v1";
import { convidadosDaConsulta, pacoteComporta } from "@/lib/fechamentos/convidados-consulta";
import { horariosEfetivosDaData } from "@/lib/disponibilidade/horarios-efetivos";
import { pacotesElegiveisDoSalao } from "@/lib/agenda/salao-pacotes";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** Agenda do cliente (28/12/2026): teto de horários com preço numa consulta (cada um é uma leitura no banco). */
const MAX_HORARIOS_COM_PRECO = 12;

/**
 * Horários da data pedidos em `configuracoes=id,id` (sem repetir): lista vazia sem o parâmetro, null quando inválido.
 * Exige data e convidados: sem os dois não há preço do dia. Só confere o texto; roda depois do limite de acessos (regra das rotas públicas) e antes de resolver a empresa.
 */
function horariosPedidos(parametros: URLSearchParams): string[] | null {
  const lista = parametros.get("configuracoes");
  if (lista === null) return [];
  const ids = [...new Set(lista.toLowerCase().split(","))];
  const data = parametros.get("data");
  if (!data || !dataIsoValida(data) || !convidadosDaConsulta(parametros.get("convidados"))) return null;
  return ids.length <= MAX_HORARIOS_COM_PRECO && ids.every((id) => UUID.test(id)) ? ids : null;
}

export const GET = rota("/api/fechamentos/pacotes", async function GET(request: NextRequest) {
  const limite = await limitarPublico(request, "LEITURA");
  if (limite) return limite;
  const configuracoes = horariosPedidos(request.nextUrl.searchParams);
  if (!configuracoes) return NextResponse.json({ ok: false, erro: "Horários inválidos.", codigo: "PARAMETROS_INVALIDOS" }, { status: 400 });
  // S-C: com convidados, cada pacote diz se comporta; a lista não é filtrada (o cliente precisa do "ver mesmo assim").
  const convidados = convidadosDaConsulta(request.nextUrl.searchParams.get("convidados"));
  if (convidados === null) {
    return NextResponse.json(
      { ok: false, erro: "Informe a quantidade de convidados com um número inteiro de 1 a 1000.", codigo: "PARAMETROS_INVALIDOS" },
      { status: 400 },
    );
  }
  // S-D (D5.3/R-D2): com o salão de preferência, cada pacote diz se é do salão (mesmo universo da contratação), sem filtrar.
  const salao = request.nextUrl.searchParams.get("salao");
  if (salao !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(salao)) {
    return NextResponse.json({ ok: false, erro: "Salão inválido.", codigo: "PARAMETROS_INVALIDOS" }, { status: 400 });
  }
  const data = request.nextUrl.searchParams.get("data");
  if (data !== null && !dataIsoValida(data)) return NextResponse.json({ erro: "Data inválida" }, { status: 400 });
  const configuracao = request.nextUrl.searchParams.get("configuracaoId");
  if (configuracao !== null && !UUID.test(configuracao))
    return NextResponse.json({ erro: "Período inválido." }, { status: 400 });
  try {
    const escopo = await escopoCotacaoPublica(db, codigoEmpresaDoPedido(request.nextUrl));
    const doSalao = salao ? new Set(await pacotesElegiveisDoSalao(db(), escopo.empresaId, salao.toLowerCase())) : null;
    const enderecoDaEmpresa = codigoEmpresaDoPedido(request.nextUrl) !== null;
    // "A partir de" e catálogo efetivo do endereço (endereço atual: os sete V1 e os extras da dona, F2; /b/<código>: todos
    // os contratáveis da empresa): os mesmos da faixa do salão combinado (E2b, lib/comercial/oferta-publica).
    const precos = await precosPublicosDeHoje(db(), escopo.empresaId);
    const ofertas = data ? await ofertasDoIntervalo(db(), escopo.empresaId, !enderecoDaEmpresa, data, data, undefined, false, configuracao ?? undefined, convidados ?? undefined) : null;
    // Agenda do cliente: preço de cada pacote em cada horário pedido, pelo mesmo cálculo do cartão (`precoData`). Só vale
    // o horário que a agenda do endereço usa na data E que aparece nas regras do próprio pacote: um id de outro buffet, ou
    // o global já substituído pelos horários do buffet, volta sem preço e sem consulta.
    const naAgenda = data && configuracoes.length ? await horariosEfetivosDaData(db(), { empresaId: escopo.empresaId, estabelecimentoId: escopo.estabelecimentoId }, data) : null;
    const usaHorario = (o: NonNullable<typeof ofertas>[number] | undefined, id: string) => Boolean(naAgenda?.has(id) && o?.disponibilidade.some((regra) => regra.configuracaoId?.toLowerCase() === id));
    const precosPorHorario = new Map<string, Awaited<ReturnType<typeof ofertasDoIntervalo>>>();
    if (data) for (const id of configuracoes) if (ofertas?.some((o) => usaHorario(o, id)))
      precosPorHorario.set(id, await ofertasDoIntervalo(db(), escopo.empresaId, !enderecoDaEmpresa, data, data, undefined, false, id, convidados));
    const pacotes = [];
    for (const pacote of await pacotesDaOfertaPublica(db(), escopo.empresaId, enderecoDaEmpresa, Boolean(data))) {
      const oferta = ofertas?.find(o => o.codigo === pacote.codigo);
      pacotes.push({
        ...(configuracao && oferta ? { precoData: oferta.precoData, precoNoMinimo: oferta.precoNoMinimo ?? null } : {}),
        ...(configuracoes.length ? { precosPorHorario: Object.fromEntries(configuracoes.map((id) =>
          [id, usaHorario(oferta, id) ? precosPorHorario.get(id)?.find(o => o.codigo === pacote.codigo)?.precoData ?? null : null])) } : {}),
        codigo: pacote.codigo, nome: pacote.nome, descricao: pacote.descricao,
        duracaoMinutos: pacote.duracaoMinutos, convidadosMinimos: pacote.convidadosMinimos,
        convidadosMaximos: pacote.convidadosMaximos,
        precoMinimo: precoMinimo(precos.filter((p) => p.pacoteId === pacote.id)),
        ...(convidados ? { comporta: pacoteComporta(pacote, convidados) } : {}),
        ...(doSalao ? { noSalao: doSalao.has(pacote.id) } : {}),
        // Com data, ambos os endereços recebem as regras comerciais do intervalo. Sem data, o extra da dona (F2) recebe as
        // regras dele como em /b: a tela não tem regra fixa da Kidmais para ele.
        ...(ofertas ? { disponibilidade: oferta?.disponibilidade ?? [] } : enderecoDaEmpresa || pacoteExtraDaDona(pacote.codigo) ? { disponibilidade: await lerRegrasDisponibilidadePacote(db(), pacote.id) } : {}),
      });
    }
    // Regras de pagamento da empresa do endereço (077); null = antes da 077 (a tela usa o legado, como o servidor).
    const pagamento = await lerRegrasPagamento(db(), escopo.empresaId).catch(() => null);
    return NextResponse.json({ pacotes, pagamento }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiErrorResponse(error); }
});
