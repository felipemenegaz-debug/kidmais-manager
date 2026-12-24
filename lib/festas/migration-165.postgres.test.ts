import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { validarAgora } from "../../scripts/integracao-importados-test-support.ts";
import { dominioFormalizacao, DO_CONTRATO, SITUACOES, type Festa } from "../../scripts/formalizacao-postgres-test-support.ts";
import { estruturaFesta019Sql } from "./estrutura-019.ts";

/**
 * 165 (ordem fixa das junções nas três funções da formalização) no PostgreSQL DESCARTÁVEL, sobre a 163 (sem a 164) e sobre a 164:
 * 1) ciclo: recusa corpo ou configuração divergente em cada uma das três, sobrecarga, estado parcial e reaplicar; só a configuração
 *    muda (mesmo corpo, OID, dono e privilégios), e o down repõe as definições anteriores byte a byte. Módulo Festa válido sempre;
 * 2) verificadores: todo check do inventário e do registro dá o mesmo resultado antes e depois da 165;
 * 3) planejamento, sem usar tempo: cada função é planejada com o limite 1, o valor da sessão volta ao sair, e a memória que o
 *    planejador gasta com cada corpo cai;
 * 4) equivalência: as três funções, kidmais019_ocupa e kidmais133_ocupacoes_escopo iguais linha a linha, com contratos reais.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (arquivo: string) => readFileSync(arquivo, "utf8");
const UP = ler("database/migrations/20261216_165_ordem_juncoes_formalizacao.sql");
const DOWN = ler("database/rollback/20261216_165_ordem_juncoes_formalizacao_down.sql");
const PRE = ler("database/checks/20261216_165_precheck.sql");
const POS = ler("database/checks/20261216_165_postcheck.sql");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs") as {
  MIGRATIONS: Record<string, unknown>; sqlEstado: (id: string) => string;
  lerEstado: (id: string, linha: Record<string, boolean>) => { situacao: string; divergencias?: string[] };
};
const CONFIRMA = "SET kidmais.rollback_165 = 'retirar-ordem-juncoes';";
const NOMES = ["kidmais019_formalizacao", "kidmais061_conferencia_historica", "kidmais124_papel_cliente"] as const;
const LIMITE = ";join_collapse_limit=1";
const semTransacao = (sql: string) => sql.replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");

type Funcoes = Awaited<ReturnType<typeof funcoes>>;
const definicao = (f: Funcoes, nome: string) => f.get(`${nome}(uuid,uuid)`)!.def;
/** CR isolado dentro de um literal de cada função: outra resposta, que um hash "sem CR" não vê. O de PAPEL_CLIENTE é o do parecer. */
const CR_EM_LITERAL: Array<readonly [string, (f: Funcoes) => string]> = NOMES.map((nome) => [`CR num literal de ${nome}`, (f) => {
  const def = definicao(f, nome), corpo = def.indexOf("$function$");
  const trocada = def.slice(0, corpo) + def.slice(corpo).replace(nome === "kidmais124_papel_cliente" ? /'(PAPEL)(_CLIENTE)'/ : /'([A-Z]+)([A-Z]_?[A-Z]*)'/, (_, x, y) => `'${x}\r${y}'`);
  assert.equal(trocada.length, def.length + 1, `${nome}: literal trocado`);
  return `${trocada};`;
}]);
/** Mesmo search_path, outra grafia no proconfig (SET ... FROM CURRENT): o pg_get_functiondef mostra igual. */
const GRAFIAS: Array<readonly [string, (f: Funcoes) => string]> = NOMES.map((nome) => [`grafia do search_path em ${nome}`, () =>
  `SELECT set_config('search_path', 'public,pg_catalog', true); ALTER FUNCTION public.${nome}(uuid,uuid) SET search_path FROM CURRENT;`]);

let a: Client;
test.before(async () => { if (opt()) a = await conectarDescartavel(); });
test.after(async () => { if (a) await encerrarDescartavel(a); });

