import test from "node:test";
import assert from "node:assert/strict";
import { montarDetalheConversao, montarResumoConversao, type BaseConversao } from "../../marketing/conversao-campanha.ts";
import { conversaoCampanhas, detalharConversaoCampanhas } from "./conversao-campanha.ts";
import { chaveProibida, manifestoLeitura, saidaValida } from "../registro-ferramentas.ts";

const AGORA = new Date("2026-12-03T02:30:00Z");
const UNIDADE = "11111111-1111-4111-8111-111111111111";

test("Copiloto: duas leituras READ no registro, saída CONVERSAO_CAMPANHA validada e sem dado pessoal", () => {
  for (const f of [conversaoCampanhas, detalharConversaoCampanhas]) {
    assert.equal(f.classe, "READ");
    const m = manifestoLeitura(f);
    assert.equal(m?.saida, "CONVERSAO_CAMPANHA");
    assert.equal(m?.escopoEstabelecimento, "COMPANY", "todas as unidades sem unidade na tela; com unidade comprovada, só ela");
  }
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE }));
  assert.throws(() => detalharConversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30" }));
  const base: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [],
    oportunidades: [{
      id: "k1", tipo: "CONTATO", contatoId: "k1", fechamentoId: null, clienteId: null, nome: "Ana", clienteChave: null, telefone: "11999998888", clienteTelefone: null,
      contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: null, campanhaNome: null, origemCodigo: null, fonteAtribuicao: "CONTATO",
      propostaRegistradaEm: null, propostaConversaEm: null, propostaInferida: false, perdida: false, perdidaEm: null, perdaMotivo: null,
    }],
    contratos: [{ id: "ct1", oportunidadeId: "k1", nome: "Ana", assinadoEm: "2026-11-20", canceladoEm: null, valorCentavos: 300000, importado: false }],
  } as BaseConversao;
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", referencia: "2026-12-02", permissoes: { valores: false }, agora: AGORA };
  const resumo = montarResumoConversao(base, filtro);
  const detalhe = montarDetalheConversao(base, filtro, { leitura: "SAFRA", indicador: "contatos", linha: "total" });
  for (const [capacidade, conversao] of [["conversao_campanhas", resumo], ["detalhar_conversao_campanhas", detalhe]] as const) {
    const saida = { capacidade, estado: "informativo", itens: [], conversao };
    assert.equal(chaveProibida(saida), null, "nenhum telefone, e-mail ou CPF");
    assert.ok(!JSON.stringify(saida).includes("11999998888"));
    assert.equal(saidaValida("CONVERSAO_CAMPANHA", saida), true);
  }
  assert.equal(saidaValida("CONVERSAO_CAMPANHA", { capacidade: "conversao_campanhas", estado: "informativo", itens: [], conversao: { ...resumo, telefone: "x" } }), false);
  assert.equal(saidaValida("CONVERSAO_CAMPANHA", { capacidade: "conversao_campanhas", estado: "informativo", itens: [], conversao: resumo, extra: 1 }), false);
});
