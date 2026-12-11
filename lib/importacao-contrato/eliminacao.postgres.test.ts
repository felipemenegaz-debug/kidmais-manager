import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cenario, cpfValido, dia, executor, existe, id, importacao, type Cenario } from "../../scripts/integracao-importados-test-support.ts";
import { lerImportacao, substituirImportacaoCancelada } from "./repositorio-importacao.ts";

/**
 * A1 — eliminação controlada da importação por IA (migration 157) no PostgreSQL DESCARTÁVEL. Dados SINTÉTICOS.
 * Roda no modelo 155 (com a 118) e no 117 (sem a 118; no fim aplica a 118 DEPOIS da 157). A suíte aplica a 157.
 *   1. precheck, aplicação, postcheck, reaplicação recusada, down com a 158 instalada recusado mesmo com ia_eliminacoes
 *      vazia, down vazio aceito depois do down da 158 (guardas voltam à 055c/064) e reaplicação;
 *   2. não concluída → TUDO: bytes e nome somem, leitura e evidências somem, importação vira DESCARTADA com dados vazios;
 *      registro com as contagens; repetição devolve NULL;
 *   3. concluída → LEITURA (rotina) guarda PDF e registro do contrato; retenção TUDO recusada; PEDIDO TUDO apaga o PDF e
 *      mantém o registro do contrato;
 *   4. recusas: outra empresa, motivo/escopo, pedido sem referência, retenção da leitura sem conclusão, leitura em andamento;
 *   5. mesmo arquivo depois de eliminar abre documento novo; dois vivos com o mesmo hash, não; documento eliminado não
 *      recebe original, leitura nem importação; linha nova não nasce eliminada;
 *   6. acesso direto: sem a função, com configuração de outro registro, com registro certo mudando outro campo, linha já
 *      eliminada, registro imutável;
 *   7. down recusado com eliminação feita;
 *   8. 118 depois da 157 (só no modelo sem a 118);
 *   9. regras no registro (inserido à mão também), registro antigo reaproveitado, marca diferente da data do registro,
 *      escopo LEITURA no original, PEDIDO LEITURA, revisão recente, concluída só pelo vínculo da 061 (DESCARTADA pela 064),
 *      evidência em leitura eliminada e inserção concorrente com a eliminação;
 *  10. registro de outro documento criado na mesma transação, registro commitado por outra transação depois do início
 *      desta, retenção registrada e importação confirmada antes de esvaziar, e confirmação concorrente com a eliminação.
 *  11. 158 (no fim, depois dos casos da 157): precheck/pós/down, concluída que a 157 deixou vira candidata, leitura revisada
 *      da concluída sai com status/resultado/PDF, substituicao da 064 preservada e cancelamento depois da eliminação.
 * Fixture de tempo (documento RECEBIDO antigo) é gravada numa conexão à parte com session_replication_role = replica.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const PRE = ler("database/checks/20261210_157_precheck.sql");
const UP = ler("database/migrations/20261210_157_importacao_eliminacao.sql");
const POS = ler("database/checks/20261210_157_postcheck.sql");
const DOWN = ler("database/rollback/20261210_157_importacao_eliminacao_down.sql");
// 158: usados no caso 1 (antes da 1ª eliminação) e no caso 11.
const PRE158 = ler("database/checks/20261210_158_precheck.sql");
const UP158 = ler("database/migrations/20261210_158_importacao_concluida_eliminacao.sql");
const POS158 = ler("database/checks/20261210_158_postcheck.sql");
const DOWN158 = ler("database/rollback/20261210_158_importacao_concluida_eliminacao_down.sql");
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let f: Client;
let com118 = false;

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  f = await conectarDescartavel({ travar: false });
  await f.query("SET session_replication_role = replica");
  com118 = await existe(a, "ia_importacao_usos");
});
test.after(async () => {
  if (f) await encerrarDescartavel(f, false);
  if (a) await encerrarDescartavel(a);
});

const recusa = async (p: Promise<unknown>, padrao: RegExp) => {
  await assert.rejects(p, padrao);
  await a.query("ROLLBACK").catch(() => undefined);
};
const eliminar = async (empresa: string, documento: string, motivo: string, escopo: string, pedido: string | null = null, por: string | null = null) =>
  (await a.query<{ r: string | null }>(`SELECT kidmais_157_eliminar_documento($1, $2, $3, $4, $5, $6)::text AS r`, [empresa, documento, motivo, escopo, pedido, por])).rows[0].r;
const funcaoDoGatilho = async (tabela: string, gatilho: string) =>
  (await a.query<{ f: string }>(`SELECT tgfoid::regprocedure::text AS f FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname = $2`, [tabela, gatilho])).rows[0]?.f;
const original = async (doc: string) => (await a.query<{ conteudo: Buffer | null; nome_original: string; tamanho_bytes: number; sha256: string; eliminado_em: string | null; eliminacao_id: string | null }>(
  `SELECT conteudo, nome_original, tamanho_bytes::int AS tamanho_bytes, sha256, eliminado_em::text, eliminacao_id::text FROM ia_documento_originais WHERE documento_id = $1`, [doc])).rows;
const extracoes = async (doc: string) => (await a.query<{ id: string; resultado: unknown; eliminacao_id: string | null }>(
  `SELECT id::text, resultado, eliminacao_id::text FROM ia_extracoes WHERE documento_id = $1`, [doc])).rows;
const evidencias = async (doc: string) => Number((await a.query<{ n: string }>(
  `SELECT count(*) AS n FROM ia_evidencias v JOIN ia_extracoes x ON x.id = v.extracao_id WHERE x.documento_id = $1`, [doc])).rows[0].n);
const importacoes = async (doc: string) => (await a.query<{ id: string; status: string; versao: number; dados: unknown; resultado: { contratoHistorico?: unknown } | null; eliminacao_id: string | null }>(
  `SELECT id::text, status, versao, dados, resultado, eliminacao_id::text FROM ia_importacoes WHERE documento_id = $1 ORDER BY criado_em`, [doc])).rows;
const docMarca = async (doc: string) => (await a.query<{ e: string | null }>(`SELECT eliminacao_id::text AS e FROM ia_documentos WHERE id = $1`, [doc])).rows[0].e;
const registro = async (rid: string) => (await a.query<{ motivo: string; escopo: string; pedido_ref: string | null; originais: number; extracoes: number; evidencias: number; importacoes: number }>(
  `SELECT motivo, escopo, pedido_ref, originais, extracoes, evidencias, importacoes FROM ia_eliminacoes WHERE id = $1`, [rid])).rows[0];
const evento = () => ({ data: dia(40), inicio: "14:00", fim: "18:00" });
/** Confirmação da importação como o motor grava (EM_REVISAO → IMPORTADA, cliente e registro do contrato). */
// Espera outra conexão ficar parada numa trava (pg_stat_activity), em vez de um tempo fixo.
async function esperarTrava(db: Client) {
  for (let i = 0; i < 200; i += 1) {
    await db.query("SELECT pg_stat_clear_snapshot()");
    const { rows } = await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'");
    if (rows[0].n > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("nenhuma conexão ficou esperando trava em 10 s");
}

async function confirmar(db: Client, c: Cenario, imp: string) {
  const cliente = await id(db, `INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente 157', $1::uuid, '11999990000', '11999990000', $2) RETURNING id`, [c.empresa, cpfValido()]);
  await db.query(`UPDATE ia_importacoes SET status = 'IMPORTADA', versao = versao + 1, cliente_id = $2::uuid, resultado = $3::jsonb WHERE id = $1::uuid`,
    [imp, cliente, JSON.stringify({ clienteId: cliente, clienteAcao: "CRIAR", contratoHistorico: {}, pendencias: [], importadoEm: new Date().toISOString(), importadoPor: c.usuario })]);
}

/** Documento EXTRAIDO com original (bytes dados), leitura com resultado, duas evidências e importação EM_REVISAO com dados. */
async function documentoLido(c: Cenario, pdf = Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`), revisaoRecente = false) {
  const doc = await id(a, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id`, [c.empresa, c.usuario]);
  const orig = await id(a, `INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
     VALUES ($1::uuid, $2::uuid, 1, 'Contrato Maria Silva.pdf', 'application/pdf', $3, encode(sha256($4), 'hex'), $4, $5::uuid) RETURNING id`, [doc, c.empresa, pdf.length, pdf, c.usuario]);
  const extr = await id(a, `INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', '{"cliente":{"nome":"Maria Silva"}}'::jsonb, 'e157', now(), now()) RETURNING id`, [doc, c.empresa, orig]);
  await a.query(`INSERT INTO ia_evidencias (extracao_id, empresa_id, campo, pagina, trecho, conferida) VALUES ($1, $2, 'cliente.nome', 1, 'Maria Silva', true), ($1, $2, 'evento.data', 1, '10/02', false)`, [extr, c.empresa]);
  await a.query(`UPDATE ia_documentos SET status = 'EXTRAIDO' WHERE id = $1`, [doc]);
  const imp = await id(a, `INSERT INTO ia_importacoes (documento_id, empresa_id, extracao_id, status, versao, dados, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 'EM_REVISAO', 1, '{"cliente":{"nome":"Maria Silva"}}'::jsonb, $4::uuid) RETURNING id`,
    [doc, c.empresa, extr, c.usuario]);
  // Revisão parada há 2 dias (a retenção não esvazia revisão mexida há menos de 1 dia).
  if (!revisaoRecente) await f.query(`UPDATE ia_importacoes SET atualizado_em = clock_timestamp() - interval '2 days' WHERE id = $1`, [imp]);
  return { doc, orig, extr, imp, pdf };
}
/** Importação concluída (IMPORTADA, com o registro do contrato em resultado), com uma evidência e documento EXTRAIDO. */
async function documentoConcluido(c: Cenario) {
  const i = await importacao(a, c, evento());
  await a.query(`INSERT INTO ia_evidencias (extracao_id, empresa_id, campo, pagina, trecho, conferida) VALUES ($1, $2, 'cliente.nome', 1, 'Cliente 061', true)`, [i.extracao, c.empresa]);
  await a.query(`UPDATE ia_documentos SET status = 'EXTRAIDO' WHERE id = $1`, [i.documento]);
  return i;
}

test("157: precheck, aplicação, postcheck, reaplicação recusada, down vazio aceito e reaplicação", { skip: !opt(), timeout: 120_000 }, async () => {
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  await recusa(a.query(UP), /157 já aplicada/);
  await recusa(a.query(PRE), /157 já presente ou divergente/);
  assert.equal(await funcaoDoGatilho("ia_importacoes", "ia_importacoes_055_guarda_trg"), "kidmais_157_importacao_guarda()");
  // P3 da A4 (Astra r4/r5): antes da 1ª eliminação (ia_eliminacoes vazia), o down da 157 com a 158 instalada recusa pela
  // 158, não pela eliminação feita; revertida a 158, o mesmo down passa.
  await a.query(PRE158);
  await a.query(UP158);
  await a.query(POS158);
  assert.equal((await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM ia_eliminacoes`)).rows[0].n, 0);
  await recusa(a.query(DOWN), /Rollback 157: a 158 está instalada; rodar antes o rollback da 158/);
  assert.equal((await a.query(`SELECT to_regprocedure('kidmais_158_dados_eliminados(jsonb)') IS NOT NULL AND to_regclass('ia_eliminacoes') IS NOT NULL AS ok`)).rows[0].ok, true);
  await a.query(DOWN158);
  assert.equal((await a.query(`SELECT to_regprocedure('kidmais_158_dados_eliminados(jsonb)') IS NULL AS n`)).rows[0].n, true);
  await a.query(POS);
  await a.query(DOWN);
  assert.equal(await funcaoDoGatilho("ia_documentos", "ia_documentos_055_guarda_trg"), "kidmais_055_documento_guarda()");
  assert.equal(await funcaoDoGatilho("ia_evidencias", "ia_evidencias_055_imutavel_trg"), "kidmais_055_somente_insercao()");
  assert.equal(await funcaoDoGatilho("ia_importacoes", "ia_importacoes_055_guarda_trg"), "kidmais_064_importacao_guarda()");
  assert.equal((await a.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ia_documento_originais_hash_uk'`)).rowCount, 1);
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  // Sem eliminação, as regras da 055c/064 seguem iguais: original e evidência imutáveis, sem DELETE.
  const c = await cenario(a);
  const d = await documentoLido(c);
  await recusa(a.query(`UPDATE ia_documento_originais SET nome_original = 'x.pdf' WHERE id = $1`, [d.orig]), /ia_documento_originais é somente inserção/);
  await recusa(a.query(`DELETE FROM ia_evidencias WHERE extracao_id = $1`, [d.extr]), /ia_evidencias é somente inserção/);
  await recusa(a.query(`DELETE FROM ia_documentos WHERE id = $1`, [d.doc]), /ia_documentos não é apagado/);
  await recusa(a.query(`DELETE FROM ia_importacoes WHERE id = $1`, [d.imp]), /ia_importacoes não é apagada/);
  await recusa(a.query(`UPDATE ia_documentos SET status = 'FALHOU' WHERE id = $1`, [d.doc]), /Estado final do documento não muda/);
  await a.query(`UPDATE ia_importacoes SET versao = 2, dados = '{"x":1}'::jsonb WHERE id = $1`, [d.imp]);
});