const valida = async () => (await a.query<{ valida: boolean }>(estruturaFesta019Sql)).rows[0].valida;
/** Toda função do schema: definição inteira e, à parte, o resto do catálogo (OID, corpo, dono, privilégios) sem a configuração. */
const funcoes = async () => new Map((await a.query<{ nome: string; def: string; resto: string; config: string[] | null }>(`SELECT p.oid::regprocedure::text AS nome,
    pg_get_functiondef(p.oid) AS def, (to_jsonb(p) - 'proconfig')::text AS resto, p.proconfig AS config
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`)).rows.map(({ nome, ...x }) => [nome, x]));
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), re, rotulo);
  await a.query("ROLLBACK");
}
/** As sentinelas do registro lidas no banco, com `preparo` desfeito no fim. */
async function sentinelas(preparo = "", id = "165") {
  await a.query(`BEGIN; SET LOCAL search_path = public, pg_catalog; SET LOCAL quote_all_identifiers = off; ${preparo}`);
  try {
    const { situacao, divergencias } = gen.lerEstado(id, (await a.query<Record<string, boolean>>(gen.sqlEstado(id))).rows[0]);
    return { situacao, divergencias };
  } finally { await a.query("ROLLBACK"); }
}
const { emTx, aguardandoCliente, digital, papel, conferencia, direto, copiar, analisar, fotografarOcupacao } = dominioFormalizacao(() => a);

