import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Client } from "pg";
import type { DbExecutor } from "../../../db/contracts.ts";
import { hashToken } from "../../../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../../../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../../../contratos/services/snapshot-core.ts";

/**
 * 166 (C1, "confirmar com um clique") — Pix das parcelas pela conta Asaas do buffet, no PostgreSQL DESCARTÁVEL no modelo
 * 166. O provedor é o simulador da API Asaas (fetch injetado; nenhuma rede) e conta as chamadas: nenhum DELETE, nunca.
 * O sistema só emite, lê e mantém pix_a_conferir (PRONTO/CONFERIR); o recebimento só nasce do clique de uma pessoa
 * (confirmarRecebimentoPix), que refaz a observação inteira e grava sob as travas. A primeira suíte roda numa transação
 * externa nunca confirmada (cada "transação" do serviço é um SAVEPOINT); as demais confirmam de verdade e usam duas
 * conexões para as corridas (dois cliques; clique × aviso nos dois sentidos; clique × baixa manual).
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const exigir = createRequire(import.meta.url);
const extensoes = exigir.extensions as unknown as Record<string, (module: { _compile(code: string, filename: string): void }, filename: string) => void>;
extensoes[".ts"] = (module, filename) => {
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_texto, caminho: string) => `require(${JSON.stringify(resolve(root, caminho))})`);
  module._compile(output, filename);
};
const carregar = <T>(caminho: string) => exigir(resolve(root, caminho)) as T;
type Emissao = typeof import("./emissao.ts");
type Conciliacao = typeof import("./conciliacao.ts");
type Webhook = typeof import("./webhook.ts");
type Conexao = typeof import("./conexao.ts");
type Bloqueio = typeof import("./bloqueio.ts");
type Falso = typeof import("../provedor/falso.ts");
type Recebimento = typeof import("../recebimento.ts");
type Baixa = typeof import("../../../financeiro/baixa.ts");
type Banco = typeof import("./banco.ts");
type Servico = typeof import("../../services/pagamento.service.ts");
type Confirmacao = typeof import("./confirmacao.ts");
const { emitirPixDaParcela } = carregar<Emissao>("lib/pagamentos/pix/parcela/emissao.ts");
const { conciliarCobranca, conciliarEmpresa, processarEventosPendentes, cicloPixParcelas, registrarLinha, contradizSugestao } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
const { registrarRecebimentoPagamento } = carregar<Servico>("lib/pagamentos/services/pagamento.service.ts");
const { receberWebhookPix } = carregar<Webhook>("lib/pagamentos/pix/parcela/webhook.ts");
const { conectarProvedorPix, desconectarProvedorPix } = carregar<Conexao>("lib/pagamentos/pix/parcela/conexao.ts");
const { bloqueioPixDaParcela } = carregar<Bloqueio>("lib/pagamentos/pix/parcela/bloqueio.ts");
const { criarSimuladorAsaas } = carregar<Falso>("lib/pagamentos/pix/provedor/falso.ts");
const { pixDaParcelaDoContrato } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
const { confirmarRecebimentoPix, registrarRecebimentoPix, naoEraPagamento } = carregar<Confirmacao>("lib/pagamentos/pix/parcela/confirmacao.ts");
const { baixarRecebimentoNoTenant } = carregar<Baixa>("lib/financeiro/baixa.ts");
const { hojeBrasilia } = carregar<Banco>("lib/pagamentos/pix/parcela/banco.ts");

type Sim = ReturnType<typeof criarSimuladorAsaas>;
type Deps = Parameters<typeof emitirPixDaParcela>[0];
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const codigo = () => `bp${randomBytes(4).toString("hex")}`;
const sha256 = (dados: Buffer | string) => createHash("sha256").update(dados).digest("hex");
const CHAVE = randomBytes(32).toString("base64");
const ENV = { NODE_ENV: "test", PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: CHAVE, PIX_PROVEDOR_CREDENTIAL_KEY_VERSION: "1", PIX_PARCELA_PROVEDOR_ENABLED: "on" };
/** CPF válido e único por cliente (o banco recusa CPF repetido na mesma empresa). */
function novoCpf() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (new Set(d).size === 1) d[0] = (d[0] + 1) % 10;
  for (const n of [9, 10]) {
    const soma = d.reduce((t, v, i) => t + v * (n + 1 - i), 0);
    d.push(((soma * 10) % 11) % 10);
  }
  return d.join("");
}
const CPF = novoCpf();
const HOJE = hojeBrasilia(new Date());
const somarDias = (data: string, dias: number) => new Date(Date.parse(`${data}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
const FUTURO = somarDias(HOJE, 30);
const EVENTO = somarDias(HOJE, 180);

/** Leitura com trava (FOR SHARE) numa transação própria, para os testes sem transação externa. */
async function emTransacao<T>(db: Client, f: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try { return await f(); } finally { await db.query("ROLLBACK"); }
}

function executor(db: Client): DbExecutor {
  return {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await db.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
}

/** Transação do serviço como SAVEPOINT da transação externa; no "commit", os validadores diferidos rodam na hora. */
function transacaoSalva(db: Client, validar = true): Deps["transacao"] {
  let n = 0;
  return async (trabalho) => {
    const nome = `svc_${++n}`;
    await db.query(`SAVEPOINT ${nome}`);
    try {
      const r = await trabalho(executor(db));
      if (validar) {
        await db.query("SET CONSTRAINTS ALL IMMEDIATE");
        await db.query("SET CONSTRAINTS ALL DEFERRED");
      }
      await db.query(`RELEASE SAVEPOINT ${nome}`);
      return r;
    } catch (e) {
      await db.query(`ROLLBACK TO SAVEPOINT ${nome}`);
      await db.query(`RELEASE SAVEPOINT ${nome}`);
      throw e;
    }
  };
}

/** Transação real (BEGIN/COMMIT) numa conexão própria. */
function transacaoReal(db: Client): Deps["transacao"] {
  return async (trabalho) => {
    await db.query("BEGIN");
    try {
      const r = await trabalho(executor(db));
      await db.query("COMMIT");
      return r;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
}

function instalarPool(db: Client) {
  const troca: Record<string, string> = { BEGIN: "SAVEPOINT operacao", COMMIT: "RELEASE SAVEPOINT operacao", ROLLBACK: "ROLLBACK TO SAVEPOINT operacao" };
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = {
    query: (sql: string, values?: unknown[]) => db.query(sql, values),
    connect: async () => ({ query: (sql: string, values?: unknown[]) => db.query(troca[sql] ?? sql, values), release() {} }),
  };
}

// ------------------------------------------------------------------ fixtures (contrato formalizado como o fluxo nativo)

async function umId(db: Client, sql: string, valores: unknown[] = []) {
  return (await db.query<{ id: string }>(sql, valores)).rows[0].id;
}
async function usuario(db: Client) {
  return umId(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Teste Pix', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`,
    [`${codigo()}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`]);
}
const VALIDADORES_DE_CONTRATO = [
  "contrato_versoes_validar_fluxo_trg", "contrato_fluxos_validar_trg", "contrato_edicoes_validar_trg", "contrato_assinaturas_validar_trg",
  "festa019_contrato", "festa019_fluxo", "festa019_fechamento", "festa019_festa",
].join(", ");
const pdfDe = (rotulo: string) => Buffer.from(`%PDF-1.4\n% ${rotulo} ${randomUUID()}\n%%EOF\n`);
let horarioLivre = 0;
function proximoHorario() {
  // 64 faixas de 15 min (06:00–22:00) por empresa e data: a suíte 1 passa de 32 contratos na empresa A.
  const inicio = 6 * 60 + (horarioLivre++ % 64) * 15;
  const hora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return { inicio: hora(inicio), fim: hora(inicio + 15) };
}

type Empresa = { id: string; gestor: string; token: string; sessao: { usuario_id: string; papel: "REPRESENTANTE_AUTORIZADO"; autenticado_em: string; empresa_ativa_id: string } };
async function novaEmpresa(db: Client): Promise<Empresa> {
  const id = await umId(db, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, $1, 'PROVISIONAMENTO') RETURNING id`, [codigo()]);
  await db.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [id]);
  const gestor = await usuario(db);
  const membership = await umId(db, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [id, gestor]);
  await db.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [membership]);
  await db.query(`INSERT INTO empresa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'CONTRATO_ASSINAR_EMPRESA', $3::uuid, 'Fixture Pix')`, [id, membership, gestor]);
  const token = randomBytes(32).toString("base64url");
  await db.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
    VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [gestor, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
  return { id, gestor, token, sessao: { usuario_id: gestor, papel: "REPRESENTANTE_AUTORIZADO", autenticado_em: new Date().toISOString(), empresa_ativa_id: id } };
}

type Contrato = { contrato: string; versao: string; pagamento: string; plano: string; parcelas: string[]; fechamento: string; cliente: string };
/** Contrato formalizado (como titulos-motor.postgres.test.ts), pagamento e plano ATIVO com as parcelas pedidas. */
async function contrato(db: Client, empresa: Empresa, parcelas: Array<{ valor: number; vencimento: string; reserva?: boolean }>, cpf: string | null | undefined = undefined): Promise<Contrato> {
  const total = parcelas.reduce((s, p) => s + p.valor, 0);
  await db.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [empresa.id]);
  const pacote = await umId(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa Completa', 1, true, true) RETURNING id`, [empresa.id, codigo().toUpperCase()]);
  const tabela = await umId(db, `INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela', '2026-01-01', false, $2::uuid) RETURNING id`, [codigo(), empresa.id]);
  const preco = await umId(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 100, 'PADRAO') RETURNING id`, [tabela, pacote]);
  const agenda = await umId(db, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao) VALUES ($1, 'Agenda', '10:00', '18:00', 9) RETURNING id`, [codigo()]);
  const cpfContratante = cpf === undefined ? novoCpf() : cpf;
  const cliente = await umId(db, `INSERT INTO clientes (nome_completo, empresa_id, cpf) VALUES ('Maria Silva', $1::uuid, $2) RETURNING id`, [empresa.id, cpfContratante]);
  const h = proximoHorario();
  const fechamento = await umId(db,
    `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
       categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status)
     VALUES ($1::date, $8::time, $9::time, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'PADRAO', 'PADRAO', 20, 20, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $7::uuid, 'AGUARDANDO_PAGAMENTO') RETURNING id`,
    [EVENTO, agenda, empresa.id, pacote, tabela, preco, cliente, h.inicio, h.fim]);
  const contratoId = await umId(db, `INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id`, [fechamento]);
  const snapshot = { contratante: { clienteId: cliente, nomeCompleto: "Maria Silva", cpf: cpfContratante }, comercial: { valorFinalContrato: total }, evento: { data: EVENTO } };
  const snapshotHash = hashSnapshotContrato(snapshot);
  const pdf = pdfDe(`contrato ${contratoId}`);
  const versao = await umId(db,
    `INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
     VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id`, [contratoId, JSON.stringify(snapshot), snapshotHash, sha256(pdf)]);
  const doc = (categoria: string, modelo: string, gerador: string | null) => umId(db,
    `INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
     VALUES ($1::uuid, $2, 1, $3, $4, 1, $5, $6, $7, $8::uuid) RETURNING id`, [versao, categoria, snapshotHash, modelo, sha256(pdf), pdf.length, pdf, gerador]);
  const documento = await doc("CONTRATO", "CONTRATO_PIX", empresa.gestor);
  const comprovante = await doc("COMPROVANTE_ASSINATURA", "COMPROVANTE_PIX", null);
  await db.query(
    `INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, origem_versao_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id,
       revisao_comercial_aprovada, aprovado_comercial_por_usuario_id, aprovado_comercial_em, documento_revisado_id, revisado_por_usuario_id, revisado_em, liberado_por_usuario_id, liberado_em)
     VALUES ($1::uuid, $2::uuid, NULL, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, 1, $3::uuid, now(), $4::uuid, $3::uuid, now(), $3::uuid, now())`,
    [versao, contratoId, empresa.gestor, documento]);
  const sessao = await umId(db,
    `INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
     VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours') RETURNING id`,
    [empresa.gestor, hashToken(randomBytes(32).toString("base64url")), hashToken(randomBytes(32).toString("base64url"))]);
  await db.query(
    `INSERT INTO contrato_assinaturas (contrato_versao_id, parte, documento_id, usuario_id, sessao_id, autenticacao_metodo, autenticado_em, identidade_snapshot, snapshot_hash, pdf_hash, metodo, provider, assinado_em, request_id, chave_idempotencia, comprovante_documento_id)
     SELECT $1::uuid, 'KIDMAIS', $2::uuid, $3::uuid, s.id, 'SENHA', s.autenticado_em, jsonb_build_object('usuarioId', $3::text, 'papel', 'REPRESENTANTE_AUTORIZADO', 'nome', 'Teste Pix', 'cargo', null),
            $4, $5, 'SESSAO_REAUTENTICADA', 'INTERNAL', clock_timestamp(), $6::uuid, $7::uuid, $8::uuid FROM sessoes_administrativas s WHERE s.id = $9::uuid`,
    [versao, documento, empresa.gestor, snapshotHash, sha256(pdf), randomUUID(), randomUUID(), comprovante, sessao]);
  const prova = await umId(db,
    `INSERT INTO validacoes_identidade_cliente (cliente_id, finalidade, canal, status, confirmado_em, token_prova_hash, prova_expira_em, consumido_em, consumido_por_contrato_versao_id)
     VALUES ($1::uuid, 'CONTRATO_ACEITE', 'EMAIL', 'CONSUMIDA', now(), $2, now() + interval '10 minutes', now(), $3::uuid) RETURNING id`, [cliente, sha256(randomBytes(32)), versao]);
  await db.query(
    `INSERT INTO contrato_assinaturas (contrato_versao_id, parte, documento_id, validacao_identidade_id, identidade_snapshot, snapshot_hash, pdf_hash, metodo, provider, assinado_em, request_id, chave_idempotencia, comprovante_documento_id)
     SELECT $1::uuid, 'CLIENTE', $2::uuid, $3::uuid, $4::jsonb, $5, $6, 'OTP', 'INTERNAL', v.assinado_em, $7::uuid, $3::uuid, $8::uuid FROM contrato_versoes v WHERE v.id = $1::uuid`,
    [versao, documento, prova, JSON.stringify({ schemaVersao: 1, clienteId: cliente, nome: "Maria Silva" }), snapshotHash, sha256(pdf), randomUUID(), comprovante]);
  await db.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contratoId, versao]);
  const pagamento = await umId(db, `INSERT INTO pagamentos (contrato_versao_id, valor_total_contratado) VALUES ($1::uuid, $2) RETURNING id`, [versao, total]);
  await db.query(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid)`,
    [contratoId, versao, randomUUID(), "b".repeat(64), empresa.gestor]);
  await db.query(`INSERT INTO pagamento_gestoes (pagamento_id, contrato_id) VALUES ($1::uuid, $2::uuid)`, [pagamento, contratoId]);
  const plano = await umId(db,
    `INSERT INTO pagamento_planos (pagamento_id, numero_versao, meio_pagamento, modalidade, quantidade_parcelas) VALUES ($1::uuid, 1, 'PIX', $2, $3) RETURNING id`,
    [pagamento, parcelas.length === 1 ? "AVISTA" : "PARCELADO", parcelas.length]);
  const ids: string[] = [];
  for (const [i, p] of parcelas.entries()) {
    ids.push(await umId(db, `INSERT INTO pagamento_parcelas (plano_id, numero, valor_previsto, vencimento, confirma_reserva) VALUES ($1::uuid, $2, $3, $4::date, $5) RETURNING id`,
      [plano, i + 1, p.valor, p.vencimento, p.reserva === true]));
  }
  await db.query(`SET CONSTRAINTS ${VALIDADORES_DE_CONTRATO} IMMEDIATE`);
  await db.query(`SET CONSTRAINTS ${VALIDADORES_DE_CONTRATO} DEFERRED`);
  return { contrato: contratoId, versao, pagamento, plano, parcelas: ids, fechamento, cliente };
}

// ------------------------------------------------------------------ leituras

async function cobrancas(db: Client, parcela: string) {
  return (await db.query<{ id: string; estado: string; id_externo: string | null; motivo: string | null; valor_centavos: string; vencimento: string; taxa_centavos: number | null; recebimento_id: string | null; copia_e_cola: string | null; acordada: boolean; sem_conclusao: boolean; encerrada: boolean }>(
    `SELECT id::text, estado, id_externo, motivo_cancelamento AS motivo, valor_centavos::text, vencimento::text, taxa_centavos::int AS taxa_centavos, recebimento_id::text, copia_e_cola,
            acordada_em IS NOT NULL AS acordada, sem_conclusao_desde IS NOT NULL AS sem_conclusao, encerrada_no_provedor_em IS NOT NULL AS encerrada
       FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
