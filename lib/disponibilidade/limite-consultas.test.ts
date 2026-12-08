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

type Limite = ReturnType<typeof criarLimiteConsultas>;
function pedidoDe(limite: Limite) {
  const pedido = limite.entrarPedido();
  assert.ok(pedido, "pedido admitido");
  return pedido;
}

test("no máximo 4 consultas em voo, somando pedidos; as demais esperam em fila e todas terminam", async () => {
  const limite = criarLimiteConsultas({ consultas: 4, pedidos: 20 });
  const falso = executorFalso();
  const pedidos = [pedidoDe(limite), pedidoDe(limite)];
  const consultas = Array.from({ length: 10 }, (_, i) => pedidos[i % 2].executor(falso.base).query(`SELECT ${i}`));
  await setImmediate();
  assert.equal(falso.estado().emVoo, 4);
  assert.equal(limite.estado().naFila, 6);
  while (falso.abertas.length) {
    falso.abertas.shift()!.terminar();
    await setImmediate();
    assert.ok(falso.estado().emVoo <= 4);
  }
  await Promise.all(consultas);
  for (const pedido of pedidos) pedido.encerrar();
  assert.equal(falso.estado().maximo, 4);
  assert.equal(falso.estado().feitas, 10);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("erro numa consulta libera a vaga para a próxima da fila", async () => {
  const limite = criarLimiteConsultas({ consultas: 1, pedidos: 20 });
  const falso = executorFalso();
  const pedido = pedidoDe(limite);
  const ex = pedido.executor(falso.base);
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
  pedido.encerrar();
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("pedido abortado: nem a consulta nova nem a que esperava na fila chegam ao banco", async () => {
  const limite = criarLimiteConsultas({ consultas: 1, pedidos: 20 });
  const falso = executorFalso();
  const outro = pedidoDe(limite);
  const pedido = pedidoDe(limite);
  const controle = new AbortController();
  const ex = pedido.executor(falso.base, controle.signal);
  const ocupando = outro.executor(falso.base).query("SELECT outro");
  const naFila = ex.query("SELECT na fila");
  await setImmediate();
  controle.abort();
  await assert.rejects(ex.query("SELECT depois"), ConsultaCancelada);
  falso.abertas.shift()!.terminar();
  await ocupando;
  await assert.rejects(naFila, ConsultaCancelada);
  outro.encerrar();
  pedido.encerrar();
  assert.equal(falso.estado().feitas, 1);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("encerrar: recusa consultas novas e só devolve a vaga do pedido quando as já iniciadas terminam", async () => {
  const limite = criarLimiteConsultas({ consultas: 4, pedidos: 20 });
  const falso = executorFalso();
  const pedido = pedidoDe(limite);
  const ex = pedido.executor(falso.base);
  const emAndamento = ex.query("SELECT lenta");
  await setImmediate();
  pedido.encerrar();
  assert.equal(limite.estado().pedidos, 1, "a consulta iniciada ainda segura o pedido");
  await assert.rejects(ex.query("SELECT nova"), ConsultaCancelada);
  falso.abertas.shift()!.terminar();
  await emAndamento;
  assert.equal(falso.estado().feitas, 1);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("teto de pedidos: acima dele, entrarPedido recusa; encerrar é idempotente", () => {
  const limite = criarLimiteConsultas({ consultas: 4, pedidos: 2 });
  const a = pedidoDe(limite);
  pedidoDe(limite);
  assert.equal(limite.entrarPedido(), null);
  a.encerrar();
  a.encerrar();
  assert.equal(limite.estado().pedidos, 1);
  assert.ok(limite.entrarPedido());
});
