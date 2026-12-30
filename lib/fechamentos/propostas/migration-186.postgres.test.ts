import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { cenario, id } from "../../../scripts/integracao-importados-test-support.ts";

/**
 * 186 (opções da proposta) — ciclo no PostgreSQL DESCARTÁVEL sobre a 185 e sobre a 151 (a única que ela exige): precheck, up e
 * postcheck passam; repetidos recusam sem alterar nada; o postcheck da 151 continua passando; o banco só aceita conjunto de 2 ou 3
 * opções da mesma proposta, com uma recomendada, publicadas juntas e imutáveis depois; o down recusa com opção gravada, sem
 * confirmação e com o registro ocupado, e o confirmado volta ao catálogo exato.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261229_186_proposta_opcoes.sql"), DOWN = ler("rollback/20261229_186_proposta_opcoes_down.sql");
const PRE = ler("checks/20261229_186_precheck.sql"), POS = ler("checks/20261229_186_postcheck.sql"), POS_151 = ler("checks/20261205_151_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_186 = 'remover-opcoes-vazias';";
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
    funcoes: await q(`SELECT p.oid::regprocedure::text || md5(p.prosrc) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("186: ciclo, recusas sem efeito e down de volta à anterior exata; a 151 continua conferindo", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusa(POS, /186/, "postcheck antes da 186");
  await recusa(CONFIRMA + DOWN, /a 186 não está aplicada/, "down sem a 186");
  await a.query("RESET kidmais.rollback_186");
  await a.query(PRE); await a.query(UP); await a.query(POS); await a.query(POS_151);
  const depois = await catalogo();
  // Aditiva: tudo o que havia continua igual, e o que é novo é da tabela ou das funções da 186.
  for (const k of Object.keys(antes) as Array<keyof typeof antes>) {
    assert.deepEqual(antes[k].filter((x) => !depois[k].includes(x)), [], `${k}: nada existente muda`);
    for (const novo of depois[k].filter((x) => !antes[k].includes(x))) assert.match(novo, /proposta_fechamento_opcoes|^kidmais186_|^CREATE UNIQUE INDEX kidmais186_versao_publicada_uk ON public\.proposta_fechamento_versoes /);
  }
  await recusa(PRE, /186/, "precheck repetido");
  await recusa(UP, /186: já aplicada/, "up repetido");
  await recusa(DOWN, /186 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:186", "production:186"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 186 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await a.query(POS_151);
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 186");
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_186");
});

const hex = () => randomBytes(32).toString("hex");
const OPCAO = `INSERT INTO proposta_fechamento_opcoes (empresa_id, proposta_id, conjunto_id, versao_id, ordem, nome, recomendada) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7)`;
const publicarEm = (db: Client, v: string) => db.query(`UPDATE proposta_fechamento_versoes SET publicada = true, conteudo_hash = $2, publicado_por = preparado_por, publicado_em = now(), chave_publicacao = $3, resumo_entradas = $4 WHERE id = $1::uuid`, [v, hex(), hex(), hex()]);
/** Proposta sintética com versões em preparação numeradas (sem conteúdo: só o que a 186 olha). */
async function propostaDe(db: Client) {
  const c = await cenario(db, 0);
  const preco = (await db.query<{ t: string; p: string }>(`SELECT tabela_preco_id::text AS t, id::text AS p FROM precos_pacote WHERE pacote_id = $1::uuid`, [c.pacote])).rows[0];
  const proposta = await id(db, `INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Ana', $2::uuid) RETURNING id`, [c.empresa, c.usuario]);
  let numero = 0;
  const versao = () => id(db, `INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, preparado_por, pacote_id, tabela_preco_id, preco_pacote_id, valida_ate, unidade_definida)
    VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::uuid, $6::uuid, $7::uuid, now() + interval '7 days', true) RETURNING id`, [c.empresa, proposta, ++numero, c.usuario, c.pacote, preco.t, preco.p]);
  return { c, proposta, versao };
}
async function erroDe(sql: string, v: unknown[], constraint: string | null, re: RegExp, rotulo: string) {
  await a.query("SAVEPOINT erro");
  let e = null as { constraint?: string; message: string } | null;
  try { await a.query(sql, v); } catch (x) { e = x as never; }
  await a.query("ROLLBACK TO SAVEPOINT erro");
  assert.ok(e, `${rotulo}: passou`);
  if (constraint) assert.equal(e.constraint, constraint, rotulo); else assert.match(e.message, re, rotulo);
}