/** Linhas da lista pix_a_conferir da parcela (id, tipo, estado, revisão, resolução e o resumo das evidências). */
async function conferir(db: Client, parcela: string) {
  return (await db.query<{ id: string; cobranca: string; tipo: string; estado: string; resolucao: string | null; revisao: number; evidencias: string[]; total: number; recebimento: string | null; conferido: boolean | null }>(
    `SELECT id::text, cobranca_id::text AS cobranca, tipo, estado, resolucao, revisao, evidencias, evidencias_total AS total, recebimento_id::text AS recebimento,
            conferido_no_provedor AS conferido
       FROM pix_a_conferir WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
/** A linha aberta da parcela (falha se houver mais de uma). */
async function linhaAberta(db: Client, parcela: string) {
  const abertas = (await conferir(db, parcela)).filter((x) => x.estado === "ABERTO");
  assert.ok(abertas.length <= 1, "no máximo uma linha aberta por cobrança nesta parcela");
  return abertas[0] ?? null;
}
async function recebimentos(db: Client, pagamento: string) {
  return (await db.query<{ id: string; status: string; valor: string; metadata: Record<string, unknown>; referencia: string | null; provedor: string | null }>(
    `SELECT id::text, status, valor_bruto::text AS valor, metadata_provedor AS metadata, referencia_externa AS referencia, provedor_codigo AS provedor
       FROM pagamento_recebimentos WHERE pagamento_id = $1::uuid ORDER BY criado_em`, [pagamento])).rows;
}
async function statusParcela(db: Client, parcela: string) {
  return (await db.query<{ status: string }>(`SELECT status FROM pagamento_parcelas WHERE id = $1::uuid`, [parcela])).rows[0].status;
}
const postsDeCobranca = (sim: Sim) => sim.chamadas.filter((c) => c.metodo === "POST" && c.caminho === "/payments").length;
const ok = <T extends { ok: boolean }>(r: T) => { assert.equal(r.ok, true, JSON.stringify(r)); return r as Extract<T, { ok: true }>; };

function pedidoWebhook(codigo: string, token: string | null, corpo: unknown) {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("asaas-access-token", token);
  return new Request(`http://localhost:3000/api/integracoes/pix/asaas/${codigo}`, { method: "POST", headers, body: JSON.stringify(corpo) });
}

// ================================================================== suíte 1: transação externa nunca confirmada

test("166 C1: sem a 166 tudo como hoje; conexão, isolamento, aviso; a leitura só abre a linha PRONTO", { skip: !opt(), timeout: 600_000 }, async () => {
  const cliente = await conectarDescartavel();
  const db = cliente as unknown as Client;
  try {
    await db.query("BEGIN");
    instalarPool(db);
    const sim = criarSimuladorAsaas({ hoje: () => HOJE });
    const transacao = transacaoSalva(db);
    const agendados: string[] = [];
    const deps = (extra: Partial<Deps> = {}): Deps => ({ env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao, ...extra });
    const webhookDeps = { ip: "203.0.113.9", transacao, consumirLimite: async () => true, agendar: (e: string) => { agendados.push(e); } };
    const A = await novaEmpresa(db);
    const B = await novaEmpresa(db);

    // --- sem a 166 instalada (rollback da 166 num savepoint): tudo como hoje.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      await db.query(`INSERT INTO empresa_pix_recebimento (empresa_id, tipo_chave, chave, nome_recebedor, cidade_recebedor, atualizado_por)
                      VALUES ($1::uuid, 'EMAIL', 'pix@buffet.example', 'Buffet A', 'Sao Paulo', $2::uuid)`, [A.id, A.gestor]);
      await db.query("SAVEPOINT sem166");
      await db.query("SET LOCAL kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio'");
      await db.query(readFileSync(resolve(root, "database/rollback/20261216_166_pix_parcela_provedor_down.sql"), "utf8").replace(/^\s*(BEGIN|COMMIT)\s*;\s*$/gim, ""));
      assert.equal(await bloqueioPixDaParcela(executor(db), A.id, c.parcelas[0]), "LIVRE");
      assert.equal(ok(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE)).valorCentavos, 10000, "QR estático como hoje");
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_INDISPONIVEL" });
      assert.equal(await cicloPixParcelas(deps()), 0);
      assert.equal((await receberWebhookPix(pedidoWebhook("x".repeat(32), "t", {}), "x".repeat(32), webhookDeps)).status, 404);
      assert.equal(sim.chamadas.length, 0, "sem a 166 nenhuma chamada ao provedor");
      await db.query("ROLLBACK TO SAVEPOINT sem166");
    }

    // --- conexão (Gestão + reautenticação; credencial cifrada; código e token devolvidos uma vez).
    const conexaoA = await conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-a", provedor: "FALSO" }, { requestId: randomUUID() });
    const conexaoB = await conectarProvedorPix(deps(), B.sessao as never, B.id, { credencial: "cred-b", provedor: "FALSO" }, { requestId: randomUUID() });
    const linhaA = (await db.query<{ cifrada: Buffer; codigo: string; token: string }>(
      `SELECT credencial_cifrada AS cifrada, webhook_codigo_hash AS codigo, webhook_token_hash AS token FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexaoA.conexaoId])).rows[0];
    assert.ok(!linhaA.cifrada.includes(Buffer.from("cred-a")), "credencial só cifrada");
    assert.equal(linhaA.codigo, sha256(conexaoA.codigoWebhook));
    assert.equal(linhaA.token, sha256(conexaoA.tokenWebhook));
    await assert.rejects(conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-a2", provedor: "FALSO" }, { requestId: randomUUID() }), /Já existe uma conta conectada/);
    await assert.rejects(conectarProvedorPix(deps(), { ...A.sessao, autenticado_em: "2026-01-01T00:00:00Z" } as never, A.id, { credencial: "x", provedor: "FALSO" }, { requestId: randomUUID() }),
      (e: Error) => /Confirme sua senha/.test(e.message));
    // Versões da conexão são imutáveis (gatilho da 166).
    await db.query("SAVEPOINT imutavel");
    await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET conta_id = 'outra' WHERE id = $1::uuid`, [conexaoA.conexaoId]));
    await db.query("ROLLBACK TO SAVEPOINT imutavel");
    await db.query("SAVEPOINT imutavel");
    await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET empresa_id = $2::uuid WHERE id = $1::uuid`, [conexaoA.conexaoId, B.id]));
    await db.query("ROLLBACK TO SAVEPOINT imutavel");
    await db.query("SAVEPOINT imutavel");
    await assert.rejects(db.query(`DELETE FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexaoA.conexaoId]));
    await db.query("ROLLBACK TO SAVEPOINT imutavel");

    // --- emissão: chave geral desligada = comportamento idêntico ao de hoje (nada gravado, nenhuma chamada).
    const c1 = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }, { valor: 200, vencimento: somarDias(FUTURO, 30) }]);
    const antes = sim.chamadas.length;
    assert.deepEqual(await emitirPixDaParcela(deps({ env: { ...ENV, PIX_PARCELA_PROVEDOR_ENABLED: "" } }), A.id, c1.parcelas[0]), { ok: false, motivo: "EMISSAO_DESLIGADA" });
    assert.equal(sim.chamadas.length, antes);
    assert.deepEqual(await cobrancas(db, c1.parcelas[0]), []);
    assert.equal(ok(await pixDaParcelaDoContrato(executor(db), A.id, c1.contrato, c1.parcelas[0], HOJE)).valorCentavos, 10000, "sem cobrança aberta o QR estático segue");

    // --- emissão ligada: cobrança ATIVA, referência = id da cobrança, "Parcela 1", sem multa/juros, QR.
    const e1 = ok(await emitirPixDaParcela(deps(), A.id, c1.parcelas[0]));
    assert.equal(e1.valorCentavos, 10000);
    assert.equal(e1.reutilizada, false);
    assert.match(e1.copiaECola, /^000201/);
    assert.match(e1.qrSvg, /^<svg/);
    const [cob1] = await cobrancas(db, c1.parcelas[0]);
    assert.equal(cob1.estado, "ATIVA");
    const noProvedor = sim.pagamentos("cred-a").find((p) => p.id === cob1.id_externo)!;
    assert.equal(noProvedor.externalReference, cob1.id);
    assert.equal(noProvedor.value, 100);
    assert.equal(noProvedor.dueDate, FUTURO);
    // Mesmo saldo: reaproveita o QR, sem novo POST.
    const posts = postsDeCobranca(sim);
    const e1b = ok(await emitirPixDaParcela(deps(), A.id, c1.parcelas[0]));
    assert.equal(e1b.reutilizada, true);
    assert.equal(e1b.cobrancaId, cob1.id);
    assert.equal(postsDeCobranca(sim), posts);
    // Bloqueio do QR estático nas duas entradas (painel e área da família): nunca dois QRs pagáveis.
    assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c1.contrato, c1.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
    const { pixDaParcela } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
    await assert.rejects(pixDaParcela(executor(db), { empresaComprovada: A.id, membershipId: randomUUID(), usuarioId: A.gestor, papelAtual: "REPRESENTANTE_AUTORIZADO" } as never, c1.parcelas[0], HOJE),
      (e: Error & { code?: string }) => e.code === "PIX_EM_ANDAMENTO");

    // --- duas empresas: B não emite, não concilia e não lê a parcela de A; RLS por empresa (papel sem superusuário).
    assert.deepEqual(await emitirPixDaParcela(deps(), B.id, c1.parcelas[0]), { ok: false, motivo: "PARCELA_NAO_ENCONTRADA" });
    assert.equal(await conciliarCobranca(deps(), B.id, cob1.id), "SEM_ACAO");
    await db.query("SAVEPOINT rls");
    await db.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kidmais166_teste_rls') THEN CREATE ROLE kidmais166_teste_rls NOLOGIN; END IF; END $$`);
    await db.query(`GRANT SELECT ON empresa_pix_provedor, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir TO kidmais166_teste_rls`);
    await db.query("SET LOCAL ROLE kidmais166_teste_rls");
    await db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [B.id]);
    assert.equal((await db.query(`SELECT 1 FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cob1.id])).rowCount, 0, "B não vê a cobrança de A");
    assert.equal((await db.query(`SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [A.id])).rowCount, 0, "B não vê a conexão de A");
    await db.query("SELECT set_config('kidmais.pix_empresa', '', true)");
    assert.equal((await db.query(`SELECT 1 FROM parcela_cobrancas_pix`)).rowCount, 0, "sem empresa declarada, nada");
    await db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [A.id]);
    assert.equal((await db.query(`SELECT 1 FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cob1.id])).rowCount, 1);
    await db.query("ROLLBACK TO SAVEPOINT rls");
    // A cobrança não aceita parcela de outra empresa (cadeia conferida no banco).
    const cB = await contrato(db, B, [{ valor: 100, vencimento: FUTURO }]);

    // O crédito existe no provedor e a observação o vê: só vira linha PRONTO; o sistema nunca grava dinheiro sozinho.
    sim.pagar("cred-a", cob1.id_externo!, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(deps(), A.id, cob1.id), "PRONTO");
    assert.deepEqual(await recebimentos(db, c1.pagamento), [], "nenhum recebimento sem o clique");
    assert.equal((await cobrancas(db, c1.parcelas[0]))[0].estado, "ATIVA");
    const [pronta] = await conferir(db, c1.parcelas[0]);
    assert.equal(pronta.tipo, "PRONTO");
    assert.deepEqual(pronta.evidencias, [`${cob1.id_externo}:RECEIVED:10000`]);
    assert.equal(await bloqueioPixDaParcela(executor(db), A.id, c1.parcelas[0]), "PIX_RECEBIDO_A_CONFIRMAR");
    assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c1.contrato, c1.parcelas[0], HOJE),
      { ok: false, motivo: "PIX_RECEBIDO_A_CONFIRMAR", mensagem: "Recebemos seu Pix. O buffet está confirmando." });
    assert.equal(sim.chamadas.some((x) => x.metodo === "DELETE"), false, "nenhum DELETE no provedor");
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});

// ================================================================== suíte 2: commits reais e duas conexões

/** Transação real cuja chamada de número `chamada` segura o COMMIT até `soltar` (avisa por `segurou`). */
function transacaoSegurada(db: Client, chamada: number, soltar: Promise<void>, segurou: () => void): Deps["transacao"] {
  let n = 0;
  return async (trabalho) => {
    const esta = ++n;
    await db.query("BEGIN");
    try {
      const r = await trabalho(executor(db));
      if (esta === chamada) { segurou(); await soltar; }
      await db.query("COMMIT");
      return r;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
}
/** Uma porta: `segura` para passar a transacaoSegurada, `segurando` resolve quando ela parou, `abrir` solta. */
function porta() {
  let abrir!: () => void;
  let parou!: () => void;
  const segura = new Promise<void>((r) => { abrir = r; });
  const segurando = new Promise<void>((r) => { parou = r; });
  return { segura, segurando, abrir: () => abrir(), parou: () => parou() };
}

/** Espera a transação parar antes do COMMIT; se a chamada terminar antes (falhou ou não chegou lá), falha em vez de travar. */
async function segurou(g: { segurando: Promise<void> }, chamada: Promise<unknown>) {
  await Promise.race([g.segurando, chamada.then((v) => { throw new Error("terminou sem segurar: " + JSON.stringify(v)); })]);
}

type Durante = { metodo: "GET" | "POST"; caminho?: string; h: (init: RequestInit) => Promise<void> };
async function abrirReal() {
  const db = await conectarDescartavel() as unknown as Client;
  const db2 = await conectarDescartavel({ travar: false }) as unknown as Client;
  const pid = async (c: Client) => (await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const pid1 = await pid(db);
  const pid2 = await pid(db2);
  const sim = criarSimuladorAsaas({ hoje: () => HOJE });
  /** Roda uma vez na próxima chamada do método ao provedor (a observação do clique acontece fora de transação). */
  let durante: Durante | null = null;
  const fetch = (async (url: string, init: RequestInit) => {
    if (durante && String(init.method ?? "GET") === durante.metodo && (!durante.caminho || String(url).includes(durante.caminho))) {
      const d = durante;
      durante = null;
      await d.h(init);
    }
    return sim.fetch(url, init);
  }) as typeof sim.fetch;
  const deps = (extra: Partial<Deps> = {}): Deps => ({ env: ENV, fetch, agora: () => new Date(), transacao: transacaoReal(db), ...extra });
  const deps2 = (extra: Partial<Deps> = {}): Deps => ({ env: ENV, fetch, agora: () => new Date(), transacao: transacaoReal(db2), ...extra });
  const webhookDeps = (transacao: Deps["transacao"] = transacaoReal(db)) => ({ ip: "203.0.113.9", transacao, consumirLimite: async () => true, agendar: () => undefined });
  const empresa = async (credencial: string) => {
    await db.query("BEGIN");
    const E = await novaEmpresa(db);
    await db.query("COMMIT");
    const conexao = await conectarProvedorPix(deps(), E.sessao as never, E.id, { credencial, provedor: "FALSO" }, { requestId: randomUUID() });
    return { E, conexao };
  };
  const contratoReal = async (E: Empresa, parcelas: Array<{ valor: number; vencimento: string }>) => {
    await db.query("BEGIN");
    const c = await contrato(db, E, parcelas);
    await db.query("COMMIT");
    return c;
  };
  /** Contrato de uma parcela de R$ 100 com a cobrança emitida (ATIVA, com QR). */
  const emitida = async (E: Empresa) => {
    const c = await contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    ok(await emitirPixDaParcela(deps(), E.id, c.parcelas[0]));
    const [cob] = await cobrancas(db, c.parcelas[0]);
    return { c, cob, externo: cob.id_externo! };
  };
  /** Emitida e paga no provedor (tarifa R$ 1,50): a leitura abre a linha PRONTO. */
  const pronta = async (E: Empresa, credencial: string) => {
    const e = await emitida(E);
    sim.pagar(credencial, e.externo, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(deps(), E.id, e.cob.id), "PRONTO");
    const linha = (await linhaAberta(db, e.c.parcelas[0]))!;
    assert.equal(linha.tipo, "PRONTO");
    return { ...e, linha };
  };
  const corpo = (id: string, tipo: string, pagamento: string | null, referencia?: string) => ({ id, event: tipo, payment: pagamento ? { id: pagamento, customer: "cus_x", value: 1, externalReference: referencia } : undefined });
  const avisar = async (conexao: { codigoWebhook: string; tokenWebhook: string }, id: string, tipo: string, pagamento: string | null, referencia?: string, wd = webhookDeps()) =>
    receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(id, tipo, pagamento, referencia)), conexao.codigoWebhook, wd);
  const clicar = (E: Empresa, linha: { id: string; revisao: number }, d: Deps = deps()) =>
    confirmarRecebimentoPix(d, E.sessao as never, { linhaId: linha.id, revisao: linha.revisao }, { token: E.token, requestId: randomUUID() });
  /** Espera a conexão `alvo` ficar parada numa trava (consulta pela conexão `por`). */
  const esperarTrava = async (por: Client, alvo: number) => {
    for (let i = 0; ; i += 1) {
      if ((await por.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`, [alvo])).rowCount) return;
      if (i === 199) throw new Error("a outra conexão não esperou a trava: não houve concorrência real");
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  /** Recebimento na parcela dentro de uma transação própria; com `poupar`, a cobrança é poupada pela invalidação (é a dela). */
  const receberNaParcela = async (E: Empresa, c: Contrato, valor: number, poupar?: string) => {
    await db.query("BEGIN");
    try {
      const r = await registrarRecebimentoPagamento({
        pagamentoId: c.pagamento, meioPagamento: "PIX", valorBruto: valor, recebidoEm: HOJE, chaveIdempotencia: randomUUID(),
        metadataProvedor: poupar ? { forma: "PIX", cobrancaPixId: poupar } : { forma: "PIX" }, confirmarAgora: true,
        alocacoes: [{ parcelaId: c.parcelas[0], valor }],
      }, { token: E.token, usuarioId: E.gestor, origem: "teste", requestId: randomUUID(), executor: executor(db) });
      await db.query("COMMIT");
      return r.recebimento.id;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
  /** Linha gravada como a leitura gravaria (transação própria). */
  const gravarLinha = async (cob: { id: string }, E: Empresa, parcela: string, r: Parameters<typeof registrarLinha>[2]) => {
    await db.query("BEGIN");
    await registrarLinha(executor(db), { id: cob.id, empresa_id: E.id, parcela_id: parcela }, r);
    await db.query("COMMIT");
  };
  const fechar = async () => {
    assert.equal(sim.chamadas.some((x) => x.metodo === "DELETE"), false, "nenhum DELETE no provedor");
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db2 as never, false);
    await encerrarDescartavel(db as never);
  };
  return {
    db, db2, pid1, pid2, sim, deps, deps2, webhookDeps, empresa, contratoReal, emitida, pronta, avisar, clicar, esperarTrava, receberNaParcela, gravarLinha, fechar,
    durante: (d: Durante) => { durante = d; },
  };
}
const sessaoDe = (E: Empresa) => E.sessao as never;
const RECUSA_DE = (motivo: string) => `CONFIRMACAO_RECUSADA:${motivo}`;

