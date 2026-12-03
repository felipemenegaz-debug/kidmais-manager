import { createHash } from 'node:crypto';

/**
 * Normalização e hash dos dados de contato para a Conversions API da Meta (regras públicas da Meta para `user_data`):
 *   e-mail   → sem espaços nas pontas, minúsculas;
 *   telefone → só dígitos, sem zeros à esquerda, com código do país (55 quando o número é brasileiro sem DDI);
 *   tudo     → SHA-256 em hexadecimal minúsculo.
 * Valor inválido vira `null` e simplesmente não vai: nada é "consertado" por adivinhação.
 */

export function sha256Hex(valor: string) {
  return createHash('sha256').update(valor, 'utf8').digest('hex');
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizarEmail(email: string | null | undefined): string | null {
  if (typeof email !== 'string') return null;
  const n = email.trim().toLowerCase();
  return n.length <= 254 && EMAIL.test(n) ? n : null;
}

/** Brasil: DDD + número (10 ou 11 dígitos) ganha 55; número já com 55 (12 ou 13 dígitos) fica como está. */
export function normalizarTelefone(telefone: string | null | undefined): string | null {
  if (typeof telefone !== 'string') return null;
  const ddiExplicito = telefone.trimStart().startsWith('+');
  const digitos = telefone.replace(/\D/g, '').replace(/^0+/, '');
  if (ddiExplicito) return digitos.length >= 8 && digitos.length <= 15 ? digitos : null;
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) return digitos;
  // Estrangeiro já com DDI (12 a 15 dígitos, sem 55): vai como veio.
  if (digitos.length >= 12 && digitos.length <= 15 && !digitos.startsWith('55')) return digitos;
  return null;
}

export function hashEmail(email: string | null | undefined) {
  const n = normalizarEmail(email);
  return n ? sha256Hex(n) : null;
}

export function hashTelefone(telefone: string | null | undefined) {
  const n = normalizarTelefone(telefone);
  return n ? sha256Hex(n) : null;
}

/** Hashes distintos (telefone e WhatsApp iguais viram um só). */
export function hashesDistintos(valores: Array<string | null>) {
  return [...new Set(valores.filter((v): v is string => Boolean(v)))];
}

// ---------------------------------------------------------------------------------------------------------------------
// fbclid → fbc, e validação de fbc/fbp (formatos documentados pela Meta: fb.<subdomínio>.<ms>.<valor>)

const FBC = /^fb\.[0-9]\.[0-9]{10,16}\.([A-Za-z0-9_-]+)$/;
export const FBP = /^fb\.[0-9]\.[0-9]{10,16}\.[0-9]{1,24}$/;
const FBCLID = /^[A-Za-z0-9_-]+$/;

export function fbcDoFbclid(fbclid: string | null | undefined, capturadoEmMs: number): string | null {
  if (typeof fbclid !== 'string' || fbclid.length > 500 || !FBCLID.test(fbclid)
      || !Number.isSafeInteger(capturadoEmMs) || capturadoEmMs <= 0) return null;
  return `fb.1.${capturadoEmMs}.${fbclid}`;
}

export function fbcValido(v: string | null | undefined) {
  if (typeof v !== 'string') return null;
  const partes = v.match(FBC);
  return partes && partes[1].length <= 500 ? v : null;
}

export function fbpValido(v: string | null | undefined) {
  return typeof v === 'string' && FBP.test(v) ? v : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// event_id: o mesmo no navegador e no servidor para a Meta deduplicar o Lead; determinístico para a varredura.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type EventoServidor = 'Lead' | 'SinalConfirmado' | 'Purchase';

export function eventIdDe(evento: EventoServidor, id: string) {
  const n = id.toLowerCase();
  if (!UUID.test(n)) throw new Error('event_id exige uuid');
  return `${evento === 'Lead' ? 'lead' : evento === 'SinalConfirmado' ? 'sinal' : 'purchase'}-${n}`;
}
