import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { empresa } from "../../marketing/harness-postgres.ts";

/**
 * 176 (prazo de quitação do Pix parcelado) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 171: precheck, up e postcheck
 * passam; repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com tentativa ativa ou com prazo
 * gravado recusa; o down confirmado volta ao catálogo exato da 171 e o up seguinte reproduz o da 176. Nenhuma linha muda.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_176_prazo_quitacao_pix.sql"), DOWN = ler("rollback/20261222_176_prazo_quitacao_pix_down.sql");
const PRE = ler("checks/20261222_176_precheck.sql"), POS = ler("checks/20261222_176_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_176 = 'remover-prazo-quitacao-vazio';";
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
  for (const t of ["empresas", "festas", "contratos", "fechamentos", "usuarios_administrativos", "pagamento_parcelas", "empresa_pix_recebimento"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

/** Linhas de contrato_versoes sem a coluna nova: o conteúdo antigo é idêntico antes e depois. */
const versoes = async () => (await a.query<{ h: string; n: number }>(`SELECT md5(coalesce(string_agg((to_jsonb(v) - 'prazo_quitacao_pix_dias')::text, '|' ORDER BY v.id), '')) AS h, count(*)::int AS n FROM contrato_versoes v`)).rows[0];

test("176: ciclo completo e recusas sem efeito; nenhuma linha muda; down volta à 171 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da171 = await catalogo();
  const antes = await linhasAntigas(), versoesAntes = await versoes();
  await recusa(POS, /176: tabela ausente/, "postcheck antes da 176");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da176 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 176 não altera linhas existentes");
  assert.deepEqual(await versoes(), versoesAntes, "nem as versões de contrato");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM contrato_versoes WHERE prazo_quitacao_pix_dias IS NOT NULL")).rows[0].n, 0, "contratos existentes ficam nulos");
  assert.deepEqual(da176.gatilhos, da171.gatilhos, "nenhum gatilho novo nem alterado");
  assert.deepEqual(da176.funcoes, da171.funcoes, "nenhuma função nova nem alterada");
  await recusa(PRE, /176 já presente/, "precheck repetido");
  await recusa(UP, /176 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_176/, "down sem confirmação");
  for (const chave of ["production:176", "staging:176"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 176/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da176);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da171, "down volta ao catálogo da 171");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da176, "up de novo reproduz a 176");
});

test("176: postcheck recusa a 176 alterada; precheck e up recusam base sem as antecessoras ou com objeto da 176", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.empresas RENAME TO empresas_x", /176 requer a 009, a 013 e a 031/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.empresas RENAME TO empresas_x", /176 exige a 009, a 013 e a 031/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.contrato_versoes ADD COLUMN prazo_quitacao_pix_dias int", /176 já presente/],
    [UP, CONFIRMA + corpo(DOWN), "CREATE TABLE public.empresa_pix_prazo_quitacao (id int)", /176 já aplicada/],
    [POS, "", "ALTER TABLE public.empresa_pix_prazo_quitacao ALTER COLUMN dias SET DEFAULT 7", /colunas de empresa_pix_prazo_quitacao divergentes/],
    [POS, "", "ALTER TABLE public.empresa_pix_prazo_quitacao DROP CONSTRAINT kidmais176_prazo_dias_check", /restrições de empresa_pix_prazo_quitacao divergentes/],
    [POS, "", "CREATE INDEX x176 ON public.empresa_pix_prazo_quitacao (dias)", /índices de empresa_pix_prazo_quitacao divergentes/],
    [POS, "", "CREATE TRIGGER x176 BEFORE UPDATE ON public.empresa_pix_prazo_quitacao FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilho inesperado/],
    [POS, "", "ALTER TABLE public.contrato_versoes ALTER COLUMN prazo_quitacao_pix_dias SET DEFAULT 7", /coluna prazo_quitacao_pix_dias ausente ou divergente/],
    [POS, "", "ALTER TABLE public.contrato_versoes DROP CONSTRAINT kidmais176_versoes_prazo_check", /CHECK do prazo da versão divergente/],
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

test("176: limites no banco; com prazo gravado ou tentativa ativa no registro o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  await a.query("BEGIN");
  try {
    const A = await empresa(a, "Buffet 176 sintético");
    for (const dias of [-1, 31]) {
      await a.query("SAVEPOINT s");
      await assert.rejects(a.query("INSERT INTO empresa_pix_prazo_quitacao (empresa_id, dias, atualizado_por) VALUES ($1, $2, $3)", [A, dias, usuario]), /kidmais176_prazo_dias_check/);
      await a.query("ROLLBACK TO SAVEPOINT s");
    }
    await a.query("INSERT INTO empresa_pix_prazo_quitacao (empresa_id, dias, atualizado_por) VALUES ($1, 0, $2)", [A, usuario]);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há prazo de quitação gravado/, "down com configuração");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '176', 'backup-sintetico-176', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
