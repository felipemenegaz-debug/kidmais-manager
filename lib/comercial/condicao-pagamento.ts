/** Regras comerciais compartilhadas pela interface e pelo backend. */
export type FormaComercial = "PIX_AVISTA" | "PIX_PARCELADO" | "CARTAO_CIELO";
export type PretensaoPixInput = {
  entrada?: number | string | null;
  valorParcela?: number | string | null;
  quantidadeParcelas?: number | null;
};
export type CondicaoPix = {
  entradaCentavos: number | null;
  parcelaCentavos: number | null;
  quantidadeParcelas: number | null;
};
export type ValoresPagamento = {
  valorBaseComercial: number;
  descontoFormaPagamentoPercentual: number;
  valorDescontoFormaPagamento: number;
  valorFinalContrato: number;
  /**
   * Só quando o Pix foi somado ao desconto do dia: o valor cheio (pacote de tabela + adicionais) sobre o qual o percentual
   * incidiu. Ausente = o percentual incidiu sobre `valorBaseComercial`, como sempre.
   */
  baseDescontoFormaPagamento?: number;
};
/** A conta de tabela do fechamento, em reais: pacote cheio, desconto do pacote (dia e promoção) e adicionais. */
export type PartesDaTabela = { valorPacoteBase: number; valorDescontoPacote: number; valorAdicionais: number };
export type CondicaoPagamento = {
  schemaVersao: 1;
  forma: FormaComercial;
  pretendida: CondicaoPix | null;
  aprovada: CondicaoPix | null;
  revisaoStatus: "PENDENTE" | "APROVADA" | "DISPENSADA" | "RECUSADA";
  /**
   * Desconto da forma de pagamento vigente quando a condição foi criada (regras da empresa, migration 077).
   * Ausente = condição anterior à 077 ou sem ela instalada: vale o legado (PIX à vista 10%, parcelado 3%, cartão 0%).
   */
  descontoPercentual?: number;
  /**
   * Promoção (migration 153) que definiu `descontoPercentual` quando a condição foi criada. Fica gravada: revisão e
   * contrato continuam com o percentual dela depois que a promoção termina. Ausente = regras normais da empresa.
   */
  promocao?: { id: string; nome: string };
  /**
   * 22/12/2026 (migration 177): o percentual da forma soma com o desconto do pacote (15% + 10% = 25% da tabela), em vez de
   * incidir sobre o valor já descontado. Gravado quando a condição nasce; ausente = a conta de sempre. Ligar ou desligar a
   * opção do buffet nunca muda condição, fechamento ou contrato já gravado.
   */
  somaDescontoDia?: true;
};
export type DecisaoCondicaoPagamento = CondicaoPagamento & {
  solicitacaoId?: string;
  decisaoHash?: string;
  valores?: ValoresPagamento;
};

export class CondicaoPagamentoError extends Error {}

/** numeric(12,2): o maior valor em dinheiro que o banco guarda. */
export const LIMITE_CENTAVOS = 999_999_999_999;

export function centavosComerciais(valor: unknown, permiteZero = false): number {
  if (typeof valor === "string") {
    if (!/^\d+(?:\.\d{1,2})?$/.test(valor)) {
      throw new CondicaoPagamentoError("Informe valores monetários com no máximo duas casas decimais.");
    }
    valor = Number(valor);
  }
  if (typeof valor !== "number" || !Number.isFinite(valor)) {
    throw new CondicaoPagamentoError("Valor monetário inválido.");
  }
  const centavos = Math.round(valor * 100);
  if (!Number.isSafeInteger(centavos) || centavos > LIMITE_CENTAVOS ||
    centavos < (permiteZero ? 0 : 1) || valor !== centavos / 100) {
    throw new CondicaoPagamentoError("O valor deve respeitar a precisão de centavos e o limite monetário.");
  }
  return centavos;
}

export function validarPretensaoPix(input?: PretensaoPixInput | null): CondicaoPix | null {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !["entrada", "valorParcela", "quantidadeParcelas"].includes(key))) {
    throw new CondicaoPagamentoError("Condição pretendida inválida.");
  }
  const quantidade = input.quantidadeParcelas ?? null;
  if (quantidade !== null && (!Number.isSafeInteger(quantidade) || quantidade < 1)) {
    throw new CondicaoPagamentoError("A quantidade de parcelas deve ser um inteiro positivo.");
  }
  const entrada = input.entrada == null ? null : centavosComerciais(input.entrada, true);
  const parcela = input.valorParcela == null ? null : centavosComerciais(input.valorParcela);
  if (entrada === null && parcela === null && quantidade === null) return null;
  return { entradaCentavos: entrada, parcelaCentavos: parcela, quantidadeParcelas: quantidade };
}

/** Percentual legado por forma: o que vale para toda condição gravada sem `descontoPercentual`. */
export function percentualLegado(forma: FormaComercial) {
  return forma === "PIX_AVISTA" ? 10 : forma === "PIX_PARCELADO" ? 3 : 0;
}

