import test from "node:test";
import assert from "node:assert/strict";
import {
  entradaDetalheConversao, entradaDetalheConversaoCopiloto, entradaResumoConversao, entradaResumoConversaoCopiloto, paraPedido, pedidoDaUrl, referenciaPadrao,
} from "./conversao-canais.ts";
import { MarketingError } from "./erros.ts";
import { podeLerFinanceiro, PAPEIS_LEITURA_FINANCEIRA } from "../financeiro/leitura.ts";

const AGORA = new Date("2026-12-03T02:30:00Z"); // 02/12 23:30 em São Paulo
const UNIDADE = "11111111-1111-4111-8111-111111111111";
const codigo = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof MarketingError ? `${e.code}:${e.httpStatus}` : String(e); } return "ok"; };

test("referência padrão: hoje em São Paulo; nunca antes do fim do período", () => {
  assert.equal(referenciaPadrao("2026-11-30", AGORA), "2026-12-02");
  assert.equal(referenciaPadrao("2026-12-31", AGORA), "2026-12-31");
});

test("pedido da URL: período padrão igual ao do resumo; unidade, referência e detalhe validados", () => {
  assert.deepEqual(pedidoDaUrl(new URLSearchParams(), false, AGORA), { de: "2026-11-03", ate: "2026-12-02", unidadeId: null });
  assert.deepEqual(pedidoDaUrl(new URLSearchParams({ de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE, referencia: "2026-12-01" }), false, AGORA),
    { de: "2026-11-01", ate: "2026-11-30", unidadeId: UNIDADE, referencia: "2026-12-01" });
  const det = pedidoDaUrl(new URLSearchParams({ de: "2026-11-01", ate: "2026-11-30", leitura: "SAFRA", indicador: "contratos", linha: "campanha:x" }), true, AGORA);
  assert.deepEqual(det.detalhe, { leitura: "SAFRA", indicador: "contratos", linha: "campanha:x" });
  // Parâmetros do detalhe são ignorados no resumo (não viram pedido de detalhe).
  assert.equal(pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "contratos", linha: "total" }), false, AGORA).detalhe, undefined);
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ unidadeId: "abc" }), false, AGORA)), "MARKETING_UNIDADE_INVALIDA:404");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ referencia: "01/12/2026" }), false, AGORA)), "MARKETING_REFERENCIA_INVALIDA:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ de: "2026-1-01" }), false, AGORA)), "MARKETING_PERIODO_INVALIDO:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "OUTRA", indicador: "contratos", linha: "total" }), true, AGORA)), "MARKETING_LEITURA_INVALIDA:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "x;drop", linha: "total" }), true, AGORA)), "MARKETING_INDICADOR_INVALIDO:400");
  assert.equal(codigo(() => pedidoDaUrl(new URLSearchParams({ leitura: "SAFRA", indicador: "contratos" }), true, AGORA)), "MARKETING_INDICADOR_INVALIDO:400");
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
  assert.deepEqual(paraPedido({ ...p, referencia: "2026-12-01" }), { ...p, unidadeId: null, referencia: "2026-12-01" });
});

test("porta financeira única: papéis administrativos leem valores; os demais não", () => {
  assert.deepEqual([...PAPEIS_LEITURA_FINANCEIRA], ["ADMINISTRATIVO", "REPRESENTANTE_AUTORIZADO"]);
  for (const papel of PAPEIS_LEITURA_FINANCEIRA) assert.equal(podeLerFinanceiro({ papelAtual: papel }), true);
  for (const papel of ["OPERACIONAL", "ATENDIMENTO", "FAMILIA", ""]) assert.equal(podeLerFinanceiro({ papelAtual: papel as never }), false);
});
