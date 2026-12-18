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
 * 166 (L1) — baixa automática do Pix das parcelas pela conta Asaas do buffet, no PostgreSQL DESCARTÁVEL no modelo 166.
 * O provedor é o simulador da API Asaas (fetch injetado; nenhuma rede). Cada cenário usa um contrato próprio.
 * A primeira suíte roda numa transação externa nunca confirmada: cada "transação" do serviço é um SAVEPOINT e, no fim,
 * os validadores diferidos são forçados (o que o COMMIT faria). A segunda confirma de verdade e usa duas conexões
 * para as corridas (dois cliques; baixa manual × aviso do provedor).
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
type Ator = typeof import("../../services/ator-sistema-pix.ts");
type Baixa = typeof import("../../../financeiro/baixa.ts");
type Banco = typeof import("./banco.ts");
type Servico = typeof import("../../services/pagamento.service.ts");
const { emitirPixDaParcela } = carregar<Emissao>("lib/pagamentos/pix/parcela/emissao.ts");
const { conciliarCobranca, conciliarEmpresa, processarEventosPendentes, cicloPixParcelas, PRAZO_SEM_CONCLUSAO_MS } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
const { registrarRecebimentoPixConciliado } = carregar<Servico>("lib/pagamentos/services/pagamento.service.ts");
const { receberWebhookPix } = carregar<Webhook>("lib/pagamentos/pix/parcela/webhook.ts");
const { conectarProvedorPix, desconectarProvedorPix } = carregar<Conexao>("lib/pagamentos/pix/parcela/conexao.ts");
const { parcelaComPixEmAndamento } = carregar<Bloqueio>("lib/pagamentos/pix/parcela/bloqueio.ts");
const { criarSimuladorAsaas } = carregar<Falso>("lib/pagamentos/pix/provedor/falso.ts");
const { pixDaParcelaDoContrato } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
const { marcarSistemaPix } = carregar<Ator>("lib/pagamentos/services/ator-sistema-pix.ts");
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
  return (await db.query<{ id: string; estado: string; id_externo: string | null; cancelar: boolean; valor_centavos: string; vencimento: string; taxa_centavos: number | null; recebimento_id: string | null; copia_e_cola: string | null; acordada: boolean; sem_conclusao: boolean; encerrada: boolean }>(
    `SELECT id::text, estado, id_externo, cancelar, valor_centavos::text, vencimento::text, taxa_centavos::int AS taxa_centavos, recebimento_id::text, copia_e_cola,
            acordada_em IS NOT NULL AS acordada, sem_conclusao_desde IS NOT NULL AS sem_conclusao, encerrada_no_provedor_em IS NOT NULL AS encerrada
       FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
/** Pendências da parcela (r7: só evidências e estado; no máximo uma ABERTA por cobrança). */
async function conferir(db: Client, parcela: string) {
  return (await db.query<{ cobranca: string; evidencias: string[]; estado: string }>(
    `SELECT cobranca_id::text AS cobranca, evidencias, estado FROM pix_a_conferir WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
/** Evidências das pendências ABERTAS da parcela (vazio sem pendência aberta). */
const abertas = async (db: Client, parcela: string) => (await conferir(db, parcela)).filter((x) => x.estado === "ABERTO").flatMap((x) => x.evidencias);
/** A equipe exclui o pagamento no Asaas (r9 ponto 8: o sistema só exclui a cobrança comprovadamente emitida por ele). */
function excluirNoAsaas(sim: { pagamentos(cred: string): Array<{ id: string; deleted: boolean }> }, cred: string, id: string) {
  sim.pagamentos(cred).find((p) => p.id === id)!.deleted = true;
}
/** Resolve as pendências abertas da parcela como a Gestão faria. */
async function resolver(db: Client, parcela: string, gestor: string) {
  await db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid, conferido_no_provedor = true WHERE parcela_id = $1::uuid AND estado = 'ABERTO'`, [parcela, gestor]);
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

test("166: emissão, aviso, conciliação e baixa pelo ator SISTEMA, com todas as recusas seguras", { skip: !opt(), timeout: 600_000 }, async () => {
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
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false);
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
    await db.query("SAVEPOINT cadeia");
    await assert.rejects(db.query(
      `INSERT INTO parcela_cobrancas_pix (empresa_id, conexao_id, pagamento_id, plano_id, parcela_id, numero_parcela, valor_centavos, vencimento, parcela_vencimento)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1, 10000, $6::date, $6::date)`, [A.id, conexaoA.conexaoId, cB.pagamento, cB.plano, cB.parcelas[0], FUTURO]));
    await db.query("ROLLBACK TO SAVEPOINT cadeia");

    // --- webhook: código errado, token errado, sem conexão; corpo só com ids; repetido; fora de ordem.
    const corpo = (id: string, tipo: string, pagamento: string | null, referencia?: string) => ({ id, event: tipo, payment: pagamento ? { id: pagamento, customer: "cus_x", cpfCnpj: CPF, value: 1, externalReference: referencia } : undefined });
    assert.equal((await receberWebhookPix(pedidoWebhook("y".repeat(32), conexaoA.tokenWebhook, corpo("evt_1", "PAYMENT_RECEIVED", cob1.id_externo)), "y".repeat(32), webhookDeps)).status, 404);
    assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoB.tokenWebhook, corpo("evt_1", "PAYMENT_RECEIVED", cob1.id_externo)), conexaoA.codigoWebhook, webhookDeps)).status, 401);
    assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, null, corpo("evt_1", "PAYMENT_RECEIVED", cob1.id_externo)), conexaoA.codigoWebhook, webhookDeps)).status, 401);
    // Aviso de "recebido" ANTES do pagamento existir (fora de ordem): a conciliação consulta o provedor e não baixa.
    const r1 = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo("evt_1", "PAYMENT_RECEIVED", cob1.id_externo)), conexaoA.codigoWebhook, webhookDeps);
    assert.equal(r1.status, 200);
    assert.deepEqual(agendados, [A.id]);
    const gravado = (await db.query(`SELECT * FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND evento_id = 'evt_1'`, [A.id])).rows[0];
    assert.equal(JSON.stringify(gravado).includes(CPF), false, "nada do corpo além dos ids");
    await processarEventosPendentes(deps(), A.id);
    assert.equal((await cobrancas(db, c1.parcelas[0]))[0].estado, "ATIVA", "aviso sem pagamento real não baixa");
    assert.deepEqual(await recebimentos(db, c1.pagamento), []);
    // Pago no provedor (líquido validado define a tarifa); aviso repetido = um recebimento só.
    sim.pagar("cred-a", cob1.id_externo!, { liquido: 98.5 });
    const r2 = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo("evt_2", "PAYMENT_RECEIVED", cob1.id_externo)), conexaoA.codigoWebhook, webhookDeps);
    assert.equal(r2.status, 200);
    const r2b = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo("evt_2", "PAYMENT_RECEIVED", cob1.id_externo)), conexaoA.codigoWebhook, webhookDeps);
    assert.deepEqual(await r2b.json(), { recebido: true, duplicado: true });
    await processarEventosPendentes(deps(), A.id);
    await processarEventosPendentes(deps(), A.id);
    assert.equal((await cobrancas(db, c1.parcelas[0]))[0].acordada, true, "r7: o aviso só acorda (sem rede)");
    assert.equal(await conciliarCobranca(deps(), A.id, cob1.id), "BAIXADA", "a consulta da acordada baixa");
    assert.equal(await conciliarCobranca(deps(), A.id, cob1.id), "SEM_ACAO", "já baixada: só confere devolução");
    const rec1 = await recebimentos(db, c1.pagamento);
    assert.equal(rec1.length, 1, "um recebimento só");
    assert.equal(rec1[0].status, "CONFIRMADO");
    assert.equal(rec1[0].valor, "100.00");
    assert.equal(rec1[0].provedor, "ASAAS_PIX");
    assert.deepEqual(rec1[0].metadata, { forma: "PIX", taxaCentavos: 150, cobrancaPixId: cob1.id }, "tarifa = bruto − líquido");
    assert.ok(rec1[0].referencia!.includes(conexaoA.conexaoId) === false && rec1[0].referencia!.startsWith("ASAAS:LOCAL:"), "referência qualificada por ambiente, conta e empresa");
    assert.equal(await statusParcela(db, c1.parcelas[0]), "PAGA");
    const pago = (await cobrancas(db, c1.parcelas[0]))[0];
    assert.equal(pago.estado, "PAGA");
    assert.equal(pago.taxa_centavos, 150);
    assert.equal(pago.recebimento_id, rec1[0].id);
    // Ator SISTEMA sem token administrativo: evento, sem usuário nem sessão, ligado à cobrança.
    const ev = (await db.query<{ ator_tipo: string; usuario_id: string | null; sessao_id: string | null; resultado: Record<string, unknown> }>(
      `SELECT ator_tipo, usuario_id::text, sessao_id::text, resultado FROM pagamento_eventos WHERE pagamento_id = $1::uuid AND tipo = 'RECEBIMENTO_CONFIRMADO'`, [c1.pagamento])).rows;
    assert.equal(ev.length, 1);
    assert.equal(ev[0].ator_tipo, "SISTEMA");
    assert.equal(ev[0].usuario_id, null);
    assert.equal(ev[0].sessao_id, null);
    assert.equal(ev[0].resultado.cobrancaPixId, cob1.id);
    const aud = (await db.query<{ ator_tipo: string; usuario_id: string | null }>(`SELECT ator_tipo, usuario_id::text FROM auditoria WHERE acao = 'RECEBIMENTO_CONFIRMADO' AND entidade_id = $1::uuid`, [rec1[0].id])).rows;
    assert.deepEqual(aud, [{ ator_tipo: "SISTEMA", usuario_id: null }], "auditoria do recebimento na mesma transação, ator SISTEMA");
    // A CHECK alargada da 015 só aceita SISTEMA com a cobrança; o gatilho exige a cobrança e o recebimento coerentes.
    await db.query("SAVEPOINT check015");
    await assert.rejects(db.query(
      `INSERT INTO pagamento_eventos (pagamento_id, sequencia, tipo, chave_idempotencia, pedido_hash, usuario_id, ator_tipo, identidade_snapshot, request_id, dados_antes, dados_depois, resultado)
       VALUES ($1::uuid, 999, 'RECEBIMENTO_CONFIRMADO', $2::uuid, $3, NULL, 'SISTEMA', '{}'::jsonb, $4::uuid, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb)`, [c1.pagamento, randomUUID(), "d".repeat(64), randomUUID()]));
    await db.query("ROLLBACK TO SAVEPOINT check015");
    await db.query("SAVEPOINT check015");
    await assert.rejects(db.query(
      `INSERT INTO pagamento_eventos (pagamento_id, sequencia, tipo, chave_idempotencia, pedido_hash, usuario_id, ator_tipo, identidade_snapshot, request_id, dados_antes, dados_depois, resultado)
       VALUES ($1::uuid, 999, 'RECEBIMENTO_CONFIRMADO', $2::uuid, $3, NULL, 'SISTEMA', '{}'::jsonb, $4::uuid, '{}'::jsonb, '{}'::jsonb, jsonb_build_object('cobrancaPixId', $5::text, 'movimentoId', $6::text))`,
      [c1.pagamento, randomUUID(), "d".repeat(64), randomUUID(), cob1.id, rec1[0].id]), "cobrança já paga não aceita outro evento SISTEMA");
    await db.query("ROLLBACK TO SAVEPOINT check015");
    assert.throws(() => marcarSistemaPix({ origem: "x", requestId: randomUUID(), token: "tok" } as never, cob1.id), "contexto com token nunca vira SISTEMA");
    assert.throws(() => marcarSistemaPix({ origem: "x", requestId: randomUUID(), usuarioId: A.gestor } as never, cob1.id));

    // --- devolução depois da baixa (r7; r9 ponto 9): o fato vira evidência com o NÚMERO de devoluções; a 2ª devolução
    //     parcial, sem segundo aviso, é fato novo (DEVOLUCAO_2); o mesmo fato não reabre; a devolução total (REFUNDED,
    //     DEVOLUCAO_3) abre outra pendência mesmo com a anterior resolvida.
    const devolucoes = async () => (await conferir(db, c1.parcelas[0])).map((x) => [x.evidencias, x.estado]);
    const devParcial = `${cob1.id_externo}:RECEIVED:10000:DEVOLUCAO_1`;
    const resolverCob1 = () => db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid, conferido_no_provedor = true WHERE cobranca_id = $1::uuid AND estado = 'ABERTO'`, [cob1.id, A.gestor]);
    sim.estornar("cred-a", cob1.id_externo!, 30);
    await conciliarCobranca(deps(), A.id, cob1.id);
    sim.estornar("cred-a", cob1.id_externo!, 20);
    await conciliarCobranca(deps(), A.id, cob1.id);
    const devSegunda = `${cob1.id_externo}:RECEIVED:10000:DEVOLUCAO_2`;
    assert.deepEqual(await devolucoes(), [[[devParcial, devSegunda], "ABERTO"]], "r9 ponto 9: a segunda devolução, sem segundo aviso, aparece");
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [[[devParcial, devSegunda], "ABERTO"]], "uma por cobrança, o mesmo fato uma vez");
    assert.equal((await cobrancas(db, c1.parcelas[0]))[0].estado, "PAGA", "PAGA segue PAGA com a pendência");
    await resolverCob1();
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [[[devParcial, devSegunda], "RESOLVIDO"]], "resolvida não reabre com o mesmo fato");
    sim.estornar("cred-a", cob1.id_externo!, 50);
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [[[devParcial, devSegunda], "RESOLVIDO"], [[`${cob1.id_externo}:REFUNDED:10000:DEVOLUCAO_3`], "ABERTO"]], "devolução total é fato novo: avisa de novo");
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.equal((await conferir(db, c1.parcelas[0])).length, 2, "e o mesmo fato não repete");
    assert.equal((await recebimentos(db, c1.pagamento)).length, 1, "devolução não desfaz a baixa sozinha");

    // --- saldo muda com o QR aberto: baixa manual parcial na parcela 2 → cobrança vai a cancelar → DELETE no provedor.
    const e2 = ok(await emitirPixDaParcela(deps(), A.id, c1.parcelas[1]));
    assert.equal(e2.valorCentavos, 20000);
    const tenantA = { empresaComprovada: A.id, membershipId: randomUUID(), usuarioId: A.gestor };
    await transacao(async (tx) => baixarRecebimentoNoTenant(tx, tenantA as never, HOJE, { parcelaId: c1.parcelas[1], valor: 50, data: HOJE, forma: "PIX", chave: randomUUID() },
      { token: A.token, usuarioId: A.gestor, origem: "financeiro", requestId: randomUUID() } as never));
    const cob2 = (await cobrancas(db, c1.parcelas[1]))[0];
    assert.equal(cob2.estado, "CANCELANDO", "invalidação comum, sem rede");
    assert.equal(cob2.cancelar, true);
    assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c1.parcelas[1]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob2.id }, "novo QR só depois de cancelar o antigo");
    assert.equal(await conciliarCobranca(deps(), A.id, cob2.id), "CANCELADA");
    assert.equal(sim.pagamentos("cred-a").find((p) => p.id === cob2.id_externo)!.deleted, true);
    const e2b = ok(await emitirPixDaParcela(deps(), A.id, c1.parcelas[1]));
    assert.equal(e2b.valorCentavos, 15000, "novo QR no saldo atual");
    // Pago o QR ANTIGO antes do cancelamento (corrida com o provedor): baixa recusada, vai a conferir.
    const c2 = await contrato(db, A, [{ valor: 300, vencimento: FUTURO }]);
    ok(await emitirPixDaParcela(deps(), A.id, c2.parcelas[0]));
    const velho = (await cobrancas(db, c2.parcelas[0]))[0];
    await transacao(async (tx) => baixarRecebimentoNoTenant(tx, tenantA as never, HOJE, { parcelaId: c2.parcelas[0], valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() },
      { token: A.token, usuarioId: A.gestor, origem: "financeiro", requestId: randomUUID() } as never));
    sim.pagar("cred-a", velho.id_externo!);
    assert.equal(await conciliarCobranca(deps(), A.id, velho.id), "CONFERIR");
    assert.deepEqual(await abertas(db, c2.parcelas[0]), [`${velho.id_externo}:RECEIVED:30000`], "baixa recusada: pendência com o crédito");
    assert.equal((await recebimentos(db, c2.pagamento)).length, 1, "só a baixa manual");
    assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c2.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
    assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c2.contrato, c2.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" }, "a conferir também bloqueia o QR estático");

    // --- baixa manual quitando × aviso do provedor (pago duas vezes: manual e Pix): nada de segunda baixa.
    const c3 = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
    ok(await emitirPixDaParcela(deps(), A.id, c3.parcelas[0]));
    const cob3 = (await cobrancas(db, c3.parcelas[0]))[0];
    await transacao(async (tx) => baixarRecebimentoNoTenant(tx, tenantA as never, HOJE, { parcelaId: c3.parcelas[0], valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() },
      { token: A.token, usuarioId: A.gestor, origem: "financeiro", requestId: randomUUID() } as never));
    sim.pagar("cred-a", cob3.id_externo!);
    assert.equal(await conciliarCobranca(deps(), A.id, cob3.id), "CONFERIR");
    assert.deepEqual(await abertas(db, c3.parcelas[0]), [`${cob3.id_externo}:RECEIVED:10000`]);
    assert.equal((await recebimentos(db, c3.pagamento)).length, 1);

    // --- valor divergente, em dinheiro, não-Pix, disputa: cada um a conferir, nenhuma baixa.
    for (const [rotulo, pagar, sufixo] of [
      ["divergente", { valor: 99.99 }, "RECEIVED:9999"],
      ["dinheiro", { status: "RECEIVED_IN_CASH" }, "RECEIVED_IN_CASH:10000"],
      ["boleto", { billingType: "BOLETO" }, "RECEIVED:10000:NAO_PIX"],
    ] as const) {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const cob = (await cobrancas(db, c.parcelas[0]))[0];
      sim.pagar("cred-a", cob.id_externo!, pagar);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR", rotulo);
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${cob.id_externo}:${sufixo}`], rotulo);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], rotulo);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const cob = (await cobrancas(db, c.parcelas[0]))[0];
      sim.pagar("cred-a", cob.id_externo!);
      sim.disputar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${cob.id_externo}:CHARGEBACK_REQUESTED:10000`]);
      // CONFIRMED (cartão/prudência): espera, não baixa.
      const c4 = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c4.parcelas[0]));
      const cob4 = (await cobrancas(db, c4.parcelas[0]))[0];
      sim.pagar("cred-a", cob4.id_externo!, { status: "CONFIRMED" });
      assert.equal(await conciliarCobranca(deps(), A.id, cob4.id), "AGUARDANDO");
      assert.deepEqual(await recebimentos(db, c4.pagamento), []);
    }

    // --- criação incerta: POST aceito e resposta perdida → INCERTA; nunca repete o POST; 1ª busca vazia; depois liga.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      const antesPost = postsDeCobranca(sim);
      assert.equal((await emitirPixDaParcela(deps(), A.id, c.parcelas[0])).ok, false);
      let [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      assert.equal(cob.id_externo, null);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob.id });
      assert.equal(postsDeCobranca(sim), antesPost + 1, "um POST só");
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "INCERTA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "LIGADA", "ligada e ainda não paga");
      [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(cob.estado, "ATIVA");
      assert.ok(cob.id_externo && cob.copia_e_cola);
      assert.equal(postsDeCobranca(sim), antesPost + 1);
      assert.equal(ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0])).reutilizada, true);
    }
    // Tempo esgotado e 5xx no POST também ficam INCERTA; busca sempre vazia = sem conclusão; 24 h depois, uma pendência.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("ERRO_5XX", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      for (let i = 0; i < 3; i += 1) {
        sim.proxima("BUSCA_VAZIA");
        assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO");
      }
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].sem_conclusao, true);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps({ agora: () => new Date(Date.now() + PRAZO_SEM_CONCLUSAO_MS + 60_000) }), A.id, cob.id), "CONFERIR");
      const [sem] = await abertas(db, c.parcelas[0]);
      assert.match(sem, /^SEM_CONCLUSAO:\d{4}-/);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
      const c2b = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("TEMPO_ESGOTADO", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c2b.parcelas[0]);
      assert.equal((await cobrancas(db, c2b.parcelas[0]))[0].estado, "INCERTA");
    }
    // Várias cobranças com a mesma referência: uma pendência com as duas, nenhuma baixa; r9 ponto 8: sem id gravado nada é
    // excluído pelo sistema (pendência e bloqueio; a equipe resolve no Asaas).
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST" });
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      const itens = await conferir(db, c.parcelas[0]);
      assert.equal(itens.length, 1, JSON.stringify(itens));
      assert.equal(itens[0].evidencias.length, 2, JSON.stringify(itens));
      assert.ok(itens[0].evidencias.every((x) => x.endsWith(":SEM_PAGAMENTO")));
      assert.ok(sim.pagamentos("cred-a").filter((p) => p.externalReference === cob.id).every((p) => !p.deleted), "r9 ponto 8: nenhuma excluída pelo sistema");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "segue bloqueada");
    }
    // Falha comprovada antes do envio (cliente recusado) ou recusa 4xx definitiva: FALHOU e pode tentar de novo.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("RECUSA_400", { metodo: "POST", caminho: /^\/payments$/ });
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PROVEDOR_RECUSOU", cobrancaId: (await cobrancas(db, c.parcelas[0]))[0]?.id ?? "" });
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "FALHOU");
      const nova = ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      assert.equal((await cobrancas(db, c.parcelas[0])).length, 2);
      assert.equal(nova.reutilizada, false);
      const cSem = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }], null);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, cSem.parcelas[0]), { ok: false, motivo: "CONTRATANTE_SEM_DOCUMENTO" });
      const cCli = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/customers$/ });
      const antesPost = postsDeCobranca(sim);
      assert.equal((await emitirPixDaParcela(deps(), A.id, cCli.parcelas[0])).ok, false);
      assert.equal((await cobrancas(db, cCli.parcelas[0]))[0].estado, "FALHOU", "falha antes do POST da cobrança");
      assert.equal(postsDeCobranca(sim), antesPost);
    }

    // --- aviso que chega antes de o id ser gravado (criação incerta): a referência do provedor liga e baixa.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      const pay = sim.pagamentos("cred-a").find((p) => p.externalReference === cob.id)!;
      sim.pagar("cred-a", pay.id);
      const r = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`evt_${pay.id}`, "PAYMENT_RECEIVED", pay.id)), conexaoA.codigoWebhook, webhookDeps);
      assert.equal(r.status, 200);
      await conciliarEmpresa(deps(), A.id); // r7: o aviso acorda; a consulta da acordada liga pela referência e baixa
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
      assert.equal((await recebimentos(db, c.pagamento)).length, 1);
      // Aviso de cobrança que não é nossa (a conta do buffet tem outras): descartado sem tocar em nada.
      const r2x = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo("evt_alheio", "PAYMENT_RECEIVED", "pay_naoexiste")), conexaoA.codigoWebhook, webhookDeps);
      assert.equal(r2x.status, 200);
      await processarEventosPendentes(deps(), A.id);
    }

    // --- parcela vencida: vencimento da cobrança = hoje, sem multa nem juros; vencida a cobrança, expira.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: somarDias(HOJE, -10) }]);
      const e = ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      assert.equal(e.vencimento, HOJE);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      const amanha = () => new Date(Date.now() + 2 * 86_400_000);
      sim.expirar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps({ agora: amanha }), A.id, cob.id), "EXPIRADA");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "EXPIRADA");
    }

    // --- plano substituído com QR aberto: invalidação; pago antes do cancelamento → conferir (parcela fora da posição).
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      await db.query(`UPDATE pagamento_planos SET status = 'SUBSTITUIDO', substituido_em = clock_timestamp(), motivo_substituicao = 'Teste Pix' WHERE id = $1::uuid`, [c.plano]);
      await db.query(`UPDATE pagamento_parcelas SET status = 'CANCELADA' WHERE plano_id = $1::uuid`, [c.plano]);
      const novo = await umId(db, `INSERT INTO pagamento_planos (pagamento_id, numero_versao, meio_pagamento, modalidade, quantidade_parcelas) VALUES ($1::uuid, 2, 'PIX', 'AVISTA', 1) RETURNING id`, [c.pagamento]);
      await db.query(`INSERT INTO pagamento_parcelas (plano_id, numero, valor_previsto, vencimento) VALUES ($1::uuid, 1, 100, $2::date)`, [novo, FUTURO]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CANCELANDO");
      sim.pagar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${cob.id_externo}:RECEIVED:10000`]);
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }

    // --- cronograma misto (mesma montagem de titulos-motor.postgres.test.ts): item PRESERVADO de plano substituído é
    // elegível pelo saldo do item; parcela antiga sem item não é título; histórica paga não tem saldo. Nada pelo "plano ativo".
    {
      const c = await contrato(db, A, [{ valor: 300, vencimento: FUTURO }, { valor: 700, vencimento: FUTURO }]);
      const [preservada, semItem] = c.parcelas;
      await db.query(`UPDATE pagamento_planos SET status = 'SUBSTITUIDO', substituido_em = clock_timestamp(), motivo_substituicao = 'Teste Pix' WHERE id = $1::uuid`, [c.plano]);
      const novoPlano = await umId(db, `INSERT INTO pagamento_planos (pagamento_id, numero_versao, meio_pagamento, modalidade, quantidade_parcelas) VALUES ($1::uuid, 2, 'PIX', 'PARCELADO', 2) RETURNING id`, [c.pagamento]);
      const nova = await umId(db, `INSERT INTO pagamento_parcelas (plano_id, numero, valor_previsto, vencimento) VALUES ($1::uuid, 1, 400, $2::date) RETURNING id`, [novoPlano, somarDias(FUTURO, 30)]);
      const historica = await umId(db, `INSERT INTO pagamento_parcelas (plano_id, numero, valor_previsto, vencimento) VALUES ($1::uuid, 2, 100, $2::date) RETURNING id`, [novoPlano, FUTURO]);
      const eventoCrono = await umId(db,
        `INSERT INTO pagamento_eventos (pagamento_id, sequencia, tipo, chave_idempotencia, pedido_hash, usuario_id, ator_tipo, identidade_snapshot, request_id, dados_antes, dados_depois, resultado)
         VALUES ($1::uuid, 1, 'CRONOGRAMA_REPROGRAMADO', $2::uuid, $3, $4::uuid, 'USUARIO', '{}'::jsonb, $5::uuid, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb) RETURNING id`,
        [c.pagamento, randomUUID(), "d".repeat(64), A.gestor, randomUUID()]);
      await db.query(`UPDATE pagamento_gestoes SET sequencia = 1 WHERE pagamento_id = $1::uuid`, [c.pagamento]);
      const crono = await umId(db,
        `INSERT INTO pagamento_cronogramas (pagamento_id, evento_id, plano_id, versao_referencia_id, estado, modo, saldo_inicial_centavos, data_festa_referencia)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ATIVO', 'PERSONALIZADO', 60000, $5::date) RETURNING id`, [c.pagamento, eventoCrono, novoPlano, c.versao, EVENTO]);
      await db.query(
        `INSERT INTO pagamento_cronograma_itens (cronograma_id, parcela_id, ordem, origem, saldo_inicial_centavos, recebido_base_centavos, estornado_base_centavos, vencimento_referencia)
         VALUES ($1::uuid, $2::uuid, 1, 'PRESERVADA', 30000, 0, 0, $4::date), ($1::uuid, $3::uuid, 2, 'REPROGRAMADA', 30000, 0, 0, $5::date)`,
        [crono, preservada, nova, FUTURO, somarDias(FUTURO, 30)]);
      for (const [alvo, valor] of [[semItem, 300], [historica, 100]] as const) {
        const rec = await umId(db,
          `INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
           VALUES ($1::uuid, 'CONFIRMADO', 'PIX', $2, now(), now(), $3, '{"forma":"PIX","taxaCentavos":0}'::jsonb) RETURNING id`, [c.pagamento, valor, randomUUID()]);
        await db.query(`INSERT INTO pagamento_recebimento_alocacoes (recebimento_id, parcela_id, valor_alocado) VALUES ($1::uuid, $2::uuid, $3)`, [rec, alvo, valor]);
      }
      const e = ok(await emitirPixDaParcela(deps(), A.id, preservada));
      assert.equal(e.valorCentavos, 30000, "saldo do item preservado, do plano substituído");
      assert.equal(e.vencimento, FUTURO);
      assert.equal(ok(await emitirPixDaParcela(deps(), A.id, nova)).valorCentavos, 30000, "item novo pelo saldo do cronograma");
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, semItem), { ok: false, motivo: "PARCELA_SEM_SALDO" }, "fora do cronograma não é título");
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, historica), { ok: false, motivo: "PARCELA_SEM_SALDO" }, "histórica paga");
      const [cobP] = await cobrancas(db, preservada);
      sim.pagar("cred-a", cobP.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cobP.id), "BAIXADA", "baixa na parcela preservada, revalidada pela posição vigente");
      assert.equal((await cobrancas(db, preservada))[0].estado, "PAGA");
      const aloc = (await db.query<{ parcela: string; v: string }>(
        `SELECT a.parcela_id::text AS parcela, a.valor_alocado::text AS v FROM pagamento_recebimento_alocacoes a WHERE a.recebimento_id = $1::uuid`, [cobP.recebimento_id ?? (await cobrancas(db, preservada))[0].recebimento_id])).rows;
      assert.deepEqual(aloc, [{ parcela: preservada, v: "300.00" }]);
    }

    // --- conflito de agenda na baixa automática: recebimento preservado, reserva em CONFLITO, na mesma transação.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO, reserva: true }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      // O banco recusa, no COMMIT, contratação formalizada com bloqueio no mesmo dia ("Contratação conflita com bloqueio").
      // Como em salao-contrato-se.postgres.test.ts, aqui só se prova o caminho do serviço e tudo volta ao savepoint:
      // bloqueio gravado com os gatilhos de proteção desligados só neste INSERT e sem forçar os validadores diferidos.
      await db.query("SAVEPOINT conflito_agenda");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(`INSERT INTO bloqueios_agenda (empresa_id, data, dia_inteiro, ativo, motivo) VALUES ($1::uuid, $2::date, true, true, 'Teste Pix')`, [A.id, EVENTO]);
      await db.query("SET LOCAL session_replication_role = origin");
      sim.pagar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps({ transacao: transacaoSalva(db, false) }), A.id, cob.id), "BAIXADA");
      assert.equal((await recebimentos(db, c.pagamento)).length, 1, "recebimento preservado");
      assert.equal((await db.query<{ r: string }>(`SELECT reserva_status AS r FROM pagamentos WHERE id = $1::uuid`, [c.pagamento])).rows[0].r, "CONFLITO");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
      assert.deepEqual((await db.query(`SELECT ator_tipo FROM auditoria WHERE acao = 'PAGAMENTO_RECEBIDO_CONFLITO_AGENDA' AND entidade_id = $1::uuid`, [c.pagamento])).rows, [{ ator_tipo: "SISTEMA" }]);
      await db.query("ROLLBACK TO SAVEPOINT conflito_agenda");
    }

    // --- r7: crédito ou pagamento fora do conjunto aberto (CONFERIR, CANCELADA): só evidência nova conta, nunca baixa;
    //     bloqueio do QR estático e da nova emissão só cai sem pendência ABERTA e com a cobrança comprovadamente não pagável.
    const encerrada = async (id: string) => (await db.query<{ e: string | null }>(`SELECT encerrada_no_provedor_em::text AS e FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [id])).rows[0].e;
    const resolverItens = (parcela: string, gestor: string) => resolver(db, parcela, gestor);
    const estadoEvento = async (empresa: string, evento: string) => (await db.query<{ estado: string }>(
      `SELECT estado FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND evento_id = $2`, [empresa, evento])).rows[0].estado;
    const depoisDoPrazo = () => deps({ agora: () => new Date(Date.now() + PRAZO_SEM_CONCLUSAO_MS + 60_000) });
    /** Criação incerta cuja busca nunca viu a cobrança (que existe e é pagável no provedor): 24 h sem conclusão → CONFERIR sem id. */
    const incertaParaConferir = async (empresa: Empresa, cred: string) => {
      const c = await contrato(db, empresa, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), empresa.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), empresa.id, cob.id), "AGUARDANDO");
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(depoisDoPrazo(), empresa.id, cob.id), "CONFERIR");
      const pay = sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
      assert.equal(pay.status, "PENDING", "a cobrança existe e é pagável no provedor");
      return { c, cob, pay };
    };
    // Caso 1 (com aviso): CONFERIR sem id, pendência resolvida pela Gestão, família paga depois.
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      assert.equal(await encerrada(cob.id), null);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "resolvida, mas sem prova de que não é pagável: segue bloqueada");
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      sim.pagar("cred-a", pay.id);
      const evt = `evt_tardio_${pay.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", pay.id, cob.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      // r7 achado 5: o aviso é tratado só no banco (PROCESSADO sem chamar o provedor) e, ligado pela referência a uma
      // CONFERIR sem id, já abre a pendência com o próprio aviso.
      const chamadasAntes = sim.chamadas.length;
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.equal(sim.chamadas.length, chamadasAntes, "nenhuma chamada ao provedor no aviso");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].acordada, true);
      await conciliarEmpresa(deps(), A.id);
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.estado), ["RESOLVIDO", "ABERTO"], "nova pendência mesmo com a anterior resolvida");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`, `${pay.id}:RECEIVED:10000`]);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], "nunca baixa a partir de CONFERIR");
      assert.equal(await statusParcela(db, c.parcelas[0]), "PENDENTE");
      assert.ok(await encerrada(cob.id), "paga no provedor: não é mais pagável");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].acordada, false, "consulta completa solta a acordada");
      // Repetição (o mesmo pagamento de novo e a conferência): só o aviso novo é fato novo.
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`${evt}_2`, "PAYMENT_RECEIVED", pay.id, cob.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await conciliarEmpresa(deps(), A.id);
      await conciliarEmpresa(deps(), A.id);
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`, `${pay.id}:RECEIVED:10000`, `AVISO:${evt}_2`]);
      assert.equal((await conferir(db, c.parcelas[0])).length, 2, "uma ABERTA por cobrança");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "pendência aberta segura o bloqueio");
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "resolvida e não pagável: libera");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }
    // Caso 2 (sem aviso, só a rodada): duas cobranças com a mesma referência (sem id gravado: o sistema não exclui nenhuma);
    // uma é paga depois; a outra só deixa de ser pagável quando a equipe a exclui no Asaas.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST" });
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      const [p1, p2] = sim.pagamentos("cred-a").filter((p) => p.externalReference === cob.id);
      assert.ok(!p1.deleted && !p2.deleted, "nenhuma excluída pelo sistema");
      assert.equal(await encerrada(cob.id), null, "ainda pagável");
      await resolverItens(c.parcelas[0], A.gestor);
      sim.pagar("cred-a", p1.id);
      // Provedor fora: a observação incompleta não conclui, não apaga nada e não inventa fato.
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.equal(await encerrada(cob.id), null);
      assert.deepEqual(await abertas(db, c.parcelas[0]), []);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      await conciliarEmpresa(deps(), A.id);
      await conciliarEmpresa(deps(), A.id);
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${p1.id}:RECEIVED:10000`], "o crédito é o fato novo");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === p2.id)!.deleted, false, "a outra, pendente, não é excluída pelo sistema");
      assert.equal(await encerrada(cob.id), null, "a outra segue pagável");
      excluirNoAsaas(sim, "cred-a", p2.id);
      await conciliarEmpresa(deps(), A.id);
      assert.ok(await encerrada(cob.id), "excluída pela equipe: não pagável");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    // Caso 3: a Gestão resolve com a cobrança ainda pagável; só sai do bloqueio depois da exclusão comprovada (feita pela
    // equipe no Asaas: sem id gravado o sistema não exclui).
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.equal(await encerrada(cob.id), null, "segue pagável e bloqueada");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${pay.id}:SEM_PAGAMENTO`], "a cobrança vista pela 1ª vez é fato novo");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      await conciliarEmpresa(deps(), A.id);
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false, "r9 ponto 8: o sistema não exclui");
      excluirNoAsaas(sim, "cred-a", pay.id);
      // Sem id gravado e a busca já sem o excluído: a ausência só vale como prova depois do prazo (pode ser atraso da busca).
      await conciliarEmpresa(deps(), A.id);
      assert.equal(await encerrada(cob.id), null, "busca vazia dentro do prazo não prova nada");
      await conciliarEmpresa(depoisDoPrazo(), A.id);
      assert.ok(await encerrada(cob.id), "exclusão comprovada pela observação depois do prazo");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "pendência aberta ainda segura");
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "caminho de volta: a parcela pode ter Pix de novo");
      assert.equal(ok(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE)).valorCentavos, 10000);
      const nova = ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      assert.equal(nova.reutilizada, false);
      // Cobrança CANCELADA paga por engano (o provedor aceitou antes do cancelamento chegar): r9 ponto 7a, crédito anunciado
      // numa CANCELADA já é pendência (AVISO); a consulta acrescenta o crédito; nunca baixa.
      const [, ativa] = await cobrancas(db, c.parcelas[0]);
      await db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      await conciliarCobranca(deps(), A.id, ativa.id);
      assert.equal((await cobrancas(db, c.parcelas[0]))[1].estado, "CANCELADA");
      const pAtiva = sim.pagamentos("cred-a").find((p) => p.id === ativa.id_externo)!;
      pAtiva.deleted = false;
      sim.pagar("cred-a", pAtiva.id);
      for (const n of [1, 2]) {
        assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`evt_cancelada_${n}_${pAtiva.id}`, "PAYMENT_RECEIVED", pAtiva.id, ativa.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
        await processarEventosPendentes(deps(), A.id);
        await conciliarEmpresa(deps(), A.id);
      }
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:evt_cancelada_1_${pAtiva.id}`, `${pAtiva.id}:RECEIVED:10000`, `AVISO:evt_cancelada_2_${pAtiva.id}`]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[1].estado, "CONFERIR");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
    }
    // Credencial: desconectar com CONFERIR ainda pagável não apaga a credencial; só depois da exclusão comprovada.
    {
      const C = await novaEmpresa(db);
      const conexaoC = await conectarProvedorPix(deps(), C.sessao as never, C.id, { credencial: "cred-c", provedor: "FALSO" }, { requestId: randomUUID() });
      const { cob, pay } = await incertaParaConferir(C, "cred-c");
      await desconectarProvedorPix(deps(), C.sessao as never, C.id, { requestId: randomUUID() });
      const credC = async () => (await db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexaoC.conexaoId])).rows[0].c;
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
      await conciliarEmpresa(deps(), C.id);
      assert.ok(await credC(), "CONFERIR ainda pagável: credencial mantida");
      await db.query("SAVEPOINT credc");
      await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = now() WHERE id = $1::uuid`, [conexaoC.conexaoId]));
      await db.query("ROLLBACK TO SAVEPOINT credc");
      await conciliarEmpresa(deps(), C.id);
      assert.equal(sim.pagamentos("cred-c").find((p) => p.id === pay.id)!.deleted, false, "r9 ponto 8: o sistema não exclui");
      excluirNoAsaas(sim, "cred-c", pay.id);
      assert.ok(await credC(), "excluída, mas ainda não comprovada");
      await conciliarEmpresa(deps(), C.id);
      assert.ok(await credC(), "busca vazia dentro do prazo (sem id gravado) não comprova");
      await conciliarEmpresa(depoisDoPrazo(), C.id);
      assert.ok(await encerrada(cob.id));
      assert.equal(await credC(), null, "drenada de verdade: credencial apagada");
      const rota = (await db.query(`SELECT 1 FROM pix_provedor_rotas WHERE conexao_id = $1::uuid`, [conexaoC.conexaoId])).rows.length;
      assert.equal(rota, 1, "r7 achado 3: a rota do webhook nunca é apagada");
    }

    // Busca sempre vazia: CONFERIR sem id só é dada como encerrada 24 h depois da criação; aviso depois disso reabre.
    const idExterno = async (id: string) => (await db.query<{ i: string | null }>(`SELECT id_externo AS i FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [id])).rows[0].i;
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      await resolverItens(c.parcelas[0], A.gestor);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.equal(await encerrada(cob.id), null, "busca vazia antes do prazo não prova ausência");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(depoisDoPrazo(), A.id, cob.id), "CONFERIR");
      assert.ok(await encerrada(cob.id), "depois do prazo a ausência conta");
      await db.query("SAVEPOINT encerrada");
      await assert.rejects(db.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = encerrada_no_provedor_em - interval '1 day' WHERE id = $1::uuid`, [cob.id]), /imutável/);
      await db.query("ROLLBACK TO SAVEPOINT encerrada");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "caminho de saída");
      // O aviso pendente reabre: ligado pela referência, abre a pendência sozinho (sem id gravado fora de CRIANDO/INCERTA).
      const evt = `evt_pendente_${pay.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_OVERDUE", pay.id, cob.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "volta a bloquear");
      await conciliarEmpresa(deps(), A.id);
      assert.equal(await encerrada(cob.id), null, "pagável de novo: reaberta");
      assert.equal(await idExterno(cob.id), null, "o aviso nunca grava id");
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false);
      await conciliarEmpresa(deps(), A.id);
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false, "r9 ponto 8: o sistema não exclui");
      excluirNoAsaas(sim, "cred-a", pay.id);
      await conciliarEmpresa(depoisDoPrazo(), A.id);
      assert.ok(await encerrada(cob.id));
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`, `${pay.id}:SEM_PAGAMENTO`]);
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false);
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }

    // --- vencimento alterado (só a data, saldo igual): a cobrança vai a cancelar e, paga antes, nunca baixa (r2 P1-1).
    //     No schema real a parcela é imutável (p015_legado) e o item do cronograma repete o vencimento dela, então a data
    //     só muda com parcela nova; aqui a divergência é simulada (gatilhos desligados só no UPDATE, num savepoint) para
    //     provar a defesa na revalidação sob trava e na reemissão.
    const mudarVencimento = async (parcela: string, vencimento: string) => {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(`UPDATE pagamento_parcelas SET vencimento = $2::date WHERE id = $1::uuid`, [parcela, vencimento]);
      await db.query("SET LOCAL session_replication_role = origin");
    };
    {
      await db.query("SAVEPOINT vencimento_alterado");
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      await mudarVencimento(c.parcelas[0], somarDias(FUTURO, 5));
      // O que o gatilho de invalidação da 166 faria na mudança da parcela.
      await db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CANCELANDO");
      sim.pagar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${cob.id_externo}:RECEIVED:10000`], "baixa recusada: a evidência é o crédito");
      assert.deepEqual(await recebimentos(db, c.pagamento), [], "saldo igual, mas o vencimento mudou: nada de baixa");
      assert.equal(await statusParcela(db, c.parcelas[0]), "PENDENTE");
      // Sem a invalidação (ATIVA): a revalidação sob trava recusa do mesmo jeito.
      const c1v = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c1v.parcelas[0]));
      const [cob1v] = await cobrancas(db, c1v.parcelas[0]);
      await mudarVencimento(c1v.parcelas[0], somarDias(FUTURO, 6));
      sim.pagar("cred-a", cob1v.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob1v.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c1v.parcelas[0]), [`${cob1v.id_externo}:RECEIVED:10000`]);
      assert.deepEqual(await recebimentos(db, c1v.pagamento), []);
      // Irmão na emissão: cobrança ATIVA com o vencimento do contrato diferente não é reaproveitada; vai a cancelar.
      const c2 = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c2.parcelas[0]));
      const [cob2] = await cobrancas(db, c2.parcelas[0]);
      await mudarVencimento(c2.parcelas[0], somarDias(FUTURO, 7));
      assert.equal((await cobrancas(db, c2.parcelas[0]))[0].estado, "ATIVA");
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c2.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob2.id }, "QR do vencimento antigo não é reaproveitado");
      const marcada = (await cobrancas(db, c2.parcelas[0]))[0];
      assert.equal(marcada.estado, "CANCELANDO");
      assert.equal(marcada.cancelar, true);
      await db.query("ROLLBACK TO SAVEPOINT vencimento_alterado");
      // Parcela vencida (QR com vencimento de hoje, contrato no passado) continua baixando: o vencimento do contrato não mudou.
      const cV = await contrato(db, A, [{ valor: 100, vencimento: somarDias(HOJE, -10) }]);
      assert.equal(ok(await emitirPixDaParcela(deps(), A.id, cV.parcelas[0])).vencimento, HOJE);
      const [cobV] = await cobrancas(db, cV.parcelas[0]);
      sim.pagar("cred-a", cobV.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cobV.id), "BAIXADA", "vencida não cai em conferir");
      assert.equal((await recebimentos(db, cV.pagamento)).length, 1);
    }

    // --- r7: duas cobranças com a mesma referência (duplicada no provedor): nunca é o caminho normal; avisa com cada
    //     pagamento como evidência, nunca baixa, e o aviso de um id que não é o gravado já abre a pendência sozinho.
    const duplicada = async () => {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST", caminho: /^\/payments$/ });
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      const [p1, p2] = sim.pagamentos("cred-a").filter((p) => p.externalReference === cob.id);
      assert.equal(p1.id, cob.id_externo);
      assert.ok(p2 && p2.id !== p1.id);
      return { c, cob, p1, p2 };
    };
    {
      // As duas pagas: duas evidências de crédito, nenhuma baixa.
      const { c, cob, p1, p2 } = await duplicada();
      sim.pagar("cred-a", p1.id);
      sim.pagar("cred-a", p2.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${p1.id}:RECEIVED:10000`, `${p2.id}:RECEIVED:10000`]);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], "nunca baixa com outro pagamento da referência");
      // Aviso do id que não é o gravado: só banco, abre a evidência do próprio aviso.
      const evt = `evt_segundo_${p2.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", p2.id, cob.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${p1.id}:RECEIVED:10000`, `${p2.id}:RECEIVED:10000`, `AVISO:${evt}`]);
      await conciliarEmpresa(deps(), A.id);
      assert.equal((await conferir(db, c.parcelas[0])).length, 1, "uma pendência só");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }
    {
      // Uma paga e a outra pendente: avisa as duas; r9 ponto 8: a pendente (não é a gravada) não é excluída pelo sistema.
      const { c, cob, p1, p2 } = await duplicada();
      sim.pagar("cred-a", p1.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`${p1.id}:RECEIVED:10000`, `${p2.id}:SEM_PAGAMENTO`]);
      await conciliarEmpresa(deps(), A.id);
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === p2.id)!.deleted, false);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "segue bloqueada até a equipe resolver no Asaas");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }
    {
      // r7 achado 1: cobrança ATIVA e aviso de crédito de outro id com a nossa referência; só o aviso (sem rodada) já abre
      // a pendência e tira a cobrança do conjunto aberto.
      const { c, cob, p2 } = await duplicada();
      sim.pagar("cred-a", p2.id);
      const evt = `evt_outro_${p2.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", p2.id, cob.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      const antes = sim.chamadas.length;
      await processarEventosPendentes(deps(), A.id);
      assert.equal(sim.chamadas.length, antes, "sem rede no aviso");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }

    // --- fila sem fome: limite 2 e três cobranças pendentes; em duas rodadas todas são consultadas (r2 P1-3).
    {
      const D = await novaEmpresa(db);
      await conectarProvedorPix(deps(), D.sessao as never, D.id, { credencial: "cred-d", provedor: "FALSO" }, { requestId: randomUUID() });
      const c = await contrato(db, D, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
      const externos: string[] = [];
      for (const p of c.parcelas) {
        ok(await emitirPixDaParcela(deps(), D.id, p));
        externos.push((await cobrancas(db, p))[0].id_externo!);
      }
      const consultas = (id: string) => sim.chamadas.filter((x) => x.metodo === "GET" && x.caminho === `/payments/${id}`).length;
      const antes = externos.map(consultas);
      await conciliarEmpresa(deps(), D.id, 2);
      await conciliarEmpresa(deps(), D.id, 2);
      const depois = externos.map(consultas);
      assert.ok(externos.every((_, i) => depois[i] > antes[i]), `todas consultadas: ${JSON.stringify({ antes, depois })}`);
    }

    // --- r7: drenagem. O aviso é tratado só no banco (mesmo com o provedor fora) e acorda a cobrança; a acordada segura
    //     a credencial até uma consulta completa. Chave revogada por 24 h avisa uma vez (r7 testes obrigatórios).
    const fora = deps({ fetch: async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }) });
    const foraDepois = (ms: number) => deps({ fetch: async () => new Response("{}", { status: 401, headers: { "content-type": "application/json" } }), agora: () => new Date(Date.now() + ms) });
    const credencialDe = async (conexao: string) => (await db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexao])).rows[0].c;
    const baixadaEDesconectada = async (cred: string) => {
      const E = await novaEmpresa(db);
      const conexao = await conectarProvedorPix(deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
      const c = await contrato(db, E, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), E.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.pagar(cred, cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), E.id, cob.id), "BAIXADA");
      await desconectarProvedorPix(deps(), E.sessao as never, E.id, { requestId: randomUUID() });
      sim.estornar(cred, cob.id_externo!, 100);
      const evt = `evt_devolucao_${cob.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(evt, "PAYMENT_REFUNDED", cob.id_externo)), conexao.codigoWebhook, webhookDeps)).status, 200);
      return { E, conexao, c, cob, evt };
    };
    {
      const { E, conexao, c, cob, evt } = await baixadaEDesconectada("cred-e");
      await conciliarEmpresa(fora, E.id);
      assert.equal(await estadoEvento(E.id, evt), "PROCESSADO", "aviso tratado só no banco, com o provedor fora");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`], "tipo fora da lista normal: pendência já no aviso");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].acordada, true);
      assert.ok(await credencialDe(conexao.conexaoId), "acordada segura a credencial");
      await db.query("SAVEPOINT aviso_pendente");
      await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = now() WHERE id = $1::uuid`, [conexao.conexaoId]));
      await db.query("ROLLBACK TO SAVEPOINT aviso_pendente");
      await conciliarEmpresa(deps(), E.id);
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`, `${cob.id_externo}:REFUNDED:10000:DEVOLUCAO_1`]);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
      assert.equal(await credencialDe(conexao.conexaoId), null, "consulta completa: a credencial é apagada");
      // r7 achado 3: a rota nunca é apagada; aviso tardio pela URL da conexão sem credencial ainda entra (e não liga nada).
      assert.equal((await receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(`${evt}_tarde`, "PAYMENT_REFUNDED", "pay_x")), conexao.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), E.id);
      assert.equal(await estadoEvento(E.id, `${evt}_tarde`), "DESCARTADO");
      // O mesmo aviso de devolução pela URL sem credencial: liga, vira pendência; a cobrança acorda, mas sem credencial a
      // consulta é inconclusiva (nunca encerra o aviso calada).
      assert.equal((await receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(`${evt}_2`, "PAYMENT_REFUNDED", cob.id_externo)), conexao.codigoWebhook, webhookDeps)).status, 200);
      await conciliarEmpresa(deps(), E.id);
      assert.equal(await estadoEvento(E.id, `${evt}_2`), "PROCESSADO");
      assert.deepEqual(await abertas(db, c.parcelas[0]), [`AVISO:${evt}`, `${cob.id_externo}:REFUNDED:10000:DEVOLUCAO_1`, `AVISO:${evt}_2`]);
    }
    {
      // Chave revogada (401) por mais de 24 h com um aviso normal (acordada): avisa SEM_CONCLUSAO uma vez, solta a acordada
      // e a credencial sai; a rodada passiva da PAGA não gera alerta depois.
      const E = await novaEmpresa(db);
      const conexao = await conectarProvedorPix(deps(), E.sessao as never, E.id, { credencial: "cred-g", provedor: "FALSO" }, { requestId: randomUUID() });
      const c = await contrato(db, E, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), E.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.pagar("cred-g", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), E.id, cob.id), "BAIXADA");
      assert.equal((await receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(`evt_g_${cob.id}`, "PAYMENT_UPDATED", cob.id_externo)), conexao.codigoWebhook, webhookDeps)).status, 200);
      await desconectarProvedorPix(deps(), E.sessao as never, E.id, { requestId: randomUUID() });
      await conciliarEmpresa(foraDepois(0), E.id);
      const lida = (await cobrancas(db, c.parcelas[0]))[0];
      assert.equal(lida.acordada, true);
      assert.equal(lida.sem_conclusao, true);
      assert.deepEqual(await abertas(db, c.parcelas[0]), []);
      assert.ok(await credencialDe(conexao.conexaoId));
      await conciliarEmpresa(foraDepois(PRAZO_SEM_CONCLUSAO_MS / 2), E.id);
      assert.deepEqual(await abertas(db, c.parcelas[0]), [], "antes das 24 h, nada");
      await conciliarEmpresa(foraDepois(PRAZO_SEM_CONCLUSAO_MS + 60_000), E.id);
      const sem = await abertas(db, c.parcelas[0]);
      assert.equal(sem.length, 1);
      assert.match(sem[0], /^SEM_CONCLUSAO:\d{4}-/);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].acordada, false);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
      for (const n of [2, 3]) await conciliarEmpresa(foraDepois(n * PRAZO_SEM_CONCLUSAO_MS), E.id);
      assert.deepEqual(await abertas(db, c.parcelas[0]), sem, "avisa uma vez só");
      assert.equal(await credencialDe(conexao.conexaoId), null, "a credencial não fica presa para sempre");
    }

    // --- r7: dados do crédito inconclusivos: sem tarifa nem data inventadas; espera e, passadas 24 h, avisa SEM_CONCLUSAO.
    const casosInconclusivos: Array<[string, (p: Record<string, unknown>) => void]> = [
      ["sem líquido", (p) => { p.netValue = null; }],
      ["líquido acima do bruto", (p) => { p.netValue = Number(p.value) + 1; }],
      ["sem data", (p) => { p.paymentDate = null; p.clientPaymentDate = null; }],
      ["data futura", (p) => { p.paymentDate = "2099-01-01"; p.clientPaymentDate = "2099-01-01"; }],
    ];
    for (const [rotulo, mexer] of casosInconclusivos) {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.pagar("cred-a", cob.id_externo!);
      mexer(sim.pagamentos("cred-a").find((p) => p.id === cob.id_externo)! as unknown as Record<string, unknown>);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO", rotulo);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], rotulo);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "ATIVA", rotulo);
      assert.equal(await conciliarCobranca(depoisDoPrazo(), A.id, cob.id), "CONFERIR", rotulo);
      const ev = await abertas(db, c.parcelas[0]);
      assert.equal(ev.length, 1, rotulo);
      assert.match(ev[0], /^SEM_CONCLUSAO:/, rotulo);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], rotulo);
    }
    {
      // Dado que chega depois (data preenchida na reconsulta): baixa com a tarifa do líquido.
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.pagar("cred-a", cob.id_externo!);
      const p = sim.pagamentos("cred-a").find((x) => x.id === cob.id_externo)!;
      p.paymentDate = null; p.clientPaymentDate = null;
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO");
      p.paymentDate = p.clientPaymentDate = HOJE;
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "BAIXADA");
      assert.deepEqual((await recebimentos(db, c.pagamento))[0].metadata, { forma: "PIX", taxaCentavos: 99, cobrancaPixId: cob.id });
    }

    // --- repetição da baixa de cobrança PAGA: devolve o recebimento existente antes de revalidar o saldo (r2 P2-8).
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      sim.pagar("cred-a", cob.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "BAIXADA");
      const paga = (await cobrancas(db, c.parcelas[0]))[0];
      const [rec] = await recebimentos(db, c.pagamento);
      let revalidou = 0;
      const entrada = {
        empresaId: A.id, pagamentoId: c.pagamento, parcelaId: c.parcelas[0], cobrancaPixId: cob.id, valorCentavos: 10000,
        recebidoEm: new Date(Date.now() - 1000).toISOString(), referenciaExterna: rec.referencia!, chaveIdempotencia: `PIX_PARCELA:${cob.id}`,
        taxaCentavos: 99, requestId: randomUUID(), revalidar: async () => { revalidou += 1; throw new Error("saldo já quitado"); },
      };
      const r = await transacao((tx) => registrarRecebimentoPixConciliado(tx, entrada));
      assert.equal(r.reutilizado, true);
      assert.equal(r.recebimento.id, paga.recebimento_id);
      assert.equal(revalidou, 0, "repetição não revalida o saldo já quitado");
      await assert.rejects(transacao((tx) => registrarRecebimentoPixConciliado(tx, { ...entrada, chaveIdempotencia: `PIX_PARCELA:${randomUUID()}`, referenciaExterna: `${rec.referencia}X` })));
      assert.equal((await recebimentos(db, c.pagamento)).length, 1);
    }

    // --- aviso de cobrança alheia com referência parecida com UUID: descartado sem derrubar a fila (r2 P2-9).
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST", caminho: /^\/payments$/ });
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      const alheia = sim.pagamentos("cred-a").find((p) => p.externalReference === cob.id && p.id !== cob.id_externo)!;
      alheia.externalReference = "-".repeat(36);
      sim.pagar("cred-a", cob.id_externo!);
      const e1 = `evt_parecida_${alheia.id}`;
      const e2 = `evt_depois_${cob.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(e1, "PAYMENT_RECEIVED", alheia.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(e2, "PAYMENT_RECEIVED", cob.id_externo)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, e1), "DESCARTADO");
      assert.equal(await estadoEvento(A.id, e2), "PROCESSADO", "o aviso seguinte é tratado");
      await conciliarEmpresa(deps(), A.id);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
    }

    // --- chave geral desligada com QR aberto: emissão para, aviso e conciliação seguem e baixam; bloqueio do estático segue.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const [cob] = await cobrancas(db, c.parcelas[0]);
      const desligada = deps({ env: { ...ENV, PIX_PARCELA_PROVEDOR_ENABLED: "" } });
      assert.deepEqual(await emitirPixDaParcela(desligada, A.id, c.parcelas[0]), { ok: false, motivo: "EMISSAO_DESLIGADA" });
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      sim.pagar("cred-a", cob.id_externo!);
      const r = await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`evt_off_${cob.id}`, "PAYMENT_RECEIVED", cob.id_externo)), conexaoA.codigoWebhook, webhookDeps);
      assert.equal(r.status, 200);
      await conciliarEmpresa(desligada, A.id);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
    }

    // --- desconectar com cobrança aberta: emissão para; aviso e conciliação drenam; só então a credencial é apagada.
    {
      const c = await contrato(db, B, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), B.id, c.parcelas[0]));
      ok(await emitirPixDaParcela(deps(), B.id, c.parcelas[1]));
      const [aberta] = await cobrancas(db, c.parcelas[0]);
      const [paga] = await cobrancas(db, c.parcelas[1]);
      sim.pagar("cred-b", paga.id_externo!);
      await desconectarProvedorPix(deps(), B.sessao as never, B.id, { requestId: randomUUID() });
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CANCELANDO");
      assert.deepEqual(await emitirPixDaParcela(deps(), B.id, cB.parcelas[0]), { ok: false, motivo: "PIX_NAO_CONECTADO" });
      // Credencial não pode ser apagada com cobrança aberta (gatilho), e o aviso da conexão desconectada ainda entra.
      await db.query("SAVEPOINT drenar");
      await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = now() WHERE id = $1::uuid`, [conexaoB.conexaoId]));
      await db.query("ROLLBACK TO SAVEPOINT drenar");
      const r = await receberWebhookPix(pedidoWebhook(conexaoB.codigoWebhook, conexaoB.tokenWebhook, corpo(`evt_b_${paga.id}`, "PAYMENT_RECEIVED", paga.id_externo)), conexaoB.codigoWebhook, webhookDeps);
      assert.equal(r.status, 200);
      await conciliarEmpresa(deps(), B.id);
      assert.equal((await cobrancas(db, c.parcelas[1]))[0].estado, "PAGA", "pagamento durante a drenagem baixa");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CANCELADA", "aberta cancelada no provedor");
      assert.equal(sim.pagamentos("cred-b").find((p) => p.id === aberta.id_externo)!.deleted, true);
      const cred = (await db.query<{ c: Buffer | null; apagada: string | null }>(`SELECT credencial_cifrada AS c, credencial_apagada_em::text AS apagada FROM empresa_pix_provedor WHERE id = $1::uuid`, [conexaoB.conexaoId])).rows[0];
      assert.equal(cred.c, null, "drenada, a credencial é apagada");
      assert.ok(cred.apagada);
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoB.codigoWebhook, conexaoB.tokenWebhook, corpo("evt_tarde", "PAYMENT_RECEIVED", paga.id_externo)), conexaoB.codigoWebhook, webhookDeps)).status, 200, "r7 achado 3: a rota segue depois de a credencial sumir");
    }

    // Isolamento: nada de A foi tocado pela B e vice-versa.
    assert.equal((await db.query(`SELECT 1 FROM parcela_cobrancas_pix c JOIN pagamento_parcelas pp ON pp.id = c.parcela_id
      WHERE kidmais166_empresa_da_cadeia(c.parcela_id, c.plano_id, c.pagamento_id) <> c.empresa_id`)).rowCount, 0);
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});

// ================================================================== suíte 2: commits reais e duas conexões

test("166: dois cliques simultâneos emitem uma cobrança; baixa manual × aviso com duas conexões não trava nem duplica", { skip: !opt(), timeout: 300_000 }, async () => {
  const principal = await conectarDescartavel();
  const db = principal as unknown as Client;
  const outro = await conectarDescartavel({ travar: false });
  const db2 = outro as unknown as Client;
  const sim = criarSimuladorAsaas({ hoje: () => HOJE });
  try {
    await db.query("BEGIN");
    const A = await novaEmpresa(db);
    const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
    const c3 = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
    await db.query("COMMIT");
    const deps1: Deps = { env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao: transacaoReal(db) };
    const deps2: Deps = { env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao: transacaoReal(db2) };
    await conectarProvedorPix(deps1, A.sessao as never, A.id, { credencial: "cred-corrida", provedor: "FALSO" }, { requestId: randomUUID() });
    const pid2 = (await db2.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const esperaTrava = async () => {
      for (let i = 0; ; i += 1) {
        if ((await db.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`, [pid2])).rowCount) return;
        if (i === 199) throw new Error("a segunda conexão não esperou: não houve concorrência real");
        await new Promise((r) => setTimeout(r, 25));
      }
    };

    // Dois cliques: a 1ª transação segura a trava do pagamento; a 2ª espera e encontra a cobrança já gravada.
    let liberar!: () => void;
    const segurando = new Promise<void>((r) => { liberar = r; });
    const primeiro = emitirPixDaParcela({ ...deps1, transacao: async (trabalho) => transacaoReal(db)(async (tx) => {
      const r = await trabalho(tx);
      if ((r as { tipo?: string })?.tipo === "criar") await segurando;
      return r;
    }) }, A.id, c.parcelas[0]);
    await new Promise((r) => setTimeout(r, 200));
    const segundo = emitirPixDaParcela(deps2, A.id, c.parcelas[0]);
    await esperaTrava();
    liberar();
    const [r1, r2] = await Promise.all([primeiro, segundo]);
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.ok(!r2.ok || r2.reutilizada, JSON.stringify(r2));
    const qtd = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid`, [c.parcelas[0]]);
    assert.equal(qtd.rows[0].n, 1, "uma cobrança");
    assert.equal(sim.pagamentos("cred-corrida").length, 1, "um POST no provedor");

    // Baixa manual (conexão 2) × conciliação do aviso (conexão 1), ambas na ordem pagamento → cobrança: sem deadlock,
    // uma baixa só; a outra recusa (manual: saldo) ou vai a conferir (automática).
    ok(await emitirPixDaParcela(deps1, A.id, c.parcelas[1]));
    const cob = (await db.query<{ id: string; id_externo: string }>(`SELECT id::text, id_externo FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid`, [c.parcelas[1]])).rows[0];
    sim.pagar("cred-corrida", cob.id_externo);
    await db2.query("BEGIN");
    const tenantA = { empresaComprovada: A.id, membershipId: randomUUID(), usuarioId: A.gestor };
    instalarPool(db2);
    await baixarRecebimentoNoTenant(executor(db2), tenantA as never, HOJE, { parcelaId: c.parcelas[1], valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() },
      { token: A.token, usuarioId: A.gestor, origem: "financeiro", requestId: randomUUID() } as never);
    const pid1 = (await db.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const automatica = conciliarCobranca(deps1, A.id, cob.id).then((v) => v, (e: unknown) => e);
    for (let i = 0; ; i += 1) {
      if ((await db2.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`, [pid1])).rowCount) break;
      if (i === 199) throw new Error("a conciliação não esperou a baixa manual");
      await new Promise((r) => setTimeout(r, 25));
    }
    await db2.query("COMMIT");
    const resultado = await automatica;
    assert.equal(resultado, "SEM_ACAO", `a baixa manual mudou a cobrança no meio: nada gravado (${String(resultado)})`);
    assert.equal(await conciliarCobranca(deps1, A.id, cob.id), "CONFERIR", "a próxima observação recusa a baixa e avisa");
    const recs = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pagamento_recebimentos WHERE pagamento_id = $1::uuid`, [c.pagamento]);
    assert.equal(recs.rows[0].n, 1, "uma baixa só");
    assert.deepEqual(await abertas(db, c.parcelas[1]), [`${cob.id_externo}:RECEIVED:10000`], "baixa recusada: a evidência é o crédito");

    // Desconectar × emissão (r2 P1-4): a reserva segura a conexão (FOR SHARE) desde a leitura; a desconexão espera e,
    // depois, marca a cobrança recém-gravada para cancelar. A pausa fica ENTRE a leitura da conexão e o INSERT da
    // cobrança (a janela do achado): sem a trava, a desconexão passaria sem esperar e não veria a reserva.
    let liberar3!: () => void;
    const segurando3 = new Promise<void>((r) => { liberar3 = r; });
    const pausarAntesDoInsert = <T extends object>(tx: T): T => new Proxy(tx, {
      get(alvo, chave) {
        const valor = Reflect.get(alvo, chave, alvo) as unknown;
        if (chave === "query") {
          return async (sql: unknown, ...resto: unknown[]) => {
            if (typeof sql === "string" && /INSERT INTO parcela_cobrancas_pix/.test(sql)) await segurando3;
            return (valor as (...a: unknown[]) => unknown).call(alvo, sql, ...resto);
          };
        }
        return typeof valor === "function" ? (valor as (...a: unknown[]) => unknown).bind(alvo) : valor;
      },
    });
    const emissao = emitirPixDaParcela({ ...deps1, transacao: async (trabalho) => transacaoReal(db)(async (tx) => trabalho(pausarAntesDoInsert(tx))) }, A.id, c3.parcelas[0]);
    await new Promise((r) => setTimeout(r, 200));
    const desconexao = desconectarProvedorPix(deps2, A.sessao as never, A.id, { requestId: randomUUID() }).then((v) => v, (e: unknown) => e);
    try {
      await esperaTrava();
    } finally {
      liberar3();
    }
    const [re, rd] = await Promise.all([emissao, desconexao]);
    assert.ok(!(rd instanceof Error), String(rd));
    assert.deepEqual(re.ok, false, JSON.stringify(re));
    const depois = (await db.query<{ estado: string; cancelar: boolean }>(`SELECT estado, cancelar FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid`, [c3.parcelas[0]])).rows;
    assert.deepEqual(depois, [{ estado: "CANCELANDO", cancelar: true }], "a cobrança da reserva fica marcada para cancelar");
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db2, false);
    await encerrarDescartavel(db);
  }
});

// ================================================================== suíte 3 (r4, Astra r3): commits reais, um teste por achado

/** Transação real em fila numa conexão (várias chamadas concorrentes dividem a conexão sem misturar BEGIN/COMMIT). */
function transacaoEmFila(db: Client): Deps["transacao"] {
  let fila: Promise<unknown> = Promise.resolve();
  const real = transacaoReal(db);
  return (<T>(trabalho: (tx: DbExecutor) => Promise<T>) => {
    const r = fila.then(() => real(trabalho));
    fila = r.catch(() => undefined);
    return r;
  }) as Deps["transacao"];
}

async function abrirReal(conexoes = 1) {
  const db = await conectarDescartavel() as unknown as Client;
  const extras: Client[] = [];
  for (let i = 1; i < conexoes; i += 1) extras.push(await conectarDescartavel({ travar: false }) as unknown as Client);
  const sim = criarSimuladorAsaas({ hoje: () => HOJE });
  const transacao = transacaoReal(db);
  const deps = (extra: Partial<Deps> = {}): Deps => ({ env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao, ...extra });
  const agendados: string[] = [];
  const webhookDeps = { ip: "203.0.113.9", transacao, consumirLimite: async () => true, agendar: (e: string) => { agendados.push(e); } };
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
  const corpo = (id: string, tipo: string, pagamento: string | null, referencia?: string) => ({ id, event: tipo, payment: pagamento ? { id: pagamento, customer: "cus_x", value: 1, externalReference: referencia } : undefined });
  const avisar = async (conexao: { codigoWebhook: string; tokenWebhook: string }, id: string, tipo: string, pagamento: string | null, wd: typeof webhookDeps = webhookDeps, referencia?: string) =>
    receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(id, tipo, pagamento, referencia)), conexao.codigoWebhook, wd);
  const eventos = async (empresa: string, evento: string) => (await db.query<{ estado: string; conexao: string }>(
    `SELECT estado, conexao_id::text AS conexao FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND evento_id = $2 ORDER BY recebido_em, id`, [empresa, evento])).rows;
  /** Contrato de uma parcela com a cobrança emitida (ATIVA). */
  const emitida = async (E: Empresa, vencimento = FUTURO) => {
    const c = await contratoReal(E, [{ valor: 100, vencimento }]);
    ok(await emitirPixDaParcela(deps(), E.id, c.parcelas[0]));
    const [cob] = await cobrancas(db, c.parcelas[0]);
    return { c, cob, externo: cob.id_externo! };
  };
  const fechar = async () => {
    for (const x of extras) await encerrarDescartavel(x as never, false);
    await encerrarDescartavel(db as never);
  };
  return { db, extras, sim, transacao, deps, webhookDeps, agendados, empresa, contratoReal, avisar, eventos, emitida, fechar };
}

test("166 r4 achado 1: id do evento opaco ('evt_x&123'): entrega repetida grava exatamente uma linha", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-r4-1");
    const { c, externo } = await R.emitida(E);
    R.sim.pagar("cred-r4-1", externo);
    for (let i = 0; i < 2; i += 1) assert.equal((await R.avisar(conexao, "evt_x&123", "PAYMENT_RECEIVED", externo)).status, 200, `entrega ${i + 1}`);
    assert.equal((await R.eventos(E.id, "evt_x&123")).length, 1, "uma linha para o id com '&'");
    await conciliarEmpresa(R.deps(), E.id);
    assert.deepEqual((await R.eventos(E.id, "evt_x&123")).map((e) => e.estado), ["PROCESSADO"]);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "PAGA");
    // O CHECK do banco segue a mesma regra: controle e tamanho acima do limite recusados.
    for (const ruim of ["a\u0001b", "x".repeat(101)]) {
      await R.db.query("BEGIN");
      await assert.rejects(R.db.query(
        `INSERT INTO pix_provedor_eventos (empresa_id, conexao_id, provedor, evento_id, tipo, pagamento_externo_id, estado) VALUES ($1::uuid, $2::uuid, 'FALSO', $3, 'PAYMENT_RECEIVED', NULL, 'DESCARTADO')`,
        [E.id, conexao.conexaoId, ruim]), /kidmais166|check|too long/i);
      await R.db.query("ROLLBACK");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r4 achado 2: bloqueio e saldo na mesma visão — baixa entre as leituras nunca mostra o QR estático (duas conexões, duas entradas)", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal(2);
  const [db2] = R.extras;
  try {
    const { E } = await R.empresa("cred-r4-2");
    await R.db.query(`INSERT INTO empresa_pix_recebimento (empresa_id, tipo_chave, chave, nome_recebedor, cidade_recebedor, atualizado_por)
                      VALUES ($1::uuid, 'EMAIL', 'pix@buffet.example', 'Buffet R4', 'Sao Paulo', $2::uuid)`, [E.id, E.gestor]);
    // r6: o bloqueio trava o pagamento (FOR SHARE) até o fim; depois disso a baixa concorrente espera e cai no lock_timeout.
    await db2.query("SET lock_timeout = '1s'");
    const deps2: Deps = { env: ENV, fetch: R.sim.fetch, agora: () => new Date(), transacao: transacaoReal(db2) };
    const { pixDaParcela } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
    const tenant = { empresaComprovada: E.id, membershipId: randomUUID(), usuarioId: E.gestor, papelAtual: "REPRESENTANTE_AUTORIZADO" };
    type Saida = { ok: boolean; motivo?: string };
    const entradas: Array<[string, (tx: DbExecutor, c: Contrato) => Promise<Saida>]> = [
      ["família", (tx, c) => pixDaParcelaDoContrato(tx, E.id, c.contrato, c.parcelas[0], HOJE) as Promise<Saida>],
      ["Financeiro", (tx, c) => pixDaParcela(tx, tenant as never, c.parcelas[0], HOJE).then(() => ({ ok: true }), (e: { code?: string }) => ({ ok: false, motivo: e.code }))],
    ];
    /** Executor que, antes da k-ésima consulta da entrada, confirma a baixa automática pela OUTRA conexão. */
    const comBaixaAntes = (k: number, baixar: () => Promise<void>) => {
      let n = 0;
      const base = executor(R.db);
      return { tx: { query: async (sql: string, v?: readonly unknown[]) => { n += 1; if (n === k) await baixar(); return base.query(sql, v); } } as DbExecutor, total: () => n };
    };
    const paga = async () => { const x = await R.emitida(E); R.sim.pagar("cred-r4-2", x.externo); return x; };
    for (const [nome, entrada] of entradas) {
      const base = await paga();
      await R.db.query("BEGIN");
      const contador = comBaixaAntes(0, async () => undefined);
      try {
        assert.deepEqual(await entrada(contador.tx, base.c), { ok: false, motivo: "PIX_EM_ANDAMENTO" }, nome);
      } finally {
        await R.db.query("COMMIT");
      }
      const total = contador.total();
      let corridas = 0;
      for (let k = 1; k <= total; k += 1) {
        const { c, cob } = await paga();
        let baixou = false;
        const w = comBaixaAntes(k, async () => { baixou = (await conciliarCobranca(deps2, E.id, cob.id).catch(() => "ERRO")) === "BAIXADA"; });
        await R.db.query("BEGIN");
        let r: Saida;
        try {
          r = await entrada(w.tx, c);
        } finally {
          await R.db.query("COMMIT");
        }
        if (baixou) corridas += 1;
        assert.equal(r.ok, false, `${nome}: baixa confirmada antes da consulta ${k}/${total} mostrou o QR estático de parcela paga (${JSON.stringify(r)})`);
      }
      assert.ok(corridas >= 1, `${nome}: a baixa concorrente aconteceu antes da trava (${corridas}/${total})`);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r4 achado 3: mesma conta reconectada — aviso pela rota nova antes da antiga não perde a devolução", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao: velha } = await R.empresa("cred-r4-3");
    const { c, cob, externo } = await R.emitida(E);
    R.sim.pagar("cred-r4-3", externo);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    const nova = await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: "cred-r4-3", provedor: "FALSO" }, { requestId: randomUUID() });
    R.sim.estornar("cred-r4-3", externo, 100);
    const evt = `evt_dev_${cob.id}`;
    assert.deepEqual(await (await R.avisar(nova, evt, "PAYMENT_REFUNDED", externo)).json(), { recebido: true, duplicado: false }, "rota nova primeiro");
    assert.deepEqual(await (await R.avisar(velha, evt, "PAYMENT_REFUNDED", externo)).json(), { recebido: true, duplicado: false }, "a rota antiga guarda o seu");
    assert.deepEqual(await (await R.avisar(velha, evt, "PAYMENT_REFUNDED", externo)).json(), { recebido: true, duplicado: true }, "idempotente por versão");
    const linhas = await R.eventos(E.id, evt);
    assert.deepEqual(linhas.map((l) => l.conexao).sort(), [velha.conexaoId, nova.conexaoId].sort());
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`], "r7 achado 3: o aviso pelas duas versões vira uma evidência");
    await conciliarEmpresa(R.deps(), E.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`, `${externo}:REFUNDED:10000:DEVOLUCAO_1`]);
    assert.equal((await R.eventos(E.id, evt)).find((l) => l.conexao === velha.conexaoId)!.estado, "PROCESSADO");
    assert.equal((await recebimentos(R.db, c.pagamento)).length, 1, "nenhuma baixa repetida");
  } finally {
    await R.fechar();
  }
});

test("166 r4 achado 4: avisos lentos não matam de fome abertas, baixadas e CONFERIR (relógio injetado, várias rodadas)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-r4-4");
    const paga = await R.emitida(E);
    R.sim.pagar("cred-r4-4", paga.externo);
    assert.equal(await conciliarCobranca(R.deps(), E.id, paga.cob.id), "BAIXADA");
    R.sim.estornar("cred-r4-4", paga.externo, 100);
    const semAviso = await R.emitida(E);
    R.sim.pagar("cred-r4-4", semAviso.externo);
    for (let i = 0; i < 10; i += 1) assert.equal((await R.avisar(conexao, `evt_lento_${i}`, "PAYMENT_RECEIVED", `pay_lento_${i}`)).status, 200);
    // r7: aviso não chama o provedor; o provedor lento (20 s por chamada de devoluções) é o que gasta o orçamento.
    let relogio = 0;
    const lento = async (url: string, init: RequestInit) => {
      if (url.includes("/refunds")) relogio += 20_000;
      return R.sim.fetch(url, init as never);
    };
    const depsLento = R.deps({ fetch: lento as never, relogioMs: () => relogio });
    for (let rodada = 0; rodada < 3; rodada += 1) await conciliarEmpresa(depsLento, E.id);
    assert.equal((await cobrancas(R.db, semAviso.c.parcelas[0]))[0].estado, "PAGA", "crédito sem aviso baixa apesar dos avisos lentos");
    assert.deepEqual(await abertas(R.db, paga.c.parcelas[0]), [`${paga.externo}:REFUNDED:10000:DEVOLUCAO_1`], "devolução da baixada é vista");
    const descartados = (await R.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND estado = 'DESCARTADO'`, [E.id])).rows[0].n;
    assert.equal(descartados, 10, "os avisos alheios saem da fila sem rede");
    assert.equal(R.sim.chamadas.filter((x) => x.caminho.includes("pay_lento")).length, 0);
    // CONFERIR ainda pagável também tem vez com o orçamento já gasto: a fila dela tenta ao menos um item.
    const conf = await R.emitida(E);
    R.sim.pagar("cred-r4-4", conf.externo, { valor: 99.99 });
    assert.equal(await conciliarCobranca(R.deps(), E.id, conf.cob.id), "CONFERIR");
    const consultas = () => R.sim.chamadas.filter((x) => x.metodo === "GET" && x.caminho === `/payments/${conf.externo}`).length;
    const antes = consultas();
    await R.db.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = NULL WHERE id = $1::uuid`, [conf.cob.id]);
    await conciliarEmpresa(depsLento, E.id);
    assert.ok(consultas() > antes, "a CONFERIR pagável foi consultada na rodada com avisos lentos");
  } finally {
    await R.fechar();
  }
});

test("166 r4 achados 6 e 7: crédito divergente com uma pendência só; referência alheia livre descartada", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r4-6";
    const { E, conexao } = await R.empresa(cred);

    // --- achado 6: o mesmo crédito divergente, por avisos distintos e pela conferência periódica, inclusive depois de
    //     resolvido: uma pendência só, em todos os motivos de crédito.
    const casos: Array<[string, (id: string) => void, string]> = [
      ["divergente", (id) => R.sim.pagar(cred, id, { valor: 99.99 }), ":RECEIVED:9999"],
      ["dinheiro", (id) => R.sim.pagar(cred, id, { status: "RECEIVED_IN_CASH" }), ":RECEIVED_IN_CASH:10000"],
      ["boleto", (id) => R.sim.pagar(cred, id, { billingType: "BOLETO" }), ":RECEIVED:10000:NAO_PIX"],
      ["disputa", (id) => { R.sim.pagar(cred, id); R.sim.disputar(cred, id); }, ":CHARGEBACK_REQUESTED:10000"],
      ["devolvida antes da baixa", (id) => { R.sim.pagar(cred, id); R.sim.estornar(cred, id, 30); }, ":RECEIVED:10000:DEVOLUCAO_1"],
    ];
    for (const [rotulo, mexer, situacao] of casos) {
      const { c, cob, externo } = await R.emitida(E);
      mexer(externo);
      await R.avisar(conexao, `evt_a_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [externo + situacao], rotulo);
      // r9 ponto 7a: crédito anunciado numa CONFERIR é AVISO (entra na mesma pendência aberta; depois de resolvida, abre outra).
      await R.avisar(conexao, `evt_b_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [externo + situacao, `AVISO:evt_b_${cob.id}`], `${rotulo}: segundo aviso do mesmo crédito`);
      assert.equal((await conferir(R.db, c.parcelas[0])).length, 1, `${rotulo}: uma pendência só`);
      await resolver(R.db, c.parcelas[0], E.gestor);
      await conciliarEmpresa(R.deps(), E.id);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.evidencias, x.estado]), [[[externo + situacao, `AVISO:evt_b_${cob.id}`], "RESOLVIDO"]], `${rotulo}: depois de resolvida, o mesmo fato não reabre`);
      await R.avisar(conexao, `evt_c_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:evt_c_${cob.id}`], `${rotulo}: crédito anunciado de novo não some`);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], rotulo);
    }
    {
      // Baixa recusada na transação (parcela já quitada à mão): mesma regra.
      const { c, cob, externo } = await R.emitida(E);
      await R.db.query("BEGIN");
      instalarPool(R.db);
      try {
        await baixarRecebimentoNoTenant(executor(R.db), { empresaComprovada: E.id, membershipId: randomUUID(), usuarioId: E.gestor } as never, HOJE,
          { parcelaId: c.parcelas[0], valor: 100, data: HOJE, forma: "PIX", chave: randomUUID() }, { token: E.token, usuarioId: E.gestor, origem: "financeiro", requestId: randomUUID() } as never);
        await R.db.query("COMMIT");
      } finally {
        delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
      }
      R.sim.pagar(cred, externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      await R.avisar(conexao, `evt_d_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await conciliarEmpresa(R.deps(), E.id);
      // r9 ponto 7a: o crédito anunciado numa CONFERIR entra como AVISO na mesma pendência.
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:RECEIVED:10000`, `AVISO:evt_d_${cob.id}`]);
    }

    // --- achado 7: cobrança alheia com referência livre ("Pedido 42") e valor fora do padrão: descartada na 1ª tentativa.
    {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("DUPLICAR", { metodo: "POST", caminho: /^\/payments$/ });
      ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      const alheia = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id && p.id !== cob.id_externo)!;
      alheia.externalReference = "Pedido 42";
      (alheia as unknown as Record<string, unknown>).value = 10.555;
      R.sim.pagar(cred, alheia.id);
      const evt = `evt_pedido_${alheia.id}`;
      await R.avisar(conexao, evt, "PAYMENT_RECEIVED", alheia.id);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((e) => e.estado), ["DESCARTADO"], "descartado na 1ª tentativa");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA", "a nossa segue intacta");
    }

  } finally {
    await R.fechar();
  }
});

test("166 r4 achado 8: expiração pela validade do QR (parcela vencida, QR válido 2 dias além)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r4-8";
    const { E } = await R.empresa(cred);
    // --- achado 8: parcela vencida com QR que vale 2 dias além do vencimento: meia-noite não expira; passada a validade, expira.
    {
      R.sim.validadeQr(2);
      const { c, cob, externo } = await R.emitida(E, somarDias(HOJE, -10));
      R.sim.validadeQr(0);
      R.sim.expirar(cred, externo); // vencida também no provedor (OVERDUE): o QR segue pagável até expirationDate
      const em = (dias: number) => () => new Date(`${somarDias(HOJE, dias)}T00:30:00-03:00`);
      assert.equal(await conciliarCobranca(R.deps({ agora: em(1) }), E.id, cob.id), "SEM_ACAO", "00:30 do dia seguinte, QR ainda válido");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA");
      assert.equal(ok(await emitirPixDaParcela(R.deps({ agora: em(1) }), E.id, c.parcelas[0])).reutilizada, true, "QR ainda válido é reaproveitado");
      // Virada além da validade: o QR vencido não é mostrado de novo e a conciliação o expira.
      assert.deepEqual(await emitirPixDaParcela(R.deps({ agora: em(3) }), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob.id });
      assert.equal(await conciliarCobranca(R.deps({ agora: em(3) }), E.id, cob.id), "EXPIRADA");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r4 achado 9: rajada de avisos = uma rodada por empresa (reserva no banco), aviso no meio não se perde; rodízio persistente; aviso × apagar credencial", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal(3);
  const { conciliarEmpresaReservada, RODADAS_SEGUIDAS_MAX } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
  const filas = [R.db, ...R.extras].map(transacaoEmFila);
  try {
    const cred = "cred-r4-9";
    const { E, conexao } = await R.empresa(cred);
    const aberta = await R.emitida(E);
    const consultas = () => R.sim.chamadas.filter((x) => x.metodo === "GET" && x.caminho === `/payments/${aberta.externo}`).length;

    // --- aviso que chega no meio da rodada: a rodada em curso roda de novo e o trata.
    {
      const segunda = await R.emitida(E);
      R.sim.pagar(cred, segunda.externo);
      let soltar!: () => void;
      const portao = new Promise<void>((r) => { soltar = r; });
      let chegou!: () => void;
      const naRede = new Promise<void>((r) => { chegou = r; });
      let primeira = true;
      const presa = async (url: string, init: RequestInit) => {
        if (primeira && /\/payments\/pay_/.test(url)) { primeira = false; chegou(); await portao; }
        return R.sim.fetch(url, init as never);
      };
      const dono = conciliarEmpresaReservada({ ...R.deps({ fetch: presa as never }), transacao: filas[0] }, E.id);
      await naRede;
      const evt = `evt_meio_${segunda.cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", segunda.externo, { ...R.webhookDeps, transacao: filas[1] })).status, 200);
      assert.equal(await conciliarEmpresaReservada({ ...R.deps(), transacao: filas[2] }, E.id), "OCUPADA", "rodada da empresa já em curso");
      soltar();
      assert.equal(await dono, "RODOU");
      assert.deepEqual((await R.eventos(E.id, evt)).map((e) => e.estado), ["PROCESSADO"], "o aviso do meio foi tratado na rodada repetida");
      assert.equal((await cobrancas(R.db, segunda.c.parcelas[0]))[0].estado, "PAGA");
    }

    // --- rajada: 12 chamadas concorrentes (três conexões), uma rodada dona; consultas ao provedor limitadas.
    {
      const antes = consultas();
      const devagar = async (url: string, init: RequestInit) => { await new Promise((r) => setTimeout(r, 150)); return R.sim.fetch(url, init as never); };
      const resultados = await Promise.all(Array.from({ length: 12 }, (_, i) => conciliarEmpresaReservada({ ...R.deps({ fetch: devagar as never }), transacao: filas[i % 3] }, E.id)));
      assert.equal(resultados.filter((r) => r === "RODOU").length, 1, JSON.stringify(resultados));
      assert.equal(resultados.filter((r) => r === "OCUPADA").length, 11);
      const feitas = consultas() - antes;
      assert.ok(feitas >= 1 && feitas <= RODADAS_SEGUIDAS_MAX, `consultas da cobrança aberta na rajada: ${feitas} (sem reserva seriam 12)`);
      const linha = (await R.db.query<{ dono: string | null; concluida: boolean }>(`SELECT dono::text, concluida_em IS NOT NULL AS concluida FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [E.id])).rows[0];
      assert.deepEqual(linha, { dono: null, concluida: true }, "reserva liberada ao terminar");
    }

    // --- processo que caiu com a reserva: vencida, a próxima rodada assume; viva, espera.
    {
      await R.db.query(`UPDATE pix_conciliacao_rodadas SET dono = gen_random_uuid(), reservada_ate = clock_timestamp() + interval '1 minute' WHERE empresa_id = $1::uuid`, [E.id]);
      assert.equal(await conciliarEmpresaReservada(R.deps(), E.id), "OCUPADA");
      await R.db.query(`UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() - interval '1 second' WHERE empresa_id = $1::uuid`, [E.id]);
      assert.equal(await conciliarEmpresaReservada(R.deps(), E.id), "RODOU", "reserva de processo morto vence sozinha");
    }

    // --- rodízio entre empresas persistente: com prazo zero cada ciclo faz uma empresa, sempre a que espera há mais tempo,
    //     mesmo com o módulo recarregado (deploy) no meio.
    {
      await R.empresa("cred-r4-9b");
      await R.empresa("cred-r4-9c");
      // Empresas com rota no início (a rodada pode apagar a credencial drenada de alguma e tirá-la das rotas).
      const empresas = (await R.db.query<{ id: string }>(`SELECT DISTINCT empresa_id::text AS id FROM pix_provedor_rotas`)).rows.map((r) => r.id);
      const total = empresas.length;
      await R.db.query(`UPDATE pix_conciliacao_rodadas SET concluida_em = NULL`);
      const caminho = resolve(root, "lib/pagamentos/pix/parcela/conciliacao.ts");
      const parado = R.deps({ relogioMs: () => 0 });
      for (let i = 0; i < total; i += 1) {
        delete exigir.cache[caminho];
        const modulo = exigir(caminho) as Conciliacao;
        await modulo.cicloPixParcelas(parado, 0, 1);
      }
      const feitas = (await R.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pix_conciliacao_rodadas WHERE empresa_id = ANY($1::uuid[]) AND concluida_em IS NOT NULL`, [empresas])).rows[0].n;
      assert.equal(feitas, total, "cada ciclo fez uma empresa diferente, sem voltar à primeira depois do recarregamento");
    }

    // --- aviso × apagamento da credencial (duas conexões): o aviso que está sendo gravado segura a conexão; o apagamento
    //     espera, vê o aviso PENDENTE e mantém a credencial.
    {
      const { E: D, conexao: cd } = await R.empresa("cred-r4-9d");
      await desconectarProvedorPix(R.deps(), D.sessao as never, D.id, { requestId: randomUUID() });
      const [, db2] = [R.db, ...R.extras];
      let soltar!: () => void;
      const portao = new Promise<void>((r) => { soltar = r; });
      const real2 = transacaoReal(db2);
      const pausada: Deps["transacao"] = ((trabalho: (tx: DbExecutor) => Promise<unknown>) => real2(async (tx) => trabalho({
        query: async (sql: string, v?: readonly unknown[]) => { if (/INSERT INTO pix_provedor_eventos/.test(sql)) await portao; return tx.query(sql, v); },
      } as DbExecutor))) as Deps["transacao"];
      const aviso = R.avisar(cd, "evt_corrida_apagar", "PAYMENT_RECEIVED", "pay_qualquer", { ...R.webhookDeps, transacao: pausada });
      await new Promise((r) => setTimeout(r, 300));
      const pid1 = (await R.db.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const apagar = R.transacao((tx) => carregar<Conexao>("lib/pagamentos/pix/parcela/conexao.ts").apagarCredenciaisDrenadas(tx, D.id));
      for (let i = 0; ; i += 1) {
        if ((await db2.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`, [pid1])).rowCount) break;
        if (i === 199) { soltar(); throw new Error("o apagamento não esperou o aviso em gravação"); }
        await new Promise((r) => setTimeout(r, 25));
      }
      soltar();
      assert.equal((await aviso).status, 200);
      assert.equal(await apagar, 0, "aviso PENDENTE visto: credencial mantida");
      assert.ok((await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [cd.conexaoId])).rows[0].c);
      await conciliarEmpresa(R.deps(), D.id);
      assert.deepEqual((await R.eventos(D.id, "evt_corrida_apagar")).map((e) => e.estado), ["DESCARTADO"]);
      assert.equal((await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [cd.conexaoId])).rows[0].c, null, "tratado, apagada");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r5 A: devolução depois da reconexão da MESMA conta com a credencial antiga apagada; repetição não cria nada; outra conta é descartada", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const credencialDe = async (id: string) => (await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [id])).rows[0].c;
  try {
    // --- mesma conta: a versão antiga drenou (só PAGA) e teve a credencial apagada; a devolução chega só pela rota nova.
    const cred = "cred-r5-a";
    const { E, conexao: velha } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    R.sim.pagar(cred, externo);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await credencialDe(velha.conexaoId), null, "PAGA não segura a credencial: apagada depois de drenar");
    const nova = await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    R.sim.estornar(cred, externo, 100);
    const evt = `evt_r5a_${cob.id}`;
    assert.deepEqual(await (await R.avisar(nova, evt, "PAYMENT_REFUNDED", externo)).json(), { recebido: true, duplicado: false });
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual((await R.eventos(E.id, evt)).map((l) => [l.conexao, l.estado]), [[nova.conexaoId, "PROCESSADO"]]);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`], "uma pendência, já no aviso");
    const dona = (await R.db.query<{ conexao: string; estado: string }>(`SELECT conexao_id::text AS conexao, estado FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cob.id])).rows[0];
    assert.deepEqual(dona, { conexao: velha.conexaoId, estado: "PAGA" }, "a cobrança continua da versão dona");
    assert.equal(await credencialDe(velha.conexaoId), null, "nenhuma credencial guardada de volta");

    // --- repetição: a mesma entrega (duplicada) e outro aviso da mesma devolução não criam nada novo.
    assert.deepEqual(await (await R.avisar(nova, evt, "PAYMENT_REFUNDED", externo)).json(), { recebido: true, duplicado: true });
    assert.equal((await R.avisar(nova, `${evt}_2`, "PAYMENT_REFUNDED", externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual((await R.eventos(E.id, `${evt}_2`)).map((l) => l.estado), ["PROCESSADO"]);
    assert.equal((await conferir(R.db, c.parcelas[0])).length, 1, "nenhuma pendência repetida");
    assert.equal((await recebimentos(R.db, c.pagamento)).length, 1, "nenhuma baixa repetida");

    // --- outra conta da mesma empresa: um pagamento dela com a referência da nossa cobrança antiga é descartado sem tocar em nada.
    const { E: F, conexao: fa } = await R.empresa("cred-r5-a-conta1");
    const fb = await R.emitida(F);
    R.sim.pagar("cred-r5-a-conta1", fb.externo);
    assert.equal(await conciliarCobranca(R.deps(), F.id, fb.cob.id), "BAIXADA");
    await desconectarProvedorPix(R.deps(), F.sessao as never, F.id, { requestId: randomUUID() });
    await conciliarEmpresa(R.deps(), F.id);
    assert.equal(await credencialDe(fa.conexaoId), null);
    const outra = await conectarProvedorPix(R.deps(), F.sessao as never, F.id, { credencial: "cred-r5-a-conta2", provedor: "FALSO" }, { requestId: randomUUID() });
    const criado = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", { method: "POST", redirect: "error",
      headers: { access_token: "cred-r5-a-conta2", "content-type": "application/json" },
      body: JSON.stringify({ customer: "cus_outra", value: 100, dueDate: FUTURO, billingType: "PIX", externalReference: fb.cob.id }) } as never);
    const alheio = (await criado.json() as { id: string }).id;
    R.sim.pagar("cred-r5-a-conta2", alheio);
    R.sim.estornar("cred-r5-a-conta2", alheio, 100);
    const antes = (await R.db.query(`SELECT to_jsonb(c) AS l FROM parcela_cobrancas_pix c WHERE id = $1::uuid`, [fb.cob.id])).rows[0].l;
    const evtOutra = `evt_r5a_outra_${fb.cob.id}`;
    assert.equal((await R.avisar(outra, evtOutra, "PAYMENT_REFUNDED", alheio)).status, 200);
    await processarEventosPendentes(R.deps(), F.id);
    assert.deepEqual((await R.eventos(F.id, evtOutra)).map((l) => l.estado), ["DESCARTADO"], "conta diferente: nunca");
    assert.deepEqual((await R.db.query(`SELECT to_jsonb(c) AS l FROM parcela_cobrancas_pix c WHERE id = $1::uuid`, [fb.cob.id])).rows[0].l, antes, "cobrança intocada");
    assert.equal((await conferir(R.db, fb.c.parcelas[0])).length, 0, "nenhuma pendência na outra conta");
  } finally {
    await R.fechar();
  }
});

test("166 r5 B: reserva da rodada renovada a cada item; tomada por outro dono, a rodada antiga para", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const { conciliarEmpresaReservada } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
  const filas = [R.db, ...R.extras].map(transacaoEmFila);
  const consultasPay = () => R.sim.chamadas.filter((x) => x.metodo === "GET" && /^\/payments\/pay_[^/]*$/.test(x.caminho)).length;
  try {
    const cred = "cred-r5-b";
    const { E } = await R.empresa(cred);
    for (let i = 0; i < 3; i += 1) await R.emitida(E);
    const reserva = async () => (await R.extras[0].query<{ dono: string | null; folga: number | null }>(
      `SELECT dono::text, extract(epoch FROM reservada_ate - clock_timestamp())::float AS folga FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [E.id])).rows[0];

    // --- rodada longa: o tempo da reserva quase acaba no 1º item; renovada antes do 2º, outra rodada não entra.
    {
      let n = 0;
      let concorrente: string | null = null;
      let folgaNo2: number | null = null;
      const longa = async (url: string, init: RequestInit) => {
        if (/\/payments\/pay_[^/?]*$/.test(new URL(url).pathname)) {
          n += 1;
          if (n === 1) await R.extras[0].query(`UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() + interval '2 seconds' WHERE empresa_id = $1::uuid`, [E.id]);
          if (n === 2) {
            await new Promise((r) => setTimeout(r, 2_500));
            folgaNo2 = (await reserva()).folga;
            concorrente = await conciliarEmpresaReservada({ ...R.deps(), transacao: filas[1] }, E.id);
          }
        }
        return R.sim.fetch(url, init as never);
      };
      assert.equal(await conciliarEmpresaReservada({ ...R.deps({ fetch: longa as never }), transacao: filas[0] }, E.id), "RODOU");
      assert.ok(n >= 3, `as três abertas consultadas (${n})`);
      assert.ok(folgaNo2 !== null && folgaNo2 > 240, `reserva renovada antes do 2º item (folga ${folgaNo2} s)`);
      assert.equal(concorrente, "OCUPADA", "sem segunda rodada ao mesmo tempo");
      assert.deepEqual(await reserva(), { dono: null, folga: null }, "liberada ao terminar");
    }

    // --- reserva tomada por outro dono no meio: a rodada antiga para sem consultar mais nada e não mexe na reserva dele.
    {
      const outroDono = randomUUID();
      let tomada = false;
      let depois = 0;
      const tomar = async (url: string, init: RequestInit) => {
        if (/\/payments\/pay_[^/?]*$/.test(new URL(url).pathname)) {
          if (tomada) depois += 1;
          else {
            tomada = true;
            await R.extras[0].query(`UPDATE pix_conciliacao_rodadas SET dono = $2::uuid, reservada_ate = clock_timestamp() + interval '1 minute' WHERE empresa_id = $1::uuid`, [E.id, outroDono]);
          }
        }
        return R.sim.fetch(url, init as never);
      };
      const antes = consultasPay();
      assert.equal(await conciliarEmpresaReservada({ ...R.deps({ fetch: tomar as never }), transacao: filas[0] }, E.id), "PERDIDA");
      assert.equal(depois, 0, "nenhuma consulta depois de perder a reserva");
      assert.equal(consultasPay() - antes, 1, "parou no item em curso");
      assert.equal((await reserva()).dono, outroDono, "a reserva do outro dono ficou intacta");
    }
  } finally {
    await R.fechar();
  }
});

// ================================================================== suíte 4 (r6, Astra r4): simplificação e achados

test("166 r6 achado 1: contratante da posição reconhecida, nunca o cadastro atual do cliente", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-r6-1");
    const docDoSnapshot = async (c: Contrato) => (await R.db.query<{ cpf: string | null }>(
      `SELECT snapshot->'contratante'->>'cpf' AS cpf FROM contrato_versoes WHERE id = $1::uuid`, [c.versao])).rows[0].cpf;
    // Cadastro trocado depois do contrato: o provedor recebe o documento da versão reconhecida.
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const doSnapshot = await docDoSnapshot(c);
    const outro = novoCpf();
    await R.db.query(`UPDATE clientes SET cpf = $2 WHERE id = $1::uuid`, [c.cliente, outro]);
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const clientes = R.sim.chamadas.filter((x) => x.caminho.startsWith("/customers")).map((x) => x.caminho).join(" ");
    assert.ok(doSnapshot && clientes.includes(doSnapshot), `documento do snapshot (${clientes})`);
    assert.ok(!clientes.includes(outro), "nunca o cadastro atual");
    // Sem documento no snapshot: recusa, mesmo com o cadastro do cliente preenchido depois.
    await R.db.query("BEGIN");
    const semDoc = await contrato(R.db, E, [{ valor: 100, vencimento: FUTURO }], null);
    await R.db.query("COMMIT");
    await R.db.query(`UPDATE clientes SET cpf = $2 WHERE id = $1::uuid`, [semDoc.cliente, novoCpf()]);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, semDoc.parcelas[0]), { ok: false, motivo: "CONTRATANTE_SEM_DOCUMENTO" });
  } finally {
    await R.fechar();
  }
});