test("157 não concluída → TUDO: conteúdo some, esqueleto fica, registro com contagens, repetição devolve NULL", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const rid = await eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO");
  assert.ok(rid);
  const [o] = await original(d.doc);
  assert.equal(o.conteudo, null);
  assert.equal(o.nome_original, "eliminado");
  assert.equal(o.tamanho_bytes, d.pdf.length);
  assert.match(o.sha256, /^[0-9a-f]{64}$/);
  assert.equal(o.eliminacao_id, rid);
  const [x] = await extracoes(d.doc);
  assert.equal(x.resultado, null);
  assert.equal(x.eliminacao_id, rid);
  assert.equal(await evidencias(d.doc), 0);
  const [i] = await importacoes(d.doc);
  assert.deepEqual([i.status, i.versao, i.dados, i.eliminacao_id], ["DESCARTADA", 2, {}, rid]);
  assert.equal(await docMarca(d.doc), rid);
  assert.deepEqual(await registro(rid), { motivo: "RETENCAO_NAO_CONCLUIDA", escopo: "TUDO", pedido_ref: null, originais: 1, extracoes: 1, evidencias: 2, importacoes: 1 });
  assert.equal((await a.query(`SELECT current_setting('kidmais.eliminacao_157', true) AS s`)).rows[0].s, "");
  assert.equal(await eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"), null);
  assert.equal(await eliminar(c.empresa, d.doc, "PEDIDO", "TUDO", "pedido 1"), null);
  assert.equal(Number((await a.query(`SELECT count(*) AS n FROM ia_eliminacoes WHERE documento_id = $1`, [d.doc])).rows[0].n), 1);
  await a.query(POS);
});

