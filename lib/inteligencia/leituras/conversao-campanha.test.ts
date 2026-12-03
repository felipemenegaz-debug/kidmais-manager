import test from "node:test";
import assert from "node:assert/strict";
import { montarDetalheConversao, montarResumoConversao, type BaseConversao } from "../../marketing/conversao-campanha.ts";
import { mascararConversaoParaIa, periodoDoPedido } from "../../marketing/conversao-canais.ts";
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
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: false }, agora: AGORA };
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
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: false }, agora: AGORA };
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

const CA = "aaaaaaaa-0000-4000-8000-00000000000a";
const CB = "bbbbbbbb-0000-4000-8000-00000000000b";
const opCampanha = (id: string, campanha: string, nome: string, inicio: string) => ({
  id, tipo: "CONTATO" as const, contatoId: id, fechamentoId: null, clienteId: null, nome: id, clienteChave: null, telefone: null, clienteTelefone: null,
  contatoEm: inicio, inicioEm: inicio, canal: "WHATSAPP", campanhaId: campanha, campanhaNome: nome, origemCodigo: "INSTAGRAM",
  fonteAtribuicao: "CONTATO" as const, atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: false,
  perdidaEm: null, perdaMotivo: null, anonimizado: false,
});
const BASE_AB: BaseConversao = {
  medidoDesde: "2026-09-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [],
  oportunidades: [opCampanha("a1", CA, "Primavera Kids", "2026-11-05"), opCampanha("a2", CA, "Primavera Kids", "2026-11-06"), opCampanha("b1", CB, "Festa de Verão", "2026-10-10")],
  contratos: [
    { id: "x1", oportunidadeId: "a1", nome: "a1", assinadoEm: "2026-11-10", canceladoEm: null, valorCentavos: 250000, importado: false },
    { id: "x2", oportunidadeId: "a2", nome: "a2", assinadoEm: "2026-11-11", canceladoEm: null, valorCentavos: null, importado: false },
    // Campanha B: contato de outubro (fora da safra de novembro), contrato assinado em novembro ⇒ só no movimento.
    { id: "x3", oportunidadeId: "b1", nome: "b1", assinadoEm: "2026-11-12", canceladoEm: null, valorCentavos: 400000, importado: false },
  ],
};

/**
 * Caminho da conversa sem banco: a intenção determinística do /conversa → o schema de entrada da ferramenta → o mesmo
 * período que `preparar` usa → o módulo puro → o ocultador → a resposta. O caminho com banco (preparar + executar) está
 * no teste de PostgreSQL.
 */
async function pelaConversa(texto: string, base: BaseConversao = BASE_AB, agora = AGORA) {
  const { interpretarDeterministico } = await import("../intencao.ts");
  const intencao = interpretarDeterministico(texto, null);
  if (intencao.tipo !== "leitura") return { intencao };
  const f = intencao.capacidade === "conversao_campanhas" ? conversaoCampanhas : detalharConversaoCampanhas;
  assert.doesNotThrow(() => f.preparar(intencao.parametros), "a ferramenta aceita os parâmetros da intenção");
  const p = f.entrada.parse(intencao.parametros) as { de?: string; ate?: string; leitura?: "SAFRA" | "MOVIMENTO"; indicador?: string; linha?: string };
  const padrao = p.de === undefined && p.ate === undefined;
  const filtro = { empresaId: "e", ...periodoDoPedido(p, agora), permissoes: { valores: true }, agora };
  const conversao = p.leitura ? montarDetalheConversao(base, filtro, { leitura: p.leitura, indicador: p.indicador!, linha: p.linha! }) : montarResumoConversao(base, filtro);
  return { intencao, filtro, resposta: respostaConversao(mascararConversaoParaIa(conversao), CONTEXTO, padrao) };
}

test("rodada 3 (simplificação 2): 'Conversão por campanha em novembro de 2026' consulta 01/11/2026 a 30/11/2026", async () => {
  for (const texto of ["Conversão por campanha em novembro de 2026", "conversão por campanha de novembro/2026", "conversão por campanha 11/2026",
    "Conversão por campanha de 01/11/2026 a 30/11/2026"]) {
    const { intencao, filtro, resposta } = await pelaConversa(texto);
    assert.equal(intencao.tipo, "leitura", texto);
    assert.deepEqual(intencao.tipo === "leitura" && intencao.parametros, { de: "2026-11-01", ate: "2026-11-30" }, texto);
    assert.equal(filtro!.de, "2026-11-01");
    assert.equal(filtro!.ate, "2026-11-30");
    assert.ok(resposta!.resumo.startsWith("Conversão por campanha de 2026-11-01 a 2026-11-30, situação de hoje (2026-12-02)."), resposta!.resumo);
    assert.ok(!resposta!.resumo.includes("período padrão"), "período pedido não é o padrão");
  }
  const fev = await pelaConversa("conversão por campanha em fevereiro de 2028");
  assert.deepEqual(fev.intencao.tipo === "leitura" && fev.intencao.parametros, { de: "2028-02-01", ate: "2028-02-29" }, "ano bissexto");
});

