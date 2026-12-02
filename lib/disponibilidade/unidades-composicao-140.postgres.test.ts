import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";

/**
 * U2b para N unidades (140, LOCAL 01/12/2026; Premium com 3 unidades desde 02/12/2026; a regra vale para qualquer N): composição das unidades da empresa no regime.
 * Modelo descartável 131; a própria suíte instala a 133, a 138 e a 139 (pré-requisitos) e a 140 (pré, migration, pós) dentro
 * de uma transação desfeita no fim. Um gatilho só, C2', na habilitação: empresa no regime habilita qualquer estabelecimento
 * próprio, menos principal_id (a principal é a unidade nula). Estabelecimentos não ganha gatilho (C1 saiu).
 * Provas (plano u2bn, "Astra r1 e critérios obrigatórios"): inércia com o regime vazio para toda empresa no papel da aplicação
 * (dono); C2' com TRÊS unidades no regime por fixture (principal nula, B e C, mais uma quarta e uma quinta criada já no regime;
 * o dono desliga a guarda da 139 só no INSERT da fixture e religa antes das asserções); empresa e unidade incompatíveis = 23514
 * com a mensagem da 062 (dispara antes de C2' e da FK); segunda empresa ativa fora do regime habilita a própria unidade enquanto
 * a primeira está no regime; FK composta da 062 conferida pelo catálogo; papel restrito: erro de permissão só na habilitação;
 * os predicados da 139 com a terceira unidade nos dois sentidos de bloqueio_aplica; down na ordem 140 → 139.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
].map(ler);
const [PRE140, MIG140, POS140] = ["database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql"].map(ler);
const DOWN140 = ler("database/rollback/20261130_140_unidades_composicao_down.sql");
const DOWN139 = ler("database/rollback/20261130_139_unidades_regime_down.sql");
const PAPEL_APP = "kidmais_140_app";
const PAPEL_RESTRITO = "kidmais_140_restrito";
const FUNCAO = "kidmais140_composicao_guarda()";
const C2 = /140:C2 empresa no regime de várias unidades não habilita a unidade principal \(ela é a unidade nula\)/;
const ATIVO_043 = /043: estabelecimento novo começa suspenso\./;
const OPERADOR_062 = /062: habilitar unidade exige Representante autorizado ativo desta empresa/;
const OUTRA_EMPRESA_062 = /062: unidade desativada, de outra empresa ou empresa inativa/;

async function instalar140(a: Client) {
  for (const sql of [PRE140, MIG140, POS140]) await a.query(semTransacaoExplicita(sql));
}
async function rejeita(a: Client, sql: string, padrao: RegExp, rotulo: string, params?: unknown[]) {
  await a.query("SAVEPOINT rejeita");
  try { await assert.rejects(a.query(sql, params), padrao, rotulo); } finally { await a.query("ROLLBACK TO SAVEPOINT rejeita"); }
}
/** Fixture do regime (a ativação é fechada): só o dono, com a guarda da 139 desligada só neste INSERT. b_id = a unidade criada na adoção. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2b N')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  const g = (await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0];
  assert.equal(g.tgenabled, "O", "guarda da 139 religada antes das asserções");
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
    await corpo(a);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
async function papelNovo(a: Client, papel: string) {
  if ((await a.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).rowCount) await a.query(`DROP OWNED BY ${papel}`);
  await a.query(`DROP ROLE IF EXISTS ${papel}`);
  await a.query(`CREATE ROLE ${papel} NOSUPERUSER NOLOGIN`);
}
/** Como na suíte da 139: o schema public inteiro passa a pertencer ao papel da aplicação (sem GRANT do teste). */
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
const souApp = async (a: Client) => {
  const r = (await a.query("SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS s")).rows[0];
  assert.deepEqual([r.u, r.s], [PAPEL_APP, false], "papel da aplicação, não superusuário");
};
/** Uma escrita isolada (SAVEPOINT desfeito): devolve o resultado comparável (linha sem id/tempos, ou código + mensagem). */
async function tentativa(a: Client, sql: string, params: unknown[]) {
  await a.query("SAVEPOINT t");
  try {
    const r = await a.query(sql, params);
    return { ok: true, linhas: r.rows };
  } catch (e) {
    const x = e as { code?: string; message: string };
    return { ok: false, code: x.code, message: x.message };
  } finally { await a.query("ROLLBACK TO SAVEPOINT t"); }
}
const NOVA_UNIDADE = `INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 140', $3)
  RETURNING empresa_id::text, codigo, nome, status, desativado_em IS NULL AS ativa_no_cadastro`;