test("186: o banco só guarda conjunto inteiro, publicado junto e imutável; rascunho apagado leva a opção; down com opção gravada recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  await a.query("BEGIN");
  try {
    const f = await propostaDe(a), g = await propostaDe(a);
    const de = (conjunto: string, versao: string, ordem: number, nome: string, recomendada: boolean, x = f, p = x.proposta) => [x.c.empresa, p, conjunto, versao, ordem, nome, recomendada];
    const publicar = (v: string) => publicarEm(a, v);
    const conferir = async () => { await a.query("SET CONSTRAINTS ALL IMMEDIATE"); await a.query("SET CONSTRAINTS ALL DEFERRED"); };
    const adiado = async (re: RegExp, rotulo: string) => erroDe("SET CONSTRAINTS ALL IMMEDIATE", [], null, re, rotulo);
    const CONJUNTO = /2 ou 3 opções da mesma proposta/;

    const c1 = randomUUID(), v1 = await f.versao(), v2 = await f.versao(), v3 = await f.versao(), v4 = await f.versao(), deG = await g.versao();
    await a.query(OPCAO, de(c1, v1, 1, "Essencial", false));
    await adiado(CONJUNTO, "uma opção só");
    await erroDe(OPCAO, de(c1, v1, 2, "Outra", false), "kidmais186_opcao_versao_uk", /./, "versão em duas opções");
    await erroDe(OPCAO, de(c1, v2, 1, "Outra", false), "kidmais186_opcao_ordem_uk", /./, "ordem repetida");
    await erroDe(OPCAO, de(c1, v2, 2, "ESSENCIAL", false), "kidmais186_opcao_nome_uk", /./, "nome repetido");
    await erroDe(OPCAO, de(c1, v2, 4, "Outra", false), "kidmais186_opcao_ordem", /./, "quarta opção");
    for (const nome of ["", " Outra", "x".repeat(41)]) await erroDe(OPCAO, de(c1, v2, 2, nome, false), "kidmais186_opcao_nome", /./, `nome "${nome}"`);
    await erroDe(OPCAO, de(c1, deG, 2, "Outra", false), "kidmais186_opcao_versao_fk", /./, "versão de outra empresa");
    await a.query("SAVEPOINT s");
    await a.query(OPCAO, de(c1, v2, 2, "Completa", false)); await adiado(CONJUNTO, "sem recomendada");
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query(OPCAO, de(c1, v2, 3, "Completa", true)); await adiado(CONJUNTO, "ordem com buraco");
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query(OPCAO, de(c1, deG, 2, "De outra", true, g)); await adiado(CONJUNTO, "conjunto com duas propostas");
    await a.query("ROLLBACK TO SAVEPOINT s");
    await a.query(OPCAO, de(c1, v2, 2, "Completa", true));
    await erroDe(OPCAO, de(c1, v3, 3, "Premium", true), "kidmais186_opcao_recomendada_uk", /./, "duas recomendadas");
    await conferir();

    // O conjunto já conferido (como um rascunho salvo antes): publicar só uma, depois, também não passa do COMMIT.
    await a.query("SAVEPOINT depois");
    await publicar(v1); await adiado(/publicadas todas juntas/, "metade publicada depois do rascunho");
    await publicar(v2); await conferir();
    assert.equal((await a.query("SELECT 1 FROM proposta_fechamento_opcoes WHERE publicada")).rowCount, 2, "espelho da versão");
    await erroDe(OPCAO, de(c1, v3, 3, "Premium", false), null, /conjunto já publicado não recebe outra opção/, "terceira opção depois de publicado");
    await a.query("ROLLBACK TO SAVEPOINT depois");
    await erroDe("UPDATE proposta_fechamento_opcoes SET publicada = true WHERE versao_id = $1::uuid", [v1], "kidmais186_opcao_versao_fk", /./, "espelho mudado à mão");

    // Publicar metade não passa do COMMIT; na mesma transação da gravação, as duas passam.
    await a.query("SAVEPOINT meia");
    const c2 = randomUUID();
    await a.query(OPCAO, de(c2, v3, 1, "Leve", true)); await a.query(OPCAO, de(c2, v4, 2, "Forte", false));
    await publicar(v3); await adiado(/publicadas todas juntas/, "metade publicada");
    await publicar(v4); await conferir();
    await erroDe("DELETE FROM proposta_fechamento_opcoes WHERE versao_id = $1::uuid", [v3], null, /opção de versão publicada é imutável/, "apagar publicada");
    await erroDe("INSERT INTO proposta_fechamento_opcoes (empresa_id, proposta_id, conjunto_id, versao_id, ordem, nome) SELECT empresa_id, proposta_id, gen_random_uuid(), id, 1, 'Tarde' FROM proposta_fechamento_versoes WHERE id = $1::uuid",
      [await (async () => { const v = await f.versao(); await publicar(v); return v; })()], null, /só entra em versão ainda não publicada/, "entrar depois de publicada");
    await a.query("ROLLBACK TO SAVEPOINT meia");

    await erroDe("UPDATE proposta_fechamento_opcoes SET nome = 'Outro' WHERE versao_id = $1::uuid", [v1], null, /não é alterada/, "alterar");
    await erroDe("TRUNCATE proposta_fechamento_opcoes", [], null, /não aceita TRUNCATE/, "truncate");
    // Apagar o rascunho de uma versão leva a linha dela; o resto não pode ficar pela metade.
    await a.query("DELETE FROM proposta_fechamento_versoes WHERE id = $1::uuid", [v1]);
    assert.equal((await a.query("SELECT 1 FROM proposta_fechamento_opcoes")).rowCount, 1);
    await adiado(CONJUNTO, "sobrou uma");
    await a.query("DELETE FROM proposta_fechamento_versoes WHERE id = $1::uuid", [v2]);
    await conferir();
    assert.equal((await a.query("SELECT 1 FROM proposta_fechamento_opcoes")).rowCount, 0);
  } finally { await a.query("ROLLBACK"); }
  // Linha gravada (sem os gatilhos, só para o down ver): recusa e não apaga nada.
  await a.query("SET session_replication_role = replica");
  await a.query("INSERT INTO proposta_fechamento_opcoes (empresa_id, proposta_id, conjunto_id, versao_id, ordem, nome) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1, 'Sintética')");
  try { await recusa(CONFIRMA + DOWN, /há opções gravadas; não apague histórico comercial/, "down com opção"); }
  finally { await a.query("DELETE FROM proposta_fechamento_opcoes"); await a.query("SET session_replication_role = origin"); }
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_186");
});

