import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, portaDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregar, cenario, dia, executor, id, importacao, type Cenario } from "../../scripts/integracao-importados-test-support.ts";
import { candidatosRetencao, eliminarDocumento, processarRetencao, type PosicaoRetencao, type Transacao } from "./eliminacao.ts";

/**
 * A2 — retenção de 30 dias, script a pedido e leitura do eliminado, no PostgreSQL DESCARTÁVEL. Dados SINTÉTICOS.
 *   1. sem a 157: a rotina não escreve (null), o original e a última leitura seguem como hoje;
 *   2. candidatos: não concluída antiga → TUDO, recente → fora; concluída antiga → LEITURA; já eliminada → fora;
 *   3. o ciclo elimina, repetir não muda nada; a leitura eliminada aparece como eliminada e o PDF concluído fica;
 *   4. o mesmo arquivo depois de eliminado abre documento novo;
 *   5. script a pedido: simulação não grava; aplicado elimina o original do contrato, que passa a "eliminado em";
 *      protocolo do pedido no registro; recusa sai da lista fechada;
 *   6. com a 158: a concluída que a 157 deixou com a leitura revisada volta a ser candidata e perde só dados.
 * Fixture de tempo (atividade antiga) é gravada numa conexão à parte com session_replication_role = replica.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const exigir = createRequire(import.meta.url);
type Importados = typeof import("../contratos/importados.ts");
type Repositorio = typeof import("./repositorio-documentos.ts");
let a: Client;
let f: Client;
let imp: Importados;
let repo: Repositorio;

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  f = await conectarDescartavel({ travar: false });
  await f.query("SET session_replication_role = replica");
  imp = carregar<Importados>("lib/contratos/importados.ts");
  repo = carregar<Repositorio>("lib/importacao-contrato/repositorio-documentos.ts");
});
test.after(async () => {
  if (f) await encerrarDescartavel(f, false);
  if (a) await encerrarDescartavel(a);
});

const transacao: Transacao = async (trabalho) => {
  await a.query("BEGIN");
  try {
    const r = await trabalho(executor(a));
    await a.query("COMMIT");
    return r;
  } catch (e) {
    await a.query("ROLLBACK");
    throw e;
  }
};

/** Documento lido e em revisão (não concluído), com original, leitura, evidência e importação EM_REVISAO. */
async function documentoLido(c: Cenario) {
  const pdf = Buffer.from(`%PDF-1.4\n% A2 ${randomUUID()}\n%%EOF\n`);
  const sha = createHash("sha256").update(pdf).digest("hex");
  const doc = await id(a, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id`, [c.empresa, c.usuario]);
  const orig = await id(a, `INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
     VALUES ($1::uuid, $2::uuid, 1, 'Contrato Ana.pdf', 'application/pdf', $3, $4, $5, $6::uuid) RETURNING id`, [doc, c.empresa, pdf.length, sha, pdf, c.usuario]);
  const extr = await id(a, `INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', '{"cliente":{"nome":"Ana"}}'::jsonb, 'a2', now(), now()) RETURNING id`, [doc, c.empresa, orig]);
  await a.query(`INSERT INTO ia_evidencias (extracao_id, empresa_id, campo, pagina, trecho, conferida) VALUES ($1, $2, 'cliente.nome', 1, 'Ana', true)`, [extr, c.empresa]);
  await a.query(`UPDATE ia_documentos SET status = 'EXTRAIDO' WHERE id = $1`, [doc]);
  const i = await id(a, `INSERT INTO ia_importacoes (documento_id, empresa_id, extracao_id, status, versao, dados, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 'EM_REVISAO', 1, '{"cliente":{"nome":"Ana"}}'::jsonb, $4::uuid) RETURNING id`,
    [doc, c.empresa, extr, c.usuario]);
  return { doc, orig, extr, imp: i, pdf, sha };
}
/** Importação concluída (IMPORTADA, com registro do contrato), com uma evidência e documento EXTRAIDO. */
async function documentoConcluido(c: Cenario) {
  const i = await importacao(a, c, { data: dia(40), inicio: "14:00", fim: "18:00" });
  await a.query(`INSERT INTO ia_evidencias (extracao_id, empresa_id, campo, pagina, trecho, conferida) VALUES ($1, $2, 'cliente.nome', 1, 'Cliente', true)`, [i.extracao, c.empresa]);
  await a.query(`UPDATE ia_documentos SET status = 'EXTRAIDO' WHERE id = $1`, [i.documento]);
  return i;
}
/** Atividade antiga: envio, leitura e revisão recuam `dias` (sem gatilhos, conexão à parte). */
async function envelhecer(doc: string, dias: number) {
  await f.query(`UPDATE ia_documentos SET enviado_em = enviado_em - make_interval(days => $2) WHERE id = $1`, [doc, dias]);
  await f.query(`UPDATE ia_extracoes SET iniciado_em = iniciado_em - make_interval(days => $2), concluido_em = concluido_em - make_interval(days => $2) WHERE documento_id = $1`, [doc, dias]);
  await f.query(`UPDATE ia_importacoes SET atualizado_em = atualizado_em - make_interval(days => $2) WHERE documento_id = $1`, [doc, dias]);
}
const conteudo = async (doc: string) => (await a.query<{ c: Buffer | null }>(`SELECT conteudo AS c FROM ia_documento_originais WHERE documento_id = $1`, [doc])).rows[0].c;
const alvosDe = async (docs: string[]) => (await candidatosRetencao(executor(a))).filter((x) => docs.includes(x.documentoId));
/** O script de pedido rodando contra o cluster descartável (identidade conferida pelo banco e pela porta). */
async function scriptNoDescartavel() {
  const script = exigir("../../scripts/importacao-eliminar-pedido.cjs");
  const { Client } = exigir("pg");
  const banco = (await a.query<{ db: string }>("SELECT current_database() AS db")).rows[0].db;
  const ambiente = {
    nome: "staging",
    alvo: (app: string) => ({ host: "127.0.0.1", port: portaDescartavel(), user: "kidmais_descartavel", database: banco, password: "", application_name: app }),
    sqlIdentidade: "SELECT current_database() AS db, inet_server_port() AS port",
    identidade: (l: { db: string; port: number }) => { if (l.db !== banco || Number(l.port) !== portaDescartavel()) throw new Error("BANCO"); },
  };
  return (empresa: string, argv: string[], log: (t: string) => void) => script.executar(["--ambiente", "staging", "--empresa", empresa, ...argv], {}, { ambiente, Client, log });
}
const instalada = async () => (await a.query<{ ok: boolean }>(`SELECT to_regclass('public.ia_eliminacoes') IS NOT NULL AS ok`)).rows[0].ok;

test("A2 sem a 157: a rotina não escreve; original, detalhe e última leitura como hoje", { skip: !opt() }, async () => {
  assert.equal(await instalada(), false, "o modelo começa sem a 157");
  const c = await cenario(a);
  const d = await documentoLido(c);
  await envelhecer(d.doc, 40);
  assert.equal(await processarRetencao({ transacao }), null);
  assert.ok(await conteudo(d.doc));
  const x = await repo.ultimaExtracao(executor(a), c.empresa, d.doc);
  assert.ok(x && !x.eliminada);
  const i = await documentoConcluido(c);
  const o = await imp.originalDoContratoImportado(executor(a), c.empresa, i.id);
  assert.ok(o && "conteudo" in o);
  const det = await imp.detalheContratoImportado(executor(a), c.empresa, dia(0), i.id, "ADMINISTRATIVO");
  assert.equal(det?.documento?.eliminadoEm, null);
});

test("A2 com a 157: candidatos, ciclo idempotente, leitura eliminada e arquivo reenviado", { skip: !opt(), timeout: 120_000 }, async () => {
  await a.query(ler("database/checks/20261210_157_precheck.sql"));
  await a.query(ler("database/migrations/20261210_157_importacao_eliminacao.sql"));
  await a.query(ler("database/checks/20261210_157_postcheck.sql"));
  const c = await cenario(a);
  const velho = await documentoLido(c);
  const novo = await documentoLido(c);
  const concl = await documentoConcluido(c);
  const outra = await cenario(a);
  const deOutra = await documentoLido(outra);
  await envelhecer(velho.doc, 31);
  await envelhecer(novo.doc, 29);
  await envelhecer(concl.documento, 31);
  await envelhecer(deOutra.doc, 31);
  const docs = [velho.doc, novo.doc, concl.documento, deOutra.doc];
  assert.deepEqual((await alvosDe(docs)).map((x) => [x.documentoId, x.empresaId, x.motivo, x.escopo]).sort(), [
    [velho.doc, c.empresa, "RETENCAO_NAO_CONCLUIDA", "TUDO"],
    [concl.documento, c.empresa, "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"],
    [deOutra.doc, outra.empresa, "RETENCAO_NAO_CONCLUIDA", "TUDO"],
  ].sort());

  const r1 = await processarRetencao({ transacao });
  assert.ok(r1 && r1.eliminados >= 3 && r1.falhas === 0, JSON.stringify(r1));
  assert.equal(await conteudo(velho.doc), null);
  assert.ok(await conteudo(novo.doc), "recente fica");
  assert.ok(await conteudo(concl.documento), "o PDF da importação concluída fica com o contrato");
  assert.equal(await conteudo(deOutra.doc), null);
  assert.deepEqual(await alvosDe(docs), [], "nada mais a eliminar");
  const r2 = await processarRetencao({ transacao });
  assert.ok(r2 && r2.eliminados === 0 && r2.falhas === 0, JSON.stringify(r2));
  assert.equal(Number((await a.query(`SELECT count(*) AS n FROM ia_eliminacoes WHERE documento_id = ANY($1::uuid[])`, [docs])).rows[0].n), 3);

  // Leitura eliminada: aparece como eliminada (a revisão recusa reabrir); o original da concluída segue legível.
  const x = await repo.ultimaExtracao(executor(a), c.empresa, concl.documento);
  assert.ok(x?.eliminada);
  assert.equal(await repo.lerOriginal(executor(a), c.empresa, velho.doc), null);
  assert.ok(await repo.lerOriginal(executor(a), c.empresa, concl.documento));
  const det = await imp.detalheContratoImportado(executor(a), c.empresa, dia(0), concl.id, "ADMINISTRATIVO");
  assert.equal(det?.documento?.eliminadoEm, null);

  // O mesmo arquivo depois de eliminado abre documento novo; o vivo é reaproveitado.
  const arquivo = (pdf: Buffer, sha: string) => ({ contentType: "application/pdf" as const, nomeSeguro: "contrato.pdf", tamanhoBytes: pdf.length, sha256: sha, bytes: new Uint8Array(pdf) });
  const reenviado = await repo.registrarDocumento(executor(a), { empresaId: c.empresa, usuarioId: c.usuario, arquivo: arquivo(velho.pdf, velho.sha) });
  assert.equal(reenviado.existente, false);
  assert.notEqual(reenviado.documentoId, velho.doc);
  const vivo = await repo.registrarDocumento(executor(a), { empresaId: c.empresa, usuarioId: c.usuario, arquivo: arquivo(novo.pdf, novo.sha) });
  assert.deepEqual([vivo.existente, vivo.documentoId], [true, novo.doc]);
});

test("A2 script a pedido: simulação não grava; aplicado elimina o original do contrato com protocolo", { skip: !opt(), timeout: 60_000 }, async () => {
  if (!await instalada()) { await a.query(ler("database/checks/20261210_157_precheck.sql")); await a.query(ler("database/migrations/20261210_157_importacao_eliminacao.sql")); }
  const script = exigir("../../scripts/importacao-eliminar-pedido.cjs");
  const { Client } = exigir("pg");
  const banco = (await a.query<{ db: string }>("SELECT current_database() AS db")).rows[0].db;
  const ambiente = {
    nome: "staging",
    alvo: (app: string) => ({ host: "127.0.0.1", port: portaDescartavel(), user: "kidmais_descartavel", database: banco, password: "", application_name: app }),
    sqlIdentidade: "SELECT current_database() AS db, inet_server_port() AS port",
    identidade: (l: { db: string; port: number }) => { if (l.db !== banco || Number(l.port) !== portaDescartavel()) throw new Error("BANCO"); },
  };
  const c = await cenario(a);
  const i = await documentoConcluido(c);
  const logs: string[] = [];
  const rodar = (argv: string[]) => script.executar(["--ambiente", "staging", "--empresa", c.empresa, ...argv], {}, { ambiente, Client, log: (t: string) => logs.push(t) });

  assert.deepEqual(await rodar(["--importacao", i.id]), { modo: "LER", documento: i.documento });
  assert.ok(logs.some((l) => /^DOCUMENTO .* concluida=SIM/.test(l)), logs.join("\n"));
  assert.ok(await conteudo(i.documento), "simulação não grava");

  const r = await rodar(["--importacao", i.id, "--aplicar-autorizado", "--pedido", "SUP-2026/0042", "--solicitado-por", c.usuario]);
  assert.equal(r.modo, "APLICAR");
  assert.match(logs.at(-1)!, /^ELIMINACAO [0-9a-f-]{36} escopo=TUDO originais=1 extracoes=1 evidencias=1 importacoes=0$/);
  assert.equal(await conteudo(i.documento), null);
  const reg = (await a.query(`SELECT motivo, escopo, pedido_ref, solicitado_por::text AS por FROM ia_eliminacoes WHERE id = $1`, [r.eliminacao])).rows[0];
  assert.deepEqual(reg, { motivo: "PEDIDO", escopo: "TUDO", pedido_ref: "SUP-2026/0042", por: c.usuario });

  // O contrato fica; o original passa a "eliminado em" (a rota responde 410 com essa data).
  const o = await imp.originalDoContratoImportado(executor(a), c.empresa, i.id);
  assert.ok(o && "eliminadoEm" in o && o.eliminadoEm);
  const det = await imp.detalheContratoImportado(executor(a), c.empresa, dia(0), i.id, "ADMINISTRATIVO");
  assert.ok(det?.documento?.eliminadoEm);
  assert.equal(det?.documento?.nome, "documento");

  // Repetir não muda nada; outra empresa não acha o documento.
  await rodar(["--documento", i.documento, "--aplicar-autorizado", "--pedido", "SUP-2026/0042"]);
  assert.match(logs.at(-1)!, /^SEM_MUDANCA/);
  const outra = await cenario(a);
  await assert.rejects(script.executar(["--ambiente", "staging", "--empresa", outra.empresa, "--documento", i.documento, "--aplicar-autorizado", "--pedido", "SUP-1"], {}, { ambiente, Client, log: () => {} }),
    (e: { codigo?: number; saida?: string }) => e.codigo === 1 && /^(DOCUMENTO_NAO_ENCONTRADO|RECUSADO DOCUMENTO_NAO_ENCONTRADO)/.test(String(e.saida)));
});

test("A2 com a 158: a concluída que guarda a leitura revisada volta a ser candidata e perde só dados", { skip: !opt(), timeout: 120_000 }, async () => {
  if (!await instalada()) {
    await a.query(ler("database/checks/20261210_157_precheck.sql"));
    await a.query(ler("database/migrations/20261210_157_importacao_eliminacao.sql"));
  }
  const tem158 = async () => (await a.query<{ ok: boolean }>(`SELECT to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL AS ok`)).rows[0].ok;
  assert.equal(await tem158(), false, "a suíte aplica a 158 aqui");
  const c = await cenario(a);
  const x = await documentoConcluido(c);
  await f.query(`UPDATE ia_importacoes SET dados = '{"cliente":{"nome":"Ana Revisada"}}'::jsonb WHERE id = $1`, [x.id]);
  await envelhecer(x.documento, 31);
  // Só a 157 (como em staging hoje): o ciclo leva a leitura, a importação concluída fica com dados e o documento sai da lista.
  assert.deepEqual((await alvosDe([x.documento])).map((t) => t.motivo), ["RETENCAO_LEITURA_CONCLUIDA"]);
  await processarRetencao({ transacao });
  assert.deepEqual(await alvosDe([x.documento]), []);
  const dados = async () => (await a.query<{ dados: unknown; status: string }>(`SELECT dados, status FROM ia_importacoes WHERE id = $1`, [x.id])).rows[0];
  assert.deepEqual(await dados(), { dados: { cliente: { nome: "Ana Revisada" } }, status: "IMPORTADA" });
  // P3 da correção (r2): a prévia do script no MESMO documento, logo antes e logo depois da 158. Antes, a 157 não elimina a
  // leitura revisada da concluída: a contagem é zero (a coluna é a constante do estado sem a 158). Depois, conta 1.
  const rodarScript = await scriptNoDescartavel();
  const previa = async () => { const l: string[] = []; await rodarScript(c.empresa, ["--documento", x.documento], (t) => l.push(t)); return l; };
  const antes = await previa();
  assert.ok(antes[0].includes("importacoes_concluidas_com_leitura=0") && antes[0].endsWith("migration_158=NAO"), antes.join("\n"));
  assert.ok(antes.includes("PREVISAO LEITURA: extracoes=0 evidencias=0 importacoes_abertas=0 importacoes_concluidas_com_leitura=0; original fica"), antes.join("\n"));
  // Com a 158: volta como candidata (LEITURA) e o ciclo esvazia só a leitura revisada; repetir não muda nada.
  await a.query(ler("database/checks/20261210_158_precheck.sql"));
  await a.query(ler("database/migrations/20261210_158_importacao_concluida_eliminacao.sql"));
  await a.query(ler("database/checks/20261210_158_postcheck.sql"));
  const depois158 = await previa();
  assert.ok(depois158[0].includes("importacoes_concluidas_com_leitura=1") && depois158[0].endsWith("migration_158=SIM"), depois158.join("\n"));
  assert.ok(depois158.includes("PREVISAO LEITURA: extracoes=0 evidencias=0 importacoes_abertas=0 importacoes_concluidas_com_leitura=1; original fica"), depois158.join("\n"));
  assert.deepEqual((await alvosDe([x.documento])).map((t) => [t.motivo, t.escopo]), [["RETENCAO_LEITURA_CONCLUIDA", "LEITURA"]]);
  const r = await processarRetencao({ transacao });
  assert.ok(r && r.eliminados >= 1 && r.falhas === 0, JSON.stringify(r));
  assert.deepEqual(await dados(), { dados: {}, status: "IMPORTADA" });
  assert.ok(await conteudo(x.documento), "o PDF fica com o contrato");
  const reg = (await a.query(`SELECT importacoes, extracoes FROM ia_eliminacoes WHERE documento_id = $1 ORDER BY executado_em DESC LIMIT 1`, [x.documento])).rows[0];
  assert.deepEqual(reg, { importacoes: 1, extracoes: 0 });
  assert.deepEqual(await alvosDe([x.documento]), []);
  const det = await imp.detalheContratoImportado(executor(a), c.empresa, dia(0), x.id, "ADMINISTRATIVO");
  assert.ok(det, "o contrato importado segue na tela");
  assert.equal(det?.documento?.eliminadoEm, null);

  // r4 P2 (corrida): concluída parada há 31 dias é escolhida; ANTES da escrita, a importação ganha o vínculo com a festa
  // (061, conferido agora). A eliminação revalida a atividade sob trava, na sua transação: pula, e a leitura revisada fica.
  const y = await documentoConcluido(c);
  await f.query(`UPDATE ia_importacoes SET dados = '{"cliente":{"nome":"Bia Revisada"}}'::jsonb WHERE id = $1`, [y.id]);
  await envelhecer(y.documento, 31);
  const [alvo] = await alvosDe([y.documento]);
  assert.deepEqual([alvo?.motivo, alvo?.escopo], ["RETENCAO_LEITURA_CONCLUIDA", "LEITURA"]);
  const orig = (await a.query<{ id: string; sha256: string }>(`SELECT id::text, sha256 FROM ia_documento_originais WHERE documento_id = $1`, [y.documento])).rows[0];
  await f.query(`INSERT INTO contrato_importacoes (empresa_id, importacao_id, cliente_id, fechamento_id, contrato_id, contrato_versao_id, documento_original_id, documento_sha256,
       situacao_contrato, financeiro_declarado, agenda_a_partir_de, data_evento, horario_inicio, horario_fim, decisoes, declaracao, chave_idempotencia, payload_hash,
       conferido_por, conferido_papel, conferido_em, request_id)
     VALUES ($1, $2, $3, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $4, $5, 'VIGENTE', 'NAO_CONFERIDO', current_date, current_date, '14:00', '18:00', '{}'::jsonb,
       'Declaração sintética da corrida.', gen_random_uuid(), $5, $6, 'ADMINISTRATIVO', now(), gen_random_uuid())`,
    [c.empresa, y.id, y.cliente, orig.id, orig.sha256, c.usuario]);
  const eliminacoesAntes = (await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM ia_eliminacoes WHERE documento_id = $1`, [y.documento])).rows[0].n;
  assert.deepEqual(await eliminarDocumento(transacao, alvo), { tipo: "PULADO", razao: "ATIVIDADE_RECENTE" });
  assert.deepEqual((await a.query(`SELECT dados, status FROM ia_importacoes WHERE id = $1`, [y.id])).rows[0], { dados: { cliente: { nome: "Bia Revisada" } }, status: "IMPORTADA" });
  assert.equal((await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM ia_eliminacoes WHERE documento_id = $1`, [y.documento])).rows[0].n, eliminacoesAntes, "nada registrado");
  assert.deepEqual(await alvosDe([y.documento]), [], "com a atividade nova, sai da lista até ficar parado de novo");
  // O pedido não espera a janela: elimina na hora.
  assert.equal((await eliminarDocumento(transacao, { ...alvo, motivo: "PEDIDO" }, { pedidoRef: "PED-CORRIDA" })).tipo, "ELIMINADO");
  assert.deepEqual((await a.query(`SELECT dados, status FROM ia_importacoes WHERE id = $1`, [y.id])).rows[0], { dados: {}, status: "IMPORTADA" });
});

