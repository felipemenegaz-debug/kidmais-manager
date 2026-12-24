import assert from "node:assert/strict";
import { test } from "node:test";
import type { DbExecutor } from "../db/contracts.ts";
import { SONDAGEM_AGENDA_UNIDADES } from "../db/sondagens-catalogo.ts";
import { agendaPorEscopoInstalada, decidirUnidade, escopoEUnidadesDaEmpresa, unidadesDaEmpresa, type UnidadeAgenda } from "./escopo.ts";
import { AvailabilityServiceError } from "./services/errors.ts";

/**
 * U2r passo 1, sem banco: a decisão da unidade (pura) e as idas ao banco do resolvedor com e sem a 139. A semântica no
 * banco (principal fora da lista pela identidade, empresa fora do regime, turnos) está em
 * unidades-resolvedor-u2r.postgres.test.ts.
 */
const E = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const U1: UnidadeAgenda = { id: "11111111-1111-4111-8111-111111111111", codigo: "U1", nome: "Unidade 1" };
const U2: UnidadeAgenda = { id: "22222222-2222-4222-8222-222222222222", codigo: "U2", nome: "Unidade 2" };
const FORA = "99999999-9999-4999-8999-999999999999";

const codigo = (f: () => unknown) => {
  try { f(); return "OK"; } catch (e) { return e instanceof AvailabilityServiceError ? e.code : "OUTRO"; }
};

test("decidirUnidade: matriz completa (lista, regime, pedida, exigirUnidade)", () => {
  for (const exigirUnidade of [false, true]) {
    for (const emRegime of [false, true]) {
      // Pedida: precisa estar na lista, com ou sem regime.
      assert.equal(decidirUnidade({ unidades: [U1, U2], emRegime, pedida: U2.id, exigirUnidade }), U2.id);
      assert.equal(codigo(() => decidirUnidade({ unidades: [U1], emRegime, pedida: FORA, exigirUnidade })), "UNIDADE_INVALIDA");
      assert.equal(codigo(() => decidirUnidade({ unidades: [], emRegime, pedida: U1.id, exigirUnidade })), "UNIDADE_INVALIDA");
      // Lista vazia sem pedido: empresa inteira (fora) ou principal (regime); nunca recusa.
      assert.equal(decidirUnidade({ unidades: [], emRegime, pedida: null, exigirUnidade }), null);
    }
    // No regime, sem pedido: nula (principal), mesmo com uma só ou várias e exigirUnidade.
    assert.equal(decidirUnidade({ unidades: [U1], emRegime: true, exigirUnidade }), null);
    assert.equal(decidirUnidade({ unidades: [U1, U2], emRegime: true, exigirUnidade }), null);
    // Fora do regime: a única é automática.
    assert.equal(decidirUnidade({ unidades: [U1], emRegime: false, exigirUnidade }), U1.id);
  }
  // Fora do regime com várias: consulta = empresa inteira; gravação = recusa.
  assert.equal(decidirUnidade({ unidades: [U1, U2], emRegime: false }), null);
  assert.equal(codigo(() => decidirUnidade({ unidades: [U1, U2], emRegime: false, exigirUnidade: true })), "UNIDADE_OBRIGATORIA");
  // String vazia não é pedido (como antes: `if (estabelecimentoId)`).
  assert.equal(decidirUnidade({ unidades: [U1], emRegime: false, pedida: "" }), U1.id);
});

function banco(cap: { regime: boolean; instalada: boolean }, regime: Array<Record<string, unknown>> = [], lista: UnidadeAgenda[] = []) {
  const idas: Array<{ sql: string; params?: readonly unknown[] }> = [];
  const db: DbExecutor = {
    async query<Row extends object>(sql: string, params?: readonly unknown[]) {
      idas.push({ sql, params });
      if (sql === SONDAGEM_AGENDA_UNIDADES) return { rows: [cap] as unknown as Row[], rowCount: 1 };
      if (sql.includes("empresa_unidades_regime")) return { rows: regime as unknown as Row[], rowCount: regime.length };
      if (sql.includes("FROM public.estabelecimentos")) return { rows: lista as unknown as Row[], rowCount: lista.length };
      throw new Error("SQL inesperado: " + sql);
    },
  };
  return { db, idas };
}

test("resolvedor: sem a 062, uma ida e nada de unidade; sem a 139, a consulta de antes; com a 139, uma consulta só", async () => {
  const sem062 = banco({ regime: false, instalada: false });
  assert.deepEqual(await escopoEUnidadesDaEmpresa(sem062.db, E, U1.id),
    { escopo: { empresaId: E, estabelecimentoId: null }, porEscopo: false, unidades: [], emRegime: false, principalId: null, principalNome: null });
  assert.equal(sem062.idas.length, 1);

  const sem139 = banco({ regime: false, instalada: true }, [], [U1]);
  assert.deepEqual(await escopoEUnidadesDaEmpresa(sem139.db, E),
    { escopo: { empresaId: E, estabelecimentoId: U1.id }, porEscopo: true, unidades: [U1], emRegime: false, principalId: null, principalNome: null });
  assert.equal(sem139.idas.length, 2);
  assert.ok(!sem139.idas[1].sql.includes("empresa_unidades_regime"), "sem a 139 não lê a tabela do regime");

  const fora = banco({ regime: true, instalada: true }, [{ em_regime: false, ...U1 }]);
  assert.deepEqual(await escopoEUnidadesDaEmpresa(fora.db, E),
    { escopo: { empresaId: E, estabelecimentoId: U1.id }, porEscopo: true, unidades: [U1], emRegime: false, principalId: null, principalNome: null });
  assert.equal(fora.idas.length, 2);
  assert.deepEqual(fora.idas[1].params, [E]);

  const dentro = banco({ regime: true, instalada: true }, [{ em_regime: true, principal_id: U1.id, principal_nome: U1.nome, ...U2 }]);
  assert.deepEqual(await escopoEUnidadesDaEmpresa(dentro.db, E),
    { escopo: { empresaId: E, estabelecimentoId: null }, porEscopo: true, unidades: [U2], emRegime: true, principalId: U1.id, principalNome: U1.nome });

  // Lista vazia no LEFT JOIN LATERAL: uma linha só, com id nulo, que não vira unidade.
  const vazio = banco({ regime: true, instalada: true }, [{ em_regime: true, principal_id: U1.id, principal_nome: U1.nome, id: null, codigo: null, nome: null }]);
  assert.deepEqual(await escopoEUnidadesDaEmpresa(vazio.db, E, null, { exigirUnidade: true }),
    { escopo: { empresaId: E, estabelecimentoId: null }, porEscopo: true, unidades: [], emRegime: true, principalId: U1.id, principalNome: U1.nome });
});

test("agendaPorEscopoInstalada e unidadesDaEmpresa: uma ida cada; a detecção usa a sondagem única", async () => {
  const b = banco({ regime: true, instalada: true }, [], [U1, U2]);
  assert.equal(await agendaPorEscopoInstalada(b.db), true);
  assert.deepEqual(await unidadesDaEmpresa(b.db, E), [U1, U2]);
  assert.deepEqual(b.idas.map((i) => i.sql.includes("empresa_unidades_regime")), [false, false]);
  assert.equal(b.idas[0].sql, SONDAGEM_AGENDA_UNIDADES);
  assert.equal(b.idas.length, 2);
  const sem = banco({ regime: true, instalada: false });
  assert.equal(await agendaPorEscopoInstalada(sem.db), false, "a 139 sozinha não liga a agenda por escopo");
});
