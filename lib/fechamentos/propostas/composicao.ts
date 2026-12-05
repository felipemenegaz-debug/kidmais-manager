import { calcularCondicaoComercial, CondicaoPagamentoError, type FormaComercial } from "../../comercial/condicao-pagamento.ts";
import { PropostaError } from "./erros.ts";

/**
 * Conta única do fechamento negociado (plano "Fechamento negociado por link", Etapa 2; R2-9; F-7), em CENTAVOS inteiros.
 * Usada pela prévia, pela publicação e, adiante, pela página da cliente e pela conclusão: ninguém refaz a conta por fora.
 *
 *   pacote negociado = valor por convidado × faturados (POR_CONVIDADO) ou o valor fechado (VALOR_FECHADO);
 *   faturados        = max(convidados reais, mínimo faturável negociado);
 *   total            = pacote negociado + soma dos adicionais (preço de tabela congelado na versão);
 *   desconto         = só o da forma de pagamento (`calcularCondicaoComercial`, que recebe e devolve REAIS: a conversão
 *                      é explícita nas duas pontas). Desconto do dia da semana não entra (F-7);
 *   valor do contrato = total − desconto; recusado abaixo de 1 centavo e acima do limite monetário do repositório.
 */
export const LIMITE_CENTAVOS = 999_999_999_999; // numeric(12,2): o mesmo teto de centavosComerciais.
/**
 * smallint (−32768..32767): o tipo de `fechamentos.convidados`/`convidados_faturados` e de
 * `fechamento_pacote_snapshots.convidados`/`convidados_faturados` que a conclusão vai gravar. Reais, mínimo faturável e
 * faturados ficam todos dentro dele (R1 P1-2).
 */
export const LIMITE_CONVIDADOS = 32_767;

export type CobrancaNegociada =
  | { modo: "POR_CONVIDADO"; valorPorConvidadoCentavos: number }
  | { modo: "VALOR_FECHADO"; valorCentavos: number };

export type EntradaComposicao = {
  convidados: number;
  minimoFaturavel: number;
  cobranca: CobrancaNegociada;
  /** Valor total de cada adicional (já com a quantidade cobrada), em centavos. */
  adicionaisCentavos: readonly number[];
  forma: FormaComercial;
  /** Percentual da forma de pagamento, inteiro de 0 a 100 (congelado na versão publicada). */
  descontoPercentual: number;
};

export type Composicao = {
  faturados: number;
  pacoteCentavos: number;
  adicionaisCentavos: number;
  totalCentavos: number;
  descontoPercentual: number;
  descontoCentavos: number;
  valorContratoCentavos: number;
};

function recusar(codigo: string, mensagem: string, detalhes: Record<string, unknown> | null = null): never {
  throw new PropostaError(codigo, mensagem, 400, detalhes);
}

function inteiroEntre(valor: unknown, minimo: number, maximo: number): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= minimo && valor <= maximo;
}

/** Centavos dentro do limite monetário; `minimo` 1 para valor obrigatório, 0 para parcela que pode ser zero. */
export function exigirCentavos(valor: unknown, rotulo: string, minimo = 1): number {
  if (!inteiroEntre(valor, minimo, LIMITE_CENTAVOS)) {
    recusar("VALOR_FORA_DOS_LIMITES", `${rotulo}: informe um valor ${minimo > 0 ? "maior que zero " : ""}em centavos, até o limite monetário.`, { campo: rotulo });
  }
  return valor;
}

/** Reais com no máximo duas casas → centavos inteiros (sem arredondar valor que não seja exato). */
export function reaisParaCentavos(valor: number | string, rotulo: string, minimo = 1): number {
  const texto = typeof valor === "number" ? (Number.isFinite(valor) ? String(valor) : "") : valor.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(texto)) {
    recusar("VALOR_FORA_DOS_LIMITES", `${rotulo}: informe reais com no máximo duas casas decimais.`, { campo: rotulo });
  }
  const [inteiros, fracao = ""] = texto.split(".");
  if (inteiros.length > 13) recusar("VALOR_FORA_DOS_LIMITES", `${rotulo}: acima do limite monetário.`, { campo: rotulo });
  return exigirCentavos(Number(inteiros) * 100 + Number(fracao.padEnd(2, "0")), rotulo, minimo);
}

