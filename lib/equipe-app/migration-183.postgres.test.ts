import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 183 (excluir a própria conta do aplicativo) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 182: precheck, up e postcheck
 * passam; repetidos recusam sem alterar nada; conta inteira continua exigindo todos os dados e conta excluída não guarda nenhum; o down
 * sem confirmação, com o registro ocupado, com conta excluída ou com CHECK trocado recusa; o confirmado volta ao catálogo exato da
 * anterior. O postcheck da 171 confere pela sucessora de trecho da 183 enquanto ela estiver aplicada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261224_183_equipe_app_excluir_conta.sql"), DOWN = ler("rollback/20261224_183_equipe_app_excluir_conta_down.sql");
const PRE = ler("checks/20261224_183_precheck.sql"), POS = ler("checks/20261224_183_postcheck.sql"), POS171 = ler("checks/20261222_171_postcheck.sql");
const gen = createRequire(import.meta.url)("../../scripts/migration-generico-production.cjs") as { SUCESSORA_DE_TRECHO: Record<string, unknown>; aplicarTrechos(p: string, t: unknown, id: string): string };
const CONFIRMA = "SET kidmais.rollback_183 = 'remover-exclusao-sem-uso';";
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '-') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
const check = (nome: string) => (e: unknown) => (e as { code?: string; constraint?: string }).code === "23514" && (e as { constraint?: string }).constraint === nome;
const conta = async () => (await a.query<{ id: string }>(`INSERT INTO equipe_pessoas (cpf, nome, email, telefone, nascimento, termos_versao, privacidade_versao, aceite_em)
  VALUES (lpad((random() * 99999999999)::bigint::text, 11, '0'), 'Pessoa Sintética', 'pessoa@sintetico.test', '61900000000', '1990-01-01', 'v1', 'v1', clock_timestamp()) RETURNING id`)).rows[0].id;
const VAZIA = "cpf = NULL, nome = NULL, email = NULL, telefone = NULL, nascimento = NULL";

