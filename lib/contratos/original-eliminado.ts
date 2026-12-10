/**
 * Texto da tela quando o original do contrato importado foi eliminado (regra de guarda ou pedido, migration 157).
 * O registro do contrato continua; só os bytes do documento deixam de existir.
 */
export function textoOriginalEliminado(eliminadoEm: string | null | undefined): string {
  const data = eliminadoEm ? new Date(eliminadoEm) : null;
  if (!data || Number.isNaN(data.getTime())) return 'Original eliminado.';
  return `Original eliminado em ${data.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`;
}