test("rodada 3 (simplificação 2): sem expressão temporal usa o período padrão e DIZ qual usou", async () => {
  const { intencao, filtro, resposta } = await pelaConversa("conversão por campanha");
  assert.deepEqual(intencao.tipo === "leitura" && intencao.parametros, {});
  assert.deepEqual({ de: filtro!.de, ate: filtro!.ate }, { de: "2026-11-03", ate: "2026-12-02" }, "padrão do painel: 30 dias até hoje em São Paulo");
  assert.ok(resposta!.resumo.startsWith("Conversão por campanha de 2026-11-03 a 2026-12-02 (período padrão do painel; a pergunta não trouxe datas)"), resposta!.resumo);
});

test("rodada 3 (simplificação 2): pergunta que cita a campanha A traz a tabela inteira, A e B com os próprios números", async () => {
  const { intencao, resposta } = await pelaConversa("Qual a conversão da campanha Primavera Kids em novembro de 2026?");
  assert.deepEqual(intencao.tipo === "leitura" && intencao.parametros, { de: "2026-11-01", ate: "2026-11-30" }, "a campanha citada não vira filtro");
  const r = resposta!;
  assert.ok(r.resumo.includes("A tabela traz todas as 2 linhas (campanhas e origens), sem filtro de campanha."), r.resumo);
  const fatoA = r.fatos.find((f) => f.texto.startsWith("Campanha Primavera Kids:"))?.texto ?? "";
  const fatoB = r.fatos.find((f) => f.texto.startsWith("Campanha Festa de Verão:"))?.texto ?? "";
  assert.ok(/safra: 2 pessoas com contato.*2 contratos \(R\$\s?2\.500,00; valor é subtotal: 1 contrato sem valor registrado\)/.test(fatoA), fatoA);
  assert.ok(/movimento: 2 contratos \(R\$\s?2\.500,00; valor é subtotal: 1 contrato sem valor registrado\) com assinatura/.test(fatoA), fatoA);
  assert.ok(/safra: nenhum contato no período; movimento: 1 contrato \(R\$\s?4\.000,00\)/.test(fatoB), "campanha só no movimento aparece: " + fatoB);
  assert.deepEqual(r.itens.map((i) => i.titulo).sort(), ["Campanha Festa de Verão", "Campanha Primavera Kids"], "o total fica no resumo e nos fatos");
  assert.ok(r.resumo.includes("No período (movimento), 3 contratos"), "total do movimento");
  // Sem permissão financeira: quantidade nas duas leituras, valor indisponível (nunca zero).
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: false }, agora: AGORA };
  const semValor = respostaConversao(mascararConversaoParaIa(montarResumoConversao(BASE_AB, filtro)), CONTEXTO);
  assert.ok(JSON.stringify(semValor).includes("valor indisponível sem acesso ao Financeiro") && !JSON.stringify(semValor).includes("R$"));
});

test("rodada 3 (simplificação 2): expressão temporal não resolvida pede as datas, sem executar", async () => {
  for (const t of ["conversão por campanha em novembro", "conversão por campanha da semana passada", "conversão por campanha dos últimos 30 dias",
    "conversão por campanha desde 01/11/2026", "conversão por campanha deste mês", "conversão por campanha em 2026", "conversão por campanha 13/2026",
    "conversão por campanha de 30/11/2026 a 01/11/2026", "conversão por campanha de 31/02/2026 a 10/03/2026", "conversão por campanha de 01/11/0000 a 30/11/2026",
    "conversão por campanha de 01/11 a 30/11", "conversão por campanha de 01/11/26 a 30/11/26", "conversão por campanha de 01/11/2026 a 30/11",
    "conversão por campanha em novembro de 2026 e dezembro de 2026", "conversão por campanha de novembro de 2026 até 15/12/2026", "conversão por campanha de ontem"]) {
    const { intencao } = await pelaConversa(t);
    assert.equal(intencao.tipo, "esclarecer", t);
    assert.ok(intencao.tipo === "esclarecer" && intencao.mensagem.includes("duas datas completas"), t);
  }
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-01" }), "período incompleto também é barrado no schema");
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-30", ate: "2026-11-01" }));
  assert.throws(() => conversaoCampanhas.preparar({ campanha: "Primavera Kids" }), "o schema do Copiloto não tem filtro de campanha");
  assert.throws(() => conversaoCampanhas.preparar({ referencia: "2026-11-30" }), "nem referência");
});

