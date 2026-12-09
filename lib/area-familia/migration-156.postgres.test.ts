import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 156 (várias festas do mesmo contratante) — ciclo da migration no PostgreSQL DESCARTÁVEL recriado do modelo 125 (sem
 * linhas da área): precheck passa; up; postcheck passa; precheck e up repetidos recusam sem alterar nada; down sem a
 * confirmação recusa; down COMMITA e o catálogo volta IDÊNTICO ao da 125; up de novo reproduz o MESMO catálogo. O precheck
 * recusa a 123 alterada nos três pontos que a 156 muda; o postcheck recusa a 156 incompleta. A recusa do down COM dados
 * fica na suíte do comportamento (varias-festas.postgres.test.ts).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const UP = readFileSync("database/migrations/20261208_156_area_familia_varias_festas.sql", "utf8");
const DOWN = readFileSync("database/rollback/20261208_156_area_familia_varias_festas_down.sql", "utf8");
const PRE = readFileSync("database/checks/20261208_156_precheck.sql", "utf8");
const POS = readFileSync("database/checks/20261208_156_postcheck.sql", "utf8");
const CONFIRMA = "SET kidmais.rollback_156 = 'remover-varias-festas-vazias';";
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");

let a: Client;
let com125 = false;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  com125 = (await a.query("SELECT to_regclass('public.festa_pendencias_familia') IS NOT NULL AS ok")).rows[0].ok;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    constraints: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    gatilhos: await q(`SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgenabled::text || ':' || pg_get_triggerdef(oid) AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q(`SELECT p.oid::regprocedure::text || ':' || md5(replace(prosrc, chr(13), '')) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
async function recusaEmTx(preparo: string, sql: string, re: RegExp, rotulo: string) {
  await a.query("BEGIN");
  try {
    await a.query(preparo);
    await assert.rejects(a.query(semTransacao(sql)), (e) => re.test((e as Error).message), rotulo);
  } finally { await a.query("ROLLBACK"); }
}

test("156: ciclo — precheck → up → postcheck; repetidos recusam; down confirmado volta ao catálogo da 125; up reproduz", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  const da125 = await catalogo();
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  const da156 = await catalogo();
  assert.ok(da156.colunas.some((c) => c.startsWith("area_familia_sessoes.origem_sessao_id:uuid:YES")));
  assert.ok(da156.colunas.some((c) => c.startsWith("area_familia_sessoes.validacao_id:uuid:YES")));
  await recusa(PRE, /156 já presente/, "precheck com a 156 instalada");
  await recusa(UP, /156 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_156/, "down sem confirmação");
  assert.deepEqual(await catalogo(), da156, "as recusas não alteram nada");

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da125, "o down volta ao catálogo da 125, byte a byte");
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), da156, "up/down/up: o catálogo volta idêntico");
});

test("156: precheck recusa a 123 alterada nos pontos que a 156 muda (ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  const down = CONFIRMA + semTransacao(DOWN);
  const instalada = (await a.query("SELECT to_regprocedure('public.kidmais156_sessao_cascata()') IS NOT NULL AS ok")).rows[0].ok;
  const base = instalada ? down : "";
  await recusaEmTx(`${base} ALTER TABLE public.area_familia_sessoes ALTER COLUMN validacao_id DROP NOT NULL;`, PRE, /validacao_id fora do formato/, "validacao_id nulo");
  await recusaEmTx(`${base} ALTER TABLE public.area_familia_sessoes DROP CONSTRAINT area_familia_sessoes_revogacao_check;`, PRE, /revogacao_check fora/, "CHECK ausente");
  await recusaEmTx(`${base} DROP TRIGGER area_familia_sessoes_prova_trg ON public.area_familia_sessoes;`, PRE, /prova_trg fora/, "gatilho ausente");
  await recusaEmTx(`${base} CREATE OR REPLACE FUNCTION public.kidmais_123_festa_pessoas_validar() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';`,
    PRE, /festa_pessoas_validar\(\) fora/, "corpo trocado");
  await recusaEmTx(`${base} ALTER TABLE public.festa_pessoas RENAME TO festa_pessoas_x;`, PRE, /156 requer a 123/, "sem a 123");
  await recusaEmTx(`${base} ALTER TABLE public.festa_pessoas RENAME TO festa_pessoas_x;`, UP, /156 exige a 123/, "up sem a 123");
});

