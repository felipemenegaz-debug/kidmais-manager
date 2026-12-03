import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { carregarComBanco, cliente, comercial, fechamento } from "../marketing/harness-postgres.ts";
import { carregar, cenario, comSalaoEscolhido, decisoes, id, importacao, integrar, representante, type Cenario, type Evento, type Servico } from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { estruturaFesta019Sql } from "../festas/estrutura-019.ts";

/**
 * U2a (139, LOCAL 30/11/2026): regime de várias unidades com a ATIVAÇÃO FECHADA. Modelo descartável 131; a própria suíte
 * instala a 133 e a 138 (pré-requisitos) e a 139 (pré, migration, pós) dentro de uma transação desfeita no fim.
 * Provas do plano (§8): P1 matriz dos predicados (antes × depois e regime por fixture, no papel da aplicação), P2 133 por
 * origem, P3 ramos da 108 e bloqueio pelo gatilho adiado da 114, P4 pré-reserva, P5 autopreenchimento, P6 guarda; e a
 * inércia: com o regime vazio, as 4 funções e o repositório devolvem o mesmo que antes da 139. O regime de uma empresa
 * só existe por fixture: dono desliga a guarda, INSERT, religa ANTES das asserções, e um ROLLBACK TO SAVEPOINT devolve o vazio.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const M133 = ["database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql"].map(ler);
const M138 = ["database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql"].map(ler);
const [PRE139, MIG139, POS139] = ["database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql"].map(ler);
const PAPEL_APP = "kidmais_139_app";
const PAPEL_SEM_SELECT = "kidmais_139_sem_select";
const PERIODO = ["2028-03-01", "2028-03-31"] as const;
type Repo = typeof import("./repositories/disponibilidade.repository.ts");
type Revisao = typeof import("../fechamentos/repositories/revisao.repository.ts");

async function instalarBase(a: Client) {
  for (const sql of [...M133, ...M138]) await a.query(semTransacaoExplicita(sql));
}
async function instalar139(a: Client) {
  for (const sql of [PRE139, MIG139, POS139]) await a.query(semTransacaoExplicita(sql));
}
async function rejeita(a: Client, sql: string, padrao: RegExp, rotulo: string, params?: unknown[]) {
  await a.query("SAVEPOINT rejeita");
  try { await assert.rejects(a.query(sql, params), padrao, rotulo); } finally { await a.query("ROLLBACK TO SAVEPOINT rejeita"); }
}
/** Fixture do regime (a ativação é fechada): só o dono, com a guarda desligada só neste INSERT. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2a')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  const g = (await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0];
  assert.equal(g.tgenabled, "O", "guarda religada antes das asserções");
}
async function habilitar(a: Client, c: { empresa: string }, unidade: string) {
  const rep = await representante(a, c);
  await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova 139')`, [c.empresa, unidade, rep.usuarioId]);
}
async function novaUnidade(a: Client, empresa: string, nome: string) {
  return id(a, `INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO') RETURNING id`, [empresa, `u-${randomUUID().slice(0, 8)}`, nome]);
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  process.env.FESTA_ENABLED = "true";
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    await instalarBase(a);
    await corpo(a);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
const travar = (a: Client, emp: string) => travarConfiguracaoAgenda(a as never, emp, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
const hashDef = async (a: Client, assinatura: string) =>
  (await a.query(`SELECT encode(sha256(convert_to(replace(pg_get_functiondef($1::regprocedure), chr(13), ''), 'UTF8')), 'hex') AS h`, [assinatura])).rows[0].h as string;
const hashProsrc = async (a: Client, assinatura: string) =>
  (await a.query(`SELECT encode(sha256(convert_to(replace(prosrc, E'\\r', ''), 'UTF8')), 'hex') AS h FROM pg_proc WHERE oid = $1::regprocedure`, [assinatura])).rows[0].h as string;
/** prosrc de todas as funções de public (assinatura → sha256), para provar que a 139 só trocou as 4 previstas e criou 2. */
async function todasAsFuncoes(a: Client) {
  const r = await a.query(`SELECT p.oid::regprocedure::text AS f, encode(sha256(convert_to(replace(p.prosrc, E'\\r', ''), 'UTF8')), 'hex') AS h,
      p.provolatile AS v, p.proisstrict AS s FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`);
  return new Map(r.rows.map((l) => [l.f as string, `${l.h}:${l.v}:${l.s}`]));
}
const ALTERADAS = ["kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)", "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)", "kidmais062_unidade_fechamento()",
  "kidmais133_ocupacoes_escopo(date,date,uuid,uuid)"];
const CRIADAS = ["kidmais139_em_regime(uuid)", "kidmais139_regime_guarda()"];
const CONFLITO = "kidmais094_conflito_ocupacao(uuid,date,time without time zone,time without time zone,uuid,uuid,uuid,uuid)";

test("139 instalação: Festa, 094 (06a387fe) e todas as outras funções iguais; só 4 corpos trocados e 2 criados; reaplicação recusada", async () => {
  await comTransacao(async (a) => {
    const antes = await todasAsFuncoes(a);
    const festaAntes = (await a.query(estruturaFesta019Sql)).rows[0].valida;
    assert.equal(await hashProsrc(a, CONFLITO), "06a387fe9c40ceca6a4021b1f9676b76ee92592a2cc241705f1201a40cc97537");
    // Sessão com quote_all_identifiers ligado antes de cada arquivo: os hashes de pg_get_functiondef não podem depender dele.
    for (const sql of [PRE139, MIG139, POS139]) {
      await a.query("SET LOCAL quote_all_identifiers = on");
      await a.query(semTransacaoExplicita(sql));
    }
    await a.query("SET LOCAL quote_all_identifiers = off");
    const depois = await todasAsFuncoes(a);
    assert.equal((await a.query(estruturaFesta019Sql)).rows[0].valida, festaAntes, "manifesto da Festa igual antes e depois");
    assert.equal(festaAntes, true, "manifesto da Festa válido no modelo");
    assert.equal(await hashProsrc(a, CONFLITO), "06a387fe9c40ceca6a4021b1f9676b76ee92592a2cc241705f1201a40cc97537", "corpo da 094/108 de conflito intacto");
    const mudou = [...depois.keys()].filter((f) => antes.get(f) !== depois.get(f)).sort();
    assert.deepEqual(mudou, [...ALTERADAS, ...CRIADAS].sort(), "só as 4 previstas mudaram e as 2 novas surgiram");
    assert.deepEqual([...antes.keys()].filter((f) => !depois.has(f)), [], "nenhuma função sumiu");
    // Volatilidade: predicados e helper STABLE e não STRICT; 133 STABLE; gatilho VOLATILE (como na 062).
    for (const f of ["kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)", "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)", "kidmais139_em_regime(uuid)"]) {
      assert.match(depois.get(f)!, /:s:false$/, f);
    }
    assert.match(antes.get("kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)")!, /:i:false$/, "antes era IMMUTABLE");
    // O precheck confere primeiro os corpos antigos (062/133): com a 139 instalada já recusa por eles, antes da sentinela.
    await rejeita(a, semTransacaoExplicita(PRE139), /139: definição divergente ou ausente da função kidmais062_mesmo_recurso/, "precheck recusa a reaplicação");
    await rejeita(a, semTransacaoExplicita(MIG139), /139/, "migration recusa a reaplicação");
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 0, "regime vazio");
  });
});