test("166 r6 achado 2: CRIANDO gravada entre as leituras não deixa o QR estático sair (duas entradas, duas conexões)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const [db2] = R.extras;
  try {
    const { E, conexao } = await R.empresa("cred-r6-2");
    await R.db.query(`INSERT INTO empresa_pix_recebimento (empresa_id, tipo_chave, chave, nome_recebedor, cidade_recebedor, atualizado_por)
                      VALUES ($1::uuid, 'EMAIL', 'pix@buffet.example', 'Buffet R6', 'Sao Paulo', $2::uuid)`, [E.id, E.gestor]);
    const { pixDaParcela } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
    const tenant = { empresaComprovada: E.id, membershipId: randomUUID(), usuarioId: E.gestor, papelAtual: "REPRESENTANTE_AUTORIZADO" };
    type Saida = { ok: boolean; motivo?: string };
    const entradas: Array<[string, (c: Contrato) => Promise<Saida>]> = [
      ["família", (c) => pixDaParcelaDoContrato(executor(R.db), E.id, c.contrato, c.parcelas[0], HOJE) as Promise<Saida>],
      ["Financeiro", (c) => pixDaParcela(executor(R.db), tenant as never, c.parcelas[0], HOJE).then(() => ({ ok: true }), (e: { code?: string }) => ({ ok: false, motivo: e.code }))],
    ];
    for (const [nome, entrada] of entradas) {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      // Reserva da emissão em curso na outra conexão: pagamento FOR UPDATE e CRIANDO ainda sem COMMIT.
      await db2.query("BEGIN");
      await db2.query(`SELECT 1 FROM pagamentos WHERE id = $1::uuid FOR UPDATE`, [c.pagamento]);
      await db2.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
      await db2.query(
        `INSERT INTO parcela_cobrancas_pix (empresa_id, conexao_id, pagamento_id, plano_id, parcela_id, numero_parcela, valor_centavos, vencimento, parcela_vencimento)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1, 10000, $6::date, $6::date)`, [E.id, conexao.conexaoId, c.pagamento, c.plano, c.parcelas[0], FUTURO]);
      await R.db.query("BEGIN");
      let r: Saida;
      try {
        const pedido = entrada(c);
        await new Promise((ok) => setTimeout(ok, 300));
        await db2.query("COMMIT");
        r = await pedido;
      } finally {
        await R.db.query("COMMIT");
      }
      assert.deepEqual(r, { ok: false, motivo: "PIX_EM_ANDAMENTO" }, `${nome}: estático e dinâmico juntos`);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r6 achados 5 e 6: cobrança pagável divergente não reaproveita o QR e não esconde o crédito que vier depois", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r6-5";
    const { E, conexao } = await R.empresa(cred);
    const vivo = (externo: string) => R.sim.pagamentos(cred).find((p) => p.id === externo)! as unknown as Record<string, unknown>;
    {
      // Criação incerta, a achada pela referência está PENDING com outro valor: avisa e não liga o id; paga depois, o aviso
      // (sem id gravado fora de CRIANDO/INCERTA) e a consulta acrescentam o crédito.
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      assert.equal((await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0])).ok, false);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      const externo = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!.id;
      vivo(externo).value = 99;
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:SEM_PAGAMENTO`]);
      R.sim.pagar(cred, externo);
      const evt = `evt_r6_5_${cob.id}`;
      await R.avisar(conexao, evt, "PAYMENT_RECEIVED", externo, R.webhookDeps, cob.id);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:SEM_PAGAMENTO`, `AVISO:${evt}`, `${externo}:RECEIVED:9900`], "o crédito que veio depois aparece");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    }
    for (const [rotulo, mexer] of [["valor", (p: Record<string, unknown>) => { p.value = 99; }], ["forma", (p: Record<string, unknown>) => { p.billingType = "BOLETO"; }]] as const) {
      // Achado 6: alterada no provedor com o QR aberto: nada de reaproveitar; conferência e exclusão no provedor.
      const { c, cob, externo } = await R.emitida(E);
      mexer(vivo(externo));
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR", rotulo);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:SEM_PAGAMENTO`], rotulo);
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" }, `${rotulo}: sem reaproveitar`);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal(vivo(externo).deleted, true, `${rotulo}: excluída no provedor`);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r6 S1 (r7): devolução/disputa depois da baixa por qualquer sinal; fato novo avisa, o mesmo não; uma aberta por cobrança", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r6-s1";
    const { E, conexao } = await R.empresa(cred);
    const baixada = async () => {
      const x = await R.emitida(E);
      R.sim.pagar(cred, x.externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, x.cob.id), "BAIXADA");
      return x;
    };
    {
      // Status REFUNDED com a lista de devoluções vazia; depois outro status e a lista com devolução: cada fato novo entra
      // na mesma pendência aberta.
      const { c, cob, externo } = await baixada();
      mudar(R.sim, cred, externo, { status: "REFUNDED" });
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:REFUNDED:10000`]);
      mudar(R.sim, cred, externo, { status: "CHARGEBACK_REQUESTED" });
      await conciliarCobranca(R.deps(), E.id, cob.id);
      R.sim.estornar(cred, externo, 10);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:REFUNDED:10000`, `${externo}:CHARGEBACK_REQUESTED:10000`, `${externo}:CHARGEBACK_REQUESTED:10000:DEVOLUCAO_1`]);
      assert.equal((await conferir(R.db, c.parcelas[0])).length, 1, "uma aberta");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "PAGA");
    }
    {
      // Aviso de devolução/disputa que a consulta ainda não mostra: pendência no próprio aviso; crédito comum não abre nada.
      const { c, cob, externo } = await baixada();
      await R.avisar(conexao, `evt_r6_s1_${cob.id}`, "PAYMENT_REFUNDED", externo);
      await R.avisar(conexao, `evt_r6_s1b_${cob.id}`, "PAYMENT_CHARGEBACK_REQUESTED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:evt_r6_s1_${cob.id}`, `AVISO:evt_r6_s1b_${cob.id}`]);
      const outra = await baixada();
      await R.avisar(conexao, `evt_r6_s1c_${outra.cob.id}`, "PAYMENT_RECEIVED", outra.externo);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, outra.c.parcelas[0]), []);
      assert.equal((await cobrancas(R.db, outra.c.parcelas[0]))[0].acordada, false, "consulta completa normal: solta");
    }
    {
      // Disputa; resolvida, a mesma situação não reabre; situação nova (outro status) abre outra pendência.
      const { c, cob, externo } = await baixada();
      R.sim.disputar(cred, externo);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      await resolver(R.db, c.parcelas[0], E.gestor);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.evidencias, x.estado]), [[[`${externo}:CHARGEBACK_REQUESTED:10000`], "RESOLVIDO"]], "mesma situação não reabre");
      mudar(R.sim, cred, externo, { status: "CHARGEBACK_DISPUTE" });
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:CHARGEBACK_DISPUTE:10000`], "situação nova avisa de novo");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r6 achado 9: posse perdida no meio do item não grava nada; item que estoura o prazo não chama mais o provedor", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const { conciliarEmpresaReservada } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
  try {
    const cred = "cred-r6-9";
    const { E } = await R.empresa(cred);
    {
      // Paga no provedor; a reserva é tomada durante a consulta: a baixa não sai.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      const tomar = async (url: string, init: RequestInit) => {
        if (new URL(url).pathname.endsWith(`/payments/${externo}`))
          await R.extras[0].query(`UPDATE pix_conciliacao_rodadas SET dono = $2::uuid, reservada_ate = clock_timestamp() + interval '1 minute' WHERE empresa_id = $1::uuid`, [E.id, randomUUID()]);
        return R.sim.fetch(url, init as never);
      };
      assert.equal(await conciliarEmpresaReservada(R.deps({ fetch: tomar as never }), E.id), "PERDIDA");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA", "nenhuma escrita depois de perder a posse");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
      await R.db.query(`UPDATE pix_conciliacao_rodadas SET dono = NULL, reservada_ate = NULL WHERE empresa_id = $1::uuid`, [E.id]);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA", "a próxima rodada baixa");
    }
    {
      // Baixada: a 1ª consulta do item leva 70 s (relógio injetado); a lista de devoluções nem é pedida.
      let relogio = 0;
      const lento = async (url: string, init: RequestInit) => {
        if (/^\/v3\/payments\/pay_[^/]*$/.test(new URL(url).pathname)) relogio += 70_000;
        return R.sim.fetch(url, init as never);
      };
      const antes = R.sim.chamadas.filter((x) => x.caminho.includes("/refunds")).length;
      await conciliarEmpresa(R.deps({ fetch: lento as never, relogioMs: () => relogio }), E.id, 1);
      assert.equal(R.sim.chamadas.filter((x) => x.caminho.includes("/refunds")).length, antes, "nenhuma chamada depois do prazo do item");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r7: chave antiga revogada e a mesma conta reconectada com chave nova — a nova drena, baixa uma vez e trata o aviso; outra conta nunca", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const credencialDe = async (id: string) => (await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [id])).rows[0].c;
  // Registra a chave de cada chamada ao provedor (prova de qual credencial foi usada).
  const usadas: string[] = [];
  const fetch = (url: string, init: RequestInit) => {
    usadas.push(String((init.headers as Record<string, string>).access_token ?? ""));
    return R.sim.fetch(url, init as never);
  };
  /** Cobrança ATIVA; desconecta; a chave velha é revogada no provedor; `reconectar` liga a chave nova (ou outra conta). */
  const cenario = async (velha: string, nova: string, mesmaConta = true) => {
    const { E, conexao } = await R.empresa(velha);
    const x = await R.emitida(E);
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    R.sim.revogar(velha);
    if (mesmaConta) R.sim.ligarChave(nova, velha);
    const reconexao = await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: nova, provedor: "FALSO" }, { requestId: randomUUID() });
    return { E, velha: conexao, reconexao, ...x };
  };
  try {
    {
      // 1. O ciclo exclui a cobrança antiga pela chave nova; a credencial velha é apagada e a parcela volta a emitir.
      const { E, velha, c, cob, externo } = await cenario("cred-r7-1-velha", "cred-r7-1-nova");
      usadas.length = 0;
      await conciliarEmpresa(R.deps({ fetch: fetch as never }), E.id);
      assert.ok(!usadas.includes("cred-r7-1-velha"), "a chave revogada não é a escolhida");
      assert.ok(usadas.includes("cred-r7-1-nova"));
      assert.equal((await cobrancas(R.db, c.parcelas[0])).find((x) => x.id === cob.id)!.estado, "CANCELADA");
      assert.equal(R.sim.pagamentos("cred-r7-1-nova").find((p) => p.id === externo)!.deleted, true, "excluída no provedor");
      assert.equal(await credencialDe(velha.conexaoId), null, "credencial velha apagada depois de drenar");
      const nova = ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
      assert.notEqual(nova.cobrancaId, cob.id);
    }
    {
      // 2. A família pagou antes da exclusão: o ciclo baixa pela chave nova, exatamente uma vez.
      const { E, c, cob, externo } = await cenario("cred-r7-2-velha", "cred-r7-2-nova");
      R.sim.pagar("cred-r7-2-nova", externo);
      await conciliarEmpresa(R.deps(), E.id);
      await conciliarEmpresa(R.deps(), E.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0])).find((x) => x.id === cob.id)!.estado, "PAGA");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1, "uma baixa só");
    }
    {
      // 3. Aviso pendente na rota velha (chave velha já revogada): tratado pela chave nova depois da reconexão.
      const velhaCred = "cred-r7-3-velha";
      const { E, conexao } = await R.empresa(velhaCred);
      const { c, cob, externo } = await R.emitida(E);
      await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
      R.sim.revogar(velhaCred);
      R.sim.pagar(velhaCred, externo);
      const evt = `evt_r7_3_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", externo)).status, 200);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => [l.conexao, l.estado]), [[conexao.conexaoId, "PROCESSADO"]], "r7: aviso tratado no banco mesmo com a chave revogada");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, true, "chave revogada e nenhuma outra: segue acordada");
      R.sim.ligarChave("cred-r7-3-nova", velhaCred);
      await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: "cred-r7-3-nova", provedor: "FALSO" }, { requestId: randomUUID() });
      await conciliarEmpresa(R.deps(), E.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, false);
      assert.equal((await cobrancas(R.db, c.parcelas[0])).find((x) => x.id === cob.id)!.estado, "PAGA");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
    }
    {
      // 4. Chave velha revogada e OUTRA conta conectada: a credencial da outra conta nunca é usada; a parcela segue bloqueada.
      const { E, velha, c, cob } = await cenario("cred-r7-4-velha", "cred-r7-4-outra", false);
      usadas.length = 0;
      await conciliarEmpresa(R.deps({ fetch: fetch as never }), E.id);
      assert.ok(!usadas.includes("cred-r7-4-outra"), "outra conta: nunca");
      assert.equal((await cobrancas(R.db, c.parcelas[0])).find((x) => x.id === cob.id)!.estado, "CANCELANDO", "segue aberta");
      assert.notEqual(await credencialDe(velha.conexaoId), null, "credencial velha não é apagada com cobrança aberta");
      const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      assert.deepEqual([r.ok, (r as { motivo?: string }).motivo], [false, "PIX_EM_ANDAMENTO"], "fail-closed");
    }
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r8 (revisão r5 do Astra)

