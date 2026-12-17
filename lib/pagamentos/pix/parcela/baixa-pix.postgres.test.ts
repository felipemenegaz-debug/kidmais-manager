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
const { conciliarCobranca, conciliarEmpresa, processarEventosPendentes, cicloPixParcelas, LIMITE_BUSCAS_INCERTA, PRAZO_AUSENCIA_CONFIRMADA_MS, LIMITE_INCONCLUSIVAS, AVISO_TENTATIVAS_MAX } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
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
  return (await db.query<{ id: string; estado: string; id_externo: string | null; cancelar: boolean; valor_centavos: string; vencimento: string; taxa_centavos: number | null; recebimento_id: string | null; tentativas: number; copia_e_cola: string | null }>(
    `SELECT id::text, estado, id_externo, cancelar, valor_centavos::text, vencimento::text, taxa_centavos::int AS taxa_centavos, recebimento_id::text, tentativas, copia_e_cola
       FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
async function conferir(db: Client, parcela: string) {
  return (await db.query<{ motivo: string; operacao: string; estado: string }>(
    `SELECT motivo, operacao, estado FROM pix_a_conferir WHERE parcela_id = $1::uuid ORDER BY criado_em, motivo, operacao`, [parcela])).rows;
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
    const corpo = (id: string, tipo: string, pagamento: string | null) => ({ id, event: tipo, payment: pagamento ? { id: pagamento, customer: "cus_x", cpfCnpj: CPF, value: 1 } : undefined });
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

    // --- devolução parcial depois da baixa: uma pendência por cobrança, chave constante (r5 achado 5): nem resolvida, nem
    //     uma devolução nova, abre outra (a Gestão confere o valor no Asaas).
    const devolucoes = async () => (await conferir(db, c1.parcelas[0])).filter((x) => x.motivo === "DEVOLUCAO_APOS_BAIXA").map((x) => [x.operacao, x.estado]);
    const resolver = () => db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid WHERE cobranca_id = $1::uuid AND estado = 'ABERTO'`, [cob1.id, A.gestor]);
    sim.estornar("cred-a", cob1.id_externo!, 30);
    await conciliarCobranca(deps(), A.id, cob1.id);
    sim.estornar("cred-a", cob1.id_externo!, 20);
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [["", "ABERTO"]], "uma por cobrança");
    await resolver();
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [["", "RESOLVIDO"]], "resolvida não reabre, nem com a segunda devolução");
    sim.estornar("cred-a", cob1.id_externo!, 50);
    await conciliarCobranca(deps(), A.id, cob1.id);
    assert.deepEqual(await devolucoes(), [["", "RESOLVIDO"]], "nem com a devolução total (status REFUNDED)");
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
    assert.deepEqual((await conferir(db, c2.parcelas[0])).map((x) => x.motivo), ["SALDO_DIVERGENTE"]);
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
    assert.deepEqual((await conferir(db, c3.parcelas[0])).map((x) => x.motivo), ["PARCELA_INELEGIVEL"]);
    assert.equal((await recebimentos(db, c3.pagamento)).length, 1);

    // --- valor divergente, em dinheiro, não-Pix, disputa: cada um a conferir, nenhuma baixa.
    for (const [rotulo, pagar, motivo] of [
      ["divergente", { valor: 99.99 }, "VALOR_DIVERGENTE"],
      ["dinheiro", { status: "RECEIVED_IN_CASH" }, "RECEBIDO_EM_DINHEIRO"],
      ["boleto", { billingType: "BOLETO" }, "NAO_E_PIX"],
    ] as const) {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      const cob = (await cobrancas(db, c.parcelas[0]))[0];
      sim.pagar("cred-a", cob.id_externo!, pagar);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR", rotulo);
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), [motivo], rotulo);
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
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), ["DEVOLUCAO_OU_DISPUTA"]);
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
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO", "ligada e ainda não paga");
      [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(cob.estado, "ATIVA");
      assert.ok(cob.id_externo && cob.copia_e_cola);
      assert.equal(postsDeCobranca(sim), antesPost + 1);
      assert.equal(ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0])).reutilizada, true);
    }
    // Tempo esgotado e 5xx no POST também ficam INCERTA; busca sempre vazia → conferir depois do limite.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("ERRO_5XX", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      // A criação conta como a 1ª tentativa: LIMITE_BUSCAS_INCERTA - 1 buscas vazias aguardam; a seguinte vai a conferir.
      for (let i = 1; i < LIMITE_BUSCAS_INCERTA; i += 1) {
        sim.proxima("BUSCA_VAZIA");
        assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO");
      }
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), ["CRIACAO_INCERTA"]);
      const c2b = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("TEMPO_ESGOTADO", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c2b.parcelas[0]);
      assert.equal((await cobrancas(db, c2b.parcelas[0]))[0].estado, "INCERTA");
    }
    // Várias cobranças com a mesma referência: conferir cada uma, nenhuma baixa.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST" });
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      const itens = await conferir(db, c.parcelas[0]);
      assert.equal(itens.length, 2, JSON.stringify(itens));
      assert.ok(itens.every((x) => x.motivo === "VARIAS_COBRANCAS"));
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
      await processarEventosPendentes(deps(), A.id);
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
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), ["PARCELA_INELEGIVEL"]);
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

    // --- crédito tardio fora do conjunto aberto (CONFERIR, CANCELADA, EXPIRADA, FALHOU): item próprio, nunca baixa; bloqueio
    //     do QR estático e da nova emissão só cai com os itens resolvidos E a cobrança comprovadamente não pagável.
    const encerrada = async (id: string) => (await db.query<{ e: string | null }>(`SELECT encerrada_no_provedor_em::text AS e FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [id])).rows[0].e;
    const resolverItens = (parcela: string, gestor: string) => db.query(
      `UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_por = $2::uuid, resolvido_em = clock_timestamp() WHERE parcela_id = $1::uuid AND estado = 'ABERTO'`, [parcela, gestor]);
    const estadoEvento = async (empresa: string, evento: string) => (await db.query<{ estado: string }>(
      `SELECT estado FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND evento_id = $2`, [empresa, evento])).rows[0].estado;
    /** Criação incerta que estoura o limite de buscas (a cobrança existe no provedor, mas a busca nunca a viu): CONFERIR sem id. */
    const incertaParaConferir = async (empresa: Empresa, cred: string) => {
      const c = await contrato(db, empresa, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), empresa.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      for (let i = 1; i < LIMITE_BUSCAS_INCERTA; i += 1) {
        sim.proxima("BUSCA_VAZIA");
        assert.equal(await conciliarCobranca(deps(), empresa.id, cob.id), "AGUARDANDO");
      }
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), empresa.id, cob.id), "CONFERIR");
      const pay = sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
      assert.equal(pay.status, "PENDING", "a cobrança existe e é pagável no provedor");
      return { c, cob, pay };
    };
    // Caso 1 (com aviso): CONFERIR sem id, item resolvido pela Gestão, família paga depois.
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      assert.equal(await encerrada(cob.id), null);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "item resolvido, mas a cobrança ainda é pagável: segue bloqueada");
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      sim.pagar("cred-a", pay.id);
      const evt = `evt_tardio_${pay.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", pay.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      // Provedor fora: o aviso fica PENDENTE (não some como PROCESSADO).
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments\// });
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PENDENTE");
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PENDENTE", "busca pela referência fora: segue PENDENTE");
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.operacao, x.estado]),
        [["CRIACAO_INCERTA", "", "RESOLVIDO"], ["CREDITO_TARDIO", pay.id, "ABERTO"]], "novo item ABERTO mesmo com o anterior resolvido");
      assert.equal((await db.query(`SELECT valor_centavos FROM pix_a_conferir WHERE parcela_id = $1::uuid AND motivo = 'CREDITO_TARDIO'`, [c.parcelas[0]])).rows[0].valor_centavos, "10000");
      assert.deepEqual(await recebimentos(db, c.pagamento), [], "nunca baixa a partir de CONFERIR");
      assert.equal(await statusParcela(db, c.parcelas[0]), "PENDENTE");
      assert.ok(await encerrada(cob.id), "paga no provedor: não é mais pagável");
      // Repetição (aviso novo e conferência): um item só.
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`${evt}_2`, "PAYMENT_RECEIVED", pay.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await conciliarEmpresa(deps(), A.id);
      await conciliarEmpresa(deps(), A.id);
      assert.equal((await conferir(db, c.parcelas[0])).filter((x) => x.motivo === "CREDITO_TARDIO").length, 1);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "item de crédito aberto segura o bloqueio");
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "resolvido e não pagável: libera");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
    }
    // Caso 2 (sem aviso, só a conferência periódica): várias cobranças com a mesma referência; uma é paga depois.
    {
      const c = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      sim.proxima("DUPLICAR", { metodo: "POST" });
      sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      await emitirPixDaParcela(deps(), A.id, c.parcelas[0]);
      const [cob] = await cobrancas(db, c.parcelas[0]);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      const [p1, p2] = sim.pagamentos("cred-a").filter((p) => p.externalReference === cob.id);
      assert.equal(await encerrada(cob.id), null, "VARIAS_COBRANCAS: ainda pagável");
      await resolverItens(c.parcelas[0], A.gestor);
      sim.pagar("cred-a", p1.id);
      // Provedor fora na conferência: nada muda, segue bloqueada.
      sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "INDISPONIVEL");
      assert.equal(await encerrada(cob.id), null);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      await conciliarEmpresa(deps(), A.id);
      await conciliarEmpresa(deps(), A.id);
      const itens = await conferir(db, c.parcelas[0]);
      assert.deepEqual(itens.filter((x) => x.motivo === "CREDITO_TARDIO").map((x) => [x.operacao, x.estado]), [[p1.id, "ABERTO"]], "um item só pela operação paga");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === p2.id)!.deleted, true, "a outra, pendente, foi excluída no provedor");
      assert.ok(await encerrada(cob.id));
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
    }
    // Caso 3: a Gestão resolve o item com a cobrança ainda pagável; só sai do bloqueio depois da exclusão no provedor.
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      await resolverItens(c.parcelas[0], A.gestor);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      sim.proxima("ERRO_5XX", { metodo: "DELETE" });
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO");
      assert.equal(await encerrada(cob.id), null, "exclusão falhou: segue pagável e bloqueada");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false);
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      await conciliarEmpresa(deps(), A.id);
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, true, "excluída no provedor");
      assert.ok(await encerrada(cob.id));
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "caminho de volta: a parcela pode ter Pix de novo");
      assert.equal(ok(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE)).valorCentavos, 10000);
      const nova = ok(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]));
      assert.equal(nova.reutilizada, false);
      assert.equal((await conferir(db, c.parcelas[0])).filter((x) => x.motivo === "CREDITO_TARDIO").length, 0);
      // Aviso tardio de uma cobrança CANCELADA paga por engano (o provedor aceitou antes do cancelamento chegar): item, não baixa.
      const [, ativa] = await cobrancas(db, c.parcelas[0]);
      await db.query(`SELECT kidmais166_invalidar($1::uuid, $2::uuid, $3)`, [c.pagamento, c.parcelas[0], "TESTE_TARDIO"]);
      await conciliarCobranca(deps(), A.id, ativa.id);
      assert.equal((await cobrancas(db, c.parcelas[0]))[1].estado, "CANCELADA");
      const pAtiva = sim.pagamentos("cred-a").find((p) => p.id === ativa.id_externo)!;
      pAtiva.deleted = false;
      sim.pagar("cred-a", pAtiva.id);
      for (const n of [1, 2]) {
        assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`evt_cancelada_${n}_${pAtiva.id}`, "PAYMENT_RECEIVED", pAtiva.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
        await processarEventosPendentes(deps(), A.id);
      }
      assert.deepEqual((await conferir(db, c.parcelas[0])).filter((x) => x.motivo === "CREDITO_TARDIO").map((x) => [x.operacao, x.estado]), [[pAtiva.id, "ABERTO"]]);
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
    }
    // Credencial: desconectar com CONFERIR ainda pagável não apaga a credencial; só depois da exclusão no provedor.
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
      assert.equal(sim.pagamentos("cred-c").find((p) => p.id === pay.id)!.deleted, true);
      assert.ok(await encerrada(cob.id));
      assert.equal(await credC(), null, "drenada de verdade: credencial apagada");
    }

    // Aviso com o id sempre reconsulta, mesmo com a cobrança já encerrada por ausência; busca vazia só libera depois do prazo.
    const depoisDoPrazo = () => deps({ agora: () => new Date(Date.now() + PRAZO_AUSENCIA_CONFIRMADA_MS + 60_000) });
    const idExterno = async (id: string) => (await db.query<{ i: string | null }>(`SELECT id_externo AS i FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [id])).rows[0].i;
    // Busca sempre vazia + aviso com id + crédito.
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      await resolverItens(c.parcelas[0], A.gestor);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO", "busca vazia antes do prazo não prova ausência");
      assert.equal(await encerrada(cob.id), null);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true);
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(depoisDoPrazo(), A.id, cob.id), "SEM_ACAO");
      assert.ok(await encerrada(cob.id), "depois do prazo a ausência conta");
      await db.query("SAVEPOINT encerrada");
      await assert.rejects(db.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = encerrada_no_provedor_em - interval '1 day' WHERE id = $1::uuid`, [cob.id]), /imutável/);
      await db.query("ROLLBACK TO SAVEPOINT encerrada");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false, "caminho de saída");
      sim.pagar("cred-a", pay.id);
      for (const n of [1, 2]) {
        sim.proxima("BUSCA_VAZIA");
        const evt = `evt_vazia_${n}_${pay.id}`;
        assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", pay.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
        await processarEventosPendentes(deps(), A.id);
        assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      }
      assert.deepEqual((await conferir(db, c.parcelas[0])).filter((x) => x.motivo === "CREDITO_TARDIO").map((x) => [x.operacao, x.estado]), [[pay.id, "ABERTO"]], "um item por operação, mesmo repetido");
      assert.deepEqual(await recebimentos(db, c.pagamento), []);
      assert.equal(await idExterno(cob.id), pay.id, "o id do aviso fica gravado");
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "item aberto bloqueia de novo");
    }
    // O mesmo com a cobrança ainda pendente: a exclusão falha, a cobrança reabre e a parcela volta a ficar bloqueada.
    {
      const { c, cob, pay } = await incertaParaConferir(A, "cred-a");
      await resolverItens(c.parcelas[0], A.gestor);
      sim.proxima("BUSCA_VAZIA");
      await conciliarCobranca(depoisDoPrazo(), A.id, cob.id);
      assert.ok(await encerrada(cob.id));
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false);
      sim.proxima("BUSCA_VAZIA");
      sim.proxima("ERRO_5XX", { metodo: "DELETE" });
      const evt = `evt_pendente_${pay.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_OVERDUE", pay.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await encerrada(cob.id), null, "reaberta");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "CONFERIR");
      assert.equal(await idExterno(cob.id), pay.id);
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), true, "volta a bloquear");
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c.contrato, c.parcelas[0], HOJE), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
      assert.deepEqual(await emitirPixDaParcela(deps(), A.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, false);
      // Repetição do aviso (e conferência): a exclusão passa, a ausência agora é definitiva pelo id.
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(`${evt}_2`, "PAYMENT_OVERDUE", pay.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.equal(await estadoEvento(A.id, `${evt}_2`), "PROCESSADO");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === pay.id)!.deleted, true);
      assert.ok(await encerrada(cob.id));
      assert.equal(await parcelaComPixEmAndamento(executor(db), A.id, c.parcelas[0]), false);
      assert.equal((await conferir(db, c.parcelas[0])).filter((x) => x.motivo === "CREDITO_TARDIO").length, 0);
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
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), ["VENCIMENTO_ALTERADO"]);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], "saldo igual, mas o vencimento mudou: nada de baixa");
      assert.equal(await statusParcela(db, c.parcelas[0]), "PENDENTE");
      // Sem a invalidação (ATIVA): a revalidação sob trava recusa do mesmo jeito.
      const c1v = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(deps(), A.id, c1v.parcelas[0]));
      const [cob1v] = await cobrancas(db, c1v.parcelas[0]);
      await mudarVencimento(c1v.parcelas[0], somarDias(FUTURO, 6));
      sim.pagar("cred-a", cob1v.id_externo!);
      assert.equal(await conciliarCobranca(deps(), A.id, cob1v.id), "CONFERIR");
      assert.deepEqual((await conferir(db, c1v.parcelas[0])).map((x) => x.motivo), ["VENCIMENTO_ALTERADO"]);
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

    // --- segundo crédito com a mesma referência (cobrança duplicada no provedor), depois da baixa e com a cobrança aberta:
    //     item CREDITO_TARDIO pelo id do aviso (mesmo com a busca vazia) e pela busca da referência nas baixadas (r2 P1-2).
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
      // Pelo id do aviso, com a busca pela referência vazia.
      const { c, cob, p1, p2 } = await duplicada();
      sim.pagar("cred-a", p1.id);
      sim.pagar("cred-a", p2.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "BAIXADA");
      sim.proxima("BUSCA_VAZIA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id, { pagamentoId: p2.id, tipo: "PAYMENT_RECEIVED", eventoId: "evt" }), "CONFERIR");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["CREDITO_TARDIO", p2.id]]);
      // O caminho completo do aviso (id que não é o ligado: a referência diz qual é) termina PROCESSADO, sem item repetido.
      const evt = `evt_segundo_${p2.id}`;
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoA.codigoWebhook, conexaoA.tokenWebhook, corpo(evt, "PAYMENT_RECEIVED", p2.id)), conexaoA.codigoWebhook, webhookDeps)).status, 200);
      await processarEventosPendentes(deps(), A.id);
      assert.equal(await estadoEvento(A.id, evt), "PROCESSADO");
      assert.equal((await conferir(db, c.parcelas[0])).length, 1);
      assert.equal((await recebimentos(db, c.pagamento)).length, 1, "um recebimento só");
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "PAGA");
    }
    {
      // Sem aviso: a conferência das baixadas busca a referência.
      const { c, cob, p1, p2 } = await duplicada();
      sim.pagar("cred-a", p1.id);
      sim.pagar("cred-a", p2.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "BAIXADA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["CREDITO_TARDIO", p2.id]]);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR");
      assert.equal((await conferir(db, c.parcelas[0])).length, 1, "um item por operação");
      assert.equal((await recebimentos(db, c.pagamento)).length, 1);
    }
    {
      // Duplicada ainda pendente depois da baixa: excluída no provedor, sem item.
      const { c, cob, p1, p2 } = await duplicada();
      sim.pagar("cred-a", p1.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "BAIXADA");
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "SEM_ACAO");
      assert.equal(sim.pagamentos("cred-a").find((p) => p.id === p2.id)!.deleted, true);
      assert.deepEqual(await conferir(db, c.parcelas[0]), []);
    }
    {
      // Cobrança ainda ATIVA e o aviso de crédito da outra: item, e a ligada segue aguardando (nunca baixa pela outra).
      const { c, cob, p2 } = await duplicada();
      sim.pagar("cred-a", p2.id);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id, { pagamentoId: p2.id, tipo: "PAYMENT_RECEIVED", eventoId: "evt" }), "AGUARDANDO");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["CREDITO_TARDIO", p2.id]]);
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

    // --- drenagem: aviso de devolução PENDENTE (provedor fora) segura a credencial; tratado, libera; esgotado vira
    //     pendência da Gestão e também libera (r2 P1-5).
    const fora = deps({ fetch: async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }) });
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
      const { E, conexao, c, evt } = await baixadaEDesconectada("cred-e");
      await conciliarEmpresa(fora, E.id);
      assert.equal(await estadoEvento(E.id, evt), "PENDENTE");
      assert.ok(await credencialDe(conexao.conexaoId), "aviso PENDENTE segura a credencial");
      await db.query("SAVEPOINT aviso_pendente");
      await assert.rejects(db.query(`UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = now() WHERE id = $1::uuid`, [conexao.conexaoId]));
      await db.query("ROLLBACK TO SAVEPOINT aviso_pendente");
      await conciliarEmpresa(deps(), E.id);
      assert.equal(await estadoEvento(E.id, evt), "PROCESSADO");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => x.motivo), ["DEVOLUCAO_APOS_BAIXA"]);
      assert.equal(await credencialDe(conexao.conexaoId), null, "tratado o aviso, a credencial é apagada");
      assert.equal((await receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(`${evt}_tarde`, "PAYMENT_REFUNDED", "pay_x")), conexao.codigoWebhook, webhookDeps)).status, 404);
    }
    {
      const { E, conexao, c, evt } = await baixadaEDesconectada("cred-g");
      await db.query(`UPDATE pix_provedor_eventos SET tentativas = $3, recebido_em = clock_timestamp() - interval '25 hours' WHERE empresa_id = $1::uuid AND evento_id = $2`,
        [E.id, evt, AVISO_TENTATIVAS_MAX]);
      await conciliarEmpresa(fora, E.id);
      assert.equal(await estadoEvento(E.id, evt), "ESGOTADO");
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.estado]), [["AVISO_SEM_CONCLUSAO", "ABERTO"]], "pendência da Gestão");
      assert.equal(await credencialDe(conexao.conexaoId), null, "a credencial não fica presa para sempre");
    }

    // --- dados do crédito inconclusivos: sem tarifa nem data inventadas; reconsulta e, no limite, a conferir (r2 P2-7).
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
      for (let i = 1; i < LIMITE_INCONCLUSIVAS; i += 1) assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "AGUARDANDO", rotulo);
      assert.deepEqual(await recebimentos(db, c.pagamento), [], rotulo);
      assert.equal((await cobrancas(db, c.parcelas[0]))[0].estado, "ATIVA", rotulo);
      assert.equal(await conciliarCobranca(deps(), A.id, cob.id), "CONFERIR", rotulo);
      assert.deepEqual((await conferir(db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["DADOS_INCONCLUSIVOS", cob.id_externo]], rotulo);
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
      assert.equal((await receberWebhookPix(pedidoWebhook(conexaoB.codigoWebhook, conexaoB.tokenWebhook, corpo("evt_tarde", "PAYMENT_RECEIVED", paga.id_externo)), conexaoB.codigoWebhook, webhookDeps)).status, 404, "rota removida com a credencial");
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
    assert.equal(resultado, "CONFERIR", String(resultado));
    const recs = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pagamento_recebimentos WHERE pagamento_id = $1::uuid`, [c.pagamento]);
    assert.equal(recs.rows[0].n, 1, "uma baixa só");
    const itens = await db.query<{ motivo: string }>(`SELECT motivo FROM pix_a_conferir WHERE cobranca_id = $1::uuid`, [cob.id]);
    assert.deepEqual(itens.rows.map((x) => x.motivo), ["PARCELA_INELEGIVEL"]);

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
  const corpo = (id: string, tipo: string, pagamento: string | null) => ({ id, event: tipo, payment: pagamento ? { id: pagamento, customer: "cus_x", value: 1 } : undefined });
  const avisar = async (conexao: { codigoWebhook: string; tokenWebhook: string }, id: string, tipo: string, pagamento: string | null, wd: typeof webhookDeps = webhookDeps) =>
    receberWebhookPix(pedidoWebhook(conexao.codigoWebhook, conexao.tokenWebhook, corpo(id, tipo, pagamento)), conexao.codigoWebhook, wd);
  const eventos = async (empresa: string, evento: string) => (await db.query<{ estado: string; conexao: string; tentativas: number }>(
    `SELECT estado, conexao_id::text AS conexao, tentativas FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND evento_id = $2 ORDER BY recebido_em, id`, [empresa, evento])).rows;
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
    await processarEventosPendentes(R.deps(), E.id);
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
    assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.estado]), [["DEVOLUCAO_APOS_BAIXA", "ABERTO"]], "devolução registrada pelo aviso da versão que drena");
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
    let relogio = 0;
    const lento = async (url: string, init: RequestInit) => {
      if (url.includes("pay_lento")) { relogio += 20_000; return new Response("{}", { status: 503, headers: { "content-type": "application/json" } }); }
      return R.sim.fetch(url, init as never);
    };
    const depsLento = R.deps({ fetch: lento as never, relogioMs: () => relogio });
    for (let rodada = 0; rodada < 3; rodada += 1) await conciliarEmpresa(depsLento, E.id);
    assert.equal((await cobrancas(R.db, semAviso.c.parcelas[0]))[0].estado, "PAGA", "crédito sem aviso baixa apesar dos avisos lentos");
    assert.deepEqual((await conferir(R.db, paga.c.parcelas[0])).map((x) => x.motivo), ["DEVOLUCAO_APOS_BAIXA"], "devolução da baixada é vista");
    const tentados = (await R.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND tentativas > 0`, [E.id])).rows[0].n;
    assert.ok(tentados >= 3, `a fila de avisos também anda (${tentados})`);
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
      ["divergente", (id) => R.sim.pagar(cred, id, { valor: 99.99 }), "VALOR_DIVERGENTE"],
      ["dinheiro", (id) => R.sim.pagar(cred, id, { status: "RECEIVED_IN_CASH" }), "RECEBIDO_EM_DINHEIRO"],
      ["boleto", (id) => R.sim.pagar(cred, id, { billingType: "BOLETO" }), "NAO_E_PIX"],
      ["disputa", (id) => { R.sim.pagar(cred, id); R.sim.disputar(cred, id); }, "DEVOLUCAO_OU_DISPUTA"],
      ["devolvida antes da baixa", (id) => { R.sim.pagar(cred, id); R.sim.estornar(cred, id, 30); }, "DEVOLUCAO_OU_DISPUTA"],
    ];
    for (const [rotulo, mexer, motivo] of casos) {
      const { c, cob, externo } = await R.emitida(E);
      mexer(externo);
      await R.avisar(conexao, `evt_a_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [[motivo, externo]], rotulo);
      await R.avisar(conexao, `evt_b_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.equal((await conferir(R.db, c.parcelas[0])).length, 1, `${rotulo}: segundo aviso do mesmo crédito`);
      await R.db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid WHERE cobranca_id = $1::uuid`, [cob.id, E.gestor]);
      await R.avisar(conexao, `evt_c_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.estado]), [[motivo, "RESOLVIDO"]], `${rotulo}: depois de resolvida, nada novo`);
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
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["PARCELA_INELEGIVEL", externo]]);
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
      assert.deepEqual((await R.eventos(E.id, evt)).map((e) => [e.estado, e.tentativas]), [["DESCARTADO", 1]], "descartado na 1ª tentativa");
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
      assert.equal(await conciliarCobranca(R.deps({ agora: em(1) }), E.id, cob.id), "AGUARDANDO", "00:30 do dia seguinte, QR ainda válido");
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
    assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.estado]), [["DEVOLUCAO_APOS_BAIXA", "ABERTO"]], "um item de devolução");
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
        `INSERT INTO parcela_cobrancas_pix (empresa_id, conexao_id, pagamento_id, plano_id, parcela_id, numero_parcela, valor_centavos, vencimento, parcela_vencimento, tentativas)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1, 10000, $6::date, $6::date, 1)`, [E.id, conexao.conexaoId, c.pagamento, c.plano, c.parcelas[0], FUTURO]);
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

test("166 r6 achados 3 e 4: reconectada a mesma conta, o ciclo vê a devolução e o aviso esgotado pela rota nova vira pendência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const drenada = async (cred: string) => {
      const { E } = await R.empresa(cred);
      const x = await R.emitida(E);
      R.sim.pagar(cred, x.externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, x.cob.id), "BAIXADA");
      await desconectarProvedorPix(R.deps(), E.sessao as never, E.id, { requestId: randomUUID() });
      await conciliarEmpresa(R.deps(), E.id);
      const nova = await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
      return { E, nova, ...x };
    };
    {
      // Achado 3: devolução sem aviso nenhum; só o ciclo, com a credencial da versão reconectada.
      const { E, c, externo } = await drenada("cred-r6-3");
      R.sim.estornar("cred-r6-3", externo, 100);
      await conciliarEmpresa(R.deps(), E.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["DEVOLUCAO_APOS_BAIXA", ""]]);
    }
    {
      // Achado 4: aviso da cobrança da versão antiga chega pela rota nova e esgota: pendência AVISO_SEM_CONCLUSAO.
      const { E, nova, c, cob, externo } = await drenada("cred-r6-4");
      const evt = `evt_r6_4_${cob.id}`;
      assert.equal((await R.avisar(nova, evt, "PAYMENT_REFUNDED", externo)).status, 200);
      await R.db.query(`UPDATE pix_provedor_eventos SET tentativas = $3, recebido_em = clock_timestamp() - interval '25 hours' WHERE empresa_id = $1::uuid AND evento_id = $2`,
        [E.id, evt, AVISO_TENTATIVAS_MAX]);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["ESGOTADO"]);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.estado]), [["AVISO_SEM_CONCLUSAO", "ABERTO"]]);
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
      // Achado 5: criação incerta, a achada pela referência está PENDING com outro valor; paga depois = CREDITO_TARDIO.
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      assert.equal((await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0])).ok, false);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      const externo = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!.id;
      vivo(externo).value = 99;
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR");
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["COBRANCA_DIVERGENTE", externo]]);
      R.sim.pagar(cred, externo);
      await R.avisar(conexao, `evt_r6_5_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]),
        [["COBRANCA_DIVERGENTE", externo], ["CREDITO_TARDIO", externo]], "o crédito que veio depois aparece");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    }
    for (const [rotulo, mexer] of [["valor", (p: Record<string, unknown>) => { p.value = 99; }], ["forma", (p: Record<string, unknown>) => { p.billingType = "BOLETO"; }]] as const) {
      // Achado 6: alterada no provedor com o QR aberto: nada de reaproveitar; conferência e exclusão no provedor.
      const { c, cob, externo } = await R.emitida(E);
      mexer(vivo(externo));
      assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "CONFERIR", rotulo);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => x.motivo), ["COBRANCA_DIVERGENTE"], rotulo);
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" }, `${rotulo}: sem reaproveitar`);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal(vivo(externo).deleted, true, `${rotulo}: excluída no provedor`);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r6 S1: devolução/disputa depois da baixa por qualquer sinal, uma aberta por cobrança", { skip: !opt(), timeout: 300_000 }, async () => {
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
    const devolucoes = async (parcela: string) => (await conferir(R.db, parcela)).filter((x) => x.motivo === "DEVOLUCAO_APOS_BAIXA").map((x) => [x.operacao, x.estado]);
    {
      // Status REFUNDED com a lista de devoluções vazia.
      const { c, cob, externo } = await baixada();
      (R.sim.pagamentos(cred).find((p) => p.id === externo)! as unknown as Record<string, unknown>).status = "REFUNDED";
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await devolucoes(c.parcelas[0]), [["", "ABERTO"]]);
      // r5 achado 5: a chave é constante; outro status e a lista com devolução não abrem uma segunda.
      (R.sim.pagamentos(cred).find((p) => p.id === externo)! as unknown as Record<string, unknown>).status = "CHARGEBACK_REQUESTED";
      await conciliarCobranca(R.deps(), E.id, cob.id);
      R.sim.estornar(cred, externo, 10);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await devolucoes(c.parcelas[0]), [["", "ABERTO"]]);
    }
    {
      // Aviso de devolução que a consulta ainda não mostra: abre assim mesmo (confira no Asaas); repetido não duplica.
      const { c, cob, externo } = await baixada();
      await R.avisar(conexao, `evt_r6_s1_${cob.id}`, "PAYMENT_REFUNDED", externo);
      await R.avisar(conexao, `evt_r6_s1b_${cob.id}`, "PAYMENT_CHARGEBACK_REQUESTED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await devolucoes(c.parcelas[0]), [["", "ABERTO"]]);
      // Aviso de crédito comum não abre nada.
      const outra = await baixada();
      await R.avisar(conexao, `evt_r6_s1c_${outra.cob.id}`, "PAYMENT_RECEIVED", outra.externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await devolucoes(outra.c.parcelas[0]), []);
    }
    {
      // Disputa: o status muda; resolvida, a mudança de status NÃO abre outra (r5 achado 5: chave constante).
      const { c, cob, externo } = await baixada();
      R.sim.disputar(cred, externo);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      await R.db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolvido_em = clock_timestamp(), resolvido_por = $2::uuid WHERE cobranca_id = $1::uuid`, [cob.id, E.gestor]);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await devolucoes(c.parcelas[0]), [["", "RESOLVIDO"]], "mesma situação não reabre");
      (R.sim.pagamentos(cred).find((p) => p.id === externo)! as unknown as Record<string, unknown>).status = "CHARGEBACK_DISPUTE";
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.deepEqual(await devolucoes(c.parcelas[0]), [["", "RESOLVIDO"]], "outra situação também não reabre");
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
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["PENDENTE"], "chave revogada e nenhuma outra: pendente");
      R.sim.ligarChave("cred-r7-3-nova", velhaCred);
      await conectarProvedorPix(R.deps(), E.sessao as never, E.id, { credencial: "cred-r7-3-nova", provedor: "FALSO" }, { requestId: randomUUID() });
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => [l.conexao, l.estado]), [[conexao.conexaoId, "PROCESSADO"]]);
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

test("166 r8 achado 1: aviso de devolução ou disputa como 1º aviso da ATIVA nunca baixa (consulta RECEIVED, lista vazia), em qualquer ordem e na INCERTA", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-1";
    const { E, conexao } = await R.empresa(cred);
    for (const tipo of ["PAYMENT_REFUNDED", "PAYMENT_CHARGEBACK_REQUESTED"]) {
      // Só o aviso de devolução, pela rota real; a consulta ainda mostra RECEIVED e /refunds vazio.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      await R.avisar(conexao, `evt_r8_1_${cob.id}`, tipo, externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CONFERIR", tipo);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["DEVOLUCAO_OU_DISPUTA", externo]], tipo);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], `${tipo}: sem baixa`);
    }
    {
      // Os dois avisos, devolução primeiro: a cobrança vai a conferir e o crédito depois não baixa nem duplica.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      await R.avisar(conexao, `evt_r8_1d_${cob.id}`, "PAYMENT_REFUNDED", externo);
      await R.avisar(conexao, `evt_r8_1r_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => x.motivo), ["DEVOLUCAO_OU_DISPUTA"]);
    }
    {
      // Crédito primeiro (baixa legítima: ainda sem sinal) e devolução depois: o sinal vira DEVOLUCAO_APOS_BAIXA.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      await R.avisar(conexao, `evt_r8_1r2_${cob.id}`, "PAYMENT_RECEIVED", externo);
      await R.avisar(conexao, `evt_r8_1d2_${cob.id}`, "PAYMENT_REFUNDED", externo);
      await processarEventosPendentes(R.deps(), E.id);
      assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => x.motivo), ["DEVOLUCAO_APOS_BAIXA"]);
    }
    {
      // INCERTA (resposta do POST perdida): o aviso de devolução segue até a cobrança ligada; não baixa.
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
      await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      const pag = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
      R.sim.pagar(cred, pag.id);
      await conciliarCobranca(R.deps(), E.id, cob.id, { pagamentoId: pag.id, tipo: "PAYMENT_REFUNDED", eventoId: `evt_r8_1i_${cob.id}` });
      assert.deepEqual(await recebimentos(R.db, c.pagamento), [], "INCERTA: sem baixa");
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["DEVOLUCAO_OU_DISPUTA", pag.id]]);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r8 achado 2: baixada com status REFUNDED e a lista de devoluções fora — a pendência abre assim mesmo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-2";
    const { E } = await R.empresa(cred);
    const baixada = async () => {
      const x = await R.emitida(E);
      R.sim.pagar(cred, x.externo);
      assert.equal(await conciliarCobranca(R.deps(), E.id, x.cob.id), "BAIXADA");
      return x;
    };
    const devolucao = async (parcela: string) => (await conferir(R.db, parcela)).filter((x) => x.motivo === "DEVOLUCAO_APOS_BAIXA").length;
    // Lista de devoluções sempre fora (503); `tudoFora` derruba também a consulta do pagamento.
    const chamadasLista: string[] = [];
    const semLista = async (url: string, init: RequestInit) => {
      if (new URL(url).pathname.endsWith("/refunds")) { chamadasLista.push(url); return new Response("{}", { status: 503 }); }
      return R.sim.fetch(url, init as never);
    };
    const tudoFora = async (url: string, init: RequestInit) => new URL(url).pathname.startsWith("/v3/payments") ? new Response("{}", { status: 503 }) : R.sim.fetch(url, init as never);
    {
      const { c, cob, externo } = await baixada();
      mudar(R.sim, cred, externo, { status: "REFUNDED" });
      await conciliarCobranca(R.deps({ fetch: semLista as never }), E.id, cob.id);
      assert.equal(await devolucao(c.parcelas[0]), 1, "status basta sozinho");
      assert.equal(chamadasLista.length, 0, "com o status provando, a lista nem é pedida");
    }
    {
      // Aviso de devolução com a consulta RECEIVED e a lista fora: o tipo do aviso basta.
      const { c, cob, externo } = await baixada();
      await conciliarCobranca(R.deps({ fetch: semLista as never }), E.id, cob.id, { pagamentoId: externo, tipo: "PAYMENT_REFUNDED", eventoId: `evt_r8_2_${cob.id}` });
      assert.equal(await devolucao(c.parcelas[0]), 1, "aviso basta sozinho");
    }
    {
      // Aviso de disputa com o provedor inteiro fora: registra assim mesmo; o aviso segue pendente para as outras da referência.
      const { c, cob, externo } = await baixada();
      assert.equal(await conciliarCobranca(R.deps({ fetch: tudoFora as never }), E.id, cob.id, { pagamentoId: externo, tipo: "PAYMENT_CHARGEBACK_REQUESTED", eventoId: `evt_r8_2b_${cob.id}` }), "INDISPONIVEL");
      assert.equal(await devolucao(c.parcelas[0]), 1, "aviso basta sem consulta");
    }
    {
      // Sem sinal nenhum e a lista fora: espera (nada registrado), e a próxima vê a devolução.
      const { c, cob, externo } = await baixada();
      R.sim.estornar(cred, externo, 10);
      assert.equal(await conciliarCobranca(R.deps({ fetch: semLista as never }), E.id, cob.id), "INDISPONIVEL");
      assert.equal(await devolucao(c.parcelas[0]), 0);
      await conciliarCobranca(R.deps(), E.id, cob.id);
      assert.equal(await devolucao(c.parcelas[0]), 1);
    }
    {
      // r8 varredura: ATIVA com aviso de devolução e o provedor inteiro fora — a conferir, sem baixa, bloqueio mantido.
      const { c, cob, externo } = await R.emitida(E);
      R.sim.pagar(cred, externo);
      await conciliarCobranca(R.deps({ fetch: tudoFora as never }), E.id, cob.id, { pagamentoId: externo, tipo: "PAYMENT_REFUNDED", eventoId: `evt_r8_2c_${cob.id}` });
      assert.deepEqual([(await cobrancas(R.db, c.parcelas[0]))[0].estado, await recebimentos(R.db, c.pagamento)], ["CONFERIR", []]);
      const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      assert.deepEqual([r.ok, (r as { motivo?: string }).motivo], [false, "PIX_EM_CONFERENCIA"]);
    }
  } finally {
    await R.fechar();
  }
});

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
    // O gatilho da 166 recusa apagar a mais nova com trabalho em qualquer versão da conta.
    await R.db.query("BEGIN");
    await assert.rejects(R.db.query(
      `UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL, credencial_apagada_em = clock_timestamp() WHERE id = $1::uuid`,
      [v2.conexaoId]), /166: credencial só é apagada/);
    await R.db.query("ROLLBACK");
    // A V2 drena a cobrança da V1 (exclusão no provedor) e, sem trabalho na conta, a credencial dela sai.
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal((await cobrancas(R.db, c.parcelas[0])).find((x) => x.id === cob.id)!.estado, "CANCELADA");
    assert.equal(await credencialDe(v2.conexaoId), null, "drenada a conta, a credencial sai");
  } finally {
    await R.fechar();
  }
});

