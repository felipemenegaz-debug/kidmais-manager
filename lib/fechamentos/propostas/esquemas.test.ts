import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { cancelarSchema, daDataSchema, entradaPropostaSchema, listarSchema, novoLinkSchema, publicarSchema } from "./esquemas.ts";

const entrada = (extra: Record<string, unknown> = {}) => ({
  nomeReferencia: "  Festa da Lia  ",
  unidadeId: null,
  data: "2027-03-10",
  configuracaoId: randomUUID(),
  inicio: "10:00",
  fim: "14:00",
  ajusteMinutos: 0,
  pacote: "completa",
  convidados: 40,
  minimoFaturavel: 50,
  cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: "PULA_PULA", quantidade: 1 }],
  formaPagamento: "PIX_AVISTA",
  validaAte: "2027-03-01T23:59:00-03:00",
  motivoInterno: "Cliente indicada, negociado",
  ...extra,
});

const recusa = (schema: { safeParse(v: unknown): { success: boolean } }, valor: unknown, rotulo: string) =>
  assert.equal(schema.safeParse(valor).success, false, rotulo);

test("esquemas: entrada válida é aparada e aceita; dinheiro só em centavos inteiros", () => {
  const r = entradaPropostaSchema.parse(entrada());
  assert.equal(r.nomeReferencia, "Festa da Lia");
  assert.equal(entradaPropostaSchema.safeParse(entrada({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: 350_000 } })).success, true);
  assert.equal(entradaPropostaSchema.safeParse(entrada({ formaPagamento: "PIX_PARCELADO", condicaoPix: { entradaCentavos: 0, parcelaCentavos: 10_000, quantidadeParcelas: 3 } })).success, true);
  recusa(entradaPropostaSchema, entrada({ cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 99.9 } }), "centavos fracionados");
  recusa(entradaPropostaSchema, entrada({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: 0 } }), "zero");
  recusa(entradaPropostaSchema, entrada({ cobranca: { modo: "POR_CONVIDADO", valorCentavos: 100 } }), "campo do outro modo");
  recusa(entradaPropostaSchema, entrada({ cobranca: { modo: "DESCONTO", valorCentavos: 100 } }), "modo desconhecido");
});

test("esquemas: estritos (chave desconhecida, empresa ou usuário vindos do corpo) e recusas de campo", () => {
  recusa(entradaPropostaSchema, entrada({ empresaId: randomUUID() }), "empresa no corpo");
  recusa(entradaPropostaSchema, entrada({ descontoPercentual: 10 }), "desconto livre");
  recusa(entradaPropostaSchema, entrada({ adicionais: [{ codigo: "PULA_PULA", quantidade: 1, valor: 1 }] }), "preço de adicional no corpo");
  recusa(entradaPropostaSchema, entrada({ adicionais: [{ codigo: "A", quantidade: 1 }, { codigo: "A", quantidade: 2 }] }), "adicional repetido");
  recusa(entradaPropostaSchema, entrada({ condicaoPix: { entradaCentavos: 0, parcelaCentavos: 1, quantidadeParcelas: 2 } }), "condição Pix sem Pix parcelado");
  recusa(entradaPropostaSchema, entrada({ data: "2027-02-31" }), "data de calendário");
  recusa(entradaPropostaSchema, entrada({ inicio: "24:00" }), "hora");
  recusa(entradaPropostaSchema, entrada({ convidados: 0 }), "convidados");
  recusa(entradaPropostaSchema, entrada({ minimoFaturavel: 1.5 }), "mínimo faturável");
  recusa(entradaPropostaSchema, entrada({ validaAte: "2027-03-01T23:59:00" }), "validade sem fuso");
  recusa(entradaPropostaSchema, entrada({ motivoInterno: "  ok  " }), "motivo curto depois de aparar");
  recusa(entradaPropostaSchema, entrada({ nomeReferencia: "   " }), "nome vazio");
  recusa(entradaPropostaSchema, entrada({ formaPagamento: "BOLETO" }), "forma");
});