/** Muda o pagamento no simulador como o Asaas mostraria (status, forma, exclusão). */
const mudar = (sim: Sim, cred: string, id: string, campos: Record<string, unknown>) =>
  Object.assign(sim.pagamentos(cred).find((p) => p.id === id)! as unknown as Record<string, unknown>, campos);
const POST_COBRANCA = { metodo: "POST", caminho: /^\/payments$/ };

test("166 r8 achado 3: credencial por CONTA — duas desconexões com a 1ª cobrança aberta guardam a credencial mais nova (código e gatilho)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const { apagarCredenciaisDrenadas } = carregar<Conexao>("lib/pagamentos/pix/parcela/conexao.ts");
  const credencialDe = async (id: string) => (await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [id])).rows[0].c;
  try {
    // V1: cobrança aberta; desconecta (CANCELANDO) e a chave 1 é revogada. V2 da mesma conta, sem cobrança, desconecta.
    const { E, conexao: v1 } = await R.empresa("cred-r8-3-k1");
    const { c, cob } = await R.emitida(E);
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    R.sim.revogar("cred-r8-3-k1");
    R.sim.ligarChave("cred-r8-3-k2", "cred-r8-3-k1");
    const v2 = await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: "cred-r8-3-k2", provedor: "FALSO" }, { requestId: randomUUID() });
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELANDO");
    await R.transacao((tx) => apagarCredenciaisDrenadas(tx, E.id));
    assert.notEqual(await credencialDe(v2.conexaoId), null, "a credencial mais nova da conta fica enquanto a V1 tem trabalho");
    assert.equal(await credencialDe(v1.conexaoId), null, "a da V1 (sombreada pela V2, revogada) sai");
    // r7 achado 3: aviso de disputa só pela URL da V1 (credencial apagada, V2 reconectada): a rota continua e vira pendência.
    const evtV1 = `evt_r8_3_v1_${cob.id}`;
    assert.equal((await R.avisar(v1, evtV1, "PAYMENT_CHARGEBACK_REQUESTED", cob.id_externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evtV1}`]);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
    // O gatilho da 166 recusa apagar a mais nova com trabalho em qualquer versão da conta.
    await R.db.query("BEGIN");
    await assert.rejects(R.db.query(
      `UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = clock_timestamp() WHERE id = $1::uuid`,
      [v2.conexaoId]), /166: credencial só é apagada/);
    await R.db.query("ROLLBACK");
    // A V2 drena a cobrança da V1 (exclusão no provedor, encerrada comprovada) e, sem trabalho na conta, a credencial sai.
    await conciliarEmpresa(R.deps(), E.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(R.sim.pagamentos("cred-r8-3-k2").find((p) => p.id === cob.id_externo)!.deleted, true);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].encerrada, true);
    assert.equal(await credencialDe(v2.conexaoId), null, "drenada a conta, a credencial sai");
  } finally {
    await R.fechar();
  }
});

test("166 r8 achado 7: POST que volta com a referência e o valor mas sem poder ser paga como Pix — guarda o id, nenhum QR, a conferir", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-7";
    const { E } = await R.empresa(cred);
    for (const campos of [{ billingType: "BOLETO" }, { deleted: true }, { status: "RECEIVED" }]) {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proximaCriacao(campos);
      const qrAntes = R.sim.chamadas.filter((x) => x.caminho.endsWith("/pixQrCode")).length;
      const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      assert.deepEqual([r.ok, (r as { motivo?: string }).motivo], [false, "PIX_EM_CONFERENCIA"], JSON.stringify(campos));
      assert.equal(R.sim.chamadas.filter((x) => x.caminho.endsWith("/pixQrCode")).length, qrAntes, "nenhum QR pedido");
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      const criada = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
      assert.deepEqual([cob.estado, cob.id_externo, cob.copia_e_cola], ["CONFERIR", criada.id, null]);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [campos.status === "RECEIVED" ? `${criada.id}:RECEIVED:10000` : `${criada.id}:SEM_PAGAMENTO`]);
      const segunda = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      assert.deepEqual([segunda.ok, (segunda as { motivo?: string }).motivo], [false, "PIX_EM_CONFERENCIA"], "nem um segundo QR");
    }
    // A conferência periódica exclui a boleto no provedor.
    await conciliarEmpresa(R.deps(), E.id);
    assert.ok(R.sim.pagamentos(cred).filter((p) => p.billingType === "BOLETO").every((p) => p.deleted), "boleto excluído");
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r7 (desenho "na dúvida, avisa"; achados da r6 do Astra)

test("166 r7 achados 1 e 4: aviso de devolução numa CANCELADA com o GET em 404 e PAGA com a principal em 404 — pendência, nunca silêncio", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r7-a1";
    const { E, conexao } = await R.empresa(cred);
    const sumida = (externo: string) => (async (url: string, init: RequestInit) =>
      new URL(url).pathname === `/v3/payments/${externo}` ? new Response("{}", { status: 404, headers: { "content-type": "application/json" } }) : R.sim.fetch(url, init as never));
    {
      // Achado 1: CANCELADA com id gravado; PAYMENT_REFUNDED para esse id; o GET daria 404. O tipo basta: pendência no aviso.
      const { c, cob, externo } = await R.emitida(E);
      await R.db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
      const evt = `evt_r7_a1_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_REFUNDED", externo)).status, 200);
      const antes = R.sim.chamadas.length;
      await processarEventosPendentes(R.deps({ fetch: sumida(externo) as never }), E.id);
      assert.equal(R.sim.chamadas.length, antes, "achado 5: aviso só no banco");
      assert.deepEqual((await R.eventos(E.id, evt)).map((e) => e.estado), ["PROCESSADO"]);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
      assert.equal(await emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0])), true);
      // A consulta (já em CONFERIR) acrescenta o que viu, o 404, na mesma pendência; repetida, nada novo.
      await conciliarEmpresa(R.deps({ fetch: sumida(externo) as never }), E.id);
      await conciliarEmpresa(R.deps({ fetch: sumida(externo) as never }), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`, `${externo}:SEM_PAGAMENTO`]);
      assert.equal((await conferir(R.db, c.parcelas[0])).length, 1);
    }
    {
      // Achado 4: PAGA com a principal em 404 (e o crédito visível pela busca): ausência numa paga é anormal.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
      assert.equal(await conciliarCobranca(R.deps({ fetch: sumida(externo) as never }), E.id, cob.id), "CONFERIR");
      assert.ok((await abertas(R.db, c.parcelas[0])).includes(`${externo}:SEM_PAGAMENTO`));
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "PAGA", "PAGA continua PAGA");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r7 achado 2: devolução parcial no segundo pagamento da referência é vista, e de novo depois de o crédito ser resolvido", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r7-a2";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    const [p1, p2] = R.sim.pagamentos(cred).filter((p) => p.externalReference === cob.id);
    R.sim.pagar(cred, p1.id);
    R.sim.pagar(cred, p2.id);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${p1.id}:RECEIVED:10000`, `${p2.id}:RECEIVED:10000`]);
    const pedidas = (id: string) => R.sim.chamadas.filter((x) => x.caminho.startsWith(`/payments/${id}/refunds`)).length;
    assert.ok(pedidas(p1.id) > 0 && pedidas(p2.id) > 0, "devoluções pedidas para cada pagamento com crédito");
    await resolver(R.db, c.parcelas[0], E.gestor);
    await conciliarCobranca(R.deps(), E.id, cob.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [], "o mesmo fato não reabre");
    R.sim.estornar(cred, p2.id, 30);
    await conciliarCobranca(R.deps(), E.id, cob.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${p2.id}:RECEIVED:10000:DEVOLUCAO_1`], "fato novo depois de resolvida: nova pendência");
    await conciliarCobranca(R.deps(), E.id, cob.id);
    assert.equal((await conferir(R.db, c.parcelas[0])).length, 2);
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("166 r7 achado 6 (r8 ajuste 4): crédito excluído na INCERTA que a busca não mostra — o pagamento do aviso com a nossa referência é consultado e avisa na hora", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r7-a6";
    const { E, conexao } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(cob.estado, "INCERTA");
    const pag = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
    R.sim.pagar(cred, pag.id);
    mudar(R.sim, cred, pag.id, { deleted: true });
    const evt = `evt_r7_a6_${cob.id}`;
    assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", pag.id, R.webhookDeps, cob.id)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, true);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR", "o id avisado com a nossa referência é observado");
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${pag.id}:RECEIVED:10000:EXCLUIDA`], "na hora, com id e valor");
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, false);
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    assert.equal(await emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0])), true);
  } finally {
    await R.fechar();
  }
});