test("166 r8 achado 4: INCERTA com o pagamento do aviso RECEIVED na consulta direta e a busca vazia — liga e baixa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r8-4";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(cob.estado, "INCERTA");
    const pag = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
    R.sim.pagar(cred, pag.id);
    R.sim.proxima("BUSCA_VAZIA");
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id, { pagamentoId: pag.id, tipo: "PAYMENT_RECEIVED", eventoId: `evt_r8_4_${cob.id}` }), "BAIXADA");
    const [depois] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([depois.estado, depois.id_externo, depois.copia_e_cola], ["PAGA", pag.id, null], "ligada pelo id do aviso, sem QR");
    assert.equal((await recebimentos(R.db, c.pagamento)).length, 1);
    // Pagamento do aviso com outra referência nunca entra como candidato.
    const c2 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c2.parcelas[0]);
    const [cob2] = await cobrancas(R.db, c2.parcelas[0]);
    R.sim.proxima("BUSCA_VAZIA");
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob2.id, { pagamentoId: pag.id, tipo: "PAYMENT_RECEIVED", eventoId: `evt_r8_4b_${cob2.id}` }), "AGUARDANDO");
    assert.equal((await cobrancas(R.db, c2.parcelas[0]))[0].id_externo, null);
  } finally {
    await R.fechar();
  }
});