/**
 * Como em production (scripts/conexao-production.cjs: a aplicação e o aplicador usam o mesmo papel, não superusuário, dono do
 * schema): o modelo passa a pertencer a PAPEL_APP e a 139 é instalada por ele; sem nenhum GRANT do teste.
 */
async function tornarDono(a: Client, papel: string) {
  await a.query(`DO $$
    DECLARE r record;
    BEGIN
      EXECUTE format('ALTER SCHEMA public OWNER TO %I', '${papel}');
      FOR r IN SELECT c.oid::regclass AS o FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','f')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e') LOOP
        EXECUTE format('ALTER TABLE %s OWNER TO %I', r.o, '${papel}');
      END LOOP;
      FOR r IN SELECT c.oid::regclass AS o FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
          AND c.relowner <> '${papel}'::regrole
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e','a','i')) LOOP
        EXECUTE format('ALTER SEQUENCE %s OWNER TO %I', r.o, '${papel}');
      END LOOP;
      FOR r IN SELECT p.oid::regprocedure AS o, p.prokind FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e') LOOP
        EXECUTE format(CASE WHEN r.prokind = 'a' THEN 'ALTER AGGREGATE %s OWNER TO %I' ELSE 'ALTER ROUTINE %s OWNER TO %I' END, r.o, '${papel}');
      END LOOP;
      FOR r IN SELECT t.oid::regtype AS o FROM pg_type t LEFT JOIN pg_class c ON c.oid = t.typrelid
          WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e','d','r','c') AND (t.typrelid = 0 OR c.relkind = 'c')
          AND t.typowner <> '${papel}'::regrole
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e') LOOP
        EXECUTE format('ALTER TYPE %s OWNER TO %I', r.o, '${papel}');
      END LOOP;
    END $$`);
  const resto = (await a.query(`SELECT count(*)::int n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r','p','v','m','f','S') AND c.relowner <> $1::regrole
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`, [papel])).rows[0].n;
  assert.equal(resto, 0, "todo o schema public pertence ao papel da aplicação");
}

