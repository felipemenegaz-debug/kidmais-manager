import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { definirObservadorDeConsulta, medirConsulta, medirEsperaPorConexao, observadorDeConsulta } from "../db/observador-de-consulta.ts";
import { comContexto } from "./contexto.ts";
import {
  OBSERVADOR_DE_CONSULTA_LENTA,
  hashDaConsulta,
  instalarObservadorDeConsultaLenta,
  registrarConsultaLenta,
  registrarEsperaPorConexao,
  tipoDaConsulta,
} from "./consulta-lenta.ts";

/**
 * Observabilidade 6c-1: linhas `[db] consulta lenta` e `[db] espera por conexão`. `tipo` por lista fechada, `consulta`
 * como 12 hexadecimais do SHA-256 do SQL, `req`/`rota`/`empresa` do contexto; nunca SQL, parâmetro nem mensagem de erro.
 */

const ID = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const EMPRESA = "aaaaaaaa-1111-4222-8333-444444444444";
const SQL = "SELECT nome, cpf FROM clientes WHERE email = $1 AND cpf = '12345678901'";

const json = (linha: string) => JSON.parse(linha.slice(linha.indexOf("{")));

test.afterEach(() => definirObservadorDeConsulta(undefined));

test("tipo: primeira palavra depois de espaços e comentários; lista fechada; o resto é outro", () => {
  const casos: Array<[unknown, string]> = [
    ["SELECT 1", "SELECT"], ["  \n\tselect 1", "SELECT"], ["insert into x values (1)", "INSERT"], ["Update x set y = 1", "UPDATE"],
    ["DELETE FROM x", "DELETE"], ["WITH a AS (SELECT 1) SELECT * FROM a", "WITH"],
    ["-- comentário\nSELECT 1", "SELECT"], ["/* bloco */ UPDATE x SET y = 1", "UPDATE"], ["/* a */ -- b\n  /* c */\nWITH x AS (SELECT 1) SELECT 1", "WITH"],
    ["-- comentário\rSELECT 1", "SELECT"], ["/* a /* b */ c */ SELECT 1", "SELECT"],
    ["SELECT\n1", "SELECT"], ["SELECT(1)", "SELECT"], ["SELECT;", "SELECT"],
    ["BEGIN", "outro"], ["COMMIT", "outro"], ["ROLLBACK", "outro"], ["SET LOCAL x = 1", "outro"], ["LOCK TABLE x", "outro"],
    ["(SELECT 1)", "outro"], ["SELECTX 1", "outro"], ["SELECT_1", "outro"], ["select2", "outro"], ["", "outro"], ["   ", "outro"],
    ["-- só comentário", "outro"], ["/* sem fim SELECT 1", "outro"], [null, "outro"], [42, "outro"], [undefined, "outro"],
  ];
  for (const [sql, tipo] of casos) assert.equal(tipoDaConsulta(sql), tipo, JSON.stringify(sql));
});

test("consulta: 12 primeiros hexadecimais do SHA-256 (UTF-8) do texto do SQL; mesmo SQL, mesmo hash", () => {
  assert.equal(hashDaConsulta(SQL), createHash("sha256").update(SQL, "utf8").digest("hex").slice(0, 12));
  assert.match(hashDaConsulta(SQL), /^[0-9a-f]{12}$/);
  assert.equal(hashDaConsulta("SELECT 1"), "e004ebd5b553", "valor conhecido de sha256('SELECT 1')");
  assert.notEqual(hashDaConsulta("SELECT 1"), hashDaConsulta("SELECT 2"));
  assert.equal(hashDaConsulta("SELECT ção"), createHash("sha256").update(Buffer.from("SELECT ção", "utf8")).digest("hex").slice(0, 12));
});

test("linha de consulta lenta: chaves na ordem, ms arredondado, sem SQL/parâmetros/mensagem; com contexto, req, rota e empresa", () => {
  const linhas: string[] = [];
  registrarConsultaLenta({ ms: 612.6, via: "pool", sql: SQL, resultado: "ok" }, (l) => linhas.push(l));
  assert.equal(linhas[0], `[db] consulta lenta {"ms":613,"via":"pool","tipo":"SELECT","consulta":"${hashDaConsulta(SQL)}","resultado":"ok"}`);
  comContexto({ req: ID, rota: "/api/clientes/[id]", metodo: "GET", empresa: EMPRESA }, () => {
    registrarConsultaLenta({ ms: 900, via: "transacao", sql: SQL, resultado: "cancelada" }, (l) => linhas.push(l));
  });
  assert.equal(linhas[1], `[db] consulta lenta {"req":"${ID}","rota":"/api/clientes/[id]","ms":900,"via":"transacao","tipo":"SELECT","consulta":"${hashDaConsulta(SQL)}","resultado":"cancelada","empresa":"${EMPRESA}"}`);
  for (const l of linhas) for (const proibido of ["clientes WHERE", "cpf", "12345678901", "email", "$1"]) assert.ok(!l.includes(proibido), `vazou ${proibido}: ${l}`);
});