test("166 r8 achado 6: todo STATUS_CREDITO tem destino explícito em ATIVA, CANCELANDO, INCERTA, PAGA e fora do conjunto", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  const { CREDITO_NA_ABERTA, STATUS_CREDITO } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
  try {
    const cred = "cred-r8-6";
    const { E } = await R.empresa(cred);
    const disputa = ["REFUNDED", "REFUND_REQUESTED", "REFUND_IN_PROGRESS", "CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE", "AWAITING_CHARGEBACK_REVERSAL", "PARTIALLY_REFUNDED"];
    const todos = ["RECEIVED", "RECEIVED_IN_CASH", "DUNNING_RECEIVED", ...disputa];
    assert.deepEqual([...STATUS_CREDITO].sort(), [...todos].sort(), "o conjunto é o mapa");
    const naAberta = (s: string) => s === "RECEIVED" ? null : s === "RECEIVED_IN_CASH" ? "RECEBIDO_EM_DINHEIRO" : s === "DUNNING_RECEIVED" ? "NAO_E_PIX" : "DEVOLUCAO_OU_DISPUTA";
    for (const s of todos) assert.equal(CREDITO_NA_ABERTA.get(s), naAberta(s) ?? "CRITERIOS", s);
    const motivos = async (parcela: string) => (await conferir(R.db, parcela)).map((x) => x.motivo);
    for (const s of todos) {
      // ATIVA e CANCELANDO: o mapa; RECEIVED segue os critérios e baixa.
      for (const estado of ["ATIVA", "CANCELANDO"]) {
        const { c, cob, externo } = await R.emitida(E);
        if (estado === "CANCELANDO")
          await R.db.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true, motivo_cancelamento = 'SALDO_ALTERADO' WHERE id = $1::uuid`, [cob.id]);
        R.sim.pagar(cred, externo, { status: s });
        const r = await conciliarCobranca(R.deps(), E.id, cob.id);
        if (s === "RECEIVED") assert.equal(r, "BAIXADA", `${estado} ${s}`);
        else assert.deepEqual([r, await motivos(c.parcelas[0]), await recebimentos(R.db, c.pagamento)], ["CONFERIR", [naAberta(s)], []], `${estado} ${s}`);
      }
      {
        // INCERTA: liga pelo achado e segue o mesmo mapa (sem QR para quem já recebeu).
        const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
        R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
        await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
        const [cob] = await cobrancas(R.db, c.parcelas[0]);
        const pag = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
        R.sim.pagar(cred, pag.id, { status: s });
        const r = await conciliarCobranca(R.deps(), E.id, cob.id);
        assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].copia_e_cola, null, `INCERTA ${s}: sem QR`);
        if (s === "RECEIVED") assert.equal(r, "BAIXADA", `INCERTA ${s}`);
        else assert.deepEqual([r, await motivos(c.parcelas[0]), await recebimentos(R.db, c.pagamento)], ["CONFERIR", [naAberta(s)], []], `INCERTA ${s}`);
      }
      {
        // PAGA: RECEIVED sem devolução é quieto; todo o resto abre DEVOLUCAO_APOS_BAIXA.
        const { c, cob, externo } = await R.emitida(E);
        R.sim.pagar(cred, externo);
        assert.equal(await conciliarCobranca(R.deps(), E.id, cob.id), "BAIXADA");
        mudar(R.sim, cred, externo, { status: s });
        const r = await conciliarCobranca(R.deps(), E.id, cob.id);
        assert.deepEqual([r, await motivos(c.parcelas[0])], s === "RECEIVED" ? ["SEM_ACAO", []] : ["CONFERIR", ["DEVOLUCAO_APOS_BAIXA"]], `PAGA ${s}`);
      }
      {
        // Fora do conjunto (CANCELADA) com a duplicada da mesma referência recebida: crédito = CREDITO_TARDIO; disputa = devolução.
        R.sim.proxima("DUPLICAR", POST_COBRANCA);
        const { c, cob, externo } = await R.emitida(E);
        const dup = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id && p.id !== externo)!;
        await R.db.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true, motivo_cancelamento = 'SALDO_ALTERADO' WHERE id = $1::uuid`, [cob.id]);
        await conciliarCobranca(R.deps(), E.id, cob.id);
        assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "CANCELADA");
        mudar(R.sim, cred, dup.id, { deleted: false });
        R.sim.pagar(cred, dup.id, { status: s });
        const r = await conciliarCobranca(R.deps(), E.id, cob.id, { pagamentoId: dup.id, tipo: "PAYMENT_RECEIVED", eventoId: `evt_r8_6_${cob.id}` });
        const esperado = disputa.includes(s) ? ["DEVOLUCAO_OU_DISPUTA"] : ["CREDITO_TARDIO"];
        assert.deepEqual([r, (await conferir(R.db, c.parcelas[0])).filter((x) => x.operacao === dup.id).map((x) => x.motivo)], ["CONFERIR", esperado], `fora ${s}`);
      }
    }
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
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]), [["COBRANCA_DIVERGENTE", criada.id]]);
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