test("166 C1: clique feliz grava com a pessoa como ator; repetido devolve o mesmo; leitura atrasada não reabre a resolvida", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-c1-feliz");
    const p = await R.pronta(E, "cred-c1-feliz");
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "sem clique, nenhum recebimento");
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, p.c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" }, "linha aberta: nenhum QR");
    assert.deepEqual(await emTransacao(R.db, () => pixDaParcelaDoContrato(executor(R.db), E.id, p.c.contrato, p.c.parcelas[0], HOJE)),
      { ok: false, motivo: "PIX_RECEBIDO_A_CONFIRMAR", mensagem: "Recebemos seu Pix. O buffet está confirmando." });
    assert.deepEqual(await R.clicar(E, { ...p.linha, revisao: p.linha.revisao + 1 }), { ok: false, motivo: "REVISAO_MUDOU" }, "tela velha");
    assert.deepEqual(await R.clicar(E, { id: "nao-e-uuid", revisao: 1 }), { ok: false, motivo: "NAO_ENCONTRADA" });
    assert.equal((await linhaAberta(R.db, p.c.parcelas[0]))!.tipo, "PRONTO", "tela velha não desce a linha");

    const r = ok(await R.clicar(E, p.linha));
    assert.equal(r.reutilizado, false);
    const recs = await recebimentos(R.db, p.c.pagamento);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].id, r.recebimentoId);
    assert.equal(recs[0].status, "CONFIRMADO");
    assert.equal(recs[0].valor, "100.00");
    assert.equal(recs[0].provedor, "ASAAS_PIX");
    assert.deepEqual(recs[0].metadata, { forma: "PIX", taxaCentavos: 150, cobrancaPixId: p.cob.id });
    assert.ok(recs[0].referencia!.startsWith("ASAAS:LOCAL:"));
    const ator = (await R.db.query<{ por: string | null }>(`SELECT registrado_por_usuario_id::text AS por FROM pagamento_recebimentos WHERE id = $1::uuid`, [r.recebimentoId])).rows[0];
    assert.equal(ator.por, E.gestor, "o ator é a pessoa que clicou");
    assert.equal(await statusParcela(R.db, p.c.parcelas[0]), "PAGA");
    const [cob] = await cobrancas(R.db, p.c.parcelas[0]);
    assert.equal(cob.estado, "PAGA");
    assert.equal(cob.recebimento_id, r.recebimentoId);
    assert.equal(cob.taxa_centavos, 150);
    const [linha] = await conferir(R.db, p.c.parcelas[0]);
    assert.deepEqual([linha.estado, linha.resolucao, linha.recebimento, linha.revisao], ["RESOLVIDO", "CONFIRMADO", r.recebimentoId, p.linha.revisao + 1]);
    const resolvidoPor = (await R.db.query<{ por: string }>(`SELECT resolvido_por::text AS por FROM pix_a_conferir WHERE id = $1::uuid`, [linha.id])).rows[0].por;
    assert.equal(resolvidoPor, E.gestor);

    // Repetido (mesma revisão da tela): o mesmo recebimento; outra resolução na resolvida: recusa.
    assert.deepEqual(await R.clicar(E, p.linha), { ok: true, recebimentoId: r.recebimentoId, reutilizado: true });
    assert.deepEqual(await naoEraPagamento(R.deps(), sessaoDe(E), { linhaId: linha.id, revisao: linha.revisao, conferidoNoProvedor: true }), { ok: false, motivo: "JA_RESOLVIDA" });
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);

    // Leitura atrasada do mesmo crédito: nada novo. Aviso repetido do crédito: só acorda. Devolução: linha NOVA; a resolvida fica.
    await conciliarCobranca(R.deps(), E.id, p.cob.id);
    assert.equal((await R.avisar(conexao, "evt_feliz_tarde", "PAYMENT_RECEIVED", p.externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    await conciliarCobranca(R.deps(), E.id, p.cob.id);
    assert.equal((await conferir(R.db, p.c.parcelas[0])).length, 1, "o mesmo crédito não abre nada");
    R.sim.estornar("cred-c1-feliz", p.externo, 10);
    assert.equal(await conciliarCobranca(R.deps(), E.id, p.cob.id), "CONFERIR");
    const depois = await conferir(R.db, p.c.parcelas[0]);
    assert.equal(depois.length, 2);
    assert.deepEqual([depois[0].estado, depois[0].revisao, depois[0].resolucao], ["RESOLVIDO", p.linha.revisao + 1, "CONFIRMADO"], "a resolvida não muda");
    assert.deepEqual([depois[1].estado, depois[1].tipo], ["ABERTO", "CONFERIR"]);
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1, "devolução não desfaz o recebimento sozinha");
    // Pelo banco: a resolvida é imutável.
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE pix_a_conferir SET revisao = revisao + 1, tipo = 'CONFERIR' WHERE id = $1::uuid`, [linha.id]));
    await R.db.query("ROLLBACK");
  } finally {
    await R.fechar();
  }
});

test("166 C1: dois cliques simultâneos gravam um recebimento; o que leu antes do primeiro gravar devolve o mesmo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c1-dois");
    // Corrida real: o 1º segura o COMMIT com as travas; o 2º (outra conexão) espera e devolve o mesmo recebimento.
    const p = await R.pronta(E, "cred-c1-dois");
    const g = porta();
    const primeiro = R.clicar(E, p.linha, R.deps({ transacao: transacaoSegurada(R.db, 2, g.segura, g.parou) }));
    await segurou(g, primeiro);
    const segundo = R.clicar(E, p.linha, R.deps2()).then((v) => v, (e: unknown) => e);
    try {
      await R.esperarTrava(R.db, R.pid2);
    } finally {
      g.abrir();
    }
    const r1 = ok(await primeiro);
    const r2 = await segundo;
    assert.deepEqual(r2, { ok: true, recebimentoId: r1.recebimentoId, reutilizado: true }, JSON.stringify(r2));
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1, "um recebimento só");

    // O 2º já leu e observou quando o 1º grava (o 1º roda inteiro durante a observação do 2º): a releitura travada vê a resolvida.
    const q = await R.pronta(E, "cred-c1-dois");
    let rq!: Awaited<ReturnType<typeof R.clicar>>;
    R.durante({ metodo: "GET", h: async () => { rq = await R.clicar(E, q.linha); } });
    const tarde = await R.clicar(E, q.linha, R.deps2());
    const rq1 = ok(rq);
    assert.deepEqual(tarde, { ok: true, recebimentoId: rq1.recebimentoId, reutilizado: true });
    assert.equal((await recebimentos(R.db, q.c.pagamento)).length, 1);
  } finally {
    await R.fechar();
  }
});

test("166 C1: clique × aviso de disputa nas duas ordens de COMMIT (trava comum da conta)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-c1-disputa");
    // Ordem 1: o clique confirma primeiro; o aviso espera a trava da conta e chega depois: linha NOVA a conferir.
    {
      const p = await R.pronta(E, "cred-c1-disputa");
      const g = porta();
      const clique = R.clicar(E, p.linha, R.deps({ transacao: transacaoSegurada(R.db, 2, g.segura, g.parou) }));
      await segurou(g, clique);
      R.sim.disputar("cred-c1-disputa", p.externo);
      const aviso = R.avisar(conexao, "evt_disputa_1", "PAYMENT_CHARGEBACK_REQUESTED", p.externo, undefined, R.webhookDeps(transacaoReal(R.db2))).then((v) => v, (e: unknown) => e);
      try {
        await R.esperarTrava(R.db, R.pid2);
      } finally {
        g.abrir();
      }
      const r = ok(await clique);
      assert.equal(((await aviso) as Response).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      const linhas = await conferir(R.db, p.c.parcelas[0]);
      assert.deepEqual(linhas.map((x) => [x.estado, x.resolucao, x.tipo]), [["RESOLVIDO", "CONFIRMADO", "PRONTO"], ["ABERTO", null, "CONFERIR"]]);
      assert.deepEqual(linhas[1].evidencias, ["AVISO:evt_disputa_1"]);
      assert.equal((await recebimentos(R.db, p.c.pagamento))[0].id, r.recebimentoId);
      assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
    }
    // Ordem 2: o aviso grava primeiro (o provedor ainda mostra o crédito); o clique espera a trava e vê o aviso pendente: nada gravado.
    {
      const p = await R.pronta(E, "cred-c1-disputa");
      const g = porta();
      const aviso = R.avisar(conexao, "evt_disputa_2", "PAYMENT_CHARGEBACK_REQUESTED", p.externo, undefined, R.webhookDeps(transacaoSegurada(R.db2, 2, g.segura, g.parou)));
      await segurou(g, aviso);
      const clique = R.clicar(E, p.linha).then((v) => v, (e: unknown) => e);
      try {
        await R.esperarTrava(R.db2, R.pid1);
      } finally {
        g.abrir();
      }
      assert.equal((await aviso).status, 200);
      assert.deepEqual(await clique, { ok: false, motivo: "AVISO_PENDENTE" });
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "nenhum recebimento");
      const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
      assert.equal(l.tipo, "CONFERIR");
      assert.deepEqual(l.evidencias, [RECUSA_DE("AVISO_PENDENTE"), `${p.externo}:RECEIVED:10000`]);
      assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "ATIVA");
    }
  } finally {
    await R.fechar();
  }
});

test("166 C1: observação diferente ou incompleta no clique não grava e desce a CONFERIR; leitura depois não promove a PRONTO", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c1-obs");
    // Diferente: o provedor passou a mostrar disputa.
    const a = await R.pronta(E, "cred-c1-obs");
    R.sim.disputar("cred-c1-obs", a.externo);
    assert.deepEqual(await R.clicar(E, a.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, a.c.pagamento), []);
    const la = (await linhaAberta(R.db, a.c.parcelas[0]))!;
    assert.deepEqual([la.tipo, la.revisao], ["CONFERIR", a.linha.revisao + 1]);
    assert.equal(la.evidencias[0], RECUSA_DE("OBSERVACAO_DIFERENTE"));
    assert.equal(await statusParcela(R.db, a.c.parcelas[0]) === "PAGA", false);
    // Outro crédito pronto: o provedor segue mostrando um crédito conclusivo, mas com outra tarifa (não é o que a linha mostrou).
    const t = await R.pronta(E, "cred-c1-obs");
    R.sim.pagamentos("cred-c1-obs").find((x) => x.id === t.externo)!.netValue = 98;
    assert.deepEqual(await R.clicar(E, t.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" }, "crédito diferente do mostrado");
    assert.deepEqual(await recebimentos(R.db, t.c.pagamento), []);
    assert.equal((await linhaAberta(R.db, t.c.parcelas[0]))!.tipo, "CONFERIR");
    // Incompleta: a consulta do pagamento falha.
    const b = await R.pronta(E, "cred-c1-obs");
    R.sim.proxima("ERRO_5XX", { metodo: "GET" });
    assert.deepEqual(await R.clicar(E, b.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, b.c.pagamento), []);
    const lb = (await linhaAberta(R.db, b.c.parcelas[0]))!;
    assert.equal(lb.tipo, "CONFERIR");
    // O provedor volta a responder com o mesmo crédito: a leitura não promove CONFERIR a PRONTO; clicar recusa.
    await conciliarCobranca(R.deps(), E.id, b.cob.id);
    const lb2 = (await linhaAberta(R.db, b.c.parcelas[0]))!;
    assert.equal(lb2.tipo, "CONFERIR", "CONFERIR nunca volta a PRONTO");
    assert.deepEqual(await R.clicar(E, lb2), { ok: false, motivo: "NAO_PRONTO" });
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE pix_a_conferir SET revisao = revisao + 1, tipo = 'PRONTO' WHERE id = $1::uuid`, [lb2.id]), /PRONTO|CONFERIR/);
    await R.db.query("ROLLBACK");

    // "Registrei o recebimento à mão": a baixa manual, depois a linha ligada a ela (recebimento de outra parcela recusado).
    const manual = await R.receberNaParcela(E, b.c, 100);
    const outro = await R.receberNaParcela(E, a.c, 10);
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { linhaId: lb2.id, revisao: lb2.revisao, recebimentoId: outro }), { ok: false, motivo: "RECEBIMENTO_INVALIDO" });
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { linhaId: lb2.id, revisao: lb2.revisao, recebimentoId: manual }), { ok: true, recebimentoId: manual, reutilizado: false });
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { linhaId: lb2.id, revisao: lb2.revisao, recebimentoId: manual }), { ok: true, recebimentoId: manual, reutilizado: true });
    const [rb] = await conferir(R.db, b.c.parcelas[0]);
    assert.deepEqual([rb.estado, rb.resolucao, rb.recebimento], ["RESOLVIDO", "REGISTRADO_MANUAL", manual]);
    assert.equal((await recebimentos(R.db, b.c.pagamento)).length, 1, "a linha só liga; não grava outro");
  } finally {
    await R.fechar();
  }
});