test("linha de espera por conexão: ms arredondado e via; com contexto, req, rota e empresa", () => {
  const linhas: string[] = [];
  registrarEsperaPorConexao({ ms: 500.2, via: "transacao" }, (l) => linhas.push(l));
  comContexto({ req: ID, rota: "/api/x", metodo: "POST" }, () => registrarEsperaPorConexao({ ms: 1200, via: "transacao" }, (l) => linhas.push(l)));
  assert.deepEqual(linhas, [
    '[db] espera por conexão {"ms":500,"via":"transacao"}',
    `[db] espera por conexão {"req":"${ID}","rota":"/api/x","ms":1200,"via":"transacao","empresa":null}`,
  ]);
});

test("instalado: a consulta lenta pelo gancho real vira um console.warn de uma linha; a rápida não; nível aviso", async (t) => {
  const avisos: unknown[][] = [];
  t.mock.method(console, "warn", (...a: unknown[]) => { avisos.push(a); });
  const outros = t.mock.method(console, "error", () => undefined);
  instalarObservadorDeConsultaLenta();
  assert.equal(observadorDeConsulta(), OBSERVADOR_DE_CONSULTA_LENTA);
  let t0 = 0;
  const relogio = (passo: number) => () => (t0 += passo);
  // 499 ms: nada é gravado, nas duas vias e na espera por conexão.
  await medirConsulta("pool", "SELECT 1", async () => 1, relogio(499));
  await medirConsulta("transacao", "SELECT 1", async () => 1, relogio(499));
  await medirEsperaPorConexao(async () => 1, relogio(499));
  assert.equal(avisos.length, 0);
  await medirConsulta("pool", "DELETE FROM x WHERE id = $1", async () => 1, relogio(700));
  const erro = Object.assign(new Error("relation \"clientes_secretos\" does not exist"), { code: "42P01" });
  await assert.rejects(medirConsulta("transacao", "UPDATE x SET y = 1", async () => { throw erro; }, relogio(600)), (e) => e === erro);
  await medirEsperaPorConexao(async () => 1, relogio(1000));
  assert.equal(outros.mock.callCount(), 0);
  assert.equal(avisos.length, 3);
  for (const a of avisos) assert.equal(a.length, 1, "um argumento só");
  const [d1, d2, d3] = avisos.map((a) => json(String(a[0])));
  assert.deepEqual(d1, { ms: 700, via: "pool", tipo: "DELETE", consulta: hashDaConsulta("DELETE FROM x WHERE id = $1"), resultado: "ok" });
  assert.deepEqual(d2, { ms: 600, via: "transacao", tipo: "UPDATE", consulta: hashDaConsulta("UPDATE x SET y = 1"), resultado: "erro" });
  assert.ok(!String(avisos[1][0]).includes("clientes_secretos") && !String(avisos[1][0]).includes("42P01"), "nem mensagem nem código do erro");
  assert.deepEqual(d3, { ms: 1000, via: "transacao" });
});

test("o logger que falha não chega à consulta (registrar nunca lança e o observador engole)", async (t) => {
  t.mock.method(console, "warn", () => { throw new Error("saída quebrada"); });
  instalarObservadorDeConsultaLenta();
  let t0 = 0;
  assert.equal(await medirConsulta("pool", "SELECT 1", async () => "valor", () => (t0 += 900)), "valor");
  assert.doesNotThrow(() => registrarConsultaLenta({ ms: 900, via: "pool", sql: null as never, resultado: "ok" }));
});

test("fonte: só registrar com os literais do par; sem console, sem SQL na linha; instrumentation instala no runtime nodejs", () => {
  const fonte = readFileSync("lib/log/consulta-lenta.ts", "utf8");
  assert.doesNotMatch(fonte, /console\./);
  assert.match(fonte, /registrar\(\s*"\[db\]",\s*"consulta lenta",/);
  assert.match(fonte, /registrar\("\[db\]", "espera por conexão",/);
  assert.doesNotMatch(fonte, /sql:\s*consulta\.sql|values|parametros|message/);
  const instr = readFileSync("instrumentation.ts", "utf8");
  const register = instr.slice(instr.indexOf("export async function register()"));
  const runtime = register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;");
  const instala = register.indexOf("instalarObservadorDeConsultaLenta();");
  assert.ok(runtime >= 0 && instala > runtime, "instala só depois do corte de runtime");
  assert.match(register, /await import\('\.\/lib\/log\/consulta-lenta'\)/);
});
