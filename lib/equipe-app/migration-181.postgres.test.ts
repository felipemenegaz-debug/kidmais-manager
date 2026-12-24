import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 181 (origem SESSAO_APP no convite da equipe, tela B B1b) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 175: precheck, up e
 * postcheck passam; repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com tentativa ativa ou com
 * resposta pelo aplicativo gravada recusa; o down confirmado volta ao catálogo exato da anterior e o up seguinte reproduz o da 181.
 * Só as duas tabelas da 168 recebem trava forte e só os dois CHECKs de origem mudam. As regras do banco para SESSAO_APP.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261223_181_equipe_convite_pela_conta.sql"), DOWN = ler("rollback/20261223_181_equipe_convite_pela_conta_down.sql");
const PRE = ler("checks/20261223_181_precheck.sql"), POS = ler("checks/20261223_181_postcheck.sql");
const POS175 = ler("checks/20261222_175_postcheck.sql");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs");
/** Postcheck da 175 como o registro confere com a 181 presente (sucessora de trecho: os dois hashes de restrições da 181). */
const POS175_COM_181 = gen.aplicarTrechos(POS175, gen.SUCESSORA_DE_TRECHO["175"], "175") as string;
const CONFIRMA = "SET kidmais.rollback_181 = 'remover-origem-app-sem-uso';";
const corpo = (sql: string) => sql.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo(c: Client = a) {
  const q = async (sql: string) => (await c.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname LIKE 'kidmais%' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function linhas() {
  const r: Record<string, string> = {};
  for (const t of ["festa_vaga_ofertas", "festa_vaga_aceites", "festa_equipe_convite_eventos", "equipe_app_eventos"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
const diferenca = (x: string[], y: string[]) => x.filter((v) => !y.includes(v));

test("181: ciclo completo e recusas sem efeito; só os dois CHECKs de origem mudam; down volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  const dados = await linhas();
  await recusa(POS, /181: ausente/, "postcheck antes da 181");
  await recusa(CONFIRMA + DOWN, /a 181 não está aplicada/, "down sem a 181");
  await a.query(POS175);
  await recusa(POS175_COM_181, /175: restrições de festa_vaga_aceites divergentes/, "sem a 181, os hashes da 181 não valem para a 175");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  // Com a 181: o postcheck histórico da 175 acusa e o vigente (sucessora de trecho) passa, como o registro confere (r1 do Astra).
  await recusa(POS175, /175: restrições de festa_vaga_aceites divergentes/, "postcheck histórico da 175 depois da 181");
  await a.query(POS175_COM_181);
  const da181 = await catalogo();
  assert.deepEqual(await linhas(), dados, "a 181 não altera linhas");
  for (const k of ["colunas", "indices", "funcoes", "gatilhos"] as const) assert.deepEqual(da181[k], antes[k], `${k}: nada muda`);
  assert.deepEqual(diferenca(antes.restricoes, da181.restricoes).map((x) => x.split(":")[0]),
    ["festa_equipe_convite_eventos.kidmais168_eventos_origem_check", "festa_vaga_aceites.kidmais168_aceites_origem_check"]);
  assert.deepEqual(diferenca(da181.restricoes, antes.restricoes).map((x) => x.split(":")[0]),
    ["festa_equipe_convite_eventos.kidmais181_eventos_origem_check", "festa_vaga_aceites.kidmais181_aceites_origem_check"]);
  await recusa(PRE, /181 já presente/, "precheck repetido");
  await recusa(UP, /181: já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_181/, "down sem confirmação");
  for (const chave of ["production:181", "staging:181"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 181/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da181);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo anterior");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da181, "up de novo reproduz a 181");
});

test("181: só as duas tabelas da 168 recebem trava forte, e é ACCESS EXCLUSIVE (como diz o roteiro)", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  let fortes: string[] = [];
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string }>(`SELECT DISTINCT c.relname || ':' || l.mode AS t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind = 'r' AND l.mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock') ORDER BY 1`, [pidA]);
    fortes = r.rows.map((x) => x.t);
  } finally { await a.query("ROLLBACK"); }
  assert.deepEqual(fortes, ["festa_equipe_convite_eventos:AccessExclusiveLock", "festa_vaga_aceites:AccessExclusiveLock"], `travas fortes: ${fortes.join(", ")}`);
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("181: postcheck recusa a 181 alterada; precheck e up recusam base sem a 168, sem a 171 ou sem os CHECKs da 168", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vaga_aceites RENAME TO festa_vaga_aceites_x", /181 requer a 168 e a 171/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_app_sessoes RENAME TO sessoes_x", /181 requer a 168 e a 171/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_equipe_convite_eventos RENAME TO eventos_x", /181: exige a 168/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_app_sessoes RENAME TO sessoes_x", /181: exige a 171/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vaga_aceites DROP CONSTRAINT kidmais168_aceites_origem_check", /181: CHECKs de origem da 168 ausentes/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_equipe_convite_eventos DROP CONSTRAINT kidmais168_eventos_origem_check", /181: CHECKs de origem da 168 ausentes/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE TABLE public.kidmais181_sobra (x int)", /181 já presente ou divergente/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DROP CONSTRAINT kidmais181_aceites_origem_check, ADD CONSTRAINT kidmais181_aceites_origem_check CHECK (origem IN ('POSSE_DO_LINK', 'SESSAO_APP', 'OUTRA'))", /CHECK de origem do aceite divergente/],
    [POS, "", "ALTER TABLE public.festa_equipe_convite_eventos DROP CONSTRAINT kidmais181_eventos_origem_check, ADD CONSTRAINT kidmais181_eventos_origem_check CHECK (origem IN ('PAINEL', 'POSSE_DO_LINK', 'SISTEMA', 'SESSAO_APP'))", /CHECK de origem do histórico divergente/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites ADD CONSTRAINT kidmais168_aceites_origem_check CHECK (origem IS NOT NULL)", /CHECK de origem da 168 sobrando/],
    [POS, "", "CREATE TABLE public.kidmais181_sobra (x int)", /objetos kidmais181_\* divergentes/],
  ];
  const antes = await catalogo();
  for (const [check, preparo, mutacao, re] of casos) {
    await a.query("BEGIN");
    try {
      if (preparo) await a.query(preparo);
      await a.query(mutacao);
      await assert.rejects(a.query(check === UP ? corpo(UP) : check), (e) => re.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  // Homônimos da 168 em outro esquema não são sobra (r2 do Astra, P2): o postcheck olha só as duas tabelas de public.
  await a.query("BEGIN");
  try {
    await a.query(`CREATE SCHEMA b1b_homonimo168;
      CREATE TABLE b1b_homonimo168.festa_vaga_aceites (origem text, CONSTRAINT kidmais168_aceites_origem_check CHECK (origem IS NOT NULL));
      CREATE TABLE b1b_homonimo168.festa_equipe_convite_eventos (origem text, CONSTRAINT kidmais168_eventos_origem_check CHECK (origem IS NOT NULL))`);
    await a.query(POS);
  } finally { await a.query("ROLLBACK"); }
  assert.deepEqual(await catalogo(), antes, "nada mudou");
});

test("181: regras de origem no banco; com resposta pelo aplicativo ou tentativa ativa o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const id = "00000000-0000-4000-8000-000000000181";
  const evento = (origem: string, usuario: string | null) => a.query(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, tipo, origem, usuario_id)
    VALUES ($1, $1, $1, 'OFERTA_RECUSADA', $2, $3)`, [id, origem, usuario]);
  const viola = async (f: () => Promise<unknown>, rotulo: string) => {
    await a.query("SAVEPOINT s");
    await assert.rejects(f(), (e) => /kidmais181_eventos_origem_check|kidmais181_aceites_origem_check/.test(String((e as { constraint?: string }).constraint)), rotulo);
    await a.query("ROLLBACK TO SAVEPOINT s");
  };
  await a.query("BEGIN");
  try {
    // Réplica: sem as FKs (gatilhos), só os CHECKs valem; nada disto chega ao COMMIT.
    await a.query("SET LOCAL session_replication_role = replica");
    await viola(() => evento("SESSAO_APP", id), "SESSAO_APP com usuário do painel");
    await viola(() => evento("OUTRA", null), "origem desconhecida");
    await viola(() => evento("PAINEL", null), "PAINEL sem usuário continua recusado");
    await viola(() => evento("POSSE_DO_LINK", id), "POSSE_DO_LINK com usuário continua recusado");
    await viola(() => a.query(`INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash, origem)
      VALUES ($1, $1, $1, $1, $1, $1, '{}'::jsonb, $2, 'PAINEL')`, [id, "b".repeat(64)]), "aceite pelo painel");
    await evento("SESSAO_APP", null);
    await a.query("SET LOCAL session_replication_role = origin");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN).replace(/^SET LOCAL statement_timeout[^;]*;/m, "")), /já há respostas pelo aplicativo/, "down com resposta pelo aplicativo");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '181', 'backup-sintetico-181', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});

test("181: CHECKs homônimos da 168 em outro esquema ficam intactos em precheck, up, postcheck e down", { skip: !opt(), timeout: 300_000 }, async () => {
  // r5 do Astra na B1b, P3 7: os homônimos nascem no modelo 175 (antes da 181) e atravessam o ciclo inteiro; uma busca pelos nomes
  // antigos fora de public no precheck, no up ou no down recusaria ou apagaria o objeto errado.
  await a.query(CONFIRMA + DOWN);
  await a.query(`CREATE SCHEMA b1b2_homonimo168;
    CREATE TABLE b1b2_homonimo168.festa_vaga_aceites (origem text, CONSTRAINT kidmais168_aceites_origem_check CHECK (origem IS NOT NULL));
    CREATE TABLE b1b2_homonimo168.festa_equipe_convite_eventos (origem text, CONSTRAINT kidmais168_eventos_origem_check CHECK (origem IS NOT NULL))`);
  const homonimos = async () => (await a.query<{ x: string }>(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x
    FROM pg_constraint WHERE connamespace = 'b1b2_homonimo168'::regnamespace ORDER BY 1`)).rows.map((r) => r.x);
  try {
    const antes = await homonimos();
    assert.equal(antes.length, 2);
    await a.query(PRE); assert.deepEqual(await homonimos(), antes, "precheck");
    await a.query(UP); assert.deepEqual(await homonimos(), antes, "up");
    await a.query(POS); assert.deepEqual(await homonimos(), antes, "postcheck");
    await a.query(CONFIRMA + DOWN); assert.deepEqual(await homonimos(), antes, "down");
    await a.query(PRE); await a.query(UP); await a.query(POS);
    assert.deepEqual(await homonimos(), antes, "up de novo");
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await a.query("DROP SCHEMA IF EXISTS b1b2_homonimo168 CASCADE");
  }
  await a.query(POS);
});
