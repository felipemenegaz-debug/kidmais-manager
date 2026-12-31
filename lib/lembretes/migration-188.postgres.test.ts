import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 188 (pausas e liberações dos lembretes) — ciclo no PostgreSQL DESCARTÁVEL sobre a 187: precheck, up e postcheck passam; repetidos
 * recusam sem alterar nada; nada existente muda; o down recusa com linha gravada, sem confirmação e com o registro ocupado, e o
 * confirmado volta ao catálogo exato. As recusas das linhas ficam em pausas.postgres.test.ts, com contrato e Pix reais.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261230_188_lembretes_pausas.sql"), DOWN = ler("rollback/20261230_188_lembretes_pausas_down.sql");
const PRE = ler("checks/20261230_188_precheck.sql"), POS = ler("checks/20261230_188_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_188 = 'remover-lembretes-vazios';";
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

test("188: ciclo, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusa(POS, /188/, "postcheck antes da 188");
  await recusa(CONFIRMA + DOWN, /a 188 não está aplicada/, "down sem a 188");
  await a.query("RESET kidmais.rollback_188");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  for (const k of Object.keys(antes) as Array<keyof typeof antes>) {
    assert.deepEqual(antes[k].filter((x) => !depois[k].includes(x)), [], `${k}: nada existente muda`);
    for (const novo of depois[k].filter((x) => !antes[k].includes(x))) assert.match(novo, /lembrete_pausas|lembrete_liberacoes|^kidmais188_/);
  }
  await recusa(PRE, /188/, "precheck repetido");
  await recusa(UP, /188: já aplicada/, "up repetido");
  await recusa(DOWN, /188 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:188", "production:188"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 188 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);

  // Uma linha em qualquer das duas segura o down (sem gatilhos nem FKs, só para o down ver).
  const linhas: Array<[string, string]> = [
    ["lembrete_pausas", "(empresa_id, cliente_id, alcance, operacao, criada_por) VALUES (gen_random_uuid(), gen_random_uuid(), 'FAMILIA', gen_random_uuid(), gen_random_uuid())"],
    ["lembrete_liberacoes", "(empresa_id, parcela_id, conferencia_id, liberada_por) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid())"],
  ];
  for (const [tabela, valores] of linhas) {
    await a.query("SET session_replication_role = replica");
    await a.query(`INSERT INTO ${tabela} ${valores}`);
    try { await recusa(CONFIRMA + DOWN, /há pausa ou liberação gravada/, tabela); }
    finally { await a.query("SET session_replication_role = replica"); await a.query(`DELETE FROM ${tabela}`); await a.query("SET session_replication_role = origin"); }
  }

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 188");
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_188");
});

test("188: o postcheck acusa objeto adulterado", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  try {
    for (const [sql, re] of [
      ["ALTER TABLE lembrete_pausas DISABLE TRIGGER kidmais188_pausa_guarda", /gatilhos divergentes/],
      ["ALTER TABLE lembrete_liberacoes ADD COLUMN extra int", /colunas divergentes/],
      ["ALTER TABLE lembrete_pausas DROP CONSTRAINT kidmais188_pausa_alvo", /restrições divergentes/],
      ["DROP INDEX kidmais188_pausa_familia_uk", /índices divergentes/],
      ["CREATE OR REPLACE FUNCTION kidmais188_liberacao_guardar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$", /funções divergentes/],
      ["ALTER TABLE festas ADD CONSTRAINT kidmais188_intrusa CHECK (true)", /fora das tabelas dos lembretes/],
    ] as Array<[string, RegExp]>) {
      await a.query("BEGIN");
      await a.query(sql);
      await recusa(POS, re, sql);
    }
    await a.query(POS);
  } finally { await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_188"); }
});
