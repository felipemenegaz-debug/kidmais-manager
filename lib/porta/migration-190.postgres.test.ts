import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 190 (conferência da festa) — ciclo no PostgreSQL DESCARTÁVEL sobre a 187: precheck, up e postcheck passam; repetidos recusam sem alterar
 * nada; nada existente muda; o down recusa com linha gravada, sem confirmação e com o registro ocupado, e o confirmado volta ao catálogo
 * exato. As recusas das linhas (outra empresa, alterar, apagar, cobrança recebida) ficam em conferencia.postgres.test.ts, com festa real.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261231_190_festa_conferencias.sql"), DOWN = ler("rollback/20261231_190_festa_conferencias_down.sql");
const PRE = ler("checks/20261231_190_precheck.sql"), POS = ler("checks/20261231_190_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_190 = 'remover-conferencia-vazia';";
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '-') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    funcoes: await q(`SELECT p.oid::regprocedure::text || md5(p.prosrc) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("190: ciclo, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusa(POS, /190/, "postcheck antes da 190");
  await recusa(CONFIRMA + DOWN, /a 190 não está aplicada/, "down sem a 190");
  await a.query("RESET kidmais.rollback_190");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  for (const k of Object.keys(antes) as Array<keyof typeof antes>) {
    assert.deepEqual(antes[k].filter((x) => !depois[k].includes(x)), [], `${k}: nada existente muda`);
    for (const novo of depois[k].filter((x) => !antes[k].includes(x))) assert.match(novo, /festa_conferencias|^kidmais190_/);
  }
  await recusa(PRE, /190/, "precheck repetido");
  await recusa(UP, /190: já aplicada/, "up repetido");
  await recusa(DOWN, /190 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:190", "production:190"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 190 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);

  // Uma linha segura o down (sem gatilhos nem FKs, só para o down ver).
  await a.query("SET session_replication_role = replica");
  await a.query(`INSERT INTO festa_conferencias (id, empresa_id, festa_id, decisao, contagem, pagantes, contratados, marcacoes, pedido_hash, criada_por)
    VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'SEM_EXCEDENTE', '{}', 1, 1, 1, repeat('a', 64), gen_random_uuid())`);
  try { await recusa(CONFIRMA + DOWN, /há conferência gravada/, "com linha"); }
  finally { await a.query("SET session_replication_role = replica"); await a.query("DELETE FROM festa_conferencias"); await a.query("SET session_replication_role = origin"); }

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 190");
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_190");
});

test("190: o postcheck acusa objeto adulterado", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  try {
    for (const [sql, re] of [
      ["ALTER TABLE festa_conferencias DISABLE TRIGGER kidmais190_conferencia_guarda", /gatilhos divergentes/],
      ["ALTER TABLE festa_conferencias ADD COLUMN extra int", /colunas divergentes/],
      ["ALTER TABLE festa_conferencias DROP CONSTRAINT kidmais190_conferencia_cobranca", /restrições divergentes/],
      ["DROP INDEX kidmais190_conferencia_valendo_uk", /índices divergentes/],
      ["CREATE OR REPLACE FUNCTION kidmais190_conferencia_guardar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$", /funções divergentes/],
      ["ALTER TABLE festas ADD CONSTRAINT kidmais190_intrusa CHECK (true)", /fora da tabela/],
    ] as Array<[string, RegExp]>) {
      await a.query("BEGIN");
      await a.query(sql);
      await recusa(POS, re, sql);
    }
    await a.query(POS);
  } finally { await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_190"); }
});