test("P1 matriz: com o regime vazio os predicados novos = antigos (e = expressões da 062) no papel da aplicação, dono que instala a 139; no regime, só a empresa adotada muda", async () => {
  await comTransacao(async (a) => {
    for (const p of [PAPEL_APP, PAPEL_SEM_SELECT]) {
      if ((await a.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [p])).rowCount) await a.query(`DROP OWNED BY ${p}`);
      await a.query(`DROP ROLE IF EXISTS ${p}`);
      await a.query(`CREATE ROLE ${p} NOSUPERUSER NOLOGIN`);
    }
    // Controle negativo: alcança as funções (USAGE no schema), mas não é dono e não recebe SELECT no regime.
    await a.query(`GRANT USAGE ON SCHEMA public TO ${PAPEL_SEM_SELECT}`);
    // Dono antes das fixtures (com eventos de gatilho adiados pendentes o ALTER ... OWNER é recusado).
    await tornarDono(a, PAPEL_APP);
    // U2b para N unidades (01/12/2026): A tem principal P, a unidade criada na adoção B e uma terceira T.
    const A = await cenario(a, 3), C = await cenario(a, 2);
    const [P, B, T] = A.unidades as [string, string, string];
    const CU = C.unidades[0] as string;
    const EMP: Array<string | null> = [A.empresa, C.empresa, null];
    const UNI: Array<string | null> = [null, P, B, T, CU];
    const lados: Array<[string | null, string | null]> = EMP.flatMap((e) => UNI.map((u) => [e, u] as [string | null, string | null]));
    // As expressões literais da 062 (linhas 214 e 221), em funções temporárias: o "antes" de referência.
    await a.query(`CREATE FUNCTION pg_temp.m062(e1 uuid, u1 uuid, e2 uuid, u2 uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS
      $$ SELECT (e1 IS NULL OR e2 IS NULL OR e1=e2) AND (u1 IS NULL OR u2 IS NULL OR u1=u2) $$`);
    await a.query(`CREATE FUNCTION pg_temp.b062(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS
      $$ SELECT be IS NULL OR e IS NULL OR (be=e AND (bu IS NULL OR u IS NULL OR bu=u)) $$`);
    const entradas = lados.flatMap(([e1, u1]) => lados.map(([e2, u2]) => [e1, u1, e2, u2]));
    const json = JSON.stringify(entradas);
    const souApp = async () => {
      const r = (await a.query("SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS s")).rows[0];
      assert.deepEqual([r.u, r.s], [PAPEL_APP, false], "papel da aplicação, não superusuário");
    };
    const matriz = async () => {
      await souApp();
      const r = await a.query(`SELECT x.e1, x.u1, x.e2, x.u2,
            CASE WHEN kidmais062_mesmo_recurso(x.e1, x.u1, x.e2, x.u2) IS TRUE THEN 't' WHEN kidmais062_mesmo_recurso(x.e1, x.u1, x.e2, x.u2) IS FALSE THEN 'f' ELSE 'n' END AS m,
            CASE WHEN kidmais062_bloqueio_aplica(x.e1, x.u1, x.e2, x.u2) IS TRUE THEN 't' WHEN kidmais062_bloqueio_aplica(x.e1, x.u1, x.e2, x.u2) IS FALSE THEN 'f' ELSE 'n' END AS b,
            CASE WHEN pg_temp.m062(x.e1, x.u1, x.e2, x.u2) THEN 't' ELSE 'f' END AS m0,
            CASE WHEN pg_temp.b062(x.e1, x.u1, x.e2, x.u2) THEN 't' ELSE 'f' END AS b0
          FROM jsonb_to_recordset($1::jsonb) AS x(e1 uuid, u1 uuid, e2 uuid, u2 uuid) ORDER BY x.e1, x.u1, x.e2, x.u2`, [JSON.stringify(entradas.map(([e1, u1, e2, u2]) => ({ e1, u1, e2, u2 })))]);
      return r.rows as Array<{ e1: string | null; u1: string | null; e2: string | null; u2: string | null; m: string; b: string; m0: string; b0: string }>;
    };
    assert.equal(entradas.length, 225, json.length > 0 ? "15 × 15 entradas" : "");
    // Daqui em diante tudo roda como o papel da aplicação, dono do schema: matriz antes, instalação da 139, matriz depois.
    await a.query(`SET LOCAL ROLE ${PAPEL_APP}`);
    const antes = await matriz();
    for (const l of antes) { assert.equal(l.m, l.m0, "062 = expressão literal (mesmo_recurso)"); assert.equal(l.b, l.b0, "062 = expressão literal (bloqueio)"); }
    await instalar139(a);
    await souApp();
    const donos = (await a.query(`SELECT (SELECT relowner::regrole::text FROM pg_class WHERE oid = 'public.empresa_unidades_regime'::regclass) AS t,
        (SELECT relacl IS NULL FROM pg_class WHERE oid = 'public.empresa_unidades_regime'::regclass) AS sem_grant,
        (SELECT array_agg(DISTINCT proowner::regrole::text) FROM pg_proc WHERE oid = ANY($1::regprocedure[])) AS f`, [[...ALTERADAS, ...CRIADAS]])).rows[0];
    assert.deepEqual(donos, { t: PAPEL_APP, sem_grant: true, f: [PAPEL_APP] }, "a 139 pertence ao papel da aplicação, sem GRANT");
    // Regime vazio: inércia completa sob o mesmo current_user (o helper lê a tabela do regime como dono).
    assert.deepEqual(await matriz(), antes, "regime vazio: 139 = 062 (papel da aplicação, dono)");
    // Controle negativo: entrada que obriga a consulta ao helper (mesma empresa, uma unidade nula) falha sem SELECT;
    // uma entrada que não chega ao helper (empresas diferentes) continua respondendo.
    await a.query(`SET LOCAL ROLE ${PAPEL_SEM_SELECT}`);
    await a.query("SAVEPOINT sem_select");
    await assert.rejects(a.query("SELECT kidmais062_mesmo_recurso($1::uuid, NULL, $1::uuid, $2::uuid)", [A.empresa, B]), /permission denied|permissão negada/);
    await a.query("ROLLBACK TO SAVEPOINT sem_select");
    assert.equal((await a.query("SELECT kidmais062_mesmo_recurso($1::uuid, NULL, $2::uuid, $3::uuid) AS r", [A.empresa, C.empresa, CU])).rows[0].r, false);
    await a.query(`SET LOCAL ROLE ${PAPEL_APP}`);
    // Regime por fixture em A (principal P, unidade B): oráculo independente da regra do plano.
    await a.query("SAVEPOINT com_regime");
    await regime(a, A.empresa, P, B, A.usuario);
    const R = new Set([A.empresa]);
    const mesmo = (e1: string | null, u1: string | null, e2: string | null, u2: string | null) =>
      e1 && e2 && e1 !== e2 ? false : u1 && u2 ? u1 === u2 : !u1 && !u2 ? true : e1 && e1 === e2 ? !R.has(e1) : true;
    const bloqueio = (be: string | null, bu: string | null, e: string | null, u: string | null) =>
      !be || !e || (be === e && (!bu || (!!u && bu === u) || (!u && !R.has(e))));
    const com = await matriz();
    let mudaram = 0;
    for (const l of com) {
      assert.notEqual(l.m, "n", "nunca NULL"); assert.notEqual(l.b, "n", "nunca NULL");
      assert.equal(l.m === "t", mesmo(l.e1, l.u1, l.e2, l.u2), `mesmo_recurso(${[l.e1, l.u1, l.e2, l.u2].join(",")})`);
      assert.equal(l.b === "t", bloqueio(l.e1, l.u1, l.e2, l.u2), `bloqueio_aplica(${[l.e1, l.u1, l.e2, l.u2].join(",")})`);
      const toca = (l.e1 === A.empresa || l.e2 === A.empresa);
      if (l.m !== l.m0 || l.b !== l.b0) { mudaram++; assert.ok(toca, "regime de A não muda entradas sem A"); }
    }
    assert.ok(mudaram > 0, "o regime muda alguma entrada de A");
    // Casos nomeados: a unidade nula de A é a principal e não cruza com B; a de C continua "qualquer unidade".
    const m = async (e1: string | null, u1: string | null, e2: string | null, u2: string | null) =>
      (await a.query("SELECT kidmais062_mesmo_recurso($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS r", [e1, u1, e2, u2])).rows[0].r;
    assert.equal(await m(A.empresa, null, A.empresa, B), false);
    assert.equal(await m(A.empresa, B, A.empresa, null), false);
    assert.equal(await m(A.empresa, null, A.empresa, null), true);
    assert.equal(await m(C.empresa, null, C.empresa, CU), true);
    assert.equal(await m(null, null, A.empresa, B), true);
    // Critério 1 (u2bn): a terceira unidade nos dois sentidos de bloqueio_aplica.
    const b = async (be: string | null, bu: string | null, e: string | null, u: string | null) =>
      (await a.query("SELECT kidmais062_bloqueio_aplica($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS r", [be, bu, e, u])).rows[0].r;
    assert.equal(await b(A.empresa, null, A.empresa, T), true, "bloqueio da unidade nula abrange T");
    assert.equal(await b(A.empresa, T, A.empresa, null), false, "bloqueio de T não alcança a principal nula");
    assert.equal(await b(A.empresa, T, A.empresa, T), true);
    assert.equal(await b(A.empresa, T, A.empresa, B), false);
    assert.equal(await m(A.empresa, null, A.empresa, T), false);
    assert.equal(await m(A.empresa, B, A.empresa, T), false);
    assert.equal(await b(C.empresa, CU, C.empresa, null), true, "fora do regime: regra da 062");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    assert.deepEqual(await matriz(), antes, "fixture desfeita: volta à inércia");
  });
});

