import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 187 (porta da festa) — ciclo no PostgreSQL DESCARTÁVEL sobre a 185: precheck, up e postcheck passam; repetidos recusam sem alterar
 * nada; nada existente muda; o down recusa com linha gravada, sem confirmação e com o registro ocupado, e o confirmado volta ao
 * catálogo exato. As recusas das linhas (outra empresa, outra festa, alterar, apagar) ficam em porta.postgres.test.ts, com festa real.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261229_187_porta_festa.sql"), DOWN = ler("rollback/20261229_187_porta_festa_down.sql");
const PRE = ler("checks/20261229_187_precheck.sql"), POS = ler("checks/20261229_187_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_187 = 'remover-porta-vazia';";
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

test("187: ciclo, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusa(POS, /187/, "postcheck antes da 187");
  await recusa(CONFIRMA + DOWN, /a 187 não está aplicada/, "down sem a 187");
  await a.query("RESET kidmais.rollback_187");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  for (const k of Object.keys(antes) as Array<keyof typeof antes>) {
    assert.deepEqual(antes[k].filter((x) => !depois[k].includes(x)), [], `${k}: nada existente muda`);
    for (const novo of depois[k].filter((x) => !antes[k].includes(x))) assert.match(novo, /festa_chegadas|festa_porta_regras|porta_regras_empresa|^kidmais187_/);
  }
  await recusa(PRE, /187/, "precheck repetido");
  await recusa(UP, /187: já aplicada/, "up repetido");
  await recusa(DOWN, /187 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:187", "production:187"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 187 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);

  // Uma linha em qualquer das três segura o down (sem gatilhos nem FKs, só para o down ver).
  const linhas: Array<[string, string]> = [
    ["porta_regras_empresa", "(revisao, empresa_id, limite_tipo, aniversariante_paga, familia_paga, baba_paga, atualizado_por) VALUES (1, gen_random_uuid(), 'SEM_LIMITE', false, false, true, gen_random_uuid())"],
    ["festa_porta_regras", "(festa_id, empresa_id, limite_tipo, aniversariante_paga, familia_paga, baba_paga, origem, atualizado_por) VALUES (gen_random_uuid(), gen_random_uuid(), 'SEM_LIMITE', false, false, true, 'GESTAO', gen_random_uuid())"],
    ["festa_chegadas", "(id, empresa_id, festa_id, tipo, adultos, criancas, criancas_gratis, babas, aniversariantes, aparelho, marcado_em, usuario_id, pedido_hash) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'SEM_CONVITE', 1, 0, 0, 0, 0, gen_random_uuid(), now(), gen_random_uuid(), repeat('a', 64))"],
  ];
  for (const [tabela, valores] of linhas) {
    await a.query("SET session_replication_role = replica");
    await a.query(`INSERT INTO ${tabela} ${valores}`);
    try { await recusa(CONFIRMA + DOWN, /há chegada ou regra gravada/, tabela); }
    finally { await a.query("SET session_replication_role = replica"); await a.query(`DELETE FROM ${tabela}`); await a.query("SET session_replication_role = origin"); }
  }

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 187");
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_187");
});

test("187: o postcheck acusa objeto adulterado", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  try {
    for (const [sql, re] of [
      ["ALTER TABLE festa_chegadas DISABLE TRIGGER kidmais187_chegada_guarda", /gatilhos divergentes/],
      ["ALTER TABLE festa_chegadas ADD COLUMN extra int", /colunas divergentes/],
      ["ALTER TABLE festa_porta_regras DROP CONSTRAINT kidmais187_festa_regra_limite", /restrições divergentes/],
      ["DROP INDEX kidmais187_chegadas_festa_idx", /índices divergentes/],
      ["CREATE OR REPLACE FUNCTION kidmais187_chegada_guardar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$", /funções divergentes/],
      ["ALTER TABLE festas ADD CONSTRAINT kidmais187_intrusa CHECK (true)", /fora das tabelas da porta/],
    ] as Array<[string, RegExp]>) {
      await a.query("BEGIN");
      await a.query(sql);
      await recusa(POS, re, sql);
    }
    await a.query(POS);
  } finally { await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_187"); }
});