test("P2 do recorte A4: lotes pequenos percorrem todo o vencido, na ordem, sem repetir; o ciclo leva todos no mesmo dia", { skip: !opt(), timeout: 120_000 }, async () => {
  if (!await instalada()) {
    await a.query(ler("database/checks/20261210_157_precheck.sql"));
    await a.query(ler("database/migrations/20261210_157_importacao_eliminacao.sql"));
  }
  const c = await cenario(a);
  const docs: string[] = [];
  for (let n = 0; n < 5; n++) {
    const d = await documentoLido(c);
    await envelhecer(d.doc, 31 + n);
    docs.push(d.doc);
  }
  // Uma leitura só (lote grande) é a referência; lotes de 2, cada um depois do último lido, têm de dar a mesma sequência.
  const tudo = await candidatosRetencao(executor(a), { limite: 10_000 });
  const paginas: typeof tudo = [];
  let depois: (typeof tudo)[number]["posicao"] | null = null;
  for (let lote = 0; lote < 10_000; lote++) {
    const pagina = await candidatosRetencao(executor(a), { limite: 2, depois });
    paginas.push(...pagina);
    if (pagina.length < 2) break;
    depois = pagina[pagina.length - 1].posicao;
  }
  assert.deepEqual(paginas.map((x) => x.documentoId), tudo.map((x) => x.documentoId), "o texto da atividade volta ao banco sem perder microssegundos");
  assert.equal(new Set(paginas.map((x) => x.documentoId)).size, paginas.length);
  assert.ok(docs.every((d) => paginas.some((x) => x.documentoId === d)));
  const r = await processarRetencao({ transacao, limite: 2 });
  assert.ok(r && r.candidatos >= 5 && r.eliminados >= 5 && r.falhas === 0, JSON.stringify(r));
  assert.deepEqual(await alvosDe(docs), [], "os 5 saem no mesmo ciclo, em vários lotes");
});

