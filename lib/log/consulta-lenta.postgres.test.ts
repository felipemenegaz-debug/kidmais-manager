import assert from "node:assert/strict";
import test from "node:test";
import type pg from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { definirObservadorDeConsulta } from "../db/observador-de-consulta.ts";
import { db, withTransacaoLeitura, withTransaction } from "../db/postgres.ts";
import { comContexto } from "./contexto.ts";
import { hashDaConsulta, instalarObservadorDeConsultaLenta } from "./consulta-lenta.ts";

/**
 * Observabilidade 6c-1 no PostgreSQL descartável: o executor real de lib/db/postgres.ts sobre conexões reais do cluster
 * descartável (cada uma aberta por conectarDescartavel, com a identidade conferida), num pool mínimo posto no lugar do
 * pool global (o mesmo `__kidmaisPgPool` que getPool() lê; nunca DATABASE_URL), e o observador real instalado.
 * pg_sleep(0.6) grava; statement_timeout curto (SET LOCAL, só nesta transação de teste) grava `resultado: cancelada` e o
 * erro 57014 sobe intacto; vias `pool` e `transacao`; espera por conexão com o pool cheio.
 *
 * A medição vai até o Node receber o resultado: com a máquina ocupada, uma consulta rápida também passa de 500 ms e grava,
 * corretamente. Por isso cada linha esperada é achada pelo hash da consulta, só o limiar inferior é conferido e linhas de
 * outras consultas são aceitas. Que abaixo de 500 ms nada é gravado está provado com relógio controlado em
 * lib/db/observador-de-consulta.test.ts e lib/log/consulta-lenta.test.ts.
 */

type Global = typeof globalThis & { __kidmaisPgPool?: unknown };
const ID = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const json = (l: string) => JSON.parse(l.slice(l.indexOf("{")));

/** As linhas de consulta lenta deste SQL, pelo hash. */
const linhasDaConsulta = (linhas: string[], sql: string) =>
  linhas.filter((l) => l.startsWith("[db] consulta lenta {") && json(l).consulta === hashDaConsulta(sql));

/** A linha deste SQL (executado uma vez só): exatamente uma, com a via, o tipo e o resultado dados e a partir do limiar. */
function conferirLinha(linhas: string[], sql: string, via: string, tipo: string, resultado: string) {
  const achadas = linhasDaConsulta(linhas, sql);
  assert.equal(achadas.length, 1, `${sql}\n${linhas.join("\n")}`);
  const d = json(achadas[0]);
  assert.deepEqual([d.via, d.tipo, d.resultado], [via, tipo, resultado], achadas[0]);
  assert.ok(Number.isSafeInteger(d.ms) && d.ms >= 500, achadas[0]);
  return d;
}

/**
 * Pool mínimo (connect/query/release com fila) de UMA conexão, já conferida pelo conector guardado: tudo o que passa por
 * ele roda na mesma conexão física. `proximoNaFila` resolve quando alguém de fato entra na fila por ela.
 */
function poolDescartavel(cliente: pg.Client) {
  const livres = [cliente];
  const fila: Array<(c: pg.Client) => void> = [];
  let avisarFila: () => void = () => undefined;
  const devolver = (c: pg.Client) => { const proximo = fila.shift(); if (proximo) proximo(c); else livres.push(c); };
  const connect = async () => {
    const c = livres.shift() ?? (await new Promise<pg.Client>((r) => { fila.push(r); avisarFila(); }));
    return { query: (sql: string, valores?: unknown[]) => c.query(sql, valores), release: () => devolver(c) };
  };
  return {
    connect,
    proximoNaFila: () => new Promise<void>((r) => { avisarFila = r; }),
    async query(sql: string, valores?: unknown[]) {
      const c = await connect();
      try { return await c.query(sql, valores); } finally { c.release(); }
    },
  };
}

/**
 * Abre a conexão principal (identidade do cluster e trava dos testes) e a do pool, instala o pool e o observador real e
 * roda `corpo`. Cada conexão é guardada assim que abre; no fim, todas as abertas são encerradas, mesmo que a segunda não
 * abra, que `corpo` falhe ou que um encerramento falhe (a falha do encerramento só sobe se `corpo` passou).
 */
