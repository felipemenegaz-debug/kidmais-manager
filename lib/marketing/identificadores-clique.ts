/**
 * Identificadores de clique dos anúncios (Google e Meta) que atravessam os redirecionamentos do NOSSO site.
 *
 * Lista fechada e formato por campo: só o que está aqui passa; qualquer outro parâmetro é descartado. Não decidem
 * campanha nem origem (isso é do `kc`, em utm.ts): servem para não perder a ligação com o anúncio no caminho
 * link de campanha → página → botão do WhatsApp. Maiúsculas e minúsculas importam (nunca normalizar).
 *
 * Nunca vão para endereço externo (wa.me), log, modelo de IA ou corpo do formulário.
 */
import type { Parametros } from './utm.ts';

const OPACO = /^[A-Za-z0-9_-]{1,500}$/;
export const FORMATO_IDENTIFICADOR = {
  gclid: OPACO,
  gbraid: OPACO,
  wbraid: OPACO,
  gad_source: /^[0-9]{1,3}$/,
  gad_campaignid: /^[0-9]{1,20}$/,
  fbclid: OPACO,
} as const;
export type CampoClique = keyof typeof FORMATO_IDENTIFICADOR;
export const CAMPOS_CLIQUE = Object.keys(FORMATO_IDENTIFICADOR) as CampoClique[];
export type IdentificadoresClique = Partial<Record<CampoClique, string>>;

function lista(parametros: Parametros, campo: string): string[] {
  if (parametros instanceof URLSearchParams) return parametros.getAll(campo);
  const v = Object.hasOwn(parametros, campo) ? parametros[campo] : undefined;
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

/**
 * Lê os identificadores de uma busca. Nunca lança. Valor fora do formato é descartado; repetido com valores diferentes é
 * ambíguo e também sai (o `fbclid` fica com o primeiro, a mesma regra de CapturarCliqueMeta no navegador).
 */
export function capturarIdentificadores(parametros: Parametros): IdentificadoresClique {
  const ids: IdentificadoresClique = {};
  for (const campo of CAMPOS_CLIQUE) {
    const valores = lista(parametros, campo);
    if (!valores.length || (campo !== 'fbclid' && new Set(valores).size > 1)) continue;
    if (typeof valores[0] === 'string' && FORMATO_IDENTIFICADOR[campo].test(valores[0])) ids[campo] = valores[0];
  }
  return ids;
}

/** Acrescenta os identificadores já validados a um endereço nosso, sem tocar os demais parâmetros. */
export function acrescentarIdentificadores(busca: URLSearchParams, ids: IdentificadoresClique) {
  for (const campo of CAMPOS_CLIQUE) if (ids[campo]) busca.set(campo, ids[campo]);
  return busca;
}