test("157 concluída: LEITURA guarda PDF e registro do contrato; retenção TUDO recusada; PEDIDO TUDO apaga o PDF", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const i = await documentoConcluido(c);
  const antes = (await importacoes(i.documento))[0];
  await recusa(eliminar(c.empresa, i.documento, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação concluída: o original fica com o contrato/);
  const leitura = await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA");
  assert.ok(leitura);
  const [o] = await original(i.documento);
  assert.ok(o.conteudo && o.conteudo.length > 0);
  assert.equal(o.nome_original, "contrato.pdf");
  assert.equal(o.eliminacao_id, null);
  assert.equal((await extracoes(i.documento))[0].resultado, null);
  assert.equal(await evidencias(i.documento), 0);
  assert.deepEqual((await importacoes(i.documento))[0], antes);
  assert.deepEqual(antes.resultado?.contratoHistorico, JSON.parse(JSON.stringify(i.snapshot)));
  assert.equal(await docMarca(i.documento), null);
  assert.deepEqual(await registro(leitura), { motivo: "RETENCAO_LEITURA_CONCLUIDA", escopo: "LEITURA", pedido_ref: null, originais: 0, extracoes: 1, evidencias: 1, importacoes: 0 });
  assert.equal(await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), null);
  const pedido = await eliminar(c.empresa, i.documento, "PEDIDO", "TUDO", "  titular pediu em 10/12  ", c.usuario);
  assert.ok(pedido);
  const [o2] = await original(i.documento);
  assert.equal(o2.conteudo, null);
  assert.equal(o2.eliminacao_id, pedido);
  assert.deepEqual((await importacoes(i.documento))[0], antes);
  assert.equal(await docMarca(i.documento), pedido);
  assert.deepEqual(await registro(pedido), { motivo: "PEDIDO", escopo: "TUDO", pedido_ref: "titular pediu em 10/12", originais: 1, extracoes: 0, evidencias: 0, importacoes: 0 });
  assert.equal((await a.query(`SELECT solicitado_por::text AS s FROM ia_eliminacoes WHERE id = $1`, [pedido])).rows[0].s, c.usuario);
  await a.query(POS);
});