test("P2 do recorte A4: com a 158, a prévia do script conta a concluída que guarda a leitura revisada", { skip: !opt(), timeout: 60_000 }, async () => {
  const tem158 = (await a.query<{ ok: boolean }>(`SELECT to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NOT NULL AS ok`)).rows[0].ok;
  assert.equal(tem158, true, "a suíte aplicou a 158 no teste anterior");
  const script = exigir("../../scripts/importacao-eliminar-pedido.cjs");
  const { Client } = exigir("pg");
  const banco = (await a.query<{ db: string }>("SELECT current_database() AS db")).rows[0].db;
  const ambiente = {
    nome: "staging",
    alvo: (app: string) => ({ host: "127.0.0.1", port: portaDescartavel(), user: "kidmais_descartavel", database: banco, password: "", application_name: app }),
    sqlIdentidade: "SELECT current_database() AS db, inet_server_port() AS port",
    identidade: (l: { db: string; port: number }) => { if (l.db !== banco || Number(l.port) !== portaDescartavel()) throw new Error("BANCO"); },
  };
  const c = await cenario(a);
  const x = await documentoConcluido(c);
  await f.query(`UPDATE ia_importacoes SET dados = '{"cliente":{"nome":"Cris Revisada"}}'::jsonb WHERE id = $1`, [x.id]);
  // Estado da transição 157 → 158: a 157 levou a leitura e deixou a revisada na concluída (a eliminação abaixo e o retorno de
  // dados, sem gatilhos, reproduzem isso). Antes da correção, a prévia dava tudo zero.
  await eliminarDocumento(transacao, { empresaId: c.empresa, documentoId: x.documento, motivo: "PEDIDO", escopo: "LEITURA" }, { pedidoRef: "PED-PREVIA-1" });
  await f.query(`UPDATE ia_importacoes SET dados = '{"cliente":{"nome":"Cris Revisada"}}'::jsonb, eliminado_em = NULL, eliminacao_id = NULL WHERE id = $1`, [x.id]);
  const logs: string[] = [];
  await script.executar(["--ambiente", "staging", "--empresa", c.empresa, "--documento", x.documento], {}, { ambiente, Client, log: (t: string) => logs.push(t) });
  assert.ok(logs[0].includes("extracoes_vivas=0") && logs[0].includes("importacoes_concluidas_com_leitura=1") && logs[0].endsWith("migration_158=SIM"), logs.join("\n"));
  assert.ok(logs.includes("PREVISAO LEITURA: extracoes=0 evidencias=0 importacoes_abertas=0 importacoes_concluidas_com_leitura=1; original fica"), logs.join("\n"));
  // Aplicar elimina exatamente o que a prévia mostrou.
  await script.executar(["--ambiente", "staging", "--empresa", c.empresa, "--documento", x.documento, "--aplicar-autorizado", "--pedido", "PED-PREVIA-2", "--escopo", "LEITURA"],
    {}, { ambiente, Client, log: (t: string) => logs.push(t) });
  assert.match(logs.at(-1)!, /^ELIMINACAO [0-9a-f-]{36} escopo=LEITURA originais=0 extracoes=0 evidencias=0 importacoes=1$/);
  assert.deepEqual((await a.query(`SELECT dados FROM ia_importacoes WHERE id = $1`, [x.id])).rows[0], { dados: {} });
});

