import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cliente, comercial, empresa, fechamento } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * 168 (convites da equipe) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 167: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado ou com dados recusa; o down confirmado
 * volta ao catálogo da 167 e o up seguinte reproduz o da 168. O postcheck recusa a 168 alterada. Nenhuma linha antiga muda.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261218_168_equipe_convites.sql"), DOWN = ler("rollback/20261218_168_equipe_convites_down.sql");
const PRE = ler("checks/20261218_168_precheck.sql"), POS = ler("checks/20261218_168_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_168 = 'remover-convites-equipe-vazios';";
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
/** Retrato das linhas das tabelas que a 168 referencia (e das da 167): a migration é aditiva e não muda nenhuma. */
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festas", "usuarios_administrativos", "prestadores", "festa_vagas", "festa_designacoes", "festa_equipe_eventos", "contas_pagar"]) {
    if ((await a.query("SELECT to_regclass($1) AS r", [`public.${t}`])).rows[0].r === null) continue;
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("168: ciclo completo e recusas sem efeito; nenhuma linha antiga muda", { skip: !opt(), timeout: 300_000 }, async () => {
  const da167 = await catalogo();
  const antes = await linhasAntigas();
  await recusa(POS, /168: tabela ausente/, "postcheck antes da 168");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da168 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 168 não altera linhas existentes");
  await recusa(PRE, /168 já presente/, "precheck repetido");
  await recusa(UP, /168 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_168/, "down sem confirmação");
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('production:168'))");
  try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 168/, "registro ocupado"); }
  finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('production:168'))"); }
  assert.deepEqual(await catalogo(), da168);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da167, "down volta ao catálogo da 167");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da168, "up de novo reproduz a 168");
});

