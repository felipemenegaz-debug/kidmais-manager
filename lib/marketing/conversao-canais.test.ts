import test from "node:test";
import assert from "node:assert/strict";
import {
  entradaDetalheConversao, entradaDetalheConversaoCopiloto, entradaResumoConversao, entradaResumoConversaoCopiloto, codigoEstruturalParaIa, mascararConversaoParaIa, paraPedido, pedidoDaUrl,
  FORMATO_CHAVE_LINHA, periodoDoPedido,
} from "./conversao-canais.ts";
import { chaveOrigem, montarResumoConversao, type BaseConversao } from "./conversao-campanha.ts";
import { MarketingError } from "./erros.ts";
import { podeLerFinanceiro, PAPEIS_LEITURA_FINANCEIRA } from "../financeiro/leitura.ts";

const AGORA = new Date("2026-12-03T02:30:00Z"); // 02/12 23:30 em São Paulo
const UNIDADE = "11111111-1111-4111-8111-111111111111";
const codigo = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof MarketingError ? `${e.code}:${e.httpStatus}` : String(e); } return "ok"; };

test("pedido da URL: período padrão igual ao do resumo; unidade e detalhe validados; referência não é parâmetro (rodada 3)", () => {
  assert.deepEqual(pedidoDaUrl(new URLSearchParams(), false, AGORA), { de: "2026-11-03", ate: "2026-12-02", unidadeId: null });
  // Simplificação 1: "referencia" na URL é ignorada (a leitura é sempre a de hoje), inclusive malformada.
  for (const referencia of ["2026-12-01", "01/12/2026", "2027-02-31"]) {
    assert.deepEqual(pedidoDaUrl(new URLSearchParams({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE, referencia }), false, AGORA),
      { de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE });
  }
  const CAMPANHA = "campanha:22222222-2222-4222-8222-222222222222";
  const det = pedidoDaUrl(new URLSearchParams({ de: "2026-11-01", ate: "2026-11-30", leitura: "SAFRA", indicador: "contratos", linha: CAMPANHA }), true, AGORA);
  assert.deepEqual(det.detalhe, { leitura: "SAFRA", indicador: "contratos", linha: CAMPANHA });
  // Parâmetros do detalhe são ignorados no resumo (não viram pedido de detalhe).
  assert.equal(pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "contratos", linha: "total" }), false, AGORA).detalhe, undefined);
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ unidadeId: "abc" }), false, AGORA)), "MARKETING_UNIDADE_INVALIDA:404");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ de: "2026-1-01" }), false, AGORA)), "MARKETING_PERIODO_INVALIDO:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "OUTRA", indicador: "contratos", linha: "total" }), true, AGORA)), "MARKETING_LEITURA_INVALIDA:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "x;drop", linha: "total" }), true, AGORA)), "MARKETING_INDICADOR_INVALIDO:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "contratos" }), true, AGORA)), "MARKETING_LINHA_INVALIDA:400");
});

test("schemas estritos: empresa nunca vem do pedido; Copiloto não aceita unidade (vem da tela)", () => {
  const p = { de: "2026-11-01", ate: "2026-11-30" };
  assert.ok(entradaResumoConversao.safeParse(p).success);
  assert.ok(entradaResumoConversao.safeParse({ ...p, unidadeId: UNIDADE }).success);
  for (const schema of [entradaResumoConversao, entradaDetalheConversao, entradaResumoConversaoCopiloto, entradaDetalheConversaoCopiloto]) {
    assert.equal(schema.safeParse({ ...p, empresaId: UNIDADE, leitura: "SAFRA", indicador: "contratos", linha: "total" }).success, false);
  }
  assert.equal(entradaResumoConversaoCopiloto.safeParse({ ...p, unidadeId: UNIDADE }).success, false);
  assert.equal(entradaDetalheConversaoCopiloto.safeParse({ ...p, unidadeId: UNIDADE, leitura: "SAFRA", indicador: "contratos", linha: "total" }).success, false);
  assert.equal(entradaResumoConversao.safeParse({ ...p, unidadeId: "abc" }).success, false);
  assert.deepEqual(paraPedido(p), { ...p, unidadeId: null });
  // Simplificação 1: referência não é entrada pública em nenhum canal.
  for (const schema of [entradaResumoConversao, entradaResumoConversaoCopiloto]) assert.equal(schema.safeParse({ ...p, referencia: "2026-12-01" }).success, false);
  // Simplificação 2: o Copiloto não aceita campanha.
  assert.equal(entradaResumoConversaoCopiloto.safeParse({ ...p, campanha: "Primavera" }).success, false);
});

