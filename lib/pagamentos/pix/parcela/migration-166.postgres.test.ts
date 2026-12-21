import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../../comercial/postgres-descartavel.ts";

/**
 * 166 (baixa automática do Pix das parcelas) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 165 (a antecessora): precheck, up e
 * postcheck passam; repetidos recusam; down sem confirmação recusa; down confirmado volta ao catálogo da 165 e o up seguinte
 * reproduz o da 166. O comportamento (posse, RLS, invalidação, evento SISTEMA) fica em baixa-pix.postgres.test.ts.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261216_166_pix_parcela_provedor.sql"), DOWN = ler("rollback/20261216_166_pix_parcela_provedor_down.sql");
const PRE = ler("checks/20261216_166_precheck.sql"), POS = ler("checks/20261216_166_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio';";
let a: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); });
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q(`SELECT oid::regprocedure::text || ':' || md5(prosrc) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    politicas: await q(`SELECT polrelid::regclass::text || ':' || polname AS x FROM pg_policy ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("166: ciclo completo e recusas sem efeito", { skip: !opt(), timeout: 300_000 }, async () => {
  const da165 = await catalogo();
  await recusa(POS, /166 postcheck/, "postcheck antes da 166");
  // G2: sem o índice único da referência (011), ou com ele divergente, o precheck recusa.
  await recusa("BEGIN; DROP INDEX public.pagamento_recebimentos_referencia_provedor_uk; " + PRE, /166 precheck: índice único pagamento_recebimentos_referencia_provedor_uk/, "precheck sem o índice da referência");
  await recusa("BEGIN; DROP INDEX public.pagamento_recebimentos_referencia_provedor_uk; CREATE UNIQUE INDEX pagamento_recebimentos_referencia_provedor_uk ON public.pagamento_recebimentos (provedor_codigo, referencia_externa); " + PRE,
    /166 precheck: índice único pagamento_recebimentos_referencia_provedor_uk/, "precheck com o índice divergente");
  assert.deepEqual(await catalogo(), da165, "as recusas do precheck não deixam efeito");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da166 = await catalogo();
  assert.ok(da166.politicas.length === da165.politicas.length + 5, "cinco políticas novas (com pix_cobranca_vistos)");
  // r26 P2: a fila do ciclo (índice) e a linha criada com a conexão; o postcheck recusa sem um ou outro.
  // r27 P2: a fila só das livres, as reservadas pelo prazo e as conexões ainda drenando (índices parciais).
  assert.ok(da166.indices.includes("CREATE INDEX kidmais166_rodadas_fila ON public.pix_conciliacao_rodadas USING btree (concluida_em NULLS FIRST, empresa_id) WHERE (dono IS NULL)"));
  assert.ok(da166.indices.includes("CREATE INDEX kidmais166_rodadas_reservadas ON public.pix_conciliacao_rodadas USING btree (reservada_ate) WHERE (dono IS NOT NULL)"));
  assert.ok(da166.indices.includes("CREATE INDEX kidmais166_provedor_drenando ON public.empresa_pix_provedor USING btree (empresa_id) WHERE (((estado)::text = 'DESCONECTADA'::text) AND (credencial_cifrada IS NOT NULL))"));
  await recusa("BEGIN; DROP INDEX public.kidmais166_rodadas_fila; " + POS, /166 postcheck: fila da conciliação/, "postcheck sem o índice da fila");
  await recusa("BEGIN; DROP INDEX public.kidmais166_rodadas_fila; CREATE INDEX kidmais166_rodadas_fila ON public.pix_conciliacao_rodadas (concluida_em NULLS FIRST, empresa_id); " + POS,
    /166 postcheck: fila da conciliação/, "postcheck com a fila sem o filtro das livres");
  await recusa("BEGIN; DROP INDEX public.kidmais166_rodadas_reservadas; " + POS, /166 postcheck: fila da conciliação/, "postcheck sem o índice das reservadas");
  await recusa("BEGIN; DROP INDEX public.kidmais166_provedor_drenando; " + POS, /166 postcheck: fila da conciliação/, "postcheck sem o índice das conexões drenando");
  await recusa(`BEGIN; CREATE OR REPLACE FUNCTION public.kidmais166_conexao_rota() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
    BEGIN INSERT INTO pix_provedor_rotas (codigo_hash, empresa_id, conexao_id) VALUES (NEW.webhook_codigo_hash, NEW.empresa_id, NEW.id); RETURN NULL; END $f$; ` + POS,
  /166 postcheck/, "postcheck com a rota sem a linha da fila");
  assert.deepEqual(await catalogo(), da166, "as recusas do postcheck não deixam efeito");
  await recusa(PRE, /166 precheck: tabela do Pix por provedor já existe/, "precheck repetido");
  await recusa(UP, /166: tabela do Pix por provedor já existe/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_166/, "down sem confirmação");
  assert.deepEqual(await catalogo(), da166);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da165, "down volta ao catálogo da 165");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da166, "up de novo reproduz a 166");
});

/**
 * r15 P2: o down pelo PROPRIETÁRIO sem BYPASSRLS (o papel que aplica a 166 em ambiente). Tudo numa transação externa desfeita no
 * fim (papel, posse e dados somem com ela); cada down roda num savepoint, que faz o papel da transação própria do arquivo.
 */
