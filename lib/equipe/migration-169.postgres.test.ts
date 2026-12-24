import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { comercial, empresa } from "../marketing/harness-postgres.ts";

/**
 * 169 (regra de equipe por pacote) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 168: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com tentativa ativa ou com dados recusa;
 * o down confirmado volta ao catálogo da 168 (a extensão btree_gist fica) e o up seguinte reproduz o da 169. O postcheck recusa
 * a 169 alterada. Nenhuma linha antiga muda. As relações provam isolamento por empresa e faixas sem sobreposição, inclusive em
 * duas transações concorrentes.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261219_169_equipe_regras.sql"), DOWN = ler("rollback/20261219_169_equipe_regras_down.sql");
const PRE = ler("checks/20261219_169_precheck.sql"), POS = ler("checks/20261219_169_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_169 = 'remover-regras-equipe-vazias';";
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
  };
}
/** Sem a btree_gist, que fica depois do down (não guarda dado): o catálogo do schema volta ao da 168. */
const semExtensao = (c: Awaited<ReturnType<typeof catalogo>>) => ({ ...c, funcoes: c.funcoes.filter((f) => !/^g(bt|ist)/.test(f)) });
async function linhasAntigas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "pacotes", "usuarios_administrativos", "prestadores", "festa_vagas", "festa_designacoes"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("169: ciclo completo e recusas sem efeito; nenhuma linha antiga muda; btree_gist fica no down", { skip: !opt(), timeout: 300_000 }, async () => {
  const da168 = await catalogo();
  const antes = await linhasAntigas();
  await recusa(POS, /169: tabela ausente/, "postcheck antes da 169");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da169 = await catalogo();
  assert.deepEqual(await linhasAntigas(), antes, "a 169 não altera linhas existentes");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM pg_extension WHERE extname = 'btree_gist'")).rows[0].n, 1);
  await recusa(PRE, /169 já presente/, "precheck repetido");
  await recusa(UP, /169 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_169/, "down sem confirmação");
  for (const chave of ["production:169", "staging:169"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 169/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da169);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(semExtensao(await catalogo()), semExtensao(da168), "down volta ao catálogo da 168");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM pg_extension WHERE extname = 'btree_gist'")).rows[0].n, 1, "a extensão fica");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da169, "up de novo (com a extensão já instalada) reproduz a 169");
});

test("169: travas reais nas tabelas existentes durante a aplicação, como o roteiro de production descreve", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  const travas: Record<string, string[]> = {};
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string; m: string }>(`SELECT c.relname AS t, l.mode AS m FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace
        AND c.relname NOT IN ('equipe_regras', 'equipe_regra_faixas', 'equipe_regra_funcoes', 'equipe_regra_faixa_funcoes') ORDER BY 1, 2`, [pidA]);
    for (const x of r.rows) (travas[x.t] ??= []).push(x.m);
  } finally {
    await a.query("ROLLBACK");
  }
  const forte = (t: string) => (travas[t] ?? []).filter((m) => m !== "AccessShareLock" && m !== "RowShareLock" && m !== "RowExclusiveLock");
  // ADD CONSTRAINT UNIQUE (índice criado na hora): ACCESS EXCLUSIVE em pacotes até o COMMIT; as FKs novas: SHARE ROW EXCLUSIVE.
  assert.ok(forte("pacotes").includes("AccessExclusiveLock"), JSON.stringify(travas));
  for (const t of ["empresas", "usuarios_administrativos"]) assert.ok(forte(t).includes("ShareRowExclusiveLock"), `${t}: ${JSON.stringify(travas[t])}`);
  assert.deepEqual(Object.keys(travas).filter((t) => forte(t).length).sort(), ["empresas", "pacotes", "usuarios_administrativos"], JSON.stringify(travas));
  assert.deepEqual(Object.keys(travas).filter((t) => forte(t).includes("AccessExclusiveLock")), ["pacotes"]);
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("169: postcheck recusa a 169 alterada; precheck e up recusam base sem a 167 ou com objeto da 169", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.festa_vagas RENAME TO festa_vagas_x", /169 requer a 167/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.prestadores RENAME TO prestadores_x", /169 exige a 167/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.pacotes ADD CONSTRAINT kidmais169_pacotes_empresa_id_uk UNIQUE (empresa_id, id)", /169 já presente/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.pacotes ADD CONSTRAINT kidmais169_pacotes_empresa_id_uk UNIQUE (empresa_id, id)", /169 já aplicada/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE INDEX kidmais169_sobra_idx ON public.pacotes (id)", /169 já presente/],
    [POS, "", "ALTER TABLE public.equipe_regras ALTER COLUMN revisao DROP DEFAULT", /colunas de equipe_regras divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regras DROP CONSTRAINT kidmais169_regras_pacote_uk", /restrições de equipe_regras divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regras DROP CONSTRAINT kidmais169_regras_pacote_fk", /restrições de equipe_regras divergentes/],
    [POS, "", "CREATE INDEX x169 ON public.equipe_regras (criado_em)", /índices de equipe_regras divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_faixas DROP CONSTRAINT kidmais169_faixas_sem_sobreposicao", /restrições de equipe_regra_faixas divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_faixas DROP CONSTRAINT kidmais169_faixas_limites_check", /restrições de equipe_regra_faixas divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_faixas ALTER COLUMN ate DROP NOT NULL", /colunas de equipe_regra_faixas divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_funcoes ALTER COLUMN minutos_antes SET DEFAULT 30", /colunas de equipe_regra_funcoes divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_funcoes DROP CONSTRAINT kidmais169_funcoes_valor_check", /restrições de equipe_regra_funcoes divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_funcoes DROP CONSTRAINT kidmais169_funcoes_chave_uk", /restrições de equipe_regra_funcoes divergentes/],
    [POS, "", "ALTER TABLE public.equipe_regra_faixa_funcoes DROP CONSTRAINT kidmais169_faixa_funcoes_quantidade_check", /restrições de equipe_regra_faixa_funcoes divergentes/],
    [POS, "", "DROP INDEX public.kidmais169_faixa_funcoes_funcao_idx", /índices de equipe_regra_faixa_funcoes divergentes/],
    [POS, "", "ALTER TABLE public.pacotes ADD CONSTRAINT kidmais169_extra_uk UNIQUE (id, empresa_id)", /chave única de pacotes divergente/],
    [POS, "", "CREATE TRIGGER kidmais169_x BEFORE UPDATE ON public.equipe_regras FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilho ou função inesperados/],
    [POS, "", "CREATE FUNCTION public.kidmais169_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /gatilho ou função inesperados/],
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

test("169: isolamento por empresa, faixas inclusivas sem sobreposição (também concorrente), limites; com dado ou tentativa ativa o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const id = async (c: Client, sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id;
  // Fixture comitada (as duas conexões precisam ver), apagada no fim.
  const A = await empresa(a, "Buffet 169 A sintético"), B = await empresa(a, "Buffet 169 B sintético");
  const pA = (await comercial(a, A)).pacote, pB = (await comercial(a, B)).pacote;
  const REGRA = "INSERT INTO equipe_regras (empresa_id, pacote_id, criado_por, atualizado_por) VALUES ($1, $2, $3, $3) RETURNING id";
  const FAIXA = "INSERT INTO equipe_regra_faixas (empresa_id, regra_id, de, ate) VALUES ($1, $2, $3, $4) RETURNING id";
  try {
    const nega = async (sql: string, v: unknown[], re: RegExp, rotulo: string) => {
      await a.query("SAVEPOINT s");
      await assert.rejects(a.query(sql, v), (e) => re.test((e as Error).message) || re.test(String((e as { constraint?: string }).constraint)), rotulo);
      await a.query("ROLLBACK TO SAVEPOINT s");
    };
    await a.query("BEGIN");
    try {
      await nega(REGRA, [A, pB, usuario], /kidmais169_regras_pacote_fk/, "regra de A no pacote de B");
      const legado = await id(a, "INSERT INTO pacotes (codigo, nome, ordem_exibicao, ativo, vigente) VALUES ('LEG169', 'Legado sintético', 9, true, false) RETURNING id::text AS id", []);
      await nega(REGRA, [A, legado, usuario], /kidmais169_regras_pacote_fk/, "pacote legado sem empresa não recebe regra");
      const rA = await id(a, REGRA, [A, pA, usuario]);
      await nega(REGRA, [A, pA, usuario], /kidmais169_regras_pacote_uk/, "duas regras no mesmo pacote");
      await nega("UPDATE equipe_regras SET revisao = 0 WHERE id = $1", [rA], /kidmais169_regras_revisao_check/, "revisão zero");
      const f1 = await id(a, FAIXA, [A, rA, 1, 50]);
      await nega(FAIXA, [A, rA, 50, 80], /kidmais169_faixas_sem_sobreposicao/, "1–50 e 50–80 conflitam (inclusivas)");
      await nega(FAIXA, [A, rA, 10, 20], /kidmais169_faixas_sem_sobreposicao/, "faixa dentro de outra");
      await nega(FAIXA, [A, rA, 0, 200], /kidmais169_faixas_sem_sobreposicao/, "faixa que cobre outra");
      await id(a, FAIXA, [A, rA, 51, 80]);
      await id(a, FAIXA, [A, rA, 100, 120]); // buraco 81–99 permitido
      await nega(FAIXA, [A, rA, 30, 20], /kidmais169_faixas_limites_check/, "de > até");
      await nega(FAIXA, [A, rA, -1, 20], /kidmais169_faixas_limites_check/, "negativo");
      await nega(FAIXA, [A, rA, 200, 40000], /kidmais169_faixas_limites_check/, "acima de 32767");
      await nega(FAIXA, [B, rA, 200, 210], /kidmais169_faixas_regra_fk/, "faixa de B na regra de A");
      const FUN = "INSERT INTO equipe_regra_funcoes (empresa_id, regra_id, chave, rotulo, ordem, valor_centavos) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id";
      const fn = await id(a, FUN, [A, rA, "monitor", "Monitor", 0, 15000]);
      assert.deepEqual(Object.values((await a.query("SELECT minutos_antes, minutos_depois FROM equipe_regra_funcoes WHERE id = $1", [fn])).rows[0]), [60, 60], "folga padrão 60/60");
      await nega(FUN, [A, rA, "monitor", "Monitor 2", 1, null], /kidmais169_funcoes_chave_uk/, "chave repetida na regra");
      await nega(FUN, [A, rA, " garcom", "Garçom", 1, null], /kidmais169_funcoes_textos_check/, "chave sem trim");
      await nega(FUN, [A, rA, "garcom", "   ", 1, null], /kidmais169_funcoes_textos_check/, "rótulo vazio");
      await nega(FUN, [A, rA, "garcom", "Garçom", 1, 100000000], /kidmais169_funcoes_valor_check/, "valor acima do teto");
      await nega(FUN, [A, rA, "garcom", "Garçom", 1, -1], /kidmais169_funcoes_valor_check/, "valor negativo");
      await nega("UPDATE equipe_regra_funcoes SET minutos_antes = 721 WHERE id = $1", [fn], /kidmais169_funcoes_folga_check/, "folga acima de 12 h");
      await nega(FUN, [B, rA, "garcom", "Garçom", 1, null], /kidmais169_funcoes_regra_fk/, "função de B na regra de A");
      const QTD = "INSERT INTO equipe_regra_faixa_funcoes (empresa_id, regra_id, faixa_id, funcao_id, quantidade) VALUES ($1, $2, $3, $4, $5)";
      await a.query(QTD, [A, rA, f1, fn, 2]);
      await nega(QTD, [A, rA, f1, fn, 3], /kidmais169_faixa_funcoes_pk/, "mesma função duas vezes na faixa");
      // Regra de B com faixa e função próprias: cruzar regra ou empresa é recusado pelas FKs compostas.
      const rB = await id(a, REGRA, [B, pB, usuario]);
      const fB = await id(a, FAIXA, [B, rB, 1, 50]);
      const fnB = await id(a, FUN, [B, rB, "monitor", "Monitor", 0, null]);
      await id(a, FAIXA, [B, rB, 51, 60]); // a mesma faixa noutra regra é livre
      await nega(QTD, [A, rA, fB, fn, 1], /kidmais169_faixa_funcoes_faixa_fk/, "faixa de outra regra");
      await nega(QTD, [A, rA, f1, fnB, 1], /kidmais169_faixa_funcoes_funcao_fk/, "função de outra regra");
      await nega(QTD, [B, rB, f1, fnB, 1], /kidmais169_faixa_funcoes_faixa_fk/, "faixa de A declarada como de B");
      await nega(QTD, [B, rB, fB, fnB, 0], /kidmais169_faixa_funcoes_quantidade_check/, "quantidade zero");
      await nega("UPDATE equipe_regra_faixa_funcoes SET regra_id = $1 WHERE faixa_id = $2", [rB, f1], /kidmais169_faixa_funcoes_(faixa|funcao)_fk/, "mover a quantidade para outra regra");
      await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há regras de equipe gravadas/, "down com dado");
    } finally { await a.query("ROLLBACK"); }

    // Concorrência real: duas transações gravam faixas que se sobrepõem na MESMA regra; a segunda espera e é recusada.
    const rA = await id(a, REGRA, [A, pA, usuario]);
    await a.query("BEGIN"); await b.query("BEGIN");
    try {
      await a.query(FAIXA, [A, rA, 1, 50]);
      await b.query("SET LOCAL lock_timeout = '20s'");
      // r2, P3-6 do Astra: prova a espera pelo banco (pg_blocking_pids numa terceira conexão), não por tempo.
      // Os pids são lidos antes: depois do INSERT, a conexão b fica presa até a primeira terminar.
      const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
      const pidB = Number((await b.query("SELECT pg_backend_pid() AS p")).rows[0].p);
      const obs = await conectarDescartavel({ travar: false });
      const segunda = b.query(FAIXA, [A, rA, 40, 60]);
      segunda.catch(() => undefined);
      try {
        let bloqueado = false;
        for (let i = 0; i < 500 && !bloqueado; i++) {
          await obs.query("SELECT pg_stat_clear_snapshot()");
          bloqueado = (await obs.query("SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS b", [pidB, pidA])).rows[0].b === true;
          if (!bloqueado) await new Promise((r) => setTimeout(r, 10));
        }
        assert.ok(bloqueado, "a segunda gravação espera a primeira (EXCLUDE)");
      } finally { await encerrarDescartavel(obs); }
      await a.query("COMMIT");
      await assert.rejects(segunda, (e) => String((e as { constraint?: string }).constraint) === "kidmais169_faixas_sem_sobreposicao", "sobreposição concorrente recusada");
    } finally { await a.query("ROLLBACK").catch(() => undefined); await b.query("ROLLBACK"); }
    assert.equal((await a.query("SELECT count(*)::int AS n FROM equipe_regra_faixas WHERE regra_id = $1", [rA])).rows[0].n, 1);

    // Tentativa ativa da 169 no registro: o down recusa mesmo sem dado.
    await a.query("DELETE FROM equipe_regra_faixas WHERE regra_id = $1", [rA]);
    await a.query("DELETE FROM equipe_regras WHERE id = $1", [rA]);
    await a.query("BEGIN");
    try {
      await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
        VALUES (gen_random_uuid(), 'staging', '169', 'backup-sintetico-169', 'FALHA')`);
      await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
    } finally { await a.query("ROLLBACK"); }
  } finally {
    await a.query("DELETE FROM equipe_regra_faixa_funcoes WHERE empresa_id = ANY($1::uuid[])", [[A, B]]);
    await a.query("DELETE FROM equipe_regra_faixas WHERE empresa_id = ANY($1::uuid[])", [[A, B]]);
    await a.query("DELETE FROM equipe_regra_funcoes WHERE empresa_id = ANY($1::uuid[])", [[A, B]]);
    await a.query("DELETE FROM equipe_regras WHERE empresa_id = ANY($1::uuid[])", [[A, B]]);
  }
  assert.equal((await a.query("SELECT count(*)::int AS n FROM equipe_regras")).rows[0].n, 0);
});
