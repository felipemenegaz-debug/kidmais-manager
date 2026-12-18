import test from "node:test";
import assert from "node:assert/strict";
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
  await recusa(PRE, /166 precheck: tabela do Pix por provedor já existe/, "precheck repetido");
  await recusa(UP, /166: tabela do Pix por provedor já existe/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_166/, "down sem confirmação");
  assert.deepEqual(await catalogo(), da166);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da165, "down volta ao catálogo da 165");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da166, "up de novo reproduz a 166");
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