export function centavosParaReais(centavos: number): number {
  return centavos / 100;
}

export function comporProposta(entrada: EntradaComposicao): Composicao {
  if (!inteiroEntre(entrada.convidados, 1, LIMITE_CONVIDADOS)) {
    recusar("CONVIDADOS_INVALIDOS", `Informe o número de convidados (inteiro de 1 a ${LIMITE_CONVIDADOS}).`);
  }
  if (!inteiroEntre(entrada.minimoFaturavel, 1, LIMITE_CONVIDADOS)) {
    recusar("MINIMO_FATURAVEL_INVALIDO", `O mínimo faturável precisa ser um inteiro de 1 a ${LIMITE_CONVIDADOS} convidados.`);
  }
  if (!inteiroEntre(entrada.descontoPercentual, 0, 100)) {
    recusar("DESCONTO_INVALIDO", "Desconto da forma de pagamento inválido.");
  }
  const faturados = Math.max(entrada.convidados, entrada.minimoFaturavel);
  if (faturados > LIMITE_CONVIDADOS) recusar("CONVIDADOS_INVALIDOS", `Convidados faturados acima de ${LIMITE_CONVIDADOS}.`);
  let pacote: number;
  if (entrada.cobranca.modo === "POR_CONVIDADO") {
    const unitario = exigirCentavos(entrada.cobranca.valorPorConvidadoCentavos, "Valor por convidado");
    pacote = unitario * faturados;
  } else if (entrada.cobranca.modo === "VALOR_FECHADO") {
    pacote = exigirCentavos(entrada.cobranca.valorCentavos, "Valor do pacote");
  } else {
    return recusar("COBRANCA_INVALIDA", "Modo de cobrança inválido.");
  }
  if (!inteiroEntre(pacote, 1, LIMITE_CENTAVOS)) {
    recusar("VALOR_FORA_DOS_LIMITES", "O valor do pacote negociado passa do limite monetário.", { campo: "pacote" });
  }
  let adicionais = 0;
  for (const valor of entrada.adicionaisCentavos) {
    adicionais += exigirCentavos(valor, "Adicional", 0);
    if (adicionais > LIMITE_CENTAVOS) recusar("VALOR_FORA_DOS_LIMITES", "A soma dos adicionais passa do limite monetário.", { campo: "adicionais" });
  }
  const total = pacote + adicionais;
  if (total > LIMITE_CENTAVOS) recusar("VALOR_FORA_DOS_LIMITES", "O total da proposta passa do limite monetário.", { campo: "total" });

  // calcularCondicaoComercial trabalha em reais (duas casas); a ida e a volta são exatas em centavos inteiros.
  let final: number;
  try {
    const valores = calcularCondicaoComercial(centavosParaReais(total), entrada.forma, entrada.descontoPercentual);
    final = Math.round(valores.valorFinalContrato * 100);
  } catch (erro) {
    if (erro instanceof CondicaoPagamentoError) recusar("CONDICAO_PAGAMENTO_INVALIDA", erro.message);
    throw erro;
  }
  if (final < 1) {
    recusar("CONTRATO_ABAIXO_DE_UM_CENTAVO", "Com o desconto da forma de pagamento, o valor do contrato fica abaixo de R$ 0,01. Revise os valores ou a forma de pagamento.");
  }
  return {
    faturados,
    pacoteCentavos: pacote,
    adicionaisCentavos: adicionais,
    totalCentavos: total,
    descontoPercentual: entrada.descontoPercentual,
    descontoCentavos: total - final,
    valorContratoCentavos: final,
  };
}