/** Commits reais em duas conexões: apaga o que gravou (sem os gatilhos) e devolve o modelo sem a 186. */
test("186: rascunho já confirmado não é publicado pela metade; entrada, publicação e saída do mesmo conjunto não se cruzam; só READ COMMITTED", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  const f = await propostaDe(a), v1 = await f.versao(), v2 = await f.versao(), v3 = await f.versao(), v4 = await f.versao(), v5 = await f.versao();
  const de = (conjunto: string, versao: string, ordem: number, nome: string, recomendada: boolean) => [f.c.empresa, f.proposta, conjunto, versao, ordem, nome, recomendada];
  const estado = async (conjunto: string) => (await a.query<{ ordem: number; publicada: boolean }>("SELECT ordem::int AS ordem, publicada FROM proposta_fechamento_opcoes WHERE conjunto_id = $1::uuid ORDER BY ordem", [conjunto])).rows.map((r) => `${r.ordem}${r.publicada ? "p" : ""}`);
  const espera = async () => {
    const pid = (b as unknown as { processID: number }).processID;
    for (let i = 0; i < 200; i++) {
      if ((await a.query("SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid])).rowCount) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail("a segunda conexão não esperou a trava");
  };
  const par = async (conjunto: string, x: string, y: string) => {
    await a.query("BEGIN"); await a.query(OPCAO, de(conjunto, x, 1, "Essencial", false)); await a.query(OPCAO, de(conjunto, y, 2, "Completa", true)); await a.query("COMMIT");
  };
  try {
    const c1 = randomUUID();
    await par(c1, v1, v2);
    await a.query("BEGIN"); await publicarEm(a, v1);
    await assert.rejects(a.query("COMMIT"), /publicadas todas juntas/);
    assert.deepEqual(await estado(c1), ["1", "2"], "nada publicado");

    // Visão antiga: recusada na hora, antes e depois de a outra conexão publicar.
    await b.query("BEGIN ISOLATION LEVEL REPEATABLE READ"); await b.query("SELECT 1 FROM proposta_fechamento_opcoes");
    await a.query("BEGIN"); await publicarEm(a, v1); await publicarEm(a, v2); await a.query("COMMIT");
    await assert.rejects(b.query(OPCAO, de(c1, v3, 3, "Premium", false)), /READ COMMITTED/); await b.query("ROLLBACK");
    assert.deepEqual(await estado(c1), ["1p", "2p"]);

    // Entrada da terceira durante a publicação: espera e é recusada.
    const c2 = randomUUID();
    await par(c2, v3, v4);
    await a.query("BEGIN"); await publicarEm(a, v3); await publicarEm(a, v4);
    await b.query("BEGIN");
    const tardia = b.query(OPCAO, de(c2, v5, 3, "Premium", false)).then(() => null, (e: Error) => e);
    await espera(); await a.query("COMMIT");
    assert.match((await tardia)?.message ?? "passou", /conjunto já publicado/); await b.query("ROLLBACK");

    // Entrada da terceira durante a saída das duas (já conferida como vazia): espera e o COMMIT recusa a que sobraria.
    const c3 = randomUUID(), v6 = await f.versao(), v7 = await f.versao();
    await par(c3, v6, v7);
    await a.query("BEGIN"); await a.query("DELETE FROM proposta_fechamento_opcoes WHERE conjunto_id = $1::uuid", [c3]); await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await b.query("BEGIN");
    const sobra = b.query(OPCAO, de(c3, v5, 3, "Premium", false)).then(() => null, (e: Error) => e);
    await espera(); await a.query("COMMIT");
    assert.equal(await sobra, null);
    await assert.rejects(b.query("COMMIT"), /2 ou 3 opções da mesma proposta/);
    assert.deepEqual(await estado(c3), []);
  } finally {
    for (const c of [a, b]) await c.query("ROLLBACK");
    await a.query("SET session_replication_role = replica");
    await a.query("DELETE FROM proposta_fechamento_opcoes"); await a.query("DELETE FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid", [f.proposta]);
    await a.query("DELETE FROM propostas_fechamento WHERE id = $1::uuid", [f.proposta]);
    await a.query("SET session_replication_role = origin");
  }
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_186");
});