test("porta financeira única: papéis administrativos leem valores; os demais não", () => {
  assert.deepEqual([...PAPEIS_LEITURA_FINANCEIRA], ["ADMINISTRATIVO", "REPRESENTANTE_AUTORIZADO"]);
  for (const papel of PAPEIS_LEITURA_FINANCEIRA) assert.equal(podeLerFinanceiro({ papelAtual: papel }), true);
  for (const papel of ["OPERACIONAL", "ATENDIMENTO", "FAMILIA", ""]) assert.equal(podeLerFinanceiro({ papelAtual: papel as never }), false);
});

test("rodada 1 (P3-2): data civil real nos schemas e na URL", () => {
  for (const schema of [entradaResumoConversao, entradaResumoConversaoCopiloto]) {
    assert.equal(schema.safeParse({ de: "2027-02-01", ate: "2027-02-31" }).success, false);
    assert.equal(schema.safeParse({ de: "2028-02-01", ate: "2028-02-29" }).success, true);
  }
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ de: "2027-02-01", ate: "2027-02-31" }), false, AGORA)), "MARKETING_PERIODO_INVALIDO:400");
});

test("rodada 1 (P1-1): Copiloto com período opcional = período padrão do painel", () => {
  assert.ok(entradaResumoConversaoCopiloto.safeParse({}).success);
  assert.deepEqual(periodoDoPedido({}, AGORA), { de: "2026-11-03", ate: "2026-12-02" });
  assert.deepEqual(periodoDoPedido({}, AGORA), (({ de, ate }) => ({ de, ate }))(pedidoDaUrl(new URLSearchParams(), false, AGORA)));
  assert.deepEqual(periodoDoPedido({ de: "2026-10-01", ate: "2026-10-31" }, AGORA), { de: "2026-10-01", ate: "2026-10-31" });
});

test("rodada 1 (P1-4): mascarador da IA no resumo — nome das lacunas e motivo das correções; números iguais", () => {
  const pii = "bia@exemplo.com (61) 99876-5432 987.654.321-00";
  const b: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, sinais: [], lancamentos: [],
    oportunidades: [{ id: "k1", tipo: "CONTATO", contatoId: "k1", fechamentoId: null, clienteId: null, nome: "Bia " + pii, clienteChave: null, telefone: null,
      clienteTelefone: null, contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: null, campanhaNome: null, origemCodigo: null,
      fonteAtribuicao: "CONTATO", atribuicaoAlvo: "CONTATO:k1", propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: false,
      perdidaEm: null, perdaMotivo: null, anonimizado: false }],
    contratos: [{ id: "c1", oportunidadeId: "k1", nome: "Bia " + pii, assinadoEm: null, canceladoEm: null, valorCentavos: 100, importado: true }],
    correcoes: [{ id: "x1", alvoTipo: "CONTATO", alvoId: "k1", data: "2026-12-10", registradoEm: "2026-12-10T10:00:00Z", motivo: "pediu " + pii, autor: "Gestora",
      anonimizada: false, anterior: { campanhaId: null, campanhaNome: null, origemCodigo: "DESCONHECIDA" }, nova: { campanhaId: null, campanhaNome: null, origemCodigo: "INSTAGRAM" } }],
  };
  const painel = montarResumoConversao(b, { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: AGORA });
  assert.ok(JSON.stringify(painel).includes("bia@exemplo.com"), "a tela mantém o texto integral");
  const ia = mascararConversaoParaIa(painel);
  const json = JSON.stringify(ia);
  for (const v of ["bia@exemplo.com", "99876-5432", "987.654.321-00"]) assert.ok(!json.includes(v), "vazou " + v);
  assert.ok(ia.correcoesDepoisDoPeriodo.itens[0].motivo?.startsWith("pediu"));
  assert.deepEqual(ia.safra, painel.safra);
  assert.deepEqual(ia.movimento, painel.movimento);
  assert.equal(ia.lacunas.semDataDeAssinatura.quantidade, painel.lacunas.semDataDeAssinatura.quantidade);
});