test("166 r15: down pelo proprietário sem BYPASSRLS: vazio desfaz; conexão de outra empresa recusa sem derrubar (FORCE fica); a 166 volta", { skip: !opt(), timeout: 300_000 }, async () => {
  const DONO = "kidmais166_dono_r15";
  const semTransacao = (sql: string) => sql.replace(/^[ \t]*(BEGIN\b[^;\n]*|COMMIT)[ \t]*;[ \t]*$/gim, "");
  const CONFIRMA_LOCAL = "SET LOCAL kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio';";
  const TABELAS = ["empresa_pix_provedor", "pix_provedor_rotas", "parcela_cobrancas_pix", "pix_provedor_eventos", "pix_a_conferir", "pix_cobranca_vistos", "pix_conciliacao_rodadas"];
  const forcadas = async () => (await a.query<{ x: string }>(
    `SELECT relname AS x FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relforcerowsecurity AND relname = ANY($1::text[]) ORDER BY 1`, [TABELAS])).rows.map((r) => r.x);
  const existentes = async () => (await a.query<{ x: string }>(`SELECT relname AS x FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, [TABELAS])).rows.length;
  const conexoes = async () => (await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM empresa_pix_provedor`)).rows[0].n;
  const esvaziar = async () => {
    // Só a limpeza do teste desliga os gatilhos (a conexão não é apagada pelo caminho normal); depois volta ao normal.
    await a.query("SET LOCAL session_replication_role = replica");
    for (const t of ["pix_cobranca_vistos", "pix_a_conferir", "pix_provedor_eventos", "parcela_cobrancas_pix", "pix_provedor_rotas", "empresa_pix_provedor", "pix_conciliacao_rodadas"])
      await a.query(`DELETE FROM ${t}`);
    await a.query("SET LOCAL session_replication_role = origin");
  };
  const da166 = await catalogo();
  const caminho = (await a.query<{ search_path: string }>("SHOW search_path")).rows[0].search_path;
  const forcadas166 = await forcadas();
  assert.deepEqual(forcadas166, ["empresa_pix_provedor", "parcela_cobrancas_pix", "pix_a_conferir", "pix_cobranca_vistos", "pix_provedor_eventos"]);
  await a.query("BEGIN");
  try {
    await a.query(`CREATE ROLE ${DONO} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await a.query(`DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT oid::regclass AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') LOOP
        EXECUTE format('ALTER TABLE %s OWNER TO ${DONO}', r.t);
      END LOOP;
      FOR r IN SELECT oid::regprocedure AS f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais166%' LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO ${DONO}', r.f);
      END LOOP;
    END $$`);
    await a.query(`GRANT CREATE ON SCHEMA public TO ${DONO}`);
    const papel = (await a.query<{ s: boolean; b: boolean }>(`SELECT rolsuper AS s, rolbypassrls AS b FROM pg_roles WHERE rolname = $1`, [DONO])).rows[0];
    assert.deepEqual(papel, { s: false, b: false }, "proprietário sem superusuário e sem BYPASSRLS");
    await esvaziar();

    // 1) Uma conexão gravada em OUTRA empresa: o proprietário (sob FORCE, com outra empresa declarada) não a enxerga; o down
    //    a vê mesmo assim e recusa; nada é derrubado e o FORCE continua.
    const empresa = (await a.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $1, 'PROVISIONAMENTO') RETURNING id::text`, [`r15${Date.now().toString(36)}`])).rows[0].id;
    await a.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [empresa]);
    await a.query(
      `INSERT INTO empresa_pix_provedor (empresa_id, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag, chave_versao, webhook_codigo_hash, webhook_token_hash)
       VALUES ($1::uuid, 1, 'FALSO', 'LOCAL', 'conta_teste', '\\x01'::bytea, '\\x01'::bytea, '\\x01'::bytea, 1, $2, $2)`, [empresa, "b".repeat(64)]);
    await a.query("SAVEPOINT recusa");
    await a.query(`SET LOCAL ROLE ${DONO}`);
    await a.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [randomUUID()]);
    assert.equal(await conexoes(), 0, "sob FORCE, o proprietário com outra empresa declarada não vê a conexão");
    await assert.rejects(a.query(CONFIRMA_LOCAL + semTransacao(DOWN)), (e) => /há dados da 166/.test((e as Error).message), "recusa pela conexão de outra empresa");
    await a.query("ROLLBACK TO SAVEPOINT recusa");
    assert.equal((await a.query<{ u: string }>("SELECT current_user AS u")).rows[0].u === DONO, false);
    assert.deepEqual(await catalogo(), da166, "nada derrubado");
    assert.deepEqual(await forcadas(), forcadas166, "FORCE continua");
    assert.equal(await conexoes(), 1, "a conexão segue gravada");

    // 2) Tabelas vazias: o proprietário desfaz a 166.
    await esvaziar();
    await a.query("SAVEPOINT vazio");
    await a.query(`SET LOCAL ROLE ${DONO}`);
    await a.query(CONFIRMA_LOCAL + semTransacao(DOWN));
    assert.equal(await existentes(), 0, "as tabelas da 166 saíram");
    const depois = await catalogo();
    assert.equal(depois.politicas.length, da166.politicas.length - 5);
    assert.equal(depois.funcoes.some((f) => f.startsWith("kidmais166_")), false, "as funções da 166 saíram");

    // 3) A 166 volta depois do down, aplicada pelo mesmo proprietário, e reproduz o catálogo.
    await a.query(semTransacao(PRE));
    await a.query(semTransacao(UP));
    await a.query(semTransacao(POS));
    await a.query("RESET ROLE");
    // O SET LOCAL search_path do down e do up vale até o fim da transação externa e muda só a grafia dos defaults no catálogo.
    await a.query("SELECT set_config('search_path', $1, true)", [caminho]);
    assert.deepEqual(await catalogo(), da166, "a 166 reaplicada reproduz o catálogo");
    assert.deepEqual(await forcadas(), forcadas166);
  } finally {
    await a.query("ROLLBACK");
  }
  assert.deepEqual(await catalogo(), da166, "a transação do teste não deixa efeito");
});

