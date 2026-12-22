import { segredoDoTexto } from './textos.ts';

/** Código que o buffet divulga para receber pedidos de cadastro. Sem letras e números que se confundem (I, O, 0, 1). */
export const LETRAS_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODIGO = /^[A-HJ-NP-Z2-9]{6}$/;
/** Aceita o código digitado (com espaço, hífen ou minúscula) ou o link inteiro. */
export function codigoDoTexto(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim();
  const m = /\/equipe-app\/?#c=([A-Za-z0-9]{6})(?![A-Za-z0-9])/.exec(t);
  const c = (m ? m[1] : t.replace(/[\s-]+/g, '')).toUpperCase();
  return CODIGO.test(c) ? c : null;
}
export function linkDeCadastro(origem: string, codigo: string) { return `${origem.replace(/\/+$/, '')}/equipe-app#c=${codigo}`; }
type Chegada = { segredo: string | null; codigo: string | null };
/** O que fica na memória quando o endereço traz um link. O link pessoal vence: com ele, o código do buffet já cumpriu o papel. */
export function aoChegar(atual: Chegada, hash: string): Chegada {
  const segredo = segredoDoTexto('/equipe-app' + hash);
  if (segredo) return { segredo, codigo: null };
  return hash.startsWith('#c=') ? { ...atual, codigo: codigoDoTexto('/equipe-app' + hash) } : atual;
}
/** Telefone só com dígitos e sem o 55: com e sem ele, é o mesmo celular. O cadastro do profissional guarda dos dois jeitos. */
export const semDdi = (t: string | null | undefined) => (t ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
/** (61) 90000-0000 a partir dos dígitos guardados, com ou sem 55. */
export function telefoneBr(t: string | null | undefined) {
  const d = semDdi(t);
  return /^\d{10,11}$/.test(d) ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : t ?? '';
}