test("166 r8 achado 8: busca pela referência com páginas rápidas que somam mais que o prazo do item — VARIAS_COBRANCAS, não espera eterna", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const sim = criarSimuladorAsaas({ hoje: () => HOJE, paginaMax: 1 });
  const deps = (extra: Partial<Deps> = {}) => R.deps({ fetch: sim.fetch, ...extra });
  try {
    const cred = "cred-r8-8";
    await R.db.query("BEGIN");
    const E = await novaEmpresa(R.db);
    await R.db.query("COMMIT");
    await conectarProvedorPix(deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    for (let i = 0; i < 4; i += 1) sim.proxima("DUPLICAR", POST_COBRANCA);
    sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(cob.estado, "INCERTA");
    assert.equal(sim.pagamentos(cred).filter((p) => p.externalReference === cob.id).length, 5, "5 páginas de 1");
    // Cada página da busca leva 25 s (relógio injetado): 3 páginas já passam dos 60 s do item.
    let relogio = 0;
    const lento = async (url: string, init: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === "/v3/payments" && u.searchParams.has("externalReference")) relogio += 25_000;
      return sim.fetch(url, init as never);
    };
    await conciliarEmpresa(deps({ fetch: lento as never, relogioMs: () => relogio }), E.id, 1);
    const [depois] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(depois.estado, "CONFERIR", "destino definitivo da Gestão");
    assert.deepEqual((await conferir(R.db, c.parcelas[0])).map((x) => x.motivo), ["VARIAS_COBRANCAS"]);
    const r = await emitirPixDaParcela(deps(), E.id, c.parcelas[0]);
    assert.deepEqual([r.ok, (r as { motivo?: string }).motivo], [false, "PIX_EM_CONFERENCIA"], "bloqueio mantido");
    // Provedor fora na busca continua só espera.
    const c2 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(deps(), E.id, c2.parcelas[0]);
    const [cob2] = await cobrancas(R.db, c2.parcelas[0]);
    sim.proxima("ERRO_5XX", { metodo: "GET", caminho: /^\/payments$/ });
    assert.equal(await conciliarCobranca(deps(), E.id, cob2.id), "INDISPONIVEL");
    assert.equal((await cobrancas(R.db, c2.parcelas[0]))[0].estado, "INCERTA");
  } finally {
    await R.fechar();
  }
});

