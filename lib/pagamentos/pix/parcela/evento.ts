// Leitura do aviso do provedor sem dependência de banco (testável isolada).
/** Só identificadores; nada mais do corpo sobrevive a esta função. */
export function extrairEventoPix(corpo: unknown) {
  if (!corpo || typeof corpo !== 'object') return null;
  const c = corpo as Record<string, unknown>;
  const id = typeof c.id === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(c.id) ? c.id : null;
  const tipo = typeof c.event === 'string' && /^[A-Z_]{1,60}$/.test(c.event) ? c.event : null;
  if (!id || !tipo) return null;
  const pagamento = c.payment && typeof c.payment === 'object' ? (c.payment as Record<string, unknown>).id : null;
  const pagamentoId = typeof pagamento === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(pagamento) ? pagamento : null;
  return { id, tipo, pagamentoId };
}
