import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";

/**
 * 177 (opção de somar o Pix à vista ao desconto do dia) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 165: precheck, up e
 * postcheck passam; repetidos recusam sem alterar nada; o down sem confirmação, com o registro ocupado ou com tentativa ativa recusa;
 * o down confirmado volta ao catálogo exato da 165. Nenhum buffet é ligado, nenhuma linha antiga muda e só empresa_regras_pagamento
 * recebe trava forte.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_177_pix_soma_dia.sql"), DOWN = ler("rollback/20261222_177_pix_soma_dia_down.sql");
const PRE = ler("checks/20261222_177_precheck.sql"), POS = ler("checks/20261222_177_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_177 = 'descartar-opcao-soma-dia';";
const corpo = (sql: string) => sql.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo(c: Client = a) {
  // contype 'n' (NOT NULL) só existe no catálogo do PostgreSQL 18; a obrigatoriedade já vai em colunas (is_nullable).
  const q = async (sql: string) => (await c.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n' ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const [t, sem] of [["empresa_regras_pagamento", " - 'pix_avista_soma_dia'"], ["fechamentos", ""], ["contratos", ""], ["contrato_versoes", ""], ["pacote_descontos", ""]] as const) {
    if (!(await a.query("SELECT to_regclass($1) IS NOT NULL AS ok", [`public.${t}`])).rows[0].ok) continue;
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg((to_jsonb(t)${sem})::text, '|' ORDER BY to_jsonb(t)::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  assert.ok(r.empresa_regras_pagamento && r.fechamentos && r.contratos);
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("177: ciclo completo e recusas sem efeito; nenhum buffet ligado, nenhuma linha antiga muda; down volta à 165 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da165 = await catalogo();
  const antes = await linhasAntigas();
  assert.ok(Number((await a.query("SELECT count(*)::int AS n FROM empresa_regras_pagamento")).rows[0].n) >= 1, "o modelo tem a linha da Kidmais (077)");
  await recusa(POS, /177: forma divergente .*ausente/, "postcheck antes da 177");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da177 = await catalogo();
  assert.deepEqual(da177.colunas.filter((x) => !da165.colunas.includes(x)), ["empresa_regras_pagamento:pix_avista_soma_dia:boolean:NO:false"]);
  assert.deepEqual({ ...da177, colunas: null }, { ...da165, colunas: null }, "só a coluna muda");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM empresa_regras_pagamento WHERE pix_avista_soma_dia")).rows[0].n, 0, "nenhum buffet é ligado, nem a Kidmais");
  assert.deepEqual(await linhasAntigas(), antes, "a 177 não altera linhas existentes");
  await recusa(PRE, /177 já presente/, "precheck repetido");
  await recusa(UP, /177 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_177/, "down sem confirmação");
  for (const chave of ["production:177", "staging:177"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 177/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da177);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da165, "down volta ao catálogo da 165");
  assert.deepEqual(await linhasAntigas(), antes);
  await recusa(CONFIRMA + DOWN, /a 177 não está aplicada/, "down repetido");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da177, "up de novo reproduz a 177");
});

test("177: só empresa_regras_pagamento recebe trava forte; forma alterada e base sem a 077 são recusadas; tentativa ativa barra o down", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  await a.query("BEGIN");
  try {
    await a.query(corpo(UP));
    const r = await b.query<{ t: string }>(`SELECT DISTINCT c.relname AS t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind = 'r' AND l.mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock') AND c.relnamespace = 'public'::regnamespace`, [pidA]);
    assert.deepEqual(r.rows.map((x) => x.t), ["empresa_regras_pagamento"]);
  } finally { await a.query("ROLLBACK"); }
  for (const [check, re] of [[PRE, /177 requer a 077/], [corpo(UP), /177 exige a 077/]] as const) {
    await a.query("BEGIN");
    try {
      await a.query("ALTER TABLE public.empresa_regras_pagamento RENAME TO empresa_regras_pagamento_x");
      await assert.rejects(a.query(check), (e) => re.test((e as Error).message));
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(PRE); await a.query(UP); await a.query(POS);
  for (const mutacao of ["ALTER COLUMN pix_avista_soma_dia SET DEFAULT true", "ALTER COLUMN pix_avista_soma_dia DROP DEFAULT", "ALTER COLUMN pix_avista_soma_dia DROP NOT NULL"]) {
    await a.query("BEGIN");
    try {
      await a.query(`ALTER TABLE public.empresa_regras_pagamento ${mutacao}`);
      await assert.rejects(a.query(POS), (e) => /177: forma divergente/.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '177', 'backup-sintetico-177', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/);
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
