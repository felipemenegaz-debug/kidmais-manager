/* eslint-disable @typescript-eslint/no-explicit-any */
import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo } from "../../acessos/teste-carregador.ts";
const cache = new Map<string, Record<string, unknown>>();
const { conferirTotalTabelaVisto, contaDeTabela, revisaoComercial } = carregarModulo("lib/fechamentos/services/conta-tabela.ts", {}, cache) as typeof import("./conta-tabela");
const { FechamentoServiceError } = carregarModulo("lib/fechamentos/services/errors.ts", {}, cache) as typeof import("./errors");

// Resumo fictício no formato de calcularResumoComercial (valores em reais, como o cálculo devolve).
const resumo = (patch: any = {}) => ({
  valorTabelaPacoteBase: 6490, valorDescontoPacote: 649, valorTabelaPacoteAplicado: 5841, valorAdicionais: 180.5, valorTotalTabela: 6021.5,
  pacote: { desconto: { regraId: "regra", percentual: 10, titulo: "Terça", valor: 649 }, convidadosFaturados: 30, minimoFaturavelAplicado: true },
  adicionais: { itens: [{ nome: "Mesa de café", quantidade: 1, valorTotal: 180.5 }] },
  ...patch,
}) as any;

test("conta de tabela em centavos inteiros, com desconto, adicionais e mínimo faturável", () => {
  assert.deepEqual(contaDeTabela(resumo()), {
    valorBaseCentavos: 649000, descontoCentavos: 64900, descontoPercentual: 10, descontoTitulo: "Terça",
    adicionais: [{ nome: "Mesa de café", quantidade: 1, totalCentavos: 18050 }], adicionaisCentavos: 18050,
    totalTabelaCentavos: 602150, convidadosFaturados: 30, minimoFaturavelAplicado: true,
  });
  // Ponto flutuante do cálculo não vira centavo a mais ou a menos.
  assert.equal(contaDeTabela(resumo({ valorTotalTabela: 0.1 + 0.2 + 5841 - 0.3 })).totalTabelaCentavos, 584100);
  const semDesconto = contaDeTabela(resumo({ pacote: { desconto: { regraId: null, percentual: 0, titulo: null, valor: 0 }, convidadosFaturados: 20 } }));
  assert.equal(semDesconto.descontoTitulo, null); assert.equal(semDesconto.minimoFaturavelAplicado, false);
});

test("revisão comercial: mesma regra para prévia e criação", () => {
  assert.deepEqual(revisaoComercial(5841, 5841, "PIX_AVISTA" as any), { negociacao: false, exigida: false, motivos: [] });
  // Fração de centavo é recusada (como na criação), nunca arredondada para parecer tabela.
  assert.throws(() => revisaoComercial(5841, 5841.004, null), /precisão de centavos/);
  assert.deepEqual(revisaoComercial(5841, 5500, undefined), { negociacao: true, exigida: true, motivos: ["NEGOCIACAO"] });
  assert.deepEqual(revisaoComercial(5841, 6000, null).motivos, ["NEGOCIACAO"]);
  assert.deepEqual(revisaoComercial(5841, 5841, "PIX_PARCELADO"), { negociacao: false, exigida: true, motivos: ["PIX_PARCELADO"] });
  assert.deepEqual(revisaoComercial(5841, 5000, "PIX_PARCELADO").motivos, ["NEGOCIACAO", "PIX_PARCELADO"]);
});

test("total visto: ausente ou igual passa; diferente é 409 TOTAL_TABELA_MUDOU com antes e a conta nova", () => {
  const conta = contaDeTabela(resumo());
  conferirTotalTabelaVisto(undefined, conta);
  conferirTotalTabelaVisto(602150, conta);
  for (const visto of [602149, 602151, 584100]) {
    assert.throws(() => conferirTotalTabelaVisto(visto, conta), (e: any) => {
      assert(e instanceof FechamentoServiceError);
      assert.equal(e.code, "TOTAL_TABELA_MUDOU"); assert.equal(e.httpStatus, 409);
      assert.deepEqual(e.details, { antesCentavos: visto, conta });
      return true;
    });
  }
});
