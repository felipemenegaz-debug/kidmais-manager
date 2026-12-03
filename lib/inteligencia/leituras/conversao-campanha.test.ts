import test from "node:test";
import assert from "node:assert/strict";
import { montarDetalheConversao, montarResumoConversao, type BaseConversao } from "../../marketing/conversao-campanha.ts";
import { mascararConversaoParaIa } from "../../marketing/conversao-canais.ts";
import { conversaoCampanhas, detalharConversaoCampanhas, respostaConversao } from "./conversao-campanha.ts";
import { chaveProibida, manifestoLeitura, saidaValida } from "../registro-ferramentas.ts";

const AGORA = new Date("2026-12-03T02:30:00Z");
const UNIDADE = "11111111-1111-4111-8111-111111111111";
const CONTEXTO = { hoje: "2026-12-02", geradoEm: AGORA.toISOString(), portas: {} } as never;

test("Copiloto: duas leituras READ no registro, saída CONVERSAO_CAMPANHA validada e sem dado pessoal", () => {
  for (const f of [conversaoCampanhas, detalharConversaoCampanhas]) {
    assert.equal(f.classe, "READ");
    const m = manifestoLeitura(f);
    assert.equal(m?.saida, "CONVERSAO_CAMPANHA");
    assert.equal(m?.escopoEstabelecimento, "COMPANY", "todas as unidades sem unidade na tela; com unidade comprovada, só ela");
  }
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE }));
  assert.throws(() => detalharConversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30" }));
  // Rodada 1 (P1-1): período opcional (padrão do painel) para a frase em linguagem natural chegar à leitura.
  assert.doesNotThrow(() => conversaoCampanhas.preparar({}));
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-02-31", ate: "2026-03-10" }), "data civil inexistente");
  const base: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [],
    oportunidades: [{
      id: "k1", tipo: "CONTATO", contatoId: "k1", fechamentoId: null, clienteId: null, nome: "Ana", clienteChave: null, telefone: "11999998888", clienteTelefone: null,
      contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: null, campanhaNome: null, origemCodigo: null, fonteAtribuicao: "CONTATO",
      atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: false, perdidaEm: null, perdaMotivo: null,
      anonimizado: false,
    }],
    contratos: [{ id: "ct1", oportunidadeId: "k1", nome: "Ana", assinadoEm: "2026-11-20", canceladoEm: null, valorCentavos: 300000, importado: false }],
  } as BaseConversao;
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", referencia: "2026-12-02", permissoes: { valores: false }, agora: AGORA };
  const resumo = montarResumoConversao(base, filtro);
  const detalhe = montarDetalheConversao(base, filtro, { leitura: "SAFRA", indicador: "contatos", linha: "total" });
  for (const [capacidade, conversao] of [["conversao_campanhas", resumo], ["detalhar_conversao_campanhas", detalhe]] as const) {
    const saida = { ...respostaConversao(conversao, CONTEXTO), capacidade, conversao };
    assert.equal(chaveProibida(saida), null, "nenhum telefone, e-mail ou CPF");
    assert.ok(saida.resumo.length > 0 && saida.fatos.length > 0, "o contrato do cliente: resumo, fatos e itens");
    assert.ok(!JSON.stringify(saida).includes("11999998888"));
    assert.equal(saidaValida("CONVERSAO_CAMPANHA", saida), true);
  }
  const ok = { ...respostaConversao(resumo, CONTEXTO), capacidade: "conversao_campanhas", conversao: resumo };
  assert.equal(saidaValida("CONVERSAO_CAMPANHA", { ...ok, conversao: { ...resumo, telefone: "x" } }), false, "chave proibida barrada");
  assert.equal(chaveProibida({ ...ok, conversao: { ...resumo, telefone: "x" } }), "telefone");
  assert.equal(saidaValida("CONVERSAO_CAMPANHA", { ...ok, extra: 1 }), false);
  assert.equal(saidaValida("CONVERSAO_CAMPANHA", { capacidade: "conversao_campanhas", estado: "informativo", itens: [], conversao: resumo }), false, "sem resumo/fatos o cliente não aceita");
});

test("rodada 1 (P1-1, P1-4): números do módulo no texto; nome e motivo mascarados; tela com o texto integral", () => {
  const pii = "ana@exemplo.com 11 98888-7777 123.456.789-09";
  const base: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [], contratos: [],
    oportunidades: ["k1", "k2"].map((id, n) => ({
      id, tipo: "CONTATO" as const, contatoId: id, fechamentoId: null, clienteId: null, nome: "Bia " + pii, clienteChave: null, telefone: "1197777000" + n, clienteTelefone: null,
      contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: null, campanhaNome: null, origemCodigo: "INSTAGRAM", fonteAtribuicao: "CONTATO" as const,
      atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: n === 1, perdidaEm: n === 1 ? "2026-11-20" : null,
      perdaMotivo: n === 1 ? "achou caro " + pii : null, anonimizado: false,
    })),
  };
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", referencia: "2026-12-02", permissoes: { valores: false }, agora: AGORA };
  const painel = montarDetalheConversao(base, filtro, { leitura: "SAFRA", indicador: "perdidas", linha: "total" });
  assert.ok(JSON.stringify(painel).includes("ana@exemplo.com"), "a tela mantém o texto integral");
  const ia = mascararConversaoParaIa(painel);
  const r = respostaConversao(ia, CONTEXTO);
  const json = JSON.stringify({ ia, r });
  for (const vazado of ["ana@exemplo.com", "98888-7777", "123.456.789-09", "98888"]) assert.ok(!json.includes(vazado), "vazou " + vazado);
  assert.ok(r.itens[0].detalhe.includes("achou caro"), "o motivo segue, sem o dado pessoal");
  const resumo = mascararConversaoParaIa(montarResumoConversao(base, filtro));
  const rr = respostaConversao(resumo, CONTEXTO);
  assert.ok(rr.resumo.includes("2 pessoas com contato") && rr.resumo.includes("1 perdida"), rr.resumo);
  assert.ok(rr.itens.some((i) => i.titulo === "Origem INSTAGRAM"));
  // Sem medição: o cabeçalho avisa (P2-h).
  const sem = respostaConversao(montarResumoConversao({ ...base, oportunidades: [], medidoDesde: null }, filtro), CONTEXTO);
  assert.ok(sem.fatos.some((f) => f.natureza === "AUSENCIA" && f.texto.startsWith("Medição ausente")));
});
