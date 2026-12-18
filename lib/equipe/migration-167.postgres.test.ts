import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 167 (equipe da festa) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 165: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado ou com dados recusa; o down confirmado
 * volta ao catálogo da 165 e o up seguinte reproduz o da 167. O postcheck recusa a 167 alterada. Nenhuma linha antiga muda.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261217_167_equipe_festa.sql"), DOWN = ler("rollback/20261217_167_equipe_festa_down.sql");
const PRE = ler("checks/20261217_167_precheck.sql"), POS = ler("checks/20261217_167_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_167 = 'remover-equipe-festa-vazia';";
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
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
/** Retrato das linhas das tabelas que a 167 referencia: a migration é aditiva e não muda nenhuma. */
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festas", "contrato_versoes", "usuarios_administrativos", "contas_pagar"]) {
    if ((await a.query("SELECT to_regclass($1) AS r", [`public.${t}`])).rows[0].r === null) continue;
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("167: ciclo completo e recusas sem efeito; nenhuma linha antiga muda", { skip: !opt(), timeout: 300_000 }, async () => {
  const da165 = await catalogo();
  const antes = await linhasAntigas();
  await recusa(POS, /167: tabela ausente/, "postcheck antes da 167");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da167 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 167 não altera linhas existentes");
  await recusa(PRE, /167 já presente/, "precheck repetido");
  await recusa(UP, /167 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_167/, "down sem confirmação");
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('production:167'))");
  try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 167/, "registro ocupado"); }
  finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('production:167'))"); }
  assert.deepEqual(await catalogo(), da167);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da165, "down volta ao catálogo da 165");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da167, "up de novo reproduz a 167");
});

test("167: postcheck recusa a 167 alterada; precheck recusa base sem as antecessoras", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.contrato_versoes RENAME TO contrato_versoes_x", /167 requer a 013, a 016 e a 043/],
    [POS, "", "ALTER TABLE public.prestadores ALTER COLUMN ativo DROP NOT NULL", /colunas de prestadores divergentes/],
    [POS, "", "ALTER TABLE public.prestadores DROP CONSTRAINT kidmais167_prestadores_telefone_check", /restrições de prestadores divergentes/],
    [POS, "", "ALTER TABLE public.festa_vagas DROP CONSTRAINT kidmais167_vagas_turno_check", /restrições de festa_vagas divergentes/],
    [POS, "", "DROP INDEX public.kidmais167_vagas_festa_idx", /índices de festa_vagas divergentes/],
    [POS, "", "ALTER TABLE public.festa_designacoes DROP CONSTRAINT kidmais167_designacoes_confirmar_check", /restrições de festa_designacoes divergentes/],
    [POS, "", "DROP INDEX public.kidmais167_designacoes_aberta_uk", /índices de festa_designacoes divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_chave_uk", /restrições de festa_equipe_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos ALTER COLUMN dados DROP DEFAULT", /colunas de festa_equipe_eventos divergentes/],
    [POS, "", "CREATE TRIGGER x BEFORE UPDATE ON public.festa_vagas FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilho inesperado/],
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

test("167: telefone só dígitos; valor a confirmar não guarda valor; uma titular aberta por vaga; com dado gravado o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const empresa = (await a.query<{ id: string }>("SELECT id FROM empresas LIMIT 1")).rows[0]?.id;
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(empresa && usuario, "modelo com a empresa e o usuário semeados");
  await a.query("BEGIN");
  try {
    // Sem festa no modelo: as chaves estrangeiras para festas e versões ficam desligadas só nesta transação.
    await a.query("SET LOCAL session_replication_role = replica");
    const p = (await a.query<{ id: string }>("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética', '61900001670', $2) RETURNING id", [empresa, usuario])).rows[0].id;
    await a.query("SAVEPOINT s");
    await assert.rejects(a.query("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'X', '+55 61', $2)", [empresa, usuario]), /kidmais167_prestadores_telefone_check/);
    await a.query("ROLLBACK TO SAVEPOINT s");
    const v = (await a.query<{ id: string }>(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES ($1, gen_random_uuid(), 'Monitor', now(), now() + interval '4 hours', gen_random_uuid(), current_date, $2) RETURNING id`, [empresa, usuario])).rows[0].id;
    await a.query("SAVEPOINT s");
    await assert.rejects(a.query(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES ($1, gen_random_uuid(), 'Monitor', now(), now(), gen_random_uuid(), current_date, $2)`, [empresa, usuario]), /kidmais167_vagas_turno_check/);
    await a.query("ROLLBACK TO SAVEPOINT s");
    await assert.rejects(a.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, valor_a_confirmar, criada_por) VALUES ($1, $2, $3, 100, true, $4)", [empresa, v, p, usuario]),
      /kidmais167_designacoes_confirmar_check/);
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1, $2, $3, 18000, $4)", [empresa, v, p, usuario]);
    await a.query("SAVEPOINT s");
    await assert.rejects(a.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_a_confirmar, criada_por) VALUES ($1, $2, $3, true, $4)", [empresa, v, p, usuario]),
      /kidmais167_designacoes_aberta_uk/);
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query("SET LOCAL session_replication_role = origin");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há dados da equipe gravados/, "down com dado");
  } finally { await a.query("ROLLBACK"); }
  assert.equal((await a.query("SELECT count(*)::int AS n FROM prestadores")).rows[0].n, 0);
});
