import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  LIMIAR_CONSULTA_LENTA_MS,
  definirObservadorDeConsulta,
  medirConsulta,
  medirEsperaPorConexao,
  observadorDeConsulta,
  resultadoDoErro,
  type ConsultaLenta,
  type EsperaPorConexao,
} from "./observador-de-consulta.ts";
import * as postgres from "./postgres.ts";

/**
 * Observabilidade 6c-1: a medição da consulta lenta só observa. Limiar 500 ms (499 não, 500 sim) por relógio injetado;
 * via `pool` (db()) e `transacao` (withTransaction, withTransacaoLeitura); espera por conexão (as duas e
 * conexaoDescartavelDoPool); resultado ok/erro/cancelada; o erro sobe intacto; sem observador nada acontece; observador
 * que lança não muda nada. Sem banco: o pool global é um dublê (como lib/db/transacao-leitura.test.ts).
 */

type Global = typeof globalThis & { __kidmaisPgPool?: unknown };

/** Relógio de mentira: cada leitura devolve o próximo valor. */
const relogio = (...leituras: number[]) => () => {
  const v = leituras.shift();
  if (v === undefined) throw new Error("relógio sem leitura");
  return v;
};

function observar() {
  const consultas: ConsultaLenta[] = [];
  const esperas: EsperaPorConexao[] = [];
  definirObservadorDeConsulta({ consultaLenta: (c) => consultas.push(c), esperaPorConexao: (e) => esperas.push(e) });
  return { consultas, esperas };
}

test.afterEach(() => definirObservadorDeConsulta(undefined));

test("limiar: 500 ms, exportado também por lib/db/postgres.ts; 499,99 não grava, 500 grava (duração bruta)", async () => {
  assert.equal(LIMIAR_CONSULTA_LENTA_MS, 500);
  assert.equal(postgres.LIMIAR_CONSULTA_LENTA_MS, 500);
  const { consultas } = observar();
  for (const via of ["pool", "transacao"] as const) {
    await medirConsulta(via, "SELECT 1", async () => 1, relogio(1000, 1499));
    await medirConsulta(via, "SELECT 1", async () => 1, relogio(1000, 1499.99));
  }
  assert.equal(consultas.length, 0);
  await medirConsulta("pool", "SELECT 2", async () => 1, relogio(1000, 1500));
  await medirConsulta("transacao", "SELECT 2", async () => 1, relogio(1000, 1500));
  await medirConsulta("transacao", "SELECT 3", async () => 1, relogio(0, 731.6));
  assert.deepEqual(consultas, [
    { ms: 500, via: "pool", sql: "SELECT 2", resultado: "ok" },
    { ms: 500, via: "transacao", sql: "SELECT 2", resultado: "ok" },
    { ms: 731.6, via: "transacao", sql: "SELECT 3", resultado: "ok" },
  ]);
});

test("espera por conexão: mesmo limiar (499 não, 500 sim), via transacao, também quando a conexão falha", async () => {
  const { esperas, consultas } = observar();
  assert.equal(await medirEsperaPorConexao(async () => "c", relogio(0, 499)), "c");
  assert.equal(await medirEsperaPorConexao(async () => "c", relogio(0, 500)), "c");
  const falha = new Error("timeout exceeded when trying to connect");
  await assert.rejects(medirEsperaPorConexao(async () => { throw falha; }, relogio(0, 10_000)), (e) => e === falha);
  assert.deepEqual(esperas, [{ ms: 500, via: "transacao" }, { ms: 10_000, via: "transacao" }]);
  assert.equal(consultas.length, 0);
});

test("resultado: erro e cancelada (57014); o erro relançado é o MESMO objeto, depois de observado", async () => {
  const { consultas } = observar();
  const cancelada = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
  const outro = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
  const ordem: string[] = [];
  definirObservadorDeConsulta({ consultaLenta: (c) => { ordem.push("observou"); consultas.push(c); } });
  await assert.rejects(medirConsulta("transacao", "UPDATE x", async () => { throw cancelada; }, relogio(0, 900)), (e) => { ordem.push("relançou"); return e === cancelada; });
  await assert.rejects(medirConsulta("pool", "INSERT x", async () => { throw outro; }, relogio(0, 900)), (e) => e === outro);
  // Erro rápido não grava, mas sobe igual.
  await assert.rejects(medirConsulta("pool", "INSERT x", async () => { throw outro; }, relogio(0, 1)), (e) => e === outro);
  assert.deepEqual(ordem.slice(0, 2), ["observou", "relançou"]);
  assert.deepEqual(consultas.map((c) => [c.via, c.resultado]), [["transacao", "cancelada"], ["pool", "erro"]]);
  assert.equal(resultadoDoErro({ code: "57014" }), "cancelada");
  for (const e of [null, undefined, "57014", { code: 57014 }, new Error("x"), { code: "57P01" }]) assert.equal(resultadoDoErro(e), "erro");
  // Getter hostil no code: vira erro, nunca lança.
  assert.equal(resultadoDoErro(Object.defineProperty({}, "code", { get() { throw new Error("hostil"); } })), "erro");
});

