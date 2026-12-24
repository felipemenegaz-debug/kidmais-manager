import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { empresa } from "../marketing/harness-postgres.ts";

/**
 * 172 (fornecedores da festa) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 170: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com tentativa ativa ou com dados recusa;
 * o down confirmado volta ao catálogo exato da 170 e o up seguinte reproduz o da 172. O postcheck recusa a 172 alterada.
 * Nenhuma linha antiga muda e só as tabelas novas recebem trava forte.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261221_172_fornecedores_festa.sql"), DOWN = ler("rollback/20261221_172_fornecedores_festa_down.sql");
const PRE = ler("checks/20261221_172_precheck.sql"), POS = ler("checks/20261221_172_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_172 = 'remover-fornecedores-vazios';";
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
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festas", "contratos", "fechamentos", "usuarios_administrativos", "prestadores", "festa_vagas", "festa_equipe_eventos"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("172: ciclo completo e recusas sem efeito; nenhuma linha antiga muda; down volta à 170 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da170 = await catalogo();
  const antes = await linhasAntigas();
  await recusa(POS, /172: tabela ausente/, "postcheck antes da 172");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da172 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 172 não altera linhas existentes");
  assert.deepEqual(da172.gatilhos.filter((g) => !da170.gatilhos.includes(g)).length, 2, "só os dois gatilhos novos, nas tabelas novas");
  assert.ok(da172.gatilhos.filter((g) => !da170.gatilhos.includes(g)).every((g) => /ON public\.(festa_fornecimentos|fornecedor_eventos) /.test(g)));
  await recusa(PRE, /172 já presente/, "precheck repetido");
  await recusa(UP, /172 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_172/, "down sem confirmação");
  for (const chave of ["production:172", "staging:172"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 172/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da172);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da170, "down volta ao catálogo da 170");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da172, "up de novo reproduz a 172");
});

test("172: só as tabelas novas recebem trava forte durante a aplicação", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  let fortes: string[] = [];
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string }>(`SELECT DISTINCT c.relname AS t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind = 'r' AND l.mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock') ORDER BY 1`, [pidA]);
    fortes = r.rows.map((x) => x.t);
  } finally { await a.query("ROLLBACK"); }
  // As FKs para tabelas existentes pedem ShareRowExclusive nelas (como em toda tabela nova com FK); nenhuma é alterada.
  const existentes = fortes.filter((t) => !["fornecedores", "festa_fornecimentos", "fornecedor_eventos"].includes(t));
  assert.deepEqual(existentes.filter((t) => !["empresas", "festas", "usuarios_administrativos"].includes(t)), [], `travas fortes inesperadas: ${existentes.join(", ")}`);
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("172: postcheck recusa a 172 alterada; precheck e up recusam base sem as antecessoras ou com objeto da 172", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festas RENAME TO festas_x", /172 requer a 009, a 013, a 016 e a 043/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.empresas RENAME TO empresas_x", /172 exige a 009, a 013, a 016 e a 043/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE TABLE public.fornecedores (id int)", /172 já presente/],
    [UP, CONFIRMA + corpo(DOWN), "CREATE FUNCTION public.kidmais172_evento_conferir() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'", /172 já aplicada/],
    [POS, "", "ALTER TABLE public.fornecedores ALTER COLUMN telefone DROP NOT NULL", /colunas de fornecedores divergentes/],
    [POS, "", "ALTER TABLE public.fornecedores DROP CONSTRAINT kidmais172_fornecedores_email_check", /restrições de fornecedores divergentes/],
    [POS, "", "CREATE INDEX x172 ON public.fornecedores (telefone)", /índices de fornecedores divergentes/],
    [POS, "", "ALTER TABLE public.festa_fornecimentos ALTER COLUMN situacao SET DEFAULT 'CONFIRMADO'", /colunas de festa_fornecimentos divergentes/],
    [POS, "", "ALTER TABLE public.festa_fornecimentos DROP CONSTRAINT kidmais172_fornecimentos_fornecedor_fk", /restrições de festa_fornecimentos divergentes/],
    [POS, "", "DROP INDEX public.kidmais172_fornecimentos_festa_idx", /índices de festa_fornecimentos divergentes/],
    [POS, "", "ALTER TABLE public.fornecedor_eventos ALTER COLUMN valores SET DEFAULT '{}'::jsonb", /colunas de fornecedor_eventos divergentes/],
    [POS, "", "ALTER TABLE public.fornecedor_eventos DROP CONSTRAINT kidmais172_eventos_chave_uk", /restrições de fornecedor_eventos divergentes/],
    [POS, "", "DROP INDEX public.kidmais172_eventos_festa_idx", /índices de fornecedor_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_fornecimentos DISABLE TRIGGER kidmais172_fornecimentos_conferir", /gatilhos divergentes/],
    [POS, "", "CREATE OR REPLACE FUNCTION public.kidmais172_evento_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS 'BEGIN RETURN NEW; END'", /funções divergentes/],
  ];
  for (const [check, preparo, mutacao, re] of casos) {
    await a.query("BEGIN");
    try {
      if (preparo) await a.query(preparo);
      await a.query(mutacao);
      await assert.rejects(a.query(check === UP ? corpo(UP) : check), (e) => re.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});

test("172: com dado ou tentativa ativa no registro o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  await a.query("BEGIN");
  try {
    const A = await empresa(a, "Buffet 172 sintético");
    await a.query("INSERT INTO fornecedores (empresa_id, nome, telefone, criado_por) VALUES ($1, 'Fornecedor sintético', '61999990000', $2)", [A, usuario]);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há dados de fornecedores gravados/, "down com fornecedor");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '172', 'backup-sintetico-172', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
