/**
 * Consentimento de cookies das páginas públicas (buffet e site de venda) e os nomes dos cookies que o servidor lê no
 * pedido. Sem dependência de servidor: usado no navegador e na rota.
 *
 *   iafest_consentimento = aceito | recusado  (180 dias; sem cookie = ainda não decidiu → pixel não carrega)
 *   iafest_fbclid        = <empresa>.<pixel>.<fbclid>.<ms> (90 dias, só com aceite e retenção ativa)
 *   _fbc / _fbp          = cookies do SDK da Meta; o servidor só usa _fbc se corresponder ao clique da empresa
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

const FORMATO_CLIQUE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([0-9]{5,20})\.([A-Za-z0-9_-]{10,})\.([0-9]{13})$/;

export function fbclidDoCookie(valor: string | null) {
  const m = valor?.match(FORMATO_CLIQUE);
  return m && m[3].length <= 500 ? { empresaId: m[1], pixelId: m[2], fbclid: m[3], ms: Number(m[4]) } : null;
}

/** Bloqueia o SDK se houver atribuição de outra página ou cookies de origem que não conseguimos vincular. */
export function sdkMetaPodeUsarPagina(cookies: string, pixelId: string, empresaId?: string) {
  if (/(?:^|;)\s*_fbp\s*=/.test(cookies)) return false;
  const clique = fbclidDoCookie(lerCookie(cookies, COOKIE_FBCLID));
  if (clique && (clique.empresaId !== empresaId || clique.pixelId !== pixelId)) return false;
  const entradasFbc = cookies.split(';').filter((parte) => /^\s*_fbc\s*=/.test(parte));
  if (!entradasFbc.length) return true;
  if (entradasFbc.length !== 1 || !clique) return false;
  const fbc = lerCookie(entradasFbc[0], '_fbc');
  const valor = fbc?.match(/^fb\.[0-9]\.[0-9]{10,16}\.([A-Za-z0-9_-]+)$/);
  return valor?.[1] === clique.fbclid;
}

export function cookieDeConsentimento(valor: 'aceito' | 'recusado', seguro: boolean) {
  return `${COOKIE_CONSENTIMENTO}=${valor}; Path=/; Max-Age=${180 * 86400}; SameSite=Lax${seguro ? '; Secure' : ''}`;
}

export function cookieDoFbclid(empresaId: string, pixelId: string, fbclid: string, ms: number, seguro: boolean) {
  const valor = `${empresaId}.${pixelId}.${fbclid}.${ms}`;
  if (!fbclidDoCookie(valor)) return null;
  return `${COOKIE_FBCLID}=${valor}; Path=/; Max-Age=${90 * 86400}; SameSite=Lax${seguro ? '; Secure' : ''}`;
}
