// Repetição da assinatura do buffet: regras puras, usadas pela tela e pelo serviço.
//
// O banco garante duas coisas (migration 013): uma assinatura por versão e parte
// (contrato_assinaturas_parte_uk) e uma chave de idempotência por parte
// (contrato_assinaturas_idempotencia_uk). A chave, portanto, vale para UM documento:
// reaproveitá-la em outra versão viola a segunda regra.

export type ChaveAssinatura = { documentoId: string; chave: string };

/** Mesma chave enquanto o documento for o mesmo (nova tentativa); chave nova quando o documento muda (outra versão). */
export function chaveDaAssinatura(atual: ChaveAssinatura | null, documentoId: string, gerar: () => string): ChaveAssinatura {
  return atual?.documentoId === documentoId ? atual : { documentoId, chave: gerar() };
}

/**
 * A versão já tem assinatura do buffet. Se foi a mesma pessoa, no mesmo documento, é repetição
 * (duplo clique, nova tentativa, página recarregada) e a assinatura existente é devolvida.
 * A chave não entra na decisão: a página recarregada gera outra chave para o mesmo ato.
 */
export function repeticaoDaAssinatura(
  existente: { usuario_id: string; documento_id: string },
  pedido: { usuarioId: string; documentoId: string },
): 'REUTILIZAR' | 'CONFLITO' {
  return existente.usuario_id === pedido.usuarioId && existente.documento_id === pedido.documentoId ? 'REUTILIZAR' : 'CONFLITO';
}

/** Erro do Postgres por chave de idempotência já usada em outra assinatura. */
export function chaveDeAssinaturaJaUsada(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; constraint?: unknown };
  return e.code === '23505' && e.constraint === 'contrato_assinaturas_idempotencia_uk';
}

// Texto neutro: a regra é global por parte, então a resposta não diz onde a chave foi usada.
export const MENSAGEM_CHAVE_JA_USADA = 'Não foi possível registrar a assinatura nesta tentativa. Atualize a página e assine novamente.';