/** Remarcação com destino reservado (REVISAO_DESTINO), como ocupacoes-133: empresa ainda sem unidades na integração. */
async function remarcacaoComDestino(a: Client, c: Cenario, ev: Evento) {
  const tx = { query: async (t: string, v?: readonly unknown[]) => { const r = await a.query(t, v as unknown[]); return { rows: r.rows, rowCount: r.rowCount }; } };
  const s = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
  const { coreNativo } = carregar<typeof import("../contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
  const impId = (await importacao(a, c, ev)).id;
  const r = await integrar(s, coreNativo, a, c, impId, await comSalaoEscolhido(s, a, c, impId, decisoes(c, ev, { situacao: "NAO_CONFERIDO" })));
  const reserva = (await a.query(`SELECT f.id, v.id versao, v.snapshot, v.snapshot_hash FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id
      JOIN contrato_versoes v ON v.contrato_id = k.id WHERE k.id = $1`, [r.contratoId])).rows[0];
  const v2 = await id(a, `INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, motivo_nova_versao)
      VALUES ($1::uuid, 2, 'ATIVA', $2::jsonb, $3, 'Remarcação 139') RETURNING id`, [r.contratoId, JSON.stringify(reserva.snapshot), reserva.snapshot_hash]);
  await a.query(`UPDATE contrato_fluxos SET versao_em_preparacao_id = $2::uuid WHERE contrato_id = $1::uuid`, [r.contratoId, v2]);
  const { criarRevisaoOperacionalRegistro } = carregar<Revisao>("lib/fechamentos/repositories/revisao.repository.ts");
  const revisao = randomUUID();
  await criarRevisaoOperacionalRegistro(tx as never, { id: revisao, fechamentoId: reserva.id, contratoId: r.contratoId, versaoId: v2, baseId: reserva.versao,
    baseHash: reserva.snapshot_hash, motivo: "Remarcação", chave: randomUUID(), usuarioId: c.usuario });
  await a.query(`UPDATE fechamento_revisoes SET hold_destino_adquirido_em = clock_timestamp() WHERE id = $1::uuid`, [revisao]);
  return { festa: reserva.id as string, revisao };
}

test("P2 + P4: 133 por origem (confirmada, revisão, pré-reserva) = 094 filtrada, igual antes e depois; no regime o pós-filtro separa principal e B; pré-reserva por situação", async () => {
  await comTransacao(async (a) => {
    const repo = carregarComBanco("lib/disponibilidade/repositories/disponibilidade.repository.ts", a, () => ({})) as Repo;
    // A nasce sem unidades (a integração do importado segue o caminho de empresa sem unidade); depois ganha principal P e B.
    const A = await cenario(a, 0);
    const { festa: fRev, revisao } = await remarcacaoComDestino(a, A, { data: "2028-03-15", inicio: "09:00", fim: "13:00" });
    const P = await novaUnidade(a, A.empresa, "Principal"), B = await novaUnidade(a, A.empresa, "Unidade B");
    await habilitar(a, A, P); await habilitar(a, A, B);
    const C = await cenario(a, 1);
    await habilitar(a, C, C.unidades[0] as string);
    const baseA = await comercial(a, A.empresa), baseC = await comercial(a, C.empresa);
    const tA = await cliente(a, A.empresa, "Titular A sintético", null), tC = await cliente(a, C.empresa, "Titular C sintético", null);
    await travar(a, C.empresa);
    const fC = await fechamento(a, C.empresa, baseC, tC, { data: "2028-03-10", status: "CONFIRMADO" });
    await travar(a, A.empresa);
    const fP = await fechamento(a, A.empresa, baseA, tA, { data: "2028-03-10", status: "CONFIRMADO" });
    const fB = await fechamento(a, A.empresa, baseA, tA, { data: "2028-03-11", status: "CONFIRMADO" });
    await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [fB, B]);
    // A festa remarcada fica em B (a revisão herda a unidade da festa).
    await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [fRev, B]);
    // Legado sem empresa nem unidade (ramo global), copiado de fP com os gatilhos desligados só neste INSERT.
    const fLegado = randomUUID();
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`CREATE TEMP TABLE legado_139 ON COMMIT DROP AS SELECT * FROM fechamentos WHERE id = $1::uuid`, [fP]);
    await a.query(`UPDATE legado_139 SET id = $1::uuid, empresa_id = NULL, estabelecimento_id = NULL, data_evento = '2028-03-13'`, [fLegado]);
    await a.query(`INSERT INTO fechamentos SELECT * FROM legado_139`);
    await a.query("SET LOCAL session_replication_role = origin");
    // Pré-reservas com garantia vigente: aceite em B e aceite na principal (unidade nula).
    const preReserva = async (data: string, unidade: string | null, e2e: string) => {
      const pedido = await fechamento(a, A.empresa, baseA, tA, { data, status: "AGUARDANDO_CONTRATO" });
      await a.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,estabelecimento_id,inicio_evento,fim_evento,
          preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
          VALUES($1,$2,$3,$4,$5::timestamptz,$5::timestamptz + interval '3 hours',25000,10000,'Teste','pix@example.test','1','Teste')`,
        [A.empresa, pedido, tA, unidade, `${data} 18:00Z`]);
      await a.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,
          sinal_garantido_centavos,confirmado_em,garantia_ate)
          VALUES($1,$2,$3,10000,$4,10000,now(),now()+interval '48 hours')`, [A.empresa, pedido, e2e, A.usuario]);
      return pedido;
    };
    const pB = await preReserva("2028-03-20", B, "E12345678202611301234Ab123456781");
    const pP = await preReserva("2028-03-21", null, "E12345678202611301234Ab123456782");

    const ESCOPOS: Array<[string, string | null, string | null]> = [
      ["A sem unidade", A.empresa, null], ["A principal explícita", A.empresa, P], ["A unidade B", A.empresa, B],
      ["C", C.empresa, null], ["global", null, null], ["global com B", null, B],
    ];
    const chave = "fechamento_id::text||'|'||coalesce(revisao_id::text,'')||'|'||origem||'|'||data||'|'||horario_inicio||'|'||horario_fim||'|'||coalesce(empresa_id::text,'')||'|'||coalesce(estabelecimento_id::text,'')";
    const via094 = async (emp: string | null, uni: string | null) => (await a.query(`SELECT ${chave} AS k FROM kidmais094_ocupacoes($3::date,$4::date) o
        WHERE kidmais062_mesmo_recurso($1::uuid,$2::uuid,o.empresa_id,o.estabelecimento_id) ORDER BY 1`, [emp, uni, ...PERIODO])).rows.map((r) => r.k as string);
    const via133 = async (emp: string | null, uni: string | null) => (await a.query(`SELECT ${chave} AS k FROM kidmais133_ocupacoes_escopo($3::date,$4::date,$1::uuid,$2::uuid) o ORDER BY 1`,
      [emp, uni, ...PERIODO])).rows.map((r) => r.k as string);
    const doRepo = async (emp: string | null, uni: string | null) => {
      const escopo = { empresaId: emp, estabelecimentoId: uni } as never;
      return JSON.stringify([
        (await repo.listarFechamentosConfirmadosPorPeriodo(PERIODO[0], PERIODO[1], a as never, escopo)).map((l) => JSON.stringify(l)).sort(),
        await via133(emp, uni),
      ]);
    };
    const antes = new Map<string, string>();
    for (const [nome, emp, uni] of ESCOPOS) { antes.set(nome, await doRepo(emp, uni)); assert.deepEqual(await via133(emp, uni), await via094(emp, uni), `antes: 133 = 094 (${nome})`); }
    await instalar139(a);
    for (const [nome, emp, uni] of ESCOPOS) {
      assert.equal(await doRepo(emp, uni), antes.get(nome), `regime vazio: repositório e 133 iguais a antes (${nome})`);
      assert.deepEqual(await via133(emp, uni), await via094(emp, uni), `regime vazio: 133 = 094 filtrada (${nome})`);
    }
    const ve = async (emp: string | null, uni: string | null) => new Set((await via133(emp, uni)).map((k) => k.split("|").slice(0, 3).join(":")));
    const tem = (s: Set<string>, f: string, origem: string, r = "") => s.has(`${f}:${r}:${origem}`);
    // Sem regime, a unidade nula de A é "qualquer unidade": (A, nulo) vê B nas três origens.
    let sA = await ve(A.empresa, null);
    assert.ok(tem(sA, fB, "CONFIRMADA") && tem(sA, fRev, "REVISAO_DESTINO", revisao) && tem(sA, pB, "PRE_RESERVA") && tem(sA, fP, "CONFIRMADA"), "sem regime: tudo de A");

    await a.query("SAVEPOINT com_regime");
    await regime(a, A.empresa, P, B, A.usuario);
    for (const [nome, emp, uni] of ESCOPOS) assert.deepEqual(await via133(emp, uni), await via094(emp, uni), `regime: 133 = 094 filtrada pela regra nova (${nome})`);
    // (A, nulo) = principal: o pré-filtro aceita as linhas de B (unidade preenchida), o pós-filtro as exclui, nas três origens.
    sA = await ve(A.empresa, null);
    assert.ok(tem(sA, fP, "CONFIRMADA") && tem(sA, pP, "PRE_RESERVA") && tem(sA, fLegado, "CONFIRMADA"), "principal vê a principal e o legado");
    assert.ok(!tem(sA, fB, "CONFIRMADA") && !tem(sA, fRev, "REVISAO_DESTINO", revisao) && !tem(sA, fRev, "CONFIRMADA") && !tem(sA, pB, "PRE_RESERVA"), "principal não vê B");
    // Simétrico: (A, B) não vê a principal (unidade nula), vê B nas três origens.
    const sB = await ve(A.empresa, B);
    assert.ok(tem(sB, fB, "CONFIRMADA") && tem(sB, fRev, "REVISAO_DESTINO", revisao) && tem(sB, pB, "PRE_RESERVA") && tem(sB, fLegado, "CONFIRMADA"), "B vê B e o legado sem empresa");
    assert.ok(!tem(sB, fP, "CONFIRMADA") && !tem(sB, pP, "PRE_RESERVA"), "B não vê a principal");
    // C (fora do regime) e o ramo global (emp nulo, com legado de unidade nula) não mudam.
    for (const nome of ["C", "global", "global com B"]) {
      const [, emp, uni] = ESCOPOS.find((e) => e[0] === nome)!;
      assert.equal(await doRepo(emp, uni), antes.get(nome), `regime de A não muda ${nome}`);
    }
    const sG = await ve(null, B);
    // Ramo global (emp nulo) sem pós-filtro: entram B e toda linha de unidade nula; a festa de C foi autopreenchida com a
    // única unidade de C (062), então fica de fora por ser de outra unidade.
    assert.ok(tem(sG, fLegado, "CONFIRMADA"), "global com B: legado");
    assert.ok(tem(sG, fP, "CONFIRMADA"), "global com B: principal de A (unidade nula)");
    assert.ok(tem(sG, fB, "CONFIRMADA"), "global com B: B");
    assert.ok(!tem(sG, fC, "CONFIRMADA"), "global com B: unidade de C fica de fora");

    // P4 pré-reserva (no regime): só na unidade do aceite e com garantia ativa; nenhuma linha nas situações que encerram.
    const linhasDe = async (pedido: string, emp: string, uni: string | null) =>
      (await via133(emp, uni)).filter((k) => k.startsWith(pedido + "|")).map((k) => k.split("|")[2]);
    assert.deepEqual(await linhasDe(pB, A.empresa, B), ["PRE_RESERVA"]);
    assert.deepEqual(await linhasDe(pB, A.empresa, null), []);
    for (const [rotulo, sql] of [
      ["garantia vencida", "UPDATE pre_reserva_recebimentos SET confirmado_em = now() - interval '2 hours', garantia_ate = now() - interval '1 minute' WHERE fechamento_id = $1"],
      ["encerrada", "UPDATE pre_reserva_recebimentos SET encerramento = 'DESISTENCIA', encerrado_em = now() WHERE fechamento_id = $1"],
      ["cancelada", "UPDATE fechamentos SET status = 'CANCELADO' WHERE id = $1"],
      ["recusada", "UPDATE fechamentos SET status = 'RECUSADO' WHERE id = $1"],
      ["expirada", "UPDATE fechamentos SET status = 'EXPIRADO' WHERE id = $1"],
    ] as const) {
      await a.query("SAVEPOINT p4");
      await a.query("SET LOCAL session_replication_role = replica");
      await a.query(sql, [pB]);
      await a.query("SET LOCAL session_replication_role = origin");
      assert.deepEqual(await linhasDe(pB, A.empresa, B), [], `pré-reserva ${rotulo}: zero linhas`);
      await a.query("ROLLBACK TO SAVEPOINT p4");
    }
    // Formalização: a festa passa a ocupar (CONFIRMADO, na unidade do aceite) e sai a linha da pré-reserva: uma só CONFIRMADA.
    await a.query("SAVEPOINT p4");
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE fechamentos SET status = 'CONFIRMADO', estabelecimento_id = $2 WHERE id = $1", [pB, B]);
    await a.query("SET LOCAL session_replication_role = origin");
    assert.deepEqual(await linhasDe(pB, A.empresa, B), ["CONFIRMADA"], "formalizada: uma só CONFIRMADA");
    assert.deepEqual(await linhasDe(pB, A.empresa, null), [], "formalizada em B: fora da principal");
    await a.query("ROLLBACK TO SAVEPOINT p4");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    for (const [nome, emp, uni] of ESCOPOS) assert.equal(await doRepo(emp, uni), antes.get(nome), `fixture desfeita (${nome})`);
  });
});

