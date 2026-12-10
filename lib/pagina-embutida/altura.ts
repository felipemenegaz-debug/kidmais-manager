/**
 * Altura da página embutida (E2): a página em /e/<código>/... avisa o site de fora qual altura tem, e o public/embed.js
 * ajusta o iframe. A mensagem leva só um número; nada do visitante, do pedido ou da tela sai do iframe.
 * O embed.js repete estas regras (é um arquivo estático sem build); o teste confere que os dois concordam.
 */
export const TIPO_MENSAGEM_ALTURA = "iafest-altura";
export const ALTURA_MINIMA = 320;
export const ALTURA_MAXIMA = 20_000;

export type MensagemAltura = { tipo: typeof TIPO_MENSAGEM_ALTURA; altura: number };

export function mensagemDeAltura(altura: number): MensagemAltura | null {
  if (!Number.isFinite(altura) || altura <= 0) return null;
  return { tipo: TIPO_MENSAGEM_ALTURA, altura: Math.ceil(altura) };
}