/** Base com dado pessoal fictício em TODO texto livre: nome, campanha, autor, motivo da perda e motivo da correção. */
function baseComDadosPessoais(pii: string): BaseConversao {
  const op = (id: string, extra: Partial<BaseConversao["oportunidades"][number]>) => ({
    id, tipo: "CONTATO" as const, contatoId: id, fechamentoId: null, clienteId: null, nome: "Bia " + pii, clienteChave: null, telefone: null,
    clienteTelefone: null, contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: "c-" + id, campanhaNome: "Promo " + pii,
    origemCodigo: "INSTAGRAM", fonteAtribuicao: "CONTATO", atribuicaoAlvo: "CONTATO:" + id, propostaRegistradaEm: "2026-11-12", propostaConversaEm: null,
    propostaInferidaEm: null, perdida: false, perdidaEm: null, perdaMotivo: null, anonimizado: false, ...extra,
  });
  return {
    medidoDesde: "2026-11-01", conversasSemCartao: 0,
    oportunidades: [op("k1", {}), op("k2", { perdida: true, perdidaEm: "2026-11-20", perdaMotivo: "caro " + pii }),
      op("k3", { campanhaId: null, campanhaNome: null, origemCodigo: null, atribuicaoAlvo: null })],
    contratos: [{ id: "c1", oportunidadeId: "k1", nome: "Bia " + pii, assinadoEm: "2026-11-15", canceladoEm: "2026-11-25", valorCentavos: 100, importado: false },
      { id: "c2", oportunidadeId: "k1", nome: "Bia " + pii, assinadoEm: null, canceladoEm: null, valorCentavos: 100, importado: false }],
    lancamentos: [{ id: "l1", contratoId: "c1", tipo: "RECEBIMENTO", em: "2026-11-16", centavos: 50 }],
    sinais: [{ id: "s1", oportunidadeId: "k1", nome: "Bia " + pii, em: "2026-11-14", centavos: 30 }],
    correcoes: [{ id: "x1", alvoTipo: "CONTATO", alvoId: "k1", data: "2026-12-10", registradoEm: "2026-12-10T10:00:00Z", motivo: "pediu " + pii, autor: "Gestora " + pii,
      anonimizada: false, anterior: { campanhaId: "c-old", campanhaNome: "Antiga " + pii, origemCodigo: "DESCONHECIDA" },
      nova: { campanhaId: "c-k1", campanhaNome: "Promo " + pii, origemCodigo: "INSTAGRAM" } }],
  };
}
const DADOS_PESSOAIS_FICTICIOS = ["bia.teste@exemplo.com", "(61) 99876-5432", "987.654.321-00"];
const PEDACOS_VAZADOS = ["bia.teste@exemplo.com", "99876-5432", "987.654.321-00", "98765432100"];

test("rodada 2 (classe 2): mascarador profundo — JSON completo do resumo e de todo detalhe sem e-mail, telefone ou CPF", async () => {
  const { INDICADORES_SAFRA, INDICADORES_MOVIMENTO, montarDetalheConversao } = await import("./conversao-campanha.ts");
  const b = baseComDadosPessoais(DADOS_PESSOAIS_FICTICIOS.join(" "));
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: AGORA };
  const painel = montarResumoConversao(b, filtro);
  const telas = [painel, ...(["SAFRA", "MOVIMENTO"] as const).flatMap((leitura) =>
    Object.keys(leitura === "SAFRA" ? INDICADORES_SAFRA : INDICADORES_MOVIMENTO).flatMap((indicador) =>
      // Rodada 3: só as chaves que existem em cada leitura (outra chave é recusada).
      [...(leitura === "SAFRA" ? painel.safra : painel.movimento).linhas.map((l) => l.chave), "total"].map((linha) => montarDetalheConversao(b, filtro, { leitura, indicador, linha }))))];
  assert.ok(painel.safra.linhas.some((l) => l.chave === "nao_registrada") && painel.safra.linhas.some((l) => l.chave === "campanha:c-k1"));
  const textoTela = JSON.stringify(telas);
  for (const campo of ["Bia ", "Promo ", "Gestora ", "pediu ", "caro ", "Antiga "]) assert.ok(textoTela.includes(campo + DADOS_PESSOAIS_FICTICIOS[0]), "a tela mantém " + campo);
  for (const t of telas) {
    const ia = mascararConversaoParaIa(t);
    const json = JSON.stringify(ia);
    for (const v of PEDACOS_VAZADOS) assert.ok(!json.includes(v), "vazou " + v + " em " + ("indicador" in t ? t.indicador : "resumo"));
    // Estrutura intacta: mascarar só troca texto livre; números, ids, datas e códigos idênticos.
    const numeros = (x: unknown): unknown => JSON.parse(JSON.stringify(x), (_k, v) => (typeof v === "string" ? undefined : v));
    assert.deepEqual(numeros(ia), numeros(t));
  }
  const ia = mascararConversaoParaIa(painel);
  const linha = ia.safra.linhas.find((l) => l.campanhaId === "c-k1");
  assert.ok(linha?.campanhaNome?.startsWith("Promo "), "nome de campanha mascarado, não apagado");
  assert.equal(linha?.chave, "campanha:c-k1");
  assert.equal(ia.correcoesDepoisDoPeriodo.itens[0].autor?.startsWith("Gestora "), true);
  assert.equal(ia.filtros.de, "2026-11-01");
  // Campo futuro (descrição, nota) nasce mascarado: lista de permissão, não de bloqueio.
  const futuro = mascararConversaoParaIa({ ...painel, descricao: "campanha " + DADOS_PESSOAIS_FICTICIOS.join(" "), notas: ["ligar " + DADOS_PESSOAIS_FICTICIOS[1]] } as typeof painel);
  for (const v of PEDACOS_VAZADOS) assert.ok(!JSON.stringify(futuro).includes(v), "campo novo vazou " + v);
});

