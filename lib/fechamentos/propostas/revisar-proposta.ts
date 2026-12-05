import type { DbExecutor } from "../../db/contracts.ts";

/**
 * Etapa 5: "Revisar proposta". O pedido de base NEGOCIADA não passa pelas ações que recalculam pela tabela; o caminho é a
 * tela da proposta que o criou. Módulo sem dependência de tela nem de serviço, usado pelas listas e pelas guardas.
 */
export const TITULO_REVISAR_PROPOSTA = "Revisar proposta";

/** Recusa com a chave ligada: o caminho é "Revisar proposta" (o texto das guardas desde a etapa 3). */
export const MENSAGEM_NEGOCIADO_REVISAR =
  'Este fechamento veio de uma proposta negociada: o valor não é o de tabela. Para mudar pacote, data, convidados ou valores, use "Revisar proposta".';

/** r2 (Astra r1 P2): recusa com a chave desligada. Sem link: a tela da proposta responderia 404. */
export const MENSAGEM_NEGOCIADO_DESLIGADO =
  "Este fechamento veio de uma proposta negociada: o valor não é o de tabela. As condições negociadas só mudam pelo fechamento negociado, que está desligado no momento.";

/**
 * A MESMA chave das páginas e rotas do fechamento negociado (FECHAMENTO_NEGOCIADO_ENABLED, padrão desligado). As páginas
 * chamam notFound() com ela desligada, então nenhum endereço de "Revisar proposta" é emitido nesse caso.
 */
export function fechamentoNegociadoNoAmbiente(env: Record<string, string | undefined> = process.env) {
  return env.FECHAMENTO_NEGOCIADO_ENABLED === "true";
}

export function enderecoRevisarProposta(propostaId: string): string {
  return `/admin/fechamentos/negociados/${encodeURIComponent(propostaId)}`;
}

/** Endereço de "Revisar proposta" só com a chave ligada; desligada, null. */
export function enderecoRevisarPropostaSeLigado(propostaId: string | null, ligado = fechamentoNegociadoNoAmbiente()): string | null {
  return propostaId && ligado ? enderecoRevisarProposta(propostaId) : null;
}

export type DetalhesFechamentoNegociado = { propostaId: string | null; revisarPropostaHref: string | null };

/**
 * Detalhes da recusa FECHAMENTO_NEGOCIADO: a proposta do pedido (gravada no INSERT, imutável pela 151). Só roda no caminho
 * da recusa, depois de a guarda decidir pela base já carregada; a guarda continua sem consulta nova. `to_jsonb` mantém a
 * leitura num banco sem a 151 (sem a coluna = null). Com a chave desligada, o endereço é null.
 */
export async function detalhesFechamentoNegociado(tx: DbExecutor, fechamentoId: string, ligado = fechamentoNegociadoNoAmbiente()): Promise<DetalhesFechamentoNegociado> {
  const propostaId = (await tx.query<{ proposta_id: string | null }>(
    `SELECT to_jsonb(f)->>'proposta_id' AS proposta_id FROM fechamentos f WHERE f.id = $1::uuid`, [fechamentoId])).rows[0]?.proposta_id ?? null;
  return { propostaId, revisarPropostaHref: enderecoRevisarPropostaSeLigado(propostaId, ligado) };
}

/** Mensagem e detalhes da recusa FECHAMENTO_NEGOCIADO das guardas: com link quando ligada, sem link e com aviso quando desligada. */
export async function recusaFechamentoNegociado(tx: DbExecutor, fechamentoId: string, ligado = fechamentoNegociadoNoAmbiente()) {
  const detalhes = await detalhesFechamentoNegociado(tx, fechamentoId, ligado);
  return { mensagem: detalhes.revisarPropostaHref ? MENSAGEM_NEGOCIADO_REVISAR : MENSAGEM_NEGOCIADO_DESLIGADO, detalhes };
}

/** Lê o endereço de "Revisar proposta" dos detalhes de uma resposta de erro (tela). */
export function hrefRevisarPropostaDoErro(corpo: unknown): string | null {
  const c = (corpo ?? {}) as { codigo?: unknown; detalhes?: { revisarPropostaHref?: unknown } | null };
  if (c.codigo !== "FECHAMENTO_NEGOCIADO") return null;
  const href = c.detalhes?.revisarPropostaHref;
  return typeof href === "string" && href.startsWith("/admin/fechamentos/negociados/") ? href : null;
}