test("P3 ramos da 108 (conflito): principal × B × controle C, próprio fechamento excluído; igual antes e depois com o regime vazio", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2), C = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    const [C1, C2] = C.unidades as [string, string];
    // Duas unidades agendáveis em A e em C: sem autopreenchimento, a festa de unidade nula fica nula (controle C real).
    for (const [c, u] of [[A, P], [A, B], [C, C1], [C, C2]] as const) await habilitar(a, c, u);
    const baseA = await comercial(a, A.empresa), baseC = await comercial(a, C.empresa);
    const tA = await cliente(a, A.empresa, "Titular A", null), tC = await cliente(a, C.empresa, "Titular C", null);
    await travar(a, A.empresa);
    // Dia 10: só a principal (unidade nula); dia 11: só B. Em C: dia 10 unidade nula, dia 11 unidade C1.
    await fechamento(a, A.empresa, baseA, tA, { data: "2028-04-10", status: "CONFIRMADO" });
    const fB = await fechamento(a, A.empresa, baseA, tA, { data: "2028-04-11", status: "CONFIRMADO" });
    await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [fB, B]);
    await travar(a, C.empresa);
    await fechamento(a, C.empresa, baseC, tC, { data: "2028-04-10", status: "CONFIRMADO" });
    const fC1 = await fechamento(a, C.empresa, baseC, tC, { data: "2028-04-11", status: "CONFIRMADO" });
    await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [fC1, C1]);
    const cfgA = baseA.agenda, cfgC = baseC.agenda, OUTRA = randomUUID();
    // Configurações por ramo (gravadas com os gatilhos desligados: só a regra de capacidade interessa aqui).
    const RAMOS: Array<[string, string | null]> = [
      ["sem configuração", null],
      ["limite de festas no dia", "INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) SELECT e, u, 'LIVRE', 'POR_HORARIO', 1, 0, $3 FROM (VALUES ($1::uuid, NULL::uuid), ($1, $2::uuid), ($4::uuid, NULL), ($4, $5::uuid)) v(e, u)"],
      ["por salão", "INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) SELECT e, u, 'LIVRE', 'POR_SALAO', NULL, 0, $3 FROM (VALUES ($1::uuid, NULL::uuid), ($1, $2::uuid), ($4::uuid, NULL), ($4, $5::uuid)) v(e, u)"],
      ["por horário, agenda diferente", "INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) SELECT e, u, 'LIVRE', 'POR_HORARIO', NULL, 0, $3 FROM (VALUES ($1::uuid, NULL::uuid), ($1, $2::uuid), ($4::uuid, NULL), ($4, $5::uuid)) v(e, u)"],
      ["por horário, mesma agenda com intervalo", "INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) SELECT e, u, 'LIVRE', 'POR_HORARIO', NULL, 60, $3 FROM (VALUES ($1::uuid, NULL::uuid), ($1, $2::uuid), ($4::uuid, NULL), ($4, $5::uuid)) v(e, u)"],
    ];
    const conflito = async (fid: string, dia: string, ini: string, fim: string, emp: string, uni: string | null, cfg: string) =>
      (await a.query(`SELECT kidmais094_conflito_ocupacao($1::uuid,$2::date,$3::time,$4::time,$5::uuid,$6::uuid,$7::uuid,NULL::uuid) AS c`, [fid, dia, ini, fim, emp, uni, cfg])).rows[0].c as boolean;
    // Cada caso: [rótulo, fid, dia, emp, uni, cfg] — o horário 19:00–20:00 encosta no fim (18:00) só pelo intervalo de 60.
    const casos = (ramo: string) => {
      const cfgA2 = ramo.includes("diferente") ? OUTRA : cfgA, cfgC2 = ramo.includes("diferente") ? OUTRA : cfgC;
      const [ini, fim] = ramo.includes("intervalo") ? ["18:30", "20:00"] : ["15:00", "17:00"];
      return [
        ["principal consulta o dia da principal", randomUUID(), "2028-04-10", A.empresa, null, cfgA2, ini, fim],
        ["principal consulta o dia de B", randomUUID(), "2028-04-11", A.empresa, null, cfgA2, ini, fim],
        ["B consulta o dia da principal", randomUUID(), "2028-04-10", A.empresa, B, cfgA2, ini, fim],
        ["B consulta o dia de B", randomUUID(), "2028-04-11", A.empresa, B, cfgA2, ini, fim],
        ["B consulta o dia de B excluindo a própria festa", fB, "2028-04-11", A.empresa, B, cfgA2, ini, fim],
        ["controle C nula consulta o dia de C1", randomUUID(), "2028-04-11", C.empresa, null, cfgC2, ini, fim],
        ["controle C1 consulta o dia da nula de C", randomUUID(), "2028-04-10", C.empresa, C1, cfgC2, ini, fim],
      ] as Array<[string, string, string, string, string | null, string, string, string]>;
    };
    const rodar = async () => {
      const r: Record<string, boolean> = {};
      for (const [ramo, sql] of RAMOS) {
        await a.query("SAVEPOINT ramo");
        if (sql) {
          await a.query("SET LOCAL session_replication_role = replica");
          await a.query(sql, [A.empresa, B, A.usuario, C.empresa, C1]);
          await a.query("SET LOCAL session_replication_role = origin");
        }
        for (const [rotulo, fid, dia, emp, uni, cfg, ini, fim] of casos(ramo)) r[`${ramo} / ${rotulo}`] = await conflito(fid, dia, ini, fim, emp, uni, cfg);
        await a.query("ROLLBACK TO SAVEPOINT ramo");
      }
      return r;
    };
    const antes = await rodar();
    // Sem regime: unidade nula de A cruza com tudo de A; a própria festa nunca conflita consigo.
    for (const [ramo] of RAMOS) {
      assert.equal(antes[`${ramo} / principal consulta o dia de B`], true, ramo);
      assert.equal(antes[`${ramo} / B consulta o dia da principal`], true, ramo);
      assert.equal(antes[`${ramo} / B consulta o dia de B excluindo a própria festa`], false, ramo);
    }
    await instalar139(a);
    assert.deepEqual(await rodar(), antes, "regime vazio: conflito igual antes e depois, em todos os ramos");
    await a.query("SAVEPOINT com_regime");
    await regime(a, A.empresa, P, B, A.usuario);
    const com = await rodar();
    for (const [ramo] of RAMOS) {
      assert.equal(com[`${ramo} / principal consulta o dia da principal`], true, `${ramo}: principal × principal`);
      assert.equal(com[`${ramo} / principal consulta o dia de B`], false, `${ramo}: principal não ocupa B`);
      assert.equal(com[`${ramo} / B consulta o dia da principal`], false, `${ramo}: B não ocupa a principal`);
      assert.equal(com[`${ramo} / B consulta o dia de B`], true, `${ramo}: B × B`);
      assert.equal(com[`${ramo} / B consulta o dia de B excluindo a própria festa`], false, `${ramo}: própria festa excluída`);
      assert.equal(com[`${ramo} / controle C nula consulta o dia de C1`], true, `${ramo}: C fora do regime`);
      assert.equal(com[`${ramo} / controle C1 consulta o dia da nula de C`], true, `${ramo}: C fora do regime`);
    }
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
  });
});