test("183: ciclo, conta inteira ou vazia, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await a.query(POS171);
  await recusa(POS, /183: ausente/, "postcheck antes da 183");
  await recusa(CONFIRMA + DOWN, /a 183 não está aplicada/, "down sem a 183");
  const id = await conta();
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  const nomes = (x: string[], y: string[]) => x.filter((l) => !y.includes(l)).map((l) => l.split(":")[0]).sort();
  const nn = (l: string) => !/_not_null$/.test(l);
  assert.deepEqual(nomes(depois.restricoes, antes.restricoes).filter(nn), ["equipe_app_eventos.kidmais183_eventos_tipo_check", "equipe_app_links.kidmais183_links_motivo_check", "equipe_pessoas.kidmais183_pessoas_exclusao_check"]);
  assert.deepEqual(nomes(antes.restricoes, depois.restricoes).filter(nn), ["equipe_app_eventos.kidmais171_eventos_tipo_check", "equipe_app_links.kidmais171_links_motivo_check"]);
  assert.deepEqual(nomes(depois.colunas, antes.colunas), ["cpf", "email", "excluida_em", "menor_na_exclusao", "nascimento", "nome", "telefone"].map((c) => "equipe_pessoas." + c));
  assert.deepEqual([depois.indices, depois.gatilhos], [antes.indices, antes.gatilhos]);

  // Conta inteira ou conta vazia: nada no meio.
  for (const c of ["cpf", "nome", "email", "telefone", "nascimento"]) await assert.rejects(a.query(`UPDATE equipe_pessoas SET ${c} = NULL WHERE id = $1`, [id]), check("kidmais183_pessoas_exclusao_check"), c);
  await assert.rejects(a.query("UPDATE equipe_pessoas SET menor_na_exclusao = false WHERE id = $1", [id]), check("kidmais183_pessoas_exclusao_check"));
  await assert.rejects(a.query("UPDATE equipe_pessoas SET excluida_em = clock_timestamp(), menor_na_exclusao = false WHERE id = $1", [id]), check("kidmais183_pessoas_exclusao_check"), "excluída com dados");
  await assert.rejects(a.query(`UPDATE equipe_pessoas SET ${VAZIA}, excluida_em = clock_timestamp() WHERE id = $1`, [id]), check("kidmais183_pessoas_exclusao_check"), "sem dizer se era menor");
  await assert.rejects(a.query(`UPDATE equipe_pessoas SET ${VAZIA}, excluida_em = criado_em - interval '1 day', menor_na_exclusao = false WHERE id = $1`, [id]), check("kidmais183_pessoas_exclusao_check"), "antes de existir");

  // Postcheck da 171: o histórico acusa, o vigente (quatro trechos da 183) passa.
  await recusa(POS171, /171: colunas de equipe_pessoas divergentes/, "histórico da 171");
  await a.query(gen.aplicarTrechos(POS171, gen.SUCESSORA_DE_TRECHO["171"], "171"));
  await recusa(PRE, /183 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /183: já aplicada/, "up repetido");
  assert.deepEqual(await catalogo(), depois);

  await recusa(DOWN, /183 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:183", "production:183"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 183 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  // CHECK trocado com o mesmo nome: o down recusa e preserva.
  await a.query("ALTER TABLE equipe_app_links DROP CONSTRAINT kidmais183_links_motivo_check, ADD CONSTRAINT kidmais183_links_motivo_check CHECK (motivo_fim <> '')");
  await recusa(CONFIRMA + DOWN, /183 rollback: restrições divergentes; nada removido/, "down com CHECK trocado");
  await a.query("ALTER TABLE equipe_app_links DROP CONSTRAINT kidmais183_links_motivo_check, ADD CONSTRAINT kidmais183_links_motivo_check CHECK (motivo_fim IN ('REEMITIDO', 'ENCERRADO_PELO_BUFFET', 'PROFISSIONAL_INATIVADO', 'EXCLUSAO_A_PEDIDO'))");
  assert.deepEqual(await catalogo(), depois);

  // Objeto posterior sobre as colunas da 183: o down recusa e ele sobrevive.
  for (const [cria, apaga] of [["CREATE INDEX posterior_183 ON equipe_pessoas (excluida_em)", "DROP INDEX posterior_183"],
    ["CREATE STATISTICS posterior_183 ON excluida_em, menor_na_exclusao FROM equipe_pessoas", "DROP STATISTICS posterior_183"]]) {
    await a.query(cria); const com = await catalogo();
    await recusa(CONFIRMA + DOWN, /outro objeto usa as colunas da 183; nada removido/, cria);
    assert.deepEqual(await catalogo(), com); await a.query(apaga);
  }

  // Conta excluída: a linha fica sem dados e o down recusa (os dados não voltam).
  await a.query(`UPDATE equipe_pessoas SET ${VAZIA}, excluida_em = clock_timestamp(), atualizado_em = clock_timestamp(), menor_na_exclusao = false WHERE id = $1`, [id]);
  await recusa(CONFIRMA + DOWN, /183 rollback: já há conta excluída/, "down com conta excluída");
  assert.deepEqual(await catalogo(), depois);
  await a.query("DELETE FROM equipe_pessoas WHERE id = $1", [id]);

  const outra = await conta();
  // Só uma tentativa com a data errada já impede a volta: o evento não cabe no CHECK da 171.
  await a.query("INSERT INTO equipe_app_eventos (pessoa_id, tipo, origem) VALUES ($1, 'EXCLUSAO_RECUSADA', 'SESSAO_APP')", [outra]);
  await recusa(CONFIRMA + DOWN, /tentativa de excluir/, "down com tentativa registrada");
  await a.query("DELETE FROM equipe_app_eventos WHERE pessoa_id = $1", [outra]);
  // Sessão com outros estilos de texto: o down fixa os dele e reconhece a 183 íntegra.
  await a.query(`SET quote_all_identifiers = on; SET "IntervalStyle" = 'iso_8601'; SET "DateStyle" = 'German'; SET "TimeZone" = 'America/Sao_Paulo'`);
  try { await a.query(CONFIRMA + DOWN); } finally { await a.query(`RESET quote_all_identifiers; RESET "IntervalStyle"; RESET "DateStyle"; RESET "TimeZone"`); }
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato da 182");
  await a.query(POS171);
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 183");
  await a.query(CONFIRMA + DOWN);
  await a.query("DELETE FROM equipe_pessoas WHERE id = $1", [outra]);
});
