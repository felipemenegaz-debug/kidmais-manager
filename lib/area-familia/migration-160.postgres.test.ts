import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { assinaturaEstruturaFestaCom104, assinaturaEstruturaFestaCom160, estruturaFesta016Sql, tabelasFesta016 } from "../festas/estrutura-016.ts";

/**
 * 160 (fidelidade 3b, lembrete de aniversário) — ciclo da migration no PostgreSQL DESCARTÁVEL recriado do modelo 159 (sem
 * linhas da 160): precheck passa; up; postcheck passa; precheck e up repetidos recusam sem alterar nada; down sem a
 * confirmação recusa; down COMMITA e o catálogo volta IDÊNTICO ao da 159 (o CHECK de area_familia_eventos.tipo byte a byte
 * o da 125); up de novo reproduz o MESMO catálogo. A estrutura de Festa conferida pelo módulo (estrutura-016) passa de
 * "com a 104" para "com a 160" e volta. O precheck recusa a base fora do esperado; o postcheck recusa a 160 incompleta ou
 * alterada; o down espera a escrita concorrente e recusa com o registro de migrations ocupado. A recusa do down COM dados
 * fica na suíte do comportamento (lembrete.postgres.test.ts).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const UP = readFileSync("database/migrations/20261213_160_lembrete_aniversario.sql", "utf8");
// Portão de deploy (Astra r1, P1): declarado na sessão, como o registro faz na transação do corpo.
const PORTAO = "SET kidmais.portao_160 = 'codigo-com-assinatura-160-live'";
const DOWN = readFileSync("database/rollback/20261213_160_lembrete_aniversario_down.sql", "utf8");
const PRE = readFileSync("database/checks/20261213_160_precheck.sql", "utf8");
const POS = readFileSync("database/checks/20261213_160_postcheck.sql", "utf8");
const CONFIRMA = "SET kidmais.rollback_160 = 'remover-lembrete-vazio';";
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
const T = "public.aniversario_lembrete_autorizacoes";

let a: Client;
let b: Client;
let com125 = false;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  b = await conectarDescartavel({ travar: false });
  com125 = (await a.query("SELECT to_regclass('public.festa_pendencias_familia') IS NOT NULL AS ok")).rows[0].ok;
  await a.query(PORTAO);
});
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

const instalada = async () => (await a.query(`SELECT to_regclass('${T}') IS NOT NULL AS ok`)).rows[0].ok as boolean;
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

test("160: ciclo — precheck → up → postcheck; repetidos recusam; down confirmado volta ao catálogo da 159; up reproduz", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  if (await instalada()) await a.query(CONFIRMA + DOWN);
  const da159 = await catalogo();
  assert.equal(await assinaturaFesta(), assinaturaEstruturaFestaCom104, "antes: a estrutura de Festa com a 104");
  // Sem o portão declarado, o up recusa sem efeito.
  await a.query("RESET kidmais.portao_160");
  await recusa(UP, /160: portão de deploy não declarado/, "up sem o portão");
  assert.deepEqual(await catalogo(), da159, "a recusa do portão não altera nada");
  await a.query(PORTAO);
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  const da160 = await catalogo();
  assert.ok(da160.colunas.some((c) => c.startsWith("aniversario_lembrete_autorizacoes.aviso_versao:text:NO")));
  assert.ok(da160.constraints.some((c) => c.includes("area_familia_eventos_tipo_check") && c.includes("LEMBRETE_DESLIGADO")));
  assert.equal(await assinaturaFesta(), assinaturaEstruturaFestaCom160, "depois: a assinatura registrada em estrutura-016.ts");
  await recusa(PRE, /160 já presente/, "precheck com a 160 instalada");
  await recusa(UP, /160 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_160/, "down sem confirmação");
  assert.deepEqual(await catalogo(), da160, "as recusas não alteram nada");

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da159, "o down volta ao catálogo da 159, byte a byte");
  assert.equal(await assinaturaFesta(), assinaturaEstruturaFestaCom104, "o down devolve a estrutura de Festa com a 104");
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), da160, "up/down/up: o catálogo volta idêntico");
});

test("160: precheck e up recusam a base fora do esperado (ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  const base = (await instalada()) ? CONFIRMA + semTransacao(DOWN) : "";
  await recusaEmTx(`${base} ALTER FUNCTION public.kidmais_125_evento_pessoas_da_festa() RENAME TO x125;`, PRE, /160 requer a 123 e a 125/, "sem a 125");
  await recusaEmTx(`${base} ALTER FUNCTION public.kidmais_125_evento_pessoas_da_festa() RENAME TO x125;`, UP, /160 exige a 123 e a 125/, "up sem a 125");
  await recusaEmTx(`${base} ALTER TABLE public.area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check, ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo IS NOT NULL);`,
    PRE, /CHECK de area_familia_eventos.tipo fora do formato da 125/, "CHECK trocado");
  await recusaEmTx(`${base} ALTER TABLE public.aniversariantes RENAME COLUMN data_nascimento TO nascimento;`, PRE, /coluna aniversariantes.data_nascimento ausente/, "coluna ausente");
  await recusaEmTx(`${base} CREATE FUNCTION public.kidmais160_sobra() RETURNS int LANGUAGE sql AS 'SELECT 1';`, PRE, /160 já presente ou divergente/, "função da 160 sobrando");
  await recusaEmTx(`${base} CREATE FUNCTION public.kidmais160_sobra() RETURNS int LANGUAGE sql AS 'SELECT 1';`, UP, /160 já aplicada/, "up com sobra");
});

const DO_POS = POS.slice(POS.indexOf("DO $$"), POS.lastIndexOf("END $$;") + "END $$;".length);
const NEGATIVOS: Array<[string, string, RegExp]> = [
  ["coluna com padrão", `ALTER TABLE ${T} ALTER COLUMN aviso_versao SET DEFAULT '2026-12-13-privacidade'`, /colunas de aniversario_lembrete_autorizacoes divergentes/],
  ["id com padrão constante", `ALTER TABLE ${T} ALTER COLUMN id SET DEFAULT '00000000-0000-0000-0000-000000000001'::uuid`, /colunas de aniversario_lembrete_autorizacoes divergentes/],
  ["autorizada_em com outro relógio", `ALTER TABLE ${T} ALTER COLUMN autorizada_em SET DEFAULT now()`, /colunas de aniversario_lembrete_autorizacoes divergentes/],
  ["coluna anulável", `ALTER TABLE ${T} ALTER COLUMN festa_id DROP NOT NULL`, /colunas de aniversario_lembrete_autorizacoes divergentes/],
  ["FK com CASCADE", `ALTER TABLE ${T} DROP CONSTRAINT kidmais160_autorizacoes_aniversariante_fk, ADD CONSTRAINT kidmais160_autorizacoes_aniversariante_fk FOREIGN KEY (aniversariante_id) REFERENCES public.aniversariantes(id) ON DELETE CASCADE`, /restrições de aniversario_lembrete_autorizacoes divergentes/],
  ["CHECK do aviso frouxo", `ALTER TABLE ${T} DROP CONSTRAINT kidmais160_autorizacoes_aviso_check, ADD CONSTRAINT kidmais160_autorizacoes_aviso_check CHECK (aviso_versao <> '')`, /restrições de aniversario_lembrete_autorizacoes divergentes/],
  ["índice da aberta sem WHERE", `DROP INDEX public.kidmais160_autorizacoes_aberta_idx; CREATE UNIQUE INDEX kidmais160_autorizacoes_aberta_idx ON ${T} (empresa_id, aniversariante_id)`, /índices de aniversario_lembrete_autorizacoes divergentes/],
  ["índice da aberta sem UNIQUE", `DROP INDEX public.kidmais160_autorizacoes_aberta_idx; CREATE INDEX kidmais160_autorizacoes_aberta_idx ON ${T} (empresa_id, aniversariante_id) WHERE encerrada_em IS NULL`, /índices de aniversario_lembrete_autorizacoes divergentes/],
  ["gatilho técnico desligado", "ALTER TABLE public.contrato_fluxos DISABLE TRIGGER kidmais160_contrato_fluxos_apagar_trg", /gatilhos kidmais160_\* ausentes, desligados ou divergentes/],
  ["gatilho técnico ausente", "DROP TRIGGER kidmais160_clientes_trg ON public.clientes", /gatilhos kidmais160_\* ausentes, desligados ou divergentes/],
  ["corpo da função trocado", "CREATE OR REPLACE FUNCTION public.kidmais160_area_aberta(p_data_evento date, p_instante timestamptz) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog AS 'SELECT true'", /definição divergente de/],
  ["função com SECURITY DEFINER", "ALTER FUNCTION public.kidmais160_vinculo_falha(uuid, uuid, uuid, uuid, uuid, uuid) SECURITY DEFINER", /definição divergente de/],
  ["função a mais", "CREATE FUNCTION public.kidmais160_sobra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /funções kidmais160_\* a mais ou a menos/],
  ["CHECK de eventos sem os tipos do lembrete", `ALTER TABLE public.area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check, ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo IS NOT NULL)`, /CHECK de area_familia_eventos.tipo fora do formato da 160/],
];

test("160: o postcheck recusa a 160 incompleta ou alterada (um caso por transação, ROLLBACK)", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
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

test("160: o down espera a escrita concorrente e recusa com o registro de migrations ocupado", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com125) return t.skip("modelo sem a 125");
  if (!(await instalada())) await a.query(UP);
  // Registro de migrations ocupado (advisory lock da 160 noutra conexão): recusa sem esperar.
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('staging:160'))");
  try {
    await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 160 agora/, "registro ocupado");
  } finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('staging:160'))"); }
  assert.equal(await instalada(), true);

  // Escrita concorrente aberta (o lock de quem grava evento ou autorização): o down espera e só segue depois dela.
  await b.query("BEGIN");
  await b.query("LOCK TABLE public.area_familia_eventos IN ROW EXCLUSIVE MODE");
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
