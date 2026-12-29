import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { cancelarSchema, daDataSchema, entradaConjuntoSchema, entradaPropostaSchema, listarSchema, novoLinkSchema, publicarConjuntoSchema, publicarSchema, salvarRascunhoSchema, temOpcoes } from "./esquemas.ts";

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

test("esquemas: ajusteMinutos vai até o último minuto do dia (horário livre conta desde 00:00)", () => {
  for (const ajusteMinutos of [-720, -30, 0, 720, 900, 1439]) assert.equal(entradaPropostaSchema.safeParse(entrada({ ajusteMinutos })).success, true, String(ajusteMinutos));
  for (const ajusteMinutos of [-721, 1440, 90.5]) recusa(entradaPropostaSchema, entrada({ ajusteMinutos }), String(ajusteMinutos));
});

/** r3 (Astra r2 P1): assinatura das condições devolvida pela prévia (sha256 em hexadecimal). */
const ASS = "d".repeat(64);

test("esquemas r3: publicação exige a assinatura das condições da prévia, no formato sha256", () => {
  const base = { ...entrada(), chavePublicacao: "pub-2027-03-10-abcdef", estadoEsperado: { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: null, geracaoLink: null } };
  assert.equal(publicarSchema.safeParse({ ...base, assinaturaCondicoes: ASS }).success, true);
  recusa(publicarSchema, base, "sem assinatura");
  recusa(publicarSchema, { ...base, assinaturaCondicoes: null }, "assinatura nula");
  recusa(publicarSchema, { ...base, assinaturaCondicoes: "D".repeat(64) }, "assinatura em maiúsculas");
  recusa(publicarSchema, { ...base, assinaturaCondicoes: "d".repeat(63) }, "assinatura curta");
});

test("esquemas: publicação, cancelamento, novo link, lista e data", () => {
  const chave = "pub-2027-03-10-abcdef";
  const estado = { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: "a".repeat(64), geracaoLink: null };
  assert.equal(publicarSchema.safeParse({ ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: estado }).success, true);
  // r4 (troca de desenho): estado esperado OBRIGATÓRIO e estrito em toda gravação; sem ramo legado.
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS }, "estado esperado obrigatório");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, versaoBaseEsperada: null }, "versaoBaseEsperada não existe mais");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { situacao: "RASCUNHO", versaoVigenteId: null, geracaoLink: null } }, "marca ausente (null explícito)");
  // r5 (Astra r4 P1): a geração do link é o quarto campo, obrigatório (null explícito sem link) e no formato da marca.
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: null } }, "geração ausente (null explícito)");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { ...estado, geracaoLink: "2026-12-05T10:00:00Z" } }, "geração fora do formato");
  assert.equal(novoLinkSchema.safeParse({ estadoEsperado: { situacao: "EMITIDA", versaoVigenteId: randomUUID(), marcaRascunho: null, geracaoLink: "b".repeat(64) } }).success, true);
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { ...estado, marcaRascunho: "xyz" } }, "marca fora do formato");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { ...estado, situacao: "EXPIRADA" } }, "situação só de leitura");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: { ...estado, extra: 1 } }, "estado com chave desconhecida");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: "curta", assinaturaCondicoes: ASS, estadoEsperado: estado }, "chave curta");
  recusa(publicarSchema, { ...entrada(), chavePublicacao: chave, assinaturaCondicoes: ASS, estadoEsperado: estado, token: "x" }, "chave desconhecida");
  assert.equal(salvarRascunhoSchema.safeParse({ ...entrada(), estadoEsperado: estado }).success, true);
  recusa(salvarRascunhoSchema, entrada(), "salvar sem estado");
  assert.equal(cancelarSchema.safeParse({ motivo: "Cliente desistiu", estadoEsperado: estado }).success, true);
  recusa(cancelarSchema, { motivo: "Cliente desistiu" }, "cancelar sem estado");
  recusa(cancelarSchema, { motivo: "no", estadoEsperado: estado }, "motivo curto");
  assert.equal(novoLinkSchema.safeParse({ estadoEsperado: { situacao: "EMITIDA", versaoVigenteId: randomUUID(), marcaRascunho: null, geracaoLink: "c".repeat(64) } }).success, true);
  recusa(novoLinkSchema, {}, "novo link sem estado");
  recusa(novoLinkSchema, { estadoEsperado: estado, token: "x" }, "novo link com chave desconhecida");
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
  recusa(publicarSchema, { ...entrada({ minimoFaturavel: 32_768 }), chavePublicacao: "pub-2027-03-10-abcdef", assinaturaCondicoes: ASS, estadoEsperado: { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: null, geracaoLink: null } }, "publicar mínimo 32768");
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
    chavePublicacao: "pub-2027-03-10-abcdef", assinaturaCondicoes: ASS, estadoEsperado: { situacao: "EMITIDA", versaoVigenteId: v.toUpperCase(), marcaRascunho: null, geracaoLink: null },
  });
  assert.deepEqual([r.unidadeId, r.configuracaoId, r.salaoId, r.adicionais[0].escolhas?.[0], r.estadoEsperado.versaoVigenteId], [u, c, s, e, v]);
  const lista = { situacao: null, data: null, busca: null, limite: 50 };
  assert.equal(listarSchema.parse({ ...lista, unidadeId: u.toUpperCase() }).unidadeId, u);
  assert.equal(daDataSchema.parse({ data: "2027-03-10", unidadeId: u.toUpperCase() }).unidadeId, u);
  assert.equal(listarSchema.parse({ ...lista, unidadeId: "PRINCIPAL" }).unidadeId, "PRINCIPAL");
});

