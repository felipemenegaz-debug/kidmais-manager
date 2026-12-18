/**
 * Valor em reais digitado na tela da equipe (C4), convertido para centavos sem adivinhar.
 *
 * Aceita: "180", "180,5", "180,50", "180.50", "1.234,56", "1234,56", "R$ 1.234,56".
 * Recusa o ambíguo com mensagem: "1.234" (mil reais ou um real e vinte e três centavos?), "1,234.50", "1.2.3",
 * três casas decimais e qualquer outro caractere. Vazio = valor desconhecido (null), nunca zero.
 * A mesma regra vale para a vaga, a designação, a confirmação e o valor padrão.
 */

export const MAX_CENTAVOS = 99999999;
export const MSG_VALOR_AMBIGUO = 'Valor ambíguo: use vírgula para os centavos (ex.: 1.234,00 ou 180,50).';
export const MSG_VALOR_INVALIDO = 'Valor inválido: use só números, com vírgula para os centavos (ex.: 180,50).';
export const MSG_VALOR_ALTO = 'Valor acima do limite permitido.';

export type LeituraValor = { ok: true; centavos: number | null } | { ok: false; erro: string };

function montar(inteiro: string, decimais: string): LeituraValor {
  const centavos = Number(inteiro) * 100 + Number((decimais + '00').slice(0, 2));
  if (!Number.isSafeInteger(centavos)) return { ok: false, erro: MSG_VALOR_INVALIDO };
  if (centavos > MAX_CENTAVOS) return { ok: false, erro: MSG_VALOR_ALTO };
  return { ok: true, centavos };
}

export function lerValorEmReais(entrada: unknown): LeituraValor {
  const t = String(entrada ?? '').replace(/^\s*R\$\s*/i, '').replace(/\s+/g, '');
  if (!t) return { ok: true, centavos: null };
  let m = /^(\d+)$/.exec(t);
  if (m) return montar(m[1], '');
  m = /^(\d+),(\d{1,2})$/.exec(t);
  if (m) return montar(m[1], m[2]);
  m = /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(t);
  if (m) return montar(m[1].replace(/\./g, ''), m[2]);
  m = /^(\d+)\.(\d{1,2})$/.exec(t);
  if (m) return montar(m[1], m[2]);
  // "1.234" ou "1.234.567" (pontos de milhar sem centavos) e misturas como "1,234.50": ambíguos.
  if (/^\d{1,3}(?:\.\d{3})+$/.test(t) || /^[\d.,]+$/.test(t)) return { ok: false, erro: MSG_VALOR_AMBIGUO };
  return { ok: false, erro: MSG_VALOR_INVALIDO };
}

/** Centavos para o campo de edição, no mesmo formato aceito na volta ("1234,5" → "1234,50"). */
export function centavosParaCampo(centavos: number | null | undefined) {
  if (centavos === null || centavos === undefined) return '';
  const inteiro = Math.trunc(centavos / 100), resto = centavos % 100;
  return resto ? `${inteiro},${String(resto).padStart(2, '0')}` : String(inteiro);
}
