import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../../comercial/postgres-descartavel.ts";

/**
 * 166 (baixa automática do Pix das parcelas) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 165 (a antecessora): precheck, up e
 * postcheck passam; repetidos recusam; down sem confirmação recusa; down confirmado volta ao catálogo da 165 e o up seguinte
 * reproduz o da 166. O comportamento (posse, RLS, invalidação, evento SISTEMA) fica em baixa-pix.postgres.test.ts.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261216_166_pix_parcela_provedor.sql"), DOWN = ler("rollback/20261216_166_pix_parcela_provedor_down.sql");
const PRE = ler("checks/20261216_166_precheck.sql"), POS = ler("checks/20261216_166_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio';";
let a: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); });
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q(`SELECT oid::regprocedure::text || ':' || md5(prosrc) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    politicas: await q(`SELECT polrelid::regclass::text || ':' || polname AS x FROM pg_policy ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("166: ciclo completo e recusas sem efeito", { skip: !opt(), timeout: 300_000 }, async () => {
  const da165 = await catalogo();
  await recusa(POS, /166 postcheck/, "postcheck antes da 166");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da166 = await catalogo();
  assert.ok(da166.politicas.length === da165.politicas.length + 4, "quatro políticas novas");
  await recusa(PRE, /166 precheck: tabela do Pix por provedor já existe/, "precheck repetido");
  await recusa(UP, /166: tabela do Pix por provedor já existe/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_166/, "down sem confirmação");
  assert.deepEqual(await catalogo(), da166);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da165, "down volta ao catálogo da 165");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da166, "up de novo reproduz a 166");
});