test("orçamento com opções (186): 2 ou 3, recomendada dentro da lista, nomes diferentes, sem campo de opção no comum nem o contrário", () => {
  const comum = Object.fromEntries(Object.entries(entrada()).filter(([k]) => !["fim", "pacote", "cobranca", "adicionais"].includes(k)));
  const opcao = (nome: string, extra: Record<string, unknown> = {}) => ({ nome, pacote: "completa", cobranca: { modo: "VALOR_FECHADO", valorCentavos: 350_000 }, adicionais: [], ...extra });
  const conjunto = (extra: Record<string, unknown> = {}) => ({ ...comum, opcoes: [opcao(" Essencial "), opcao("Completa")], recomendada: 1, ...extra });
  const r = entradaConjuntoSchema.parse(conjunto());
  assert.deepEqual([r.opcoes.map((o) => o.nome), r.recomendada], [["Essencial", "Completa"], 1]);
  assert.equal(entradaConjuntoSchema.safeParse(conjunto({ opcoes: ["A", "B", "C"].map((n) => opcao(n)), recomendada: 2 })).success, true);
  for (const [rotulo, extra] of Object.entries({ "uma": { opcoes: [opcao("A")], recomendada: 0 }, "quatro": { opcoes: ["A", "B", "C", "D"].map((n) => opcao(n)) },
    "recomendada fora": { recomendada: 2 }, "sem recomendada": { recomendada: undefined }, "nome repetido": { opcoes: [opcao("Festa"), opcao("FESTA ")] },
    "nome vazio": { opcoes: [opcao("  "), opcao("B")] }, "nome longo": { opcoes: [opcao("x".repeat(41)), opcao("B")] }, "término no comum": { fim: "14:00" },
    "pacote no comum": { pacote: "completa" }, "data na opção": { opcoes: [opcao("A", { data: "2027-03-10" }), opcao("B")] }, "preço por fora": { opcoes: [opcao("A", { valorTabela: 1 }), opcao("B")] } })) {
    recusa(entradaConjuntoSchema, conjunto(extra), rotulo);
  }
  recusa(entradaPropostaSchema, { ...entrada(), opcoes: [] }, "um pacote com opções");
  recusa(publicarConjuntoSchema, conjunto(), "publicar sem chave, estado e assinatura");
  assert.deepEqual([temOpcoes(conjunto()), temOpcoes(entrada()), temOpcoes(null)], [true, false, false]);
});
