import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 164 (contrato com assinaturas) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 162: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação ou com o registro ocupado recusa; o down confirmado volta ao
 * catálogo da 162 e o up seguinte reproduz o da 164. O postcheck recusa a 164 alterada. O comportamento do gatilho e o down
 * com dados ficam em services/contrato-com-assinaturas.postgres.test.ts, com contrato assinado de verdade.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261216_164_contrato_com_assinaturas.sql"), DOWN = ler("rollback/20261216_164_contrato_com_assinaturas_down.sql");
const PRE = ler("checks/20261216_164_precheck.sql"), POS = ler("checks/20261216_164_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_164 = 'remover-contrato-com-assinaturas-vazio';";
const D = "public.contrato_documentos";
const corpo = (sql: string) => sql.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q(`SELECT oid::regprocedure::text || ':' || md5(prosrc) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("164: ciclo completo e recusas sem efeito", { skip: !opt(), timeout: 300_000 }, async () => {
  const da162 = await catalogo();
  await recusa(POS, /164: coluna documento_origem_id ausente/, "postcheck antes da 164");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da164 = await catalogo();
  await recusa(PRE, /164 já presente/, "precheck repetido");
  await recusa(UP, /164 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_164/, "down sem confirmação");
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('production:164'))");
  try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 164/, "registro ocupado"); }
  finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('production:164'))"); }
  assert.deepEqual(await catalogo(), da164);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da162, "down volta ao catálogo da 162");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da164, "up de novo reproduz a 164");
});

test("164: base restaurada de um dump (CHECK da 013 com outro texto) passa pelo precheck e chega à 164", { skip: !opt(), timeout: 300_000 }, async () => {
  const texto = async () => (await a.query<{ x: string }>(`SELECT pg_get_constraintdef(oid) AS x FROM pg_constraint WHERE conrelid = '${D}'::regclass AND conname = 'contrato_documentos_categoria_check'`)).rows[0].x;
  const trocar = (def: string) => a.query(`ALTER TABLE ${D} DROP CONSTRAINT contrato_documentos_categoria_check, ADD CONSTRAINT contrato_documentos_categoria_check ${def}`);
  await a.query("BEGIN");
  try {
    await a.query(CONFIRMA + corpo(DOWN));
    const original = await texto();
    await trocar(original); // o restore relê o texto da definição
    const restaurado = await texto();
    assert.notEqual(restaurado, original);
    assert.match(restaurado, /ARRAY\[\('CONTRATO'::character varying\)::text, /);
    await a.query(PRE);
    await a.query("SAVEPOINT s");
    await trocar(restaurado.replace("'COMPROVANTE_ASSINATURA'", "'OUTRA'"));
    await assert.rejects(a.query(PRE), /fora do formato da 013/, "outro valor continua recusado");
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query(corpo(UP));
    await a.query(POS);
    // Restore de um dump tirado DEPOIS da 164: todo CHECK, índice e gatilho dela é relido do próprio texto.
    const da164 = await texto();
    const defs = (await a.query<{ origem: string; indice: string; gatilho: string }>(`SELECT
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '${D}'::regclass AND conname = 'kidmais164_documentos_origem_check') AS origem,
      pg_get_indexdef('public.kidmais164_documentos_assinado_uk'::regclass) AS indice,
      (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = '${D}'::regclass AND tgname = 'kidmais164_contrato_assinado_trg') AS gatilho`)).rows[0];
    await trocar(da164);
    await a.query(`ALTER TABLE ${D} DROP CONSTRAINT kidmais164_documentos_origem_check, ADD CONSTRAINT kidmais164_documentos_origem_check ${defs.origem}`);
    await a.query("DROP INDEX public.kidmais164_documentos_assinado_uk"); await a.query(defs.indice);
    await a.query(`DROP TRIGGER kidmais164_contrato_assinado_trg ON ${D}`); await a.query(defs.gatilho);
    const restaurado164 = await texto();
    assert.notEqual(restaurado164, da164);
    await a.query(POS);
    await a.query("SAVEPOINT s2");
    for (const [rotulo, def] of [["outro valor", restaurado164.replace("'CONTRATO_ASSINADO'", "'OUTRA'")], ["valor a mais", restaurado164.replace("ARRAY[", "ARRAY[('OUTRA'::character varying)::text, ")], ["não validado", `${restaurado164} NOT VALID`]]) {
      await trocar(def);
      await assert.rejects(a.query(POS), /CHECK de categoria fora do formato da 164/, `${rotulo} continua recusado`);
      await a.query("ROLLBACK TO SAVEPOINT s2");
    }
  } finally { await a.query("ROLLBACK"); }
});

test("164: precheck recusa a base fora do esperado; postcheck recusa a 164 alterada", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), `ALTER TABLE ${D} DROP CONSTRAINT contrato_documentos_categoria_check`, /fora do formato da 013/],
    [PRE, CONFIRMA + corpo(DOWN), `ALTER TABLE public.contrato_assinaturas RENAME COLUMN snapshot_hash TO x`, /coluna contrato_assinaturas.snapshot_hash ausente/],
    [POS, "", `ALTER TABLE ${D} DROP CONSTRAINT kidmais164_documentos_origem_fk`, /chave do documento de origem divergente/],
    [POS, "", `ALTER TABLE ${D} DROP CONSTRAINT kidmais164_documentos_origem_check`, /CHECK do documento de origem divergente/],
    [POS, "", "DROP INDEX public.kidmais164_documentos_assinado_uk", /índice único/],
    [POS, "", `ALTER TABLE ${D} DISABLE TRIGGER kidmais164_contrato_assinado_trg`, /gatilho divergente/],
    [POS, "", "ALTER FUNCTION public.kidmais164_contrato_assinado_coerente() SECURITY DEFINER", /função divergente/],
    [POS, "", `ALTER TABLE ${D} DROP CONSTRAINT contrato_documentos_categoria_check, ADD CONSTRAINT contrato_documentos_categoria_check CHECK (categoria IS NOT NULL)`, /CHECK de categoria fora do formato da 164/],
  ];
  for (const [check, preparo, mutacao, re] of casos) {
    await a.query("BEGIN");
    try {
      if (preparo) await a.query(preparo);
      await a.query(mutacao);
      await assert.rejects(a.query(check), (e) => re.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});
