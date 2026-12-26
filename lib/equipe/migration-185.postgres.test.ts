import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 185 (evento da limpeza por prazo sem autor) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 182 e do 172 (sem o aplicativo do
 * freelancer: prova que a 185 não depende dele): precheck, up e postcheck passam; repetidos recusam sem alterar nada; só o evento da limpeza por prazo
 * aceita ficar sem autor; o down sem confirmação, com o registro ocupado, com evento sem autor ou com CHECK trocado recusa; o confirmado
 * volta ao catálogo exato. Os postchecks da 167 e da 170 conferem pelas sucessoras de trecho enquanto a 185 estiver aplicada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261225_185_equipe_limpeza_sem_autor.sql"), DOWN = ler("rollback/20261225_185_equipe_limpeza_sem_autor_down.sql");
const PRE = ler("checks/20261225_185_precheck.sql"), POS = ler("checks/20261225_185_postcheck.sql");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs") as {
  corposVigentes(ler: (sql: string) => Promise<unknown>, raiz: string, id: string): Promise<{ corpos?: { postcheck: string }; via?: string; falha?: string }>;
};
const CONFIRMA = "SET kidmais.rollback_185 = 'exigir-autor';";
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
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
/** As duas contas de festa_equipe_eventos dos postchecks da 167 e da 185: colunas e restrições. */
async function hashesDeEventos() {
  const sql = [...POS.matchAll(/\(SELECT (encode\(sha256[\s\S]*?)\)\s+IS DISTINCT FROM/g)].map((m) => m[1]);
  assert.equal(sql.length, 2);
  await a.query("SET search_path = public, pg_catalog"); // o mesmo dos postchecks: muda o texto das definições
  try { return [(await a.query("SELECT " + sql[0])).rows[0].encode as string, (await a.query("SELECT " + sql[1])).rows[0].encode as string]; } finally { await a.query("RESET search_path"); }
}
/** O postcheck vigente da 167 e da 170 pelo resolvedor do registro, com o estado lido deste banco. */
async function vigentes(vias: Record<string, string | undefined>) {
  for (const [id, via] of Object.entries(vias)) {
    const v = await gen.corposVigentes(async (sql) => (await a.query(sql)).rows[0], process.cwd(), id);
    assert.equal(v.falha, undefined); assert.equal(v.via, via, id);
    if (id === "170") { await a.query(v.corpos!.postcheck); continue; }
    // A 167 confere outras tabelas que migrations seguintes mudaram (a 168, em festa_designacoes): aqui, só as contas de festa_equipe_eventos.
    for (const h of await hashesDeEventos()) assert.ok(v.corpos!.postcheck.includes(`'${h}'`), h);
  }
}
/** Evento sintético sem as referências (réplica só na inserção): o CHECK continua valendo. */
async function evento(o: { usuario?: string | null; tipo?: string; dados?: unknown; prestador?: string | null; festa?: string | null; chave?: string | null }) {
  await a.query("SET session_replication_role = replica");
  try {
    await a.query("INSERT INTO festa_equipe_eventos (empresa_id, festa_id, prestador_id, tipo, dados, usuario_id, chave_idempotencia, payload_hash) VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb, $5, $6, CASE WHEN $6::uuid IS NOT NULL THEN repeat('a', 64) END)",
      [o.festa ?? null, o.prestador === undefined ? randomUUID() : o.prestador, o.tipo ?? "PRESTADOR_ATUALIZADO", JSON.stringify(o.dados ?? { remocao: { origem: "PRAZO" } }), o.usuario ?? null, o.chave ?? null]);
  } finally { await a.query("SET session_replication_role = origin"); }
}
const autor = (e: unknown) => (e as { code?: string; constraint?: string }).code === "23514" && (e as { constraint?: string }).constraint === "kidmais185_eventos_autor_check";

test("185: ciclo, só o evento da limpeza sem autor, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo(), com182 = antes.restricoes.some((x) => x.includes("kidmais182_vagas_minuto_check"));
  const via = (x: boolean) => ({ "167": ["170", ...(com182 ? ["182"] : []), ...(x ? ["185"] : [])].join(","), "170": x ? "185" : undefined });
  await vigentes(via(false));
  await recusa(POS, /185: ausente/, "postcheck antes da 185");
  await recusa(CONFIRMA + DOWN, /a 185 não está aplicada/, "down sem a 185");
  await assert.rejects(evento({}), (e) => (e as { code?: string }).code === "23502", "sem a 185 todo evento tem autor");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  const novos = (x: string[], y: string[]) => x.filter((l) => !y.includes(l)).map((l) => l.split(":")[0]);
  assert.deepEqual(novos(depois.restricoes, antes.restricoes), ["festa_equipe_eventos.kidmais185_eventos_autor_check"]);
  assert.deepEqual(novos(antes.restricoes, depois.restricoes).filter((x) => !/_not_null$/.test(x)), []);
  assert.deepEqual(novos(depois.colunas, antes.colunas), ["festa_equipe_eventos.usuario_id"]);
  assert.deepEqual([depois.indices, depois.gatilhos], [antes.indices, antes.gatilhos]);
  await vigentes(via(true));

  // Sem autor, só a limpeza por prazo: qualquer outra coisa recusa, inclusive a remoção a pedido e dados sem a origem (nulo não passa).
  for (const [rotulo, o] of Object.entries({ "remoção a pedido": { dados: { remocao: { nomeFicaAte: null } } }, "outra origem": { dados: { remocao: { origem: "OUTRA" } } }, "sem remoção": { dados: {} }, "remoção que não é objeto": { dados: { remocao: "PRAZO" } },
    "outro tipo": { tipo: "PRESTADOR_CRIADO" }, "sem profissional": { prestador: null }, "com chave": { chave: randomUUID() } })) await assert.rejects(evento(o), autor, rotulo);
  await evento({ usuario: randomUUID(), dados: { remocao: { nomeFicaAte: null } } }); // com autor, como sempre
  await a.query("DELETE FROM festa_equipe_eventos");

  await recusa(PRE, /185 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /185: já aplicada/, "up repetido");
  await recusa(DOWN, /185 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:185", "production:185"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 185 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  const tentativa = (await b.query<{ id: string }>(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
    VALUES (gen_random_uuid(), 'staging', '185', 'backup-sintetico-185', 'INICIADA') RETURNING tentativa::text AS id`)).rows[0].id;
  try { await recusa(CONFIRMA + DOWN, /tentativa ativa no registro; use restauração \(PITR\)/, "down com tentativa ativa"); } finally {
    await b.query("SET session_replication_role = replica");
    try { await b.query("DELETE FROM operacao_migration_tentativas WHERE tentativa = $1::uuid", [tentativa]); } finally { await b.query("RESET session_replication_role"); }
  }
  // CHECK trocado com o mesmo nome: o down recusa e a sucessora de trecho também.
  await a.query("ALTER TABLE festa_equipe_eventos DROP CONSTRAINT kidmais185_eventos_autor_check, ADD CONSTRAINT kidmais185_eventos_autor_check CHECK (tipo <> '')");
  await recusa(CONFIRMA + DOWN, /está divergente; nada removido/, "down com CHECK trocado");
  assert.match((await gen.corposVigentes(async (sql) => (await a.query(sql)).rows[0], process.cwd(), "170")).falha!, /^SUCESSORA_PARCIAL 185 /);
  await a.query("ALTER TABLE festa_equipe_eventos DROP CONSTRAINT kidmais185_eventos_autor_check, ALTER COLUMN usuario_id SET NOT NULL");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois);

  // A limpeza já apagou alguém: o registro disso não se perde.
  await evento({});
  await recusa(CONFIRMA + DOWN, /a limpeza por prazo já removeu dados/, "down com evento sem autor");
  assert.deepEqual(await catalogo(), depois);
  await a.query("DELETE FROM festa_equipe_eventos");
  await a.query("SET quote_all_identifiers = on");
  try { await a.query(CONFIRMA + DOWN); } finally { await a.query("RESET quote_all_identifiers"); }
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await vigentes(via(false));
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 185");
  await a.query(CONFIRMA + DOWN);
});
