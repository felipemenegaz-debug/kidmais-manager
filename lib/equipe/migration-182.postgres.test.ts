import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 182 (horário da vaga no minuto cheio, tela B B1b-2) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 181: precheck, up e
 * postcheck passam; repetidos recusam sem alterar nada; vaga fora do minuto cheio recusa o precheck e o up (sem corrigir nada);
 * com a 182 o banco recusa horário fora do minuto; o down sem confirmação ou com o registro ocupado recusa; o confirmado volta ao
 * catálogo exato da anterior. O postcheck da 167 confere pela sucessora de trecho da 182 enquanto ela estiver aplicada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261224_182_equipe_vaga_minuto_exato.sql"), DOWN = ler("rollback/20261224_182_equipe_vaga_minuto_exato_down.sql");
const PRE = ler("checks/20261224_182_precheck.sql"), POS = ler("checks/20261224_182_postcheck.sql");
const POS167 = ler("checks/20261217_167_postcheck.sql");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs");
/** Trecho da 182 na sucessora da 167 (o registro troca, com a 182 presente, o hash das restrições de festa_vagas). */
const trecho182 = (gen.SUCESSORA_DE_TRECHO["167"] as { via: string; de: string; para: string }[]).filter((t) => t.via === "182");
/** Mesma expressão do postcheck da 167 para as restrições de festa_vagas, entre aspas como no trecho. */
const hashVagas = async () => "'" + (await a.query<{ h: string }>(`SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex') AS h
  FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND contype <> 'n'`)).rows[0].h + "'";
const CONFIRMA = "SET kidmais.rollback_182 = 'remover-minuto-exato';";
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
const vagas = async () => (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.festa_vagas t`)).rows[0].h;
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
/** Vaga sintética (sem festa real: réplica só para a inserção) com o início deslocado em `us` microssegundos. */
async function vaga(us: number) {
  await a.query("SET session_replication_role = replica");
  try {
    return (await a.query<{ id: string }>(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES (gen_random_uuid(), gen_random_uuid(), 'Monitor sintético', date_trunc('minute', clock_timestamp()) + make_interval(secs => $1::double precision / 1000000),
        date_trunc('minute', clock_timestamp()) + interval '4 hours', gen_random_uuid(), current_date, gen_random_uuid()) RETURNING id`, [us])).rows[0].id;
  } finally { await a.query("SET session_replication_role = origin"); }
}