test("rodada 3 (simplificação 3): o detalhe pelo Copiloto usa a chave literal do id do item do resumo", async () => {
  const { resposta } = await pelaConversa("conversão por campanha em novembro de 2026");
  const idB = resposta!.itens.find((i) => i.titulo === "Campanha Festa de Verão")!.id;
  assert.equal(idB, "campanha:" + CB);
  const lista = await pelaConversa("quem assinou na conversão por campanha em novembro de 2026");
  assert.deepEqual(lista.intencao.tipo === "leitura" && lista.intencao.parametros,
    { de: "2026-11-01", ate: "2026-11-30", leitura: "SAFRA", indicador: "assinaram", linha: "total" });
  // O modelo/cliente pede a lista da linha com o id do item, literal: nenhuma tradução de nome para chave.
  assert.doesNotThrow(() => detalharConversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30", leitura: "MOVIMENTO", indicador: "contratos", linha: idB }));
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: AGORA };
  const listaB = respostaConversao(mascararConversaoParaIa(montarDetalheConversao(BASE_AB, filtro, { leitura: "MOVIMENTO", indicador: "contratos", linha: idB })), CONTEXTO);
  assert.ok(listaB.resumo.startsWith("contratos (movimento, campanha festa de verão) de 2026-11-01 a 2026-11-30, situação de hoje (2026-12-02): 1 item"), listaB.resumo);
  assert.ok(!listaB.resumo.includes(CB), "o texto diz o nome, não a chave");
  // A linha de B só aparece no movimento: a chave é desta leitura, então a safra dela é uma lista vazia (0), não erro.
  const safraB = montarDetalheConversao(BASE_AB, filtro, { leitura: "SAFRA", indicador: "contatos", linha: idB });
  assert.deepEqual([safraB.quantidade, safraB.itens.length, safraB.linhaRef.campanhaNome], [0, 0, "Festa de Verão"]);
  for (const ruim of ["Festa de Verão", "campanha:Festa de Verão", "origem:INSTAGRAM", "campanha:" + CB.toUpperCase()]) {
    assert.throws(() => detalharConversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30", leitura: "SAFRA", indicador: "contratos", linha: ruim }), ruim);
  }
});

test("rodada 2 (classe 2): texto apresentado (resumo, fatos, itens) sem e-mail, telefone ou CPF em nome, campanha, motivo e autor", () => {
  const pii = "bia.teste@exemplo.com (61) 99876-5432 987.654.321-00";
  const base: BaseConversao = {
    medidoDesde: "2026-11-01", conversasSemCartao: 0, sinais: [], lancamentos: [],
    oportunidades: [{ id: "k1", tipo: "CONTATO", contatoId: "k1", fechamentoId: null, clienteId: null, nome: "Bia " + pii, clienteChave: null, telefone: null,
      clienteTelefone: null, contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "WHATSAPP", campanhaId: "c1", campanhaNome: "Promo " + pii, origemCodigo: "INSTAGRAM",
      fonteAtribuicao: "CONTATO", atribuicaoAlvo: "CONTATO:k1", propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: true,
      perdidaEm: "2026-11-20", perdaMotivo: "caro " + pii, anonimizado: false }],
    contratos: [],
    correcoes: [{ id: "x1", alvoTipo: "CONTATO", alvoId: "k1", data: "2026-12-10", registradoEm: "2026-12-10T10:00:00Z", motivo: "pediu " + pii, autor: "Gestora " + pii,
      anonimizada: false, anterior: { campanhaId: null, campanhaNome: null, origemCodigo: "DESCONHECIDA" }, nova: { campanhaId: "c1", campanhaNome: "Promo " + pii, origemCodigo: "INSTAGRAM" } }],
  };
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: AGORA };
  const saidas = [
    respostaConversao(mascararConversaoParaIa(montarResumoConversao(base, filtro)), CONTEXTO),
    respostaConversao(mascararConversaoParaIa(montarResumoConversao(base, filtro)), CONTEXTO, true),
    respostaConversao(mascararConversaoParaIa(montarDetalheConversao(base, filtro, { leitura: "SAFRA", indicador: "perdidas", linha: "campanha:c1" })), CONTEXTO),
  ];
  const texto = saidas.map((s) => [s.resumo, ...s.fatos.map((f) => f.texto), ...s.itens.flatMap((i) => [i.titulo, i.detalhe])].join("\n")).join("\n");
  for (const v of ["bia.teste@exemplo.com", "99876-5432", "987.654.321-00"]) assert.ok(!texto.includes(v) && !JSON.stringify(saidas).includes(v), "vazou " + v);
  assert.ok(texto.includes("Promo") && texto.includes("caro"), "o texto livre segue, sem o dado pessoal");
});