test("P3 bloqueio pelo gatilho adiado da 114 (SET CONSTRAINTS IMMEDIATE em SAVEPOINT): geral recusa principal e B; bloqueio de B só alcança a principal fora do regime; controle C passa", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2), C = await cenario(a, 1);
    const [P, B] = A.unidades as [string, string];
    for (const [c, u] of [[A, P], [A, B], [C, C.unidades[0] as string]] as const) await habilitar(a, c, u);
    const baseA = await comercial(a, A.empresa), baseC = await comercial(a, C.empresa);
    const tA = await cliente(a, A.empresa, "Titular A", null), tC = await cliente(a, C.empresa, "Titular C", null);
    const DIA = "2028-05-10";
    /** Um caso isolado: bloqueio + festa confirmada no dia, gatilho adiado disparado agora; devolve null (passou) ou a mensagem. */
    const caso = async (bloqEmp: string, bloqUni: string | null, festaEmp: "A" | "C", unidade: string | null) => {
      await a.query("SAVEPOINT caso");
      try {
        await a.query(`INSERT INTO bloqueios_agenda (empresa_id, estabelecimento_id, data, dia_inteiro, motivo, ativo) VALUES ($1::uuid, $2::uuid, $3::date, true, 'Prova 139', true)`,
          [bloqEmp, bloqUni, DIA]);
        const emp = festaEmp === "A" ? A : C;
        await travar(a, emp.empresa);
        const f = await fechamento(a, emp.empresa, festaEmp === "A" ? baseA : baseC, festaEmp === "A" ? tA : tC, { data: DIA, status: "CONFIRMADO" });
        if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [f, unidade]);
        // Só o disparo do gatilho adiado é capturado: falha na preparação (INSERT/UPDATE) propaga e reprova o teste.
        try {
          await a.query("SET CONSTRAINTS fr_confirmacao_agenda_trg IMMEDIATE");
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
    };
    const rodar = async () => ({
      geralNaPrincipal: await caso(A.empresa, null, "A", null),
      geralEmB: await caso(A.empresa, null, "A", B),
      deBNaPrincipal: await caso(A.empresa, B, "A", null),
      deBEmB: await caso(A.empresa, B, "A", B),
      controleC: await caso(A.empresa, null, "C", null),
    });
    const RECUSA = /Conflito de agenda da revisão/;
    const antes = await rodar();
    assert.match(antes.geralNaPrincipal ?? "", RECUSA); assert.match(antes.geralEmB ?? "", RECUSA);
    assert.match(antes.deBNaPrincipal ?? "", RECUSA, "sem regime: unidade nula = qualquer unidade");
    assert.match(antes.deBEmB ?? "", RECUSA); assert.equal(antes.controleC, null, "controle C passa");
    await instalar139(a);
    assert.deepEqual(await rodar(), antes, "regime vazio: igual antes e depois");
    await a.query("SAVEPOINT com_regime");
    await regime(a, A.empresa, P, B, A.usuario);
    const com = await rodar();
    assert.match(com.geralNaPrincipal ?? "", RECUSA, "bloqueio geral recusa a principal");
    assert.match(com.geralEmB ?? "", RECUSA, "bloqueio geral recusa B (não é só da principal)");
    assert.equal(com.deBNaPrincipal, null, "no regime, bloqueio de B não alcança a principal");
    assert.match(com.deBEmB ?? "", RECUSA);
    assert.equal(com.controleC, null, "controle C passa");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
  });
});

