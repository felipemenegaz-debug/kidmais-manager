/**
 * Página embutida (E1, D-IF-1..4 de 08/12/2026): quem pode mostrar /e/<código>/... dentro de um iframe.
 *
 * Só funções puras, sem banco e sem rede: o proxy usa daqui o código do caminho e a política; a lista de origens vem de
 * lib/pagina-embutida/origens.ts. Qualquer dúvida vira `frame-ancestors 'none'` (nenhum site pode embutir).
 */
import { CODIGO_EMPRESA_PUBLICA } from "../http/empresas-publicas.ts";

/** Cabeçalho que o proxy manda à página para dizer que a política da moldura já foi posta na resposta. */
export const CABECALHO_MOLDURA = "x-kidmais-pagina-embutida";
export const MOLDURA_CONFERIDA = "1";

export const MAXIMO_ORIGENS = 3;

/** Mesmo formato do CHECK kidmais155_origem da migration 155 (conferido por teste). */
export const ORIGEM_PERMITIDA =
  /^(?:https:\/\/(?=[a-z0-9.-]{1,253}(:[0-9]+)?$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:(?!443$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?|http:\/\/localhost(:(?!80$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?)$/;

export const POLITICA_FECHADA = "frame-ancestors 'none'";

/**
 * É uma página embutida? Vale para /e e qualquer coisa abaixo (inclusive caminhos que não abrem nada). Sem diferença de
 * maiúsculas e também com o caminho codificado (/E/..., /%65/...): o matcher de cabeçalhos do Next ignora maiúsculas e
 * tira o X-Frame-Options desses caminhos também, então todos eles precisam receber a política. Só o /e/ literal tem
 * código (codigoDoCaminhoEmbutido); as variantes ficam com 'none'.
 */
export function caminhoEmbutido(pathname: string) {
  let caminho = pathname;
  try { caminho = decodeURIComponent(pathname); } catch { /* fica o original */ }
  return /^\/e(?:\/|$)/i.test(caminho) || /^\/e(?:\/|$)/i.test(pathname);
}

export type SaidaDoProxy = "passar" | "dominio" | "redirecionar" | "neutra";

/**
 * Política que a resposta do proxy leva em /e. A lista do buffet só é consultada (e só vale) quando o pedido segue para a
 * própria página /e da plataforma ("passar") ou para o 307 vazio que leva a ela ("redirecionar"). As outras saídas
 * entregam outra página: a reescrita de domínio personalizado (por exemplo a 404 global, com links do painel) e o HTML
 * "Endereço em ajuste" (503). Ali ninguém embute, e o banco nem é consultado. Fora de /e nada muda (null).
 */
export async function politicaDaSaida(saida: SaidaDoProxy, embutida: boolean, consultar: () => Promise<string>): Promise<string | null> {
  if (!embutida) return null;
  return saida === "passar" || saida === "redirecionar" ? consultar() : POLITICA_FECHADA;
}

/** As únicas telas que um buffet pode embutir (D-IF-1). */
export const TELAS_EMBUTIDAS = ["disponibilidade", "saloes", "orcamento"] as const;

/**
 * Código do buffet em /e/<código>/<tela>, só para as três telas e com o caminho exato. Qualquer outro caminho sob /e
 * (tela inexistente, raiz do código, subcaminho) devolve null e fica com 'none': a 404 global, que tem links do painel,
 * nunca pode ficar num iframe de outro site.
 */
export function codigoDoCaminhoEmbutido(pathname: string): string | null {
  const m = /^\/e\/([^/]+)\/(disponibilidade|saloes|orcamento)$/.exec(pathname);
  if (!m) return null;
  let codigo: string;
  try { codigo = decodeURIComponent(m[1]); } catch { return null; }
  return CODIGO_EMPRESA_PUBLICA.test(codigo) ? codigo : null;
}

/**
 * Política da moldura para a lista guardada pelo buffet. Cada origem é conferida de novo (o banco já confere; isto só
 * impede que um valor estranho vire diretiva). Lista vazia ou sem nenhuma origem válida: ninguém pode embutir.
 *
 * http://localhost é só para testes: na CSP, uma origem http também libera o https do mesmo host e porta. No build de
 * produção (staging e production rodam com NODE_ENV=production) só saem origens https.
 */
export function politicaDaMoldura(origens: readonly unknown[], permitirLocalhost = process.env.NODE_ENV !== "production"): string {
  const validas = [...new Set(origens.filter((o): o is string => typeof o === "string" && o.length <= 270 && ORIGEM_PERMITIDA.test(o)
    && (permitirLocalhost || o.startsWith("https://"))))]
    .slice(0, MAXIMO_ORIGENS);
  return validas.length ? `frame-ancestors ${validas.join(" ")}` : POLITICA_FECHADA;
}