test("166 r7 achado 9: QR vencido ao concluir a emissão não é entregue; vai a cancelar", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r7-a9";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.validadeQr(-40);
    let r: Awaited<ReturnType<typeof emitirPixDaParcela>>;
    try { r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]); } finally { R.sim.validadeQr(0); }
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual(r, { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob.id }, "nenhum QR vencido entregue");
    assert.deepEqual([cob.estado, cob.cancelar], ["CANCELANDO", true]);
    const motivo = (await R.db.query<{ m: string }>(`SELECT motivo_cancelamento AS m FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cob.id])).rows[0].m;
    assert.equal(motivo, "EXPIRADA");
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: cob.id });
    await conciliarCobranca(R.deps(), E.id, cob.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "EXPIRADA");
    const nova = ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    assert.notEqual(nova.cobrancaId, cob.id);
  } finally {
    await R.fechar();
  }
});

test("166 r7: aviso de tipo desconhecido abre pendência; aviso novo durante a consulta mantém a acordada", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const fila2 = transacaoEmFila(R.extras[0]);
  try {
    const cred = "cred-r7-av";
    const { E, conexao } = await R.empresa(cred);
    {
      const { c, cob, externo } = await R.emitida(E);
      const evt = `evt_r7_novo_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_TIPO_QUE_NAO_EXISTE", externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`], "o desconhecido avisa");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    {
      const { c, cob, externo } = await R.emitida(E);
      assert.equal((await R.avisar(conexao, `evt_r7_1_${cob.id}`, "PAYMENT_UPDATED", externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, true);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [], "tipo normal com o id gravado: só acorda");
      let entregou = false;
      const comAviso = async (url: string, init: RequestInit) => {
        if (!entregou && new URL(url).pathname === `/v3/payments/${externo}`) {
          entregou = true;
          await new Promise((ok) => setTimeout(ok, 20));
          assert.equal((await R.avisar(conexao, `evt_r7_2_${cob.id}`, "PAYMENT_UPDATED", externo, { ...R.webhookDeps, transacao: fila2 })).status, 200);
          await processarEventosPendentes({ ...R.deps(), transacao: fila2 }, E.id);
        }
        return R.sim.fetch(url, init as never);
      };
      assert.equal(await conciliarCobranca(R.deps({ fetch: comAviso as never }), E.id, cob.id), "SEM_ACAO");
      assert.ok(entregou);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, true, "o aviso do meio não se perde");
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, false, "a consulta seguinte, completa, solta");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r7: baixa × aviso de devolução nos dois sentidos — nunca baixa sem ver o aviso, e o aviso depois da baixa vira pendência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const fila2 = transacaoEmFila(R.extras[0]);
  try {
    const cred = "cred-r7-bx";
    const { E, conexao } = await R.empresa(cred);
    {
      // Aviso tratado depois da observação (crédito sem devolução) e antes da transação da baixa: a baixa não sai.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      const evt = `evt_r7_bx1_${cob.id}`;
      let entregou = false;
      const comAviso = async (url: string, init: RequestInit) => {
        const resposta = await R.sim.fetch(url, init as never);
        if (!entregou && new URL(url).pathname === `/v3/payments/${externo}/refunds`) {
          entregou = true;
          R.sim.estornar(cred, externo, 30);
          assert.equal((await R.avisar(conexao, evt, "PAYMENT_REFUNDED", externo, { ...R.webhookDeps, transacao: fila2 })).status, 200);
          await processarEventosPendentes({ ...R.deps(), transacao: fila2 }, E.id);
        }
        return resposta;
      };
      assert.notEqual(await conciliarCobranca(R.deps({ fetch: comAviso as never }), E.id, cob.id), "BAIXADA");
      assert.ok(entregou);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], "nenhuma baixa por cima do aviso");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`, `${externo}:RECEIVED:10000:DEVOLUCAO_1`]);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    }
    {
      // Baixa primeiro; o aviso da devolução chega depois: PAGA continua PAGA, pendência no aviso e a devolução na consulta.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
      R.sim.estornar(cred, externo, 30);
      const evt = `evt_r7_bx2_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_REFUNDED", externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`, `${externo}:RECEIVED:10000:DEVOLUCAO_1`]);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "PAGA");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
    }
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r8 (quatro ajustes depois da a1eab3fa)

