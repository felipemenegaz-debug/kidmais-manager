import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { empresa } from "../marketing/harness-postgres.ts";

/**
 * 170 (recibo da equipe sugerida) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 166 (inventário até a 166, com a 169; a 166
 * chegou antes da 170 e é independente dela; nos nomes abaixo, "da169" é o catálogo de partida): precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado ou com recibo gravado recusa; o down confirmado
 * volta EXATAMENTE ao catálogo da 169 e o up seguinte reproduz o da 170. Só o CHECK de tipos muda (mesmo nome); nenhuma linha muda;
 * a única trava forte é em festa_equipe_eventos. O postcheck recusa a 170 alterada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261221_170_equipe_sugestao_aplicada.sql"), DOWN = ler("rollback/20261221_170_equipe_sugestao_aplicada_down.sql");
const PRE = ler("checks/20261221_170_precheck.sql"), POS = ler("checks/20261221_170_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_170 = 'remover-recibo-sugestao-vazio';";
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
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function linhas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "festa_vagas", "festa_designacoes", "festa_equipe_eventos", "equipe_regras"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
const diferenca = (x: string[], y: string[]) => x.filter((v) => !y.includes(v));

test("170: ciclo completo, só o CHECK de tipos muda (mesmo nome), recusas sem efeito; down volta à 169 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da169 = await catalogo();
  const antes = await linhas();
  await recusa(POS, /170: CHECK de tipos de festa_equipe_eventos divergente/, "postcheck antes da 170");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da170 = await catalogo();
  assert.deepEqual(await linhas(), antes, "a 170 não altera linhas");
  assert.deepEqual({ ...da170, restricoes: [] }, { ...da169, restricoes: [] }, "colunas, índices, funções e gatilhos iguais");
  const saiu = diferenca(da169.restricoes, da170.restricoes), entrou = diferenca(da170.restricoes, da169.restricoes);
  assert.equal(saiu.length, 1); assert.equal(entrou.length, 1);
  assert.match(saiu[0], /^festa_equipe_eventos\.kidmais167_eventos_tipo_check:/); assert.match(entrou[0], /^festa_equipe_eventos\.kidmais167_eventos_tipo_check:/);
  assert.equal(entrou[0], saiu[0].replace("'EQUIPE_ENCERRADA_FESTA_REMOVIDA'::text]", "'EQUIPE_ENCERRADA_FESTA_REMOVIDA'::text, 'SUGESTAO_APLICADA'::text]"));
  assert.match(entrou[0], /:true$/, "validado");
  await recusa(PRE, /170: CHECK de tipos de festa_equipe_eventos diferente do da 167/, "precheck repetido");
  await recusa(UP, /170 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_170/, "down sem confirmação");
  for (const chave of ["production:170", "staging:170"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 170/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da170);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da169, "down volta ao catálogo da 169");
  await recusa(CONFIRMA + DOWN, /170 rollback: a 170 não está aplicada/, "down repetido");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da170, "up de novo reproduz a 170");
});

test("170: só festa_equipe_eventos recebe trava forte durante a aplicação", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  const travas: Record<string, string[]> = {};
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string; m: string }>(`SELECT c.relname AS t, l.mode AS m FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace ORDER BY 1, 2`, [pidA]);
    for (const x of r.rows) (travas[x.t] ??= []).push(x.m);
  } finally {
    await a.query("ROLLBACK");
  }
  const forte = (t: string) => (travas[t] ?? []).filter((m) => m !== "AccessShareLock" && m !== "RowShareLock" && m !== "RowExclusiveLock");
  assert.deepEqual(Object.keys(travas).filter((t) => forte(t).length), ["festa_equipe_eventos"], JSON.stringify(travas));
  assert.ok(forte("festa_equipe_eventos").includes("AccessExclusiveLock"), JSON.stringify(travas));
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("170: postcheck recusa a 170 alterada; precheck e up recusam base sem a 167/169 ou com CHECK divergente", { skip: !opt(), timeout: 300_000 }, async () => {
  const TROCA = (lista: string) => `ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_tipo_check, ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (tipo IN (${lista}))`;
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_regras RENAME TO equipe_regras_x", /170 requer a 169/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.equipe_regras RENAME TO equipe_regras_x", /170 exige a 169/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vagas RENAME TO festa_vagas_x", /170 requer a 167/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vagas RENAME TO festa_vagas_x", /170 exige a 167/],
    [PRE, CONFIRMA + corpo(DOWN), TROCA("'PRESTADOR_CRIADO'"), /diferente do da 167/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE INDEX kidmais170_sobra_idx ON public.festa_vagas (id)", /170 já presente ou divergente/],
    [POS, "", TROCA("'PRESTADOR_CRIADO', 'SUGESTAO_APLICADA'"), /CHECK de tipos de festa_equipe_eventos divergente/],
    [POS, "", "ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_chave_uk", /restrições de festa_equipe_eventos divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais170_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /objeto kidmais170_\* inesperado/],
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

test("170: o tipo novo é aceito só com a 170; com recibo gravado ou tentativa ativa no registro o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const A = await empresa(a, "Buffet 170 sintético");
  const RECIBO = "INSERT INTO festa_equipe_eventos (empresa_id, tipo, usuario_id) VALUES ($1, 'SUGESTAO_APLICADA', $2)";
  await a.query("BEGIN");
  try {
    await a.query(RECIBO, [A, usuario]);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há recibos de equipe sugerida gravados/, "down com recibo");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(CONFIRMA + corpo(DOWN));
    await a.query("SAVEPOINT s");
    await assert.rejects(a.query(RECIBO, [A, usuario]), /kidmais167_eventos_tipo_check/, "sem a 170 o recibo é recusado");
    await a.query("ROLLBACK TO SAVEPOINT s");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '170', 'backup-sintetico-170', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  // r2 (P3-3 do Astra): CHECK divergente que só MENCIONA SUGESTAO_APLICADA (aqui, recusando o tipo) não é a 170; o down recusa sob
  // a trava da tabela e não troca a restrição divergente.
  const DOZE = "'PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA', 'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA'";
  for (const divergente of [`tipo IN (${DOZE}) AND tipo <> 'SUGESTAO_APLICADA'`, `tipo IN (${DOZE}, 'SUGESTAO_APLICADA', 'OUTRO_TIPO')`]) {
    await a.query("BEGIN");
    try {
      await a.query(`ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_tipo_check, ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (${divergente})`);
      await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /a 170 não está aplicada \(CHECK de tipos de festa_equipe_eventos fora da definição da 170\)/, `down com CHECK divergente: ${divergente.slice(-40)}`);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query("BEGIN");
  try {
    await a.query("ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_tipo_check");
    await a.query(`ALTER TABLE public.festa_equipe_eventos ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (tipo IN (${DOZE}, 'SUGESTAO_APLICADA')) NOT VALID`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /fora da definição da 170/, "down com o CHECK certo mas não validado");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});

// r2 (P2-5 do Astra): com a 170 presente, a conferência da 167 pelo registro (e pelo aplicador genérico) usa o postcheck da 167 com
// o hash das restrições de festa_equipe_eventos trocado pelo da 170; as demais provas da 167 continuam e detectam outra alteração.
// A 168 é PRÉ-EXISTENTE e fica de fora: ela muda restrições, índices e gatilhos de festa_designacoes e o postcheck histórico da 167
// já falha com ela (com ou sem a 170); para medir só a 170, a base aqui fica 167 + 169 + 170 (a 169 exige só a 167) e volta ao fim.
test("170: conferência da 167 com a 170 presente — registro e aplicador genérico passam pelo trecho vigente; outra mudança ainda reprova", { skip: !opt(), timeout: 300_000 }, async () => {
  const req = createRequire(import.meta.url);
  const gen = req("../../scripts/migration-generico-production.cjs");
  const reg = req("../../scripts/registro-migrations-banco.cjs");
  const raiz = process.cwd();
  const proprios = gen.carregar(raiz, "167");
  const pc167 = () => reg._teste.postcheckVigenteEmC(a, raiz, "167", proprios);
  const lerLinha = async (sql: string) => (await a.query(sql)).rows[0];
  const DOWN168 = "SET kidmais.rollback_168 = 'remover-convites-equipe-vazios';" + ler("rollback/20261218_168_equipe_convites_down.sql");
  const DOWN169 = "SET kidmais.rollback_169 = 'remover-regras-equipe-vazias';" + ler("rollback/20261219_169_equipe_regras_down.sql");
  const UP168 = ler("migrations/20261218_168_equipe_convites.sql"), UP169 = ler("migrations/20261219_169_equipe_regras.sql");
  await a.query(POS);
  const antes = await catalogo();
  // Base do modelo (168 presente): a 167 já reprova por festa_designacoes, que é da 168 (pré-existente, fora desta fatia).
  const com168 = await pc167();
  assert.equal(com168.aprovado, false);
  assert.match(String(com168.motivo), /festa_designacoes/);
  await a.query(CONFIRMA + DOWN); await a.query(DOWN169); await a.query(DOWN168); await a.query(UP169); await a.query(UP);
  try {
    await a.query(POS);
    const v = await gen.corposVigentes(lerLinha, raiz, "167");
    assert.equal(v.via, "170", "aplicador genérico: vigente pela 170");
    const r = await pc167();
    assert.equal(r.aprovado, true, JSON.stringify(r));
    assert.equal(r.vigente, "170", "registro: vigente pela 170");
    // Sem o trecho (postcheck histórico), a mesma base reprova só pelo CHECK trocado pela 170.
    await assert.rejects(a.query(proprios.postcheck), /restrições de festa_equipe_eventos divergentes/);
    // Outra mudança nas restrições de festa_equipe_eventos continua reprovando pelo trecho vigente.
    await a.query("ALTER TABLE public.festa_equipe_eventos ADD CONSTRAINT kidmais170_extra_check CHECK (tipo <> '')");
    try {
      const x = await pc167();
      assert.equal(x.aprovado, false);
      assert.match(String(x.motivo), /restrições de festa_equipe_eventos divergentes/);
    } finally { await a.query("ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais170_extra_check"); }
    // Sem a 170, a 167 volta ao postcheck histórico (sem via) e passa.
    await a.query(CONFIRMA + DOWN);
    const sem = await pc167();
    assert.equal(sem.aprovado, true, JSON.stringify(sem));
    assert.equal(sem.vigente, undefined);
    await a.query(UP);
  } finally {
    await a.query(CONFIRMA + DOWN); await a.query(DOWN169); await a.query(UP168); await a.query(UP169); await a.query(UP);
  }
  await a.query(POS);
  assert.deepEqual(await catalogo(), antes, "volta ao catálogo da 170 sobre o modelo");
});
