/**
 * Sugestão de resposta aprovada sobre parcelamento (07/12/2026, abordagem híbrida decidida por Felipe).
 *
 * O Wall-e já informa as formas de pagamento e os descontos pelas regras da tela Descontos e formas de pagamento. O que
 * as regras não guardam (quantidade de parcelas, boleto, dinheiro) a empresa responde com uma resposta aprovada: a tela
 * sugere a pergunta e a pessoa escreve a resposta. Nada é preenchido como fato: a resposta começa vazia.
 */
export const PERGUNTA_SUGERIDA_PARCELAMENTO = 'Em quantas vezes posso parcelar?';

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Mostra a sugestão enquanto nenhuma resposta (salva ou no formulário) fala de parcelas e ainda cabe uma resposta nova. */
export function mostrarSugestaoParcelamento(perguntas: { pergunta: string }[], limite: number): boolean {
  if (perguntas.length >= limite) return false;
  // Astra r2 (P3): "quantas vezes" só conta ligado a pagar, dividir ou parcelar ("quantas vezes posso visitar?" não).
  return !perguntas.some((p) => /\b(?:parcel\w*|quantas vezes (?:(?:eu |a gente )?(?:posso|podemos|consigo|pode|da pra|daria pra|e possivel) )?(?:pagar|dividir)|(?:pag\w*|divid\w*) em quantas vezes)\b/.test(semAcento(p.pergunta)));
}