const JSON_503 = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } });

test("166 r8 ajuste 1: exclusão ou QR que falha sempre conta como sem conclusão e avisa depois de 24 h; sucesso limpa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-aj1";
    const { E } = await R.empresa(cred);
    const semDelete = (async (url: string, init: RequestInit) => (String(init?.method).toUpperCase() === "DELETE" ? JSON_503() : R.sim.fetch(url, init as never))) as never;
    const semQr = (async (url: string, init: RequestInit) => (new URL(url).pathname.endsWith("/pixQrCode") ? JSON_503() : R.sim.fetch(url, init as never))) as never;
    const depois = (fetch: never) => R.deps({ fetch, agora: () => new Date(Date.now() + PRAZO_SEM_CONCLUSAO_MS + 60_000) });
    for (const recupera of [true, false]) {
      // Exclusão decidida (parcela alterada) com o DELETE sempre falhando.
      const { c, cob } = await R.emitida(E);
      await R.db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      assert.equal(await conciliarCobranca(R.deps({ fetch: semDelete }), E.id, cob.id), "AGUARDANDO");
      let [x] = await cobrancas(R.db, c.parcelas[0]);
      assert.deepEqual([x.estado, x.sem_conclusao], ["CANCELANDO", true], "exclusão que não se completou não conclui");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), []);
      if (recupera) {
        await conciliarCobranca(R.deps(), E.id, cob.id);
        [x] = await cobrancas(R.db, c.parcelas[0]);
        assert.deepEqual([x.estado, x.sem_conclusao], ["CANCELADA", false], "sucesso limpa");
      } else {
        assert.equal(await conciliarCobranca(depois(semDelete), E.id, cob.id), "CONFERIR");
        const ev = await abertas(R.db, c.parcelas[0]);
        assert.equal(ev.length, 1);
        assert.match(ev[0], /^SEM_CONCLUSAO:\d{4}-/);
      }
    }
    for (const recupera of [true, false]) {
      // ATIVA sem QR (o QR falhou na emissão) e a busca do QR sempre falhando.
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      await emitirPixDaParcela(R.deps({ fetch: semQr }), E.id, c.parcelas[0]);
      let [x] = await cobrancas(R.db, c.parcelas[0]);
      assert.deepEqual([x.estado, x.copia_e_cola], ["ATIVA", null]);
      assert.equal(await conciliarCobranca(R.deps({ fetch: semQr }), E.id, x.id), "AGUARDANDO");
      [x] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(x.sem_conclusao, true, "QR que não veio não conclui");
      if (recupera) {
        await conciliarCobranca(R.deps(), E.id, x.id);
        [x] = await cobrancas(R.db, c.parcelas[0]);
        assert.ok(x.copia_e_cola);
        assert.equal(x.sem_conclusao, false, "sucesso limpa");
        assert.deepEqual(await abertas(R.db, c.parcelas[0]), []);
      } else {
        assert.equal(await conciliarCobranca(depois(semQr), E.id, x.id), "CONFERIR");
        const ev = await abertas(R.db, c.parcelas[0]);
        assert.equal(ev.length, 1);
        assert.match(ev[0], /^SEM_CONCLUSAO:\d{4}-/);
      }
    }
  } finally {
    await R.fechar();
  }
});