const NOVA_UNIDADE_ID = `INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 140', 'SUSPENSO') RETURNING id::text`;
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova 140')
  RETURNING empresa_id::text, estabelecimento_id::text, habilitada_por::text, habilitada_papel, revogada_em IS NULL AS vigente`;
const REVOGAR = `UPDATE agenda_062_unidades_habilitacao SET revogada_por = $2::uuid, revogada_papel = 'REPRESENTANTE_AUTORIZADO',
  motivo_revogacao = 'Revogação 140', revogada_em = clock_timestamp() WHERE estabelecimento_id = $1::uuid AND revogada_em IS NULL`;
const formaGatilhos = async (a: Client) => (await a.query(`SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':'
    || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text, ',' ORDER BY t.tgrelid, t.tgname)
    FROM pg_trigger t WHERE t.tgrelid IN ('public.estabelecimentos'::regclass, 'public.agenda_062_unidades_habilitacao'::regclass) AND NOT t.tgisinternal`)).rows[0].string_agg as string;
async function todasAsFuncoes(a: Client) {
  const r = await a.query(`SELECT p.oid::regprocedure::text AS f, encode(sha256(convert_to(replace(p.prosrc, E'\\r', ''), 'UTF8')), 'hex') AS h
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`);
  return new Map(r.rows.map((l) => [l.f as string, l.h as string]));
}

test("140 instalação: só a função e o gatilho C2 na habilitação (depois da 062), nada em estabelecimentos; FK composta da 062 pelo catálogo; reaplicação recusada", async () => {
  await comTransacao(async (a) => {
    const antes = await todasAsFuncoes(a);
    const gatilhosAntes = await formaGatilhos(a);
    // quote_all_identifiers ligado na sessão antes de cada arquivo: os hashes não podem depender dele.
    for (const sql of [PRE140, MIG140, POS140]) {
      await a.query("SET LOCAL quote_all_identifiers = on");
      await a.query(semTransacaoExplicita(sql));
    }
    await a.query("SET LOCAL quote_all_identifiers = off");
    const depois = await todasAsFuncoes(a);
    assert.deepEqual([...depois.keys()].filter((f) => antes.get(f) !== depois.get(f)), [FUNCAO], "só a função da 140 surgiu; nenhum corpo mudou");
    assert.deepEqual([...antes.keys()].filter((f) => !depois.has(f)), [], "nenhuma função sumiu");
    const gatilhos = await formaGatilhos(a);
    const novos = gatilhos.split(",").filter((g) => !gatilhosAntes.split(",").includes(g)).sort();
    assert.deepEqual(novos, [`agenda_062_unidades_habilitacao:kidmais_140_habilitacao_regime_trg:7:${FUNCAO}:O:true:`],
      "um gatilho BEFORE INSERT por linha, ligado, sem WHEN e sem UPDATE OF");
    assert.equal(gatilhos.split(",").length, gatilhosAntes.split(",").length + 1, "os antigos continuam");
    assert.equal(gatilhos.split(",").filter((g) => g.startsWith("estabelecimentos:")).join(","),
      gatilhosAntes.split(",").filter((g) => g.startsWith("estabelecimentos:")).join(","), "estabelecimentos sem gatilho novo (C1 saiu)");
    assert.equal((await a.query("SELECT count(*)::int n FROM pg_trigger WHERE tgfoid = $1::regprocedure", [FUNCAO])).rows[0].n, 1, "a função tem um gatilho só");
    // Ordem de disparo (alfabética no mesmo momento): a 062 antes da 140.
    assert.ok("agenda_062_unidades_habilitacao_guard_trg" < "kidmais_140_habilitacao_regime_trg");
    // Critério 3: a FK composta da 062 (empresa, unidade) → estabelecimentos(empresa_id, id), conferida pelo catálogo.
    const fk = (await a.query(`SELECT c.conname, c.confrelid::regclass::text AS alvo, c.convalidated AS valida,
        (SELECT array_agg(att.attname::text ORDER BY k.n) FROM unnest(c.conkey) WITH ORDINALITY k(a, n) JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = k.a) AS de,
        (SELECT array_agg(att.attname::text ORDER BY k.n) FROM unnest(c.confkey) WITH ORDINALITY k(a, n) JOIN pg_attribute att ON att.attrelid = c.confrelid AND att.attnum = k.a) AS para
      FROM pg_constraint c WHERE c.conrelid = 'public.agenda_062_unidades_habilitacao'::regclass AND c.contype = 'f'
        AND c.confrelid = 'public.estabelecimentos'::regclass`)).rows;
    assert.deepEqual(fk, [{ conname: "agenda_062_unidades_habilitacao_estabelecimento_fk", alvo: "estabelecimentos", valida: true,
      de: ["empresa_id", "estabelecimento_id"], para: ["empresa_id", "id"] }], "FK composta da 062 presente e validada");
    await rejeita(a, semTransacaoExplicita(PRE140), /140 já presente/, "precheck recusa a reaplicação");
    await rejeita(a, semTransacaoExplicita(MIG140), /140: já existe/, "migration recusa a reaplicação");
  });
});

test("140 inércia para toda empresa e C2' com três unidades no regime, no papel dono não superusuário e sem GRANT", async () => {
  await comTransacao(async (a) => {
    await papelNovo(a, PAPEL_APP);
    // Dono antes das fixtures (com eventos de gatilho adiados pendentes o ALTER ... OWNER é recusado).
    await tornarDono(a, PAPEL_APP);
    // X: principal P habilitada antes do regime; B (criada na adoção), C e D sem habilitação. Y: segunda empresa ativa, fora do regime.
    const X = await cenario(a, 4), Y = await cenario(a, 2);
    const [P, B, C, D] = X.unidades as [string, string, string, string];
    const [Y1, Y2] = Y.unidades as [string, string];
    const repX = (await representante(a, X)).usuarioId, repY = (await representante(a, Y)).usuarioId;
    await a.query(`SET LOCAL ROLE ${PAPEL_APP}`);
    await souApp(a);
    await a.query(HABILITAR, [X.empresa, P, repX]);
    await a.query(HABILITAR, [Y.empresa, Y1, repY]);
    const cod = () => `u-${randomUUID().slice(0, 8)}`;
    const codigos = [cod(), cod(), cod(), cod()];
    const bateria = async () => ({
      suspensoX: await tentativa(a, NOVA_UNIDADE, [X.empresa, codigos[0], "SUSPENSO"]),
      ativoX: await tentativa(a, NOVA_UNIDADE, [X.empresa, codigos[1], "ATIVO"]),
      suspensoY: await tentativa(a, NOVA_UNIDADE, [Y.empresa, codigos[2], "SUSPENSO"]),
      ativoY: await tentativa(a, NOVA_UNIDADE, [Y.empresa, codigos[3], "ATIVO"]),
      habilitaB: await tentativa(a, HABILITAR, [X.empresa, B, repX]),
      habilitaC: await tentativa(a, HABILITAR, [X.empresa, C, repX]),
      habilitaD: await tentativa(a, HABILITAR, [X.empresa, D, repX]),
      habilitaCOperadorInvalido: await tentativa(a, HABILITAR, [X.empresa, C, X.usuario]),
      habilitaPDeNovo: await tentativa(a, HABILITAR, [X.empresa, P, repX]),
      // Empresa e unidade incompatíveis, nos dois sentidos: a guarda da 062 dispara antes de C2' e da FK.
      habilitaXComUnidadeDeY: await tentativa(a, HABILITAR, [X.empresa, Y2, repX]),
      habilitaYComPrincipalDeX: await tentativa(a, HABILITAR, [Y.empresa, P, repY]),
      habilitaYComCDeX: await tentativa(a, HABILITAR, [Y.empresa, C, repY]),
      habilitaY2: await tentativa(a, HABILITAR, [Y.empresa, Y2, repY]),
      habilitaY2OperadorInvalido: await tentativa(a, HABILITAR, [Y.empresa, Y2, Y.usuario]),
      habilitaY1DeNovo: await tentativa(a, HABILITAR, [Y.empresa, Y1, repY]),
    });
    const antes = await bateria();
    for (const k of ["suspensoX", "suspensoY", "habilitaB", "habilitaC", "habilitaD", "habilitaY2"] as const) assert.equal(antes[k].ok, true, `antes: ${k}`);
    assert.match(String(antes.ativoX.message), ATIVO_043);
    assert.match(String(antes.habilitaCOperadorInvalido.message), OPERADOR_062);
    assert.equal(antes.habilitaPDeNovo.code, "23505", "uma habilitação vigente por unidade (índice da 062)");
    for (const k of ["habilitaXComUnidadeDeY", "habilitaYComPrincipalDeX", "habilitaYComCDeX"] as const) {
      assert.equal(antes[k].code, "23514", k); assert.match(String(antes[k].message), OUTRA_EMPRESA_062, k);
    }
    await instalar140(a);
    await souApp(a);
    const donos = (await a.query(`SELECT proowner::regrole::text AS o, proacl IS NULL AS sem_grant FROM pg_proc WHERE oid = $1::regprocedure`, [FUNCAO])).rows[0];
    assert.deepEqual(donos, { o: PAPEL_APP, sem_grant: true }, "a 140 pertence ao papel da aplicação, sem GRANT");
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 0, "regime vazio");
    // Critério 4: inércia para TODA empresa (X e Y), no papel da aplicação (dono).
    assert.deepEqual(await bateria(), antes, "regime vazio: INSERT de estabelecimento e de habilitação idênticos a antes da 140");

    await a.query("SAVEPOINT com_regime");
    await regime(a, X.empresa, P, B, X.usuario);
    await souApp(a);
    const com = await bateria();
    // Estabelecimentos sem C1: a empresa no regime recebe a quinta unidade no banco (o número fica com o serviço); a 043 continua.
    assert.equal(com.suspensoX.ok, true, "C1 saiu: estabelecimento novo no regime passa no banco");
    assert.match(String(com.ativoX.message), ATIVO_043, "a guarda da 043 continua respondendo (ATIVO)");
    // C2': B (a unidade criada na adoção), C e D passam; a principal física é recusada.
    for (const k of ["habilitaB", "habilitaC", "habilitaD"] as const) assert.deepEqual(com[k], antes[k], `no regime: ${k} passa`);
    assert.equal(com.habilitaPDeNovo.code, "23514", "principal no regime: C2 (BEFORE INSERT roda antes do índice único)");
    assert.match(String(com.habilitaPDeNovo.message), C2);
    assert.match(String(com.habilitaCOperadorInvalido.message), OPERADOR_062, "a guarda da 062 dispara antes da 140");
    // Critério 3: incompatíveis = 23514 com a mensagem da 062 (antes de C2' e da FK), iguais a antes.
    for (const k of ["habilitaXComUnidadeDeY", "habilitaYComPrincipalDeX", "habilitaYComCDeX"] as const) {
      assert.deepEqual(com[k], antes[k], k); assert.match(String(com[k].message), OUTRA_EMPRESA_062, k);
    }
    // Critério 3: a segunda empresa ativa, fora do regime, habilita a própria unidade enquanto X está no regime.
    for (const k of ["suspensoY", "ativoY", "habilitaY2", "habilitaY2OperadorInvalido", "habilitaY1DeNovo"] as const) assert.deepEqual(com[k], antes[k], `Y fora do regime: ${k}`);
    assert.equal(com.habilitaY2.ok, true);
    // B, C e D juntas (N unidades vigentes ao mesmo tempo) e uma quinta unidade criada já no regime.
    await a.query("SAVEPOINT varias");
    for (const u of [B, C, D]) await a.query(HABILITAR, [X.empresa, u, repX]);
    const E = (await a.query(NOVA_UNIDADE_ID, [X.empresa, cod()])).rows[0].id as string;
    const rE = await a.query(HABILITAR, [X.empresa, E, repX]);
    assert.deepEqual(rE.rows[0], { empresa_id: X.empresa, estabelecimento_id: E, habilitada_por: repX, habilitada_papel: "REPRESENTANTE_AUTORIZADO", vigente: true });
    assert.equal((await a.query("SELECT count(*)::int n FROM agenda_062_unidades_habilitacao WHERE empresa_id = $1::uuid AND revogada_em IS NULL", [X.empresa])).rows[0].n, 5,
      "P (de antes) + B, C, D e a quinta vigentes");
    await a.query("ROLLBACK TO SAVEPOINT varias");
    // Revogar a principal passa (C2' é só INSERT); habilitá-la de novo é recusado.
    await a.query("SAVEPOINT revoga");
    assert.equal((await a.query(REVOGAR, [P, repX])).rowCount, 1, "revogação da principal passa");
    await rejeita(a, HABILITAR, C2, "principal re-habilitada no regime", [X.empresa, P, repX]);
    await a.query("ROLLBACK TO SAVEPOINT revoga");
    // Revogar C e habilitá-la de novo passa.
    await a.query(HABILITAR, [X.empresa, C, repX]);
    assert.equal((await a.query(REVOGAR, [C, repX])).rowCount, 1, "revogação de C passa");
    assert.equal((await a.query(HABILITAR, [X.empresa, C, repX])).rowCount, 1, "C re-habilitada");
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    assert.deepEqual(await bateria(), antes, "fixture desfeita: volta à inércia");
  });
});

test("140 critério 1: predicados da 139 com a terceira unidade no regime — bloqueio_aplica assimétrico nos dois sentidos (139 e 108 intocadas)", async () => {
  await comTransacao(async (a) => {
    await instalar140(a);
    const X = await cenario(a, 3), Y = await cenario(a, 2);
    const [P, B, C] = X.unidades as [string, string, string];
    const [Y1, Y2] = Y.unidades as [string, string];
    const m = async (e1: string | null, u1: string | null, e2: string | null, u2: string | null) =>
      (await a.query("SELECT kidmais062_mesmo_recurso($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS r", [e1, u1, e2, u2])).rows[0].r as boolean;
    const b = async (be: string | null, bu: string | null, e: string | null, u: string | null) =>
      (await a.query("SELECT kidmais062_bloqueio_aplica($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS r", [be, bu, e, u])).rows[0].r as boolean;
    await a.query("SAVEPOINT com_regime");
    await regime(a, X.empresa, P, B, X.usuario);
    // mesmo_recurso: a principal (nula) não cruza com B nem com C; B e C são recursos distintos.
    assert.equal(await m(X.empresa, null, X.empresa, C), false);
    assert.equal(await m(X.empresa, C, X.empresa, null), false);
    assert.equal(await m(X.empresa, B, X.empresa, C), false);
    assert.equal(await m(X.empresa, C, X.empresa, C), true);
    assert.equal(await m(X.empresa, null, X.empresa, null), true);
    // bloqueio_aplica: bloqueio com unidade nula abrange a empresa inteira, inclusive C...
    assert.equal(await b(X.empresa, null, X.empresa, C), true, "bloqueio geral alcança C");
    assert.equal(await b(X.empresa, null, X.empresa, B), true, "bloqueio geral alcança B");
    assert.equal(await b(X.empresa, null, X.empresa, null), true, "bloqueio geral alcança a principal");
    // ...e o bloqueio específico de C não alcança a principal nula (nem B).
    assert.equal(await b(X.empresa, C, X.empresa, null), false, "bloqueio de C não alcança a principal no regime");
    assert.equal(await b(X.empresa, C, X.empresa, B), false, "bloqueio de C não alcança B");
    assert.equal(await b(X.empresa, C, X.empresa, C), true, "bloqueio de C alcança C");
    // Fora do regime (Y), o bloqueio de uma unidade continua alcançando a festa sem unidade (regra da 062).
    assert.equal(await b(Y.empresa, Y2, Y.empresa, null), true);
    assert.equal(await m(Y.empresa, null, Y.empresa, Y1), true);
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    // Sem o regime, X volta à regra da 062.
    assert.equal(await b(X.empresa, C, X.empresa, null), true);
    assert.equal(await m(X.empresa, null, X.empresa, C), true);
  });
});

test("140 papel restrito sem SELECT no regime: depois da 140 só a habilitação falha (permissão, no helper); INSERT de estabelecimento passa", async () => {
  await comTransacao(async (a) => {
    await papelNovo(a, PAPEL_RESTRITO);
    const Y = await cenario(a, 1);
    const Y1 = Y.unidades[0] as string;
    const repY = (await representante(a, Y)).usuarioId;
    await a.query(`GRANT USAGE ON SCHEMA public TO ${PAPEL_RESTRITO}`);
    await a.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${PAPEL_RESTRITO}`);
    await a.query(`GRANT INSERT ON estabelecimentos, agenda_062_unidades_habilitacao TO ${PAPEL_RESTRITO}`);
    await a.query(`REVOKE SELECT ON empresa_unidades_regime FROM ${PAPEL_RESTRITO}`);
    const como = async (sql: string, params: unknown[]) => {
      await a.query(`SET LOCAL ROLE ${PAPEL_RESTRITO}`);
      try { return await tentativa(a, sql, params); } finally { await a.query("RESET ROLE"); }
    };
    const unidade = () => como(NOVA_UNIDADE, [Y.empresa, `u-${randomUUID().slice(0, 8)}`, "SUSPENSO"]);
    const habilita = () => como(HABILITAR, [Y.empresa, Y1, repY]);
    assert.equal((await unidade()).ok, true, "antes da 140: o papel restrito cria estabelecimento");
    assert.equal((await habilita()).ok, true, "antes da 140: o papel restrito habilita");
    await instalar140(a);
    assert.equal((await unidade()).ok, true, "depois da 140: estabelecimento continua passando (sem C1)");
    // O erro vem do helper da 139 (primeira leitura do regime no caminho de C2'), com o regime vazio.
    await a.query(`SET LOCAL ROLE ${PAPEL_RESTRITO}`);
    await a.query("SAVEPOINT restrito");
    try {
      await assert.rejects(a.query(HABILITAR, [Y.empresa, Y1, repY]),
        (e: { message: string; where?: string }) => {
          assert.match(e.message, /permission denied for table empresa_unidades_regime/);
          assert.match(String(e.where), /SQL function "kidmais139_em_regime"/, "erro dentro do helper");
          assert.match(String(e.where), /kidmais140_composicao_guarda\(\)/, "chamado pela 140");
          return true;
        });
    } finally { await a.query("ROLLBACK TO SAVEPOINT restrito"); await a.query("RESET ROLE"); }
  });
});

