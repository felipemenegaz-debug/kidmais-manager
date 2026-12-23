import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cliente, comercial, empresa, fechamento } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * 175 (chamada em lote da equipe, tela B) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 172: precheck, up e postcheck
 * passam; repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com tentativa ativa ou com chamada
 * gravada recusa; o down confirmado volta ao catálogo exato da 172 (e o postcheck da 168 volta a passar) e o up seguinte
 * reproduz o da 175. O postcheck recusa a 175 alterada. Nenhuma linha antiga muda e só as três tabelas da 168 recebem trava forte.
 * Pela cadeia real: dois convites da mesma chamada na vaga-âncora, aceite de chamada em outra vaga igual, ESPERA só em chamada,
 * aceite em outra vaga recusado fora de chamada e os tipos novos do histórico.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_175_equipe_chamada.sql"), DOWN = ler("rollback/20261222_175_equipe_chamada_down.sql");
const PRE = ler("checks/20261222_175_precheck.sql"), POS = ler("checks/20261222_175_postcheck.sql");
const POS168 = ler("checks/20261218_168_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_175 = 'remover-chamada-sem-uso';";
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
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname LIKE 'kidmais%' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    comentarios: await q(`SELECT c.relname || '.' || a.attname || ':' || d.description AS x FROM pg_description d JOIN pg_class c ON c.oid = d.objoid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid WHERE c.relnamespace = 'public'::regnamespace AND d.objsubid > 0 ORDER BY 1`),
  };
}
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festas", "festa_vagas", "festa_designacoes", "festa_vaga_reservas", "festa_vaga_ofertas", "festa_vaga_aceites", "festa_equipe_convite_eventos"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("175: ciclo completo e recusas sem efeito; nenhuma linha antiga muda; down volta à 172 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da172 = await catalogo();
  const antes = await linhasAntigas();
  await a.query(POS168);
  await recusa(POS, /175: ausente/, "postcheck antes da 175");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da175 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 175 não altera linhas existentes");
  const novos = da175.gatilhos.filter((g) => !da172.gatilhos.includes(g));
  assert.equal(novos.length, 1, "só o gatilho novo do aceite");
  assert.match(novos[0], /BEFORE INSERT ON public\.festa_vaga_aceites /);
  // Depois da 175 o postcheck da 168 acusa divergência (esperado, como o da 167 depois da 168).
  await recusa(POS168, /168: .*divergentes/, "postcheck da 168 depois da 175");
  await recusa(PRE, /175 já presente/, "precheck repetido");
  await recusa(UP, /175 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_175/, "down sem confirmação");
  for (const chave of ["production:175", "staging:175"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 175/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da175);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da172, "down volta ao catálogo da 172");
  await a.query(POS168);
  await recusa(CONFIRMA + DOWN, /a 175 não está aplicada/, "down sem a 175");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da175, "up de novo reproduz a 175");
});