test("166 r8 ajuste 2: com a chave revogada, cada novo despertar sem conclusão deixa rastro (SEM_CONCLUSAO pela acordada)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-aj2";
    const { E, conexao } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    R.sim.pagar(cred, externo);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
    const revogada = (ms: number) => R.deps({ fetch: (async () => new Response("{}", { status: 401, headers: { "content-type": "application/json" } })) as never, agora: () => new Date(Date.now() + ms) });
    assert.equal((await R.avisar(conexao, `evt_r8_aj2_1_${cob.id}`, "PAYMENT_UPDATED", externo)).status, 200);
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    await conciliarEmpresa(revogada(0), E.id);
    await conciliarEmpresa(revogada(PRAZO_SEM_CONCLUSAO_MS + 60_000), E.id);
    const primeira = await abertas(R.db, c.parcelas[0]);
    assert.equal(primeira.length, 1);
    assert.match(primeira[0], /^SEM_CONCLUSAO:\d{4}-/);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, false);
    await resolver(R.db, c.parcelas[0], E.gestor);
    // Aviso novo: acorda de novo; a evidência é outra (a nova acordada), então abre uma pendência nova.
    assert.equal((await R.avisar(conexao, `evt_r8_aj2_2_${cob.id}`, "PAYMENT_UPDATED", externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, true);
    await conciliarEmpresa(revogada(2 * PRAZO_SEM_CONCLUSAO_MS), E.id);
    const segunda = await abertas(R.db, c.parcelas[0]);
    assert.equal(segunda.length, 1, "segundo aviso não é engolido");
    assert.match(segunda[0], /^SEM_CONCLUSAO:\d{4}-/);
    assert.notEqual(segunda[0], primeira[0]);
    assert.equal((await conferir(R.db, c.parcelas[0])).length, 2);
    const fim = (await cobrancas(R.db, c.parcelas[0]))[0];
    assert.deepEqual([fim.estado, fim.acordada], ["PAGA", false]);
    await conciliarEmpresa(revogada(3 * PRAZO_SEM_CONCLUSAO_MS), E.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), segunda, "sem despertar novo, nada novo");
  } finally {
    await R.fechar();
  }
});