const DO_POS = POS.slice(POS.indexOf("DO $$"), POS.indexOf("END $$;") + "END $$;".length);
const S = "public.area_familia_sessoes";
const NEGATIVOS: Array<[string, string, RegExp]> = [
  ["coluna com padrão", `ALTER TABLE ${S} ALTER COLUMN origem_sessao_id SET DEFAULT gen_random_uuid()`, /origem_sessao_id ausente ou divergente/],
  ["validacao_id obrigatório", `DELETE FROM ${S}; ALTER TABLE ${S} ALTER COLUMN validacao_id SET NOT NULL`, /validacao_id ainda obrigatório/],
  ["FK com CASCADE", `ALTER TABLE ${S} DROP CONSTRAINT kidmais156_sessoes_origem_fk, ADD CONSTRAINT kidmais156_sessoes_origem_fk FOREIGN KEY (origem_sessao_id) REFERENCES ${S}(id) ON DELETE CASCADE`, /kidmais156_sessoes_origem_fk/],
  ["CHECK da prova ausente", `ALTER TABLE ${S} DROP CONSTRAINT kidmais156_sessoes_prova_check`, /kidmais156_sessoes_prova_check/],
  ["motivos sem TROCA_DE_FESTA", `ALTER TABLE ${S} DROP CONSTRAINT area_familia_sessoes_revogacao_check, ADD CONSTRAINT area_familia_sessoes_revogacao_check CHECK (revogada_em IS NULL)`, /revogacao_check/],
  ["índice sem WHERE", `DROP INDEX public.kidmais156_sessoes_origem_ativa_idx; CREATE UNIQUE INDEX kidmais156_sessoes_origem_ativa_idx ON ${S} (origem_sessao_id)`, /origem_ativa_idx/],
  ["índice sem UNIQUE", `DROP INDEX public.kidmais156_sessoes_origem_ativa_idx; CREATE INDEX kidmais156_sessoes_origem_ativa_idx ON ${S} (origem_sessao_id) WHERE origem_sessao_id IS NOT NULL AND revogada_em IS NULL`, /origem_ativa_idx/],
  ["prova sem WHEN", `DROP TRIGGER area_familia_sessoes_prova_trg ON ${S}; CREATE CONSTRAINT TRIGGER area_familia_sessoes_prova_trg AFTER INSERT ON ${S} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.kidmais_123_sessao_exige_prova()`, /area_familia_sessoes_prova_trg/],
  ["cascata desligada", `ALTER TABLE ${S} DISABLE TRIGGER kidmais156_sessoes_cascata_trg`, /kidmais156_sessoes_cascata_trg/],
  ["filha ausente", `DROP TRIGGER kidmais156_sessoes_filha_trg ON ${S}`, /kidmais156_sessoes_filha_trg/],
  ["cascata com SECURITY DEFINER", "ALTER FUNCTION public.kidmais156_sessao_cascata() SECURITY DEFINER", /kidmais156_sessao_cascata/],
  ["corpo da validação de pessoas da 123", `CREATE OR REPLACE FUNCTION public.kidmais_123_festa_pessoas_validar() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'`, /kidmais_123_festa_pessoas_validar/],
];

test("156: o postcheck recusa a 156 incompleta ou alterada (um caso por transação, ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  if (!(await a.query("SELECT to_regprocedure('public.kidmais156_sessao_cascata()') IS NOT NULL AS ok")).rows[0].ok) await a.query(UP);
  for (const [rotulo, mutacao, re] of NEGATIVOS) {
    await a.query("BEGIN");
    try {
      await a.query("SET LOCAL search_path = public, pg_catalog");
      await a.query(mutacao);
      await assert.rejects(a.query(DO_POS), (e) => re.test((e as Error).message), rotulo);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});
