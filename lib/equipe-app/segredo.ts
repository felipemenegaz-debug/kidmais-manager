import { createHash, randomBytes } from 'node:crypto';

/** Segredos do aplicativo (link pessoal e cookie da sessão): 32 bytes em base64url; no banco, só o SHA-256 em hex. */
export const FORMATO_SEGREDO_APP = /^[A-Za-z0-9_-]{43}$/;
export const COOKIE_APP = '__Secure-iafest-equipe';
/** O cookie só vai para o aplicativo: a página e as rotas dele ficam debaixo deste caminho. */
export const CAMINHO_APP = '/equipe-app';

export function hashSegredoApp(segredo: string) { return createHash('sha256').update(segredo).digest('hex'); }
export function novoSegredoApp() {
  const segredo = randomBytes(32).toString('base64url');
  return { segredo, hash: hashSegredoApp(segredo) };
}

export function cookieDaSessaoApp(token: string, expiraEm: Date) {
  return { name: COOKIE_APP, value: token, httpOnly: true, secure: true, sameSite: 'lax', path: CAMINHO_APP, expires: expiraEm } as const;
}
export function cookieApagadoApp() { return cookieDaSessaoApp('', new Date(0)); }