test("166 C1: o que muda entre a leitura e a gravação do clique recusa sem gravar (cobrança, revisão, saldo, parcela, outra linha)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-c1-meio";
    const { E, conexao } = await R.empresa(cred);
    const recusa = async (p: Awaited<ReturnType<typeof R.pronta>>, motivo: string, desce = true) => {
      assert.equal((await recebimentos(R.db, p.c.pagamento)).filter((x) => (x.metadata as { taxaCentavos?: number }).taxaCentavos !== undefined).length, 0, `${motivo}: nenhum recebimento do clique`);
      const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
      if (desce) assert.deepEqual([l.tipo, l.evidencias[0]], ["CONFERIR", RECUSA_DE(motivo)], motivo);
      else assert.equal(l.tipo, "PRONTO", motivo);
    };
    // Cobrança: um aviso normal tratado durante a observação acorda a cobrança.
    {
      const p = await R.pronta(E, cred);
      R.durante({ metodo: "GET", h: async () => {
        assert.equal((await R.avisar(conexao, "evt_meio", "PAYMENT_UPDATED", p.externo)).status, 200);
        await processarEventosPendentes(R.deps(), E.id);
      } });
      assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "COBRANCA_MUDOU" });
      await recusa(p, "COBRANCA_MUDOU");
    }
    // Revisão: fato novo do mesmo crédito na linha (segue PRONTO, revisão sobe): recusa sem descer.
    {
      const p = await R.pronta(E, cred);
      R.durante({ metodo: "GET", h: () => R.gravarLinha(p.cob, E, p.c.parcelas[0], {
        tipo: "PRONTO", evidencias: ["TESTE:mesmo_credito"], sugestao: { pagamentoId: p.externo, valorCentavos: 10000, taxaCentavos: 150, pagoEm: HOJE } }) });
      assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "REVISAO_MUDOU" });
      await recusa(p, "REVISAO_MUDOU", false);
    }
    // Saldo: recebimento parcial poupado pela invalidação (a cobrança segue ATIVA) muda o saldo.
    {
      const p = await R.pronta(E, cred);
      R.durante({ metodo: "GET", h: async () => { await R.receberNaParcela(E, p.c, 50, p.cob.id); } });
      assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "SALDO_MUDOU" });
      await recusa(p, "SALDO_MUDOU");
      assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1, "só o parcial");
    }
    // Parcela: quitada no meio (recebimento poupado): não está mais em aberto.
    {
      const p = await R.pronta(E, cred);
      R.durante({ metodo: "GET", h: async () => { await R.receberNaParcela(E, p.c, 100, p.cob.id); } });
      assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "PARCELA_MUDOU" });
      await recusa(p, "PARCELA_MUDOU");
    }
    // Outra linha aberta na parcela: a cobrança antiga (aposentada pela baixa parcial) recebe crédito e abre CONFERIR.
    {
      const e = await R.emitida(E);
      await R.receberNaParcela(E, e.c, 50);
      const [velha] = await cobrancas(R.db, e.c.parcelas[0]);
      assert.deepEqual([velha.estado, velha.motivo !== null, velha.encerrada], ["CANCELADA", true, false], "aposentada só do nosso lado");
      const nova = ok(await emitirPixDaParcela(R.deps(), E.id, e.c.parcelas[0]));
      assert.equal(nova.valorCentavos, 5000, "novo QR no saldo, reservado na mesma transação");
      R.sim.pagar(cred, (await cobrancas(R.db, e.c.parcelas[0])).find((x) => x.id === nova.cobrancaId)!.id_externo!, { liquido: 49.5 });
      assert.equal(await conciliarCobranca(R.deps(), E.id, nova.cobrancaId), "PRONTO");
      const linhaNova = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === nova.cobrancaId)!;
      R.sim.pagar(cred, e.externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, velha.id), "CONFERIR", "aposentada com crédito abre CONFERIR");
      const daVelha = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === velha.id)!;
      assert.deepEqual([daVelha.tipo, daVelha.evidencias], ["CONFERIR", [`${e.externo}:RECEIVED:10000`]]);
      assert.deepEqual(await R.clicar(E, linhaNova), { ok: false, motivo: "OUTRA_LINHA_ABERTA" });
      assert.equal((await recebimentos(R.db, e.c.pagamento)).length, 1, "só a baixa parcial");
      const depois = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === nova.cobrancaId)!;
      assert.deepEqual([depois.tipo, depois.evidencias[0]], ["CONFERIR", RECUSA_DE("OUTRA_LINHA_ABERTA")]);
    }
  } finally {
    await R.fechar();
  }
});