test("165: ciclo — recusas função a função, só a configuração das três muda, down repõe byte a byte e reaplica; módulo Festa sempre válido", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await funcoes();
  assert.equal(await valida(), true, "antes");
  assert.deepEqual(NOMES.map((n) => antes.get(`${n}(uuid,uuid)`)!.config), NOMES.map(() => ["search_path=public, pg_catalog"]));
  assert.deepEqual(await sentinelas(), { situacao: "ausente", divergencias: undefined });
  await recusa(POS, /165: configuração divergente da função kidmais019_formalizacao/, "postcheck sem a 165");

  for (const nome of NOMES) {
    const f = `public.${nome}(uuid,uuid)`;
    for (const [rotulo, preparo] of [
      ["corpo trocado", `CREATE OR REPLACE FUNCTION public.${nome}(cid uuid, vid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS 'SELECT false'`],
      ["configuração a mais", `ALTER FUNCTION ${f} SET work_mem = '8MB'`],
      ["outro limite", `ALTER FUNCTION ${f} SET join_collapse_limit = 2`],
      ["search_path trocado", `ALTER FUNCTION ${f} SET search_path = public`],
      ["sem configuração", `ALTER FUNCTION ${f} RESET ALL`],
      ["volatilidade trocada", `ALTER FUNCTION ${f} VOLATILE`],
      ["SECURITY DEFINER", `ALTER FUNCTION ${f} SECURITY DEFINER`],
      ["ausente", `ALTER FUNCTION ${f} RENAME TO ${nome}_x`],
    ]) {
      for (const sql of [PRE, semTransacao(UP)]) await recusa(`BEGIN; ${preparo}; ${sql}`, new RegExp(`165: definição divergente ou ausente da função ${nome}\\(uuid,uuid\\)`), `${nome}: ${rotulo}`);
      assert.equal((await sentinelas(`${preparo};`)).situacao, "parcial", `${nome}: ${rotulo} não fica pronta para aplicar`);
    }
    // Só uma das três já trocada (estado parcial): nem precheck nem migration seguem, e as sentinelas acusam.
    const uma = `ALTER FUNCTION ${f} SET join_collapse_limit = 1;`;
    for (const sql of [PRE, semTransacao(UP)]) await recusa(`BEGIN; ${uma} ${sql}`, new RegExp(`165: já aplicada \\(a função ${nome}`), `${nome}: só ela trocada`);
    assert.equal((await sentinelas(uma)).situacao, "parcial");
    const sobrecarga = `CREATE FUNCTION public.${nome}(t text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';`;
    for (const sql of [PRE, semTransacao(UP)]) await recusa(`BEGIN; ${sobrecarga} ${sql}`, new RegExp(`165: ${nome} com sobrecarga`), `${nome}: sobrecarga`);
    assert.deepEqual(await sentinelas(sobrecarga), { situacao: "parcial", divergencias: [`sobra sobrecarga de ${nome}`] });
  }
  for (const [rotulo, preparo, re] of [...CR_EM_LITERAL.map((x) => [...x, /165: definição divergente ou ausente da função/] as const), ...GRAFIAS.map((x) => [...x, /165: configuração divergente da função/] as const)]) {
    for (const sql of [PRE, semTransacao(UP)]) await recusa(`BEGIN; ${preparo(antes)} ${sql}`, re, `entrada: ${rotulo}`);
    assert.equal((await sentinelas(preparo(antes))).situacao, "parcial", `sentinelas de origem: ${rotulo}`);
    await recusa(`BEGIN; ${preparo(antes)} ${CONFIRMA} ${semTransacao(DOWN)}`, /165 rollback: REVISAR — as três/, `down: ${rotulo}`);
  }
  // A conferência antes do COMMIT: algo que mexa nas funções no meio da migration faz a própria migration recusar, não o postcheck.
  await recusa(`BEGIN; CREATE FUNCTION public.intruso_165() RETURNS event_trigger LANGUAGE plpgsql AS $i$ BEGIN
      IF coalesce(current_setting('kidmais.intruso_165', true), '') = '' AND (SELECT proconfig[2] FROM pg_proc WHERE proname = '${NOMES[2]}') IS NOT NULL THEN
        PERFORM set_config('kidmais.intruso_165', 'feito', true); ALTER FUNCTION public.${NOMES[0]}(uuid,uuid) SET work_mem = '8MB';
      END IF; END $i$;
    CREATE EVENT TRIGGER intruso_165 ON ddl_command_end WHEN TAG IN ('ALTER FUNCTION') EXECUTE FUNCTION public.intruso_165(); ${semTransacao(UP)}`,
    /165: a definição final da função kidmais019_formalizacao\(uuid,uuid\) não é a esperada; nada foi aplicado/, "saída da migration");
  assert.deepEqual(await funcoes(), antes, "as recusas não alteram nada");

  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  const depois = await funcoes();
  assert.deepEqual([...depois.keys()], [...antes.keys()], "nenhuma função criada nem removida");
  assert.deepEqual([...depois].filter(([nome, x]) => antes.get(nome)!.def !== x.def).map(([nome]) => nome), NOMES.map((n) => `${n}(uuid,uuid)`));
  for (const [nome, x] of depois) assert.equal(x.resto, antes.get(nome)!.resto, `${nome}: corpo, OID, dono e privilégios iguais`);
  for (const nome of NOMES) {
    const x = depois.get(`${nome}(uuid,uuid)`)!, de = antes.get(`${nome}(uuid,uuid)`)!;
    assert.deepEqual(x.config, ["search_path=public, pg_catalog", "join_collapse_limit=1"]);
    assert.equal(x.def.replace("\n SET join_collapse_limit TO '1'", ""), de.def, `${nome}: a definição só ganha a linha da configuração`);
  }
  assert.equal(await valida(), true, "depois: o módulo Festa continua válido, sem portão de deploy");
  assert.deepEqual(await sentinelas(), { situacao: "presente", divergencias: undefined });
  await recusa(PRE, /165: já aplicada/, "precheck repetido");
  await recusa(UP, /165: já aplicada/, "reaplicar");
  for (const nome of NOMES) {
    const f = `public.${nome}(uuid,uuid)`;
    await recusa(`BEGIN; CREATE OR REPLACE FUNCTION public.${nome}(cid uuid, vid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog SET join_collapse_limit = 1 AS 'SELECT false'; ${POS}`,
      new RegExp(`165: corpo divergente ou função ausente: ${nome}`), `postcheck: ${nome} com outro corpo`);
    await recusa(`BEGIN; ALTER FUNCTION ${f} SET work_mem = '8MB'; ${POS}`, new RegExp(`165: configuração divergente da função ${nome}`), `postcheck: ${nome} com configuração a mais`);
    await recusa(`BEGIN; ALTER FUNCTION ${f} VOLATILE; ${POS}`, new RegExp(`165: definição divergente da função ${nome}`), `postcheck: ${nome} com outro atributo`);
    await recusa(`BEGIN; CREATE FUNCTION public.${nome}(t text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false'; ${POS}`, new RegExp(`165: ${nome} com sobrecarga`), `postcheck: ${nome} com sobrecarga`);
    await recusa(`BEGIN; ALTER FUNCTION ${f} RESET join_collapse_limit; ${CONFIRMA} ${semTransacao(DOWN)}`, /165 rollback: REVISAR/, `down com ${nome} já sem o limite`);
    await recusa(`BEGIN; ALTER FUNCTION ${f} VOLATILE; ${CONFIRMA} ${semTransacao(DOWN)}`, /165 rollback: REVISAR/, `down com ${nome} derivada`);
  }

  for (const [rotulo, preparo] of [...CR_EM_LITERAL, ...GRAFIAS]) {
    await recusa(`BEGIN; ${preparo(depois)} ${POS}`, /165: (?:corpo|configuração) divergente/, `postcheck: ${rotulo}`);
    assert.equal((await sentinelas(preparo(depois))).situacao, "parcial", `sentinelas de destino: ${rotulo}`);
    await recusa(`BEGIN; ${preparo(depois)} ${CONFIRMA} ${semTransacao(DOWN)}`, /165 rollback: REVISAR — as três/, `down: ${rotulo}`);
  }
  // Sobrecarga surgida depois da aplicação: o down recusa e as três configurações ficam.
  for (const nome of NOMES) {
    const sobrecarga = `public.${nome}(text)`;
    await a.query(`CREATE FUNCTION public.${nome}(t text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false'`);
    try {
      await recusa(CONFIRMA + DOWN, /165 rollback: REVISAR — há sobrecarga/, `down: sobrecarga de ${nome}`);
      const agora = await funcoes();
      for (const n of NOMES) assert.deepEqual(agora.get(`${n}(uuid,uuid)`), depois.get(`${n}(uuid,uuid)`), `${n} intacta`);
    } finally { await a.query(`DROP FUNCTION ${sobrecarga}`); }
  }

  await a.query("RESET kidmais.rollback_165");
  await recusa(DOWN, /165 rollback: confirme/, "down sem a confirmação");
  assert.deepEqual(await funcoes(), depois, "as recusas do postcheck e do down não alteram nada");
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await funcoes(), antes, "o down repõe as três definições byte a byte");
  assert.equal(await valida(), true, "após o down");
  assert.deepEqual(await sentinelas(), { situacao: "ausente", divergencias: undefined });
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await funcoes(), antes, "down repetido: nada a desfazer");
  await recusa(`BEGIN; CREATE FUNCTION public.${NOMES[0]}(t text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false'; ${CONFIRMA} ${semTransacao(DOWN)}`, /165 rollback: REVISAR — há sobrecarga/, "nem o down sem nada a desfazer passa com sobrecarga");
  // Só a quebra de linha muda (arquivo aplicado com CRLF): mesmo código, e todas as etapas aceitam.
  await a.query("BEGIN");
  for (const n of NOMES) await a.query(antes.get(`${n}(uuid,uuid)`)!.def.replace(/\r?\n/g, "\r\n"));
  for (const sql of [PRE, UP, POS, CONFIRMA + DOWN, PRE]) await a.query(semTransacao(sql));
  await a.query("ROLLBACK");
  await a.query("RESET kidmais.rollback_165");
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await funcoes(), depois, "up/down/up: idêntico");
  await a.query(CONFIRMA + DOWN); // os testes seguintes partem das definições anteriores
});