test("140 down: confirmação; três sentinelas; desfaz só a 140 e preserva a guarda da 062; ordem 140 → 139; nome do antigo C1 não prende o down da 139", async () => {
  await comTransacao(async (a) => {
    await instalar140(a);
    const guardas = async () => (await formaGatilhos(a)).split(",").filter((g) => !g.includes("kidmais_140_")).join(",");
    const guardasAntes = await guardas();
    await rejeita(a, semTransacaoExplicita(DOWN140), /140 rollback: confirme com SET kidmais\.rollback_140/, "down sem confirmação");
    await a.query("SET LOCAL kidmais.rollback_139 = 'descartar-regime'");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: a 140 \(composição das unidades\) está presente/, "down da 139 com a 140 presente");
    // Função da 140 renomeada: o gatilho segue ligado a ela pelo OID e ela chama o helper da 139; o down da 139 recusa pelo
    // gatilho C2 (por tabela e nome), e no ramo "nada presente" também.
    await a.query("SAVEPOINT renomeada");
    await a.query(`ALTER FUNCTION ${FUNCAO} RENAME TO kidmais140_outro_nome`);
    assert.equal((await a.query("SELECT to_regprocedure($1) IS NULL AS sem", [`public.${FUNCAO}`])).rows[0].sem, true, "nome da função livre");
    assert.equal((await formaGatilhos(a)).match(/kidmais140_outro_nome\(\)/g)?.length, 1, "o gatilho segue ligado à função renomeada");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: a 140 \(composição das unidades\) está presente/, "down da 139 com a função da 140 renomeada");
    await a.query("DROP TABLE empresa_unidades_regime");
    await a.query("DROP FUNCTION kidmais139_regime_guarda(), kidmais139_em_regime(uuid)");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: REVISAR — sem as sentinelas da 139, mas a 140 \(kidmais140_composicao_guarda\(\) ou o gatilho C2\) está presente/,
      "ramo nada presente com o gatilho C2");
    await a.query("ROLLBACK TO SAVEPOINT renomeada");
    await a.query("SET LOCAL kidmais.rollback_140 = 'descartar-composicao'");
    // Sentinelas parciais: C2 ligado a outra função recusa o down da 140.
    await a.query("SAVEPOINT parcial");
    await a.query("CREATE FUNCTION outra_140() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
    await a.query("DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao");
    await a.query("CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION outra_140()");
    await assert.rejects(a.query(semTransacaoExplicita(DOWN140)), /140 rollback: REVISAR — sentinelas parciais da 140 \(função t, nome C2 t, vínculo C2 f\)/);
    await a.query("ROLLBACK TO SAVEPOINT parcial");
    // Deriva (WHEN acrescentado) recusa o down.
    await a.query("SAVEPOINT deriva");
    await a.query("DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao");
    await a.query(`CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW WHEN (false) EXECUTE FUNCTION ${FUNCAO}`);
    await assert.rejects(a.query(semTransacaoExplicita(DOWN140)), /140 rollback: REVISAR — gatilho da 140 com forma divergente/);
    await a.query("ROLLBACK TO SAVEPOINT deriva");
    // Guarda da 062 desligada: o down recusa antes de apagar.
    await a.query("SAVEPOINT guarda");
    await a.query("ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg");
    await assert.rejects(a.query(semTransacaoExplicita(DOWN140)), /140 rollback: REVISAR — guarda da 062 ausente ou divergente antes do down/);
    await a.query("ROLLBACK TO SAVEPOINT guarda");
    await a.query(semTransacaoExplicita(DOWN140));
    assert.equal((await a.query("SELECT to_regprocedure($1) IS NULL AS sem", [`public.${FUNCAO}`])).rows[0].sem, true, "função da 140 apagada");
    assert.equal((await formaGatilhos(a)).includes("kidmais_140_"), false, "gatilho da 140 apagado");
    assert.equal(await guardas(), guardasAntes, "guardas da 043 e da 062 intactas");
    const avisos: string[] = [];
    a.on("notice", (n) => avisos.push(n.message ?? ""));
    await a.query(semTransacaoExplicita(DOWN140));
    assert.ok(avisos.some((m) => /140 rollback: nada da 140 presente/.test(m)), "segundo down: nada a desfazer");
    // Critério 2: um gatilho de outra função com o nome do antigo C1 em estabelecimentos não é da 140 nova; o down da 139 passa.
    await a.query("CREATE FUNCTION outra_c1() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
    await a.query("CREATE TRIGGER kidmais_140_estabelecimentos_regime_trg BEFORE INSERT ON estabelecimentos FOR EACH ROW EXECUTE FUNCTION outra_c1()");
    await a.query(semTransacaoExplicita(DOWN139));
    assert.equal((await a.query("SELECT to_regclass('public.empresa_unidades_regime') IS NULL AS sem")).rows[0].sem, true, "depois da 140, o down da 139 passa");
  });
});