test("182: ciclo, recusas sem efeito, vaga fora do minuto e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  assert.equal(trecho182.length, 1);
  assert.ok(POS167.includes(trecho182[0].de), "o trecho parte do hash histórico do postcheck da 167");
  assert.equal(await hashVagas(), trecho182[0].de, "sem a 182: hash histórico da 167");
  await recusa(POS, /182: ausente/, "postcheck antes da 182");
  await recusa(CONFIRMA + DOWN, /a 182 não está aplicada/, "down sem a 182");
  // Vaga fora do minuto cheio: precheck e up recusam e não corrigem nada.
  const fora = await vaga(1);
  const dados = await vagas();
  await recusa(PRE, /182: 1 vaga\(s\) com horário fora do minuto cheio/, "precheck com vaga fora do minuto");
  await recusa(UP, /182: 1 vaga\(s\) com horário fora do minuto cheio/, "up com vaga fora do minuto");
  assert.equal(await vagas(), dados, "nada corrigido");
  assert.deepEqual(await catalogo(), antes);
  await a.query("DELETE FROM festa_vagas WHERE id = $1::uuid", [fora]);
  // Vaga no minuto cheio passa; o ciclo instala só o CHECK novo.
  const certa = await vaga(0);
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  assert.deepEqual(depois.restricoes.filter((x) => !antes.restricoes.includes(x)).map((x) => x.split(":")[0]), ["festa_vagas.kidmais182_vagas_minuto_check"]);
  assert.deepEqual(antes.restricoes.filter((x) => !depois.restricoes.includes(x)), [], "nada some");
  assert.deepEqual(depois.indices, antes.indices); assert.deepEqual(depois.gatilhos, antes.gatilhos);
  // O banco recusa horário fora do minuto, no início e no fim; no minuto cheio aceita.
  for (const col of ["inicio", "fim"]) {
    await assert.rejects(a.query(`UPDATE festa_vagas SET ${col} = ${col} + interval '1 microsecond' WHERE id = $1::uuid`, [certa]), (e) => (e as { code?: string }).code === "23514", col + " +1 µs");
    await assert.rejects(a.query(`UPDATE festa_vagas SET ${col} = ${col} + interval '30 seconds' WHERE id = $1::uuid`, [certa]), (e) => (e as { code?: string }).code === "23514", col + " +30 s");
  }
  await a.query("UPDATE festa_vagas SET fim = fim + interval '15 minutes' WHERE id = $1::uuid", [certa]);
  // Postcheck da 167: o histórico acusa, o vigente (sucessora de trecho da 182) passa.
  assert.equal(await hashVagas(), trecho182[0].para, "com a 182: o hash do trecho, o mesmo do postcheck da 182");
  assert.ok(POS.includes(trecho182[0].para));
  // Repetidos recusam sem mudar nada.
  await recusa(PRE, /182 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /182: já aplicada/, "up repetido");
  assert.deepEqual(await catalogo(), depois);
  // Down: sem confirmação e com o registro ocupado recusa; confirmado volta à anterior exata.
  await recusa(DOWN, /182 rollback: confirme/, "down sem confirmação");
  // Definição substituída com o mesmo nome (B1b-2 r2, P2 do Astra): o down recusa e preserva o substituto.
  await a.query("ALTER TABLE festa_vagas DROP CONSTRAINT kidmais182_vagas_minuto_check");
  await a.query("ALTER TABLE festa_vagas ADD CONSTRAINT kidmais182_vagas_minuto_check CHECK (fim > inicio)");
  const substituto = await catalogo();
  await recusa(CONFIRMA + DOWN, /182 rollback: CHECK de minuto cheio divergente; nada removido/, "down com definição substituída");
  assert.deepEqual(await catalogo(), substituto, "o substituto fica");
  await a.query("ALTER TABLE festa_vagas ADD CONSTRAINT kidmais182_vagas_minuto_check_nv CHECK (fim > inicio) NOT VALID");
  await a.query("ALTER TABLE festa_vagas DROP CONSTRAINT kidmais182_vagas_minuto_check");
  await a.query("ALTER TABLE festa_vagas RENAME CONSTRAINT kidmais182_vagas_minuto_check_nv TO kidmais182_vagas_minuto_check");
  await recusa(CONFIRMA + DOWN, /182 rollback: CHECK de minuto cheio divergente; nada removido/, "down com CHECK não validado");
  await a.query("ALTER TABLE festa_vagas DROP CONSTRAINT kidmais182_vagas_minuto_check");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "a 182 de volta");
  for (const chave of ["staging:182", "production:182"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try {
      await recusa(CONFIRMA + DOWN, /182 rollback: o registro de migrations está usando a 182 agora/, "down com o registro ocupado: " + chave);
    } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);
  // Tentativa ativa da 182 no registro, sem trava ocupada (B1b-3, P3 do Astra na r4 da B1b-2): gravada e confirmada por outra
  // conexão (b), sem advisory lock; o down por a recusa e o CHECK fica.
  const tentativa = (await b.query<{ id: string }>(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
    VALUES (gen_random_uuid(), 'staging', '182', 'backup-sintetico-182', 'INICIADA') RETURNING tentativa::text AS id`)).rows[0].id;
  try {
    await recusa(CONFIRMA + DOWN, /182 rollback: a 182 tem tentativa ativa no registro; use restauração \(PITR\)/, "down com tentativa ativa no registro");
  } finally {
    await b.query("SET session_replication_role = replica");
    try { await b.query("DELETE FROM operacao_migration_tentativas WHERE tentativa = $1::uuid", [tentativa]); } finally { await b.query("RESET session_replication_role"); }
  }
  assert.deepEqual(await catalogo(), depois, "o CHECK da 182 fica intacto");
  // Sessão com aspas em todos os identificadores (r3, P3 do Astra): o down confirmado compara a definição como o postcheck e remove.
  await a.query("SET quote_all_identifiers = on");
  try { await a.query(CONFIRMA + DOWN); } finally { await a.query("RESET quote_all_identifiers"); }
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato da 181");
  assert.equal(await hashVagas(), trecho182[0].de);
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 182");
  await a.query(CONFIRMA + DOWN);
  await a.query("DELETE FROM festa_vagas WHERE id = $1::uuid", [certa]);
});