test("166 C1: clique × baixa manual concorrente (duas conexões): um recebimento; a linha liga ao manual", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c1-manual");
    const p = await R.pronta(E, "cred-c1-manual");
    const tenant = { empresaComprovada: E.id, membershipId: randomUUID(), usuarioId: E.gestor };
    instalarPool(R.db2);
    // A baixa manual (outra conexão) entra durante a observação do clique e segura o COMMIT até a gravação do clique esperar.
    let manual: unknown;
    let soltou: Promise<void> = Promise.resolve();
    R.durante({ metodo: "GET", h: async () => {
      await R.db2.query("BEGIN");
      manual = await baixarRecebimentoNoTenant(executor(R.db2), tenant as never, HOJE, { parcelaId: p.c.parcelas[0], valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() },
        { token: E.token, usuarioId: E.gestor, origem: "financeiro", requestId: randomUUID() } as never);
      soltou = R.esperarTrava(R.db2, R.pid1).finally(() => R.db2.query("COMMIT").then(() => undefined));
    } });
    const clique = await R.clicar(E, p.linha).then((v) => v, (e: unknown) => e);
    await soltou;
    assert.deepEqual(clique, { ok: false, motivo: "COBRANCA_MUDOU" }, "a baixa manual aposentou a cobrança: nada gravado");
    const recs = await recebimentos(R.db, p.c.pagamento);
    assert.equal(recs.length, 1, "só a manual");
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.equal(l.tipo, "CONFERIR");
    assert.ok(manual);
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao, recebimentoId: recs[0].id }), { ok: true, recebimentoId: recs[0].id, reutilizado: false });
    assert.equal(await statusParcela(R.db, p.c.parcelas[0]), "PAGA");
  } finally {
    await R.fechar();
  }
});

test("166 C1: aviso cruzado acorda as duas cobranças e abre CONFERIR nas duas", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-c1-cruz");
    const x = await R.emitida(E);
    const y = await R.emitida(E);
    // id do pagamento de X com a referência de Y.
    assert.equal((await R.avisar(conexao, "evt_cruz", "PAYMENT_RECEIVED", x.externo, y.cob.id)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    for (const z of [x, y]) {
      const [cob] = await cobrancas(R.db, z.c.parcelas[0]);
      assert.equal(cob.acordada, true, "acordada");
      const l = (await linhaAberta(R.db, z.c.parcelas[0]))!;
      assert.deepEqual([l.tipo, l.evidencias], ["CONFERIR", ["AVISO:evt_cruz"]]);
      assert.equal(await emTransacao(R.db, () => bloqueioPixDaParcela(executor(R.db), E.id, z.c.parcelas[0])), "PIX_RECEBIDO_A_CONFIRMAR");
    }
    // O id avisado fica guardado fora do resumo da linha de Y: a leitura de Y o consulta direto.
    const vistos = (await R.db.query<{ tipo: string; valor: string }>(
      `SELECT tipo, valor FROM pix_cobranca_vistos WHERE cobranca_id = $1::uuid ORDER BY tipo, valor`, [y.cob.id])).rows;
    assert.ok(vistos.some((v) => v.tipo === "FATO" && v.valor === "AVISO:evt_cruz"));
    await conciliarCobranca(R.deps(), E.id, y.cob.id);
    assert.equal((await cobrancas(R.db, y.c.parcelas[0]))[0].acordada, false, "a leitura completa solta a acordada");
    assert.deepEqual(await recebimentos(R.db, x.c.pagamento), []);
    assert.deepEqual(await recebimentos(R.db, y.c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("166 C1: regra do QR na reserva e na entrega; 'não era pagamento' libera a parcela e a antiga segue lida", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-c1-qr";
    const { E } = await R.empresa(cred);
    await R.db.query(`INSERT INTO empresa_pix_recebimento (empresa_id, tipo_chave, chave, nome_recebedor, cidade_recebedor, atualizado_por)
                      VALUES ($1::uuid, 'EMAIL', 'pix@buffet.example', 'Buffet', 'Sao Paulo', $2::uuid)`, [E.id, E.gestor]);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const estatico = () => emTransacao(R.db, () => pixDaParcelaDoContrato(executor(R.db), E.id, c.contrato, c.parcelas[0], HOJE));
    assert.equal(ok(await estatico()).valorCentavos, 10000, "sem cobrança nem linha: a chave estática");
    // Entrega: uma linha abre durante o POST (aviso que chegou no meio): a cobrança fica ATIVA e nenhum QR sai.
    R.durante({ metodo: "POST", caminho: "/payments", h: async (init) => {
      const corpo = JSON.parse(String(init.body)) as { externalReference?: string };
      if (corpo.externalReference) await R.gravarLinha({ id: corpo.externalReference }, E, c.parcelas[0], { tipo: "CONFERIR", evidencias: ["TESTE:aviso_no_meio"] });
    } });
    const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    assert.equal(r.ok, false);
    assert.equal((r as { motivo: string }).motivo, "PIX_EM_CONFERENCIA", "linha aberta: nenhum QR entregue");
    const [antiga] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(antiga.estado, "ATIVA");
    assert.deepEqual(await estatico(), { ok: false, motivo: "PIX_RECEBIDO_A_CONFIRMAR", mensagem: "Recebemos seu Pix. O buffet está confirmando." });
    // Reserva: com a linha aberta, nem reaproveita nem reserva.
    const posts = postsDeCobranca(R.sim);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
    assert.equal(postsDeCobranca(R.sim), posts);
    // "Não era pagamento": exige a conferência no provedor; resolve, aposenta a cobrança do nosso lado e libera a parcela.
    const l = (await linhaAberta(R.db, c.parcelas[0]))!;
    assert.deepEqual(await naoEraPagamento(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao, conferidoNoProvedor: false }), { ok: false, motivo: "CONFERENCIA_OBRIGATORIA" });
    assert.deepEqual(await naoEraPagamento(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao, conferidoNoProvedor: true }), { ok: true, recebimentoId: null, reutilizado: false });
    const [resolvida] = await conferir(R.db, c.parcelas[0]);
    assert.deepEqual([resolvida.estado, resolvida.resolucao, resolvida.conferido], ["RESOLVIDO", "NAO_ERA_PAGAMENTO", true]);
    const [aposentada] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([aposentada.estado, aposentada.motivo, aposentada.encerrada], ["CANCELADA", "NAO_ERA_PAGAMENTO", false]);
    assert.equal(await emTransacao(R.db, () => bloqueioPixDaParcela(executor(R.db), E.id, c.parcelas[0])), "LIVRE");
    assert.equal(ok(await estatico()).valorCentavos, 10000, "liberada: sem cobrança aberta, a chave estática volta");
    // Cobrança aberta esconde a chave estática.
    const nova = ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    assert.notEqual(nova.cobrancaId, antiga.id);
    assert.deepEqual(await estatico(), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
    // A antiga segue lida: crédito nela abre linha nova a conferir, nunca recebimento.
    R.sim.pagar(cred, antiga.id_externo!);
    assert.equal(await conciliarCobranca(R.deps(), E.id, antiga.id), "CONFERIR");
    assert.equal((await conferir(R.db, c.parcelas[0])).filter((x) => x.estado === "ABERTO").length, 1);
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

// ================================================================== r10: achados da r9 do Astra (um teste por achado)

const vistosId = async (db: Client, cobranca: string) => (await db.query<{ valor: string }>(
  `SELECT valor FROM pix_cobranca_vistos WHERE cobranca_id = $1::uuid AND tipo = 'ID' ORDER BY valor`, [cobranca])).rows.map((r) => r.valor);
const avisosLigados = async (db: Client, cobranca: string) => Number((await db.query<{ n: string }>(
  `SELECT avisos_ligados::text AS n FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cobranca])).rows[0].n);
const credencialGuardada = async (db: Client, conexao: string) => (await db.query<{ tem: boolean }>(
  `SELECT credencial_cifrada IS NOT NULL AS tem FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexao])).rows[0].tem;
const estadoDoEvento = async (db: Client, evento: string) => (await db.query<{ estado: string }>(
  `SELECT estado FROM pix_provedor_eventos WHERE evento_id = $1`, [evento])).rows[0]?.estado ?? null;

test("r9 nº 2: aviso que completa o ciclo (o worker trata, lê PENDING e solta a acordada) antes da gravação do clique: recusa pelo contador", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-contador";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    assert.equal(await avisosLigados(R.db, p.cob.id), 0);
    // Durante a observação do clique: aviso e worker inteiro com o provedor mostrando o MESMO crédito (acordada limpa, a
    // linha segue PRONTO na mesma revisão). A acordada lida pelo clique (nula) é igual à atual: só o contador vê. (Com o
    // provedor mostrando PENDING no meio, a leitura completa agora desce a linha: "r10 nº 2" abaixo.)
    R.durante({ metodo: "GET", h: async () => {
      assert.equal((await R.avisar(conexao, "evt_ciclo", "PAYMENT_UPDATED", p.externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      await conciliarCobranca(R.deps(), E.id, p.cob.id);
      const [cob] = await cobrancas(R.db, p.c.parcelas[0]);
      assert.equal(cob.acordada, false, "o ciclo terminou antes da gravação: a acordada já foi solta");
      assert.equal(await estadoDoEvento(R.db, "evt_ciclo"), "PROCESSADO");
      const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
      assert.deepEqual([l.tipo, l.revisao], ["PRONTO", p.linha.revisao], "o mesmo crédito não mexe na linha");
    } });
    assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "COBRANCA_MUDOU" });
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "nenhum recebimento");
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.deepEqual([l.tipo, l.evidencias[0]], ["CONFERIR", RECUSA_DE("COBRANCA_MUDOU")]);
    assert.equal(await avisosLigados(R.db, p.cob.id), 1);
    // O contador só sobe: o banco recusa voltar e a cobrança nasce com zero.
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE parcela_cobrancas_pix SET avisos_ligados = 0 WHERE id = $1::uuid`, [p.cob.id]), /imutável/);
    await R.db.query("ROLLBACK");
  } finally {
    await R.fechar();
  }
});

test("r9 nº 3: aposentada encerrada que volta a ser pagável no provedor sai do encerramento, segue lida e segura a credencial", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-reaberta";
    const { E, conexao } = await R.empresa(cred);
    const e = await R.emitida(E);
    const pg = R.sim.pagamentos(cred).find((x) => x.id === e.externo)!;
    pg.deleted = true;
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CANCELADA");
    assert.deepEqual((({ estado, encerrada }) => [estado, encerrada])((await cobrancas(R.db, e.c.parcelas[0]))[0]), ["CANCELADA", true]);
    // O provedor mostra a cobrança pagável de novo; o aviso acorda; a leitura prova o pagável ANTES de consumir o aviso.
    pg.deleted = false;
    pg.status = "PENDING";
    assert.equal((await R.avisar(conexao, "evt_volta", "PAYMENT_UPDATED", e.externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    await conciliarCobranca(R.deps(), E.id, e.cob.id);
    const [reaberta] = await cobrancas(R.db, e.c.parcelas[0]);
    assert.deepEqual([reaberta.estado, reaberta.encerrada, reaberta.acordada], ["CANCELADA", false, false], "volta à fila das aposentadas");
    // Desconectar com a aposentada pagável: a drenagem mantém a credencial.
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await credencialGuardada(R.db, conexao.conexaoId), true, "credencial retida enquanto a aposentada é pagável");
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].encerrada, false);
    // Excluída de novo no provedor: a leitura encerra e só então a credencial sai.
    pg.deleted = true;
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].encerrada, true);
    assert.equal(await credencialGuardada(R.db, conexao.conexaoId), false, "drenada: a credencial é apagada");
    // A marca só é limpa, nunca trocada por outro valor.
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = encerrada_no_provedor_em + interval '1 second' WHERE id = $1::uuid`, [e.cob.id]), /imutável/);
    await R.db.query("ROLLBACK");
  } finally {
    await R.fechar();
  }
});

test("r9 nº 4: id novo com a nossa referência fica ligado na MESMA transação da evidência; queda antes de fechar o item não o perde", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-queda";
    const { E } = await R.empresa(cred);
    R.sim.proxima("DUPLICAR", { metodo: "POST", caminho: /^\/payments$/ });
    const e = await R.emitida(E);
    const b = R.sim.pagamentos(cred).find((x) => x.externalReference === e.cob.id && x.id !== e.externo)!.id;
    // Transações da leitura: 1 lê, 2 aplica (CONFERIR), 3 fecha o item. A 3ª cai.
    let n = 0;
    const real = transacaoReal(R.db);
    const caindo = (async (trabalho: Parameters<Deps["transacao"]>[0]) => {
      n += 1;
      if (n === 3) throw new Error("queda antes de fechar o item");
      return real(trabalho);
    }) as Deps["transacao"];
    await assert.rejects(conciliarCobranca(R.deps({ transacao: caindo }), E.id, e.cob.id), /queda antes de fechar o item/);
    assert.equal(n, 3);
    assert.deepEqual(await vistosId(R.db, e.cob.id), [b], "B ligada junto com a evidência");
    const l = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.ok(l.tipo === "CONFERIR" && l.evidencias.some((x) => x.startsWith(b + ":")), JSON.stringify(l.evidencias));
    // Retomada com B fora da busca: a consulta direta de B ainda a vê pagável.
    R.sim.proxima("BUSCA_VAZIA");
    const antes = R.sim.chamadas.length;
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CONFERIR");
    assert.ok(R.sim.chamadas.slice(antes).some((x) => x.metodo === "GET" && x.caminho === "/payments/" + b), "B consultada direto");
    assert.ok(R.sim.chamadas.slice(antes).some((x) => x.metodo === "GET" && x.caminho.startsWith("/payments?")), "a busca rodou (vazia)");
    assert.equal((await linhaAberta(R.db, e.c.parcelas[0]))!.tipo, "CONFERIR");
  } finally {
    await R.fechar();
  }
});