test("157 recusas: outra empresa, motivo/escopo, pedido sem referência, retenção da leitura sem conclusão, leitura em andamento", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const outra = await cenario(a);
  const d = await documentoLido(c);
  await recusa(eliminar(outra.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Documento não encontrado nesta empresa/);
  await recusa(eliminar(c.empresa, randomUUID(), "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Documento não encontrado nesta empresa/);
  await recusa(eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "LEITURA"), /Motivo e escopo inválidos/);
  await recusa(eliminar(c.empresa, d.doc, "QUALQUER", "TUDO"), /Motivo e escopo inválidos/);
  await recusa(eliminar(c.empresa, d.doc, "PEDIDO", "TUDO"), /Pedido exige referência/);
  await recusa(eliminar(c.empresa, d.doc, "PEDIDO", "TUDO", "  "), /Pedido exige referência/);
  await recusa(eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO", "ref"), /Pedido exige referência/);
  await recusa(eliminar(c.empresa, d.doc, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), /Retenção da leitura vale só para importação concluída/);
  assert.equal(Number((await a.query(`SELECT count(*) AS n FROM ia_eliminacoes WHERE documento_id = $1`, [d.doc])).rows[0].n), 0);
  assert.ok((await original(d.doc))[0].conteudo);
  // RECEBIDO recente: a leitura pode estar em andamento. Parado há mais de 1 dia: elimina.
  const r = await id(a, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id`, [c.empresa, c.usuario]);
  const pdf = Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`);
  await a.query(`INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
     VALUES ($1::uuid, $2::uuid, 1, 'a.pdf', 'application/pdf', $3, encode(sha256($4), 'hex'), $4, $5::uuid)`, [r, c.empresa, pdf.length, pdf, c.usuario]);
  await recusa(eliminar(c.empresa, r, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Leitura em andamento/);
  await f.query(`UPDATE ia_documentos SET enviado_em = clock_timestamp() - interval '25 hours' WHERE id = $1`, [r]);
  const rid = await eliminar(c.empresa, r, "RETENCAO_NAO_CONCLUIDA", "TUDO");
  assert.deepEqual(await registro(rid!), { motivo: "RETENCAO_NAO_CONCLUIDA", escopo: "TUDO", pedido_ref: null, originais: 1, extracoes: 0, evidencias: 0, importacoes: 0 });
});

test("157 hash e documento eliminado: arquivo reenviado abre documento novo; eliminado não recebe nada; linha não nasce eliminada", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const outro = await cenario(a);
  await documentoLido(outro, d.pdf); // o mesmo arquivo em outra empresa sempre pôde
  await recusa(documentoLido(c, d.pdf), /ia_documento_originais_hash_vivo_uk/);
  await eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO");
  const novo = await documentoLido(c, d.pdf);
  assert.ok((await original(novo.doc))[0].conteudo);
  await recusa(documentoLido(c, d.pdf), /ia_documento_originais_hash_vivo_uk/);
  await recusa(a.query(`INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
     VALUES ($1::uuid, $2::uuid, 2, 'b.pdf', 'application/pdf', 3, encode(sha256('abc'::bytea), 'hex'), 'abc'::bytea, $3::uuid)`, [d.doc, c.empresa, c.usuario]), /Documento eliminado não recebe ia_documento_originais/);
  await recusa(a.query(`INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', NULL, 'e157', now(), now())`, [d.doc, c.empresa, d.orig]), /Documento eliminado não recebe ia_extracoes/);
  await recusa(a.query(`INSERT INTO ia_importacoes (documento_id, empresa_id, extracao_id, status, versao, dados, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 'EM_REVISAO', 1, '{}'::jsonb, $4::uuid)`,
    [d.doc, c.empresa, d.extr, c.usuario]), /Documento eliminado não recebe ia_importacoes/);
  await recusa(a.query(`INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por, eliminado_em, eliminacao_id) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid, now(), gen_random_uuid())`,
    [c.empresa, c.usuario]), /Linha nova não nasce eliminada/);
  // Documento que só teve a leitura eliminada (LEITURA) continua vivo: recebe leitura nova.
  const i = await documentoConcluido(c);
  await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA");
  const o = (await original(i.documento))[0];
  assert.ok(o.conteudo);
  const origId = (await a.query<{ id: string }>(`SELECT id::text FROM ia_documento_originais WHERE documento_id = $1`, [i.documento])).rows[0].id;
  await a.query(`INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', '{}'::jsonb, 'e157b', now(), now())`, [i.documento, c.empresa, origId]);
});

test("157 acesso direto: sem a função, configuração de outro registro, campo a mais, linha eliminada e registro imutável", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const e = await documentoLido(c);
  const ridE = (await eliminar(c.empresa, e.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"))!;
  // Sem configuração: a guarda de sempre.
  await recusa(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.orig, ridE]),
    /ia_documento_originais é somente inserção/);
  await recusa(a.query(`UPDATE ia_documentos SET eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.doc, ridE]), /Eliminação só pela função da 157/);
  // Configuração com o registro de OUTRO documento: a FK composta e a guarda recusam.
  await a.query("BEGIN");
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridE]);
  await recusa(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.extr, ridE]), /ia_extracoes é somente inserção/);
  // Configuração com id inventado.
  const falso = randomUUID();
  await a.query("BEGIN");
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [falso]);
  await recusa(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.extr, falso]), /ia_extracoes é somente inserção/);
  // Registro certo (inserido à mão: deixa rastro), mas mudando outro campo junto: recusado.
  await a.query("BEGIN");
  const ridD = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id`, [c.empresa, d.doc]);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridD]);
  await assert.rejects(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', content_type = 'text/plain', eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.orig, ridD]),
    /ia_documento_originais é somente inserção/);
  await a.query("ROLLBACK");
  await a.query("BEGIN");
  const ridD2 = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id`, [c.empresa, d.doc]);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridD2]);
  await assert.rejects(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'outro', eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.orig, ridD2]),
    /ia_documento_originais_conteudo_check|somente inserção/);
  await a.query("ROLLBACK");
  await a.query("BEGIN");
  const ridD3 = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id`, [c.empresa, d.doc]);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridD3]);
  // Evidência só sai com a extração já marcada; importação só esvazia (sem versão avançando, recusada).
  await assert.rejects(a.query(`DELETE FROM ia_evidencias WHERE extracao_id = $1`, [d.extr]), /ia_evidencias é somente inserção/);
  await a.query("ROLLBACK");
  await a.query("BEGIN");
  const ridD4 = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id`, [c.empresa, d.doc]);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridD4]);
  await assert.rejects(a.query(`UPDATE ia_importacoes SET dados = '{}'::jsonb, status = 'DESCARTADA', eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [d.imp, ridD4]),
    /Eliminação só pela função da 157|Versão da importação só avança/);
  await a.query("ROLLBACK");
  // Nada mudou no documento vivo.
  assert.ok((await original(d.doc))[0].conteudo);
  assert.equal(await evidencias(d.doc), 2);
  // Linha eliminada não muda mais, nem a marca sai.
  await recusa(a.query(`UPDATE ia_documento_originais SET nome_original = 'de volta.pdf' WHERE documento_id = $1`, [e.doc]), /ia_documento_originais é somente inserção/);
  await recusa(a.query(`UPDATE ia_documentos SET eliminado_em = NULL, eliminacao_id = NULL WHERE id = $1`, [e.doc]), /Eliminação só pela função da 157/);
  await recusa(a.query(`UPDATE ia_importacoes SET versao = versao + 1, eliminado_em = NULL, eliminacao_id = NULL WHERE documento_id = $1`, [e.doc]), /Eliminação só pela função da 157/);
  // Registro imutável.
  await recusa(a.query(`UPDATE ia_eliminacoes SET pedido_ref = 'x' WHERE id = $1`, [ridE]), /ia_eliminacoes é somente inserção \(157\)/);
  await recusa(a.query(`DELETE FROM ia_eliminacoes WHERE id = $1`, [ridE]), /ia_eliminacoes é somente inserção \(157\)/);
  await recusa(a.query(`TRUNCATE ia_eliminacoes`), /ia_eliminacoes é somente inserção \(157\)|cannot truncate/);
  // Função sem EXECUTE para PUBLIC.
  assert.equal((await a.query(`SELECT has_function_privilege('public', 'kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)', 'EXECUTE') AS p`)).rows[0].p, false);
});

