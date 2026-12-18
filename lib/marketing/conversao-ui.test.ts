import test from "node:test";
import assert from "node:assert/strict";
import {
  cliquesDoMesmoPeriodo, consultaDosFiltros, COLUNAS_MOVIMENTO, COLUNAS_SAFRA, DETALHES_MOVIMENTO, DETALHES_SAFRA, estadoDaCarga, motivoTexto, partesDaTaxa,
  semOcorrenciasTexto, separarPorOcorrencia, urlConversao, valorComSubtotalTexto, valorDaCelula,
} from "./conversao-ui.ts";
import { INDICADORES_MOVIMENTO, INDICADORES_SAFRA } from "./conversao-campanha.ts";

const UNIDADE = "11111111-1111-4111-8111-111111111111";

test("rodada 2 (classe 6): o detalhe usa os filtros efetivos do resumo (período e unidade; sem referência desde a rodada 3)", () => {
  const q = consultaDosFiltros({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE });
  const url = new URL(urlConversao(q, { leitura: "SAFRA", indicador: "contratos", linha: "total" }), "http://x");
  assert.equal(url.pathname, "/api/admin/marketing/conversao/detalhe");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE, leitura: "SAFRA", indicador: "contratos", linha: "total",
  });
  assert.equal(new URLSearchParams(consultaDosFiltros({ de: "2026-11-01", ate: "2026-11-30", unidadeId: null })).has("unidadeId"), false);
});

test("rodada 2 (classe 6): dados só aparecem quando são da URL pedida; trocar de indicador e falhar não mostra a lista antiga", () => {
  const a = urlConversao("de=2026-11-01&ate=2026-11-30", { leitura: "SAFRA", indicador: "contratos", linha: "total" });
  const b = urlConversao("de=2026-11-01&ate=2026-11-30", { leitura: "SAFRA", indicador: "perdidas", linha: "total" });
  assert.equal(estadoDaCarga({ url: a, dadosDe: a, temDados: true, falha: null, carregando: false }), "PRONTO");
  // Troca de indicador: a resposta de A continua no hook, mas o pedido agora é B.
  assert.equal(estadoDaCarga({ url: b, dadosDe: a, temDados: true, falha: null, carregando: true }), "CARREGANDO");
  // B falhou: mostra a falha, nunca a lista de A com o título de B.
  assert.equal(estadoDaCarga({ url: b, dadosDe: a, temDados: true, falha: { mensagem: "x" }, carregando: false }), "FALHA");
  // Sem falha e sem resposta de B (estado transitório): carregando, não A.
  assert.equal(estadoDaCarga({ url: b, dadosDe: a, temDados: true, falha: null, carregando: false }), "CARREGANDO");
  assert.equal(estadoDaCarga({ url: b, dadosDe: b, temDados: true, falha: null, carregando: false }), "PRONTO");
  assert.equal(estadoDaCarga({ url: a, dadosDe: null, temDados: false, falha: null, carregando: false }), "CARREGANDO");
});

test("cancelamentos da safra seguem em Mais detalhes; tabela + Mais detalhes cobrem todos os indicadores do módulo", () => {
  const sec = DETALHES_SAFRA.find((s) => s.indicador === "cancelamentos");
  assert.ok(sec, "cancelamentos da safra");
  assert.equal(INDICADORES_SAFRA.cancelamentos.valor, true, "mostra valor e subtotal");
  const safra = [...COLUNAS_SAFRA, ...DETALHES_SAFRA].map((c) => c.indicador);
  const movimento = [...COLUNAS_MOVIMENTO, ...DETALHES_MOVIMENTO].map((c) => c.indicador);
  for (const c of safra) assert.ok(c in INDICADORES_SAFRA, c);
  for (const c of movimento) assert.ok(c in INDICADORES_MOVIMENTO, c);
  // Nada some: todo indicador do módulo aparece na tabela ou em "Mais detalhes".
  assert.deepEqual(Object.keys(INDICADORES_SAFRA).filter((c) => !safra.includes(c)), []);
  assert.deepEqual(Object.keys(INDICADORES_MOVIMENTO).filter((c) => !movimento.includes(c)), []);
});

test("Mais detalhes abre os pedidos registrados e os pedidos válidos com o mesmo recorte", () => {
  const q = consultaDosFiltros({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE });
  const pedidos = DETALHES_SAFRA.filter((s) => s.indicador === "pedidosBrutos" || s.indicador === "pedidos");
  assert.deepEqual(pedidos.map((s) => s.rotulo), ["Pedidos registrados", "Pedidos válidos"]);
  const urls = pedidos.map(({ indicador }) => new URL(urlConversao(q, { leitura: "SAFRA", indicador, linha: "total" }), "http://x"));
  assert.deepEqual(urls.map((url) => url.searchParams.get("indicador")), ["pedidosBrutos", "pedidos"]);
  assert.ok(urls.every((url) => url.searchParams.get("unidadeId") === UNIDADE));
});

