import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 180 (histórico e nota, M02-F5b) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 180: mesmas provas do ciclo da 180
 * (precheck, up, postcheck, recusas sem efeito, volta exata, travas) e as regras do banco para o registro da escala.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_180_equipe_historico_nota.sql"), DOWN = ler("rollback/20261222_180_equipe_historico_nota_down.sql");
const PRE = ler("checks/20261222_180_precheck.sql"), POS = ler("checks/20261222_180_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_180 = 'remover-historico-equipe-vazio';";
const NOVAS = ["equipe_historico_inicio", "equipe_escala_fatos", "equipe_escala_fato_eventos"];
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
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function linhas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "prestadores", "usuarios_administrativos", "equipe_pessoas", "festa_designacoes"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
const diferenca = (x: string[], y: string[]) => x.filter((v) => !y.includes(v));
const daNova = (linha: string) => NOVAS.some((t) => linha.startsWith(`${t}:`) || linha.startsWith(`${t}.`) || linha.includes(` ON public.${t} `));

test("180: ciclo completo, só objetos das tabelas novas, recusas sem efeito; down volta à 178 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const daAnterior = await catalogo();
  const antes = await linhas();
  await recusa(POS, /180: tabela ausente/, "postcheck antes da 180");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const daNovaVersao = await catalogo();
  assert.deepEqual(await linhas(), antes, "a 180 não altera linhas existentes");
  assert.deepEqual(daNovaVersao.funcoes, daAnterior.funcoes, "nenhuma função");
  assert.deepEqual(daNovaVersao.gatilhos, daAnterior.gatilhos, "nenhum gatilho");
  for (const k of ["colunas", "restricoes", "indices"] as const) {
    assert.deepEqual(diferenca(daAnterior[k], daNovaVersao[k]), [], `${k}: nada sai`);
    const entrou = diferenca(daNovaVersao[k], daAnterior[k]);
    assert.ok(entrou.length > 0, `${k}: entra algo`);
    assert.deepEqual(entrou.filter((x) => !daNova(x)), [], `${k}: só das tabelas novas`);
  }
  assert.ok(daNovaVersao.restricoes.every((x) => !daNova(x) || x.endsWith(":true")), "restrições novas validadas");
  // O postcheck não depende do estilo de data, intervalo e fuso de quem roda.
  await a.query("SET \"DateStyle\" = 'German, DMY'; SET \"IntervalStyle\" = 'iso_8601'; SET \"TimeZone\" = 'Asia/Tokyo'");
  await a.query(POS);
  await a.query("RESET \"DateStyle\"; RESET \"IntervalStyle\"; RESET \"TimeZone\"");
  await recusa(PRE, /180 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /180 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_180/, "down sem confirmação");
  for (const chave of ["production:180", "staging:180"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 180/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), daNovaVersao);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), daAnterior, "down volta ao catálogo da 178");
  await recusa(CONFIRMA + DOWN, /180 rollback: a 180 não está aplicada/, "down repetido");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), daNovaVersao, "up de novo reproduz a 180");
});

test("180: trava forte só a das FKs (SHARE ROW EXCLUSIVE nas três tabelas referenciadas)", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  const travas: Record<string, string[]> = {};
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string; m: string }>(`SELECT c.relname AS t, l.mode AS m FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace ORDER BY 1, 2`, [pidA]);
    for (const x of r.rows) (travas[x.t] ??= []).push(x.m);
  } finally {
    await a.query("ROLLBACK");
  }
  const forte = (t: string) => (travas[t] ?? []).filter((m) => m !== "AccessShareLock" && m !== "RowShareLock" && m !== "RowExclusiveLock");
  // As tabelas criadas na própria transação não aparecem em pg_locks (ninguém mais as enxerga até o COMMIT).
  const comForte = Object.keys(travas).filter((t) => forte(t).length).sort();
  assert.deepEqual(comForte, ["equipe_pessoas", "festa_designacoes", "usuarios_administrativos"], JSON.stringify(travas));
  for (const t of ["equipe_pessoas", "festa_designacoes", "usuarios_administrativos"]) assert.deepEqual(forte(t), ["ShareRowExclusiveLock"], JSON.stringify(travas));
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("180: postcheck recusa a 180 alterada; precheck e up recusam base sem a 171", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_pessoas RENAME TO equipe_pessoas_x", /180 requer a 168 e a 171/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_pessoas RENAME TO equipe_pessoas_x", /180 exige a 168 e a 171/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE INDEX kidmais180_sobra_idx ON public.prestadores (id)", /180 já presente ou divergente/],
    [POS, "", "ALTER TABLE public.equipe_escala_fatos DROP CONSTRAINT kidmais180_fatos_lado_check", /restrições de equipe_escala_fatos divergentes/],
    [POS, "", "ALTER TABLE public.equipe_escala_fato_eventos ADD COLUMN extra text", /colunas de equipe_escala_fato_eventos divergentes/],
    [POS, "", "DROP INDEX public.kidmais180_fatos_empresa_idx", /índices de equipe_escala_fatos divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais180_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /objeto kidmais180_\* inesperado/],
    [POS, "", "CREATE FUNCTION public.f180() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER t180 BEFORE INSERT ON public.equipe_escala_fatos FOR EACH ROW EXECUTE FUNCTION public.f180()", /gatilho inesperado/],
  ];
  casos.push([POS, "", "DELETE FROM public.equipe_historico_inicio", /começo do registro ausente/]);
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