async function comPoolDescartavel(corpo: (pool: ReturnType<typeof poolDescartavel>, conexao: pg.Client) => Promise<void>) {
  const g = globalThis as Global;
  const anterior = g.__kidmaisPgPool;
  const abertas: Array<{ cliente: pg.Client; travou: boolean }> = [];
  const falhas: unknown[] = [];
  try {
    abertas.push({ cliente: await conectarDescartavel(), travou: true });
    const conexao = await conectarDescartavel({ travar: false });
    abertas.push({ cliente: conexao, travou: false });
    const pool = poolDescartavel(conexao);
    instalarObservadorDeConsultaLenta();
    g.__kidmaisPgPool = pool;
    await corpo(pool, conexao);
  } finally {
    g.__kidmaisPgPool = anterior;
    definirObservadorDeConsulta(undefined);
    for (const { cliente, travou } of abertas.reverse()) {
      try { await encerrarDescartavel(cliente, travou); } catch (e) { falhas.push(e); }
    }
  }
  if (falhas.length) throw new AggregateError(falhas, "encerramento das conexões do teste");
}

test("6c-1: consulta lenta e espera por conexão gravadas pelo executor real, sem SQL na linha", async (t) => {
  const linhas: string[] = [];
  t.mock.method(console, "warn", (...a: unknown[]) => { linhas.push(String(a[0])); });
  await comPoolDescartavel(async (_pool, conexao) => {
    // Direto na conexão física do pool (a única), a mesma que executa cada SET LOCAL abaixo.
    const prazoDaConexao = async () => (await conexao.query<{ v: string }>("SELECT current_setting('statement_timeout') AS v")).rows[0].v;
    assert.equal(await prazoDaConexao(), "30s");

    // Via pool: 0,6 s grava. O resultado da consulta é o de sempre.
    const lenta = "SELECT pg_sleep(0.6) AS dormiu, 1 AS um";
    const r = await comContexto({ req: ID, rota: "/api/teste/[id]", metodo: "GET" }, () => db().query<{ um: number }>(lenta));
    assert.equal(r.rows[0].um, 1);
    assert.equal(r.rowCount, 1);
    const d1 = conferirLinha(linhas, lenta, "pool", "SELECT", "ok");
    assert.deepEqual(Object.keys(d1), ["req", "rota", "ms", "via", "tipo", "consulta", "resultado", "empresa"]);
    assert.equal(d1.req, ID);
    assert.equal(d1.rota, "/api/teste/[id]");
    assert.equal(d1.empresa, null);

    // Via transacao (withTransaction e withTransacaoLeitura): 0,6 s grava.
    const naTransacao = "SELECT pg_sleep(0.6)";
    const naLeitura = "WITH x AS (SELECT pg_sleep(0.6)) SELECT * FROM x";
    await withTransaction(async (tx) => { await tx.query(naTransacao); });
    await withTransacaoLeitura(async (tx) => { await tx.query(naLeitura); });
    conferirLinha(linhas, naTransacao, "transacao", "SELECT", "ok");
    conferirLinha(linhas, naLeitura, "transacao", "WITH", "ok");

    // Controle: o mesmo cancelamento direto na conexão física, sem o executor nem o observador. A mensagem do servidor sai
    // no idioma do cluster (lc_messages); o erro que sobe pelo executor tem de trazer a mesma.
    const mensagemDeControle = async (sql: string, codigo: string) => {
      const e = await conexao.query(sql).then(() => null, (erro: unknown) => erro as Error & { code?: string });
      assert.equal(e?.code, codigo);
      assert.ok(e.message, "o controle tem mensagem");
      assert.equal(linhasDaConsulta(linhas, sql).length, 0, "o controle não passa pelo observador");
      return e.message;
    };
    const canceladaNoControle = await mensagemDeControle("SET LOCAL statement_timeout = '50ms'; SELECT pg_sleep(20)", "57014");
    const divisaoNoControle = await mensagemDeControle("SELECT 1 / (random() * 0)::int", "22012");
    assert.equal(await prazoDaConexao(), "30s");

    // Cancelada (57014) na transação: SET LOCAL statement_timeout curto só nesta transação de teste; o MESMO erro sobe.
    const canceladaNaTransacao = "SELECT pg_sleep(20)";
    let erroDaTransacao: unknown;
    await assert.rejects(
      withTransaction(async (tx) => { await tx.query("SET LOCAL statement_timeout = '550ms'"); await tx.query(canceladaNaTransacao); }),
      (e) => { erroDaTransacao = e; return (e as { code?: string }).code === "57014"; },
    );
    assert.ok(erroDaTransacao instanceof Error);
    assert.equal(erroDaTransacao.message, canceladaNoControle, "mensagem original para quem chamou");
    assert.equal(await prazoDaConexao(), "30s", "o SET LOCAL acabou com a transação");
    // Cancelada na via pool: uma consulta simples com duas instruções roda numa transação implícita, e o SET LOCAL vale só nela.
    const canceladaNoPool = "SET LOCAL statement_timeout = '550ms'; SELECT pg_sleep(20)";
    await assert.rejects(db().query(canceladaNoPool), (e) => (e as { code?: string }).code === "57014");
    conferirLinha(linhas, canceladaNaTransacao, "transacao", "SELECT", "cancelada");
    conferirLinha(linhas, canceladaNoPool, "pool", "outro", "cancelada");
    // A mesma conexão volta ao 30s de sessão do conector (o SET LOCAL acabou com a transação implícita).
    assert.equal(await prazoDaConexao(), "30s");

    // Erro comum lento: resultado erro (mensagem e código fora da linha).
    const comErro = "SELECT CASE WHEN pg_sleep(0.6) IS NULL THEN 0 ELSE 1 / (random() * 0)::int END";
    await assert.rejects(db().query(comErro), (e) => (e as { code?: string }).code === "22012");
    conferirLinha(linhas, comErro, "pool", "SELECT", "erro");

    // Em todas as linhas gravadas, esperadas ou não.
    for (const l of linhas) for (const proibido of ["pg_sleep", "statement_timeout", canceladaNoControle, divisaoNoControle, "22012", "57014"]) {
      assert.ok(!l.includes(proibido), `vazou ${proibido}: ${l}`);
    }
  });
});

