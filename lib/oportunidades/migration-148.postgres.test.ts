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
 * exclusiva. Os CHECKs novos entram NOT VALID (prova de que o ADD não varreu). O down é feito em fases: a 1 instala as
 * restrições do estado da 126 NOT VALID (só catálogo), a 2 as valida com SHARE UPDATE EXCLUSIVE (escrita compatível
 * segue) e a 3 troca os nomes e tira a coluna (só catálogo). A desistência retira as restrições da fase 1.
 * Ciclo: up repetido e precheck recusam sem mudar nada; fases 1-2-3 → estado exato da 126 (postcheck da 126) → precheck
 * → up → postcheck → catálogo idêntico.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (arquivo: string) => readFileSync(arquivo, "utf8");
const UP = ler("database/migrations/20261202_148_mcp_followup.sql");
const F1 = ler("database/rollback/20261202_148_mcp_followup_down_1_restricoes.sql");
const F2 = ler("database/rollback/20261202_148_mcp_followup_down_2_validar.sql");
const F3 = ler("database/rollback/20261202_148_mcp_followup_down_3_troca.sql");
const DESISTIR = ler("database/rollback/20261202_148_mcp_followup_down_desistir.sql");
const PRE = ler("database/checks/20261202_148_precheck.sql");
const POS = ler("database/checks/20261202_148_postcheck.sql");
const POS_126 = ler("database/checks/20261118_126_postcheck.sql");
const semTransacao = (sql: string) => sql.replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
const TABELAS = ["mcp_oauth_pedidos", "mcp_oauth_concessoes", "mcp_oauth_tokens"];
/** Os comandos da fase 2, um por um (cada um é a própria transação quando rodado fora de BEGIN). */
/** O texto da fase 2 diz o que acontece numa recusa no meio: linhas preservadas, validações anteriores confirmadas. */
test("148 down: a fase 2 explica a recusa no meio (linhas preservadas, validações anteriores confirmadas, repetir ou desistir)", () => {
  assert.match(F2, /As linhas ficam como estavam/);
  assert.match(F2, /permanecem confirmadas/);
  assert.match(F2, /repetir esta fase inteira/);
  assert.match(F2, /down_desistir.sql/);
  assert.doesNotMatch(F2, /nada é alterado/);
});
const VALIDACOES = F2.split("\n").filter((l) => l.startsWith("ALTER TABLE"));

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
    constraints: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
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
const violada = (nome: string) => (e: unknown) => (e as { code?: string }).code === "23514" && (e as { constraint?: string }).constraint === nome;
async function pedidoOAuth(c: Client, escopos: string[]) {
  await c.query(`INSERT INTO mcp_oauth_clientes (client_id, nome, redirect_uris, valido_ate)
    VALUES ('https://assistente.example.test/cimd.json', 'Assistente sintético', ARRAY['https://assistente.example.test/cb'], now() + interval '1 day')
    ON CONFLICT (client_id) DO NOTHING`);
  await c.query(`INSERT INTO mcp_oauth_pedidos (chave_hash, client_id, cliente_nome, redirect_uri, code_challenge, escopos, recurso, expira_em)
    VALUES ($1, 'https://assistente.example.test/cimd.json', 'Assistente sintético', 'https://assistente.example.test/cb', $2,
      $3::text[], 'https://ia.fest.test/api/mcp', now() + interval '5 minutes')`, [randomBytes(32).toString("hex"), "a".repeat(43), escopos]);
}