test("r2 do recorte A4: leitura em andamento, argumento solto e continuação da retenção no banco real", { skip: !opt(), timeout: 120_000 }, async () => {
  if (!await instalada()) {
    await a.query(ler("database/checks/20261210_157_precheck.sql"));
    await a.query(ler("database/migrations/20261210_157_importacao_eliminacao.sql"));
  }
  const rodar = await scriptNoDescartavel();
  const c = await cenario(a);
  // RECEBIDO há menos de 1 dia: a prévia anuncia a recusa da 157 nos dois escopos, e aplicar recusa de fato.
  const novo = await id(a, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id`, [c.empresa, c.usuario]);
  const logs: string[] = [];
  await rodar(c.empresa, ["--documento", novo], (t) => logs.push(t));
  assert.deepEqual(logs.filter((l) => l.startsWith("PREVISAO")), [
    "PREVISAO TUDO: RECUSARIA LEITURA_EM_ANDAMENTO (documento RECEBIDO há menos de 1 dia); nada seria eliminado",
    "PREVISAO LEITURA: RECUSARIA LEITURA_EM_ANDAMENTO (documento RECEBIDO há menos de 1 dia); nada seria eliminado",
  ]);
  for (const escopo of ["TUDO", "LEITURA"]) {
    await assert.rejects(rodar(c.empresa, ["--documento", novo, "--aplicar-autorizado", "--pedido", "PED-ANDAMENTO-1", "--escopo", escopo], () => {}),
      (e: { saida?: string }) => e.saida === "RECUSADO LEITURA_EM_ANDAMENTO", escopo);
  }
  // Parado há mais de 1 dia: a prévia volta a contar.
  await f.query(`UPDATE ia_documentos SET enviado_em = enviado_em - interval '2 days' WHERE id = $1`, [novo]);
  const l2: string[] = [];
  await rodar(c.empresa, ["--documento", novo], (t) => l2.push(t));
  assert.ok(l2.some((l) => l.startsWith("PREVISAO TUDO: originais=0 ")), l2.join("\n"));

  // Argumento solto (LEITURA sem --escopo) recusa antes de conectar: o original segue intacto.
  const d = await documentoLido(c);
  await assert.rejects(rodar(c.empresa, ["--documento", d.doc, "--aplicar-autorizado", "--pedido", "PED-SOLTO-1", "LEITURA"], () => {}),
    (e: { codigo?: number; saida?: string }) => e.codigo === 2 && /^ARGUMENTO_SOLTO/.test(String(e.saida)));
  assert.ok(await conteudo(d.doc), "nada eliminado");

  // Continuação: teto de 1 lote de 2 devolve a posição; retomar dali leva o resto sem reler o começo.
  const docs: string[] = [d.doc];
  await envelhecer(d.doc, 40);
  for (let n = 0; n < 4; n++) { const x = await documentoLido(c); await envelhecer(x.doc, 41 + n); docs.push(x.doc); }
  const todos = (await candidatosRetencao(executor(a), { limite: 10_000 })).map((x) => x.documentoId);
  const r1 = await processarRetencao({ transacao, limite: 2, maxLotes: 1 });
  assert.ok(r1?.continuar, JSON.stringify(r1));
  assert.equal(r1?.candidatos, 2);
  const restantes = (await candidatosRetencao(executor(a), { limite: 10_000 })).map((x) => x.documentoId);
  assert.deepEqual(restantes, todos.slice(2), "os 2 primeiros saíram");
  let inicio: PosicaoRetencao | null = r1?.continuar ?? null;
  let voltas = 0;
  while (inicio && voltas++ < 100) inicio = (await processarRetencao({ transacao, limite: 2, maxLotes: 1, inicio }))?.continuar ?? null;
  assert.deepEqual(await alvosDe(docs), [], "a continuação leva todos os vencidos");
});