test("P5 autopreenchimento: 0, 1 e 2 unidades, dentro e fora do regime; UPDATE nunca preenche", async () => {
  await comTransacao(async (a) => {
    const Z0 = await cenario(a, 2), Z1 = await cenario(a, 2), Z2 = await cenario(a, 2);
    await habilitar(a, Z1, Z1.unidades[0] as string);
    await habilitar(a, Z2, Z2.unidades[0] as string); await habilitar(a, Z2, Z2.unidades[1] as string);
    const bases = new Map<string, { base: Awaited<ReturnType<typeof comercial>>; titular: string }>();
    for (const z of [Z0, Z1, Z2]) bases.set(z.empresa, { base: await comercial(a, z.empresa), titular: await cliente(a, z.empresa, "Titular Z", null) });
    const inserir = async (z: Cenario) => {
      await travar(a, z.empresa);
      const { base, titular } = bases.get(z.empresa)!;
      const f = await fechamento(a, z.empresa, base, titular, { data: "2028-06-10", status: "RASCUNHO" });
      return (await a.query("SELECT estabelecimento_id::text u FROM fechamentos WHERE id = $1", [f])).rows[0].u as string | null;
    };
    const rodar = async () => ({ z0: await inserir(Z0), z1: await inserir(Z1), z2: await inserir(Z2) });
    const esperado = { z0: null, z1: Z1.unidades[0], z2: null };
    assert.deepEqual(await rodar(), esperado, "062: só a empresa com uma unidade agendável preenche");
    // UPDATE nunca preenche: festa de Z1 gravada com unidade nula (antes da habilitação, simulada sem gatilho) e depois alterada.
    const semUnidade = async () => {
      await travar(a, Z1.empresa);
      const { base, titular } = bases.get(Z1.empresa)!;
      const f = await fechamento(a, Z1.empresa, base, titular, { data: "2028-06-11", status: "RASCUNHO" });
      await a.query("SET LOCAL session_replication_role = replica");
      await a.query("UPDATE fechamentos SET estabelecimento_id = NULL WHERE id = $1", [f]);
      await a.query("SET LOCAL session_replication_role = origin");
      await a.query("UPDATE fechamentos SET atualizado_em = clock_timestamp() WHERE id = $1", [f]);
      return (await a.query("SELECT estabelecimento_id u FROM fechamentos WHERE id = $1", [f])).rows[0].u;
    };
    assert.equal(await semUnidade(), null, "antes: UPDATE não preenche");
    await instalar139(a);
    assert.deepEqual(await rodar(), esperado, "regime vazio: igual antes e depois");
    assert.equal(await semUnidade(), null, "regime vazio: UPDATE não preenche");
    await a.query("SAVEPOINT com_regime");
    for (const z of [Z0, Z1, Z2]) await regime(a, z.empresa, z.unidades[0] as string, z.unidades[1] as string, z.usuario);
    assert.deepEqual(await rodar(), { z0: null, z1: null, z2: null }, "no regime a unidade nula é a principal: nada é preenchido");
    assert.equal(await semUnidade(), null, "no regime: UPDATE não preenche");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    await a.query("SAVEPOINT so_z2");
    await regime(a, Z2.empresa, Z2.unidades[0] as string, Z2.unidades[1] as string, Z2.usuario);
    assert.deepEqual(await rodar(), esperado, "regime de outra empresa não muda Z1");
    await a.query("ROLLBACK TO SAVEPOINT so_z2");
  });
});

