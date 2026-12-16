import { flagLigada } from "../config/ler.ts";
/**
 * Regras puras da borda HTTP da área "Minha festa" (sem Next nem banco), testadas em area-familia.test.ts.
 * lib/area-familia/http.ts reexporta tudo.
 */
export function areaFamiliaLigada(env: Record<string, string | undefined> = process.env) {
  return flagLigada("AREA_FAMILIA_ENABLED", env);
}

/** Link do contratante por cliente (161, D-LC-7): desligada por padrão; só vale com a área ligada. */
export function linkClienteLigado(env: Record<string, string | undefined> = process.env) {
  return areaFamiliaLigada(env) && flagLigada("AREA_FAMILIA_LINK_CLIENTE_ENABLED", env);
}

/**
 * Segredo dos links calculados: base64 com 32 bytes ou mais, independente do pepper da identidade. Ausente, curto, fora do
 * formato ou igual ao pepper: null (nunca um segredo fraco).
 */
export function segredoLinkArea(env: Record<string, string | undefined> = process.env): Buffer | null {
  const valor = env.AREA_FAMILIA_LINK_SEGREDO?.trim();
  if (!valor || !/^[A-Za-z0-9+/]+={0,2}$/.test(valor) || valor.length % 4 !== 0) return null;
  if (valor === env.IDENTIDADE_OTP_PEPPER?.trim()) return null;
  const bytes = Buffer.from(valor, "base64");
  return bytes.length >= 32 ? bytes : null;
}

/** Segredo para gerar e mostrar links: só com a chave ligada. Desligada, os links nascem aleatórios, como sempre foram. */
export function segredoLinkEmUso(env: Record<string, string | undefined> = process.env): Buffer | null {
  return linkClienteLigado(env) ? segredoLinkArea(env) : null;
}

export function origemPublicaValida(request: Request, env: Record<string, string | undefined> = process.env) {
  const configurada = env.AREA_FAMILIA_PUBLIC_ORIGIN || env.ADMIN_AUTH_ORIGIN;
  if (!configurada) return false;
  let esperada: string;
  try { esperada = new URL(configurada).origin; } catch { return false; }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  return request.headers.get("origin") === esperada;
}

/**
 * Leituras (GET) da área: recusa pedido vindo de outro site (Sec-Fetch-Site cross-site ou same-site). Abrir o PDF numa
 * aba nova é same-origin; navegação direta é "none"; navegador antigo sem o cabeçalho segue (o cookie é só da área).
 */
export function leituraPermitida(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

export async function lerCorpoJson(request: Request): Promise<unknown | null> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const texto = await request.text();
  if (texto.length > 4096) return null;
  try { return JSON.parse(texto) as unknown; } catch { return null; }
}

export function pepperIdentidade(env: Record<string, string | undefined> = process.env) {
  const pepper = env.IDENTIDADE_OTP_PEPPER;
  return pepper && pepper.trim().length >= 16 ? pepper : null;
}
