import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { validarAgora } from "../../scripts/integracao-importados-test-support.ts";
import { dominioFormalizacao, DO_CONTRATO, SITUACOES, type Festa } from "../../scripts/formalizacao-postgres-test-support.ts";
import { estruturaFesta019Sql } from "./estrutura-019.ts";

/**
 * 163 (ocupação por festa) no PostgreSQL DESCARTÁVEL, sobre a 160 (sem a 161 e a 162, como em production) e sobre a 162:
 * 1) ciclo: recusa sem o portão, com corpo divergente, com outra função da Festa fora do conjunto 124 e ao reaplicar; só o corpo de
 *    kidmais019_ocupa muda (mesmo OID, atributos, dono e privilégios) e o down repõe o da 019. O módulo Festa deste código vale
 *    antes, depois e após o down; o de um build SEM o conjunto 163 não vale depois (a razão do portão de deploy);
 * 2) custo: chamadas de kidmais019_formalizacao por festa. No corpo da 019 crescem com o sistema; no da 163, só o contrato da festa;
 * 3) equivalência: contratos reais (assinatura digital, em papel e conferência histórica, pelos serviços), em todas as situações de
 *    fechamento e de contrato, com a ocupação e kidmais133_ocupacoes_escopo iguais linha a linha antes e depois.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const UP = readFileSync("database/migrations/20261216_163_ocupa_por_festa.sql", "utf8");
const DOWN = readFileSync("database/rollback/20261216_163_ocupa_por_festa_down.sql", "utf8");
const PRE = readFileSync("database/checks/20261216_163_precheck.sql", "utf8");
const POS = readFileSync("database/checks/20261216_163_postcheck.sql", "utf8");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs") as {
  sqlEstado: (id: string) => string; lerEstado: (id: string, linha: Record<string, boolean>) => { situacao: string; divergencias?: string[] };
};
const PORTAO = "SET kidmais.portao_163 = 'codigo-com-conjunto-163-live'";
const CONFIRMA = "SET kidmais.rollback_163 = 'repor-ocupa-019';";
const semTransacao = (sql: string) => sql.replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
/** O verificador como um build anterior o tem: a lista de conjuntos sem o 163. */
const FESTA_SEM_163 = estruturaFesta019Sql.replace(/,\n\('163',[^)\n]*\)/g, "");

let a: Client;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  await a.query(PORTAO);
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

const valida = async (sql = estruturaFesta019Sql) => (await a.query<{ valida: boolean }>(sql)).rows[0].valida;
/** Toda função do schema, com OID, definição inteira, dono e privilégios. */
const funcoes = async () => new Map((await a.query<{ nome: string; x: string }>(`SELECT p.oid::regprocedure::text AS nome,
    concat_ws('|', p.oid, p.proowner, p.proacl, p.procost, p.proparallel, replace(pg_get_functiondef(p.oid), chr(13), '')) AS x
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`)).rows.map((r) => [r.nome, r.x]));
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), re, rotulo);
  await a.query("ROLLBACK");
}
/** As sentinelas do registro lidas no banco, com `preparo` desfeito no fim. */
async function sentinelas(preparo = "") {
  await a.query(`BEGIN; SET LOCAL search_path = public, pg_catalog; SET LOCAL quote_all_identifiers = off; ${preparo}`);
  try {
    const linha = (await a.query<Record<string, boolean>>(gen.sqlEstado("163"))).rows[0];
    const { situacao, divergencias } = gen.lerEstado("163", linha);
    return { linha, situacao, divergencias };
  } finally { await a.query("ROLLBACK"); }
}
const { emTx, aguardandoCliente, digital, papel, conferencia, direto, copiar, analisar, ocupa, fotografarOcupacao } = dominioFormalizacao(() => a);