test("157 regras no registro e na marca: à mão também, registro antigo, data, escopo, PEDIDO LEITURA, revisão recente", { skip: !opt() }, async () => {
  const c = await cenario(a);
  // Revisão mexida há menos de 1 dia: a retenção recusa, o pedido elimina.
  const r = await documentoLido(c, undefined, true);
  await recusa(eliminar(c.empresa, r.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação em revisão/);
  await recusa(a.query(`INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0)`, [c.empresa, r.doc]), /Importação em revisão/);
  assert.ok(await eliminar(c.empresa, r.doc, "PEDIDO", "TUDO", "pedido 157-1"));
  // PEDIDO LEITURA em não concluída: leitura e importação esvaziam; PDF e documento ficam.
  const p = await documentoLido(c);
  const ridP = (await eliminar(c.empresa, p.doc, "PEDIDO", "LEITURA", "pedido 157-2"))!;
  assert.deepEqual(await registro(ridP), { motivo: "PEDIDO", escopo: "LEITURA", pedido_ref: "pedido 157-2", originais: 0, extracoes: 1, evidencias: 2, importacoes: 1 });
  assert.ok((await original(p.doc))[0].conteudo);
  assert.equal(await docMarca(p.doc), null);
  assert.equal((await importacoes(p.doc))[0].status, "DESCARTADA");
  // Evidência nova em leitura eliminada: recusada.
  await recusa(a.query(`INSERT INTO ia_evidencias (extracao_id, empresa_id, campo, pagina, trecho, conferida) VALUES ($1, $2, 'x', 1, 'x', false)`, [p.extr, c.empresa]),
    /Leitura eliminada não recebe ia_evidencias/);
  // Registro antigo (outra transação) reaproveitado: recusado, mesmo com a marca igual à data dele.
  const antigo = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridP])).rows[0].e;
  await a.query("BEGIN");
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridP]);
  await assert.rejects(a.query(`UPDATE ia_documentos SET eliminado_em = $2::timestamptz, eliminacao_id = $3, atualizado_em = $2::timestamptz WHERE id = $1`, [p.doc, antigo, ridP]),
    /Eliminação só pela função da 157/);
  await a.query("ROLLBACK");
  // Registro novo à mão: a data é sempre a do relógio; marca diferente dela, recusada; escopo LEITURA não apaga o original.
  const m = await documentoLido(c);
  await a.query("BEGIN");
  const ridM = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, pedido_ref, originais, extracoes, evidencias, importacoes, executado_em)
    VALUES ($1, $2, 'PEDIDO', 'LEITURA', 'pedido 157-3', 0, 0, 0, 0, '2000-01-01') RETURNING id`, [c.empresa, m.doc]);
  const quando = (await a.query<{ e: string; novo: boolean }>(`SELECT executado_em::text AS e, executado_em >= transaction_timestamp() AS novo FROM ia_eliminacoes WHERE id = $1`, [ridM])).rows[0];
  assert.equal(quando.novo, true);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridM]);
  await assert.rejects(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = now(), eliminacao_id = $2 WHERE id = $1`, [m.extr, ridM]), /ia_extracoes é somente inserção/);
  await a.query("ROLLBACK");
  await a.query("BEGIN");
  const ridL = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, pedido_ref, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'PEDIDO', 'LEITURA', 'pedido 157-3b', 0, 0, 0, 0) RETURNING id`, [c.empresa, m.doc]);
  const eL = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridL])).rows[0].e;
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridL]);
  await assert.rejects(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [m.orig, ridL, eL]),
    /ia_documento_originais é somente inserção/, "registro LEITURA não apaga o original");
  await a.query("ROLLBACK");
  await a.query("BEGIN");
  const ridM2 = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, pedido_ref, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'PEDIDO', 'LEITURA', 'pedido 157-4', 0, 0, 0, 0) RETURNING id`, [c.empresa, m.doc]);
  const e2 = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridM2])).rows[0].e;
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridM2]);
  await a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [m.extr, ridM2, e2]); // com rastro, só esvazia
  await a.query("ROLLBACK");
  // Concluída à mão com motivo de retenção TUDO: o gatilho do registro recusa.
  const i = await documentoConcluido(c);
  await recusa(a.query(`INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0)`, [c.empresa, i.documento]), /Importação concluída/);
  assert.ok((await original(i.documento))[0].conteudo);
});