test("175: só as três tabelas da 168 recebem trava forte durante a aplicação", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  let fortes: string[] = [];
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string }>(`SELECT DISTINCT c.relname AS t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind = 'r' AND l.mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock') ORDER BY 1`, [pidA]);
    fortes = r.rows.map((x) => x.t);
  } finally { await a.query("ROLLBACK"); }
  assert.deepEqual(fortes, ["festa_equipe_convite_eventos", "festa_vaga_aceites", "festa_vaga_ofertas"], `travas fortes: ${fortes.join(", ")}`);
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("175: postcheck recusa a 175 alterada; precheck e up recusam base sem a 168 ou com objeto da 175", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vaga_aceites RENAME TO festa_vaga_aceites_x", /175 requer a 168/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_equipe_convite_eventos RENAME TO eventos_x", /175 exige a 168/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vaga_ofertas ADD COLUMN chamada_id uuid", /175 já presente ou divergente/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE FUNCTION public.kidmais175_aceite_da_chamada() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'", /175 já presente ou divergente/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vaga_ofertas DROP CONSTRAINT kidmais168_ofertas_fim_check", /175: restrição kidmais168_ofertas_fim_check da 168 ausente/],
    [PRE, CONFIRMA + corpo(DOWN), "DROP INDEX public.kidmais168_ofertas_aberta_uk", /kidmais168_ofertas_aberta_uk/],
    [UP, CONFIRMA + corpo(DOWN), "CREATE FUNCTION public.kidmais175_aceite_da_chamada() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'", /175 já aplicada/],
    [POS, "", "ALTER TABLE public.festa_vaga_ofertas ALTER COLUMN chamada_id SET DEFAULT gen_random_uuid()", /colunas de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_ofertas DROP CONSTRAINT kidmais175_ofertas_espera_check", /restrições de festa_vaga_ofertas divergentes/],
    [POS, "", "DROP INDEX public.kidmais175_ofertas_espera_idx", /índices de festa_vaga_ofertas divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DROP CONSTRAINT kidmais175_aceites_oferta_fk", /restrições de festa_vaga_aceites divergentes/],
    [POS, "", "ALTER TABLE public.festa_equipe_convite_eventos DROP CONSTRAINT kidmais175_eventos_tipo_check", /restrições de festa_equipe_convite_eventos divergentes/],
    [POS, "", "ALTER TABLE public.festa_vaga_aceites DISABLE TRIGGER kidmais175_aceites_da_chamada", /gatilhos divergentes/],
    [POS, "", "CREATE OR REPLACE FUNCTION public.kidmais175_aceite_da_chamada() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS 'BEGIN RETURN NEW; END'", /funções divergentes/],
    [POS, "", "CREATE OR REPLACE FUNCTION public.kidmais168_remarcacao_encerra_ofertas() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS 'BEGIN RETURN NULL; END'", /função de remarcação divergente/],
    [POS, "", "ALTER TABLE public.contrato_fluxos DISABLE TRIGGER kidmais168_fluxos_remarcacao", /gatilhos de remarcação ausentes, desabilitados ou divergentes/],
    [POS, "", "ALTER TABLE public.fechamentos DISABLE TRIGGER kidmais168_fechamentos_remarcacao", /gatilhos de remarcação ausentes, desabilitados ou divergentes/],
    [POS, "", "DROP TRIGGER kidmais168_fechamentos_remarcacao ON public.fechamentos", /gatilhos de remarcação ausentes, desabilitados ou divergentes/],
    // Mesmo nome, tabela e função, mas com uma condição que nunca dispara (r7, P2 do Astra).
    [POS, "", "DROP TRIGGER kidmais168_fluxos_remarcacao ON public.contrato_fluxos; CREATE TRIGGER kidmais168_fluxos_remarcacao AFTER UPDATE OF versao_vigente_id ON public.contrato_fluxos FOR EACH ROW WHEN (false) EXECUTE FUNCTION public.kidmais168_remarcacao_encerra_ofertas()",
      /gatilhos de remarcação ausentes, desabilitados ou divergentes/],
    [PRE, CONFIRMA + corpo(DOWN), "DROP FUNCTION public.kidmais168_remarcacao_encerra_ofertas() CASCADE", /175: função kidmais168_remarcacao_encerra_ofertas da 168 ausente/],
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
 * Cadeia real (como na 168): empresa → fechamento → contrato → versão → festa → vagas. Só contrato, versão e festa da FIXTURE vão
 * com session_replication_role = replica; o que prova as relações da 175 roda com origin (chaves e gatilhos ligados).
 */
test("175: chamada pela cadeia real; aceite em outra vaga igual só para chamada; ESPERA só em chamada; com dado o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const id = async (sql: string, v: unknown[]) => (await a.query<{ id: string }>(sql, v)).rows[0].id;
  await a.query("BEGIN");
  try {
    const A = await empresa(a, "Buffet 175 sintético");
    const baseA = await comercial(a, A);
    await travaAgendaFixture(a, A);
    const fA = await fechamento(a, A, baseA, await cliente(a, A, "Família 175 sintética", null), { data: "2027-05-01", status: "AGUARDANDO_PAGAMENTO" });
    await a.query("SET LOCAL session_replication_role = replica");
    const contrato = await id("INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id", [fA]);
    const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
      VALUES ($1::uuid, 1, 'ASSINADA', '{}'::jsonb, $2, now(), 1, $3, 'OTP') RETURNING id::text AS id`, [contrato, "a".repeat(64), "c".repeat(64)]);
    const festa = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, gen_random_uuid(), $3, $4::uuid) RETURNING id::text AS id`,
      [contrato, versao, "b".repeat(64), usuario]);
    await a.query("SET LOCAL session_replication_role = origin");

    const nega = async (sql: string, v: unknown[], re: RegExp, rotulo: string) => {
      await a.query("SAVEPOINT s");
      await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message) || re.test(String((e as { constraint?: string }).constraint)), rotulo);
      await a.query("ROLLBACK TO SAVEPOINT s");
    };
    const VAGA = `INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
      VALUES ($1, $2, 'Monitor', $5::timestamp, $5::timestamp + interval '4 hours', $3, $5::date, $4) RETURNING id`;
    const va = await id(VAGA, [A, festa, versao, usuario, "2027-05-01 15:00"]), vb = await id(VAGA, [A, festa, versao, usuario, "2027-05-01 15:00"]);
    const PREST = "INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética', $2, $3) RETURNING id";
    const [pa, pb, pc, pd] = [await id(PREST, [A, "61900001750", usuario]), await id(PREST, [A, "61900001751", usuario]),
      await id(PREST, [A, "61900001752", usuario]), await id(PREST, [A, "61900001753", usuario])];
    const RES = "INSERT INTO festa_vaga_reservas (empresa_id, festa_id, vaga_id, prestador_id, ordem, criado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id";
    const [ra, rb, rc] = [await id(RES, [A, festa, va, pa, 1, usuario]), await id(RES, [A, festa, va, pb, 2, usuario]), await id(RES, [A, festa, va, pc, 3, usuario])];
    const rd = await id(RES, [A, festa, va, pd, 4, usuario]);
    const OF = `INSERT INTO festa_vaga_ofertas (empresa_id, festa_id, vaga_id, reserva_id, prestador_id, vaga_revisao, termos, termos_hash, valor_centavos,
      compensacao_centavos, prazo, token_hash, criado_por, chamada_id) VALUES ($1, $2, $3, $4, $5, 1, '{}'::jsonb, $6, 18000, 0, clock_timestamp() + interval '2 hours', $7, $8, $9) RETURNING id`;
    const chamada = (await a.query<{ u: string }>("SELECT gen_random_uuid()::text AS u")).rows[0].u;
    // Três convites da mesma chamada na vaga-âncora, ao mesmo tempo (um por profissional).
    const oa = await id(OF, [A, festa, va, ra, pa, "d".repeat(64), "1".repeat(64), usuario, chamada]);
    const ob = await id(OF, [A, festa, va, rb, pb, "d".repeat(64), "2".repeat(64), usuario, chamada]);
    const oc = await id(OF, [A, festa, va, rc, pc, "d".repeat(64), "3".repeat(64), usuario, chamada]);
    await nega(OF, [A, festa, va, ra, pa, "d".repeat(64), "4".repeat(64), usuario, chamada], /kidmais175_ofertas_aberta_uk/, "dois convites abertos da mesma pessoa na vaga");
    // Convite da F2 (sem chamada) para outra pessoa: nunca fica em ESPERA nem aceita em outra vaga.
    const od = await id(OF, [A, festa, va, rd, pd, "d".repeat(64), "5".repeat(64), usuario, null]);
    await nega("UPDATE festa_vaga_ofertas SET estado = 'ESPERA', encerrada_em = clock_timestamp() WHERE id = $1", [od], /kidmais175_ofertas_espera_check/, "ESPERA fora de chamada");
    await nega("UPDATE festa_vaga_ofertas SET estado = 'ESPERA', encerrada_em = clock_timestamp(), motivo_fim = 'x' WHERE id = $1", [oc], /kidmais175_ofertas_fim_check/, "ESPERA com motivo");
    await nega("UPDATE festa_vaga_ofertas SET estado = 'ESPERA' WHERE id = $1", [oc], /kidmais175_ofertas_fim_check/, "ESPERA sem hora");

    const DES = "INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1, $2, $3, 18000, $4) RETURNING id";
    const ACE = `INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash, valor_centavos, compensacao_centavos)
      VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, 18000, 0) RETURNING id`;
    const ACEITA = "UPDATE festa_vaga_ofertas SET estado = 'ACEITA', encerrada_em = clock_timestamp() WHERE id = $1";
    // Ana fica com a vaga-âncora; Bia, com a outra vaga igual (o convite dela é da âncora).
    const desA = await id(DES, [A, va, pa, usuario]);
    await a.query(ACEITA, [oa]); await id(ACE, [A, festa, va, oa, pa, desA, "d".repeat(64)]);
    await a.query(ACEITA, [ob]); await id(ACE, [A, festa, vb, ob, pb, await id(DES, [A, vb, pb, usuario]), "d".repeat(64)]);
    // Caio aceita depois de tudo preenchido: ESPERA, com a hora do aceite e sem motivo.
    await a.query("UPDATE festa_vaga_ofertas SET estado = 'ESPERA', encerrada_em = clock_timestamp() WHERE id = $1", [oc]);
    await nega(OF, [A, festa, va, rc, pc, "d".repeat(64), "6".repeat(64), usuario, chamada], /kidmais175_ofertas_aberta_uk/, "convite novo com a pessoa ainda em espera");
    // Davi (F2) não pode aceitar em outra vaga: o gatilho da 175 recusa antes da designação.
    await a.query(ACEITA, [od]);
    const vc = await id(VAGA, [A, festa, versao, usuario, "2027-05-01 15:00"]);
    await nega(ACE, [A, festa, vc, od, pd, await id(DES, [A, vc, pd, usuario]), "d".repeat(64)], /175: o aceite em outra vaga só vale para convite de chamada/, "aceite da F2 em outra vaga");
    // A oferta do aceite é da mesma festa e do mesmo profissional (FK nova): Ana não aceita pelo convite de Caio.
    const vd = await id(VAGA, [A, festa, versao, usuario, "2027-05-01 15:00"]);
    await nega(ACE, [A, festa, vd, oc, pa, await id(DES, [A, vd, pa, usuario]), "d".repeat(64)], /kidmais175_aceites_oferta_fk/, "aceite com oferta de outra pessoa");

    const EV = "INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, usuario_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)";
    await a.query(EV, [A, festa, va, ra, oa, pa, "CHAMADA_CRIADA", "PAINEL", usuario]);
    await a.query(EV, [A, festa, va, ra, oa, pa, "APROVACAO_PELO_PADRAO", "PAINEL", usuario]);
    await a.query(EV, [A, festa, va, rc, oc, pc, "OFERTA_EM_ESPERA", "POSSE_DO_LINK", null]);
    await a.query(EV, [A, festa, va, rc, oc, pc, "ESPERA_REABERTA", "PAINEL", usuario]);
    await nega(EV, [A, festa, va, rc, oc, pc, "CHAMADA_INVENTADA", "PAINEL", usuario], /kidmais175_eventos_tipo_check/, "tipo fora da lista");
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há chamadas em lote gravadas/, "down com chamada");
  } finally { await a.query("ROLLBACK"); }
  assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_vaga_ofertas")).rows[0].n, 0);
});

test("175: com tentativa ativa no registro o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '175', 'backup-sintetico-175', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
