import type { DbExecutor } from "../db/contracts.ts";
import { registrarAuditoria } from "../clientes/repositories/auditoria.repository.ts";
import { auditoriaActor, type ClienteServiceContext } from "../clientes/services/context.ts";
import { primeiroNome } from "./formato.ts";
import { lembreteInstalado } from "./lembrete.ts";
import { withTransacaoLeitura } from "../db/postgres.ts";
import { consultarSessao } from "../autenticacao/service.ts";
import { executarNoTenantLeitura } from "../saas/provar-tenant.ts";
import { anotarEmpresa } from "../log/contexto.ts";

/**
 * Fidelidade 3b (160), painel: a ficha do cliente mostra as autorizações do lembrete de aniversário do grupo de cadastro
 * inteiro (mescla incluída, crianças inativas ou sem data também) e registra o pedido da família para parar (G-4: o
 * mesmo acesso de quem edita o cliente, na transação do tenant comprovado, com auditoria na mesma transação).
 * Nada aqui usa a autorização para contato (J-1).
 */
export type MotivoEncerramentoLembrete = "FAMILIA" | "EQUIPE_A_PEDIDO" | "VINCULO_ROMPIDO" | "DATA_APAGADA";
export type LembreteDoCliente = {
  id: string;
  crianca: string;
  autorizadaEm: string;
  encerradaEm: string | null;
  motivo: MotivoEncerramentoLembrete | null;
};
export type LembretesDoCliente = { instalado: boolean; lembretes: LembreteDoCliente[] };

type Linha = { id: string; nome: string | null; autorizada_em: Date; encerrada_em: Date | null; motivo_encerramento: MotivoEncerramentoLembrete | null };

const DO_GRUPO = `public.kidmais160_principal_final($1::uuid, l.cliente_id) = public.kidmais160_principal_final($1::uuid, $2::uuid)
               OR public.kidmais160_principal_final($1::uuid, l.aniversariante_cliente_id) = public.kidmais160_principal_final($1::uuid, $2::uuid)`;

async function clienteDaEmpresa(tx: DbExecutor, empresaId: string, clienteId: string) {
  return (await tx.query("SELECT 1 FROM clientes WHERE id = $1::uuid AND empresa_id = $2::uuid", [clienteId, empresaId])).rowCount === 1;
}

/**
 * IDs do grupo de cadastro do cliente (o principal final e todos os mesclados que chegam nele), resolvidos uma vez e sem
 * travas: a leitura da ficha não espera por edições de outros cadastros. As travas de prova ficam no encerramento.
 * Mesmo resultado de kidmais160_principal_final: cadeia só dentro da empresa, ciclo ou elo quebrado = grupo vazio.
 */
const GRUPO = `WITH RECURSIVE sobe(id, status, prox, n, caminho) AS (
    SELECT c.id, c.status, c.cliente_principal_id, 0, ARRAY[c.id] FROM clientes c WHERE c.id = $2::uuid AND c.empresa_id = $1::uuid
    UNION ALL
    -- Astra r3: sem teto de vínculos (como kidmais160_principal_final); o ciclo para pelo caminho e deixa o grupo vazio.
    SELECT c.id, c.status, c.cliente_principal_id, s.n + 1, s.caminho || c.id FROM sobe s
      JOIN clientes c ON c.id = s.prox AND c.empresa_id = $1::uuid
     WHERE s.status = 'MESCLADO' AND NOT c.id = ANY (s.caminho)
  ), principal AS (
    SELECT id FROM sobe WHERE status IS DISTINCT FROM 'MESCLADO' ORDER BY n LIMIT 1
  ), desce(id, caminho) AS (
    SELECT id, ARRAY[id] FROM principal
    UNION ALL
    SELECT c.id, d.caminho || c.id FROM desce d JOIN clientes c ON c.cliente_principal_id = d.id AND c.empresa_id = $1::uuid AND c.status = 'MESCLADO'
     WHERE NOT c.id = ANY (d.caminho)
  ), grupo AS (SELECT array_agg(DISTINCT id) AS ids FROM desce)`;

const SELECAO = `SELECT l.id::text, CASE WHEN ca.id IS NOT NULL THEN a.nome END AS nome, l.autorizada_em, l.encerrada_em, l.motivo_encerramento
       FROM grupo g
       JOIN aniversario_lembrete_autorizacoes l
         ON l.empresa_id = $1::uuid AND (l.cliente_id = ANY (g.ids) OR l.aniversariante_cliente_id = ANY (g.ids))
       LEFT JOIN aniversariantes a ON a.id = l.aniversariante_id
       -- o nome atual só aparece enquanto o cadastro da criança for desta empresa; senão, rótulo neutro
       LEFT JOIN clientes ca ON ca.id = a.cliente_id AND ca.empresa_id = $1::uuid`;

