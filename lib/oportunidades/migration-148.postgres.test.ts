import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 148 (escopos de oportunidades no MCP e rascunho do follow-up) no PostgreSQL DESCARTÁVEL recriado do modelo 148.
 *
 * Travas: o aplicador roda a migration numa transação só, então ela não pode varrer tabela enquanto segura a trava
 * exclusiva. Os CHECKs novos entram NOT VALID (prova de que o ADD não varreu) e o down confere as linhas sob
 * SHARE ROW EXCLUSIVE (leitura segue livre; escrita espera). Ciclo: up repetido e precheck recusam sem mudar nada;
 * down → VALIDATE (estado exato da 126) → precheck → up → postcheck → catálogo idêntico.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const UP = readFileSync("database/migrations/20261202_148_mcp_followup.sql", "utf8");
const DOWN = readFileSync("database/rollback/20261202_148_mcp_followup_down.sql", "utf8");
const PRE = readFileSync("database/checks/20261202_148_precheck.sql", "utf8");
const POS = readFileSync("database/checks/20261202_148_postcheck.sql", "utf8");
const POS_126 = readFileSync("database/checks/20261118_126_postcheck.sql", "utf8");
const semTransacao = (sql: string) => sql.replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
const TABELAS = ["mcp_oauth_pedidos", "mcp_oauth_concessoes", "mcp_oauth_tokens"];
const VALIDAR_126 = TABELAS.map((t) => `ALTER TABLE public.${t} VALIDATE CONSTRAINT ${t}_escopos_check;`).join("\n");

let a: Client;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  await a.query(POS);
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    constraints: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
  };
}
const validados = async () => (await a.query<{ conname: string; convalidated: boolean }>(
  `SELECT conname, convalidated FROM pg_constraint WHERE conname = ANY($1::text[]) ORDER BY 1`,
  [[...TABELAS.map((t) => `${t}_escopos_check`), "oportunidades_acoes_rascunho_followup_check"]])).rows;
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("148: os CHECKs entram sem varredura (NOT VALID) e o ciclo up/down/up reproduz o catálogo", { skip: !opt(), timeout: 300_000 }, async () => {
  // Sem varredura sob a trava: os 4 CHECKs da 148 estão em vigor, mas não validados pelo ADD.
  assert.deepEqual(await validados(), [
    { conname: "mcp_oauth_concessoes_escopos_check", convalidated: false },
    { conname: "mcp_oauth_pedidos_escopos_check", convalidated: false },
    { conname: "mcp_oauth_tokens_escopos_check", convalidated: false },
    { conname: "oportunidades_acoes_rascunho_followup_check", convalidated: false },
  ]);
  const original = await catalogo();

  // Idempotência: precheck e up repetidos recusam e não mudam nada.
  await recusa(PRE, /Coluna do rascunho já presente/, "precheck com a 148 aplicada");
  await recusa(UP, /148: definição inesperada de escopos/, "up repetido");
  assert.deepEqual(await catalogo(), original, "o up recusado não altera nada");

  await a.query(DOWN);
  assert.equal((await a.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped")).rows[0].n, 0);
  assert.equal((await validados()).every((c) => !c.convalidated), true, "o down também troca sem varrer sob a trava exclusiva");
  await recusa(DOWN, /148 down: definição inesperada de escopos/, "down repetido");
  await recusa(PRE, /148 precheck: CHECK de escopos fora do formato da 126/, "precheck antes do VALIDATE: exige a 126 validada");

  // Passo posterior documentado (fora do aplicador): VALIDATE devolve o estado exato da 126.
  await a.query(VALIDAR_126);
  await a.query(POS_126);
  await a.query(PRE);

  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), original, "up/down/up: o catálogo volta idêntico");
  // O VALIDATE opcional depois da 148 também passa (nenhuma linha viola) e o postcheck aceita os dois estados.
  await a.query(`${TABELAS.map((t) => `ALTER TABLE public.${t} VALIDATE CONSTRAINT ${t}_escopos_check;`).join("\n")}
    ALTER TABLE public.oportunidades_acoes VALIDATE CONSTRAINT oportunidades_acoes_rascunho_followup_check;`);
  await a.query(POS);
});

test("148: o down confere as linhas sem bloquear leitura e recusa com escopo de oportunidades", { skip: !opt(), timeout: 300_000 }, async () => {
  const [conferencia] = semTransacao(DOWN).split("-- Troca (só catálogo)");
  assert.match(conferencia, /SHARE ROW EXCLUSIVE/);
  const b = await conectarDescartavel({ travar: false });
  try {
    await a.query("BEGIN");
    await a.query(conferencia);
    // Enquanto o down confere (trava tomada, transação aberta), outra sessão lê; a escrita espera e cai no lock_timeout.
    await b.query("SET lock_timeout = '300ms'");
    await b.query("SELECT count(*) FROM oportunidades_acoes");
    await b.query("SELECT count(*) FROM mcp_oauth_tokens");
    await b.query("BEGIN");
    await assert.rejects(b.query("LOCK TABLE oportunidades_acoes IN ROW EXCLUSIVE MODE"), (e) => (e as { code?: string }).code === "55P03");
    await b.query("ROLLBACK");
  } finally {
    await a.query("ROLLBACK");
    await encerrarDescartavel(b, false);
  }

  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO mcp_oauth_clientes (client_id, nome, redirect_uris, valido_ate)
      VALUES ('https://assistente.example.test/cimd.json', 'Assistente sintético', ARRAY['https://assistente.example.test/cb'], now() + interval '1 day')
      ON CONFLICT (client_id) DO NOTHING`);
    await a.query(`INSERT INTO mcp_oauth_pedidos (chave_hash, client_id, cliente_nome, redirect_uri, code_challenge, escopos, recurso, expira_em)
      VALUES ($1, 'https://assistente.example.test/cimd.json', 'Assistente sintético', 'https://assistente.example.test/cb', $2,
        ARRAY['agenda:read','oportunidades:read'], 'https://ia.fest.test/api/mcp', now() + interval '5 minutes')`, [randomBytes(32).toString("hex"), "a".repeat(43)]);
    await a.query("SAVEPOINT down");
    await assert.rejects(a.query(semTransacao(DOWN)), /148 down: há linhas em mcp_oauth_pedidos com escopo de oportunidades/);
    await a.query("ROLLBACK TO SAVEPOINT down");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