test("166 r8 varredura: cobrança que muda de estado no meio do aviso — o aviso fica pendente e o sinal de devolução é tratado pelo estado novo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal(2);
  const [db2] = R.extras;
  try {
    const cred = "cred-r8-v";
    const { E, conexao } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [cob] = await cobrancas(R.db, c.parcelas[0]);
    assert.equal(cob.estado, "INCERTA");
    const pag = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
    R.sim.pagar(cred, pag.id);
    // Durante a busca pela referência, outra rodada leva a cobrança a conferir (CRIACAO_INCERTA).
    let tomou = false;
    const tomar = async (url: string, init: RequestInit) => {
      const u = new URL(url);
      if (!tomou && u.pathname === "/v3/payments" && u.searchParams.has("externalReference")) {
        tomou = true;
        await db2.query("BEGIN");
        await db2.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
        await db2.query(`INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, motivo, operacao) VALUES ($1::uuid, $2::uuid, $3::uuid, 'CRIACAO_INCERTA', '')`, [E.id, cob.id, c.parcelas[0]]);
        await db2.query(`UPDATE parcela_cobrancas_pix SET estado = 'CONFERIR' WHERE id = $1::uuid`, [cob.id]);
        await db2.query("COMMIT");
      }
      return R.sim.fetch(url, init as never);
    };
    const evt = `evt_r8_v_${cob.id}`;
    await R.avisar(conexao, evt, "PAYMENT_REFUNDED", pag.id);
    await processarEventosPendentes(R.deps({ fetch: tomar as never }), E.id);
    assert.ok(tomou);
    assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["PENDENTE"], "estado mudou: o aviso não vira PROCESSADO sem registro");
    await processarEventosPendentes(R.deps(), E.id);
    assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["PROCESSADO"]);
    assert.ok((await conferir(R.db, c.parcelas[0])).some((x) => x.motivo === "DEVOLUCAO_OU_DISPUTA" && x.operacao === pag.id), "o sinal chegou à Gestão");
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("166 r9 sobra 1: aviso de OUTRO id com a nossa referência que esgota vira AVISO_SEM_CONCLUSAO (op = id do pagamento); provedor fora segura até o limite final", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r9-1";
    const { E, conexao } = await R.empresa(cred);
    const esgotar = (evt: string, idade = "25 hours") => R.db.query(
      `UPDATE pix_provedor_eventos SET tentativas = $3, recebido_em = clock_timestamp() - $4::interval WHERE empresa_id = $1::uuid AND evento_id = $2`,
      [E.id, evt, AVISO_TENTATIVAS_MAX, idade]);
    const comSegunda = async () => {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      R.sim.proxima("DUPLICAR", POST_COBRANCA);
      await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "ATIVA");
      const segunda = R.sim.pagamentos(cred).find((p) => p.externalReference === cob.id && p.id !== cob.id_externo)!;
      mudar(R.sim, cred, segunda.id, { status: "CONFIRMED" });
      return { c, cob, segunda };
    };
    {
      // Segunda cobrança da referência CONFIRMED (não decide): o aviso fica PENDENTE e, esgotado, liga pela referência.
      const { c, segunda } = await comSegunda();
      const evt = `evt_r9_1a_${segunda.id}`;
      await R.avisar(conexao, evt, "PAYMENT_CONFIRMED", segunda.id);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["PENDENTE"]);
      await esgotar(evt);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["ESGOTADO"]);
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).filter((x) => x.motivo === "AVISO_SEM_CONCLUSAO").map((x) => [x.operacao, x.estado]),
        [[segunda.id, "ABERTO"]], "ligação provada pela consulta vira pendência da Gestão");
    }
    {
      // Provedor fora na hora de esgotar: não esgota sem saber (segue PENDENTE e segura a credencial) até o limite final.
      const { c, segunda } = await comSegunda();
      const evt = `evt_r9_1b_${segunda.id}`;
      await R.avisar(conexao, evt, "PAYMENT_CONFIRMED", segunda.id);
      await esgotar(evt);
      const fora = async (url: string, init: RequestInit) => new URL(url).pathname.startsWith("/v3/payments") ? new Response("{}", { status: 503 }) : R.sim.fetch(url, init as never);
      await processarEventosPendentes(R.deps({ fetch: fora as never }), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["PENDENTE"], "provedor fora: não esgota sem saber");
      await esgotar(evt, "8 days");
      await processarEventosPendentes(R.deps({ fetch: fora as never }), E.id);
      assert.deepEqual((await R.eventos(E.id, evt)).map((l) => l.estado), ["ESGOTADO"], "limite final: a credencial não fica presa para sempre");
      assert.deepEqual((await conferir(R.db, c.parcelas[0])).filter((x) => x.motivo === "AVISO_SEM_CONCLUSAO"), [], "sem ligação provada, só log");
    }
    {
      // 404 e referência alheia: ESGOTADO sem tocar em nada.
      const evt404 = "evt_r9_1c_404";
      await R.avisar(conexao, evt404, "PAYMENT_CONFIRMED", "pay_que_nao_existe");
      await esgotar(evt404);
      await processarEventosPendentes(R.deps(), E.id);
      assert.deepEqual((await R.eventos(E.id, evt404)).map((l) => l.estado), ["ESGOTADO"]);
    }
  } finally {
    await R.fechar();
  }
});

