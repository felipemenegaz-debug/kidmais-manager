/**
 * Consentimento de cookies das páginas públicas (buffet e site de venda) e os nomes dos cookies que o servidor lê no
 * pedido. Sem dependência de servidor: usado no navegador e na rota.
 *
 *   iafest_consentimento = aceito | recusado  (180 dias; sem cookie = ainda não decidiu → pixel não carrega)
 *   iafest_fbclid        = <fbclid>.<ms>       (gravado SÓ depois do Aceitar, 90 dias; vira o fbc no servidor)
 *   _fbc / _fbp          = cookies do próprio pixel da Meta, que só existem se o pixel carregou (depois do Aceitar)
 */

export const COOKIE_CONSENTIMENTO = 'iafest_consentimento';
export const COOKIE_FBCLID = 'iafest_fbclid';
export type Consentimento = 'aceito' | 'recusado' | null;

export function lerCookie(cabecalho: string | null | undefined, nome: string) {
  if (!cabecalho) return null;
  for (const parte of cabecalho.split(';')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === nome) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

export function consentimentoDoCookie(cabecalho: string | null | undefined): Consentimento {
  const v = lerCookie(cabecalho, COOKIE_CONSENTIMENTO);
  return v === 'aceito' || v === 'recusado' ? v : null;
}

/** `<fbclid>.<ms>` → partes; qualquer coisa fora do formato vira null. */
export function fbclidDoCookie(valor: string | null) {
  const m = valor?.match(/^([A-Za-z0-9_-]{10,500})\.([0-9]{13})$/);
  return m ? { fbclid: m[1], ms: Number(m[2]) } : null;
}

export function cookieDeConsentimento(valor: 'aceito' | 'recusado', seguro: boolean) {
  return `${COOKIE_CONSENTIMENTO}=${valor}; Path=/; Max-Age=${180 * 86400}; SameSite=Lax${seguro ? '; Secure' : ''}`;
}

export function cookieDoFbclid(fbclid: string, ms: number, seguro: boolean) {
  if (!/^[A-Za-z0-9_-]{10,500}$/.test(fbclid)) return null;
  return `${COOKIE_FBCLID}=${fbclid}.${ms}; Path=/; Max-Age=${90 * 86400}; SameSite=Lax${seguro ? '; Secure' : ''}`;
}