test("sem observador: nada é chamado e o valor/erro passam iguais; observador sem o gancho também", async () => {
  definirObservadorDeConsulta(undefined);
  assert.equal(observadorDeConsulta(), undefined);
  const valor = { rows: [] };
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 5000)), valor);
  definirObservadorDeConsulta({});
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 5000)), valor);
  assert.equal(await medirEsperaPorConexao(async () => valor, relogio(0, 5000)), valor);
});

test("observador que lança, relógio que lança ou devolve lixo: a consulta segue com o mesmo valor e o mesmo erro", async () => {
  definirObservadorDeConsulta({
    consultaLenta: () => { throw new Error("observador quebrado"); },
    esperaPorConexao: () => { throw new Error("observador quebrado"); },
  });
  const valor = { rows: [1] };
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 900)), valor);
  const erro = new Error("falha original");
  await assert.rejects(medirConsulta("pool", "SELECT 1", async () => { throw erro; }, relogio(0, 900)), (e) => e === erro);
  assert.equal(await medirEsperaPorConexao(async () => valor, relogio(0, 900)), valor);
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, () => { throw new Error("relógio"); }), valor);
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, (() => "x") as never), valor);
});

test("observador async que rejeita, nos dois ganchos: sem unhandledRejection, sem espera, mesmo valor e mesmo erro", async () => {
  const soltas: unknown[] = [];
  const anotar = (e: unknown) => { soltas.push(e); };
  // Com o ouvinte, o Node não derruba o processo e a rejeição solta aparece aqui.
  process.on("unhandledRejection", anotar);
  try {
    const chamadas: string[] = [];
    definirObservadorDeConsulta({
      consultaLenta: async () => { chamadas.push("consulta"); throw new Error("observador async quebrado"); },
      esperaPorConexao: async () => { chamadas.push("espera"); await null; throw new Error("observador async quebrado"); },
    });
    const valor = { rows: [1] };
    const erro = new Error("falha original");
    assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 900)), valor);
    await assert.rejects(medirConsulta("pool", "SELECT 1", async () => { throw erro; }, relogio(0, 900)), (e) => e === erro);
    assert.equal(await medirEsperaPorConexao(async () => valor, relogio(0, 900)), valor);
    await assert.rejects(medirEsperaPorConexao(async () => { throw erro; }, relogio(0, 900)), (e) => e === erro);
    assert.deepEqual(chamadas, ["consulta", "consulta", "espera", "espera"]);

    // Observador que nunca termina não segura a consulta.
    const semFim = () => new Promise<void>(() => undefined);
    definirObservadorDeConsulta({ consultaLenta: semFim, esperaPorConexao: semFim });
    assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 900)), valor);
    assert.equal(await medirEsperaPorConexao(async () => valor, relogio(0, 900)), valor);

    // Thenable hostil (then que lança na leitura, na chamada ou rejeita por fora): nada sobe.
    const hostis: unknown[] = [
      Object.defineProperty({}, "then", { get() { throw new Error("then hostil"); } }),
      { then() { throw new Error("then hostil"); } },
      { async then() { throw new Error("then hostil"); } },
    ];
    for (const hostil of hostis) {
      definirObservadorDeConsulta({ consultaLenta: () => hostil as void, esperaPorConexao: () => hostil as void });
      assert.equal(await medirConsulta("pool", "SELECT 1", async () => valor, relogio(0, 900)), valor);
      assert.equal(await medirEsperaPorConexao(async () => valor, relogio(0, 900)), valor);
    }
    // unhandledRejection sai depois das microtarefas: duas voltas do laço de eventos bastam.
    for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(soltas, []);
  } finally {
    process.off("unhandledRejection", anotar);
  }
});