test("148: os CHECKs entram sem varredura (NOT VALID) e o ciclo up/down em fases/up reproduz o catálogo", { skip: !opt(), timeout: 300_000 }, async () => {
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

  // Fase 1 só acrescenta restrições NOT VALID; repetir recusa; a fase 3 antes da validação recusa.
  await a.query(F1);
  const comRestricoes = await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_constraint
    WHERE conname = ANY($1::text[]) AND NOT convalidated`, [[...TABELAS.map((t) => `${t}_escopos_126_check`), "oportunidades_acoes_rascunho_vazio_check"]]);
  assert.equal(comRestricoes.rows[0].n, 4, "fase 1: as 4 restrições entram sem varredura");
  await recusa(F1, /148 down: a fase 1 já foi aplicada/, "fase 1 repetida");
  await recusa(F3, /restrição da fase 1 ausente, alterada ou não validada/, "fase 3 antes da fase 2");
  // Desistir antes ou depois da validação devolve exatamente a 148.
  await a.query(DESISTIR);
  assert.deepEqual(await catalogo(), original, "desistência após a fase 1");
  await a.query(F1);
  for (const v of VALIDACOES) await a.query(v);
  for (const v of VALIDACOES) await a.query(v); // repetir a fase 2 é seguro
  await a.query(DESISTIR);
  assert.deepEqual(await catalogo(), original, "desistência após a fase 2");

  // Fases 1, 2 e 3: estado exato da 126 (validado, sem passo posterior).
  await a.query(F1);
  for (const v of VALIDACOES) await a.query(v);
  await a.query(F3);
  assert.equal((await a.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped")).rows[0].n, 0);
  await a.query(POS_126);
  await recusa(F3, /148 down: definição inesperada de escopos/, "fase 3 repetida");
  await recusa(F1, /148 down: definição inesperada de escopos/, "fase 1 depois do rollback");
  await recusa(DESISTIR, /a fase 3 já foi aplicada/, "desistência depois da fase 3");
  await a.query(PRE);

  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), original, "up/down/up: o catálogo volta idêntico");
  // O VALIDATE opcional depois da 148 também passa (nenhuma linha viola) e o postcheck aceita os dois estados.
  await a.query(`${TABELAS.map((t) => `ALTER TABLE public.${t} VALIDATE CONSTRAINT ${t}_escopos_check;`).join("\n")}
    ALTER TABLE public.oportunidades_acoes VALIDATE CONSTRAINT oportunidades_acoes_rascunho_followup_check;`);
  await a.query(POS);
});

test("148 down: a validação não bloqueia escrita compatível, recusa a incompatível e recusa linha com escopo de oportunidades", { skip: !opt(), timeout: 300_000 }, async () => {
  const b = await conectarDescartavel({ travar: false });
  try {
    await a.query(F1);
    // Enquanto a fase 2 valida (trava tomada, transação aberta), outra sessão grava pedido OAuth compatível e mexe em
    // oportunidades_acoes; a escrita com escopo de oportunidades já é recusada pela restrição da fase 1.
    await a.query("BEGIN");
    for (const v of VALIDACOES) await a.query(v);
    await b.query("SET lock_timeout = '300ms'");
    await b.query("BEGIN");
    // A validação está de fato com a trava (outra validação esperaria e cai no lock_timeout)...
    await b.query("SAVEPOINT trava");
    await assert.rejects(b.query("LOCK TABLE mcp_oauth_tokens IN SHARE UPDATE EXCLUSIVE MODE"), (e) => (e as { code?: string }).code === "55P03");
    await b.query("ROLLBACK TO SAVEPOINT trava");
    // ...e mesmo assim a emissão compatível segue.
    await pedidoOAuth(b, ["agenda:read"]);
    await b.query("INSERT INTO mcp_oauth_tokens SELECT * FROM mcp_oauth_tokens WHERE false");
    await b.query("LOCK TABLE oportunidades_acoes IN ROW EXCLUSIVE MODE");
    await b.query("SAVEPOINT incompativel");
    await assert.rejects(pedidoOAuth(b, ["agenda:read", "oportunidades:read"]), violada("mcp_oauth_pedidos_escopos_126_check"));
    await b.query("ROLLBACK TO SAVEPOINT incompativel");
    await b.query("ROLLBACK");
    await a.query("ROLLBACK");
    await a.query(DESISTIR);
  } finally {
    await encerrarDescartavel(b, false);
  }

  // Linha com escopo de oportunidades gravada antes do rollback: a fase 2 recusa sem alterar nada e a desistência
  // devolve a 148.
  const antes = await catalogo();
  await a.query("BEGIN");
  try {
    await pedidoOAuth(a, ["agenda:read", "oportunidades:read"]);
    await a.query(semTransacao(F1));
    await a.query("SAVEPOINT validar");
    await assert.rejects(a.query(VALIDACOES[0]), violada("mcp_oauth_pedidos_escopos_126_check"));
    await a.query("ROLLBACK TO SAVEPOINT validar");
    await a.query(semTransacao(DESISTIR));
    assert.deepEqual(await catalogo(), antes, "a desistência devolve a 148 com a linha intacta");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM mcp_oauth_pedidos WHERE 'oportunidades:read' = ANY(escopos)")).rows[0].n, 1);
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
