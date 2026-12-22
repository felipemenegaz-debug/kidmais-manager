import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { empresa } from "../marketing/harness-postgres.ts";

/**
 * 178 (cadastro pelo aplicativo, M02-F5b) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 178: mesmas provas do ciclo da 178
 * (precheck, up, postcheck, recusas sem efeito, volta exata, travas) e as regras do banco para pedido, código e endereço.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_178_equipe_cadastro_app.sql"), DOWN = ler("rollback/20261222_178_equipe_cadastro_app_down.sql");
const PRE = ler("checks/20261222_178_precheck.sql"), POS = ler("checks/20261222_178_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_178 = 'remover-cadastro-app-vazio';";
const NOVAS = ["equipe_cadastro_codigos", "equipe_cadastro_pedidos", "equipe_pessoa_enderecos"];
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
  for (const t of ["empresas", "prestadores", "usuarios_administrativos", "equipe_pessoas", "equipe_app_eventos"]) {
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

test("178: ciclo completo, só objetos das tabelas novas, recusas sem efeito; down volta à 171 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const daAnterior = await catalogo();
  const antes = await linhas();
  await recusa(POS, /178: tabela ausente/, "postcheck antes da 178");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const daNovaVersao = await catalogo();
  assert.deepEqual(await linhas(), antes, "a 178 não altera linhas existentes");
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
  await recusa(PRE, /178 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /178 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_178/, "down sem confirmação");
  for (const chave of ["production:178", "staging:178"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 178/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), daNovaVersao);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), daAnterior, "down volta ao catálogo da 171");
  await recusa(CONFIRMA + DOWN, /178 rollback: a 178 não está aplicada/, "down repetido");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), daNovaVersao, "up de novo reproduz a 178");
});

test("178: trava forte só a das FKs (SHARE ROW EXCLUSIVE nas quatro tabelas referenciadas)", { skip: !opt(), timeout: 300_000 }, async () => {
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
  assert.deepEqual(comForte, ["empresas", "equipe_pessoas", "prestadores", "usuarios_administrativos"], JSON.stringify(travas));
  for (const t of ["empresas", "equipe_pessoas", "prestadores", "usuarios_administrativos"]) assert.deepEqual(forte(t), ["ShareRowExclusiveLock"], JSON.stringify(travas));
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("178: postcheck recusa a 178 alterada; precheck e up recusam base sem a 171", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_pessoas RENAME TO equipe_pessoas_x", /178 requer a 167 e a 171/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_pessoas RENAME TO equipe_pessoas_x", /178 exige a 167 e a 171/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE INDEX kidmais178_sobra_idx ON public.prestadores (id)", /178 já presente ou divergente/],
    [POS, "", "ALTER TABLE public.equipe_cadastro_pedidos DROP CONSTRAINT kidmais178_pedidos_dados_check", /restrições de equipe_cadastro_pedidos divergentes/],
    [POS, "", "ALTER TABLE public.equipe_pessoa_enderecos ADD COLUMN extra text", /colunas de equipe_pessoa_enderecos divergentes/],
    [POS, "", "DROP INDEX public.kidmais178_pedidos_pendente_uk", /índices de equipe_cadastro_pedidos divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais178_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /objeto kidmais178_\* inesperado/],
    [POS, "", "CREATE FUNCTION public.f178() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER t178 BEFORE INSERT ON public.equipe_cadastro_pedidos FOR EACH ROW EXECUTE FUNCTION public.f178()", /gatilho inesperado/],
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

test("178: regras do banco — idade, um pendente por telefone, dados apagados na decisão, empresa e volta com dados", { skip: !opt(), timeout: 300_000 }, async () => {
  const falha = async (sql: string, v: unknown[], re: RegExp) => { await a.query("SAVEPOINT s"); await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message), sql); await a.query("ROLLBACK TO SAVEPOINT s"); };
  await a.query("BEGIN");
  try {
    const u = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0].id;
    const A = await empresa(a, "Buffet 178 A"), B = await empresa(a, "Buffet 178 B");
    const novo = "INSERT INTO equipe_cadastro_pedidos (empresa_id, nome, telefone, nascimento, funcoes, privacidade_versao) VALUES ($1, 'Pessoa Sintética', $2, $3, '{Monitor}', 'v1') RETURNING id";
    await falha(novo, [A, "61900001780", new Date().toISOString().slice(0, 10)], /kidmais178_pedidos_idade_check/);
    const id = (await a.query<{ id: string }>(novo, [A, "61900001780", "1990-01-01"])).rows[0].id;
    await falha(novo, [A, "61900001780", "1990-01-01"], /kidmais178_pedidos_pendente_uk/);
    await a.query(novo, [B, "61900001780", "1990-01-01"]);
    await falha("UPDATE equipe_cadastro_pedidos SET estado = 'RECUSADO', decidido_em = now(), decidido_por = $2 WHERE id = $1", [id, u], /kidmais178_pedidos_dados_check/);
    const p = (await a.query<{ id: string }>("INSERT INTO prestadores (empresa_id, tipo, nome, criado_por) VALUES ($1, 'PESSOA', 'Outra empresa', $2) RETURNING id", [B, u])).rows[0].id;
    await falha("UPDATE equipe_cadastro_pedidos SET estado = 'APROVADO', decidido_em = now(), decidido_por = $2, prestador_id = $3, nome = NULL, telefone = NULL, nascimento = NULL, funcoes = NULL WHERE id = $1", [id, u, p], /kidmais178_pedidos_prestador_fk/);
    await falha(novo, [A, "5561900001780", "1990-01-01"], /kidmais178_pedidos_telefone_check/);
    await falha("UPDATE equipe_cadastro_pedidos SET estado = 'RECUSADO', decidido_em = now(), decidido_por = $2, nome = NULL, telefone = NULL, funcoes = NULL WHERE id = $1", [id, u], /kidmais178_pedidos_dados_check/);
    await a.query("UPDATE equipe_cadastro_pedidos SET estado = 'RECUSADO', decidido_em = now(), decidido_por = $2, nome = NULL, telefone = NULL, nascimento = NULL, funcoes = NULL WHERE id = $1", [id, u]);
    await a.query(novo, [A, "61900001780", "1990-01-01"]);
    await falha("INSERT INTO equipe_cadastro_codigos (empresa_id, codigo, atualizado_por) VALUES ($1, 'ABC10O', $2)", [A, u], /kidmais178_codigos_codigo_check/);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há dados do cadastro pelo aplicativo gravados/);
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query("INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao) VALUES (gen_random_uuid(), 'staging', '178', 'backup-sintetico-178', 'FALHA')");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/);
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