test("r9 nº 5: id descoberto na releitura do clique fica ligado e na evidência da recusa; aviso só com ele acha a cobrança", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-clique-b";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    // B nasce no provedor com a nossa referência depois da linha PRONTO (só a releitura do clique a vê).
    const criada = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", {
      method: "POST", redirect: "error", headers: { access_token: cred, "content-type": "application/json" },
      body: JSON.stringify({ customer: "cus_x", billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: p.cob.id }) });
    const b = ((await criada.json()) as { id: string }).id;
    assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), []);
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.equal(l.evidencias[0], RECUSA_DE("OBSERVACAO_DIFERENTE"));
    assert.ok(l.evidencias.includes(b + ":SEM_PAGAMENTO"), "a evidência concreta do clique: " + JSON.stringify(l.evidencias));
    assert.deepEqual(await vistosId(R.db, p.cob.id), [b], "B ligada pela recusa");
    // Aviso posterior só com B (sem referência): acha a cobrança pelo vínculo.
    R.sim.pagar(cred, b, { liquido: 98.5 });
    assert.equal((await R.avisar(conexao, "evt_so_b", "PAYMENT_RECEIVED", b)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await estadoDoEvento(R.db, "evt_so_b"), "PROCESSADO", "não DESCARTADO");
    assert.ok((await linhaAberta(R.db, p.c.parcelas[0]))!.evidencias.includes("AVISO:evt_so_b"));
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].acordada, true);
  } finally {
    await R.fechar();
  }
});

test("r9 nº 6: busca que devolve id com outra referência fica inconclusiva; a alheia não vira evidência nem vínculo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-alheia";
    const { E } = await R.empresa(cred);
    const e = await R.emitida(E);
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    // A resposta da busca ganha um pagamento de outra referência (filtro do provedor violado).
    let injetar = true;
    const comAlheia = (async (url: string, init: RequestInit) => {
      const r = await R.sim.fetch(url, init);
      const u = new URL(url);
      if (!injetar || String(init.method ?? "GET") !== "GET" || !u.pathname.endsWith("/payments") || !u.searchParams.get("externalReference")) return r;
      const corpo = (await r.json()) as { data: Array<Record<string, unknown>>; totalCount: number };
      const a = corpo.data.find((x) => x.id === e.externo)!;
      corpo.data.push({ ...a, id: "pay_alheia_r10", externalReference: randomUUID() });
      corpo.totalCount += 1;
      return new Response(JSON.stringify(corpo), { status: 200 });
    }) as Deps["fetch"];
    assert.equal(await conciliarCobranca(R.deps({ fetch: comAlheia }), E.id, e.cob.id), "AGUARDANDO", "busca inconclusiva");
    assert.equal(await linhaAberta(R.db, e.c.parcelas[0]), null, "a alheia não abre linha nem vira evidência");
    assert.deepEqual(await vistosId(R.db, e.cob.id), [], "a alheia não vira vínculo");
    injetar = false;
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "PRONTO", "busca limpa: segue o normal");
  } finally {
    await R.fechar();
  }
});

test("r10 vizinho do nº 5: clique que acha a linha já resolvida por outro clique também liga o id novo que viu", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-resolvida-b";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    let b = "";
    // Durante a observação do 2º clique: o 1º grava inteiro e só então B nasce com a nossa referência (o 2º vê B).
    R.durante({ metodo: "GET", h: async () => {
      ok(await R.clicar(E, p.linha));
      const criada = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", {
        method: "POST", redirect: "error", headers: { access_token: cred, "content-type": "application/json" },
        body: JSON.stringify({ customer: "cus_x", billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: p.cob.id }) });
      b = ((await criada.json()) as { id: string }).id;
    } });
    const tarde = await R.clicar(E, p.linha, R.deps2());
    assert.equal(tarde.ok, true, JSON.stringify(tarde));
    assert.equal((tarde as { reutilizado: boolean }).reutilizado, true);
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
    assert.deepEqual(await vistosId(R.db, p.cob.id), [b], "B ligada mesmo com a linha já resolvida");
    // r11 nº 4: o fato anormal que o 2º clique viu (B com a nossa referência) abre linha nova sob a mesma trava.
    const doClique = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.deepEqual([doClique.tipo, doClique.evidencias.includes(`${b}:SEM_PAGAMENTO`)], ["CONFERIR", true], JSON.stringify(doClique));
    R.sim.pagar(cred, b, { liquido: 98.5 });
    assert.equal((await R.avisar(conexao, "evt_b_paga", "PAYMENT_RECEIVED", b)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await estadoDoEvento(R.db, "evt_b_paga"), "PROCESSADO", "o 2º pagamento acha a cobrança paga");
    const abertas = (await conferir(R.db, p.c.parcelas[0])).filter((x) => x.estado === "ABERTO");
    assert.deepEqual(abertas.map((x) => [x.id, x.tipo, x.evidencias[0]]), [[doClique.id, "CONFERIR", "AVISO:evt_b_paga"]]);
  } finally {
    await R.fechar();
  }
});

test("r9 nº 8: dois emissores disputam a reserva (duas conexões); resposta do POST perdida não reemite e o id volta pela referência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-reserva";
    const { E } = await R.empresa(cred);
    // Corrida real: o 1º segura o COMMIT da reserva; o 2º (outra conexão) espera a trava do pagamento.
    {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      const g = porta();
      const primeiro = emitirPixDaParcela(R.deps({ transacao: transacaoSegurada(R.db, 1, g.segura, g.parou) }), E.id, c.parcelas[0]);
      await segurou(g, primeiro);
      const segundo = emitirPixDaParcela(R.deps2(), E.id, c.parcelas[0]).then((v) => v, (e: unknown) => e);
      try {
        await R.esperarTrava(R.db, R.pid2);
      } finally {
        g.abrir();
      }
      const r1 = ok(await primeiro);
      const r2 = (await segundo) as { ok: boolean; motivo?: string; cobrancaId?: string };
      const lista = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(lista.length, 1, "uma cobrança");
      assert.equal(postsDeCobranca(R.sim), 1, "um POST");
      assert.equal(r1.cobrancaId, lista[0].id);
      assert.equal(r2.cobrancaId, lista[0].id, JSON.stringify(r2));
      assert.ok(r2.ok === true || r2.motivo === "PIX_EM_ANDAMENTO", JSON.stringify(r2));
    }
    // O provedor aceita o POST e a resposta se perde: INCERTA, sem reenvio; a leitura acha o id pela referência.
    {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      const antes = postsDeCobranca(R.sim);
      R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      const [incerta] = await cobrancas(R.db, c.parcelas[0]);
      assert.deepEqual(r, { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: incerta.id });
      assert.deepEqual([incerta.estado, incerta.id_externo], ["INCERTA", null]);
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: incerta.id });
      assert.equal(postsDeCobranca(R.sim), antes + 1, "nenhum reenvio");
      const noProvedor = R.sim.pagamentos(cred).filter((x) => x.externalReference === incerta.id);
      assert.equal(noProvedor.length, 1, "uma cobrança no provedor");
      assert.equal(await conciliarCobranca(R.deps(), E.id, incerta.id), "LIGADA");
      const lista = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(lista.length, 1);
      assert.deepEqual([lista[0].estado, lista[0].id_externo], ["ATIVA", noProvedor[0].id], "id recuperado pela referência");
      const depois = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      assert.equal((depois as { cobrancaId?: string }).cobrancaId, incerta.id);
      assert.equal(postsDeCobranca(R.sim), antes + 1, "ainda um POST");
    }
  } finally {
    await R.fechar();
  }
});

// ================================================================== r10 (rodada r11): os seis achados e os vizinhos

test("r10 nº 1 e nº 4: PRONTO exige o id nas duas fontes e o vencimento enviado; o clique relê os dois (busca vazia, vencimento mudado)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-fontes";
    const { E } = await R.empresa(cred);
    // Classificação: GET RECEIVED e a busca completa vazia = CONFERIR (nunca PRONTO).
    const e = await R.emitida(E);
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    R.sim.proxima("BUSCA_VAZIA");
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CONFERIR", "o id gravado fora da busca completa");
    assert.equal((await linhaAberta(R.db, e.c.parcelas[0]))!.tipo, "CONFERIR");
    // Clique: a releitura vê a busca vazia.
    const a = await R.pronta(E, cred);
    R.sim.proxima("BUSCA_VAZIA");
    assert.deepEqual(await R.clicar(E, a.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, a.c.pagamento), []);
    const la = (await linhaAberta(R.db, a.c.parcelas[0]))!;
    assert.deepEqual([la.tipo, la.revisao, la.evidencias[0]], ["CONFERIR", a.linha.revisao + 1, RECUSA_DE("OBSERVACAO_DIFERENTE")]);
    // Vencimento mudado no Asaas (nas duas fontes: é o mesmo objeto do simulador): classificação e clique recusam.
    const v = await R.emitida(E);
    R.sim.pagar(cred, v.externo, { liquido: 98.5 });
    R.sim.pagamentos(cred).find((x) => x.id === v.externo)!.dueDate = somarDias(FUTURO, 1);
    assert.equal(await conciliarCobranca(R.deps(), E.id, v.cob.id), "CONFERIR", "vencimento diferente do emitido");
    const b = await R.pronta(E, cred);
    R.sim.pagamentos(cred).find((x) => x.id === b.externo)!.dueDate = somarDias(FUTURO, -1);
    assert.deepEqual(await R.clicar(E, b.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, b.c.pagamento), []);
    // Parcela vencida: emitida com a data de hoje (não a da parcela); paga, fica PRONTO e o clique grava.
    const vencida = await R.contratoReal(E, [{ valor: 100, vencimento: somarDias(HOJE, -5) }]);
    ok(await emitirPixDaParcela(R.deps(), E.id, vencida.parcelas[0]));
    const [cv] = await cobrancas(R.db, vencida.parcelas[0]);
    assert.equal(cv.vencimento, HOJE, "vencida: a cobrança nasce com o vencimento de hoje");
    assert.equal(R.sim.pagamentos(cred).find((x) => x.id === cv.id_externo)!.dueDate, HOJE);
    R.sim.pagar(cred, cv.id_externo!, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(R.deps(), E.id, cv.id), "PRONTO");
    ok(await R.clicar(E, (await linhaAberta(R.db, vencida.parcelas[0]))!));
    assert.equal(await statusParcela(R.db, vencida.parcelas[0]), "PAGA");
  } finally {
    await R.fechar();
  }
});