test("140 precheck: recusa sem a guarda da 062 ligada e na forma, e com regime não vazio; não depende da 043; a migration confere de novo depois das travas", async () => {
  await comTransacao(async (a) => {
    const X = await cenario(a, 3);
    const [P, B] = X.unidades as [string, string];
    for (const [rotulo, sql] of [
      ["062 desligada", "ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg"],
      ["062 só para INSERT", "DROP TRIGGER agenda_062_unidades_habilitacao_guard_trg ON agenda_062_unidades_habilitacao; CREATE TRIGGER agenda_062_unidades_habilitacao_guard_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION kidmais062_habilitacao_guard()"],
      ["062 com WHEN", "DROP TRIGGER agenda_062_unidades_habilitacao_guard_trg ON agenda_062_unidades_habilitacao; CREATE TRIGGER agenda_062_unidades_habilitacao_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON agenda_062_unidades_habilitacao FOR EACH ROW WHEN (true) EXECUTE FUNCTION kidmais062_habilitacao_guard()"],
      ["062 apagada", "DROP TRIGGER agenda_062_unidades_habilitacao_guard_trg ON agenda_062_unidades_habilitacao"],
      ["139 desligada", "ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda"],
    ] as const) {
      await a.query("SAVEPOINT pre");
      await a.query(sql);
      await assert.rejects(a.query(semTransacaoExplicita(PRE140)), /140: gatilho .* ausente, desligado ou com forma divergente \(C2 depende dele\)/, rotulo);
      await a.query("ROLLBACK TO SAVEPOINT pre");
    }
    // Nome do gatilho C2 já em uso (outra função).
    await a.query("SAVEPOINT pre");
    await a.query("CREATE FUNCTION outra_140() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
    await a.query("CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION outra_140()");
    await assert.rejects(a.query(semTransacaoExplicita(PRE140)), /140: o nome kidmais_140_habilitacao_regime_trg já está em uso/);
    await a.query("ROLLBACK TO SAVEPOINT pre");
    // A 043 deixou de ser dependência (sem C1 e sem trava em estabelecimentos): desligada, a 140 instala.
    await a.query("SAVEPOINT pre");
    await a.query("ALTER TABLE estabelecimentos DISABLE TRIGGER kidmais_043_estabelecimentos_guard_trg");
    await instalar140(a);
    await a.query("ROLLBACK TO SAVEPOINT pre");
    await a.query("SAVEPOINT pre");
    await regime(a, X.empresa, P, B, X.usuario);
    await assert.rejects(a.query(semTransacaoExplicita(PRE140)), /140: empresa_unidades_regime tem linha/, "regime não vazio");
    await a.query("ROLLBACK TO SAVEPOINT pre");
    // Mudança entre o precheck (que passou) e a migration — a migration confere de novo depois das travas.
    for (const [rotulo, mudar, padrao] of [
      ["guarda da 139 desligada", async () => { await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda"); },
        /140: depois da trava, o gatilho kidmais_139_guarda de empresa_unidades_regime está ausente, desligado ou com forma divergente/],
      ["linha no regime (guarda religada)", async () => { await regime(a, X.empresa, P, B, X.usuario); },
        /140: depois da trava, empresa_unidades_regime tem linha/],
      ["062 desligada", async () => { await a.query("ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg"); },
        /140: depois da trava, o gatilho agenda_062_unidades_habilitacao_guard_trg de agenda_062_unidades_habilitacao está ausente/],
      ["corpo do helper da 139 trocado", async () => {
        const def = (await a.query("SELECT pg_get_functiondef('public.kidmais139_em_regime(uuid)'::regprocedure) AS d")).rows[0].d as string;
        const deriva = def.replace(/\$function\$\s*$/, "-- deriva entre o precheck e a migration\n$function$\n");
        assert.notEqual(deriva, def, "deriva aplicada");
        await a.query(deriva);
      }, /140: depois da trava, a função kidmais139_em_regime\(uuid\) da 139 está divergente ou ausente/],
    ] as const) {
      await a.query("SAVEPOINT pre");
      await a.query(semTransacaoExplicita(PRE140));
      await mudar();
      await assert.rejects(a.query(semTransacaoExplicita(MIG140)), padrao, rotulo);
      await a.query("ROLLBACK TO SAVEPOINT pre");
    }
    await a.query(semTransacaoExplicita(PRE140));
  });
});