test("168 (r5): travas reais nas tabelas existentes durante a aplicação, como o roteiro de production descreve", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  let travas: Record<string, string[]> = {};
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    // Antes do COMMIT: as travas de relação que a transação da 168 segura nas tabelas que já existiam (as da 167 e anteriores).
    const r = await b.query<{ t: string; m: string }>(`SELECT c.relname AS t, l.mode AS m FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace
        AND c.relname NOT IN ('festa_vaga_reservas', 'festa_vaga_ofertas', 'festa_vaga_aceites', 'festa_equipe_convite_eventos') ORDER BY 1, 2`, [pidA]);
    for (const x of r.rows) (travas[x.t] ??= []).push(x.m);
  } finally {
    await a.query("ROLLBACK");
  }
  const forte = (t: string) => (travas[t] ?? []).filter((m) => m !== "AccessShareLock" && m !== "RowShareLock" && m !== "RowExclusiveLock");
  // ADD CONSTRAINT UNIQUE (índice criado na hora, sem CONCURRENTLY): ACCESS EXCLUSIVE em festa_designacoes até o COMMIT.
  assert.ok(forte("festa_designacoes").includes("AccessExclusiveLock"), JSON.stringify(travas));
  // CREATE TRIGGER e as FKs para tabelas existentes: SHARE ROW EXCLUSIVE.
  for (const t of ["contrato_fluxos", "fechamentos", "festa_vagas", "prestadores", "usuarios_administrativos"])
    assert.ok(forte(t).includes("ShareRowExclusiveLock"), `${t}: ${JSON.stringify(travas[t])}`);
  // Nenhuma outra tabela existente recebe trava que barre escrita; ACCESS EXCLUSIVE só em festa_designacoes.
  const fortes = Object.keys(travas).filter((t) => forte(t).length).sort();
  assert.deepEqual(fortes, ["contrato_fluxos", "fechamentos", "festa_designacoes", "festa_vagas", "prestadores", "usuarios_administrativos"], JSON.stringify(travas));
  assert.deepEqual(Object.keys(travas).filter((t) => forte(t).includes("AccessExclusiveLock")), ["festa_designacoes"]);
  travas = {};
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("168: postcheck recusa a 168 alterada; precheck recusa base sem a 167", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_designacoes RENAME TO festa_designacoes_x", /168 requer a 167/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vagas DROP CONSTRAINT kidmais167_vagas_festa_uk CASCADE", /168: chaves da 167 ausentes/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.prestadores RENAME TO prestadores_x", /168 exige a 167/],
    [POS, "", "ALTER TABLE public.festa_vaga_reservas ALTER COLUMN ordem DROP NOT NULL", /colunas de festa_vaga_reservas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_reservas DROP CONSTRAINT kidmais168_reservas_aprovacao_check", /restrições de festa_vaga_reservas divergentes/],
    [POS, "", "DROP INDEX public.kidmais168_reservas_ativa_uk", /índices de festa_vaga_reservas divergentes/],
    [POS, "", "DROP INDEX public.kidmais168_ofertas_aberta_uk", /índices de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_ofertas DROP CONSTRAINT kidmais168_ofertas_token_uk", /restrições de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_ofertas DROP CONSTRAINT kidmais168_ofertas_prazo_check", /restrições de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_ofertas ALTER COLUMN estado DROP DEFAULT", /colunas de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DROP CONSTRAINT kidmais168_aceites_origem_check", /restrições de festa_vaga_aceites divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DROP COLUMN origem", /colunas de festa_vaga_aceites divergentes/],
    [POS, "", "DROP INDEX public.kidmais168_aceites_vaga_idx", /índices de festa_vaga_aceites divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_convite_eventos DROP CONSTRAINT kidmais168_eventos_origem_check", /restrições de festa_equipe_convite_eventos divergentes/],
    [POS, "", "DROP INDEX public.kidmais168_eventos_festa_idx", /índices de festa_equipe_convite_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_convite_eventos ALTER COLUMN dados DROP DEFAULT", /colunas de festa_equipe_convite_eventos divergentes/],
    [POS, "", "DROP TRIGGER kidmais168_aceites_imutavel ON public.festa_vaga_aceites", /gatilhos divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DISABLE TRIGGER kidmais168_aceites_imutavel", /gatilhos divergentes/],
    [POS, "", "CREATE TRIGGER x BEFORE UPDATE ON public.festa_vaga_ofertas FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilhos divergentes/],
    [POS, "", "CREATE OR REPLACE FUNCTION public.kidmais168_aceite_imutavel() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$ BEGIN RETURN NEW; END $f$", /funções divergentes/],
    [POS, "", "ALTER FUNCTION public.kidmais168_aceite_imutavel() SECURITY DEFINER", /funções divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais168_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /funções divergentes/],
    // r3: os gatilhos novos em tabelas existentes também entram no postcheck.
    [POS, "", "DROP TRIGGER kidmais168_vagas_invalida_aprovacoes ON public.festa_vagas", /gatilhos divergentes/],
    [POS, "", "DROP TRIGGER kidmais168_designacoes_do_aceite ON public.festa_designacoes", /gatilhos divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_convite_eventos DROP CONSTRAINT kidmais168_eventos_cadeia_check", /restrições de festa_equipe_convite_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_reservas DROP COLUMN aprovacao_id CASCADE", /colunas de festa_vaga_reservas divergentes/],
    // r4: a chave única em festa_designacoes e a FK composta do aceite entram no postcheck.
    [POS, "", "ALTER TABLE public.festa_designacoes ADD CONSTRAINT kidmais168_extra_uk UNIQUE (id, empresa_id)", /chave única de festa_designacoes divergente/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DROP CONSTRAINT kidmais168_aceites_designacao_fk", /restrições de festa_vaga_aceites divergentes/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_designacoes ADD CONSTRAINT kidmais168_designacoes_aceite_uk UNIQUE (empresa_id, vaga_id, prestador_id, id)", /168 já presente/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_designacoes ADD CONSTRAINT kidmais168_designacoes_aceite_uk UNIQUE (empresa_id, vaga_id, prestador_id, id)", /168 já aplicada/],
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

/**
 * Cadeia real: empresa → fechamento → contrato → versão → festa → vaga (167). Só contrato, versão e festa da FIXTURE vão com
 * session_replication_role = replica; tudo o que prova as relações da 168 roda com origin (chaves e gatilhos ligados).
 */
test("168: relações pela cadeia real; uma oferta aberta por vaga, token único, aceite imutável, eventos sem cruzar empresa; com dado o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const id = async (sql: string, v: unknown[]) => (await a.query<{ id: string }>(sql, v)).rows[0].id;
  await a.query("BEGIN");
  try {
    const A = await empresa(a, "Buffet 168 A sintético"), B = await empresa(a, "Buffet 168 B sintético");
    const baseA = await comercial(a, A), baseB = await comercial(a, B);
    await travaAgendaFixture(a, A); await travaAgendaFixture(a, B);
    const fech = async (e: string, base: Awaited<ReturnType<typeof comercial>>, data: string) =>
      fechamento(a, e, base, await cliente(a, e, "Família 168 sintética", null), { data, status: "AGUARDANDO_PAGAMENTO" });
    const fA = await fech(A, baseA, "2027-04-01"), fB = await fech(B, baseB, "2027-04-03");
    await a.query("SET LOCAL session_replication_role = replica");
    const formal = async (f: string) => {
      const contrato = await id("INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id", [f]);
      const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
        VALUES ($1::uuid, 1, 'ASSINADA', '{}'::jsonb, $2, now(), 1, $3, 'OTP') RETURNING id::text AS id`, [contrato, "a".repeat(64), "c".repeat(64)]);
      const festa = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, gen_random_uuid(), $3, $4::uuid) RETURNING id::text AS id`,
        [contrato, versao, "b".repeat(64), usuario]);
      return { versao, festa };
    };
    const xa = await formal(fA), xb = await formal(fB);
    await a.query("SET LOCAL session_replication_role = origin");
    assert.equal((await a.query("SHOW session_replication_role")).rows[0].session_replication_role, "origin", "parte provada com chaves e gatilhos ligados");

    const nega = async (sql: string, v: unknown[], re: RegExp, rotulo: string) => {
      await a.query("SAVEPOINT s");
      await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message) || re.test(String((e as { constraint?: string }).constraint)), rotulo);
      await a.query("ROLLBACK TO SAVEPOINT s");
    };
    const VAGA = `INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES ($1, $2, 'Monitor', $5::timestamp, $5::timestamp + interval '4 hours', $3, $5::date, $4) RETURNING id`;
    const va = await id(VAGA, [A, xa.festa, xa.versao, usuario, "2027-04-01 15:00"]);
    const vb = await id(VAGA, [B, xb.festa, xb.versao, usuario, "2027-04-03 15:00"]);
    // O mesmo telefone nas duas empresas: cada cadastro é local à empresa.
    const PREST = "INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética', '61900001680', $2) RETURNING id";
    const pa = await id(PREST, [A, usuario]), pb = await id(PREST, [B, usuario]);
    const pa2 = await id(PREST.replace("61900001680", "61900001681"), [A, usuario]);

    const RES = "INSERT INTO festa_vaga_reservas (empresa_id, festa_id, vaga_id, prestador_id, ordem, criado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id";
    const ra = await id(RES, [A, xa.festa, va, pa, 1, usuario]);
    await nega(RES, [A, xa.festa, va, pa, 2, usuario], /kidmais168_reservas_ativa_uk/, "mesmo profissional duas vezes na vaga");
    await nega(RES, [A, xa.festa, va, pb, 2, usuario], /kidmais168_reservas_prestador_fk/, "profissional de B na vaga de A");
    await nega(RES, [B, xb.festa, va, pb, 1, usuario], /kidmais168_reservas_vaga_fk/, "reserva de B na vaga de A");
    await nega(RES, [A, xb.festa, va, pa2, 2, usuario], /kidmais168_reservas_vaga_fk/, "vaga com festa de outra empresa");
    await nega("UPDATE festa_vaga_reservas SET termos_hash = $2 WHERE id = $1", [ra, "d".repeat(64)], /kidmais168_reservas_aprovacao_check/, "hash sem aprovação");
    await nega("UPDATE festa_vaga_reservas SET termos_hash = $2, aprovada_em = now(), aprovada_por = $3, valor_centavos = 18000, compensacao_centavos = 0 WHERE id = $1",
      [ra, "d".repeat(64), usuario], /kidmais168_reservas_aprovacao_check/, "aprovação sem id (r3)");
    const APROVA = "UPDATE festa_vaga_reservas SET termos_hash = $2, aprovada_em = now(), aprovada_por = $3, valor_centavos = 18000, compensacao_centavos = 0, aprovacao_id = gen_random_uuid() WHERE id = $1";
    await a.query(APROVA, [ra, "d".repeat(64), usuario]);

    const OF = `INSERT INTO festa_vaga_ofertas (empresa_id, festa_id, vaga_id, reserva_id, prestador_id, vaga_revisao, termos, termos_hash, valor_centavos,
      compensacao_centavos, prazo, token_hash, criado_por) VALUES ($1, $2, $3, $4, $5, 1, '{}'::jsonb, $6, 18000, 0, clock_timestamp() + $7::interval, $8, $9) RETURNING id`;
    const oa = await id(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "2 hours", "1".repeat(64), usuario]);
    await nega(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "2 hours", "2".repeat(64), usuario], /kidmais168_ofertas_aberta_uk/, "duas ofertas abertas na vaga");
    await nega(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "31 days", "2".repeat(64), usuario], /kidmais168_ofertas_prazo_check/, "prazo acima de 30 dias");
    await nega(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "-1 minute", "2".repeat(64), usuario], /kidmais168_ofertas_prazo_check/, "prazo no passado");
    await nega(OF, [B, xb.festa, vb, ra, pb, "d".repeat(64), "2 hours", "2".repeat(64), usuario], /kidmais168_ofertas_reserva_fk/, "oferta de B com reserva de A");
    await nega("UPDATE festa_vaga_ofertas SET estado = 'RECUSADA' WHERE id = $1", [oa], /kidmais168_ofertas_fim_check/, "encerrada sem data e motivo");
    // Recusada libera a vaga para a próxima oferta; o token é único em todo o banco.
    await a.query("UPDATE festa_vaga_ofertas SET estado = 'RECUSADA', encerrada_em = clock_timestamp(), motivo_fim = 'recusou' WHERE id = $1", [oa]);
    await nega(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "2 hours", "1".repeat(64), usuario], /kidmais168_ofertas_token_uk/, "token repetido");
    const oa2 = await id(OF, [A, xa.festa, va, ra, pa, "d".repeat(64), "2 hours", "3".repeat(64), usuario]);

    const des = await id("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1, $2, $3, 18000, $4) RETURNING id", [A, va, pa, usuario]);
    await a.query("UPDATE festa_vaga_ofertas SET estado = 'ACEITA', encerrada_em = clock_timestamp() WHERE id = $1", [oa2]);
    const ACE = `INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash, valor_centavos, compensacao_centavos)
      VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, 18000, 0) RETURNING id`;
    const ac = await id(ACE, [A, xa.festa, va, oa2, pa, des, "d".repeat(64)]);
    await nega(ACE, [A, xa.festa, va, oa2, pa, des, "d".repeat(64)], /kidmais168_aceites_oferta_uk/, "dois aceites da mesma oferta");
    await nega("UPDATE festa_vaga_aceites SET valor_centavos = 1 WHERE id = $1", [ac], /aceite é imutável/, "aceite alterado");
    await nega("DELETE FROM festa_vaga_aceites WHERE id = $1", [ac], /aceite é imutável/, "aceite apagado");
    assert.equal((await a.query("SELECT origem FROM festa_vaga_aceites WHERE id = $1", [ac])).rows[0].origem, "POSSE_DO_LINK");

    const EV = "INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, usuario_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)";
    await a.query(EV, [A, xa.festa, va, ra, oa2, pa, "OFERTA_ACEITA", "POSSE_DO_LINK", null]);
    await a.query(EV, [A, xa.festa, va, ra, oa2, pa, "OFERTA_CRIADA", "PAINEL", usuario]);
    await nega(EV, [A, xa.festa, va, ra, oa2, pa, "OFERTA_ACEITA", "POSSE_DO_LINK", usuario], /kidmais168_eventos_origem_check/, "posse do link com usuário");
    await nega(EV, [A, xa.festa, va, ra, oa2, pa, "OFERTA_CRIADA", "PAINEL", null], /kidmais168_eventos_origem_check/, "painel sem usuário");
    await nega(EV, [B, xb.festa, vb, ra, oa2, pb, "OFERTA_CRIADA", "PAINEL", usuario], /kidmais168_eventos_(oferta|reserva)_fk/, "evento de B com oferta de A");
    // r3: evento coerente entre oferta, reserva e profissional (sem nulo que pule a chave composta).
    const rb2 = await id(RES, [A, xa.festa, va, pa2, 2, usuario]);
    await nega(EV, [A, xa.festa, va, rb2, oa2, pa2, "OFERTA_CRIADA", "PAINEL", usuario], /kidmais168_eventos_oferta_fk/, "oferta de Ana com reserva de Bia");
    await nega(EV, [A, xa.festa, va, ra, oa2, pa2, "OFERTA_CRIADA", "PAINEL", usuario], /kidmais168_eventos_(oferta|reserva)_fk/, "oferta e reserva de Ana com profissional Bia");
    await nega(EV, [A, xa.festa, va, null, oa2, null, "OFERTA_CRIADA", "PAINEL", usuario], /kidmais168_eventos_cadeia_check/, "oferta sem reserva e sem profissional");
    await nega(EV, [A, xa.festa, va, ra, null, null, "RESERVA_ADICIONADA", "PAINEL", usuario], /kidmais168_eventos_cadeia_check/, "reserva sem profissional");
    // r3: a designação citada pelo aceite não muda de identidade; encerrar a vigência continua permitido.
    await nega("UPDATE festa_designacoes SET prestador_id = $2 WHERE id = $1", [des, pa2], /designação de um aceite não muda/, "designação do aceite trocou de profissional");
    const vc = await id(VAGA, [A, xa.festa, xa.versao, usuario, "2027-04-01 20:00"]);
    await nega("UPDATE festa_designacoes SET vaga_id = $2 WHERE id = $1", [des, vc], /designação de um aceite não muda|kidmais/, "designação do aceite trocou de vaga");
    await a.query("SAVEPOINT fim");
    await a.query("UPDATE festa_designacoes SET fim_vigencia = clock_timestamp(), motivo_fim = 'Encerrada no teste', encerrada_por = $2 WHERE id = $1", [des, usuario]);
    await a.query("ROLLBACK TO SAVEPOINT fim");
    // r3: mudar termos da vaga apaga a aprovação no mesmo comando e registra o evento; ida e volta não revalida.
    const rc = await id(RES, [A, xa.festa, vc, pa, 1, usuario]);
    await a.query(APROVA, [rc, "d".repeat(64), usuario]);
    await a.query("UPDATE festa_vagas SET inicio = inicio + interval '1 hour', fim = fim + interval '1 hour' WHERE id = $1", [vc]);
    await a.query("UPDATE festa_vagas SET inicio = inicio - interval '1 hour', fim = fim - interval '1 hour' WHERE id = $1", [vc]);
    const r3 = (await a.query("SELECT aprovada_em, aprovacao_id, termos_hash FROM festa_vaga_reservas WHERE id = $1", [rc])).rows[0];
    assert.deepEqual([r3.aprovada_em, r3.aprovacao_id, r3.termos_hash], [null, null, null], "aprovação apagada e não volta com o turno antigo");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_equipe_convite_eventos WHERE reserva_id = $1 AND tipo = 'APROVACAO_INVALIDADA' AND origem = 'SISTEMA'", [rc])).rows[0].n, 1);
    // Mudança que não é de termo (ordem da lista) não mexe na aprovação.
    await a.query(APROVA, [rc, "d".repeat(64), usuario]);
    await a.query("UPDATE festa_vaga_reservas SET ordem = 5 WHERE id = $1", [rc]);
    assert.ok((await a.query("SELECT aprovacao_id FROM festa_vaga_reservas WHERE id = $1", [rc])).rows[0].aprovacao_id, "reordenar mantém a aprovação");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há reservas ou convites gravados/, "down com dado");
  } finally { await a.query("ROLLBACK"); }
  assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_vaga_ofertas")).rows[0].n, 0);
});