test("r10 nº 2: leitura periódica completa que contradiz a sugestão entre a leitura e a gravação do clique desce a linha; o clique recusa pela revisão", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-contradiz";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    // A leitura do clique (transação 1) e a observação veem RECEIVED; antes da gravação (transação 2), sem aviso nenhum, o
    // Asaas passa a mostrar PENDING e a leitura periódica roda inteira.
    let n = 0;
    const base = transacaoReal(R.db);
    const intercalada: Deps["transacao"] = async (trabalho) => {
      n += 1;
      if (n === 2) {
        const x = R.sim.pagamentos(cred).find((y) => y.id === p.externo)!;
        Object.assign(x, { status: "PENDING", paymentDate: null, clientPaymentDate: null });
        await conciliarCobranca(R.deps(), E.id, p.cob.id);
        const desceu = (await linhaAberta(R.db, p.c.parcelas[0]))!;
        assert.deepEqual([desceu.tipo, desceu.revisao], ["CONFERIR", p.linha.revisao + 1], "a leitura desce a PRONTO e sobe a revisão");
        assert.equal(desceu.evidencias[0], "LEITURA_CONTRADIZ:" + p.externo);
      }
      return base(trabalho);
    };
    assert.deepEqual(await R.clicar(E, p.linha, R.deps({ transacao: intercalada })), { ok: false, motivo: "REVISAO_MUDOU" });
    assert.equal(n, 2);
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "nada gravado");
    const [cob] = await cobrancas(R.db, p.c.parcelas[0]);
    assert.equal(cob.estado, "ATIVA");
    // Leitura que só falhou não contradiz: a PRONTO fica.
    const f = await R.pronta(E, cred);
    R.sim.proxima("ERRO_5XX", { metodo: "GET" });
    await conciliarCobranca(R.deps(), E.id, f.cob.id);
    const lf = (await linhaAberta(R.db, f.c.parcelas[0]))!;
    assert.deepEqual([lf.tipo, lf.revisao], ["PRONTO", f.linha.revisao], "fonte que falhou não contradiz");
    // Vizinho b: ATIVA excluída no provedor (NADA que aposenta) desce a PRONTO na MESMA transação que aposenta.
    const x = await R.pronta(E, cred);
    Object.assign(R.sim.pagamentos(cred).find((y) => y.id === x.externo)!, { status: "PENDING", paymentDate: null, clientPaymentDate: null, deleted: true });
    await conciliarCobranca(R.deps(), E.id, x.cob.id);
    const [cx] = await cobrancas(R.db, x.c.parcelas[0]);
    assert.deepEqual([cx.estado, cx.motivo], ["CANCELADA", "EXCLUIDA_NO_PROVEDOR"]);
    const lx = (await linhaAberta(R.db, x.c.parcelas[0]))!;
    assert.deepEqual([lx.tipo, lx.revisao, lx.evidencias[0]], ["CONFERIR", x.linha.revisao + 1, "LEITURA_CONTRADIZ:" + x.externo]);
    assert.deepEqual(await R.clicar(E, x.linha), { ok: false, motivo: "REVISAO_MUDOU" });
    assert.deepEqual(await recebimentos(R.db, x.c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("r10 nº 2 (vizinho b): o que conta como leitura que contradiz a sugestão", { skip: !opt() }, () => {
  const l = { id: "l", sugestao_pagamento_id: "pay_P", sugestao_valor_centavos: "10000", sugestao_taxa_centavos: "150", sugestao_pago_em: HOJE };
  const P = { id: "pay_P", status: "RECEIVED", billingType: "PIX", valorCentavos: 10000, liquidoCentavos: 9850, referencia: "r", vencimento: FUTURO, pagoEm: HOJE, excluida: false };
  const nada = { acao: "NADA", encerrar: false } as const;
  const inconclusivo = { acao: "INCONCLUSIVO" } as const;
  const o = (principal: unknown, busca: unknown) => ({ principal, busca, devolucao: new Map() }) as never;
  // Leitura completa sem o crédito (404 e busca vazia; só outros ids): contradiz.
  assert.equal(contradizSugestao(o("AUSENTE", []), { acao: "NADA", encerrar: true }, l), true);
  assert.equal(contradizSugestao(o(null, [{ ...P, id: "pay_Q", status: "PENDING" }]), nada, l), true);
  // Uma fonte mostra o id sugerido diferente (mesmo com a outra sem resposta): contradiz.
  for (const muda of [{ status: "PENDING" }, { excluida: true }, { valorCentavos: 10001 }, { liquidoCentavos: 9800 }, { pagoEm: FUTURO }])
    assert.equal(contradizSugestao(o({ ...P, ...muda }, "FALHOU"), inconclusivo, l), true, JSON.stringify(muda));
  // Só falha (nenhuma resposta) ou o mesmo crédito numa leitura incompleta: não contradiz. PRONTO e CONFERIR seguem pela registrarLinha.
  assert.equal(contradizSugestao(o("FALHOU", "FALHOU"), inconclusivo, l), false);
  assert.equal(contradizSugestao(o({ ...P }, "FALHOU"), inconclusivo, l), false);
  assert.equal(contradizSugestao(o("AUSENTE", []), { acao: "CONFERIR", evidencias: ["x"], encerrar: false }, l), false);
  // r11 nº 1: cada fonte obrigatória sozinha. 404 do id sugerido (gravado) contradiz com a busca falhando; busca completa
  // sem o id contradiz com o GET falhando. Busca parcial ou longa nunca prova ausência; 404 de OUTRO id gravado também não.
  assert.equal(contradizSugestao(o("AUSENTE", "FALHOU"), inconclusivo, l, "pay_P"), true, "404 do id sugerido, busca falhou");
  assert.equal(contradizSugestao(o("AUSENTE", "FALHOU"), inconclusivo, l, "pay_X"), false, "404 de outro id");
  assert.equal(contradizSugestao(o("AUSENTE", "FALHOU"), inconclusivo, l), false, "sem id gravado");
  assert.equal(contradizSugestao(o("FALHOU", []), inconclusivo, l, "pay_P"), true, "GET falhou, busca completa vazia");
  assert.equal(contradizSugestao(o("FALHOU", [{ ...P, id: "pay_Q", status: "PENDING" }]), inconclusivo, l, "pay_P"), true, "busca completa só com outro id");
  assert.equal(contradizSugestao(o("FALHOU", [{ ...P }]), inconclusivo, l, "pay_P"), false, "busca completa com o mesmo crédito");
  assert.equal(contradizSugestao(o("FALHOU", "LISTA_LONGA"), inconclusivo, l, "pay_P"), false, "lista longa não prova ausência");
  assert.equal(contradizSugestao({ principal: "FALHOU", busca: "FALHOU", buscaParcial: [], devolucao: new Map() } as never, inconclusivo, l, "pay_P"), false,
    "busca parcial não prova ausência");
  assert.equal(contradizSugestao({ principal: "FALHOU", busca: "FALHOU", avisados: [{ id: "pay_P", r: "AUSENTE" }], devolucao: new Map() } as never,
    inconclusivo, l, "pay_X"), true, "404 do id sugerido como conhecido");
});

test("r11 nº 1: com a linha PRONTO, a leitura com UMA fonte obrigatória contra o crédito desce a linha mesmo com a outra falhando; o clique recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r11-fontes";
    const { E } = await R.empresa(cred);
    const resposta404 = () => new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    for (const caso of ["404_E_BUSCA_FALHA", "GET_FALHA_E_BUSCA_VAZIA"] as const) {
      const p = await R.pronta(E, cred);
      let n = 0;
      const base = transacaoReal(R.db);
      const intercalada: Deps["transacao"] = async (trabalho) => {
        n += 1;
        if (n === 2) {
          // Entre a leitura do clique e a gravação: a leitura periódica roda com uma fonte contra e a outra falhando.
          let deps = R.deps();
          if (caso === "404_E_BUSCA_FALHA") {
            R.sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
            const real = R.sim.fetch;
            deps = R.deps({ fetch: (async (url: string, init: RequestInit) =>
              String(url).includes("/payments/" + p.externo) && !String(url).includes("/refunds") ? resposta404() : real(url, init)) as typeof real });
          } else {
            R.sim.proxima("ERRO_5XX", { metodo: "GET", caminho: new RegExp("^/payments/" + p.externo + "$") });
            R.sim.proxima("BUSCA_VAZIA");
          }
          assert.equal(await conciliarCobranca(deps, E.id, p.cob.id), "CONFERIR", caso + ": leitura inconclusiva que desce a linha");
          const [cb] = (await cobrancas(R.db, p.c.parcelas[0]));
          assert.deepEqual([cb.estado, cb.sem_conclusao], ["ATIVA", true], caso + ": segue sem conclusão, só a linha desceu");
          const desceu = (await linhaAberta(R.db, p.c.parcelas[0]))!;
          assert.deepEqual([desceu.tipo, desceu.revisao, desceu.evidencias[0]], ["CONFERIR", p.linha.revisao + 1, "LEITURA_CONTRADIZ:" + p.externo], caso);
        }
        return base(trabalho);
      };
      assert.deepEqual(await R.clicar(E, p.linha, R.deps({ transacao: intercalada })), { ok: false, motivo: "REVISAO_MUDOU" }, caso);
      assert.equal(n, 2);
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], caso + ": nada gravado");
    }
  } finally {
    await R.fechar();
  }
});

test("r11 nº 2: \"registrei à mão\" diz QUAL crédito registrou; A e B recebidos na mesma referência, registrar A deixa B pendente numa linha", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r11-dois-creditos";
    const { E } = await R.empresa(cred);
    const e = await R.emitida(E);
    const a = e.externo;
    const criada = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", {
      method: "POST", redirect: "error", headers: { access_token: cred, "content-type": "application/json" },
      body: JSON.stringify({ customer: "cus_x", billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: e.cob.id }) });
    const b = ((await criada.json()) as { id: string }).id;
    R.sim.pagar(cred, a, { liquido: 98.5 });
    R.sim.pagar(cred, b, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CONFERIR", "dois créditos na mesma referência");
    const l1 = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.ok(l1.evidencias.includes(`${a}:RECEIVED:10000`) && l1.evidencias.includes(`${b}:RECEIVED:10000`), JSON.stringify(l1.evidencias));
    const ctx = { token: E.token, requestId: randomUUID() };
    const pedido = (creditoId: string) => ({ linhaId: l1.id, revisao: l1.revisao, creditoId, baixa: { valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() } });
    // Crédito que não é desta cobrança (ou com texto inválido): recusado, nada gravado.
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido("pay_de_outra_cobranca") as never, ctx), { ok: false, motivo: "CREDITO_INVALIDO" });
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido("pay:x") as never, ctx), { ok: false, motivo: "CREDITO_INVALIDO" });
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), []);
    // Registra A: a linha fica com o crédito A (qualificado pela conta) e B volta numa linha nova na mesma transação.
    const feito = await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido(a) as never, ctx);
    assert.equal(feito.ok, true, JSON.stringify(feito));
    const registrado = (await R.db.query<{ credito_registrado: string }>(`SELECT credito_registrado FROM pix_a_conferir WHERE id = $1::uuid`, [l1.id])).rows[0];
    assert.match(registrado.credito_registrado, new RegExp(`^ASAAS:[A-Z]+:[^:]+:${E.id}:${a}$`));
    const l2 = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.deepEqual([l2.tipo, l2.evidencias], ["CONFERIR", [`CREDITO_SEM_DESTINO:${b}:${l1.id}`]], "B segue pendente");
    // A já tem destino: não pode ser registrado de novo nesta cobrança.
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { ...pedido(a), linhaId: l2.id, revisao: l2.revisao } as never, ctx),
      { ok: false, motivo: "CREDITO_INVALIDO" });
    // Nova leitura, sem aviso nenhum: B continua à vista da equipe (a mesma linha, nada perdido nem duplicado).
    await conciliarCobranca(R.deps(), E.id, e.cob.id);
    const l3 = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.equal(l3.id, l2.id);
    assert.ok(l3.evidencias.includes(`CREDITO_SEM_DESTINO:${b}:${l1.id}`), JSON.stringify(l3.evidencias));
    assert.equal((await recebimentos(R.db, e.c.pagamento)).length, 1);
    // Vizinho b: 2º crédito que só o clique viu (linha descida pela recusa); registrar o 1º deixa o 2º pendente.
    const q = await R.pronta(E, cred);
    let c2 = "";
    R.durante({ metodo: "GET", caminho: "/payments/" + q.externo, h: async () => {
      const r = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", {
        method: "POST", redirect: "error", headers: { access_token: cred, "content-type": "application/json" },
        body: JSON.stringify({ customer: "cus_x", billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: q.cob.id }) });
      c2 = ((await r.json()) as { id: string }).id;
      R.sim.pagar(cred, c2, { liquido: 98.5 });
    } });
    // O clique vê o 2º crédito: recusa (OBSERVACAO_DIFERENTE) e a linha desce com o fato; registrar o 1º deixa o 2º pendente.
    assert.deepEqual(await R.clicar(E, q.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    const lq = (await linhaAberta(R.db, q.c.parcelas[0]))!;
    assert.ok(lq.evidencias.includes(`${c2}:RECEIVED:10000`), JSON.stringify(lq.evidencias));
    ok(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { linhaId: lq.id, revisao: lq.revisao, creditoId: q.externo,
      baixa: { valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() } } as never, ctx));
    assert.deepEqual((await linhaAberta(R.db, q.c.parcelas[0]))!.evidencias, [`CREDITO_SEM_DESTINO:${c2}:${lq.id}`]);
  } finally {
    await R.fechar();
  }
});

test("r11 nº 3: aposentada só sai da leitura com evidência de encerramento remoto (CONFIRMED segue lida; sem id nunca encerra por busca vazia)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r11-encerrar";
    const { E } = await R.empresa(cred);
    // (a) Aposentada do nosso lado com o id CONFIRMED no provedor: CONFERIR, mas segue lida.
    const e = await R.emitida(E);
    R.sim.pagar(cred, e.externo, { liquido: 98.5, status: "CONFIRMED" });
    await R.receberNaParcela(E, e.c, 100);
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].estado, "CANCELADA");
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CONFERIR");
    const [ca] = await cobrancas(R.db, e.c.parcelas[0]);
    assert.equal(ca.encerrada, false, "CONFIRMED não é encerramento remoto");
    const la = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.ok(la.evidencias.includes(`${e.externo}:CONFIRMED:10000`), JSON.stringify(la.evidencias));
    ok(await naoEraPagamento(R.deps(), sessaoDe(E), { linhaId: la.id, revisao: la.revisao, conferidoNoProvedor: true }));
    // Depois da resolução, sem aviso: CONFIRMED vira RECEIVED; a leitura (ainda na fila) abre linha nova com o fato.
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "CONFERIR");
    const nova = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.notEqual(nova.id, la.id);
    assert.ok(nova.evidencias.includes(`${e.externo}:RECEIVED:10000`), JSON.stringify(nova.evidencias));
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].encerrada, true, "RECEIVED é final: agora sim encerra");
    // (b) POST incerto (sem id) aposentado; busca vazia por mais de 24 h não encerra; o id que aparece tarde é ligado.
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [incerta] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([incerta.estado, incerta.id_externo], ["INCERTA", null]);
    await R.receberNaParcela(E, c, 100);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
    const depois = (h: number) => R.deps({ agora: () => new Date(Date.now() + h * 3600_000) });
    R.sim.proxima("BUSCA_VAZIA");
    await conciliarCobranca(depois(25), E.id, incerta.id);
    R.sim.proxima("BUSCA_VAZIA");
    await conciliarCobranca(depois(24 * 40), E.id, incerta.id);
    const [semId] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([semId.encerrada, semId.id_externo], [false, null], "sem id: a busca vazia nunca encerra");
    await conciliarCobranca(R.deps(), E.id, incerta.id);
    const tarde = R.sim.pagamentos(cred).filter((x) => x.externalReference === incerta.id).map((x) => x.id);
    assert.equal(tarde.length, 1);
    const [ligada] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([ligada.estado, ligada.id_externo, ligada.encerrada], ["CANCELADA", tarde[0], false], "o id que apareceu tarde foi ligado");
  } finally {
    await R.fechar();
  }
});

