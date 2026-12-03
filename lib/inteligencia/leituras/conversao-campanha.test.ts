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

test("rodada 2 (classe 5): a pergunta mantém o período e a campanha; período incompleto ou invertido pede o filtro", async () => {
  const { interpretarDeterministico } = await import("../intencao.ts");
  const i = interpretarDeterministico("Qual a conversão da campanha Dia das Mães de 01/11/2026 a 30/11/2026?", null);
  assert.deepEqual(i, { tipo: "leitura", capacidade: "conversao_campanhas", parametros: { de: "2026-11-01", ate: "2026-11-30", campanha: "Dia das Mães" }, origem: "INTENCAO_DETERMINISTICA" });
  const lista = interpretarDeterministico("quem assinou na conversão da campanha Festa de Verão entre 2026-10-01 e 2026-10-31", null);
  assert.deepEqual(lista.tipo === "leitura" && lista.parametros,
    { de: "2026-10-01", ate: "2026-10-31", campanha: "Festa de Verão", leitura: "SAFRA", indicador: "assinaram", linha: "total" });
  assert.deepEqual((interpretarDeterministico("conversão por campanha", null) as { parametros: unknown }).parametros, {}, "sem datas: período padrão");
  for (const t of ["conversão por campanha desde 01/11/2026", "conversão por campanha de 30/11/2026 a 01/11/2026", "conversão por campanha de 31/02/2026 a 10/03/2026",
    "conversão por campanha de 01/11/0000 a 30/11/2026",
    // Revisão adversarial da classe 3: sem ano ou ano curto não pode cair calado no período padrão.
    "conversão por campanha de 01/11 a 30/11", "conversão por campanha de 01/11/26 a 30/11/26", "conversão por campanha de 01/11/2026 a 30/11"]) {
    assert.equal(interpretarDeterministico(t, null).tipo, "esclarecer", t);
  }
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-01" }), "período incompleto também é barrado no schema");
  assert.throws(() => conversaoCampanhas.preparar({ de: "2026-11-30", ate: "2026-11-01" }));
  assert.doesNotThrow(() => detalharConversaoCampanhas.preparar({ de: "2026-11-01", ate: "2026-11-30", campanha: "x", leitura: "SAFRA", indicador: "contratos", linha: "total" }));
});

