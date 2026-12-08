import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import type { DbExecutor, DbQueryResult } from "../db/contracts.ts";
import { ConsultaCancelada, criarLimiteConsultas } from "./limite-consultas.ts";

/** Executor falso: conta as consultas em voo; cada uma espera o teste liberar (ou falha, se pedido). */
function executorFalso() {
  let emVoo = 0;
  let maximo = 0;
  let feitas = 0;
  const abertas: Array<{ sql: string; terminar(erro?: Error): void }> = [];
  const base: DbExecutor = {
    query<Row extends object>(sql: string) {
      feitas += 1;
      emVoo += 1;
      maximo = Math.max(maximo, emVoo);
      return new Promise<DbQueryResult<Row>>((resolve, reject) => {
        abertas.push({ sql, terminar: (erro) => {
          emVoo -= 1;
          if (erro) reject(erro);
          else resolve({ rows: [], rowCount: 0 });
        } });
      });
    },
  };
  return { base, abertas, estado: () => ({ emVoo, maximo, feitas }) };
}

test("no máximo 4 consultas em voo; as demais esperam em fila e todas terminam", async () => {
  const limite = criarLimiteConsultas({ consultas: 4, pedidos: 20 });
  const falso = executorFalso();
  const ex = limite.executor(falso.base);
  const consultas = Array.from({ length: 10 }, (_, i) => ex.query(`SELECT ${i}`));
  await setImmediate();
  assert.equal(falso.estado().emVoo, 4);
  assert.equal(limite.estado().naFila, 6);
  while (falso.abertas.length) {
    falso.abertas.shift()!.terminar();
    await setImmediate();
    assert.ok(falso.estado().emVoo <= 4);
  }
  await Promise.all(consultas);
  assert.equal(falso.estado().maximo, 4);
  assert.equal(falso.estado().feitas, 10);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("erro numa consulta libera a vaga para a próxima da fila", async () => {
  const limite = criarLimiteConsultas({ consultas: 1, pedidos: 20 });
  const falso = executorFalso();
  const ex = limite.executor(falso.base);
  const primeira = ex.query("SELECT 1");
  const segunda = ex.query("SELECT 2");
  await setImmediate();
  assert.deepEqual(falso.abertas.map((c) => c.sql), ["SELECT 1"]);
  falso.abertas.shift()!.terminar(new Error("falha"));
  await assert.rejects(primeira, /falha/);
  await setImmediate();
  assert.deepEqual(falso.abertas.map((c) => c.sql), ["SELECT 2"]);
  falso.abertas.shift()!.terminar();
  await segunda;
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("pedido abortado: nem a consulta nova nem a que esperava na fila chegam ao banco", async () => {
  const limite = criarLimiteConsultas({ consultas: 1, pedidos: 20 });
  const falso = executorFalso();
  const outro = limite.executor(falso.base);
  const controle = new AbortController();
  const ex = limite.executor(falso.base, controle.signal);
  const ocupando = outro.query("SELECT outro");
  const naFila = ex.query("SELECT na fila");
  await setImmediate();
  controle.abort();
  await assert.rejects(ex.query("SELECT depois"), ConsultaCancelada);
  falso.abertas.shift()!.terminar();
  await ocupando;
  await assert.rejects(naFila, ConsultaCancelada);
  assert.equal(falso.estado().feitas, 1);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("teto de pedidos pendentes: acima dele, entrarPedido recusa; sair é idempotente", () => {
  const limite = criarLimiteConsultas({ consultas: 4, pedidos: 2 });
  const a = limite.entrarPedido();
  const b = limite.entrarPedido();
  assert.ok(a && b);
  assert.equal(limite.entrarPedido(), null);
  a();
  a();
  assert.equal(limite.estado().pedidos, 1);
  assert.ok(limite.entrarPedido());
});