test("163: ciclo — portão, recusas, só o corpo da ocupação muda, down repõe o da 019 e reaplica; módulo Festa válido antes e depois", { skip: !opt(), timeout: 300_000 }, async () => {
  assert.notEqual(FESTA_SEM_163, estruturaFesta019Sql);
  assert.doesNotMatch(FESTA_SEM_163, /'163'/);
  const da019 = await funcoes();
  assert.deepEqual([await valida(), await valida(FESTA_SEM_163)], [true, true], "antes: conjunto 124 nos dois builds");
  await recusa(POS, /163: definição divergente/, "postcheck sem a 163");

  await a.query("RESET kidmais.portao_163");
  await recusa(UP, /163: portão de deploy não declarado/, "sem o portão");
  await a.query("SET kidmais.portao_163 = 'outro'");
  await recusa(UP, /163: portão de deploy não declarado/, "portão com outro valor");
  await a.query(PORTAO);
  // Corpo de origem divergente (mesmo só num atributo) ou ausente; e outra função da Festa fora do conjunto 124 (só o precheck).
  for (const [rotulo, preparo] of [
    ["corpo trocado", "CREATE OR REPLACE FUNCTION public.kidmais019_ocupa(fid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS 'SELECT false'"],
    ["volatilidade trocada", "ALTER FUNCTION public.kidmais019_ocupa(uuid) VOLATILE"],
    ["ausente", "ALTER FUNCTION public.kidmais019_ocupa(uuid) RENAME TO kidmais019_ocupa_x"],
  ]) for (const sql of [PRE, semTransacao(UP)]) await recusa(`BEGIN; ${preparo}; ${sql}`, /163: definição divergente ou ausente da função kidmais019_ocupa/, rotulo);
  await recusa(`BEGIN; CREATE OR REPLACE FUNCTION public.kidmais019_formalizacao(cid uuid, vid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS 'SELECT false'; ${PRE}`,
    /163 requer o conjunto 124 do módulo Festa: .*kidmais019_formalizacao/, "outra função da Festa divergente");
  // O corpo da 124 só numa sobrecarga (três argumentos), com a de dois, que a ocupação chama, divergente.
  await recusa(`BEGIN; DO $x$ BEGIN EXECUTE replace(pg_get_functiondef('public.kidmais019_formalizacao(uuid,uuid)'::regprocedure), 'vid uuid)', 'vid uuid, extra uuid)'); END $x$;
    DO $x$ BEGIN ASSERT (SELECT count(DISTINCT prosrc) = 1 AND count(*) = 2 FROM pg_proc WHERE proname = 'kidmais019_formalizacao'), 'sobrecarga sem o corpo da 124'; END $x$;
    CREATE OR REPLACE FUNCTION public.kidmais019_formalizacao(cid uuid, vid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS 'SELECT false'; ${PRE}`,
    /163 requer o conjunto 124 do módulo Festa: .*kidmais019_formalizacao\(uuid,uuid\)/, "corpo da 124 só na sobrecarga");
  await recusa(`BEGIN; ALTER FUNCTION public.kidmais019_formalizacao(uuid,uuid) SECURITY DEFINER; ${PRE}`,
    /163 requer o conjunto 124 do módulo Festa: .*kidmais019_formalizacao/, "SECURITY DEFINER");
  // Sobrecarga de verdade ao lado da (uuid) correta: o postcheck a recusaria, então o precheck e as sentinelas também recusam.
  const SOBRECARGA = "CREATE FUNCTION public.kidmais019_ocupa(t text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';";
  const SOBRA = ["sobra sobrecarga de kidmais019_ocupa"];
  await recusa(`BEGIN; ${SOBRECARGA} ${PRE}`, /163: kidmais019_ocupa com sobrecarga/, "precheck com sobrecarga");
  assert.deepEqual(await sentinelas(), { linha: { c0: false, p0: false, o0: true }, situacao: "ausente", divergencias: undefined });
  assert.deepEqual(await sentinelas(SOBRECARGA), { linha: { c0: false, p0: true, o0: true }, situacao: "parcial", divergencias: SOBRA });
  assert.deepEqual(await funcoes(), da019, "as recusas não alteram nada");

  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  const da163 = await funcoes();
  assert.deepEqual([...da163.keys()], [...da019.keys()], "nenhuma função criada nem removida");
  assert.deepEqual([...da163].filter(([nome, x]) => da019.get(nome) !== x).map(([nome]) => nome), ["kidmais019_ocupa(uuid)"]);
  assert.equal(da163.get("kidmais019_ocupa(uuid)"), da019.get("kidmais019_ocupa(uuid)")!.replace(/c\.fechamento_id=f\.id/g, "c.fechamento_id=fid"), "só as duas comparações mudam: OID, atributos, dono e privilégios iguais");
  assert.deepEqual([await valida(), await valida(FESTA_SEM_163)], [true, false], "depois: só o build com o conjunto 163 continua válido");
  assert.deepEqual(await sentinelas(), { linha: { c0: true, p0: false, o0: false }, situacao: "presente", divergencias: undefined });
  assert.deepEqual(await sentinelas(SOBRECARGA), { linha: { c0: true, p0: true, o0: false }, situacao: "parcial", divergencias: SOBRA });
  await recusa(`BEGIN; ${SOBRECARGA} ${POS}`, /163: kidmais019_ocupa com sobrecarga/, "postcheck com sobrecarga");
  await recusa(PRE, /163: já aplicada/, "precheck repetido");
  await recusa(UP, /163: já aplicada/, "reaplicar");
  // Nunca mistura: o corpo da 163 com a formalização da 061 não é conjunto nenhum.
  await a.query("BEGIN");
  const m061 = readFileSync("database/migrations/20261002_061_contratos_importados_integracao.sql", "utf8");
  const formalizacao061 = m061.match(/CREATE OR REPLACE FUNCTION public\.kidmais019_formalizacao[\s\S]*?\$\$[\s\S]*?\$\$;/)![0];
  await a.query(formalizacao061);
  assert.equal(await valida(), false, "163 com a formalização da 061 recusa");
  await a.query("ROLLBACK");

  await a.query("RESET kidmais.rollback_163");
  await recusa(DOWN, /163 rollback: confirme/, "down sem a confirmação");
  await recusa(`BEGIN; ALTER FUNCTION public.kidmais019_ocupa(uuid) VOLATILE; ${CONFIRMA} ${semTransacao(DOWN)}`, /163 rollback: REVISAR/, "down com deriva");
  assert.deepEqual(await funcoes(), da163, "as recusas do down não alteram nada");
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await funcoes(), da019, "o down repõe o corpo da 019");
  assert.deepEqual([await valida(), await valida(FESTA_SEM_163)], [true, true], "após o down: conjunto 124 nos dois builds");
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await funcoes(), da019, "down repetido: nada a desfazer");
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await funcoes(), da163, "up/down/up: idêntico");
  await a.query(CONFIRMA + DOWN); // os testes seguintes partem do corpo da 019
});