/** Teto da soma dos descontos sobre o pacote (dia + promoção + Pix). Não reduz desconto do dia que já passe dele. */
export const TETO_SOMA_PACOTE = 50;

/**
 * Desconto total no pacote com o Pix à vista, em pontos sobre o preço de tabela (28/12/2026, Agenda do buffet). Mesma conta de
 * `calcularCondicaoComercial`: com `soma`, os percentuais se somam até o teto; sem ela, o Pix incide sobre o valor já com desconto.
 */
export function descontoTotalComPix(pontosPacote: number, percentualPix: number, soma: boolean): number {
  // Em centésimos de ponto inteiros, com um arredondamento só (11,7% e 5% em cascata = 16,115% = 16,12%).
  const pacote = Math.round(Math.min(100, Math.max(0, pontosPacote)) * 100);
  const pix = Math.max(0, percentualPix);
  const total = soma && pacote > 0
    ? pacote + Math.min(pix * 100, Math.max(0, TETO_SOMA_PACOTE * 100 - pacote))
    : Math.round((pacote * 100 + (10000 - pacote) * pix) / 100);
  return total / 100;
}

/**
 * Valores da condição. Com `soma` (condição com `somaDescontoDia`), o percentual incide sobre o valor cheio: pacote de tabela,
 * até o teto da soma no pacote, mais adicionais. A soma só vale quando `base` é exatamente o total dessa conta de tabela;
 * valor combinado (diferente da tabela) já é o preço antes do Pix, e o percentual incide sobre ele, como sempre.
 */
export function calcularCondicaoComercial(base: number, forma: FormaComercial, descontoPercentual?: number | null,
  soma?: PartesDaTabela | null): ValoresPagamento {
  const centavos = centavosComerciais(base);
  if (!["PIX_AVISTA", "PIX_PARCELADO", "CARTAO_CIELO"].includes(forma)) {
    throw new CondicaoPagamentoError("Forma de pagamento inválida.");
  }
  if (descontoPercentual != null && (!Number.isInteger(descontoPercentual) || descontoPercentual < 0 || descontoPercentual > 100)) {
    throw new CondicaoPagamentoError("Desconto da forma de pagamento inválido.");
  }
  const percentual = descontoPercentual ?? percentualLegado(forma);
  let desconto = centavos * percentual; // em centésimos de centavo
  let cheio: number | null = null;
  if (soma && percentual > 0) {
    const pacote = centavosComerciais(soma.valorPacoteBase, true);
    const doPacote = centavosComerciais(soma.valorDescontoPacote, true);
    const adicionais = centavosComerciais(soma.valorAdicionais, true);
    if (doPacote > 0 && pacote - doPacote + adicionais === centavos) {
      cheio = pacote + adicionais;
      desconto = adicionais * percentual + Math.min(pacote * percentual, Math.max(0, pacote * TETO_SOMA_PACOTE - doPacote * 100));
    }
  }
  // O produto inteiro permanece abaixo de Number.MAX_SAFE_INTEGER no domínio numeric(12,2).
  const final = Math.floor((centavos * 100 - desconto + 50) / 100);
  return {
    valorBaseComercial: centavos / 100,
    descontoFormaPagamentoPercentual: percentual,
    valorDescontoFormaPagamento: (centavos - final) / 100,
    valorFinalContrato: final / 100,
    ...(cheio === null ? {} : { baseDescontoFormaPagamento: cheio / 100 }),
  };
}

/** Os valores de uma condição gravada: percentual e forma de somar vêm dela, nunca da regra de hoje. */
export function calcularDaCondicao(condicao: Pick<CondicaoPagamento, "forma" | "descontoPercentual" | "somaDescontoDia">, base: number,
  partes: PartesDaTabela | null): ValoresPagamento {
  return calcularCondicaoComercial(base, condicao.forma, condicao.descontoPercentual, condicao.somaDescontoDia ? partes : null);
}

/** "10%", ou "10% do valor cheio de R$ 9.190,00, somado ao desconto do pacote" quando o Pix somou; diz quando o teto limitou. */
export function textoPercentualDaForma(v: Pick<ValoresPagamento, "descontoFormaPagamentoPercentual" | "valorDescontoFormaPagamento" | "baseDescontoFormaPagamento">,
  moeda: (valor: number) => string): string {
  const pct = `${v.descontoFormaPagamentoPercentual}%`;
  if (v.baseDescontoFormaPagamento == null) return pct;
  // O desconto que sairia sem o teto, com o mesmo arredondamento da conta (meio centavo fica no valor final), em inteiros.
  const semTeto = Math.ceil((Math.round(v.baseDescontoFormaPagamento * 100) * v.descontoFormaPagamentoPercentual - 50) / 100);
  const limitado = Math.round(v.valorDescontoFormaPagamento * 100) < semTeto;
  return `${pct} do valor cheio de ${moeda(v.baseDescontoFormaPagamento)}, somado ao desconto do pacote${limitado ? `, até o limite de ${TETO_SOMA_PACOTE}% no pacote` : ""}`;
}
