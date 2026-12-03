import test from "node:test";
import assert from "node:assert/strict";
import { cliquesDoMesmoPeriodo, consultaDosFiltros, estadoDaCarga, SECOES_SAFRA, urlConversao, valorComSubtotalTexto } from "./conversao-ui.ts";
import { INDICADORES_SAFRA } from "./conversao-campanha.ts";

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

test("rodada 2 (classe 6): seção de cancelamentos da safra existe e é um indicador do módulo", () => {
  const sec = SECOES_SAFRA.find((s) => s.indicador === "cancelamentos");
  assert.ok(sec, "seção de cancelamentos da safra");
  assert.ok(sec.indicador in INDICADORES_SAFRA);
  assert.equal(INDICADORES_SAFRA.cancelamentos.valor, true, "a seção mostra valor e subtotal");
  for (const s of SECOES_SAFRA) assert.ok(s.indicador in INDICADORES_SAFRA, s.indicador);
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
