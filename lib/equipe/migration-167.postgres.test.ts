import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cliente, comercial, empresa, fechamento } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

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
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname LIKE 'kidmais%' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
/** Retrato das linhas das tabelas que a 167 referencia: a migration é aditiva e não muda nenhuma. */
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festas", "contratos", "fechamentos", "contrato_versoes", "usuarios_administrativos", "contas_pagar"]) {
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
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.contrato_versoes RENAME TO contrato_versoes_x", /167 requer a 009, a 013, a 016 e a 043/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.fechamentos RENAME TO fechamentos_x", /167 requer a 009, a 013, a 016 e a 043/],
    [POS, "", "ALTER TABLE public.prestadores ALTER COLUMN ativo DROP NOT NULL", /colunas de prestadores divergentes/],
    [POS, "", "ALTER TABLE public.prestadores DROP CONSTRAINT kidmais167_prestadores_telefone_check", /restrições de prestadores divergentes/],
    [POS, "", "ALTER TABLE public.festa_vagas DROP CONSTRAINT kidmais167_vagas_turno_check", /restrições de festa_vagas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vagas DROP COLUMN ref_salao_id", /colunas de festa_vagas divergentes/],
    [POS, "", "DROP INDEX public.kidmais167_vagas_festa_idx", /índices de festa_vagas divergentes/],
    [POS, "", "ALTER TABLE public.festa_designacoes DROP CONSTRAINT kidmais167_designacoes_confirmar_check", /restrições de festa_designacoes divergentes/],
    [POS, "", "DROP INDEX public.kidmais167_designacoes_aberta_uk", /índices de festa_designacoes divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_chave_uk", /restrições de festa_equipe_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_vaga_festa_fk", /restrições de festa_equipe_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos ALTER COLUMN dados DROP DEFAULT", /colunas de festa_equipe_eventos divergentes/],
    [POS, "", "CREATE TRIGGER x BEFORE UPDATE ON public.festa_vagas FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilhos divergentes/],
    [POS, "", "DROP TRIGGER kidmais167_vagas_conferir ON public.festa_vagas", /gatilhos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos DISABLE TRIGGER kidmais167_eventos_conferir", /gatilhos divergentes/],
    [POS, "", "CREATE OR REPLACE FUNCTION public.kidmais167_vaga_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$ BEGIN RETURN NEW; END $f$", /funções divergentes/],
    [POS, "", "ALTER FUNCTION public.kidmais167_evento_conferir() SECURITY DEFINER", /funções divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais167_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /funções divergentes/],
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

/**
 * Cadeia real: empresa → fechamento → contrato → versão → festa. Só as linhas de contrato, versão e festa da FIXTURE são
 * gravadas com session_replication_role = replica (as guardas da formalização não são o objeto). TODA a parte que prova as
 * relações da 167 (vagas, designações, eventos e recusas cruzadas) roda com origin: chaves estrangeiras e gatilhos ligados.
 */
test("167: relações pela cadeia real sem desligar chaves; telefone, turno, valor a confirmar e titular única; com dado o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const id = async (sql: string, v: unknown[]) => (await a.query<{ id: string }>(sql, v)).rows[0].id;
  await a.query("BEGIN");
  try {
    const A = await empresa(a, "Buffet 167 A sintético"), B = await empresa(a, "Buffet 167 B sintético");
    const baseA = await comercial(a, A), baseB = await comercial(a, B);
    await travaAgendaFixture(a, A); await travaAgendaFixture(a, B);
    const fech = async (e: string, base: Awaited<ReturnType<typeof comercial>>, data: string) =>
      fechamento(a, e, base, await cliente(a, e, "Família 167 sintética", null), { data, status: "AGUARDANDO_PAGAMENTO" });
    const fA1 = await fech(A, baseA, "2027-03-01"), fA2 = await fech(A, baseA, "2027-03-02"), fB = await fech(B, baseB, "2027-03-03");
    await a.query("SET LOCAL session_replication_role = replica");
    const formal = async (f: string) => {
      const contrato = await id("INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id", [f]);
      const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
        VALUES ($1::uuid, 1, 'ASSINADA', '{}'::jsonb, $2, now(), 1, $3, 'OTP') RETURNING id::text AS id`, [contrato, "a".repeat(64), "c".repeat(64)]);
      const festa = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, gen_random_uuid(), $3, $4::uuid) RETURNING id::text AS id`,
        [contrato, versao, "b".repeat(64), usuario]);
      return { versao, festa };
    };
    const x1 = await formal(fA1), x2 = await formal(fA2), xb = await formal(fB);
    await a.query("SET LOCAL session_replication_role = origin");
    assert.equal((await a.query("SHOW session_replication_role")).rows[0].session_replication_role, "origin", "parte provada com chaves e gatilhos ligados");

    const nega = async (sql: string, v: unknown[], re: RegExp, rotulo: string) => {
      await a.query("SAVEPOINT s");
      await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message) || re.test(String((e as { constraint?: string }).constraint)), rotulo);
      await a.query("ROLLBACK TO SAVEPOINT s");
    };
    const VAGA = `INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES ($1, $2, 'Monitor', '2027-03-01 15:00', '2027-03-01 19:00', $3, '2027-03-01', $4) RETURNING id`;
    const EVENTO = "INSERT INTO festa_equipe_eventos (empresa_id, festa_id, vaga_id, tipo, usuario_id) VALUES ($1, $2, $3, 'VAGA_ATUALIZADA', $4)";

    const p = (await a.query<{ id: string }>("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética', '61900001670', $2) RETURNING id", [A, usuario])).rows[0].id;
    // Duas empresas com o mesmo telefone: cadastro local por empresa.
    await a.query("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética B', '61900001670', $2)", [B, usuario]);
    await nega("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'X', '+55 61', $2)", [A, usuario], /kidmais167_prestadores_telefone_check/, "telefone");
    const v = (await a.query<{ id: string }>(VAGA, [A, x1.festa, x1.versao, usuario])).rows[0].id;
    await nega(VAGA.replace("'2027-03-01 19:00'", "'2027-03-01 15:00'"), [A, x1.festa, x1.versao, usuario], /kidmais167_vagas_turno_check/, "turno vazio");

    // Recusa cruzada da vaga: festa de outra empresa, empresa de outra festa, versão de outro contrato, e o mesmo por UPDATE.
    await nega(VAGA, [A, xb.festa, xb.versao, usuario], /fora da empresa da vaga/, "vaga de A com festa de B");
    await nega(VAGA, [B, x1.festa, x1.versao, usuario], /fora da empresa da vaga/, "vaga de B com festa de A");
    await nega(VAGA, [A, x1.festa, x2.versao, usuario], /fora da empresa da vaga/, "versão de outro contrato da mesma empresa");
    await nega(VAGA, [A, x1.festa, xb.versao, usuario], /fora da empresa da vaga/, "versão de contrato de outra empresa");
    await nega("UPDATE festa_vagas SET festa_id = $2 WHERE id = $1", [v, x2.festa], /fora da empresa da vaga/, "UPDATE para festa de outro contrato");
    await nega("UPDATE festa_vagas SET festa_id = $2, ref_versao_id = $3 WHERE id = $1", [v, xb.festa, xb.versao], /fora da empresa da vaga/, "UPDATE para festa de B");
    await nega("UPDATE festa_vagas SET ref_versao_id = $2 WHERE id = $1", [v, x2.versao], /fora da empresa da vaga/, "UPDATE da versão");

    // Evento: festa diferente da festa da vaga, festa de outra empresa, vaga sem festa.
    await a.query(EVENTO, [A, x1.festa, v, usuario]);
    await nega(EVENTO, [A, x2.festa, v, usuario], /kidmais167_eventos_vaga_festa_fk/, "evento com festa diferente da vaga");
    await nega(EVENTO, [A, xb.festa, null, usuario], /festa fora da empresa do evento/, "evento de A com festa de B");
    await nega(EVENTO, [B, x1.festa, null, usuario], /festa fora da empresa do evento/, "evento de B com festa de A");
    await nega(EVENTO, [A, null, v, usuario], /kidmais167_eventos_vaga_tem_festa_check/, "evento com vaga e sem festa");
    await nega(EVENTO, [B, xb.festa, v, usuario], /kidmais167_eventos_vaga_(festa_)?fk/, "evento de B com vaga de A");

    await nega("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, valor_a_confirmar, criada_por) VALUES ($1, $2, $3, 100, true, $4)", [A, v, p, usuario],
      /kidmais167_designacoes_confirmar_check/, "a confirmar com valor");
    await a.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1, $2, $3, 18000, $4)", [A, v, p, usuario]);
    await nega("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_a_confirmar, criada_por) VALUES ($1, $2, $3, true, $4)", [A, v, p, usuario],
      /kidmais167_designacoes_aberta_uk/, "segunda titular aberta");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há dados da equipe gravados/, "down com dado");
  } finally { await a.query("ROLLBACK"); }
  assert.equal((await a.query("SELECT count(*)::int AS n FROM prestadores")).rows[0].n, 0);
});
