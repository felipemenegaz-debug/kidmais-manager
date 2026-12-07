import type { RegrasPagamento } from '../../../comercial/regras-pagamento.ts';

/**
 * Formas de pagamento ditas pelo Wall-e (07/12/2026, decisão de Felipe): a resposta sai das regras da empresa, as mesmas
 * da tela Descontos e formas de pagamento, da página pública e do fechamento — nunca de texto livre. As três formas são
 * as que o fechamento oferece (Pix à vista, Pix parcelado, cartão). Quantidade de parcelas e outras formas (boleto,
 * dinheiro) não estão nas regras: ficam para a contratação ou para uma resposta aprovada da empresa.
 */
const desconto = (percentual: number) => (percentual > 0 ? ` (${percentual}% de desconto)` : '');

/** Rótulo genérico ("Cartão de crédito", da empresa sem marca) não se repete entre parênteses. */
function cartao(rotulo: string) {
  const r = rotulo.trim();
  return !r || /^cart[aã]o(?: de cr[eé]dito)?$/i.test(r) ? 'cartão de crédito' : `cartão de crédito (${r})`;
}

export function textoFormasPagamento(regras: RegrasPagamento): string {
  return `As formas de pagamento são: Pix à vista${desconto(regras.pixAvistaPercentual)}, Pix parcelado${desconto(regras.pixParceladoPercentual)} e ${cartao(regras.cartaoRotulo)}. `
    + 'O número de parcelas e as demais condições ficam definidos na contratação.';
}