test("6c-1: espera por conexão com o pool cheio (via transacao), a partir de 500 ms", async (t) => {
  const linhas: string[] = [];
  t.mock.method(console, "warn", (...a: unknown[]) => { linhas.push(String(a[0])); });
  await comPoolDescartavel(async (pool) => {
    // A única conexão já está ocupada quando a transação começa. Só depois que a transação entra na fila (a medição começou
    // antes disso) a conexão é segurada por mais 0,7 s: a espera passa de 500 ms sem depender de timer nem da carga.
    const ocupada = await pool.connect();
    const naFila = pool.proximoNaFila();
    const transacao = comContexto({ req: ID, rota: "/api/espera", metodo: "POST" }, () => withTransaction(async (tx) => { await tx.query("SELECT 1"); }));
    try {
      await Promise.race([naFila, transacao]);
      await ocupada.query("SELECT pg_sleep(0.7)");
    } finally {
      ocupada.release();
      await Promise.allSettled([transacao]);
    }
    await transacao;
    const espera = linhas.filter((l) => l.startsWith("[db] espera por conexão"));
    assert.equal(espera.length, 1, linhas.join("\n"));
    const d = json(espera[0]);
    assert.deepEqual(Object.keys(d), ["req", "rota", "ms", "via", "empresa"]);
    assert.equal(d.via, "transacao");
    assert.equal(d.req, ID);
    assert.equal(d.rota, "/api/espera");
    assert.ok(Number.isSafeInteger(d.ms) && d.ms >= 500, String(d.ms));
    for (const l of linhas) assert.ok(!l.includes("SELECT 1"), `vazou o SQL: ${l}`);
  });
});