test("o gancho mora no globalThis (pacotes separados do Next enxergam o mesmo observador)", () => {
  const o = { consultaLenta: () => undefined };
  definirObservadorDeConsulta(o);
  assert.equal((globalThis as Record<string, unknown>).__kidmaisObservadorDeConsulta, o);
  assert.equal(observadorDeConsulta(), o);
  definirObservadorDeConsulta(undefined);
  assert.equal("__kidmaisObservadorDeConsulta" in globalThis, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// lib/db/postgres.ts com o pool dublê: vias e espera, pelo relógio padrão (performance.now trocado no teste).
// ---------------------------------------------------------------------------------------------------------------------

function poolFalso(atrasos: { consulta?: (sql: string) => number; conectar?: number } = {}, agora: { t: number }) {
  const enviados: string[] = [];
  const query = async (sql: string) => {
    enviados.push(sql);
    agora.t += atrasos.consulta?.(sql) ?? 0;
    if (sql.includes("pg_sleep_cancelado")) throw Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    return { rows: [{ ok: 1 }], rowCount: 1 };
  };
  const release = () => undefined;
  const pool = {
    query,
    connect: async () => { agora.t += atrasos.conectar ?? 0; return { query, release }; },
  };
  return { pool, enviados };
}

async function comPool<T>(pool: unknown, corpo: () => Promise<T>) {
  const g = globalThis as Global; const anterior = g.__kidmaisPgPool;
  g.__kidmaisPgPool = pool;
  try { return await corpo(); } finally { g.__kidmaisPgPool = anterior; }
}

test("postgres.ts: db() mede com via pool; withTransaction e withTransacaoLeitura com via transacao (BEGIN/COMMIT fora); 499 não, 500 sim", async (t) => {
  const agora = { t: 0 };
  t.mock.method(performance, "now", () => agora.t);
  const { consultas, esperas } = observar();
  const lento = (sql: string) => (sql.includes("lenta") ? 500 : sql.includes("quase") ? 499 : 0);
  const { pool, enviados } = poolFalso({ consulta: lento }, agora);
  await comPool(pool, async () => {
    assert.deepEqual((await postgres.db().query("SELECT 'lenta'")).rows, [{ ok: 1 }]);
    await postgres.db().query("SELECT 'quase'");
    await postgres.withTransaction(async (tx) => { await tx.query("UPDATE lenta SET x = 1"); await tx.query("SELECT 'quase'"); });
    await postgres.withTransacaoLeitura(async (tx) => { await tx.query("WITH lenta AS (SELECT 1) SELECT 1"); await tx.query("SELECT 'quase'"); });
  });
  assert.deepEqual(consultas, [
    { ms: 500, via: "pool", sql: "SELECT 'lenta'", resultado: "ok" },
    { ms: 500, via: "transacao", sql: "UPDATE lenta SET x = 1", resultado: "ok" },
    { ms: 500, via: "transacao", sql: "WITH lenta AS (SELECT 1) SELECT 1", resultado: "ok" },
  ]);
  assert.equal(esperas.length, 0, "conexão imediata não grava espera");
  assert.deepEqual(enviados, ["SELECT 'lenta'", "SELECT 'quase'", "BEGIN", "UPDATE lenta SET x = 1", "SELECT 'quase'", "COMMIT",
    postgres.INICIO_TRANSACAO_LEITURA, "WITH lenta AS (SELECT 1) SELECT 1", "SELECT 'quase'", "COMMIT"], "nenhum comando novo vai ao banco");
});

test("postgres.ts: espera por conexão de withTransaction, withTransacaoLeitura e conexaoDescartavelDoPool (499 não, 500 sim)", async (t) => {
  const agora = { t: 0 };
  t.mock.method(performance, "now", () => agora.t);
  const { esperas } = observar();
  await comPool(poolFalso({ conectar: 499 }, agora).pool, async () => {
    await postgres.withTransaction(async () => undefined);
    await postgres.withTransacaoLeitura(async () => undefined);
    (await postgres.conexaoDescartavelDoPool()).liberar();
  });
  assert.equal(esperas.length, 0);
  let registrada: unknown = null;
  await comPool(poolFalso({ conectar: 500 }, agora).pool, async () => {
    await postgres.withTransaction(async () => undefined);
    await postgres.withTransacaoLeitura(async () => undefined);
    const c = await postgres.conexaoDescartavelDoPool((x) => { registrada = x; });
    assert.equal(registrada, c, "o registrar continua recebendo a conexão entregue");
    c.liberar();
  });
  assert.deepEqual(esperas, [{ ms: 500, via: "transacao" }, { ms: 500, via: "transacao" }, { ms: 500, via: "transacao" }]);
});

test("postgres.ts: 57014 lento grava cancelada e sobe o mesmo erro; withTransaction ainda faz ROLLBACK", async (t) => {
  const agora = { t: 0 };
  t.mock.method(performance, "now", () => agora.t);
  const { consultas } = observar();
  const { pool, enviados } = poolFalso({ consulta: (sql) => (sql.includes("pg_sleep") ? 800 : 0) }, agora);
  let capturado: unknown;
  await comPool(pool, async () => {
    await assert.rejects(postgres.withTransaction((tx) => tx.query("SELECT pg_sleep_cancelado()")), (e) => { capturado = e; return (e as { code?: string }).code === "57014"; });
    await assert.rejects(postgres.db().query("SELECT pg_sleep_cancelado()"), (e) => (e as { code?: string }).code === "57014");
  });
  assert.ok(capturado instanceof Error && /statement timeout/.test(capturado.message), "mensagem original intacta para quem chamou");
  assert.deepEqual(consultas.map((c) => [c.via, c.resultado, c.ms]), [["transacao", "cancelada", 800], ["pool", "cancelada", 800]]);
  assert.deepEqual(enviados, ["BEGIN", "SELECT pg_sleep_cancelado()", "ROLLBACK", "SELECT pg_sleep_cancelado()"]);
});

test("fronteira: lib/db não importa lib/log (o observador é só um gancho no globalThis)", () => {
  for (const arquivo of ["lib/db/observador-de-consulta.ts", "lib/db/postgres.ts"]) {
    const texto = readFileSync(arquivo, "utf8");
    assert.doesNotMatch(texto, /from\s+["'][^"']*\blog\//, arquivo);
    assert.doesNotMatch(texto, /statement_timeout\s*=|SET\s+(LOCAL\s+)?statement_timeout/i, `${arquivo}: 6c-1 não define statement_timeout`);
  }
});