test("rodada 2 (classe 5): contratos e valor por campanha nas DUAS leituras, campanha só no movimento e subtotal sem valor", () => {
  const op = (id: string, campanha: string, inicio: string) => ({
    id, tipo: "CONTATO" as const, contatoId: id, fechamentoId: null, clienteId: null, nome: id, clienteChave: null, telefone: null, clienteTelefone: null,
    contatoEm: inicio, inicioEm: inicio, canal: "WHATSAPP", campanhaId: campanha, campanhaNome: "Campanha " + campanha.toUpperCase(), origemCodigo: "INSTAGRAM",
    fonteAtribuicao: "CONTATO" as const, atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null, perdida: false,
    perdidaEm: null, perdaMotivo: null, anonimizado: false,
  });
  const base: BaseConversao = {
    medidoDesde: "2026-09-01", conversasSemCartao: 0, correcoes: [], sinais: [], lancamentos: [],
    oportunidades: [op("a1", "ca", "2026-11-05"), op("a2", "ca", "2026-11-06"), op("b1", "cb", "2026-10-10")],
    contratos: [
      { id: "x1", oportunidadeId: "a1", nome: "a1", assinadoEm: "2026-11-10", canceladoEm: null, valorCentavos: 250000, importado: false },
      { id: "x2", oportunidadeId: "a2", nome: "a2", assinadoEm: "2026-11-11", canceladoEm: null, valorCentavos: null, importado: false },
      // Campanha B: contato de outubro (fora da safra de novembro), contrato assinado em novembro ⇒ só no movimento.
      { id: "x3", oportunidadeId: "b1", nome: "b1", assinadoEm: "2026-11-12", canceladoEm: null, valorCentavos: 400000, importado: false },
    ],
  };
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", referencia: "2026-12-02", permissoes: { valores: true }, agora: AGORA };
  const resumo = mascararConversaoParaIa(montarResumoConversao(base, filtro));
  const r = respostaConversao(resumo, CONTEXTO);
  const texto = JSON.stringify(r);
  const fatoA = r.fatos.find((f) => f.texto.startsWith("Campanha Campanha CA"))?.texto ?? "";
  const fatoB = r.fatos.find((f) => f.texto.startsWith("Campanha Campanha CB"))?.texto ?? "";
  assert.ok(/safra: .*2 contratos \(R\$\s?2\.500,00; valor é subtotal: 1 contrato sem valor registrado\)/.test(fatoA), fatoA);
  assert.ok(/movimento: 2 contratos \(R\$\s?2\.500,00; valor é subtotal: 1 contrato sem valor registrado\) com assinatura/.test(fatoA), fatoA);
  assert.ok(/safra: nenhum contato no período; movimento: 1 contrato \(R\$\s?4\.000,00\)/.test(fatoB), "campanha só no movimento aparece: " + fatoB);
  assert.ok(r.itens.some((i) => i.titulo === "Campanha Campanha CB"));
  assert.ok(texto.includes("3 contratos"), "total do movimento");
  // Campanha resolvida: o texto fala só dela, nas duas leituras.
  const soB = respostaConversao(resumo, CONTEXTO, { id: "cb", nome: "Campanha CB" });
  assert.ok(soB.resumo.startsWith("Campanha Campanha CB de 2026-11-01 a 2026-11-30"), soB.resumo);
  assert.ok(soB.resumo.includes("movimento: 1 contrato (R$"), soB.resumo);
  assert.ok(!JSON.stringify(soB).includes("Campanha CA"), "nada de outra campanha");
  // Revisão adversarial da classe 5: a lista de uma campanha diz o nome dela e a referência, não a chave com o id.
  const listaB = respostaConversao(mascararConversaoParaIa(montarDetalheConversao(base, filtro, { leitura: "MOVIMENTO", indicador: "contratos", linha: "campanha:cb" })),
    CONTEXTO, { id: "cb", nome: "Campanha CB" });
  assert.ok(listaB.resumo.startsWith("contratos (movimento, campanha Campanha CB) de 2026-11-01 a 2026-11-30 (referência 2026-12-02): 1 item"), listaB.resumo);
  assert.ok(!listaB.resumo.includes("campanha:cb"));
  // Sem permissão financeira: quantidade nas duas leituras, valor indisponível (nunca zero).
  const semValor = respostaConversao(mascararConversaoParaIa(montarResumoConversao(base, { ...filtro, permissoes: { valores: false } })), CONTEXTO);
  assert.ok(JSON.stringify(semValor).includes("valor indisponível sem acesso ao Financeiro") && !JSON.stringify(semValor).includes("R$"));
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
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", referencia: "2026-12-31", permissoes: { valores: true }, agora: AGORA };
  const saidas = [
    respostaConversao(mascararConversaoParaIa(montarResumoConversao(base, filtro)), CONTEXTO),
    respostaConversao(mascararConversaoParaIa(montarResumoConversao(base, filtro)), CONTEXTO, { id: "c1", nome: "Promo" }),
    respostaConversao(mascararConversaoParaIa(montarDetalheConversao(base, filtro, { leitura: "SAFRA", indicador: "perdidas", linha: "campanha:c1" })), CONTEXTO),
  ];
  const texto = saidas.map((s) => [s.resumo, ...s.fatos.map((f) => f.texto), ...s.itens.flatMap((i) => [i.titulo, i.detalhe])].join("\n")).join("\n");
  for (const v of ["bia.teste@exemplo.com", "99876-5432", "987.654.321-00"]) assert.ok(!texto.includes(v) && !JSON.stringify(saidas).includes(v), "vazou " + v);
  assert.ok(texto.includes("Promo") && texto.includes("caro"), "o texto livre segue, sem o dado pessoal");
});