test("180: regras do banco — uma linha de começo, quem registra o quê, aviso, contestação e volta com registro", { skip: !opt(), timeout: 300_000 }, async () => {
  const falha = async (sql: string, v: unknown[], re: RegExp) => { await a.query("SAVEPOINT s"); await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message), sql + JSON.stringify(v)); await a.query("ROLLBACK TO SAVEPOINT s"); };
  await a.query("BEGIN");
  try {
    await falha("INSERT INTO equipe_historico_inicio DEFAULT VALUES", [], /equipe_historico_inicio_pkey/);
    await falha("INSERT INTO equipe_historico_inicio (unico) VALUES (false)", [], /kidmais180_inicio_unico_check/);
    // Só as regras da linha: a chave para a escala tem prova própria abaixo e no teste do serviço.
    const novo = "INSERT INTO equipe_escala_fatos (designacao_id, empresa_id, vaga_id, prestador_id, tipo, lado, avisado_em, turno_inicio, turno_fim, contestado_em, contestacao, respondido_em, resposta) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $1, $2, $3, now(), now() + interval '4 hours', $4, $5, $6, $7)";
    const x = "2026-12-01T00:00:00Z";
    await falha(novo, ["CUMPRIU", "BUFFET", null, null, null, null, null], /kidmais180_fatos_designacao_fk/);
    await falha(novo, ["FALTA_SEM_AVISO", "PESSOA", null, null, null, null, null], /kidmais180_fatos_lado_check/);
    await falha(novo, ["DESISTIU", "BUFFET", null, null, null, null, null], /kidmais180_fatos_aviso_check/);
    await falha(novo, ["CUMPRIU", "BUFFET", x, null, null, null, null], /kidmais180_fatos_aviso_check/);
    await falha(novo, ["CUMPRIU", "BUFFET", null, x, null, null, null], /kidmais180_fatos_contestacao_check/);
    await falha(novo, ["CUMPRIU", "BUFFET", null, null, null, x, "Resposta"], /kidmais180_fatos_contestacao_check/);
    await falha(novo, ["RETIRADO", "BUFFET", null, x, "Não foi assim", null, null], /kidmais180_fatos_contestacao_check/);
    await falha(novo, ["CUMPRIU", "BUFFET", null, x, "x", null, null], /kidmais180_fatos_textos_check/);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(novo, ["CUMPRIU", "BUFFET", null, null, null, null, null]);
    await a.query("SET LOCAL session_replication_role = origin");
    const outra = "INSERT INTO equipe_escala_fato_eventos (designacao_id, empresa_id, revisao, acao, lado, usuario_id, tipo) SELECT designacao_id, gen_random_uuid(), 1, 'REGISTRADO', 'BUFFET', gen_random_uuid(), 'CUMPRIU' FROM equipe_escala_fatos LIMIT 1";
    await a.query("SAVEPOINT e"); await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await assert.rejects(a.query(outra), /kidmais180_eventos_fato_fk/, "evento de outra empresa"); await a.query("ROLLBACK TO SAVEPOINT e");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há registros de escala gravados/);
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query("INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao) VALUES (gen_random_uuid(), 'staging', '180', 'backup-sintetico-180', 'FALHA')");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/);
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