test("revisão adversarial (classe 6): custo por contrato só quando cliques e conversão leram o mesmo período e unidade", () => {
  const conv = { de: "2026-11-01", ate: "2026-11-30", unidadeId: null };
  assert.equal(cliquesDoMesmoPeriodo({ de: "2026-11-01", ate: "2026-11-30", unidadeId: null }, conv), true);
  assert.equal(cliquesDoMesmoPeriodo({ de: "2026-10-01", ate: "2026-10-31", unidadeId: null }, conv), false, "painel antigo ainda no filtro anterior");
  assert.equal(cliquesDoMesmoPeriodo({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE }, conv), false, "outra unidade");
  assert.equal(cliquesDoMesmoPeriodo(null, conv), false, "resposta do painel antigo de outra URL");
});

test("rodada 3 (P2 tela): valor com subtotal explícito e contagem sem valor; sem item sem valor, só o valor", () => {
  assert.equal(valorComSubtotalTexto({ valorCentavos: 150000, semValor: 2 }), "subtotal R$ 1.500,00 · 2 itens sem valor registrado");
  assert.equal(valorComSubtotalTexto({ valorCentavos: 150000, semValor: 0 }), "R$ 1.500,00");
  assert.equal(valorComSubtotalTexto({ valorCentavos: null, semValor: 1 }), "1 item sem valor registrado", "só sem valor: nunca R$ 0");
  assert.equal(valorComSubtotalTexto({ valorCentavos: { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } as never, semValor: 1 }), "subtotal sem acesso ao Financeiro · 1 item sem valor registrado");
  assert.equal(valorComSubtotalTexto(undefined), null);
});

test("motivos da cobertura em linguagem simples pelo código; código desconhecido usa a descrição do servidor", () => {
  assert.equal(motivoTexto({ codigo: "CONVERSAS_WHATSAPP_SEM_CARTAO", quantidade: 4, descricao: "x" }), "4 conversas do WhatsApp no período que não viraram cartão.");
  assert.equal(motivoTexto({ codigo: "CONVERSAS_WHATSAPP_SEM_CARTAO", quantidade: 1, descricao: "x" }), "1 conversa do WhatsApp no período que não virou cartão.");
  assert.match(motivoTexto({ codigo: "CONVERSAS_WHATSAPP_SEM_CARTAO", quantidade: null, descricao: "x" }), /não dá para contar/);
  assert.equal(motivoTexto({ codigo: "ANTERIOR_A_MEDICAO", quantidade: 1, descricao: "x" }), "1 negociação começou antes da medição, sem origem: fica na linha “De antes da medição”.");
  assert.equal(motivoTexto({ codigo: "ANTERIOR_A_MEDICAO", quantidade: 2, descricao: "x" }), "2 negociações começaram antes da medição, sem origem: ficam na linha “De antes da medição”.");
  assert.equal(motivoTexto({ codigo: "SEM_DATA_DE_ASSINATURA", quantidade: 2, descricao: "x" }), "2 contratos importados sem data de assinatura: não entram em nenhum período.");
  for (const codigo of ["ANTERIOR_A_MEDICAO", "SEM_DATA_DE_ASSINATURA", "PROPOSTA_SO_INFERIDA", "PROPOSTA_HISTORICO_SEM_EVIDENCIA", "PERDA_SEM_DATA", "SEM_PRIMEIRO_CONTATO", "CONVERSAS_WHATSAPP_SEM_CARTAO"]) {
    const t = motivoTexto({ codigo, quantidade: 3, descricao: "DESCRICAO DO SERVIDOR" });
    assert.ok(!t.includes("DESCRICAO DO SERVIDOR"), codigo);
    assert.ok(!/safra|atribui|marco|mensur|inferida/i.test(t), `${codigo}: ${t}`);
  }
  assert.equal(motivoTexto({ codigo: "NOVO", quantidade: 2, descricao: "Texto do servidor." }), "2 · Texto do servidor.");
  assert.equal(motivoTexto({ codigo: "NOVO", quantidade: null, descricao: "Texto do servidor." }), "Texto do servidor.");
});

test("regra dos zeros: indicador com total zero sai de Mais detalhes e entra numa linha só", () => {
  const itens = [{ indicador: "a", rotulo: "Cancelaram" }, { indicador: "b", rotulo: "Em aberto" }, { indicador: "c", rotulo: "Perdidas" }, { indicador: "d", rotulo: "Estornos" }];
  const total = { a: { unidade: "PESSOA" as const, quantidade: 0 }, b: { unidade: "PESSOA" as const, quantidade: 2 }, c: { unidade: "PESSOA" as const, quantidade: 0 } };
  const r = separarPorOcorrencia(itens, total);
  assert.deepEqual(r.com.map((i) => i.indicador), ["b"]);
  assert.deepEqual(r.sem, ["Cancelaram", "Perdidas", "Estornos"], "indicador ausente conta como zero");
  assert.equal(semOcorrenciasTexto(r.sem), "Sem ocorrências no período: Cancelaram, Perdidas e Estornos.");
  assert.equal(semOcorrenciasTexto(["Estornos"]), "Sem ocorrências no período: Estornos.");
  assert.equal(semOcorrenciasTexto([]), null);
});