test("165: nenhum verificador existente muda de resultado (checks do inventário, checks por objeto e sentinelas do registro)", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const arquivos = [...readdirSync("database/checks").map((f) => `database/checks/${f}`), ...readdirSync("database/checks/objetos").map((f) => `database/checks/objetos/${f}`)]
    .filter((f) => f.endsWith(".sql") && !f.includes("_165_")).sort();
  const resultado = async (sql: string) => {
    await a.query("BEGIN");
    try {
      const r = await a.query(sql.replace(/^(?:BEGIN(?: [^;\n]*)?|COMMIT|ROLLBACK);\s*$/gm, ""));
      return JSON.stringify([r].flat().map((x) => x.rows));
    } catch (erro) { return `recusa: ${(erro as Error).message}`; } finally { await a.query("ROLLBACK"); }
  };
  const ids = Object.keys(gen.MIGRATIONS).filter((id) => id !== "165");
  const medir = async () => {
    const r: Record<string, unknown> = {};
    for (const f of arquivos) r[f] = await resultado(ler(f));
    for (const id of ids) r[`estado ${id}`] = await sentinelas("", id);
    return r;
  };
  const antes = await medir();
  await a.query(UP);
  try {
    const depois = await medir();
    // Os retratos da 098 e da 108 fotografam o catálogo inteiro, configuração inclusive. São só dos aplicadores daquelas fases (cadeia
    // até a 106, já divergentes nestas funções desde a 124), fora do registro: aqui, a única diferença é a configuração da 165.
    for (const f of arquivos.filter((x) => /_(?:098|108)_retrato\.sql$/.test(x))) {
      const novo = String(depois[f]);
      assert.equal(novo.split(LIMITE).length - 1, f.includes("_098_") ? 3 : 2, f);
      depois[f] = novo.replaceAll(LIMITE, "");
    }
    assert.deepEqual(depois, antes);
  } finally { await a.query(CONFIRMA + DOWN); }
  // A comparação não é vazia: os que leem estas três funções passam de verdade.
  for (const id of ["163", "124"]) assert.doesNotMatch(String(antes[arquivos.find((f) => f.includes(`_${id}_postcheck`))!]), /^recusa/, id);
  assert.deepEqual(antes["estado 163"], { situacao: "presente", divergencias: undefined });
  t.diagnostic(`${arquivos.length} checks (${Object.values(antes).filter((x) => typeof x === "string" && !x.startsWith("recusa")).length} passam nas duas pontas) e ${ids.length} estados do registro iguais`);
});

