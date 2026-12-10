/**
 * Textos que a aba "No seu site" (E2) entrega ao buffet: o código para colar, o link simples e o lembrete do www.
 * Funções puras, sem banco, usadas pela tela e pelos testes.
 */
// Só Datas livres (10/12/2026): Salões é a etapa depois da data escolhida e, aberta sozinha, não tem o que mostrar.
export const TELAS_DO_CODIGO = ["disponibilidade"] as const;
export type TelaDoCodigo = (typeof TELAS_DO_CODIGO)[number];

/** O código de colar: o embed.js cria o iframe de /e/<código>/<tela> e ajusta a altura. */
export function codigoParaColar(plataforma: string, codigo: string, tela: TelaDoCodigo) {
  return `<script src="${plataforma}/embed.js" data-buffet="${codigo}" data-pagina="${tela}"></script>`;
}

/**
 * Link para site que não aceita código: a página normal do buffet, em aba própria. `origem=site` marca de onde veio; quem
 * lê a marca é a medição (E3), e até lá ela é ignorada sem efeito.
 */
export function linkSimples(plataforma: string, codigo: string, tela: TelaDoCodigo) {
  return `${plataforma}/b/${codigo}/${tela}?origem=site`;
}

/**
 * O par com e sem www (o navegador trata os dois como sites diferentes). Sem www, só sugere para o domínio principal
 * (site.com ou site.com.br), não para um subdomínio como agenda.site.com.br.
 */
export function parDoWww(origem: string): string | null {
  const m = /^https:\/\/(www\.)?([^:/]+)(:\d+)?$/.exec(origem);
  if (!m) return null;
  const [, www, nome, porta = ""] = m;
  if (www) return `https://${nome}${porta}`;
  const partes = nome.split(".");
  const principal = partes.length === 2 || (partes.length === 3 && partes[2].length === 2 && partes[1].length <= 4);
  return principal ? `https://www.${nome}${porta}` : null;
}

/** Como o endereço aparece para o buffet: sem o https://. */
export function enderecoLegivel(origem: string) {
  return origem.replace(/^https:\/\//, "");
}
