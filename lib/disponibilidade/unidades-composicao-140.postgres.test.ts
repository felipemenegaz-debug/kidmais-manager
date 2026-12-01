import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";

/**
 * U2b mínima (140, LOCAL 30/11/2026): composição das unidades da empresa no regime. Modelo descartável 131; a própria suíte
 * instala a 133, a 138 e a 139 (pré-requisitos) e a 140 (pré, migration, pós) dentro de uma transação desfeita no fim.
 * Provas: inércia com o regime vazio (INSERT de estabelecimento e de habilitação idênticos a antes, inclusive as mensagens
 * das guardas da 043 e da 062, que disparam antes da 140); C1 e C2 com o regime por fixture (mesmo mecanismo da suíte da
 * 139: o dono desliga a guarda da 139 só no INSERT da fixture e religa antes das asserções), no papel dono não superusuário
 * e sem GRANT do teste; o papel restrito sem SELECT no regime falha no helper da 139; down na ordem 140 → 139.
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
const C1 = /140:C1 empresa no regime de várias unidades não recebe estabelecimento novo/;
const C2 = /140:C2 empresa no regime de várias unidades só habilita a unidade B registrada/;
const ATIVO_043 = /043: estabelecimento novo começa suspenso\./;
const OPERADOR_062 = /062: habilitar unidade exige Representante autorizado ativo desta empresa/;

async function instalar140(a: Client) {
  for (const sql of [PRE140, MIG140, POS140]) await a.query(semTransacaoExplicita(sql));
}
async function rejeita(a: Client, sql: string, padrao: RegExp, rotulo: string, params?: unknown[]) {
  await a.query("SAVEPOINT rejeita");
  try { await assert.rejects(a.query(sql, params), padrao, rotulo); } finally { await a.query("ROLLBACK TO SAVEPOINT rejeita"); }
}
/** Fixture do regime (a ativação é fechada): só o dono, com a guarda da 139 desligada só neste INSERT. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2b')`,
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

test("140 instalação: só a função e os dois gatilhos novos (ordem depois da 043 e da 062), nada mais muda; reaplicação recusada", async () => {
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
    assert.deepEqual(novos, [
      `agenda_062_unidades_habilitacao:kidmais_140_habilitacao_regime_trg:7:${FUNCAO}:O:true:`,
      `estabelecimentos:kidmais_140_estabelecimentos_regime_trg:7:${FUNCAO}:O:true:`,
    ], "dois gatilhos BEFORE INSERT por linha, ligados, sem WHEN e sem UPDATE OF");
    assert.equal(gatilhos.split(",").length, gatilhosAntes.split(",").length + 2, "os antigos continuam");
    // Ordem de disparo (alfabética no mesmo momento): a 043 e a 062 antes da 140.
    assert.ok("kidmais_043_estabelecimentos_guard_trg" < "kidmais_140_estabelecimentos_regime_trg");
    assert.ok("agenda_062_unidades_habilitacao_guard_trg" < "kidmais_140_habilitacao_regime_trg");
    await rejeita(a, semTransacaoExplicita(PRE140), /140 já presente/, "precheck recusa a reaplicação");
    await rejeita(a, semTransacaoExplicita(MIG140), /140: já existe/, "migration recusa a reaplicação");
  });
});

test("140 inércia e C1/C2 no papel dono não superusuário, sem GRANT: regime vazio igual a antes (mensagens da 043 e da 062 inclusive); no regime C1 e C2", async () => {
  await comTransacao(async (a) => {
    await papelNovo(a, PAPEL_APP);
    // Dono antes das fixtures (com eventos de gatilho adiados pendentes o ALTER ... OWNER é recusado).
    await tornarDono(a, PAPEL_APP);
    // X: principal P e B habilitadas antes do regime; T suspensa, sem habilitação. Y: fora do regime.
    const X = await cenario(a, 3), Y = await cenario(a, 1);
    const [P, B, T] = X.unidades as [string, string, string];
    const Y1 = Y.unidades[0] as string;
    const repX = (await representante(a, X)).usuarioId, repY = (await representante(a, Y)).usuarioId;
    await a.query(`SET LOCAL ROLE ${PAPEL_APP}`);
    await souApp(a);
    for (const u of [P, B]) await a.query(HABILITAR, [X.empresa, u, repX]);
    const cod = () => `u-${randomUUID().slice(0, 8)}`;
    const codigos = [cod(), cod(), cod(), cod()];
    const bateria = async () => ({
      suspensoX: await tentativa(a, NOVA_UNIDADE, [X.empresa, codigos[0], "SUSPENSO"]),
      ativoX: await tentativa(a, NOVA_UNIDADE, [X.empresa, codigos[1], "ATIVO"]),
      suspensoY: await tentativa(a, NOVA_UNIDADE, [Y.empresa, codigos[2], "SUSPENSO"]),
      ativoY: await tentativa(a, NOVA_UNIDADE, [Y.empresa, codigos[3], "ATIVO"]),
      habilitaT: await tentativa(a, HABILITAR, [X.empresa, T, repX]),
      habilitaTOperadorInvalido: await tentativa(a, HABILITAR, [X.empresa, T, X.usuario]),
      habilitaPDeNovo: await tentativa(a, HABILITAR, [X.empresa, P, repX]),
      habilitaY: await tentativa(a, HABILITAR, [Y.empresa, Y1, repY]),
      habilitaYOperadorInvalido: await tentativa(a, HABILITAR, [Y.empresa, Y1, Y.usuario]),
    });
    const antes = await bateria();
    assert.equal(antes.suspensoX.ok, true); assert.equal(antes.habilitaT.ok, true); assert.equal(antes.habilitaY.ok, true);
    assert.match(String(antes.ativoX.message), ATIVO_043);
    assert.match(String(antes.habilitaTOperadorInvalido.message), OPERADOR_062);
    assert.equal(antes.habilitaPDeNovo.code, "23505", "uma habilitação vigente por unidade (índice da 062)");
    await instalar140(a);
    await souApp(a);
    const donos = (await a.query(`SELECT proowner::regrole::text AS o, proacl IS NULL AS sem_grant FROM pg_proc WHERE oid = $1::regprocedure`, [FUNCAO])).rows[0];
    assert.deepEqual(donos, { o: PAPEL_APP, sem_grant: true }, "a 140 pertence ao papel da aplicação, sem GRANT");
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 0, "regime vazio");
    assert.deepEqual(await bateria(), antes, "regime vazio: INSERT de estabelecimento e de habilitação idênticos a antes da 140");

    await a.query("SAVEPOINT com_regime");
    await regime(a, X.empresa, P, B, X.usuario);
    await souApp(a);
    const com = await bateria();
    // C1: empresa no regime não recebe estabelecimento novo (23514); a 043 continua respondendo antes (ATIVO).
    assert.equal(com.suspensoX.code, "23514"); assert.match(String(com.suspensoX.message), C1);
    assert.match(String(com.ativoX.message), ATIVO_043, "a guarda da 043 dispara antes da 140");
    // C2: só a unidade B; T recusada; operador inválido recebe a mensagem da 062 (dispara antes).
    assert.equal(com.habilitaT.code, "23514"); assert.match(String(com.habilitaT.message), C2);
    assert.match(String(com.habilitaTOperadorInvalido.message), OPERADOR_062, "a guarda da 062 dispara antes da 140");
    // P já vigente: os BEFORE INSERT rodam antes do índice único, então a 140 (P ≠ B) responde antes do 23505.
    assert.equal(com.habilitaPDeNovo.code, "23514"); assert.match(String(com.habilitaPDeNovo.message), C2);
    // Fora do regime, Y não muda.
    for (const k of ["suspensoY", "ativoY", "habilitaY", "habilitaYOperadorInvalido"] as const) assert.deepEqual(com[k], antes[k], `Y fora do regime: ${k}`);
    // Revogar a principal passa (C2 é só INSERT); habilitá-la de novo é recusado por C2.
    await a.query("SAVEPOINT revoga");
    assert.equal((await a.query(REVOGAR, [P, repX])).rowCount, 1, "revogação da principal passa");
    await rejeita(a, HABILITAR, C2, "principal re-habilitada no regime", [X.empresa, P, repX]);
    await a.query("ROLLBACK TO SAVEPOINT revoga");
    // Revogar B e habilitá-la de novo passa.
    assert.equal((await a.query(REVOGAR, [B, repX])).rowCount, 1, "revogação de B passa");
    const rB = await a.query(HABILITAR, [X.empresa, B, repX]);
    assert.deepEqual(rB.rows[0], { empresa_id: X.empresa, estabelecimento_id: B, habilitada_por: repX, habilitada_papel: "REPRESENTANTE_AUTORIZADO", vigente: true });
    await a.query("ROLLBACK TO SAVEPOINT com_regime");
    assert.deepEqual(await bateria(), antes, "fixture desfeita: volta à inércia");
  });
});

test("140 papel restrito sem SELECT no regime: antes passa; depois o INSERT falha no helper da 139 (C1 e C2)", async () => {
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
    // O erro vem do helper da 139 (única leitura do regime no caminho de C1 e a primeira no de C2), com o regime vazio.
    const casos: Array<[string, string, unknown[]]> = [
      ["C1", NOVA_UNIDADE, [Y.empresa, `u-${randomUUID().slice(0, 8)}`, "SUSPENSO"]],
      ["C2", HABILITAR, [Y.empresa, Y1, repY]],
    ];
    for (const [rotulo, sql, params] of casos) {
      await a.query(`SET LOCAL ROLE ${PAPEL_RESTRITO}`);
      await a.query("SAVEPOINT restrito");
      try {
        await assert.rejects(a.query(sql, params),
          (e: { message: string; where?: string }) => {
            assert.match(e.message, /permission denied for table empresa_unidades_regime/, rotulo);
            assert.match(String(e.where), /SQL function "kidmais139_em_regime"/, `${rotulo}: erro dentro do helper`);
            assert.match(String(e.where), /kidmais140_composicao_guarda\(\)/, `${rotulo}: chamado pela 140`);
            return true;
          });
      } finally { await a.query("ROLLBACK TO SAVEPOINT restrito"); await a.query("RESET ROLE"); }
    }
  });
});

test("140 down: confirmação exigida; desfaz só a 140 e preserva as guardas da 043 e da 062; ordem 140 → 139 (o down da 139 recusa com a 140)", async () => {
  await comTransacao(async (a) => {
    await instalar140(a);
    const guardas = async () => (await formaGatilhos(a)).split(",").filter((g) => !g.includes("kidmais_140_")).join(",");
    const guardasAntes = await guardas();
    await rejeita(a, semTransacaoExplicita(DOWN140), /140 rollback: confirme com SET kidmais\.rollback_140/, "down sem confirmação");
    await a.query("SET LOCAL kidmais.rollback_139 = 'descartar-regime'");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: a 140 \(composição das unidades\) está presente/, "down da 139 com a 140 presente");
    // Astra r1 do código (P2): função da 140 renomeada — os gatilhos seguem ligados a ela pelo OID e ela chama o helper da 139;
    // o down da 139 recusa pelos gatilhos (por tabela e nome), e no ramo "nada presente" também.
    await a.query("SAVEPOINT renomeada");
    await a.query(`ALTER FUNCTION ${FUNCAO} RENAME TO kidmais140_outro_nome`);
    assert.equal((await a.query("SELECT to_regprocedure($1) IS NULL AS sem", [`public.${FUNCAO}`])).rows[0].sem, true, "nome da função livre");
    assert.equal((await formaGatilhos(a)).match(/kidmais140_outro_nome\(\)/g)?.length, 2, "os dois gatilhos seguem ligados à função renomeada");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: a 140 \(composição das unidades\) está presente/, "down da 139 com a função da 140 renomeada");
    await a.query("DROP TABLE empresa_unidades_regime");
    await a.query("DROP FUNCTION kidmais139_regime_guarda(), kidmais139_em_regime(uuid)");
    await rejeita(a, semTransacaoExplicita(DOWN139), /139 rollback: REVISAR — sem as sentinelas da 139, mas a 140 \(kidmais140_composicao_guarda\(\) ou um dos seus gatilhos\) está presente/,
      "ramo nada presente com os gatilhos da 140");
    await a.query("ROLLBACK TO SAVEPOINT renomeada");
    await a.query("SET LOCAL kidmais.rollback_140 = 'descartar-composicao'");
    // Deriva (WHEN acrescentado) recusa o down.
    await a.query("SAVEPOINT deriva");
    await a.query("DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao");
    await a.query(`CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW WHEN (false) EXECUTE FUNCTION ${FUNCAO}`);
    await assert.rejects(a.query(semTransacaoExplicita(DOWN140)), /140 rollback: REVISAR — gatilhos da 140 com forma divergente/);
    await a.query("ROLLBACK TO SAVEPOINT deriva");
    await a.query(semTransacaoExplicita(DOWN140));
    assert.equal((await a.query("SELECT to_regprocedure($1) IS NULL AS sem", [`public.${FUNCAO}`])).rows[0].sem, true, "função da 140 apagada");
    assert.equal((await formaGatilhos(a)).includes("kidmais_140_"), false, "gatilhos da 140 apagados");
    assert.equal(await guardas(), guardasAntes, "guardas da 043 e da 062 intactas");
    const avisos: string[] = [];
    a.on("notice", (n) => avisos.push(n.message ?? ""));
    await a.query(semTransacaoExplicita(DOWN140));
    assert.ok(avisos.some((m) => /140 rollback: nada da 140 presente/.test(m)), "segundo down: nada a desfazer");
    await a.query(semTransacaoExplicita(DOWN139));
    assert.equal((await a.query("SELECT to_regclass('public.empresa_unidades_regime') IS NULL AS sem")).rows[0].sem, true, "depois da 140, o down da 139 passa");
  });
});

test("140 precheck: recusa sem as guardas da 043/062 ligadas e na forma, e com regime não vazio; a migration confere de novo depois das travas", async () => {
  await comTransacao(async (a) => {
    const X = await cenario(a, 2);
    const [P, B] = X.unidades as [string, string];
    for (const [rotulo, sql] of [
      ["043 desligada", "ALTER TABLE estabelecimentos DISABLE TRIGGER kidmais_043_estabelecimentos_guard_trg"],
      ["062 desligada", "ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg"],
      ["062 só para INSERT", "DROP TRIGGER agenda_062_unidades_habilitacao_guard_trg ON agenda_062_unidades_habilitacao; CREATE TRIGGER agenda_062_unidades_habilitacao_guard_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION kidmais062_habilitacao_guard()"],
      ["043 com WHEN", "DROP TRIGGER kidmais_043_estabelecimentos_guard_trg ON estabelecimentos; CREATE TRIGGER kidmais_043_estabelecimentos_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON estabelecimentos FOR EACH ROW WHEN (true) EXECUTE FUNCTION kidmais_043_guard_estabelecimentos()"],
      ["043 apagada", "DROP TRIGGER kidmais_043_estabelecimentos_guard_trg ON estabelecimentos"],
    ] as const) {
      await a.query("SAVEPOINT pre");
      await a.query(sql);
      await assert.rejects(a.query(semTransacaoExplicita(PRE140)), /140: gatilho .* ausente, desligado ou com forma divergente \(C1 e C2 dependem dele\)/, rotulo);
      await a.query("ROLLBACK TO SAVEPOINT pre");
    }
    await a.query("SAVEPOINT pre");
    await regime(a, X.empresa, P, B, X.usuario);
    await assert.rejects(a.query(semTransacaoExplicita(PRE140)), /140: empresa_unidades_regime tem linha/, "regime não vazio");
    await a.query("ROLLBACK TO SAVEPOINT pre");
    // Astra r1 do código (P2): mudança entre o precheck (que passou) e a migration — a migration confere de novo depois das travas.
    for (const [rotulo, mudar, padrao] of [
      ["guarda da 139 desligada", async () => { await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda"); },
        /140: depois da trava, o gatilho kidmais_139_guarda de empresa_unidades_regime está ausente, desligado ou com forma divergente/],
      ["linha no regime (guarda religada)", async () => { await regime(a, X.empresa, P, B, X.usuario); },
        /140: depois da trava, empresa_unidades_regime tem linha/],
      ["043 desligada", async () => { await a.query("ALTER TABLE estabelecimentos DISABLE TRIGGER kidmais_043_estabelecimentos_guard_trg"); },
        /140: depois da trava, o gatilho kidmais_043_estabelecimentos_guard_trg de estabelecimentos está ausente/],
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
