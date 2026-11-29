import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  assert.deepEqual(consultas[1].params, [EMPRESA, "2026-11-01", "2026-11-30", ["EM_GARANTIA", "CREDITO_CONTRATO"]]);
});

test("a consulta fica na empresa, no período, fora da devolução e some quando o sinal já é baixa no plano", async () => {
  const { tx, consultas } = fake(true);
  await sinaisPreReservaPrevistos(tx, EMPRESA, "2026-11-01", "2026-11-30");
  const sql = consultas[1].sql.replace(/\s+/g, " ");
  assert.match(sql, /WHERE s\.empresa_id = \$1::uuid AND s\.dinheiro = ANY\(\$4::text\[\]\)/);
  assert.match(sql, /cliente\.empresa_id = \$1::uuid/);
  assert.match(sql, /confirmado_em AT TIME ZONE 'America\/Sao_Paulo'\)::date >= \$2::date/);
  assert.match(sql, /NOT EXISTS \(SELECT FROM pagamento_recebimentos baixa .*baixa\.chave_idempotencia = 'PRE_RESERVA:' \|\| r\.contrato_id::text\)/);
  // A devolver, em devolução e devolvido ficam de fora: o dinheiro sai pela fila de devolução.
  assert.deepEqual([...SITUACOES_SINAL_PREVISTO], ["EM_GARANTIA", "CREDITO_CONTRATO"]);
  assert.equal(linhaSinalPrevisto({ data: "2026-11-01", valor_centavos: "1", dinheiro: "EM_GARANTIA", cliente: "" }).descricao,
    "Sinal da pré-reserva — Cliente (aguardando contrato)");
});

test("o fluxo de caixa põe os sinais entre os previstos, que não somam no saldo nem nas entradas", () => {
  const servico = readFileSync(new URL("./servico.ts", import.meta.url), "utf8");
  const corpo = servico.slice(servico.indexOf("export async function fluxoCaixa("));
  const fluxo = corpo.slice(0, corpo.search(/\r?\n\}\r?\n/));
  const previstos = fluxo.slice(fluxo.indexOf("const previstos = ["), fluxo.indexOf("];", fluxo.indexOf("const previstos = [")));
  assert.match(previstos, /\.\.\.await sinaisPreReservaPrevistos\(tx, empresaId, inicio, fim\),/);
  assert.match(fluxo, /const entradasCentavos = realizados\.reduce/);
  assert.match(fluxo, /\.\.\.previstos\.map\(\(linha\) => \(\{ \.\.\.linha, saldo: null as number \| null \}\)\)/);
});