test("157 concluída só pelo vínculo da 061 (DESCARTADA pela 064 após o cancelamento): retenção TUDO recusada, registro do contrato fica", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const i = await documentoConcluido(c);
  // Transição da 064 (contrato cancelado) gravada como fixture: IMPORTADA → DESCARTADA, vínculo da 061 intacto.
  // Vínculo da 061 (fixture: só as colunas; as FKs e os gatilhos de integração ficam fora com replica).
  const orig = (await a.query<{ id: string; sha256: string }>(`SELECT id::text, sha256 FROM ia_documento_originais WHERE documento_id = $1`, [i.documento])).rows[0];
  await f.query(`INSERT INTO contrato_importacoes (empresa_id, importacao_id, cliente_id, fechamento_id, contrato_id, contrato_versao_id, documento_original_id, documento_sha256,
       situacao_contrato, financeiro_declarado, agenda_a_partir_de, data_evento, horario_inicio, horario_fim, decisoes, declaracao, chave_idempotencia, payload_hash,
       conferido_por, conferido_papel, conferido_em, request_id)
     VALUES ($1, $2, $3, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $4, $5, 'VIGENTE', 'NAO_CONFERIDO', current_date, current_date, '14:00', '18:00', '{}'::jsonb,
       'Declaração sintética da fixture 157.', gen_random_uuid(), $5, $6, 'ADMINISTRATIVO', now(), gen_random_uuid())`,
    [c.empresa, i.id, i.cliente, orig.id, orig.sha256, c.usuario]);
  // Como o código da 064: o resultado anterior vai para dados->'substituicao' (a 055d exige resultado e cliente nulos).
  await f.query(`UPDATE ia_importacoes SET status = 'DESCARTADA', versao = versao + 1, dados = jsonb_build_object('substituicao', resultado), resultado = NULL, cliente_id = NULL WHERE documento_id = $1`, [i.documento]);
  const antes = await importacoes(i.documento);
  assert.equal(antes[0].status, "DESCARTADA");
  await recusa(eliminar(c.empresa, i.documento, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação concluída/);
  const rid = (await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.equal((await registro(rid)).importacoes, 0);
  const depois = await importacoes(i.documento);
  assert.deepEqual(depois[0].dados, antes[0].dados);
  assert.ok((depois[0].dados as { substituicao?: unknown }).substituicao, "registro do contrato preservado em dados");
  assert.equal(depois[0].eliminacao_id, null);
  assert.ok((await original(i.documento))[0].conteudo);
});

test("157 concorrência: leitura nova espera a eliminação em curso e é recusada depois dela", { skip: !opt(), timeout: 30_000 }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const g = await conectarDescartavel({ travar: false });
  try {
    await a.query("BEGIN");
    assert.ok(await eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"));
    let terminou = false;
    const concorrente = g.query(`INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', '{}'::jsonb, 'e157c', now(), now())`, [d.doc, c.empresa, d.orig])
      .then(() => { terminou = true; return null; }, (e: Error) => { terminou = true; return e; });
    await esperarTrava(a);
    assert.equal(terminou, false, "a inserção espera a trava do documento");
    await a.query("COMMIT");
    const erro = await concorrente;
    assert.match(String(erro?.message), /Documento eliminado não recebe ia_extracoes/);
  } finally {
    await encerrarDescartavel(g, false);
  }
});

test("157 registro da transação e motivo conferido na mudança (P3-1, P3-2, P3-6)", { skip: !opt(), timeout: 30_000 }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const o = await documentoLido(c);
  // Registro de OUTRO documento criado nesta mesma transação: a data não basta para recusar; o documento recusa.
  await a.query("BEGIN");
  const ridO = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id`, [c.empresa, o.doc]);
  const eO = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridO])).rows[0].e;
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridO]);
  await assert.rejects(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [d.extr, ridO, eO]),
    /ia_extracoes_eliminacao_fk|ia_extracoes é somente inserção/);
  await a.query("ROLLBACK");
  // Registro commitado por OUTRA transação depois do início desta (P3-1): a data passaria; a transação gravada recusa.
  const g = await conectarDescartavel({ travar: false });
  try {
    await a.query("BEGIN");
    await a.query("SELECT 1");
    const ridG = (await g.query<{ id: string }>(`INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
      VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 0, 0, 0, 0) RETURNING id::text`, [c.empresa, d.doc])).rows[0].id;
    const eG = (await a.query<{ e: string; depois: boolean }>(`SELECT executado_em::text AS e, executado_em >= transaction_timestamp() AS depois FROM ia_eliminacoes WHERE id = $1`, [ridG])).rows[0];
    assert.equal(eG.depois, true, "a data do registro alheio é posterior ao início desta transação");
    await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridG]);
    await assert.rejects(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [d.extr, ridG, eG.e]),
      /ia_extracoes é somente inserção/);
    await a.query("ROLLBACK");
  } finally {
    await encerrarDescartavel(g, false);
  }
  // Registro de retenção à mão, importação confirmada em seguida (P3-2): o PDF não sai, nem a leitura.
  await a.query("BEGIN");
  const ridR = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 1, 1, 2, 0) RETURNING id`, [c.empresa, d.doc]);
  const eR = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridR])).rows[0].e;
  await confirmar(a, c, d.imp);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridR]);
  await assert.rejects(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [d.orig, ridR, eR]),
    /ia_documento_originais é somente inserção/, "retenção não apaga o PDF de importação confirmada depois do registro");
  await a.query("ROLLBACK");
  // Mesmo caso pelo vínculo da 061 (fixture), que sempre é possível montar: a retenção registrada antes não esvazia.
  const v = await documentoLido(c);
  await a.query("BEGIN");
  const ridV = await id(a, `INSERT INTO ia_eliminacoes (empresa_id, documento_id, motivo, escopo, originais, extracoes, evidencias, importacoes)
    VALUES ($1, $2, 'RETENCAO_NAO_CONCLUIDA', 'TUDO', 1, 1, 2, 1) RETURNING id`, [c.empresa, v.doc]);
  const eV = (await a.query<{ e: string }>(`SELECT executado_em::text AS e FROM ia_eliminacoes WHERE id = $1`, [ridV])).rows[0].e;
  await a.query(`SET LOCAL session_replication_role = replica`);
  const origV = (await a.query<{ sha256: string }>(`SELECT sha256 FROM ia_documento_originais WHERE id = $1`, [v.orig])).rows[0].sha256;
  await a.query(`INSERT INTO contrato_importacoes (empresa_id, importacao_id, cliente_id, fechamento_id, contrato_id, contrato_versao_id, documento_original_id, documento_sha256,
       situacao_contrato, financeiro_declarado, agenda_a_partir_de, data_evento, horario_inicio, horario_fim, decisoes, declaracao, chave_idempotencia, payload_hash,
       conferido_por, conferido_papel, conferido_em, request_id)
     VALUES ($1, $2, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $3, $4, 'VIGENTE', 'NAO_CONFERIDO', current_date, current_date, '14:00', '18:00', '{}'::jsonb,
       'Declaração sintética da fixture 157.', gen_random_uuid(), $4, $5, 'ADMINISTRATIVO', now(), gen_random_uuid())`, [c.empresa, v.imp, v.orig, origV, c.usuario]);
  await a.query(`SET LOCAL session_replication_role = origin`);
  await a.query(`SELECT set_config('kidmais.eliminacao_157', $1, true)`, [ridV]);
  await a.query('SAVEPOINT s157');
  await assert.rejects(a.query(`UPDATE ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [v.orig, ridV, eV]),
    /ia_documento_originais é somente inserção/, "PDF da importação concluída depois do registro de retenção fica");
  await a.query('ROLLBACK TO SAVEPOINT s157');
  await assert.rejects(a.query(`UPDATE ia_extracoes SET resultado = NULL, eliminado_em = $3::timestamptz, eliminacao_id = $2 WHERE id = $1`, [v.extr, ridV, eV]),
    /ia_extracoes é somente inserção/);
  await a.query("ROLLBACK");
  assert.ok((await original(v.doc))[0].conteudo);
});

test("157 concorrência: confirmação da importação durante a eliminação dá Eliminação divergente e nada muda", { skip: !opt(), timeout: 30_000 }, async () => {
  const c = await cenario(a);
  const d = await documentoLido(c);
  const g = await conectarDescartavel({ travar: false });
  try {
    // A confirmação (EM_REVISAO → IMPORTADA) trava a linha da importação; a eliminação conta a importação como não
    // concluída, espera a trava no UPDATE e, depois do COMMIT da confirmação, não a acha mais: a contagem diverge.
    await g.query("BEGIN");
    await confirmar(g, c, d.imp);
    let terminou = false;
    const elim = eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO").then(() => { terminou = true; return null; }, (e: Error) => { terminou = true; return e; });
    await esperarTrava(g);
    assert.equal(terminou, false, "a eliminação espera a trava da importação");
    await g.query("COMMIT");
    const erro = await elim;
    assert.match(String(erro?.message), /Eliminação divergente em ia_importacoes/);
    assert.ok((await original(d.doc))[0].conteudo, "nada eliminado");
    assert.equal(await evidencias(d.doc), 2);
    assert.equal((await importacoes(d.doc))[0].status, "IMPORTADA");
    assert.equal(Number((await a.query(`SELECT count(*) AS n FROM ia_eliminacoes WHERE documento_id = $1`, [d.doc])).rows[0].n), 0, "registro desfeito com a transação");
    // Depois da confirmação, a retenção do não concluído é recusada de vez; a da leitura passa e o PDF fica.
    await recusa(eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação concluída/);
    assert.ok(await eliminar(c.empresa, d.doc, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"));
    assert.ok((await original(d.doc))[0].conteudo);
  } finally {
    await encerrarDescartavel(g, false);
  }
});

test("157 down recusado com eliminação feita", { skip: !opt() }, async () => {
  await recusa(a.query(DOWN), /há eliminação registrada/);
  await a.query(POS);
});

test("157 com a 118: antes (modelo 155) ou aplicada depois (modelo 117)", { skip: !opt(), timeout: 120_000 }, async () => {
  if (!com118) {
    await a.query(ler("database/checks/20261104_118_precheck.sql"));
    await a.query(ler("database/migrations/20261104_118_importacao_cotas.sql"));
    await a.query(ler("database/checks/20261104_118_postcheck.sql"));
  }
  assert.equal(await existe(a, "ia_importacao_usos"), true);
  await a.query(POS);
  const c = await cenario(a);
  const d = await documentoLido(c);
  await a.query(`INSERT INTO ia_importacao_cotas (empresa_id) VALUES ($1) ON CONFLICT DO NOTHING`, [c.empresa]);
  assert.ok(await eliminar(c.empresa, d.doc, "RETENCAO_NAO_CONCLUIDA", "TUDO"));
  await documentoLido(c, d.pdf);
});

// ---------------------------------------------------------------------------------------------------------------------
// 158 (leitura revisada da importação concluída): aplicada depois de todos os casos da 157 acima, que seguem provando a
// 157 sozinha. A concluída perde dados (menos a substituicao da 064); status, resultado, vínculo e PDF ficam.
const LEITURA_REVISADA = { cliente: { nome: "Lia Souza", cpf: "52998224725" }, evento: { data: "2027-02-10" } };
const checkDaImportacao = async () => (await a.query<{ d: string }>(
  `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'ia_importacoes'::regclass AND conname = 'ia_importacoes_eliminacao_check'`)).rows[0].d;
/** Concluída (IMPORTADA, registro do contrato em resultado) com a leitura revisada em dados, como a tela grava. */
async function concluidaComLeitura(c: Cenario) {
  const i = await documentoConcluido(c);
  await f.query(`UPDATE ia_importacoes SET dados = $2::jsonb WHERE id = $1`, [i.id, JSON.stringify(LEITURA_REVISADA)]);
  return i;
}
/** Vínculo da 061 (fixture com replica, como no caso da 157 acima). */
async function vinculo061(c: Cenario, i: { id: string; documento: string; cliente: string }) {
  const orig = (await a.query<{ id: string; sha256: string }>(`SELECT id::text, sha256 FROM ia_documento_originais WHERE documento_id = $1`, [i.documento])).rows[0];
  await f.query(`INSERT INTO contrato_importacoes (empresa_id, importacao_id, cliente_id, fechamento_id, contrato_id, contrato_versao_id, documento_original_id, documento_sha256,
       situacao_contrato, financeiro_declarado, agenda_a_partir_de, data_evento, horario_inicio, horario_fim, decisoes, declaracao, chave_idempotencia, payload_hash,
       conferido_por, conferido_papel, conferido_em, request_id)
     VALUES ($1, $2, $3, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $4, $5, 'VIGENTE', 'NAO_CONFERIDO', current_date, current_date, '14:00', '18:00', '{}'::jsonb,
       'Declaração sintética da fixture 158.', gen_random_uuid(), $5, $6, 'ADMINISTRATIVO', now(), gen_random_uuid())`,
    [c.empresa, i.id, i.cliente, orig.id, orig.sha256, c.usuario]);
}
/** Cancelamento como o código da 064: dados || {substituicao: resultado}, resultado e cliente nulos (fixture com replica; o CHECK vale igual). */
const cancelar064 = (imp: string) =>
  f.query(`UPDATE ia_importacoes SET status = 'DESCARTADA', versao = versao + 1, dados = dados || jsonb_build_object('substituicao', resultado), resultado = NULL, cliente_id = NULL WHERE id = $1`, [imp]);

test("158: precheck, aplicação, postcheck, reaplicação recusada, down antes da 1ª concluída, e a concluída que a 157 deixou vira candidata", { skip: !opt(), timeout: 120_000 }, async () => {
  // Como em staging: concluída com a leitura já eliminada pela 157 e dados ainda cheios.
  const c = await cenario(a);
  const x = await concluidaComLeitura(c);
  const r157 = (await eliminar(c.empresa, x.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.equal((await registro(r157)).importacoes, 0);
  assert.deepEqual((await importacoes(x.documento))[0].dados, LEITURA_REVISADA);
  assert.equal(await eliminar(c.empresa, x.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), null);
  await a.query(PRE158);
  await a.query(UP158);
  await a.query(POS158);
  await recusa(a.query(UP158), /158 já aplicada/);
  await recusa(a.query(PRE158), /158 já presente ou divergente/);
  // r3 P2 do recorte A4: o down da 157 com a 158 instalada recusa pela 158 (a guarda vem antes da de eliminação feita) e
  // não muda nada: as funções da 158 seguem lá.
  await recusa(a.query(DOWN), /Rollback 157: a 158 está instalada; rodar antes o rollback da 158/);
  assert.equal((await a.query(`SELECT to_regprocedure('kidmais_158_dados_eliminados(jsonb)') IS NOT NULL AND to_regclass('ia_eliminacoes') IS NOT NULL AS ok`)).rows[0].ok, true);
  assert.match(await checkDaImportacao(), /IMPORTADA/);
  // Down sem concluída eliminada: volta o CHECK e os corpos da 157; as funções da 158 somem.
  await a.query(DOWN158);
  assert.doesNotMatch(await checkDaImportacao(), /IMPORTADA/);
  assert.equal((await a.query(`SELECT to_regprocedure('kidmais_158_dados_eliminados(jsonb)') IS NULL AS n`)).rows[0].n, true);
  assert.equal(await eliminar(c.empresa, x.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), null);
  await a.query(PRE158);
  await a.query(UP158);
  await a.query(POS158);
  // Com a 158, a mesma concluída tem o que eliminar: só a leitura revisada da importação.
  const antes = (await importacoes(x.documento))[0];
  const r158 = (await eliminar(c.empresa, x.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.ok(r158);
  assert.deepEqual(await registro(r158), { motivo: "RETENCAO_LEITURA_CONCLUIDA", escopo: "LEITURA", pedido_ref: null, originais: 0, extracoes: 0, evidencias: 0, importacoes: 1 });
  const [depois] = await importacoes(x.documento);
  assert.deepEqual([depois.status, depois.versao, depois.dados, depois.eliminacao_id], ["IMPORTADA", antes.versao + 1, {}, r158]);
  assert.deepEqual(depois.resultado, antes.resultado);
  assert.ok((await original(x.documento))[0].conteudo);
  assert.equal(await docMarca(x.documento), null);
  assert.equal(await eliminar(c.empresa, x.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), null);
  // Down recusado: a leitura revisada da concluída não volta.
  await recusa(a.query(DOWN158), /há importação concluída eliminada/);
  await a.query(POS158);
  await a.query(POS);
});

test("158 concluída: uma eliminação leva leitura, evidências e a leitura revisada; status, resultado e PDF ficam; TUDO segue recusado", { skip: !opt() }, async () => {
  const c = await cenario(a);
  const i = await concluidaComLeitura(c);
  const antes = (await importacoes(i.documento))[0];
  await recusa(eliminar(c.empresa, i.documento, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação concluída: o original fica com o contrato/);
  const rid = (await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.deepEqual(await registro(rid), { motivo: "RETENCAO_LEITURA_CONCLUIDA", escopo: "LEITURA", pedido_ref: null, originais: 0, extracoes: 1, evidencias: 1, importacoes: 1 });
  const [depois] = await importacoes(i.documento);
  assert.deepEqual([depois.status, depois.versao, depois.dados, depois.eliminacao_id], ["IMPORTADA", antes.versao + 1, {}, rid]);
  assert.deepEqual(depois.resultado?.contratoHistorico, JSON.parse(JSON.stringify(i.snapshot)));
  assert.equal((await extracoes(i.documento))[0].resultado, null);
  assert.equal(await evidencias(i.documento), 0);
  assert.equal((await original(i.documento))[0].nome_original, "contrato.pdf");
  // A importação eliminada não muda mais por fora (a guarda da 064 recusa antes) e, mesmo sem os gatilhos, o CHECK
  // da 158 não deixa a leitura voltar.
  await recusa(a.query(`UPDATE ia_importacoes SET versao = versao + 1, dados = '{"x":1}'::jsonb WHERE id = $1`, [i.id]), /Importação encerrada não muda|eliminacao_check|Eliminação/);
  await recusa(f.query(`UPDATE ia_importacoes SET dados = '{"x":1}'::jsonb WHERE id = $1`, [i.id]), /ia_importacoes_eliminacao_check/);
  // PEDIDO TUDO depois: só o PDF sai; a importação já está sem leitura e não conta de novo.
  const pedido = (await eliminar(c.empresa, i.documento, "PEDIDO", "TUDO", "titular pediu em 10/12", c.usuario))!;
  assert.deepEqual(await registro(pedido), { motivo: "PEDIDO", escopo: "TUDO", pedido_ref: "titular pediu em 10/12", originais: 1, extracoes: 0, evidencias: 0, importacoes: 0 });
  assert.equal((await importacoes(i.documento))[0].status, "IMPORTADA");
  await a.query(POS158);
});

test("158 com a 064: substituicao preservada; cancelamento depois da eliminação passa pelo CHECK", { skip: !opt() }, async () => {
  // (a) cancelada antes: DESCARTADA com vínculo, dados = leitura + substituicao → fica só a substituicao.
  const c = await cenario(a);
  const i = await concluidaComLeitura(c);
  await vinculo061(c, i);
  await cancelar064(i.id);
  const antes = (await importacoes(i.documento))[0];
  assert.equal(antes.status, "DESCARTADA");
  await recusa(eliminar(c.empresa, i.documento, "RETENCAO_NAO_CONCLUIDA", "TUDO"), /Importação concluída/);
  const rid = (await eliminar(c.empresa, i.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.equal((await registro(rid)).importacoes, 1);
  const [depois] = await importacoes(i.documento);
  const substituicao = (antes.dados as { substituicao: unknown }).substituicao;
  assert.ok(substituicao);
  assert.deepEqual([depois.status, depois.dados, depois.eliminacao_id], ["DESCARTADA", { substituicao }, rid]);
  // (b) cancelada depois: IMPORTADA eliminada pela 158 e depois cancelada pelo CÓDIGO da 064 (substituirImportacaoCancelada),
  //     na conexão normal, com a guarda da 157/064 e o CHECK da 158 ativos (r4 P3). Só o predicado "contrato cancelado?" é
  //     trocado dentro da transação (o vínculo da fixture aponta para um contrato sintético), como no teste L1; ROLLBACK no fim.
  const j = await concluidaComLeitura(c);
  await vinculo061(c, j);
  const r2 = (await eliminar(c.empresa, j.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  const marcada = (await importacoes(j.documento))[0];
  assert.deepEqual([marcada.status, marcada.dados, marcada.eliminacao_id], ["IMPORTADA", {}, r2]);
  await a.query("BEGIN");
  try {
    assert.equal((await a.query<{ r: string }>("SELECT current_setting('session_replication_role') AS r")).rows[0].r, "origin", "gatilhos ativos");
    await a.query(`CREATE OR REPLACE FUNCTION kidmais064_contrato_cancelado(importacao uuid) RETURNS boolean
      LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT importacao = '${j.id}'::uuid $$`);
    const db = executor(a);
    const lida = (await lerImportacao(db, c.empresa, j.id, true))!;
    assert.equal(await substituirImportacaoCancelada(db, c.empresa, lida, c.usuario), true, "064 escreveu na eliminada");
    const [k] = await importacoes(j.documento);
    assert.deepEqual([k.status, k.versao, k.eliminacao_id, k.resultado], ["DESCARTADA", marcada.versao + 1, r2, null]);
    assert.deepEqual(Object.keys(k.dados as object), ["substituicao"]);
    const sub = (k.dados as { substituicao: { resultado: unknown; clienteId: string } }).substituicao;
    assert.deepEqual(sub.resultado, marcada.resultado, "o registro do contrato cancelado fica na substituicao");
    assert.equal(JSON.stringify(k.dados).includes("Lia Souza"), false, "a leitura revisada não volta");
    // Pela conexão normal, a eliminada cancelada não recebe leitura de volta (guarda ou CHECK) nem muda o status de novo.
    await a.query("SAVEPOINT s1");
    await assert.rejects(a.query(`UPDATE ia_importacoes SET versao = versao + 1, dados = dados || '{"extracao":{}}'::jsonb WHERE id = $1`, [j.id]), /Importação encerrada não muda|eliminacao_check/);
    await a.query("ROLLBACK TO SAVEPOINT s1");
    assert.equal(await eliminar(c.empresa, j.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"), null);
  } finally {
    await a.query("ROLLBACK");
  }
  assert.equal((await importacoes(j.documento))[0].status, "IMPORTADA", "ROLLBACK devolveu o predicado e a linha");
  // (c) concluída sem leitura revisada (dados vazios): nada a eliminar na importação.
  const z = await documentoConcluido(c);
  const r3 = (await eliminar(c.empresa, z.documento, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"))!;
  assert.equal((await registro(r3)).importacoes, 0);
  assert.equal((await importacoes(z.documento))[0].eliminacao_id, null);
  await a.query(POS158);
});