type Plano = { "Relation Name"?: string; Plans?: Plano[] };
type Explicado = { "Query Text": string; Settings?: Record<string, string>; Plan: Plano };
test("165: cada função é planejada com o limite 1, a sessão recupera o valor dela e o planejador gasta bem menos memória", { skip: !opt(), timeout: 120_000 }, async (t) => {
  const UUID = "00000000-0000-4000-8000-000000000165";
  const limite = async () => (await a.query<{ v: string }>("SELECT current_setting('join_collapse_limit') AS v")).rows[0].v;
  // 1) auto_explain mostra o plano de cada comando, inclusive os de dentro das funções, com as configurações fora do padrão.
  const avisos: string[] = [];
  const ouvir = (n: { message?: string }) => { if (n.message?.includes("plan:")) avisos.push(n.message); };
  a.on("notice", ouvir);
  await a.query("BEGIN");
  try {
    await a.query(`LOAD 'auto_explain'; SET LOCAL auto_explain.log_min_duration = 0; SET LOCAL auto_explain.log_nested_statements = on; SET LOCAL auto_explain.log_settings = on;
      SET LOCAL auto_explain.log_format = json; SET LOCAL auto_explain.log_level = notice; SET LOCAL client_min_messages = notice; SET LOCAL join_collapse_limit = 5`);
    const dentro = async (nome: string) => {
      avisos.length = 0;
      await a.query(`SELECT public.${nome}($1::uuid, $1::uuid)`, [UUID]);
      const r = avisos.map((x) => JSON.parse(x.slice(x.indexOf("{"))) as Explicado).filter((x) => /^\s*SELECT EXISTS/.test(x["Query Text"]));
      return r.map((x) => x.Settings?.join_collapse_limit);
    };
    // A formalização chama as outras duas: três planos de dentro; as demais, um.
    const planos = { kidmais019_formalizacao: 3, kidmais061_conferencia_historica: 1, kidmais124_papel_cliente: 1 };
    for (const nome of NOMES) assert.deepEqual(await dentro(nome), Array(planos[nome]).fill("5"), `${nome} antes: o valor da sessão`);
    await a.query(semTransacao(UP));
    for (const nome of NOMES) {
      assert.deepEqual(await dentro(nome), Array(planos[nome]).fill("1"), `${nome} depois: 1 dentro da função`);
      assert.equal(await limite(), "5", `${nome}: a sessão volta ao valor dela`);
    }
    // Também quando a chamada falha no meio.
    await a.query("SAVEPOINT falha; ALTER TABLE contrato_importacoes RENAME TO contrato_importacoes_x");
    await assert.rejects(a.query("SELECT kidmais061_conferencia_historica($1::uuid, $1::uuid)", [UUID]), /contrato_importacoes/);
    await a.query("ROLLBACK TO SAVEPOINT falha");
    assert.equal(await limite(), "5", "após falha dentro da função");
  } finally { await a.query("ROLLBACK"); a.off("notice", ouvir); }

  // 2) Trabalho de planejar: memória do planejador (EXPLAIN MEMORY) para cada corpo, com os dois limites. Não depende da máquina.
  const memoria = async (nome: string, valor: number) => {
    const corpo = (await a.query<{ s: string }>("SELECT prosrc AS s FROM pg_proc WHERE oid = to_regprocedure($1)", [`public.${nome}(uuid,uuid)`])).rows[0].s.replace(/\b[cv]id\b/g, `'${UUID}'::uuid`);
    await a.query(`BEGIN; SET LOCAL search_path = public, pg_catalog; SET LOCAL join_collapse_limit = ${valor}`);
    try {
      await a.query(`EXPLAIN ${corpo}`); // o catálogo entra no cache da sessão
      return Number((await a.query(`EXPLAIN (MEMORY, FORMAT JSON) ${corpo}`)).rows[0]["QUERY PLAN"][0].Planning["Memory Used"]);
    } finally { await a.query("ROLLBACK"); }
  };
  const kB: Record<string, { livre: number; fixa: number }> = {};
  for (const n of NOMES) kB[n] = { livre: await memoria(n, 8), fixa: await memoria(n, 1) };
  t.diagnostic(`memória do planejador em kB: ${JSON.stringify(kB)}`);
  for (const n of ["kidmais019_formalizacao", "kidmais124_papel_cliente"]) assert.ok(kB[n].fixa * 5 < kB[n].livre, `${n}: ${JSON.stringify(kB[n])}`);
  assert.ok(kB.kidmais061_conferencia_historica.fixa < kB.kidmais061_conferencia_historica.livre, "061 (5 tabelas): menos, em proporção menor");
});