test("revisão adversarial (classe 2): código de origem personalizada derivado de texto com telefone ou CPF não sai para a IA", () => {
  const ORIGEM = "P_INDICACAO_BIA_61_99876_5432";
  assert.equal(codigoEstruturalParaIa(ORIGEM), "P_INDICACAO_BIA_OCULTO");
  assert.equal(codigoEstruturalParaIa("origem:P_CPF_987_654_321_00"), "origem:P_CPF_OCULTO");
  for (const igual of ["origem:INSTAGRAM", "P_PROMO_2026", "campanha:11111111-1111-4111-8111-111111111111", "2026-11-30", "SEM_P_123456"]) assert.equal(codigoEstruturalParaIa(igual), igual);
  const base: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [], contratos: [],
    oportunidades: [{ id: "k1", tipo: "CONTATO", contatoId: "k1", fechamentoId: null, clienteId: null, nome: "Ana", clienteChave: null, telefone: null, clienteTelefone: null,
      contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: null, campanhaNome: null, origemCodigo: ORIGEM, fonteAtribuicao: "CONTATO",
      atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: false, perdidaEm: null, perdaMotivo: null, anonimizado: false }],
  } as BaseConversao;
  const painel = montarResumoConversao(base, { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: false }, agora: AGORA });
  assert.ok(JSON.stringify(painel).includes("99876_5432"), "a tela mantém o código");
  const ia = JSON.stringify(mascararConversaoParaIa(painel));
  for (const v of ["99876", "5432", "61_99876"]) assert.ok(!ia.includes(v), "vazou " + v);
  assert.ok(ia.includes("P_INDICACAO_BIA_OCULTO"), "o rótulo estrutural sai ocultado");
  // Rodada 3 (simplificação 3): a chave da linha é opaca, nunca o código P_.
  assert.ok(ia.includes(JSON.stringify(chaveOrigem(ORIGEM))));
  assert.ok(!/"chave":"origem:P_/.test(ia));
});

test("rodada 3 (simplificação 3): chave pública da linha validada pelo formato nos três canais; erro genérico sem eco", () => {
  const validas = ["total", "desconhecida", "nao_registrada", "anterior", "campanha:22222222-2222-4222-8222-222222222222", chaveOrigem("P_X_1"), chaveOrigem("INSTAGRAM")];
  const invalidas = ["origem:P_INDICACAO_BIA_61", "origem:INSTAGRAM", "campanha:x", "<script>alert(1)</script>", "TOTAL", "origem:" + "a".repeat(13), "x".repeat(65)];
  for (const v of validas) assert.match(v, FORMATO_CHAVE_LINHA);
  const base = { de: "2026-11-01", ate: "2026-11-30", leitura: "SAFRA", indicador: "contratos" };
  for (const linha of invalidas) {
    assert.doesNotMatch(linha, FORMATO_CHAVE_LINHA);
    for (const schema of [entradaDetalheConversao, entradaDetalheConversaoCopiloto]) assert.equal(schema.safeParse({ ...base, linha }).success, false, linha);
    try { pedidoDaUrl(new URLSearchParams({ ...base, linha }), true, AGORA); assert.fail("aceitou " + linha); } catch (e) {
      assert.ok(e instanceof MarketingError && e.code === "MARKETING_LINHA_INVALIDA" && e.message === "Linha desconhecida.", linha);
      assert.ok(!JSON.stringify({ m: e.message, d: e.details }).includes(linha), "ecoou " + linha);
    }
  }
});
