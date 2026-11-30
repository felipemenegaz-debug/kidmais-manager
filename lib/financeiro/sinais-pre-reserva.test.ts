import assert from "node:assert/strict";
import test from "node:test";
import type { DbExecutor } from "../db/contracts.ts";
import { linhaSinalPrevisto, sinaisPreReservaPrevistos, SITUACOES_SINAL_PREVISTO } from "./sinais-pre-reserva.ts";

const EMPRESA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function fake(instalada: boolean, linhas: unknown[] = []) {
  const consultas: Array<{ sql: string; params?: unknown[] }> = [];
  const tx = {
    query: async (sql: string, params?: unknown[]) => {
      consultas.push({ sql, params });
      return { rows: sql.includes("to_regclass") ? [{ ok: instalada }] : linhas };
    },
  } as unknown as DbExecutor;
  return { tx, consultas };
}

test("sem a pré-reserva instalada, o caixa não ganha linha nem consulta as tabelas dela", async () => {
  const { tx, consultas } = fake(false);
  assert.deepEqual(await sinaisPreReservaPrevistos(tx, EMPRESA, "2026-11-01", "2026-11-30"), []);
  assert.equal(consultas.length, 1);
});

test("sinal conferido vira previsto com a data do Pix, o valor e a situação; sem nome, Cliente", async () => {
  const { tx, consultas } = fake(true, [
    { data: "2026-11-10", valor_centavos: "50000", dinheiro: "EM_GARANTIA", cliente: "Ana Souza" },
    { data: "2026-11-12", valor_centavos: "9000", dinheiro: "CREDITO_CONTRATO", cliente: null },
  ]);
  const linhas = await sinaisPreReservaPrevistos(tx, EMPRESA, "2026-11-01", "2026-11-30");
  assert.deepEqual(linhas, [
    { data: "2026-11-10", descricao: "Sinal da pré-reserva — Ana Souza (aguardando contrato)", entrada: 50000, saida: 0, tipo: "previsto" },
    { data: "2026-11-12", descricao: "Sinal da pré-reserva — Cliente (crédito no contrato)", entrada: 9000, saida: 0, tipo: "previsto" },
  ]);
  const [empresa, inicio, fim, situacoes] = consultas[1].params as [string, string, string, string[]];
  assert.deepEqual([empresa, inicio, fim], [EMPRESA, "2026-11-01", "2026-11-30"]);
  assert.deepEqual([...situacoes].sort(), ["CREDITO_CONTRATO", "EM_GARANTIA"]);
});

// Período, empresa, situação, fuso e baixa no plano são provados pelas linhas que o PostgreSQL devolve
// (sinais-pre-reserva.postgres.test.ts), com datas esperadas explícitas.
test("só aguardando contrato e crédito no contrato viram previsto; sem nome, Cliente", () => {
  assert.deepEqual([...SITUACOES_SINAL_PREVISTO].sort(), ["CREDITO_CONTRATO", "EM_GARANTIA"]);
  assert.equal(linhaSinalPrevisto({ data: "2026-11-01", valor_centavos: "1", dinheiro: "EM_GARANTIA", cliente: "" }).descricao,
    "Sinal da pré-reserva — Cliente (aguardando contrato)");
});