test("P6 guarda: INSERT, UPDATE, DELETE e TRUNCATE recusados com a tabela vazia (inclusive sem linhas afetadas) e com a linha da fixture", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    await instalar139(a);
    const RECUSA = (op: string) => new RegExp(`139: regime de unidades fechado nesta versão \\(${op} recusado\\)`);
    const ins = ["INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'x')", [A.empresa, P, B, A.usuario]] as const;
    await rejeita(a, ins[0], RECUSA("INSERT"), "INSERT vazio", [...ins[1]]);
    await rejeita(a, "UPDATE empresa_unidades_regime SET motivo = 'y' WHERE false", RECUSA("UPDATE"), "UPDATE sem linhas");
    await rejeita(a, "DELETE FROM empresa_unidades_regime WHERE false", RECUSA("DELETE"), "DELETE sem linhas");
    await rejeita(a, "TRUNCATE empresa_unidades_regime", RECUSA("TRUNCATE"), "TRUNCATE vazio");
    await a.query("SAVEPOINT com_regime");
    await regime(a, A.empresa, P, B, A.usuario);
    await rejeita(a, "UPDATE empresa_unidades_regime SET motivo = 'y' WHERE empresa_id = $1", RECUSA("UPDATE"), "UPDATE pela PK", [A.empresa]);
    await rejeita(a, "DELETE FROM empresa_unidades_regime WHERE empresa_id = $1", RECUSA("DELETE"), "DELETE pela PK", [A.empresa]);
    await rejeita(a, "TRUNCATE empresa_unidades_regime", RECUSA("TRUNCATE"), "TRUNCATE com a linha");
    await rejeita(a, ins[0], RECUSA("INSERT"), "INSERT com a linha", [...ins[1]]);
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 1, "a linha da fixture continua");
    // O postcheck reprova a tabela com linha (ativação fechada).
    await rejeita(a, semTransacaoExplicita(POS139), /139: empresa_unidades_regime tem linha/, "postcheck com linha");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    await a.query(semTransacaoExplicita(POS139));
    // Hash dos 6 corpos no catálogo (o postcheck fixa os mesmos).
    const h = createHash("sha256");
    for (const f of [...ALTERADAS, ...CRIADAS]) h.update(await hashDef(a, f));
    assert.equal(typeof h.digest("hex"), "string");
  });
});