test("valor da célula: zero vira vazio (nunca R$ 0,00); sem permissão ou sem valor, nota clara; subtotal explícito", () => {
  assert.equal(valorDaCelula({ unidade: "LANCAMENTO", quantidade: 0, valorCentavos: 0 }), null);
  assert.equal(valorDaCelula(undefined), null);
  const comValor = valorDaCelula({ unidade: "CONTRATO", quantidade: 2, valorCentavos: 500000, semValor: 0 })!;
  assert.equal(comValor.quantidade, "2 contratos");
  assert.match(comValor.reais!, /^R\$\s?5\.000,00$/);
  assert.equal(comValor.nota, null);
  assert.equal(valorDaCelula({ unidade: "CONTRATO", quantidade: 3, valorCentavos: 500000, semValor: 1 })!.nota, "subtotal · 1 item sem valor registrado");
  assert.deepEqual(valorDaCelula({ unidade: "CONTRATO", quantidade: 1, valorCentavos: null, semValor: 1 }), { quantidade: "1 contrato", reais: null, nota: "sem valor registrado" });
  const oculto = valorDaCelula({ unidade: "CONTRATO", quantidade: 2, valorCentavos: { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } as never, semValor: 1 })!;
  assert.equal(oculto.reais, null);
  assert.equal(oculto.nota, "sem acesso ao Financeiro · 1 item sem valor registrado");
});

test("partes da taxa: numerador e denominador separados; porcentagem só com base 10 ou mais; sem base, null", () => {
  assert.deepEqual(partesDaTaxa({ numerador: 2, denominador: 3, valor: null, semDados: false, basePequena: true }), { porcentagem: null, numerador: 2, denominador: 3 });
  assert.deepEqual(partesDaTaxa({ numerador: 5, denominador: 10, valor: 0.5, semDados: false, basePequena: false }), { porcentagem: "50%", numerador: 5, denominador: 10 });
  assert.equal(partesDaTaxa({ numerador: 0, denominador: 0, valor: null, semDados: true, basePequena: false }), null);
  assert.equal(partesDaTaxa(undefined), null);
});

test("soma das linhas × Total: só colunas que contam pessoas, e só quando a soma passa (resumo real com a mesma pessoa em duas origens)", async () => {
  const { somaDasLinhasPassaDoTotal, NOTA_SOMA_DAS_LINHAS } = await import("./conversao-ui.ts");
  const { montarResumoConversao } = await import("./conversao-campanha.ts");
  const op = (id: string, extra: Record<string, unknown>) => ({
    id, tipo: "CONTATO" as const, contatoId: id, fechamentoId: null, clienteId: null, nome: id, clienteChave: null, telefone: null, clienteTelefone: null,
    contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "FORMULARIO_SITE", campanhaId: null, campanhaNome: null, origemCodigo: "INSTAGRAM",
    fonteAtribuicao: "CONTATO" as const, atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null,
    perdida: false, perdidaEm: null, perdaMotivo: null, anonimizado: false, atribuicaoOculta: false, ...extra,
  });
  const filtro = { empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: new Date("2027-01-31T15:00:00Z") };
  const base = (ops: ReturnType<typeof op>[]) => ({ medidoDesde: "2026-11-01", oportunidades: ops, contratos: [], lancamentos: [], sinais: [], correcoes: [], conversasSemCartao: 0 });
  // Ana tem dois cartões, um por origem: 1 + 1 nas linhas, 1 pessoa no Total.
  const repetida = montarResumoConversao(base([op("a1", { clienteChave: "ana" }), op("a2", { clienteChave: "ana", origemCodigo: "INDICACAO" })]), filtro);
  assert.deepEqual([repetida.safra.linhas.map((l) => l.indicadores.contatos.quantidade), repetida.safra.total.indicadores.contatos.quantidade], [[1, 1], 1]);
  assert.equal(somaDasLinhasPassaDoTotal(repetida.safra, COLUNAS_SAFRA), true);
  assert.equal(somaDasLinhasPassaDoTotal(repetida.movimento, COLUNAS_MOVIMENTO), false);
  // Pessoas diferentes: a soma fecha com o Total, sem explicação.
  const distintas = montarResumoConversao(base([op("a1", { clienteChave: "ana" }), op("b1", { clienteChave: "bia", origemCodigo: "INDICACAO" })]), filtro);
  assert.equal(somaDasLinhasPassaDoTotal(distintas.safra, COLUNAS_SAFRA), false);
  // Coluna que não conta pessoas (pedidos, contratos) nunca dispara, mesmo com soma maior.
  const naoPessoa = { linhas: [{ indicadores: { x: { unidade: "CONTRATO", quantidade: 5 } } }], total: { indicadores: { x: { unidade: "CONTRATO", quantidade: 1 } } } };
  assert.equal(somaDasLinhasPassaDoTotal(naoPessoa as never, [{ indicador: "x" }, { indicador: "ausente" }]), false);
  assert.doesNotMatch(NOTA_SOMA_DAS_LINHAS, /safra|dedup|indicador/i, "linguagem humana");
});