test("163: chamadas da formalização por festa — crescem com o sistema no corpo da 019; no da 163, só o contrato da própria festa", { skip: !opt(), timeout: 300_000 }, async (t) => {
  await emTx(async () => {
    await a.query("SET LOCAL track_functions = 'all'");
    const chamadas = async () => Number((await a.query<{ n: string }>("SELECT coalesce(sum(calls), 0)::text AS n FROM pg_stat_xact_user_functions WHERE funcname = 'kidmais019_formalizacao'")).rows[0].n);
    const custo = async (fid: string) => { const antes = await chamadas(); const o = await ocupa(fid); return { ocupa: o, chamadas: await chamadas() - antes }; };
    const sem = (await aguardandoCliente()).festa, assinada = await digital();
    const [semContrato] = await copiar(sem, 1, false);
    const contratos = async () => Number((await a.query<{ n: string }>("SELECT count(*)::text AS n FROM contratos c JOIN contrato_fluxos cf ON cf.contrato_id = c.id")).rows[0].n);
    const medir = async () => {
      await analisar();
      return { semAssinatura: await custo(sem.fechamento), assinada: await custo(assinada.fechamento), semContrato: await custo(semContrato) };
    };

    await copiar(sem, 30, true);
    const n1 = await contratos(), antes1 = await medir();
    await copiar(sem, 30, true);
    const n2 = await contratos(), antes2 = await medir();
    await a.query(semTransacao(UP));
    const depois2 = await medir();
    await copiar(sem, 60, true);
    const n3 = await contratos(), depois3 = await medir();
    t.diagnostic(JSON.stringify({ [`019 com ${n1} contratos`]: antes1, [`019 com ${n2} contratos`]: antes2, [`163 com ${n2} contratos`]: depois2, [`163 com ${n3} contratos`]: depois3 }));

    assert.equal(n2, n1 + 30);
    for (const [n, m] of [[n1, antes1], [n2, antes2]] as const) for (const [nome, x] of Object.entries(m)) assert.equal(x.chamadas, n, `019: ${nome} avalia os ${n} contratos do sistema`);
    for (const m of [depois2, depois3]) assert.deepEqual(m, { semAssinatura: { ocupa: false, chamadas: 1 }, assinada: { ocupa: true, chamadas: 1 }, semContrato: { ocupa: false, chamadas: 0 } });
  });
});