test("166 r8 ajuste 3: desconectar com o PAYMENT_DELETED da nossa exclusão chegando depois só confirma; a conta reconectada emite de novo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const credencialDe = async (id: string) => (await R.db.query<{ c: Buffer | null }>(`SELECT credencial_cifrada AS c FROM empresa_pix_provedor WHERE id = $1::uuid`, [id])).rows[0].c;
  try {
    const cred = "cred-r8-aj3";
    const { E, conexao } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
    assert.equal(R.sim.pagamentos(cred).find((p) => p.id === externo)!.deleted, true, "a exclusão foi nossa");
    assert.equal(await credencialDe(conexao.conexaoId), null, "drenada: a credencial sai");
    // O aviso da nossa própria exclusão chega depois, pela rota da conexão desconectada.
    const evt = `evt_r8_aj3_${cob.id}`;
    assert.equal((await R.avisar(conexao, evt, "PAYMENT_DELETED", externo, R.webhookDeps, cob.id)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual((await R.eventos(E.id, evt)).map((e) => e.estado), ["PROCESSADO"]);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].acordada, false, "só confirma: não acorda");
    await conciliarEmpresa(R.deps(), E.id);
    await conciliarEmpresa(R.deps({ agora: () => new Date(Date.now() + PRAZO_SEM_CONCLUSAO_MS + 60_000) }), E.id);
    assert.deepEqual(await conferir(R.db, c.parcelas[0]), [], "nenhuma pendência");
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
    assert.equal(await emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0])), false, "a parcela não trava");
    // Reconecta a mesma conta e emite de novo para a mesma parcela.
    await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const todas = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual(todas.map((x) => x.estado), ["CANCELADA", "ATIVA"]);
    assert.ok(todas[1].copia_e_cola);
    assert.notEqual(todas[1].id_externo, externo);
  } finally {
    await R.fechar();
  }
});

test("166 r8 ajuste 4: cobrança sem id observa o pagamento dos avisos com a nossa referência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-aj4";
    const { E, conexao } = await R.empresa(cred);
    const incerta = async () => {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
      await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      return { c, cob, pag: R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)! };
    };
    const avisar = async (evt: string, pagamento: string, referencia: string) => {
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_UPDATED", pagamento, R.webhookDeps, referencia)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
    };
    {
      // Dois ids distintos avisados com a nossa referência (r7 Astra achado 6): os dois são consultados direto (nada de
      // LISTA_LONGA às cegas); o que o provedor não conhece é evidência.
      const { c, cob, pag } = await incerta();
      await avisar(`evt_r8_aj4_a1_${cob.id}`, pag.id, cob.id);
      await avisar(`evt_r8_aj4_a2_${cob.id}`, "pay_r8_aj4_outro", cob.id);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${pag.id}:SEM_PAGAMENTO`, "pay_r8_aj4_outro:NAO_ENCONTRADA"]);
    }
    {
      // Id avisado com a nossa referência que o provedor não conhece (404): o aviso e a consulta divergem (r7 Astra achado
      // 1): evidência, nada liga.
      const { c, cob, pag } = await incerta();
      await avisar(`evt_r8_aj4_b_${cob.id}`, "pay_r8_aj4_inexistente", cob.id);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].id_externo, null);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${pag.id}:SEM_PAGAMENTO`, "pay_r8_aj4_inexistente:NAO_ENCONTRADA"]);
    }
    {
      // Id avisado com a nossa referência, mas que no provedor é de outra cobrança: referência divergente = evidência; nada liga.
      const outra = await R.emitida(E);
      const { c, cob } = await incerta();
      await avisar(`evt_r8_aj4_c_${cob.id}`, outra.externo, cob.id);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].id_externo, null);
      assert.ok((await abertas(R.db, c.parcelas[0])).includes(`${outra.externo}:SEM_PAGAMENTO`));
    }
    {
      // Falha ao consultar o id avisado: observação incompleta (nada liga, o relógio corre); depois liga.
      const { c, cob, pag } = await incerta();
      await avisar(`evt_r8_aj4_d_${cob.id}`, pag.id, cob.id);
      const falha = (async (url: string, init: RequestInit) => (new URL(url).pathname === `/v3/payments/${pag.id}` ? JSON_503() : R.sim.fetch(url, init as never))) as never;
      assert.equal(await conciliarCobranca(R.deps({ fetch: falha }), E.id, cob.id), "AGUARDANDO");
      const [x] = await cobrancas(R.db, c.parcelas[0]);
      assert.deepEqual([x.estado, x.id_externo, x.sem_conclusao], ["INCERTA", null, true]);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "LIGADA");
    }
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r9 (parecer do Astra sobre o desenho, pontos 7 a 12)

const depoisDe = (R: Awaited<ReturnType<typeof abrirReal>>, ms: number, extra: Partial<Deps> = {}) => R.deps({ ...extra, agora: () => new Date(Date.now() + ms) });

test("166 r9 ponto 7: crédito anunciado não some (fora do lugar vira aviso; encerrar com crédito avisado vai a CONFERIR; id de uma com referência de outra)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-7";
    const { E, conexao } = await R.empresa(cred);
    {
      // 7a: PAYMENT_CONFIRMED numa CANCELADA (id gravado): pendência no aviso.
      const { c, cob, externo } = await R.emitida(E);
      await R.db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
      const evt = `evt_r9_7a_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_CONFIRMED", externo, R.webhookDeps, cob.id)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    {
      // 7b, pela exclusão: CANCELANDO com aviso de crédito gravado (o provedor ainda mostra pendente); a exclusão dá certo,
      // mas a cobrança não encerra calada.
      const { c, cob, externo } = await R.emitida(E);
      await R.db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "PARCELA_ALTERADA"]);
      const evt = `evt_r9_7b1_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", externo, R.webhookDeps, cob.id)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [], "na CANCELANDO o crédito anunciado só acorda");
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.equal(R.sim.pagamentos(cred).find((p) => p.id === externo)!.deleted, true);
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    {
      // 7b, por já vir excluída: ATIVA excluída no provedor com aviso CONFIRMED gravado.
      const { c, cob, externo } = await R.emitida(E);
      const evt = `evt_r9_7b2_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_CONFIRMED", externo, R.webhookDeps, cob.id)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      excluirNoAsaas(R.sim, cred, externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
      assert.equal(await emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0])), true);
    }
    {
      // 7c: id da cobrança X com a referência (não nula) da Y: nunca normal; pendência na X, nada na Y.
      const x = await R.emitida(E);
      const y = await R.emitida(E);
      const evt = `evt_r9_7c_${x.cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_UPDATED", x.externo, R.webhookDeps, y.cob.id)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await abertas(R.db, x.c.parcelas[0]), [`AVISO:${evt}`]);
      assert.deepEqual(await abertas(R.db, y.c.parcelas[0]), []);
      assert.equal((await cobrancas(R.db, x.c.parcelas[0]))[0].estado, "CONFERIR");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r9 ponto 8: DELETE só da cobrança com o id gravado e a referência nossa, em qualquer estado", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-8";
    const { E } = await R.empresa(cred);
    // Duplicada no provedor (id gravado = a primeira): na conferência, só a gravada é excluída; a outra fica para a equipe.
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    const [p1, p2] = R.sim.pagamentos(cred).filter((p) => p.externalReference === cob.id);
    assert.equal(p1.id, cob.id_externo);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
    await conciliarEmpresa(R.deps(), E.id);
    assert.deepEqual([p1.deleted, p2.deleted], [true, false], "só a gravada");
    const deletes = R.sim.chamadas.filter((x) => x.metodo === "DELETE" && x.caminho === `/payments/${p2.id}`).length;
    assert.equal(deletes, 0, "nenhum DELETE para a outra");
    assert.equal(await emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0])), true, "pendência e bloqueio");
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].encerrada, false, "a outra segue pagável");
    // PAGA com outro pagamento pendente da nossa referência: também não exclui.
    const d = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    ok(await emitirPixDaParcela(R.deps(), E.id, d.parcelas[0]));
    const [cobD] = await cobrancas(R.db, d.parcelas[0]);
    const outra = R.sim.pagamentos(cred).find((p) => p.externalReference === cobD.id && p.id !== cobD.id_externo)!;
    outra.externalReference = null as never; // invisível à busca na hora da baixa
    R.sim.pagar(cred, cobD.id_externo!);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cobD.id), "BAIXADA");
    outra.externalReference = cobD.id;
    assert.equal(await conciliarCobranca(R.deps(), E.id, cobD.id), "CONFERIR");
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(outra.deleted, false, "PAGA inclusive");
    assert.ok((await abertas(R.db, d.parcelas[0])).includes(`${outra.id}:SEM_PAGAMENTO`));
  } finally {
    await R.fechar();
  }
});