test("165: equivalência com contratos reais — as três funções, a ocupação e kidmais133_ocupacoes_escopo iguais, linha a linha, antes e depois", { skip: !opt(), timeout: 600_000 }, async (t) => {
  await emTx(async () => {
    const festas: Record<string, Festa> = { digital: await digital(), papel: await papel(), conferencia: await conferencia(), semAssinatura: (await aguardandoCliente()).festa };
    await validarAgora(a);
    const [semContrato] = await copiar(festas.semAssinatura, 1, false);
    const [semVigente] = await copiar(festas.semAssinatura, 1, true);
    await direto(() => a.query("UPDATE contrato_fluxos SET versao_vigente_id = NULL WHERE contrato_id = (SELECT id FROM contratos WHERE fechamento_id = $1::uuid)", [semVigente]));
    const todas = [...Object.values(festas).map((f) => f.fechamento), semContrato, semVigente];
    const empresas = [null, ...new Set(Object.values(festas).map((f) => f.empresa))];
    /** As três funções para todo par contrato × versão do banco (inclusive o par trocado), mais nulo e inexistente nos dois lados. */
    type Linha = { cid: string | null; vid: string | null; f: boolean | null; h: boolean | null; p: boolean | null };
    const pares = async () => (await a.query<Linha>(`WITH c AS (SELECT id FROM contratos UNION ALL VALUES (NULL::uuid), ('00000000-0000-4000-8000-000000000165'::uuid)),
        v AS (SELECT id FROM contrato_versoes UNION ALL VALUES (NULL::uuid), ('00000000-0000-4000-8000-000000000165'::uuid))
      SELECT c.id::text AS cid, v.id::text AS vid, kidmais019_formalizacao(c.id, v.id) AS f, kidmais061_conferencia_historica(c.id, v.id) AS h, kidmais124_papel_cliente(c.id, v.id) AS p
        FROM c CROSS JOIN v ORDER BY 1 NULLS FIRST, 2 NULLS FIRST`)).rows.map((x) => ({ ...x }));
    // Uma condição quebrada por vez, em todos os contratos: cada uma derruba ao menos um dos caminhos da formalização.
    const QUEBRAS: Record<string, string> = {
      "pdf da assinatura": "UPDATE contrato_assinaturas SET pdf_hash = repeat('0', 64)",
      "retrato do documento": "UPDATE contrato_documentos SET snapshot_hash = repeat('0', 64)",
      "pdf da versão": "UPDATE contrato_versoes SET documento_pdf_hash = repeat('0', 64)",
      "documento revisado trocado": "UPDATE contrato_edicoes SET documento_revisado_id = gen_random_uuid() WHERE documento_revisado_id IS NOT NULL",
      "versão vigente trocada": "UPDATE contrato_fluxos SET versao_vigente_id = NULL",
      "sem assinatura do cliente": "DELETE FROM contrato_assinaturas WHERE parte = 'CLIENTE'",
      "sem prova em papel": "DELETE FROM contrato_assinaturas_papel",
      "sem importação": "DELETE FROM contrato_importacoes",
    };
    const fotografia = async () => {
      const r = await fotografarOcupacao(todas, empresas, pares);
      for (const [nome, sql] of Object.entries(QUEBRAS)) {
        await a.query("SAVEPOINT quebra");
        await direto(() => a.query(sql));
        r[`quebra ${nome}`] = await pares();
        await a.query("ROLLBACK TO SAVEPOINT quebra");
      }
      return r;
    };
    await analisar();
    const antes = await fotografia();
    await a.query(semTransacao(UP));
    const depois = await fotografia();
    assert.deepEqual(depois, antes, "nenhum resultado muda");

    // A comparação não é vazia: cada caminho responde só pelo contrato dele.
    const de = (chave: string, f: Festa) => { const x = (depois[chave] as Linha[]).find((l) => l.cid === f.contrato && l.vid === f.versao)!; return [x.f, x.h, x.p]; };
    const caminhos = (chave: string) => Object.fromEntries(Object.entries(festas).map(([n, f]) => [n, de(chave, f)]));
    const REAL = { digital: [true, false, false], papel: [true, false, true], conferencia: [true, true, false], semAssinatura: [false, false, false] };
    const NAO = [false, false, false];
    assert.deepEqual(caminhos("real/real extra"), REAL);
    assert.equal((depois["real/real extra"] as Linha[]).filter((x) => x.f).length, 3, "nenhum par trocado, nulo ou inexistente formaliza");
    assert.deepEqual(caminhos("real/CANCELADO extra"), { digital: NAO, papel: NAO, conferencia: NAO, semAssinatura: NAO });
    assert.deepEqual(caminhos("CONFIRMADO/real extra"), REAL, "a situação do fechamento não entra na formalização");
    assert.deepEqual(caminhos("quebra pdf da assinatura"), { ...REAL, digital: NAO, papel: NAO });
    assert.deepEqual(caminhos("quebra versão vigente trocada"), { digital: NAO, papel: NAO, conferencia: NAO, semAssinatura: NAO });
    assert.deepEqual(caminhos("quebra sem assinatura do cliente"), { ...REAL, digital: NAO });
    assert.deepEqual(caminhos("quebra sem prova em papel"), { ...REAL, papel: NAO });
    assert.deepEqual(caminhos("quebra sem importação"), { ...REAL, conferencia: NAO });
    const ocupacao = new Map((depois["CONTRATO_ASSINADO/real ocupa"] as Array<{ id: string; o: boolean }>).map((x) => [x.id, x.o]));
    assert.deepEqual(todas.map((f) => ocupacao.get(f)), [true, true, true, false, false, false]);
    assert.deepEqual([depois.nula, depois.inexistente], [false, false]);
    const linhas = Object.entries(depois).filter(([k]) => k.includes(" escopo ")).reduce((n, [, v]) => n + (v as string[]).length, 0);
    assert.ok(linhas > 0);
    const comparados = Object.entries(depois).filter(([k]) => / extra$|^quebra /.test(k)).reduce((n, [, v]) => n + (v as Linha[]).length, 0);
    t.diagnostic(`${SITUACOES.length * DO_CONTRATO.length} combinações e ${Object.keys(QUEBRAS).length} condições quebradas, ${comparados} pares contrato × versão nas três funções, ${linhas} linhas de kidmais133_ocupacoes_escopo`);
  });
});