test("163: equivalência com contratos reais — ocupação e kidmais133_ocupacoes_escopo iguais, linha a linha, antes e depois", { skip: !opt(), timeout: 600_000 }, async (t) => {
  await emTx(async () => {
    const festas: Record<string, Festa> = { digital: await digital(), papel: await papel(), conferencia: await conferencia(), semAssinatura: (await aguardandoCliente()).festa };
    await validarAgora(a);
    const formal = async (f: Festa) => (await a.query<{ x: boolean }>("SELECT kidmais019_formalizacao($1::uuid, $2::uuid) AS x", [f.contrato, f.versao])).rows[0].x;
    for (const [nome, f] of Object.entries(festas)) assert.equal(await formal(f), nome !== "semAssinatura", `formalização real: ${nome}`);
    const [semContrato] = await copiar(festas.semAssinatura, 1, false);
    // Fluxo sem versão vigente: a formalização recebe nulo.
    const [semVigente] = await copiar(festas.semAssinatura, 1, true);
    await direto(() => a.query("UPDATE contrato_fluxos SET versao_vigente_id = NULL WHERE contrato_id = (SELECT id FROM contratos WHERE fechamento_id = $1::uuid)", [semVigente]));
    const todas = [...Object.values(festas).map((f) => f.fechamento), semContrato, semVigente];
    const empresas = [null, ...new Set(Object.values(festas).map((f) => f.empresa))];

    const fotografia = () => fotografarOcupacao(todas, empresas);
    await analisar();
    const antes = await fotografia();
    await a.query(semTransacao(UP));
    const depois = await fotografia();
    assert.deepEqual(depois, antes, "nenhum resultado muda");

    // A comparação não é vazia: o esperado de cada caso do domínio, já no corpo novo.
    const caso = (chave: string) => {
      const m = new Map((depois[`${chave} ocupa`] as Array<{ id: string; o: boolean }>).map((x) => [x.id, x.o]));
      return Object.fromEntries([...Object.entries(festas).map(([n, f]) => [n, m.get(f.fechamento)]), ["semContrato", m.get(semContrato)], ["semVigente", m.get(semVigente)]]);
    };
    const formais = { digital: true, papel: true, conferencia: true, semAssinatura: false, semContrato: false, semVigente: false };
    const nenhuma = Object.fromEntries(Object.keys(formais).map((n) => [n, false]));
    assert.deepEqual([depois.nula, depois.inexistente], [false, false]);
    assert.deepEqual(caso("CONTRATO_ASSINADO/real"), formais, "festa não confirmada: ocupa só com contrato formalizado");
    assert.deepEqual(caso("CONFIRMADO/real"), Object.fromEntries(Object.keys(formais).map((n) => [n, true])), "confirmada ocupa sempre");
    assert.deepEqual(caso("CONFIRMADO/CANCELADO"), { ...nenhuma, semContrato: true }, "contrato cancelado libera");
    assert.deepEqual(caso("CONTRATO_ASSINADO/CANCELADO"), nenhuma);
    assert.deepEqual(caso("CANCELADO/real"), nenhuma, "festa cancelada não ocupa");
    const linhas = Object.entries(depois).filter(([k]) => k.includes(" escopo ")).reduce((n, [, v]) => n + (v as string[]).length, 0);
    assert.ok(linhas > 0); assert.equal((depois["CONTRATO_ASSINADO/real escopo null"] as string[]).length, 3);
    t.diagnostic(`${SITUACOES.length * DO_CONTRATO.length} combinações, ${Object.keys(depois).length} fotografias comparadas, ${linhas} linhas de kidmais133_ocupacoes_escopo`);
  });
});