test("166 r9 sobra 2: INCERTA com a busca acima do teto e o pagamento do aviso comprovado como nosso — registra o id e o valor dele", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const sim = criarSimuladorAsaas({ hoje: () => HOJE, paginaMax: 1 });
  const deps = (extra: Partial<Deps> = {}) => R.deps({ fetch: sim.fetch, ...extra });
  try {
    const cred = "cred-r9-2";
    await R.db.query("BEGIN");
    const E = await novaEmpresa(R.db);
    await R.db.query("COMMIT");
    await conectarProvedorPix(deps(), E.sessao as never, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    for (const tipo of ["PAYMENT_RECEIVED", "PAYMENT_REFUNDED"]) {
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      for (let i = 0; i < 4; i += 1) sim.proxima("DUPLICAR", POST_COBRANCA);
      sim.proxima("PERDER_RESPOSTA", POST_COBRANCA);
      await emitirPixDaParcela(deps(), E.id, c.parcelas[0]);
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "INCERTA");
      const pag = sim.pagamentos(cred).find((p) => p.externalReference === cob.id)!;
      sim.pagar(cred, pag.id);
      if (tipo === "PAYMENT_REFUNDED") sim.estornar(cred, pag.id, 100);
      assert.equal(await conciliarCobranca(deps(), E.id, cob.id, { pagamentoId: pag.id, tipo, eventoId: `evt_r9_2_${cob.id}` }), "CONFERIR");
      const itens = (await conferir(R.db, c.parcelas[0])).map((x) => [x.motivo, x.operacao]);
      assert.ok(itens.some(([m, o]) => m === "VARIAS_COBRANCAS" && o === pag.id), `${tipo}: o id do aviso não se perde (${JSON.stringify(itens)})`);
      if (tipo === "PAYMENT_REFUNDED") assert.ok(itens.some(([m, o]) => m === "DEVOLUCAO_OU_DISPUTA" && o === pag.id), "sinal de devolução do aviso");
      assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
    }
  } finally {
    await R.fechar();
  }
});