test("166 r9 ponto 10: o tempo nunca libera sozinho; só a pessoa que conferiu no Asaas; crédito da antiga depois abre pendência nova", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-10";
    const { E, conexao } = await R.empresa(cred);
    await R.db.query(`INSERT INTO empresa_pix_recebimento (empresa_id, tipo_chave, chave, nome_recebedor, cidade_recebedor, atualizado_por)
                      VALUES ($1::uuid, 'EMAIL', 'pix@buffet.example', 'Buffet R9', 'Sao Paulo', $2::uuid)`, [E.id, E.gestor]);
    const listaVazia = () => new Response(JSON.stringify({ object: "list", hasMore: false, totalCount: 0, limit: 100, offset: 0, data: [] }), { status: 200, headers: { "content-type": "application/json" } });
    const semBusca = (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      return u.pathname.endsWith("/payments") && u.searchParams.has("externalReference") && String(init?.method ?? "GET").toUpperCase() === "GET" ? listaVazia() : R.sim.fetch(url, init as never);
    }) as never;
    const bloqueada = (parcela: string) => emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, parcela));
    for (const novaPaga of [false, true]) {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
      await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      const [antiga] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(antiga.estado, "INCERTA");
      const pagAntiga = R.sim.pagamentos(cred).find((p) => p.externalReference === antiga.id)!;
      assert.equal(await conciliarCobranca(R.deps({ fetch: semBusca }), E.id, antiga.id), "AGUARDANDO");
      for (const h of [24, 48, 72]) await conciliarCobranca(depoisDe(R, h * 3600_000 + 60_000, { fetch: semBusca }), E.id, antiga.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR", "sem id e sem achado: pendência depois de 24 h");
      assert.equal((await abertas(R.db, c.parcelas[0])).length, 1);
      assert.equal(await bloqueada(c.parcelas[0]), true, "depois de 24 h, segue bloqueada");
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      assert.deepEqual(await emTransacao(R.db, () => pixDaParcelaDoContrato(executor(R.db), E.id, c.contrato, c.parcelas[0], HOJE)), { ok: false, motivo: "PIX_EM_ANDAMENTO" }, "QR estático bloqueado");
      // Resolver sem declarar a conferência no Asaas é recusado pelo banco.
      await assert.rejects(R.db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid WHERE parcela_id = $1::uuid AND estado = 'ABERTO'`, [c.parcelas[0], E.gestor]), /kidmais166_conferir_resolucao/);
      await assert.rejects(R.db.query(`UPDATE pix_a_conferir SET conferido_no_provedor = true WHERE parcela_id = $1::uuid AND estado = 'ABERTO'`, [c.parcelas[0]]), /kidmais166_conferir_resolucao/);
      assert.equal(await bloqueada(c.parcelas[0]), true);
      await resolver(R.db, c.parcelas[0], E.gestor);
      assert.equal(await bloqueada(c.parcelas[0]), false, "só a pessoa libera");
      await conciliarEmpresa(R.deps({ fetch: semBusca }), E.id);
      const nova = ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
      assert.equal(nova.reutilizada, false);
      const [, novaCob] = await cobrancas(R.db, c.parcelas[0]);
      if (novaPaga) {
        R.sim.pagar(cred, novaCob.id_externo!);
        assert.equal(await conciliarCobranca(R.deps(), E.id, novaCob.id), "BAIXADA");
      }
      // Chega o crédito da antiga.
      R.sim.pagar(cred, pagAntiga.id);
      const evt = `evt_r9_10_${antiga.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", pagAntiga.id, R.webhookDeps, antiga.id)).status, 200);
      await conciliarEmpresa(R.deps(), E.id);
      await conciliarEmpresa(R.deps(), E.id);
      const pend = (await conferir(R.db, c.parcelas[0])).filter((x) => x.cobranca === antiga.id);
      assert.deepEqual(pend.map((x) => x.estado), ["RESOLVIDO", "ABERTO"], `${novaPaga ? "nova paga" : "nova aberta"}: pendência nova na antiga`);
      assert.ok(pend[1].evidencias.includes(`AVISO:${evt}`));
      assert.ok(pend[1].evidencias.includes(`${pagAntiga.id}:RECEIVED:10000`));
      const todas = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(todas[0].recebimento_id, null, "nenhuma baixa pela antiga");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, novaPaga ? 1 : 0, "no máximo um recebimento na parcela");
      assert.equal(todas[1].estado, novaPaga ? "PAGA" : "ATIVA");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r9 ponto 11: a baixa não passa por cima de aviso pendente nem de pendência aberta (e baixa quando somem)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-11";
    const { E, conexao } = await R.empresa(cred);
    {
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      const evt = `evt_r9_11_${cob.id}`;
      assert.equal((await R.avisar(conexao, evt, "PAYMENT_RECEIVED", externo, R.webhookDeps, cob.id)).status, 200);
      assert.deepEqual((await R.eventos(E.id, evt)).map((e) => e.estado), ["PENDENTE"]);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "AGUARDANDO", "aviso pendente: descarta a decisão");
      const [x] = await cobrancas(R.db, c.parcelas[0]);
      assert.deepEqual([x.estado, x.sem_conclusao], ["ATIVA", true], "item não concluído");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
      await processarEventosPendentes(R.deps(), E.id);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA", "tratado o aviso, observa de novo e baixa");
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
    }
    {
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      await R.db.query("BEGIN");
      await R.db.query(`SELECT set_config('kidmais.pix_empresa', $1, true)`, [E.id]);
      await R.db.query(`INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, evidencias) VALUES ($1::uuid, $2::uuid, $3::uuid, ARRAY['TESTE_R9'])`, [E.id, cob.id, c.parcelas[0]]);
      await R.db.query("COMMIT");
      assert.deepEqual(await abertas(R.db, c.parcelas[0]), ["TESTE_R9"]);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "AGUARDANDO", "pendência aberta: descarta a decisão");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
      await resolver(R.db, c.parcelas[0], E.gestor);
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
    }
  } finally {
    await R.fechar();
  }
});

test("166 r9 ponto 12: CONFIRMED e dado inconclusivo não zeram o relógio — 0 h, 23h59, 24 h e repetição: um alerta, nenhuma baixa, nenhum desbloqueio", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-12";
    const { E } = await R.empresa(cred);
    for (const [rotulo, mexer] of [["CONFIRMED", (id: string) => R.sim.pagar(cred, id, { status: "CONFIRMED" })], ["líquido inconclusivo", (id: string) => R.sim.pagar(cred, id, { liquido: 0 })]] as const) {
      const { c, cob, externo } = await R.emitida(E);
      mexer(externo);
      const bloqueada = () => emTransacao(R.db, () => parcelaComPixEmAndamento(executor(R.db), E.id, c.parcelas[0]));
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "AGUARDANDO", rotulo);
      for (const ms of [0, 12 * 3600_000, 23 * 3600_000 + 59 * 60_000]) {
        assert.equal(await conciliarCobranca(depoisDe(R, ms), E.id, cob.id), "AGUARDANDO", `${rotulo} ${ms}`);
        assert.deepEqual(await conferir(R.db, c.parcelas[0]), [], `${rotulo}: antes das 24 h, nada`);
      }
      assert.equal(await conciliarCobranca(depoisDe(R, 24 * 3600_000 + 60_000), E.id, cob.id), "CONFERIR", rotulo);
      for (const h of [24, 30, 48, 96]) await conciliarCobranca(depoisDe(R, h * 3600_000 + 120_000), E.id, cob.id);
      const itens = await conferir(R.db, c.parcelas[0]);
      assert.equal(itens.length, 1, `${rotulo}: um alerta por episódio`);
      assert.equal(itens[0].evidencias.filter((x) => x.startsWith("SEM_CONCLUSAO:")).length, 1, rotulo);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], `${rotulo}: nenhuma baixa`);
      assert.equal(await bloqueada(), true, `${rotulo}: nenhum desbloqueio`);
    }
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r7 do Astra sobre a baixa (r8 do loop): os dez achados

const { avisar: avisarPendencia, MAIS_EVIDENCIAS, EVIDENCIAS_MAX } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
const JSON_400 = () => new Response(JSON.stringify({ errors: [{ code: "invalid" }] }), { status: 400, headers: { "content-type": "application/json" } });
const bloqueada = (R: Awaited<ReturnType<typeof abrirReal>>, E: Empresa, parcela: string) => R.transacao((tx) => parcelaComPixEmAndamento(tx, E.id, parcela));

test("166 r7 Astra achado 2: aviso válido de tipo desconhecido SEM o prefixo PAYMENT_ entra na fila e abre pendência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a2";
    const { E, conexao } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    const evt = `evt_a2_${cob.id}`;
    assert.equal((await R.avisar(conexao, evt, "EVENTO_NOVO_DO_ASAAS", externo)).status, 200);
    assert.deepEqual((await R.eventos(E.id, evt)).map((x) => x.estado), ["PENDENTE"], "entra na fila");
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`AVISO:${evt}`]);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 3: gravada em 404 e busca vazia — o outro id avisado com a nossa referência é consultado e aparece", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a3";
    const { E, conexao } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    const A = cob.id_externo!;
    const B = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id && p.id !== A)!.id;
    R.sim.pagar(cred, B);
    assert.equal((await R.avisar(conexao, `evt_a3_${cob.id}`, "PAYMENT_UPDATED", B, R.webhookDeps, cob.id)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    const sem404 = (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === `/v3/payments/${A}`) return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
      if (u.pathname === "/v3/payments" && String(init?.method ?? "GET") === "GET") return R.sim.fetch(url.replace(/externalReference=[^&]+/, "externalReference=nada"), init as never);
      return R.sim.fetch(url, init as never);
    }) as never;
    assert.equal(await conciliarCobranca(R.deps({ fetch: sem404 }), E.id, cob.id), "CONFERIR");
    const ev = await abertas(R.db, c.parcelas[0]);
    assert.ok(ev.includes(`${B}:RECEIVED:10000`), JSON.stringify(ev));
    assert.ok(ev.includes(`${A}:SEM_PAGAMENTO`), "a gravada que sumiu também é evidência");
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    assert.equal(await bloqueada(R, E, c.parcelas[0]), true);
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 4: CONFERIR encerrada volta a bloquear quando qualquer fonte mostra a cobrança pagável, mesmo com o GET falhando", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a4";
    const { E } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    mudar(R.sim, cred, externo, { value: 99 });
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
    assert.equal(R.sim.pagamentos(cred).find((p) => p.id === externo)!.deleted, true, "a nossa, pendente e divergente, é excluída");
    await conciliarCobranca(R.deps(), E.id, cob.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].encerrada, true, "observação completa: encerrada no provedor");
    await resolver(R.db, c.parcelas[0], E.gestor);
    assert.equal(await bloqueada(R, E, c.parcelas[0]), false, "resolvida e encerrada: libera");
    // A cobrança volta a aparecer pagável na busca; o GET dela falha. Pagável visto por uma fonte basta.
    mudar(R.sim, cred, externo, { deleted: false });
    const semGet = (async (url: string, init: RequestInit) => (new URL(url).pathname === `/v3/payments/${externo}` && String(init?.method ?? "GET") === "GET"
      ? JSON_503() : R.sim.fetch(url, init as never))) as never;
    await conciliarCobranca(R.deps({ fetch: semGet }), E.id, cob.id);
    const [x] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([x.estado, x.encerrada], ["CONFERIR", false], "a marca de encerrada sai sob a trava");
    assert.equal(await bloqueada(R, E, c.parcelas[0]), true, "e a parcela volta a ficar bloqueada");
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 5: campo que sustenta a baixa presente e fora do contrato (deleted texto, ausente) = incerto; nunca baixa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a5";
    const { E } = await R.empresa(cred);
    for (const [rotulo, mexer] of [
      ["deleted texto", (p: Record<string, unknown>) => { p.deleted = "true"; }],
      ["deleted ausente", (p: Record<string, unknown>) => { delete p.deleted; }],
      ["netValue texto", (p: Record<string, unknown>) => { p.netValue = "99.01"; }],
    ] as const) {
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      mexer(R.sim.pagamentos(cred).find((p) => p.id === externo)! as unknown as Record<string, unknown>);
      assert.notEqual(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA", rotulo);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], rotulo);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].sem_conclusao, true, `${rotulo}: sem conclusão`);
      assert.equal(await bloqueada(R, E, c.parcelas[0]), true, rotulo);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 6: sem id e com dois ids avisados que a equipe excluiu no Asaas, a cobrança encerra (não fica em lista longa para sempre)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a6";
    const { E, conexao } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([cob.estado, cob.id_externo], ["INCERTA", null]);
    const ids = R.sim.pagamentos(cred).filter((p) => p.externalReference === cob.id).map((p) => p.id);
    assert.equal(ids.length, 2);
    for (const [i, id] of ids.entries())
      assert.equal((await R.avisar(conexao, `evt_a6_${i}_${cob.id}`, "PAYMENT_UPDATED", id, R.webhookDeps, cob.id)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].encerrada, false, "duas pendentes com a nossa referência: pagável");
    assert.ok(!(await abertas(R.db, c.parcelas[0])).includes("LISTA_LONGA"), "os ids foram consultados, não presumidos");
    for (const id of ids) excluirNoAsaas(R.sim, cred, id);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
    const [x] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([x.estado, x.encerrada, x.id_externo], ["CONFERIR", true, null], "observação completa sem nenhuma pagável: encerra");
    await resolver(R.db, c.parcelas[0], E.gestor);
    assert.equal(await bloqueada(R, E, c.parcelas[0]), false, "a pessoa resolveu e não há pagável: libera");
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 7: busca paginada que falha na página 2 guarda o que já leu como evidência e não baixa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a7";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("DUPLICAR", POST_COBRANCA);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    const [A] = R.sim.pagamentos(cred).filter((p) => p.externalReference === cob.id).map((p) => p.id);
    R.sim.pagar(cred, A);
    R.sim.disputar(cred, A);
    // Página de um item: a 1ª traz A (em disputa); a 2ª falha.
    const paginada = (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === "/v3/payments" && String(init?.method ?? "GET") === "GET" && u.searchParams.has("externalReference")) {
        if (Number(u.searchParams.get("offset")) > 0) return JSON_503();
        u.searchParams.set("limit", "1");
        return R.sim.fetch(u.toString(), init as never);
      }
      return R.sim.fetch(url, init as never);
    }) as never;
    assert.equal(await conciliarCobranca(R.deps({ fetch: paginada }), E.id, cob.id), "CONFERIR");
    const ev = await abertas(R.db, c.parcelas[0]);
    assert.ok(ev.some((e) => e.startsWith(`${A}:CHARGEBACK_REQUESTED:`)), JSON.stringify(ev));
    const [x] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([x.id_externo, x.sem_conclusao], [null, true], "observação incompleta: nada liga, o relógio corre");
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 8: DELETE recusado sempre numa CONFERIR — sem conclusão e, em 24 h, SEM_CONCLUSAO; aceito, conclui", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a8";
    const { E } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    mudar(R.sim, cred, externo, { value: 99 });
    const recusa = (async (url: string, init: RequestInit) => (String(init?.method).toUpperCase() === "DELETE" ? JSON_400() : R.sim.fetch(url, init as never))) as never;
    assert.equal(await conciliarCobranca(R.deps({ fetch: recusa }), E.id, cob.id), "AGUARDANDO");
    let [x] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([x.estado, x.sem_conclusao], ["CONFERIR", true], "exclusão recusada não conclui");
    assert.deepEqual(await abertas(R.db, c.parcelas[0]), [`${externo}:SEM_PAGAMENTO`]);
    assert.equal(await conciliarCobranca(depoisDe(R, PRAZO_SEM_CONCLUSAO_MS - 60_000, { fetch: recusa }), E.id, cob.id), "AGUARDANDO", "23h59");
    assert.equal(await conciliarCobranca(depoisDe(R, PRAZO_SEM_CONCLUSAO_MS + 60_000, { fetch: recusa }), E.id, cob.id), "CONFERIR");
    const ev = await abertas(R.db, c.parcelas[0]);
    assert.equal(ev.length, 2);
    assert.match(ev[1], /^SEM_CONCLUSAO:\d{4}-/);
    await conciliarCobranca(R.deps(), E.id, cob.id);
    [x] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(x.sem_conclusao, false, "aceito: conclui");
    assert.equal(R.sim.pagamentos(cred).find((p) => p.id === externo)!.deleted, true);
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 9: sem a chave de cifra (credencial ilegível) a conciliação roda pelo caminho sem provedor e avisa em 24 h", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a9";
    const { E } = await R.empresa(cred);
    const { c, cob, externo } = await R.emitida(E);
    R.sim.pagar(cred, externo);
    const semChave = { ...ENV, PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: undefined } as unknown as typeof ENV;
    const antes = R.sim.chamadas.length;
    assert.equal(await conciliarCobranca(R.deps({ env: semChave }), E.id, cob.id), "AGUARDANDO");
    assert.equal(R.sim.chamadas.length, antes, "sem credencial legível, nenhuma chamada");
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].sem_conclusao, true);
    await conciliarEmpresa(depoisDe(R, PRAZO_SEM_CONCLUSAO_MS + 60_000, { env: semChave }), E.id);
    const ev = await abertas(R.db, c.parcelas[0]);
    assert.equal(ev.length, 1);
    assert.match(ev[0], /^SEM_CONCLUSAO:\d{4}-/);
    assert.deepEqual(await recebimentos(R.db, c.pagamento), [], "nada baixa sem observar");
    assert.equal(await bloqueada(R, E, c.parcelas[0]), true);
  } finally {
    await R.fechar();
  }
});

test("166 r7 Astra achado 10: a 1.001ª evidência não some — marca MAIS_EVIDENCIAS; as que não couberam voltam depois da resolução", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-a10";
    const { E } = await R.empresa(cred);
    const { c, cob } = await R.emitida(E);
    const linha = async () => (await R.db.query(`SELECT * FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [cob.id])).rows[0] as never;
    const fatos = Array.from({ length: EVIDENCIAS_MAX + 1 }, (_, i) => `AVISO:evt_a10_${i}`);
    assert.equal(await R.transacao(async (tx) => avisarPendencia(tx, await linha(), fatos)), true);
    let ev = await abertas(R.db, c.parcelas[0]);
    assert.equal(ev.length, EVIDENCIAS_MAX);
    assert.equal(ev[EVIDENCIAS_MAX - 1], MAIS_EVIDENCIAS, "a última vaga é a marca");
    assert.deepEqual(ev.slice(0, -1), fatos.slice(0, EVIDENCIAS_MAX - 1));
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR");
    // Cheia e marcada: fato novo ainda conta como novo (a cobrança fica a conferir), sem gravar além do teto.
    assert.equal(await R.transacao(async (tx) => avisarPendencia(tx, await linha(), ["AVISO:evt_a10_outro"])), true);
    assert.equal((await abertas(R.db, c.parcelas[0])).length, EVIDENCIAS_MAX);
    await resolver(R.db, c.parcelas[0], E.gestor);
    // Resolvida: as que não couberam (a 1.000ª, a 1.001ª e a outra) não estão em linha nenhuma: voltam como novas.
    assert.equal(await R.transacao(async (tx) => avisarPendencia(tx, await linha(), [...fatos, "AVISO:evt_a10_outro"])), true);
    ev = await abertas(R.db, c.parcelas[0]);
    assert.deepEqual(ev, [...fatos.slice(EVIDENCIAS_MAX - 1), "AVISO:evt_a10_outro"]);
    // Evidência longa: nunca truncada sem rastro (prefixo + hash do texto inteiro).
    const longa = `X:${"a".repeat(300)}`;
    await R.transacao(async (tx) => avisarPendencia(tx, await linha(), [longa, `${longa}b`]));
    const longas = (await abertas(R.db, c.parcelas[0])).filter((e) => e.startsWith("X:"));
    assert.equal(longas.length, 2, "duas longas diferentes continuam duas");
    assert.ok(longas.every((e) => e.length <= 200 && /#[0-9a-f]{32}$/.test(e)));
  } finally {
    await R.fechar();
  }
});
