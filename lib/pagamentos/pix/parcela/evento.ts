// Leitura do aviso do provedor sem dependência de banco (testável isolada).
import { UUID_PIX } from '../provedor/contrato.ts';
/**
 * Id do evento: identificador OPACO do provedor (o Asaas usa ids como `evt_x&123`). Só limita o tamanho e recusa
 * caractere de controle (nem texto que não cabe em UTF-8); o mesmo critério está no CHECK de pix_provedor_eventos.evento_id (166).
 */
export const EVENTO_ID_MAX = 100;
// Controles C0, DEL e C1 (o mesmo intervalo do CHECK) e surrogate sem par (não cabe em UTF-8 no banco).
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]|\p{Surrogate}/u;
export function eventoIdValido(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= EVENTO_ID_MAX && !CONTROLE.test(id);
}

/** Só identificadores; nada mais do corpo sobrevive a esta função. */
export function extrairEventoPix(corpo: unknown) {
  if (!corpo || typeof corpo !== 'object') return null;
  const c = corpo as Record<string, unknown>;
  const id = eventoIdValido(c.id) ? c.id : null;
  const tipo = typeof c.event === 'string' && /^[A-Z_]{1,60}$/.test(c.event) ? c.event : null;
  if (!id || !tipo) return null;
  const pagamento = c.payment && typeof c.payment === 'object' ? (c.payment as Record<string, unknown>).id : null;
  const pagamentoId = typeof pagamento === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(pagamento) ? pagamento : null;
  // A referência (externalReference) só serve para ligar o aviso à cobrança e alertar, nunca para baixa: só UUID completo.
  const ref = c.payment && typeof c.payment === 'object' ? (c.payment as Record<string, unknown>).externalReference : null;
  const referencia = typeof ref === 'string' && UUID_PIX.test(ref) ? ref.toLowerCase() : null;
  return { id, tipo, pagamentoId, referencia };
}