test("r11 nº 4: o clique que acha a linha resolvida ou com revisão nova registra o fato anormal que viu (disputa no id conhecido)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r11-disputa";
    const { E } = await R.empresa(cred);
    // Linha resolvida por outro clique; a disputa aparece durante a observação deste.
    const p = await R.pronta(E, cred);
    R.durante({ metodo: "GET", caminho: "/payments/" + p.externo, h: async () => {
      ok(await R.clicar(E, p.linha, R.deps2()));
      R.sim.disputar(cred, p.externo);
    } });
    const tarde = await R.clicar(E, p.linha);
    assert.equal(tarde.ok, true, JSON.stringify(tarde));
    assert.equal((tarde as { reutilizado: boolean }).reutilizado, true, "o retorno segue idempotente");
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
    const aberta = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.ok(aberta && aberta.tipo === "CONFERIR" && aberta.evidencias.includes(`${p.externo}:CHARGEBACK_REQUESTED:10000`), JSON.stringify(aberta));
    // A disputa passou (transitória): a leitura não apaga nem duplica; segue uma linha aberta.
    R.sim.pagamentos(cred).find((x) => x.id === p.externo)!.status = "RECEIVED";
    await conciliarCobranca(R.deps(), E.id, p.cob.id);
    const abertas = (await conferir(R.db, p.c.parcelas[0])).filter((x) => x.estado === "ABERTO");
    assert.deepEqual(abertas.map((x) => x.id), [aberta.id]);
    // Revisão nova durante a observação: REVISAO_MUDOU e a linha aberta ganha a disputa (revisão sobe de novo).
    const q = await R.pronta(E, cred);
    R.durante({ metodo: "GET", caminho: "/payments/" + q.externo, h: async () => {
      await R.gravarLinha(q.cob, E, q.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["AVISO:evt_r11_rev"] });
      R.sim.disputar(cred, q.externo);
    } });
    assert.deepEqual(await R.clicar(E, q.linha), { ok: false, motivo: "REVISAO_MUDOU" });
    const lq = (await linhaAberta(R.db, q.c.parcelas[0]))!;
    assert.equal(lq.revisao, q.linha.revisao + 2);
    assert.ok(lq.evidencias.includes(`${q.externo}:CHARGEBACK_REQUESTED:10000`), JSON.stringify(lq.evidencias));
    assert.deepEqual(await recebimentos(R.db, q.c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("r11 nº 5: PAGA da janela de 30 dias com devoluções sempre falhando abre UMA linha SEM_CONCLUSAO depois de 24 h", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r11-paga-sem-conclusao";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "PAGA");
    const ler = async (h: number) => {
      R.sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /\/refunds$/ });
      return conciliarCobranca(R.deps({ agora: () => new Date(Date.now() + h * 3600_000) }), E.id, p.cob.id);
    };
    assert.equal(await ler(0), "AGUARDANDO");
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].sem_conclusao, true);
    assert.equal(await linhaAberta(R.db, p.c.parcelas[0]), null, "antes do prazo: nada");
    assert.equal(await ler(25), "CONFERIR");
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.ok(l.tipo === "CONFERIR" && l.evidencias.some((x) => x.startsWith("SEM_CONCLUSAO:")), JSON.stringify(l));
    await ler(26);
    await ler(50);
    const abertas = (await conferir(R.db, p.c.parcelas[0])).filter((x) => x.estado === "ABERTO");
    assert.deepEqual(abertas.map((x) => [x.id, x.revisao]), [[l.id, l.revisao]], "uma linha só, sem revisão nova");
  } finally {
    await R.fechar();
  }
});

test("r10 nº 5: \"registrei à mão\" cria (ou reutiliza) a baixa e resolve a linha na MESMA transação; falha na 2ª escrita desfaz as duas", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-manual";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const ctx = { token: E.token, requestId: randomUUID() };
    const chave = randomUUID();
    const pedido = { linhaId: p.linha.id, revisao: p.linha.revisao, creditoId: p.externo, baixa: { valor: 100, data: HOJE, forma: "PIX", chave } };
    // Sem contexto da pessoa: nada feito.
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido as never), { ok: false, motivo: "RECEBIMENTO_INVALIDO" });
    // Falha entre as duas escritas: a resolução da linha quebra depois da baixa (gatilho temporário só deste teste).
    await R.db.query(`CREATE FUNCTION pg_temp.r11_falhar() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN IF NEW.estado = 'RESOLVIDO' THEN RAISE EXCEPTION 'r11_falha_na_resolucao'; END IF; RETURN NEW; END $f$`);
    await R.db.query(`CREATE TRIGGER r11_falhar BEFORE UPDATE ON pix_a_conferir FOR EACH ROW EXECUTE FUNCTION pg_temp.r11_falhar()`);
    try {
      await assert.rejects(registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido as never, ctx), /r11_falha_na_resolucao/);
    } finally {
      await R.db.query(`DROP TRIGGER r11_falhar ON pix_a_conferir`);
    }
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "a baixa foi desfeita com a resolução");
    const intacta = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.deepEqual([intacta.estado, intacta.tipo, intacta.revisao], ["ABERTO", "PRONTO", p.linha.revisao]);
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "ATIVA", "a cobrança não foi aposentada");
    // De novo, sem a falha: uma baixa, a linha ligada a ela, a parcela paga, a cobrança aposentada do nosso lado.
    const feito = await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido as never, ctx);
    assert.equal(feito.ok, true, JSON.stringify(feito));
    const recs = await recebimentos(R.db, p.c.pagamento);
    assert.equal(recs.length, 1);
    assert.deepEqual(feito, { ok: true, recebimentoId: recs[0].id, reutilizado: false });
    const [r] = await conferir(R.db, p.c.parcelas[0]);
    assert.deepEqual([r.estado, r.resolucao, r.recebimento], ["RESOLVIDO", "REGISTRADO_MANUAL", recs[0].id]);
    assert.equal(await statusParcela(R.db, p.c.parcelas[0]), "PAGA");
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "CANCELADA");
    // Repetido com a mesma chave: o mesmo recebimento, nenhum outro. Outra chave: a linha já está resolvida.
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), pedido as never, ctx), { ok: true, recebimentoId: recs[0].id, reutilizado: true });
    assert.deepEqual(await registrarRecebimentoPix(R.deps(), sessaoDe(E), { ...pedido, baixa: { ...pedido.baixa, chave: randomUUID() } } as never, ctx), { ok: false, motivo: "JA_RESOLVIDA" });
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
  } finally {
    await R.fechar();
  }
});

test("r10 nº 6 e vizinho d: os CHECKs das tabelas novas recusam combinação parcial de campos", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-check";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const db = R.db;
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
      // Cópias com os CHECKs das tabelas (sem gatilhos nem chaves estrangeiras): cada variação só esbarra no CHECK.
      for (const t of ["pix_a_conferir", "parcela_cobrancas_pix", "pix_provedor_eventos", "empresa_pix_provedor"])
        await db.query(`CREATE TEMP TABLE r11_${t} (LIKE public.${t} INCLUDING DEFAULTS INCLUDING CONSTRAINTS) ON COMMIT DROP`);
      await db.query(`INSERT INTO r11_pix_a_conferir SELECT * FROM pix_a_conferir WHERE id = $1::uuid`, [p.linha.id]);
      await db.query(`INSERT INTO r11_parcela_cobrancas_pix SELECT * FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [p.cob.id]);
      await db.query(`INSERT INTO r11_empresa_pix_provedor SELECT * FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [E.id]);
      const recusa = async (tabela: string, set: string, restricao: string, valores: unknown[] = []) => {
        await db.query("SAVEPOINT r11");
        const erro = await db.query(`UPDATE r11_${tabela} SET ${set}`, valores).then(() => null, (e: { code?: string; constraint?: string }) => e);
        await db.query("ROLLBACK TO SAVEPOINT r11");
        assert.ok(erro, `${tabela}: ${set} deveria ser recusado`);
        assert.deepEqual([erro.code, erro.constraint], ["23514", restricao], `${tabela}: ${set}`);
      };
      const aceita = async (tabela: string, set: string, valores: unknown[] = []) => {
        await db.query("SAVEPOINT r11");
        await db.query(`UPDATE r11_${tabela} SET ${set}`, valores);
        await db.query("ROLLBACK TO SAVEPOINT r11");
      };
      const u = E.gestor;
      // pix_a_conferir: ABERTO sem nenhum campo da resolução; RESOLVIDO inteiro.
      await aceita("pix_a_conferir", "tipo = tipo");
      await recusa("pix_a_conferir", "resolvido_por = $1::uuid", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "resolvido_em = now()", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "recebimento_id = gen_random_uuid()", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "conferido_no_provedor = true", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "resolucao = 'NAO_ERA_PAGAMENTO'", "kidmais166_conferir_resolucao");
      await aceita("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', conferido_no_provedor = true, resolvido_por = $1::uuid, resolvido_em = now()", [u]);
      await aceita("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', recebimento_id = gen_random_uuid(), resolvido_por = $1::uuid, resolvido_em = now()", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', conferido_no_provedor = true, resolvido_por = $1::uuid", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', conferido_no_provedor = true, resolvido_em = now()", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'REGISTRADO_MANUAL', recebimento_id = gen_random_uuid(), conferido_no_provedor = true, resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      // r11 nº 2: o crédito registrado só existe na REGISTRADO_MANUAL (nunca na aberta, na confirmada ou na "não era").
      await aceita("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'REGISTRADO_MANUAL', recebimento_id = gen_random_uuid(), credito_registrado = 'ASAAS:LOCAL:c1:e:pay_1', resolvido_por = $1::uuid, resolvido_em = now()", [u]);
      await recusa("pix_a_conferir", "credito_registrado = 'ASAAS:LOCAL:c1:e:pay_1'", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', recebimento_id = gen_random_uuid(), credito_registrado = 'ASAAS:LOCAL:c1:e:pay_1', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', conferido_no_provedor = true, credito_registrado = 'ASAAS:LOCAL:c1:e:pay_1', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'REGISTRADO_MANUAL', recebimento_id = gen_random_uuid(), credito_registrado = 'pay_1', resolvido_por = $1::uuid, resolvido_em = now()", "pix_a_conferir_credito_registrado_check", [u]);
      // Sugestão inteira ou nenhuma (a CONFERIR também).
      await aceita("pix_a_conferir", "tipo = 'CONFERIR', sugestao_pagamento_id = NULL, sugestao_valor_centavos = NULL, sugestao_taxa_centavos = NULL, sugestao_pago_em = NULL");
      await recusa("pix_a_conferir", "tipo = 'CONFERIR', sugestao_taxa_centavos = NULL", "kidmais166_conferir_sugestao");
      await recusa("pix_a_conferir", "tipo = 'CONFERIR', sugestao_pago_em = NULL", "kidmais166_conferir_sugestao");
      // parcela_cobrancas_pix (ATIVA com QR): dados de pagamento só na PAGA, motivo só (e sempre) na aposentada, validade só com QR.
      await aceita("parcela_cobrancas_pix", "estado = estado");
      await recusa("parcela_cobrancas_pix", "pago_em = now()", "kidmais166_cobranca_paga_dados");
      await recusa("parcela_cobrancas_pix", "taxa_centavos = 150", "kidmais166_cobranca_paga_dados");
      await recusa("parcela_cobrancas_pix", "estado = 'PAGA', recebimento_id = gen_random_uuid(), taxa_centavos = 150", "kidmais166_cobranca_paga_dados");
      await recusa("parcela_cobrancas_pix", "estado = 'PAGA', recebimento_id = gen_random_uuid(), pago_em = now()", "kidmais166_cobranca_paga_dados");
      await aceita("parcela_cobrancas_pix", "estado = 'PAGA', recebimento_id = gen_random_uuid(), pago_em = now(), taxa_centavos = 0");
      await recusa("parcela_cobrancas_pix", "estado = 'CANCELADA'", "kidmais166_cobranca_motivo");
      await recusa("parcela_cobrancas_pix", "motivo_cancelamento = 'SALDO_ALTERADO'", "kidmais166_cobranca_motivo");
      await aceita("parcela_cobrancas_pix", "estado = 'EXPIRADA', motivo_cancelamento = 'EXPIRADA'");
      await recusa("parcela_cobrancas_pix", "copia_e_cola = NULL, expira_em = now()", "kidmais166_cobranca_qr");
      await aceita("parcela_cobrancas_pix", "copia_e_cola = NULL, expira_em = NULL");
      // pix_provedor_eventos: PENDENTE sem processado_em; PROCESSADO com; DESCARTADO pode nascer sem.
      await db.query(`INSERT INTO r11_pix_provedor_eventos (id, empresa_id, conexao_id, provedor, evento_id, tipo, estado)
                      SELECT gen_random_uuid(), empresa_id, id, provedor, 'evt_r11', 'PAYMENT_UPDATED', 'PENDENTE' FROM r11_empresa_pix_provedor`);
      await recusa("pix_provedor_eventos", "processado_em = now()", "kidmais166_eventos_processado");
      await recusa("pix_provedor_eventos", "estado = 'PROCESSADO'", "kidmais166_eventos_processado");
      await aceita("pix_provedor_eventos", "estado = 'PROCESSADO', processado_em = now()");
      await aceita("pix_provedor_eventos", "estado = 'DESCARTADO'");
      // empresa_pix_provedor: quem desconectou só com quando.
      await recusa("empresa_pix_provedor", "desconectado_por = $1::uuid", "kidmais166_desconexao", [u]);
      await aceita("empresa_pix_provedor", "estado = 'DESCONECTADA', desconectado_em = now(), desconectado_por = $1::uuid", [u]);
    } finally {
      await db.query("ROLLBACK");
    }
  } finally {
    await R.fechar();
  }
});
