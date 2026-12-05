import assert from "node:assert/strict";
import { test } from "node:test";
import { comporProposta, LIMITE_CENTAVOS, LIMITE_CONVIDADOS, reaisParaCentavos, type EntradaComposicao } from "./composicao.ts";
import { PropostaError } from "./erros.ts";

const base = (extra: Partial<EntradaComposicao> = {}): EntradaComposicao => ({
  convidados: 40,
  minimoFaturavel: 50,
  cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionaisCentavos: [],
  forma: "PIX_AVISTA",
  descontoPercentual: 10,
  ...extra,
});

function recusa(entrada: EntradaComposicao, codigo: string) {
  assert.throws(() => comporProposta(entrada), (erro: unknown) => erro instanceof PropostaError && erro.code === codigo, codigo);
}

test("composição: tabela de casos em centavos inteiros", () => {
  const casos: Array<[string, Partial<EntradaComposicao>, Partial<ReturnType<typeof comporProposta>>]> = [
    // Faturados = max(reais, mínimo): 40 reais com mínimo 50 cobram 50.
    ["mínimo acima dos reais", {}, { faturados: 50, pacoteCentavos: 499_500, totalCentavos: 499_500, descontoCentavos: 49_950, valorContratoCentavos: 449_550 }],
    ["reais acima do mínimo", { convidados: 60, minimoFaturavel: 1 }, { faturados: 60, pacoteCentavos: 599_400 }],
    ["valor fechado ignora faturados", { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 350_000 } }, { faturados: 50, pacoteCentavos: 350_000, valorContratoCentavos: 315_000 }],
    ["adicionais somam ao total", { adicionaisCentavos: [2_500, 0, 10_001], descontoPercentual: 0 }, { adicionaisCentavos: 12_501, totalCentavos: 512_001, descontoCentavos: 0, valorContratoCentavos: 512_001 }],
    // Arredondamento do repositório: floor((c × (100 − p) + 50) / 100).
    ["resto de um centavo", { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 1 }, descontoPercentual: 10 }, { totalCentavos: 1, descontoCentavos: 0, valorContratoCentavos: 1 }],
    ["meio centavo arredonda para cima", { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 1 }, descontoPercentual: 50 }, { descontoCentavos: 0, valorContratoCentavos: 1 }],
    ["desconto de 3% com resto", { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 333 }, descontoPercentual: 3, forma: "PIX_PARCELADO" }, { descontoCentavos: 10, valorContratoCentavos: 323 }],
    ["cartão sem desconto", { forma: "CARTAO_CIELO", descontoPercentual: 0 }, { descontoCentavos: 0, valorContratoCentavos: 499_500 }],
    ["no limite monetário", { cobranca: { modo: "VALOR_FECHADO", valorCentavos: LIMITE_CENTAVOS }, descontoPercentual: 0 }, { totalCentavos: LIMITE_CENTAVOS, valorContratoCentavos: LIMITE_CENTAVOS }],
  ];
  for (const [rotulo, extra, esperado] of casos) {
    const r = comporProposta(base(extra));
    for (const [campo, valor] of Object.entries(esperado)) assert.equal(r[campo as keyof typeof r], valor, `${rotulo}: ${campo}`);
    assert.equal(r.totalCentavos, r.pacoteCentavos + r.adicionaisCentavos, `${rotulo}: total`);
    assert.equal(r.valorContratoCentavos + r.descontoCentavos, r.totalCentavos, `${rotulo}: contrato + desconto`);
    for (const valor of Object.values(r)) assert.ok(Number.isSafeInteger(valor), `${rotulo}: inteiro`);
  }
});

test("composição: recusas (100% de desconto, arredondamento para zero, limites e entradas inválidas)", () => {
  recusa(base({ descontoPercentual: 100 }), "CONTRATO_ABAIXO_DE_UM_CENTAVO");
  // 1 centavo com 51%: floor((49 + 50) / 100) = 0.
  recusa(base({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: 1 }, descontoPercentual: 51 }), "CONTRATO_ABAIXO_DE_UM_CENTAVO");
  recusa(base({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: LIMITE_CENTAVOS }, adicionaisCentavos: [1] }), "VALOR_FORA_DOS_LIMITES");
  recusa(base({ cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: LIMITE_CENTAVOS }, convidados: 2, minimoFaturavel: 1 }), "VALOR_FORA_DOS_LIMITES");
  recusa(base({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: 0 } }), "VALOR_FORA_DOS_LIMITES");
  recusa(base({ cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 10.5 } }), "VALOR_FORA_DOS_LIMITES");
  recusa(base({ adicionaisCentavos: [-1] }), "VALOR_FORA_DOS_LIMITES");
  recusa(base({ minimoFaturavel: 0 }), "MINIMO_FATURAVEL_INVALIDO");
  recusa(base({ convidados: 0 }), "CONVIDADOS_INVALIDOS");
  recusa(base({ convidados: 2.5 }), "CONVIDADOS_INVALIDOS");
  recusa(base({ descontoPercentual: 101 }), "DESCONTO_INVALIDO");
  recusa(base({ descontoPercentual: 2.5 }), "DESCONTO_INVALIDO");
  recusa(base({ forma: "BOLETO" as never }), "CONDICAO_PAGAMENTO_INVALIDA");
});

test("composição: reais para centavos é exato e recusa mais de duas casas", () => {
  assert.equal(reaisParaCentavos("0.01", "x"), 1);
  assert.equal(reaisParaCentavos(99.9, "x"), 9_990);
  assert.equal(reaisParaCentavos("9999999999.99", "x"), LIMITE_CENTAVOS);
  assert.equal(reaisParaCentavos(0, "x", 0), 0);
  for (const ruim of ["0.001", "10000000000.00", "-1", "1e3", " ", "abc"]) assert.throws(() => reaisParaCentavos(ruim, "x"), PropostaError, ruim);
  assert.throws(() => reaisParaCentavos(0.1 + 0.2, "x"), PropostaError);
  assert.throws(() => reaisParaCentavos(0, "x"), PropostaError);
});

test("composição: convidados no limite do smallint (32767) entram; 32768 não (R1 P1-2)", () => {
  assert.equal(LIMITE_CONVIDADOS, 32_767);
  assert.equal(comporProposta(base({ convidados: 32_767, minimoFaturavel: 32_767, cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 1 } })).faturados, 32_767);
  // Valor fechado com poucos convidados reais e mínimo faturável no limite.
  const fechado = comporProposta(base({ convidados: 2, minimoFaturavel: 32_767, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 } }));
  assert.deepEqual({ faturados: fechado.faturados, pacote: fechado.pacoteCentavos }, { faturados: 32_767, pacote: 500_000 });
  recusa(base({ convidados: 32_768, minimoFaturavel: 1 }), "CONVIDADOS_INVALIDOS");
  recusa(base({ convidados: 2, minimoFaturavel: 32_768 }), "MINIMO_FATURAVEL_INVALIDO");
  recusa(base({ convidados: 2, minimoFaturavel: 32_768, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 } }), "MINIMO_FATURAVEL_INVALIDO");
});