/** Encerradas mostradas na ficha (histórico); as abertas aparecem todas, para a equipe poder registrar cada pedido. */
const HISTORICO_ENCERRADAS = 50;

/**
 * GET da ficha (Astra r3): transação de leitura, sessão conferida no mesmo instantâneo e tenant provado sem travas
 * (não espera edição de outro cliente do buffet). As travas de prova ficam no POST (registrarPedidoParar).
 */
export async function lerLembretesDaFicha(token: string, empresaSolicitada: string | null, clienteId: string): Promise<LembretesDoCliente | null> {
  return withTransacaoLeitura(async (tx) => {
    const sessao = await consultarSessao(token, tx);
    return executarNoTenantLeitura(tx, sessao, empresaSolicitada, (t, tenant) => {
      anotarEmpresa(tenant.empresaComprovada); // Astra r5: a empresa no log de requisição lenta, como executarNoTenant
      return lerLembretesDoCliente(t, tenant.empresaComprovada, clienteId);
    });
  });
}

/** Null = cliente fora da empresa comprovada (404 igual a inexistente). Sem a 160, lista vazia e instalado=false. */
export async function lerLembretesDoCliente(tx: DbExecutor, empresaId: string, clienteId: string): Promise<LembretesDoCliente | null> {
  if (!(await clienteDaEmpresa(tx, empresaId, clienteId))) return null;
  if (!(await lembreteInstalado(tx))) return { instalado: false, lembretes: [] };
  const linhas = (await tx.query<Linha>(
    `${GRUPO}
     SELECT * FROM ((${SELECAO} WHERE l.encerrada_em IS NULL ORDER BY l.autorizada_em DESC, l.id)
     UNION ALL
     (${SELECAO} WHERE l.encerrada_em IS NOT NULL ORDER BY l.encerrada_em DESC, l.id LIMIT ${HISTORICO_ENCERRADAS})) x
      ORDER BY (x.encerrada_em IS NULL) DESC, COALESCE(x.encerrada_em, x.autorizada_em) DESC, x.id`,
    [empresaId, clienteId],
  )).rows;
  return {
    instalado: true,
    lembretes: linhas.map((l) => ({
      id: l.id,
      crianca: primeiroNome(l.nome) || "Criança",
      autorizadaEm: new Date(l.autorizada_em).toISOString(),
      encerradaEm: l.encerrada_em ? new Date(l.encerrada_em).toISOString() : null,
      motivo: l.motivo_encerramento,
    })),
  };
}

export type ResultadoPedidoParar = "OK" | "NAO_ENCONTRADO" | "JA_ENCERRADO" | "INDISPONIVEL";

/** Registra o pedido da família feito à equipe. A autorização tem de estar aberta e ser do grupo deste cliente. */
export async function registrarPedidoParar(
  tx: DbExecutor, empresaId: string, clienteId: string, autorizacaoId: string, contexto: ClienteServiceContext,
): Promise<ResultadoPedidoParar> {
  if (!(await clienteDaEmpresa(tx, empresaId, clienteId))) return "NAO_ENCONTRADO";
  if (!(await lembreteInstalado(tx))) return "INDISPONIVEL";
  const ator = auditoriaActor(contexto);
  if (!ator.usuarioId) return "NAO_ENCONTRADO";
  const alvo = (await tx.query<{ encerrada_em: Date | null; aniversariante_id: string }>(
    `SELECT l.encerrada_em, l.aniversariante_id::text FROM aniversario_lembrete_autorizacoes l
      WHERE l.id = $3::uuid AND l.empresa_id = $1::uuid AND (${DO_GRUPO})
      FOR UPDATE OF l`,
    [empresaId, clienteId, autorizacaoId],
  )).rows[0];
  if (!alvo) return "NAO_ENCONTRADO";
  if (alvo.encerrada_em) return "JA_ENCERRADO";
  // O gatilho fixa encerrada_em no instante do banco e confere o vínculo ativo do usuário com a empresa.
  await tx.query(
    `UPDATE aniversario_lembrete_autorizacoes
        SET encerrada_em = clock_timestamp(), motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid
      WHERE id = $1::uuid AND encerrada_em IS NULL`,
    [autorizacaoId, ator.usuarioId],
  );
  await registrarAuditoria({
    clienteId,
    ...ator,
    acao: "LEMBRETE_ANIVERSARIO_PEDIDO_PARAR",
    entidadeTipo: "aniversario_lembrete_autorizacao",
    entidadeId: autorizacaoId,
    dadosAntes: { aberta: true },
    dadosDepois: { motivo: "EQUIPE_A_PEDIDO" },
    origem: contexto.origem,
    requestId: contexto.requestId ?? null,
    ip: contexto.ip ?? null,
    userAgent: contexto.userAgent ?? null,
  }, tx);
  return "OK";
}