test("esquemas: publicação, cancelamento, novo link, lista e data", () => {
  const chave = "pub-2027-03-10-abcdef";
  assert.equal(publicarSchema.safeParse({ ...entrada(), chavePublicacao: chave, versaoBaseEsperada: null }).success, true);
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave }, "base esperada obrigatória (pode ser null)");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: "curta", versaoBaseEsperada: null }, "chave curta");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, versaoBaseEsperada: null, token: "x" }, "chave desconhecida");
  assert.equal(cancelarSchema.safeParse({ motivo: "Cliente desistiu" }).success, true);
  recusa(cancelarSchema, { motivo: "no" }, "motivo curto");
  assert.equal(novoLinkSchema.safeParse({}).success, true);
  recusa(novoLinkSchema, { token: "x" }, "novo link sem campos");
  assert.equal(listarSchema.safeParse({ situacao: "EXPIRADA", unidadeId: null, data: null, busca: " lia ", limite: 50 }).success, true);
  recusa(listarSchema, { situacao: "PERDIDA", unidadeId: null, data: null, busca: null, limite: 50 }, "situação");
  recusa(listarSchema, { situacao: null, unidadeId: null, data: null, busca: null, limite: 500 }, "limite");
  assert.equal(daDataSchema.safeParse({ data: "2027-03-10", unidadeId: null }).success, true);
  recusa(daDataSchema, { data: "", unidadeId: null }, "data vazia");
});

test("esquemas: convidados até 32767 e filtro de unidade (todas, PRINCIPAL ou UUID) (R1 P1-2 e P2-5)", () => {
  assert.equal(entradaPropostaSchema.safeParse(entrada({ convidados: 32_767, minimoFaturavel: 32_767 })).success, true);
  assert.equal(entradaPropostaSchema.safeParse(entrada({ convidados: 2, minimoFaturavel: 32_767, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 } })).success, true);
  recusa(entradaPropostaSchema, entrada({ convidados: 32_768, minimoFaturavel: 1 }), "convidados 32768");
  recusa(entradaPropostaSchema, entrada({ convidados: 2, minimoFaturavel: 32_768 }), "mínimo 32768");
  recusa(publicarSchema, { ...entrada({ minimoFaturavel: 32_768 }), chavePublicacao: "pub-2027-03-10-abcdef", versaoBaseEsperada: null }, "publicar mínimo 32768");
  const lista = { situacao: null, data: null, busca: null, limite: 50 };
  for (const unidadeId of [null, "PRINCIPAL", randomUUID()]) {
    assert.equal(listarSchema.safeParse({ ...lista, unidadeId }).success, true, String(unidadeId));
    assert.equal(daDataSchema.safeParse({ data: "2027-03-10", unidadeId }).success, true, String(unidadeId));
  }
  for (const unidadeId of ["principal", "TODAS", "x"]) {
    recusa(listarSchema, { ...lista, unidadeId }, unidadeId);
    recusa(daDataSchema, { data: "2027-03-10", unidadeId }, unidadeId);
  }
});

test("esquemas: UUID em qualquer grafia sai canônico em minúsculas; PRINCIPAL fica literal (R2 P2-4)", () => {
  const [u, c, s, e, v] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const r = publicarSchema.parse({
    ...entrada({ unidadeId: u.toUpperCase(), configuracaoId: c.toUpperCase(), salaoId: s.toUpperCase(),
      adicionais: [{ codigo: "PULA_PULA", quantidade: 1, escolhas: [e.toUpperCase()] }] }),
    chavePublicacao: "pub-2027-03-10-abcdef", versaoBaseEsperada: v.toUpperCase(),
  });
  assert.deepEqual([r.unidadeId, r.configuracaoId, r.salaoId, r.adicionais[0].escolhas?.[0], r.versaoBaseEsperada], [u, c, s, e, v]);
  const lista = { situacao: null, data: null, busca: null, limite: 50 };
  assert.equal(listarSchema.parse({ ...lista, unidadeId: u.toUpperCase() }).unidadeId, u);
  assert.equal(daDataSchema.parse({ data: "2027-03-10", unidadeId: u.toUpperCase() }).unidadeId, u);
  assert.equal(listarSchema.parse({ ...lista, unidadeId: "PRINCIPAL" }).unidadeId, "PRINCIPAL");
});
