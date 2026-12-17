import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { assinaturaEstruturaFestaCom160, estruturaFesta016Sql, tabelasFesta016 } from "../festas/estrutura-016.ts";

/**
 * 161 (link do cliente na área da família) — ciclo da migration no PostgreSQL DESCARTÁVEL recriado do modelo 160 (sem linhas
 * da 161): precheck passa; up; postcheck passa; repetidos recusam sem alterar nada; down sem a confirmação recusa; down
 * COMMITA e o catálogo volta IDÊNTICO ao da 160; up de novo reproduz o MESMO catálogo. A assinatura da estrutura de Festa
 * (estrutura-016) é a mesma antes e depois: o gatilho da mescla fica em clientes, fora dela. O precheck e o up recusam a
 * base fora do esperado; o postcheck recusa a 161 incompleta ou alterada; o down espera a escrita concorrente e recusa com o
 * registro de migrations ocupado. O down COM dados fica na suíte do comportamento (link-cliente.postgres.test.ts).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const UP = readFileSync("database/migrations/20261214_161_area_familia_link_cliente.sql", "utf8");
// Portão de deploy (Astra r2, P1): declarado na sessão, como o registro faz na transação do corpo.
const PORTAO = "SET kidmais.portao_161 = 'codigo-com-inventario-161-live'";
const DOWN = readFileSync("database/rollback/20261214_161_area_familia_link_cliente_down.sql", "utf8");
const PRE = readFileSync("database/checks/20261214_161_precheck.sql", "utf8");
const POS = readFileSync("database/checks/20261214_161_postcheck.sql", "utf8");
// Em production a 161 entra depois da 162, da 163 e da 165: com elas no banco (modelo 165-sem-161), os pós-checks delas valem
// antes e depois da 161.
const POS_DEPOIS = ["20261215_162", "20261216_163", "20261216_165"].map((n) => readFileSync(`database/checks/${n}_postcheck.sql`, "utf8"));
const CONFIRMA_SO = "SET kidmais.rollback_161 = 'remover-link-cliente-vazio';";
const CONFIRMA = `${CONFIRMA_SO} SET kidmais.rollback_161_codigo = 'codigo-161-live-ate-vencer';`;
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
const L = "public.cliente_links_area";
const E = "public.area_familia_link_eventos";

let a: Client;
let b: Client;
let com160 = false;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  b = await conectarDescartavel({ travar: false });
  await a.query(PORTAO);
  com160 = (await a.query("SELECT to_regclass('public.aniversario_lembrete_autorizacoes') IS NOT NULL AS ok")).rows[0].ok;
});
const com165 = async () => (await a.query("SELECT to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL AS ok")).rows[0].ok as boolean;
async function conferirPosteriores() {
  if (await com165()) for (const sql of POS_DEPOIS) await a.query(sql);
}
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

const instalada = async () => (await a.query(`SELECT to_regclass('${L}') IS NOT NULL AS ok`)).rows[0].ok as boolean;
const assinaturaFesta = async () => (await a.query<{ assinatura: string }>(estruturaFesta016Sql, [tabelasFesta016])).rows[0].assinatura;
async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    constraints: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    gatilhos: await q(`SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgenabled::text || ':' || pg_get_triggerdef(oid) AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q(`SELECT p.oid::regprocedure::text || ':' || md5(replace(prosrc, chr(13), '')) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
async function recusaEmTx(preparo: string, sql: string, re: RegExp, rotulo: string) {
  await a.query("BEGIN");
  try {
    await a.query(preparo);
    await assert.rejects(a.query(semTransacao(sql)), (e) => re.test((e as Error).message), rotulo);
  } finally { await a.query("ROLLBACK"); }
}

test("161: ciclo — precheck → up → postcheck; repetidos recusam; down confirmado volta ao catálogo da 160; up reproduz", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com160) return t.skip("modelo sem a 160");
  if (await instalada()) await a.query(CONFIRMA + DOWN);
  await conferirPosteriores();
  const da160 = await catalogo();
  assert.equal(await assinaturaFesta(), assinaturaEstruturaFestaCom160, "antes: a estrutura de Festa com a 160");
  await a.query("RESET kidmais.portao_161");
  await recusa(UP, /161: portão de deploy não declarado/, "up sem o portão");
  assert.deepEqual(await catalogo(), da160, "a recusa do portão não altera nada");
  await a.query(PORTAO);
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  await conferirPosteriores();
  const da161 = await catalogo();
  assert.equal(da161.gatilhos.length, da160.gatilhos.length + 6);
  assert.equal(da161.funcoes.length, da160.funcoes.length + 6);
  for (const parte of ["colunas", "constraints", "gatilhos", "indices", "funcoes"] as const) {
    const depois = new Set(da161[parte]);
    assert.deepEqual(da160[parte].filter((x) => !depois.has(x)), [], `a 161 só acrescenta (${parte})`);
  }
  assert.equal(await assinaturaFesta(), assinaturaEstruturaFestaCom160, "a 161 não muda a estrutura de Festa");
  await recusa(PRE, /161 já presente/, "precheck com a 161 instalada");
  await recusa(UP, /161 já aplicada/, "up repetido");
  await a.query("RESET kidmais.rollback_161; RESET kidmais.rollback_161_codigo");
  await recusa(DOWN, /confirme com SET kidmais.rollback_161/, "down sem confirmação");
  await recusa(CONFIRMA_SO + DOWN, /piso do código não declarado/, "down sem o piso do código");
  assert.deepEqual(await catalogo(), da161, "as recusas não alteram nada");

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da160, "o down volta ao catálogo da 160");
  await conferirPosteriores();
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), da161, "up/down/up: o catálogo volta idêntico");
});

test("161: precheck e up recusam a base fora do esperado (ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com160) return t.skip("modelo sem a 160");
  const base = (await instalada()) ? CONFIRMA + semTransacao(DOWN) : "";
  const casos: Array<[string, string, RegExp, RegExp | null]> = [
    ["sem a 123", "ALTER TABLE public.festa_links_area RENAME TO x123;", /161 requer a 123/, /161 exige a 123, a 125, a 156 e a 160/],
    ["sem a 125", "ALTER FUNCTION public.kidmais_125_evento_pessoas_da_festa() RENAME TO x125;", /161 requer a 125/, null],
    ["sem a tabela da 125", "ALTER TABLE public.festa_pendencias_familia RENAME TO x125;", /./, /161 exige a 123, a 125, a 156 e a 160/],
    ["sem a 156", "ALTER TABLE public.area_familia_sessoes RENAME COLUMN origem_sessao_id TO x156;", /161 requer a 156/, /161 exige a 123, a 125, a 156 e a 160/],
    ["sem a 160", "ALTER TABLE public.aniversario_lembrete_autorizacoes RENAME TO x160;", /161 requer a 160/, /161 exige a 123, a 125, a 156 e a 160/],
    ["coluna ausente", "ALTER TABLE public.festa_pessoas RENAME COLUMN removido_em TO x;", /161: coluna festa_pessoas.removido_em ausente/, null],
    ["função da 161 sobrando", "CREATE FUNCTION public.kidmais161_sobra() RETURNS int LANGUAGE sql AS 'SELECT 1';", /161 já presente ou divergente/, null],
    ["tabela da 161 sobrando", "CREATE TABLE public.area_familia_link_eventos (id uuid);", /161 já presente ou divergente/, /161 já aplicada/],
  ];
  for (const [rotulo, mutacao, pre, up] of casos) {
    if (pre.source !== ".") await recusaEmTx(`${base} ${mutacao}`, PRE, pre, rotulo);
    if (up) await recusaEmTx(`${base} ${mutacao}`, UP, up, `up: ${rotulo}`);
  }
});

const DO_POS = POS.slice(POS.indexOf("DO $$"), POS.lastIndexOf("END $$;") + "END $$;".length);
const NEGATIVOS: Array<[string, string, RegExp]> = [
  ["tabela ausente", `DROP TABLE ${E}`, /tabelas cliente_links_area e area_familia_link_eventos ausentes/],
  ["id do link com padrão", `ALTER TABLE ${L} ALTER COLUMN id SET DEFAULT gen_random_uuid()`, /colunas de cliente_links_area divergentes/],
  ["token anulável", `ALTER TABLE ${L} ALTER COLUMN token_hash DROP NOT NULL`, /colunas de cliente_links_area divergentes/],
  ["coluna com o token", `ALTER TABLE ${L} ADD COLUMN token text`, /colunas de cliente_links_area divergentes/],
  ["FK do cliente com CASCADE", `ALTER TABLE ${L} DROP CONSTRAINT kidmais161_links_cliente_fk, ADD CONSTRAINT kidmais161_links_cliente_fk FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE CASCADE`, /restrições de cliente_links_area divergentes/],
  ["CHECK do token frouxo", `ALTER TABLE ${L} DROP CONSTRAINT kidmais161_links_token_check, ADD CONSTRAINT kidmais161_links_token_check CHECK (token_hash <> '')`, /restrições de cliente_links_area divergentes/],
  ["índice do ativo sem WHERE", `DROP INDEX public.kidmais161_links_ativo_uk; CREATE UNIQUE INDEX kidmais161_links_ativo_uk ON ${L} (cliente_id, empresa_id)`, /índices de cliente_links_area divergentes/],
  ["índice do ativo sem UNIQUE", `DROP INDEX public.kidmais161_links_ativo_uk; CREATE INDEX kidmais161_links_ativo_uk ON ${L} (cliente_id, empresa_id) WHERE revogado_em IS NULL`, /índices de cliente_links_area divergentes/],
  ["evento com endereço", `ALTER TABLE ${E} ADD COLUMN endereco text`, /colunas de area_familia_link_eventos divergentes/],
  ["evento sem autor", `ALTER TABLE ${E} DROP CONSTRAINT kidmais161_eventos_autor_check`, /restrições de area_familia_link_eventos divergentes/],
  ["índice de eventos ausente", "DROP INDEX public.kidmais161_eventos_festa_link_idx", /índices de area_familia_link_eventos divergentes/],
  ["gatilho da mescla desligado", "ALTER TABLE public.clientes DISABLE TRIGGER kidmais161_clientes_mesclado_trg", /gatilhos kidmais161_\* ausentes, desligados ou divergentes/],
  ["gatilho do TRUNCATE ausente", `DROP TRIGGER kidmais161_eventos_sem_truncate_trg ON ${E}`, /gatilhos kidmais161_\* ausentes, desligados ou divergentes/],
  ["gatilho do acréscimo ausente", `DROP TRIGGER kidmais161_eventos_acrescimo_trg ON ${E}`, /gatilhos kidmais161_\* ausentes, desligados ou divergentes/],
  ["corpo da revogação trocado", "CREATE OR REPLACE FUNCTION public.kidmais161_revogar_link_cliente(p_cliente uuid, p_empresa uuid, p_motivo text) RETURNS uuid LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS 'SELECT NULL::uuid'", /definição divergente de/],
  ["função com SECURITY DEFINER", "ALTER FUNCTION public.kidmais161_cliente_mesclado() SECURITY DEFINER", /definição divergente de/],
  ["função sem pg_temp por último", "ALTER FUNCTION public.kidmais161_cliente_mesclado() SET search_path = public, pg_catalog", /definição divergente de/],
  ["função a mais", "CREATE FUNCTION public.kidmais161_sobra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /funções kidmais161_\* a mais ou a menos/],
];

test("161: o postcheck recusa a 161 incompleta ou alterada (um caso por transação, ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com160) return t.skip("modelo sem a 160");
  if (!(await instalada())) await a.query(UP);
  for (const [rotulo, mutacao, re] of NEGATIVOS) {
    await a.query("BEGIN");
    try {
      await a.query("SET LOCAL search_path = public, pg_catalog");
      await a.query(mutacao);
      await assert.rejects(a.query(DO_POS), (e) => re.test((e as Error).message), rotulo);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});

test("161: o down espera a escrita concorrente e recusa com o registro de migrations ocupado", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com160) return t.skip("modelo sem a 160");
  if (!(await instalada())) await a.query(UP);
  // Registro de migrations ocupado (advisory lock da 161 noutra conexão): recusa sem esperar.
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('staging:161'))");
  try {
    await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 161 agora/, "registro ocupado");
  } finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('staging:161'))"); }
  assert.equal(await instalada(), true);

  // Escrita concorrente aberta (o lock de quem gera um link): o down espera e só segue depois dela.
  await b.query("BEGIN");
  await b.query("LOCK TABLE public.cliente_links_area IN ROW EXCLUSIVE MODE");
  const pid = (await a.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0].p;
  const down = a.query(CONFIRMA + DOWN).then(() => "ok", (e: Error) => e.message);
  let esperou = false;
  for (let i = 0; i < 40 && !esperou; i++) {
    await new Promise((r) => setTimeout(r, 50));
    esperou = (await b.query("SELECT wait_event_type = 'Lock' AS w FROM pg_stat_activity WHERE pid = $1", [pid])).rows[0]?.w === true;
  }
  await b.query("COMMIT");
  assert.equal(esperou, true, "o down espera o lock da escrita concorrente");
  assert.equal(await down, "ok");
  assert.equal(await instalada(), false);
  await a.query(UP);
  await a.query(POS);
});