test("166: down trava as escritas antes de conferir o vazio (duas conexões reais)", { skip: !opt(), timeout: 120_000 }, async () => {
  const b = await conectarDescartavel({ travar: false }) as unknown as Client;
  try {
    const empresa = (await b.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $1, 'PROVISIONAMENTO') RETURNING id::text`, [`m166${Date.now().toString(36)}`])).rows[0].id;
    // Gravação concorrente da 166, ainda sem COMMIT, quando o down começa.
    await b.query("BEGIN");
    await b.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [empresa]);
    await b.query(
      `INSERT INTO empresa_pix_provedor (empresa_id, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag, chave_versao, webhook_codigo_hash, webhook_token_hash)
       VALUES ($1::uuid, 1, 'FALSO', 'LOCAL', 'conta_teste', '\\x01'::bytea, '\\x01'::bytea, '\\x01'::bytea, 1, $2, $2)`, [empresa, "a".repeat(64)]);
    const pidA = (await a.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const down = a.query(CONFIRMA + DOWN).then(() => null, (e: Error) => e);
    for (let i = 0; ; i += 1) {
      if ((await b.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`, [pidA])).rowCount) break;
      if (i === 150) throw new Error("o down não esperou a gravação concorrente");
      await new Promise((r) => setTimeout(r, 20));
    }
    await b.query("COMMIT");
    const erro = await down;
    await a.query("ROLLBACK");
    assert.match(erro?.message ?? "o down passou e apagou o dado gravado", /há dados da 166/);
    assert.equal((await a.query(`SELECT count(*)::int AS n FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [empresa])).rows[0].n, 1, "dado preservado");
  } finally {
    await encerrarDescartavel(b, false);
  }
});
