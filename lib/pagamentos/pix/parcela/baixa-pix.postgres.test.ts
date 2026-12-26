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
const { conciliarCobranca, conciliarEmpresa, processarEventosPendentes, cicloPixParcelas, registrarLinha, contradizSugestao, SELECAO_DO_CICLO, CHECAGEM_DE_TRABALHO } = carregar<Conciliacao>("lib/pagamentos/pix/parcela/conciliacao.ts");
const { registrarRecebimentoPagamento } = carregar<Servico>("lib/pagamentos/services/pagamento.service.ts");
const { receberWebhookPix } = carregar<Webhook>("lib/pagamentos/pix/parcela/webhook.ts");
const { conectarProvedorPix, desconectarProvedorPix, estadoConexaoPix, modoPixDaEmpresa } = carregar<Conexao>("lib/pagamentos/pix/parcela/conexao.ts");
const { pixAConfirmarPorParcela } = carregar<typeof import("./bloqueio.ts")>("lib/pagamentos/pix/parcela/bloqueio.ts");
const { prepararPixDaFamilia, parcelasComCobrancaAberta, parcelasEmConfirmacao } = carregar<typeof import("./familia.ts")>("lib/pagamentos/pix/parcela/familia.ts");
const { bloqueioPixDaParcela } = carregar<Bloqueio>("lib/pagamentos/pix/parcela/bloqueio.ts");
const { criarSimuladorAsaas } = carregar<Falso>("lib/pagamentos/pix/provedor/falso.ts");
const { pixDaParcelaDoContrato } = carregar<Recebimento>("lib/pagamentos/pix/recebimento.ts");
const { confirmarRecebimentoPix, jaConferi, linhasAbertasPix } = carregar<Confirmacao>("lib/pagamentos/pix/parcela/confirmacao.ts");
const { baixarRecebimentoNoTenant } = carregar<Baixa>("lib/financeiro/baixa.ts");
const { hojeBrasilia } = carregar<Banco>("lib/pagamentos/pix/parcela/banco.ts");
const { montarBrCodeEstatico, crc16 } = carregar<typeof import("../brcode.ts")>("lib/pagamentos/pix/brcode.ts");
const { dadosDoCredito } = carregar<typeof import("./decisao.ts")>("lib/pagamentos/pix/parcela/decisao.ts");
const { sqlDataRecebimento } = carregar<typeof import("../../../financeiro/data-recebimento.ts")>("lib/financeiro/data-recebimento.ts");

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

type Empresa = { id: string; gestor: string; token: string; sessao: { id: string; usuario_id: string; papel: "REPRESENTANTE_AUTORIZADO"; autenticado_em: string; empresa_ativa_id: string } };
async function novaEmpresa(db: Client): Promise<Empresa> {
  const id = await umId(db, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, $1, 'PROVISIONAMENTO') RETURNING id`, [codigo()]);
  await db.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [id]);
  const gestor = await usuario(db);
  const membership = await umId(db, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [id, gestor]);
  await db.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [membership]);
  await db.query(`INSERT INTO empresa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'CONTRATO_ASSINAR_EMPRESA', $3::uuid, 'Fixture Pix')`, [id, membership, gestor]);
  const token = randomBytes(32).toString("base64url");
  // r25 G4: a sessão real (id e empresa ativa gravados), como consultarSessao a devolve às rotas.
  const sessaoId = await umId(db, `INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
    VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours', $4::uuid) RETURNING id`, [gestor, hashToken(token), hashToken(randomBytes(32).toString("base64url")), id]);
  return { id, gestor, token, sessao: { id: sessaoId, usuario_id: gestor, papel: "REPRESENTANTE_AUTORIZADO", autenticado_em: new Date().toISOString(), empresa_ativa_id: id } };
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
  return (await db.query<{ id: string; estado: string; id_externo: string | null; motivo: string | null; valor_centavos: string; vencimento: string; taxa_centavos: number | null; recebimento_id: string | null; copia_e_cola: string | null; acordada: boolean; sem_conclusao: boolean }>(
    `SELECT id::text, estado, id_externo, motivo_cancelamento AS motivo, valor_centavos::text, vencimento::text, taxa_centavos::int AS taxa_centavos, recebimento_id::text, copia_e_cola,
            acordada_em IS NOT NULL AS acordada, sem_conclusao_desde IS NOT NULL AS sem_conclusao
       FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em, id`, [parcela])).rows;
}
/** Linhas da lista pix_a_conferir da parcela (id, tipo, estado, revisão, resolução e o resumo das evidências). */
async function conferir(db: Client, parcela: string) {
  return (await db.query<{ id: string; cobranca: string; tipo: string; estado: string; resolucao: string | null; revisao: number; evidencias: string[]; total: number; recebimento: string | null; avisos: string | null }>(
    `SELECT id::text, cobranca_id::text AS cobranca, tipo, estado, resolucao, revisao, evidencias, evidencias_total AS total, recebimento_id::text AS recebimento,
            sugestao_avisos::text AS avisos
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
      // r15 P3: sem a 166 e sem a chave estática, como na base (09a33c60): PIX_NAO_CONFIGURADO antes de procurar a parcela,
      // tanto para a parcela já paga quanto para a inexistente ou a de outro contrato.
      const pago = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      await registrarRecebimentoPagamento({
        pagamentoId: pago.pagamento, meioPagamento: "PIX", valorBruto: 100, recebidoEm: HOJE, chaveIdempotencia: randomUUID(),
        metadataProvedor: { forma: "PIX" }, confirmarAgora: true, alocacoes: [{ parcelaId: pago.parcelas[0], valor: 100 }],
      }, { token: A.token, usuarioId: A.gestor, origem: "teste", requestId: randomUUID(), executor: executor(db) });
      assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, pago.contrato, pago.parcelas[0], HOJE), { ok: false, motivo: "PARCELA_SEM_SALDO" }, "com a chave, a parcela paga");
      await db.query(`DELETE FROM empresa_pix_recebimento WHERE empresa_id = $1::uuid`, [A.id]);
      for (const [contratoId, parcelaId, rotulo] of [[pago.contrato, pago.parcelas[0], "paga"], [c.contrato, randomUUID(), "inexistente"], [c.contrato, pago.parcelas[0], "de outro contrato"], [c.contrato, c.parcelas[0], "em aberto"]])
        assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, contratoId, parcelaId, HOJE), { ok: false, motivo: "PIX_NAO_CONFIGURADO" }, `sem a chave, parcela ${rotulo}`);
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
    // r26 P2: a reautenticação é conferida pelo banco (autenticado_em da sessão gravada), não pela cópia em memória.
    await db.query("SAVEPOINT reautenticacao");
    await db.query(`UPDATE usuarios_administrativos SET senha_alterada_em = clock_timestamp() - interval '1 day' WHERE id = $1::uuid`, [A.gestor]);
    await db.query(`UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '1 hour', autenticado_em = clock_timestamp() - interval '10 minutes' WHERE id = $1::uuid`, [A.sessao.id]);
    await assert.rejects(conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "x", provedor: "FALSO" }, { requestId: randomUUID() }),
      (e: Error) => /Confirme sua senha/.test(e.message));
    await db.query("ROLLBACK TO SAVEPOINT reautenticacao");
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

    // --- r15 P2: BR Code inválido na emissão (HTTP 200, validade futura, payload "AAAA..."): a cobrança fica ATIVA ligada pelo
    // id, sem QR gravado nem entregue; o pedido seguinte não repete o POST; a leitura busca o QR de novo pelo id (GET) e só grava
    // quando o provedor devolve um BR Code válido. r16 P2: a emissão recebe um Pix ESTÁTICO pela chave, com o valor emitido e
    // CRC certo (pagaria sem liquidar a cobrança): também não é entregue nem gravado. r17 P2: idem para o dinâmico com a
    // localização em porta inválida (99999), CRC certo, que nenhum pagador consegue abrir.
    const tlvQr = (id: string, v: string) => id + String(v.length).padStart(2, "0") + v;
    const semCrc = tlvQr("00", "01") + tlvQr("01", "12") + tlvQr("26", tlvQr("00", "br.gov.bcb.pix") + tlvQr("25", "pix.example:99999/q"))
      + tlvQr("52", "0000") + tlvQr("53", "986") + tlvQr("54", "100.00") + tlvQr("58", "BR") + tlvQr("59", "Buffet") + tlvQr("60", "Sao Paulo")
      + tlvQr("62", tlvQr("05", "***")) + "6304";
    const portaInvalida = semCrc + crc16(semCrc);
    const estaticoQr = montarBrCodeEstatico({ chave: "pix@buffet.example", nomeRecebedor: "Buffet", cidadeRecebedor: "Sao Paulo", valorCentavos: 10000 });
    for (const [rotulo, estatico] of [["estático", estaticoQr], ["porta 99999", portaInvalida]] as const) {
      let qrRuim = true;
      let ruins = 0;
      const fetchQr: typeof sim.fetch = async (url, init) => {
        const r = await sim.fetch(url, init);
        if (!qrRuim || !String(url).endsWith("/pixQrCode")) return r;
        const payload = ruins++ === 0 ? estatico : "A".repeat(20);
        return new Response(JSON.stringify({ payload, expirationDate: `${somarDias(FUTURO, 1)} 23:59:59` }), { status: 200, headers: { "content-type": "application/json" } });
      };
      const cq = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
      const postsAntes = postsDeCobranca(sim);
      const qrAntes = () => sim.chamadas.filter((x) => x.metodo === "GET" && x.caminho.endsWith("/pixQrCode")).length;
      const gets0 = qrAntes();
      const r1 = await emitirPixDaParcela(deps({ fetch: fetchQr }), A.id, cq.parcelas[0]);
      assert.equal(ruins, 1, `a emissão recebeu o QR ruim (${rotulo})`);
      assert.equal(r1.ok, false, `QR inválido (${rotulo}) nunca é entregue`);
      assert.equal(JSON.stringify(r1).includes(estatico), false, `o código ruim (${rotulo}) não aparece na resposta`);
      assert.equal((r1 as { motivo?: string }).motivo, "PIX_EM_ANDAMENTO");
      const [q1] = await cobrancas(db, cq.parcelas[0]);
      assert.deepEqual([q1.estado, Boolean(q1.id_externo), q1.copia_e_cola], ["ATIVA", true, null], "ligada pelo id, sem QR gravado");
      assert.equal(postsDeCobranca(sim), postsAntes + 1);
      assert.equal(qrAntes(), gets0 + 1);
      assert.deepEqual(await emitirPixDaParcela(deps({ fetch: fetchQr }), A.id, cq.parcelas[0]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: q1.id });
      assert.equal(postsDeCobranca(sim), postsAntes + 1, "o pedido seguinte não repete o POST");
      await conciliarCobranca(deps({ fetch: fetchQr }), A.id, q1.id);
      assert.equal((await cobrancas(db, cq.parcelas[0]))[0].copia_e_cola, null, "a leitura com o QR ainda inválido não grava");
      assert.ok(qrAntes() > gets0 + 1, "a leitura buscou o QR de novo pelo id");
      qrRuim = false;
      await conciliarCobranca(deps({ fetch: fetchQr }), A.id, q1.id);
      const [q2] = await cobrancas(db, cq.parcelas[0]);
      assert.equal(q2.estado, "ATIVA");
      assert.match(q2.copia_e_cola ?? "", /^000201/, "QR válido gravado pela leitura");
      const e3 = ok(await emitirPixDaParcela(deps(), A.id, cq.parcelas[0]));
      assert.deepEqual([e3.reutilizada, e3.cobrancaId, e3.copiaECola], [true, q1.id, q2.copia_e_cola]);
      assert.equal(postsDeCobranca(sim), postsAntes + 1, "nenhum POST além do primeiro");
    }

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
    // r15 P3: com bloqueio, o pertencimento ao contrato vem antes do aviso; sem a chave estática o aviso ainda chega à família.
    // r16 P1 (G4): a sessão de outro contrato do mesmo buffet não distingue parcela alheia bloqueada (linha aberta ou
    // cobrança ATIVA), alheia livre, de outra empresa e inexistente: mesma resposta (motivo, e portanto status), com e sem
    // a chave estática. Nenhuma trava é tomada no pagamento alheio.
    await db.query("SAVEPOINT semChave");
    const outroContrato = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
    const livreAlheio = await contrato(db, A, [{ valor: 100, vencimento: FUTURO }]);
    const ativaAlheia = (await db.query<{ parcela_id: string }>(
      `SELECT parcela_id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND estado = 'ATIVA' AND parcela_id <> $2::uuid LIMIT 1`,
      [A.id, c1.parcelas[0]])).rows[0]?.parcela_id;
    assert.ok(ativaAlheia, "há uma parcela alheia só com cobrança ATIVA (a do QR recuperado)");
    assert.equal(await bloqueioPixDaParcela(executor(db), A.id, ativaAlheia!), "PIX_EM_ANDAMENTO");
    const alheias: [string, string | undefined][] = [
      ["alheia com linha aberta", c1.parcelas[0]],
      ["alheia com cobrança ATIVA", ativaAlheia],
      ["alheia livre", livreAlheio.parcelas[0]],
      ["de outra empresa", cB.parcelas[0]],
      ["inexistente", randomUUID()],
    ];
    const respostas = async () => {
      const r: Record<string, unknown> = {};
      for (const [rotulo, id] of alheias) {
        if (id) r[rotulo] = await pixDaParcelaDoContrato(executor(db), A.id, outroContrato.contrato, id, HOJE);
      }
      return r;
    };
    const igual = (r: Record<string, unknown>, esperado: unknown, quando: string) => {
      for (const [rotulo, v] of Object.entries(r)) assert.deepEqual(v, esperado, `${quando}: ${rotulo}`);
    };
    const comChave = await respostas();
    assert.equal(Object.keys(comChave).length, 5);
    igual(comChave, { ok: false, motivo: "PARCELA_NAO_ENCONTRADA" }, "com a chave estática");
    await db.query(`DELETE FROM empresa_pix_recebimento WHERE empresa_id = $1::uuid`, [A.id]);
    assert.deepEqual(await pixDaParcelaDoContrato(executor(db), A.id, c1.contrato, c1.parcelas[0], HOJE),
      { ok: false, motivo: "PIX_RECEBIDO_A_CONFIRMAR", mensagem: "Recebemos seu Pix. O buffet está confirmando." }, "sem a chave estática o aviso segue");
    igual(await respostas(), { ok: false, motivo: "PIX_NAO_CONFIGURADO" }, "sem a chave estática");
    await db.query("ROLLBACK TO SAVEPOINT semChave");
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
/** Põe a cobrança na vez da releitura (última consulta há 7 horas). */
const naVez = (db: Client, cobranca: string) => db.query(`UPDATE parcela_cobrancas_pix SET consultado_em = clock_timestamp() - interval '7 hours' WHERE id = $1::uuid`, [cobranca]);
/** Muda uma coluna que os gatilhos protegem (só para montar o cenário). */
async function semGatilhos(db: Client, sql: string, valores: unknown[]) {
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  assert.equal((await db.query(sql, valores)).rowCount, 1);
  await db.query("COMMIT");
}
async function temTrabalho(db: Client, empresa: string) {
  return emTransacao(db, async () => {
    await db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [empresa]);
    return (await db.query(CHECAGEM_DE_TRABALHO, [empresa])).rows.length > 0;
  });
}

test("releitura: cobrança paga depois de desconectar aparece ao reconectar a mesma conta (CONFERIR, sem recebimento); 'Já conferi' não volta pelo mesmo fato", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-rel-desc";
    const { E } = await R.empresa(cred);
    const e = await R.emitida(E);
    const antes = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id);
    assert.equal(antes.ok && antes.instalado && antes.conexao?.cobrancasAbertas, 1, "a tela avisa antes de desconectar");
    assert.equal((await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() })).cobrancasParaCancelar, 1);
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    // Desconectada: nenhuma consulta, mesmo na vez e chamada direto; a credencial sai e a empresa não gira no ciclo.
    await naVez(R.db, e.cob.id);
    const chamadas = R.sim.chamadas.length;
    assert.equal(await conciliarCobranca(R.deps(), E.id, e.cob.id), "SEM_ACAO");
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(R.sim.chamadas.length, chamadas);
    assert.equal(await temTrabalho(R.db, E.id), false);
    // Consultada há instantes: reconectar a põe na vez mesmo assim.
    await R.db.query("UPDATE parcela_cobrancas_pix SET consultado_em = clock_timestamp() WHERE id = $1::uuid", [e.cob.id]);
    await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal(await temTrabalho(R.db, E.id), true);
    assert.deepEqual(await conciliarEmpresa(R.deps(), E.id), ["CONFERIR"]);
    const l = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.deepEqual([l.tipo, l.evidencias], ["CONFERIR", [`${e.externo}:RECEIVED:10000`]]);
    const lista = await linhasAbertasPix(R.deps(), sessaoDe(E));
    assert.equal(lista.ok && lista.linhas[0].cobrancaEstado, "CANCELADA");
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].estado, "CANCELADA");
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), []);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, e.c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" }, "a família não paga de novo antes da equipe conferir");
    // Fora da vez: o ciclo não gira por ela.
    assert.equal(await temTrabalho(R.db, E.id), false);
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
    await naVez(R.db, e.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await linhaAberta(R.db, e.c.parcelas[0]), null, "o mesmo fato não reabre");
    // Crédito tardio visto há pouco numa cobrança antiga: segue acompanhada pelos 100 dias do fato (devolução posterior).
    await semGatilhos(R.db, "UPDATE parcela_cobrancas_pix SET criado_em = now() - interval '130 days', vencimento = current_date - 120 WHERE id = $1::uuid", [e.cob.id]);
    // Fato novo (devolução) na encerrada avisa de novo.
    R.sim.estornar(cred, e.externo, 100);
    await naVez(R.db, e.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.match((await linhaAberta(R.db, e.c.parcelas[0]))!.evidencias.join(), /REFUNDED:10000:DEVOLUCAO_1/);
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("releitura: devolução (parcial ou total) depois da confirmação abre CONFERIR sem mexer no recebimento; sem devolução, nada", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-rel-paga";
    const { E } = await R.empresa(cred);
    for (const valor of [40, 100]) {
      const p = await R.pronta(E, cred);
      ok(await R.clicar(E, p.linha));
      const gravados = await recebimentos(R.db, p.c.pagamento);
      assert.equal(gravados.length, 1);
      await naVez(R.db, p.cob.id);
      assert.deepEqual(await conciliarEmpresa(R.deps(), E.id), ["SEM_ACAO"], "paga e sem devolução");
      assert.equal(await linhaAberta(R.db, p.c.parcelas[0]), null);
      R.sim.estornar(cred, p.externo, valor);
      await naVez(R.db, p.cob.id);
      assert.deepEqual(await conciliarEmpresa(R.deps(), E.id), ["CONFERIR"]);
      const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
      assert.equal(l.tipo, "CONFERIR");
      assert.match(l.evidencias.join(), /:DEVOLUCAO_1(:|,|$)/);
      assert.equal(l.evidencias[0], `VALOR_DEVOLVIDO:1:${valor * 100}`);
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), gravados, "o recebimento fica como a equipe gravou");
      assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "PAGA");
      ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
      await naVez(R.db, p.cob.id);
      assert.deepEqual(await conciliarEmpresa(R.deps(), E.id), ["CONFERIR"]);
      assert.equal(await linhaAberta(R.db, p.c.parcelas[0]), null, "resolvida não volta pelo mesmo fato");
      assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "PAGA");
      // Uma segunda devolução é fato novo.
      if (valor === 40) {
        R.sim.estornar(cred, p.externo, 10);
        await naVez(R.db, p.cob.id);
        await conciliarEmpresa(R.deps(), E.id);
        assert.match((await linhaAberta(R.db, p.c.parcelas[0]))!.evidencias.join(), /^VALOR_DEVOLVIDO:2:5000,.*DEVOLUCAO_2/, "a soma das duas");
      }
    }
  } finally {
    await R.fechar();
  }
});

test("releitura: aviso de devolução numa PAGA e a releitura entram na mesma linha; conferida, não volta; e a segunda desconexão ainda conta o QR antigo", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-rel-aviso";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    R.sim.estornar(cred, p.externo, 100);
    assert.equal((await R.avisar(conexao, "evt_rel_dev", "PAYMENT_REFUNDED", p.externo)).status, 200);
    await conciliarEmpresa(R.deps(), E.id);
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.match(l.evidencias.join(), /AVISO:evt_rel_dev/);
    assert.match(l.evidencias.join(), /REFUNDED:10000:DEVOLUCAO_1/);
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
    await naVez(R.db, p.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await linhaAberta(R.db, p.c.parcelas[0]), null);
    // Desconecta com um QR aberto, reconecta e desconecta de novo: a cobrança já encerrada aqui segue avisada, à parte.
    await R.emitida(E);
    const contagem = async () => { const e = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id); return e.ok && e.instalado && e.conexao ? [e.conexao.cobrancasAbertas, e.conexao.cobrancasAntigas] : null; };
    const desconectar = async () => { const r = await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() }); return [r.cobrancasParaCancelar, r.cobrancasAntigas]; };
    assert.deepEqual(await contagem(), [1, 0], "a paga não conta");
    assert.deepEqual(await desconectar(), [1, 0]);
    await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    assert.deepEqual(await contagem(), [0, 1]);
    assert.deepEqual(await desconectar(), [0, 1]);
  } finally {
    await R.fechar();
  }
});

test("releitura: 'Já conferi' no meio da consulta não esconde o que é novo e o já visto não volta; devolução conferida antes de encerrar não volta; QR sem validade ou com crédito de outro id segue contado", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-rel-meio";
    const { E, conexao } = await R.empresa(cred);
    // Aviso publicado, consulta parada no Asaas, equipe resolve, só então a resposta chega: UMA linha a mais, com os detalhes
    // que o aviso não trazia (limite aceito); conferida, não volta.
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    R.sim.estornar(cred, p.externo, 40);
    assert.equal((await R.avisar(conexao, "evt_rel_meio", "PAYMENT_REFUNDED", p.externo)).status, 200);
    R.durante({ metodo: "GET", caminho: "/refunds", h: async () => {
      const l = (await linhaAberta(R.db2, p.c.parcelas[0]))!;
      ok(await jaConferi(R.deps2(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
    } });
    await conciliarEmpresa(R.deps(), E.id);
    const lp = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.match(lp.evidencias.join(), /DEVOLUCAO_1/);
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: lp.id, revisao: lp.revisao }));
    await naVez(R.db, p.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await linhaAberta(R.db, p.c.parcelas[0]), null);
    R.sim.estornar(cred, p.externo, 10);
    await naVez(R.db, p.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.match((await linhaAberta(R.db, p.c.parcelas[0]))!.evidencias.join(), /DEVOLUCAO_2/, "outra devolução avisa");
    // A equipe confere a segunda durante a consulta e a terceira acontece antes da resposta: a terceira avisa.
    await naVez(R.db, p.cob.id);
    R.durante({ metodo: "GET", caminho: "/refunds", h: async () => {
      const l = (await linhaAberta(R.db2, p.c.parcelas[0]))!;
      ok(await jaConferi(R.deps2(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
      R.sim.estornar(cred, p.externo, 5);
    } });
    await conciliarEmpresa(R.deps(), E.id);
    assert.match((await linhaAberta(R.db, p.c.parcelas[0]))!.evidencias.join(), /DEVOLUCAO_3/, "conferir a anterior não esconde a nova");
    // Limite aceito: aviso conferido ANTES de a releitura começar abre uma linha a mais, com os detalhes; conferida, não volta.
    const a = await R.pronta(E, cred);
    ok(await R.clicar(E, a.linha));
    R.sim.estornar(cred, a.externo, 40);
    assert.equal((await R.avisar(conexao, "evt_rel_antes", "PAYMENT_REFUNDED", a.externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    const la = (await linhaAberta(R.db, a.c.parcelas[0]))!;
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: la.id, revisao: la.revisao }));
    await conciliarEmpresa(R.deps(), E.id);
    const la2 = (await linhaAberta(R.db, a.c.parcelas[0]))!;
    assert.match(la2.evidencias.join(), /DEVOLUCAO_1/);
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: la2.id, revisao: la2.revisao }));
    await naVez(R.db, a.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await linhaAberta(R.db, a.c.parcelas[0]), null);
    R.sim.estornar(cred, a.externo, 10);
    await naVez(R.db, a.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.match((await linhaAberta(R.db, a.c.parcelas[0]))!.evidencias.join(), /DEVOLUCAO_2/);
    // Devolvida e conferida ainda ATIVA (o caso do ensaio): encerrada, a releitura descreve a mesma devolução de outro jeito.
    const d = await R.pronta(E, cred);
    R.sim.pagamentos(cred).find((x) => x.id === d.externo)!.status = "REFUND_IN_PROGRESS";
    await conciliarCobranca(R.deps(), E.id, d.cob.id);
    const ld = (await linhaAberta(R.db, d.c.parcelas[0]))!;
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: ld.id, revisao: ld.revisao }));
    R.sim.estornar(cred, d.externo, 100);
    await naVez(R.db, d.cob.id);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await linhaAberta(R.db, d.c.parcelas[0]), null);
    // QR sem validade informada (vale o vencimento) e crédito visto em OUTRO id da mesma referência: a cobrança segue pagável.
    const q = await R.emitida(E);
    await semGatilhos(R.db, "UPDATE parcela_cobrancas_pix SET expira_em = NULL WHERE id = $1::uuid", [q.cob.id]);
    assert.equal((await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() })).cobrancasParaCancelar, 1);
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await R.db.query("INSERT INTO pix_cobranca_vistos (empresa_id, cobranca_id, tipo, valor) VALUES ($1::uuid, $2::uuid, 'FATO', 'pay_outro:RECEIVED:10000')", [E.id, q.cob.id]);
    await R.db.query("COMMIT");
    await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    const e = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id);
    assert.deepEqual(e.ok && e.instalado && [e.conexao?.cobrancasAbertas, e.conexao?.cobrancasAntigas], [0, 1]);
    assert.equal((await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() })).cobrancasAntigas, 1);
  } finally {
    await R.fechar();
  }
});

test("releitura: outra conta, período vencido e recebimento cancelado ficam fora; as abertas vêm antes e o provedor fora não abre nada", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-rel-fila";
    const { E } = await R.empresa(cred);
    const cancelar = async () => {
      const e = await R.emitida(E);
      await R.db.query("BEGIN");
      await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
      await R.db.query("UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = 'TESTE' WHERE id = $1::uuid", [e.cob.id]);
      await R.db.query("COMMIT");
      R.sim.pagar(cred, e.externo, { liquido: 98.5 });
      await naVez(R.db, e.cob.id);
      return e;
    };
    // Provedor fora: nada abre; a vez passa (não gira) e volta depois do intervalo.
    const a = await cancelar();
    await conciliarEmpresa(R.deps({ fetch: async () => { throw new Error("fora"); } }), E.id);
    assert.equal(await linhaAberta(R.db, a.c.parcelas[0]), null);
    assert.equal(await temTrabalho(R.db, E.id), false);
    // Orçamento zerado: cada fila tenta um item; a aberta primeiro, e só uma das encerradas.
    const b = await cancelar();
    await naVez(R.db, a.cob.id);
    const ativa = await R.emitida(E);
    assert.deepEqual(await conciliarEmpresa(R.deps(), E.id, 50, 0), ["SEM_ACAO", "CONFERIR"]);
    assert.equal((await cobrancas(R.db, ativa.c.parcelas[0]))[0].estado, "ATIVA");
    await conciliarEmpresa(R.deps(), E.id);
    for (const x of [a, b]) assert.equal((await linhaAberta(R.db, x.c.parcelas[0]))!.tipo, "CONFERIR");
    // Período vencido: emissão e vencimento há mais de 100 dias.
    const velha = await cancelar();
    await semGatilhos(R.db, "UPDATE parcela_cobrancas_pix SET criado_em = now() - interval '101 days', vencimento = current_date - 101 WHERE id = $1::uuid", [velha.cob.id]);
    // Recebimento cancelado aqui: o gatilho da 166 não deixa mais atualizar a cobrança.
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    await naVez(R.db, p.cob.id);
    await semGatilhos(R.db, "UPDATE pagamento_recebimentos SET status = 'CANCELADO', cancelado_em = now() WHERE id = (SELECT recebimento_id FROM parcela_cobrancas_pix WHERE id = $1::uuid)", [p.cob.id]);
    assert.deepEqual(await conciliarEmpresa(R.deps(), E.id), ["SEM_ACAO"], "só a ATIVA é lida");
    assert.equal(await linhaAberta(R.db, velha.c.parcelas[0]), null);
    // Outra conta conectada: as da conta antiga não são consultadas.
    const d = await cancelar();
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
    await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: "cred-rel-fila-outra", provedor: "FALSO" }, { requestId: randomUUID() });
    const chamadas = R.sim.chamadas.length;
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await conciliarCobranca(R.deps(), E.id, d.cob.id), "SEM_ACAO");
    assert.equal(R.sim.chamadas.length, chamadas);
    assert.equal(await linhaAberta(R.db, d.c.parcelas[0]), null);
    assert.equal(await temTrabalho(R.db, E.id), false);
  } finally {
    await R.fechar();
  }
});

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
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: linha.id, revisao: linha.revisao }), { ok: false, motivo: "JA_RESOLVIDA" });
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);

    // Ponto 3: leitura da PAGA sem devolução: nada. Aviso de cobrança PAGA (crédito
    // repetido ou devolução): CONFERIR direto, com o aviso concluído na mesma transação; a resolvida fica.
    assert.equal(await conciliarCobranca(R.deps(), E.id, p.cob.id), "SEM_ACAO");
    const chamadas = R.sim.chamadas.length;
    R.sim.estornar("cred-c1-feliz", p.externo, 10);
    assert.equal((await R.avisar(conexao, "evt_feliz_tarde", "PAYMENT_REFUNDED", p.externo)).status, 200);
    assert.equal(await estadoDoEvento(R.db, "evt_feliz_tarde"), "PENDENTE");
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await estadoDoEvento(R.db, "evt_feliz_tarde"), "PROCESSADO", "concluído junto com a linha");
    const depois = await conferir(R.db, p.c.parcelas[0]);
    assert.equal(depois.length, 2);
    assert.deepEqual([depois[0].estado, depois[0].revisao, depois[0].resolucao], ["RESOLVIDO", p.linha.revisao + 1, "CONFIRMADO"], "a resolvida não muda");
    assert.deepEqual([depois[1].estado, depois[1].tipo, depois[1].evidencias], ["ABERTO", "CONFERIR", ["AVISO:evt_feliz_tarde"]]);
    const [paga] = await cobrancas(R.db, p.c.parcelas[0]);
    assert.deepEqual([paga.estado, paga.acordada], ["PAGA", false], "a PAGA não é acordada: nada a reler");
    assert.equal(R.sim.chamadas.length, chamadas, "o aviso não consulta o provedor");
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1, "devolução não desfaz o recebimento sozinha");
    // "Já conferi" na linha do aviso: VISTO; a PAGA fica PAGA (só CRIANDO/INCERTA/ATIVA são aposentadas).
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: depois[1].id, revisao: depois[1].revisao }));
    assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "PAGA");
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

    // Registro à mão fica fora da lista (limite L-C): a equipe dá a baixa pelo financeiro e marca "Já conferi" (VISTO,
    // sem dinheiro); a cobrança DESSA linha é aposentada no mesmo commit. A PRONTO não aceita "Já conferi".
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: t.linha.id, revisao: t.linha.revisao }), { ok: false, motivo: "REVISAO_MUDOU" });
    const q = await R.pronta(E, "cred-c1-obs");
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: q.linha.id, revisao: q.linha.revisao }), { ok: false, motivo: "NAO_CONFERIR" });
    assert.equal((await cobrancas(R.db, q.c.parcelas[0]))[0].estado, "ATIVA");
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'VISTO', resolvido_por = $2::uuid, resolvido_em = now(), revisao = revisao + 1
                                      WHERE id = $1::uuid`, [q.linha.id, E.gestor]), "o banco recusa VISTO na PRONTO");
    await R.db.query("ROLLBACK");
    const manual = await R.receberNaParcela(E, b.c, 100);
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: lb2.id, revisao: lb2.revisao }), { ok: true, recebimentoId: null, reutilizado: false });
    const [rb] = await conferir(R.db, b.c.parcelas[0]);
    assert.deepEqual([rb.estado, rb.resolucao, rb.recebimento], ["RESOLVIDO", "VISTO", null]);
    assert.deepEqual((await recebimentos(R.db, b.c.pagamento)).map((x) => x.id), [manual], "VISTO não grava nem liga dinheiro");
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
        tipo: "PRONTO", evidencias: ["TESTE:mesmo_credito"], sugestao: { pagamentoId: p.externo, valorCentavos: 10000, taxaCentavos: 150, pagoEm: HOJE, avisos: "0" } }) });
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
    // Outra linha aberta na parcela: a cobrança antiga (aposentada pela baixa parcial) recebe crédito; o aviso abre CONFERIR.
    {
      const e = await R.emitida(E);
      await R.receberNaParcela(E, e.c, 50);
      const [velha] = await cobrancas(R.db, e.c.parcelas[0]);
      assert.deepEqual([velha.estado, velha.motivo !== null], ["CANCELADA", true], "aposentada só do nosso lado");
      const nova = ok(await emitirPixDaParcela(R.deps(), E.id, e.c.parcelas[0]));
      assert.equal(nova.valorCentavos, 5000, "novo QR no saldo, reservado na mesma transação");
      R.sim.pagar(cred, (await cobrancas(R.db, e.c.parcelas[0])).find((x) => x.id === nova.cobrancaId)!.id_externo!, { liquido: 49.5 });
      assert.equal(await conciliarCobranca(R.deps(), E.id, nova.cobrancaId), "PRONTO");
      const linhaNova = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === nova.cobrancaId)!;
      R.sim.pagar(cred, e.externo);
      assert.equal((await R.avisar(conexao, "evt_velha", "PAYMENT_RECEIVED", e.externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      const daVelha = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === velha.id)!;
      assert.deepEqual([daVelha.tipo, daVelha.evidencias], ["CONFERIR", ["AVISO:evt_velha"]]);
      assert.deepEqual(await R.clicar(E, linhaNova), { ok: false, motivo: "OUTRA_LINHA_ABERTA" });
      assert.equal((await recebimentos(R.db, e.c.pagamento)).length, 1, "só a baixa parcial");
      const depois = (await conferir(R.db, e.c.parcelas[0])).find((x) => x.cobranca === nova.cobrancaId)!;
      assert.deepEqual([depois.tipo, depois.evidencias[0]], ["CONFERIR", RECUSA_DE("OUTRA_LINHA_ABERTA")]);
    }
  } finally {
    await R.fechar();
  }
});

test("166 C1: clique × baixa manual concorrente (duas conexões): um recebimento; a linha fecha com 'Já conferi'", { skip: !opt(), timeout: 300_000 }, async () => {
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
    // A equipe confere e marca "Já conferi": a linha fecha como VISTO, sem tocar no recebimento manual.
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }), { ok: true, recebimentoId: null, reutilizado: false });
    assert.equal((await conferir(R.db, p.c.parcelas[0]))[0].resolucao, "VISTO");
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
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

test("166 C1: regra do QR na reserva e na entrega; 'Já conferi' (VISTO) aposenta a cobrança da linha e libera a parcela; a antiga sai da leitura de cada rodada", { skip: !opt(), timeout: 300_000 }, async () => {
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
    // "Já conferi" (ponto 1): só na CONFERIR aberta, na revisão enviada; resolve VISTO, aposenta a cobrança DESSA linha
    // no mesmo commit e libera a parcela. Nunca grava dinheiro.
    const l = (await linhaAberta(R.db, c.parcelas[0]))!;
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao + 1 }), { ok: false, motivo: "REVISAO_MUDOU" });
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: "nao-e-uuid", revisao: 1 }), { ok: false, motivo: "NAO_ENCONTRADA" });
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA", "recusa não aposenta");
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }), { ok: true, recebimentoId: null, reutilizado: false });
    const [resolvida] = await conferir(R.db, c.parcelas[0]);
    assert.deepEqual([resolvida.estado, resolvida.resolucao, resolvida.recebimento, resolvida.revisao], ["RESOLVIDO", "VISTO", null, l.revisao + 1]);
    const vistoPor = (await R.db.query<{ por: string }>(`SELECT resolvido_por::text AS por FROM pix_a_conferir WHERE id = $1::uuid`, [l.id])).rows[0].por;
    assert.equal(vistoPor, E.gestor, "quem conferiu é a pessoa");
    const [aposentada] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([aposentada.estado, aposentada.motivo], ["CANCELADA", "VISTO"]);
    // Repetido: o mesmo resultado, nada novo; o clique de confirmar na VISTO recusa.
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }), { ok: true, recebimentoId: null, reutilizado: true });
    assert.deepEqual(await R.clicar(E, l), { ok: false, motivo: "JA_RESOLVIDA" });
    assert.equal(await emTransacao(R.db, () => bloqueioPixDaParcela(executor(R.db), E.id, c.parcelas[0])), "LIVRE");
    assert.equal(ok(await estatico()).valorCentavos, 10000, "liberada: sem cobrança aberta, a chave estática volta");
    // Cobrança aberta esconde a chave estática.
    const nova = ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    assert.notEqual(nova.cobrancaId, antiga.id);
    assert.deepEqual(await estatico(), { ok: false, motivo: "PIX_EM_ANDAMENTO" });
    // A antiga não é lida a cada rodada: crédito nela espera a vez da releitura (teste próprio); nunca vira recebimento.
    R.sim.pagar(cred, antiga.id_externo!);
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal((await conferir(R.db, c.parcelas[0])).filter((x) => x.estado === "ABERTO").length, 0);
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

test("r9 nº 2 (vizinho de G3): aviso que completa o ciclo antes da gravação do clique: a leitura republica com o contador novo e o clique recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r10-contador";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    assert.equal(await avisosLigados(R.db, p.cob.id), 0);
    assert.equal(p.linha.avisos, "0", "a sugestão guarda o contador da publicação");
    // Durante a observação do clique: aviso e worker inteiro com o provedor mostrando o MESMO crédito (acordada limpa). A
    // linha segue PRONTO, mas com o contador novo e revisão nova: o clique (tela velha) recusa sem gravar.
    R.durante({ metodo: "GET", h: async () => {
      assert.equal((await R.avisar(conexao, "evt_ciclo", "PAYMENT_UPDATED", p.externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
      await conciliarCobranca(R.deps(), E.id, p.cob.id);
      const [cob] = await cobrancas(R.db, p.c.parcelas[0]);
      assert.equal(cob.acordada, false, "o ciclo terminou antes da gravação: a acordada já foi solta");
      assert.equal(await estadoDoEvento(R.db, "evt_ciclo"), "PROCESSADO");
      const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
      assert.deepEqual([l.tipo, l.revisao, l.avisos], ["PRONTO", p.linha.revisao + 1, "1"], "republicada com o contador de agora");
    } });
    assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "REVISAO_MUDOU" });
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "nenhum recebimento");
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.deepEqual([l.tipo, l.revisao], ["PRONTO", p.linha.revisao + 1]);
    assert.equal(await avisosLigados(R.db, p.cob.id), 1);
    // A pessoa vê a linha nova e confirma: o contador da sugestão é o atual.
    ok(await R.clicar(E, l));
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
    // O contador só sobe: o banco recusa voltar e a cobrança nasce com zero.
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await assert.rejects(R.db.query(`UPDATE parcela_cobrancas_pix SET avisos_ligados = 0 WHERE id = $1::uuid`, [p.cob.id]), /imutável/);
    await R.db.query("ROLLBACK");
  } finally {
    await R.fechar();
  }
});

test("desenho reduzido, ponto 2: a aposentada sai da leitura de cada rodada (só volta na vez da releitura) e não prende a credencial", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-dr-fila";
    const { E, conexao } = await R.empresa(cred);
    // ATIVA excluída no provedor: aposenta do nosso lado e sai da leitura.
    const e = await R.emitida(E);
    const pg = R.sim.pagamentos(cred).find((x) => x.id === e.externo)!;
    pg.deleted = true;
    await conciliarCobranca(R.deps(), E.id, e.cob.id);
    assert.equal((await cobrancas(R.db, e.c.parcelas[0]))[0].estado, "CANCELADA");
    // Volta a ser pagável no provedor e recebe crédito: fora da vez dela, nada é consultado; nenhuma linha, nenhum recebimento.
    pg.deleted = false;
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    const chamadas = R.sim.chamadas.length;
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(R.sim.chamadas.length, chamadas, "nenhuma consulta ao provedor pela aposentada fora da vez");
    assert.equal(await linhaAberta(R.db, e.c.parcelas[0]), null);
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), []);
    // Desconectar: sem CRIANDO/INCERTA/ATIVA nem aviso PENDENTE, a drenagem apaga a credencial na hora.
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
    await conciliarEmpresa(R.deps(), E.id);
    assert.equal(await credencialGuardada(R.db, conexao.conexaoId), false, "aposentada não segura a credencial");
  } finally {
    await R.fechar();
  }
});

test("r20 P2 (r21): desconexão depois do COMMIT da reserva — confirmada antes da leitura da conexão: nenhuma chamada; durante a busca do cliente: nenhum POST /payments", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const desconectar = async (E: Parameters<typeof sessaoDe>[0]) => { await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() }); };
    const doProvedor = (desde: number) => R.sim.chamadas.slice(desde).filter((x) => x.caminho.startsWith("/customers") || x.caminho.startsWith("/payments"));

    // Ordem 1: a reserva confirma (1ª transação), a Gestão desconecta, e só então a emissão lê a conexão (2ª transação).
    {
      const { E } = await R.empresa("cred-r21-antes");
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      const real = R.deps().transacao;
      let n = 0;
      const transacao = (async (fn: Parameters<typeof real>[0]) => {
        n += 1;
        if (n === 2) await desconectar(E);
        return real(fn);
      }) as typeof real;
      const desde = R.sim.chamadas.length;
      const r = await emitirPixDaParcela(R.deps({ transacao }), E.id, c.parcelas[0]);
      assert.equal(r.ok, false);
      assert.equal(!r.ok && r.motivo, "PIX_NAO_CONECTADO");
      assert.deepEqual(doProvedor(desde), [], "nenhuma chamada ao provedor (nem /customers nem /payments)");
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "CANCELADA", "a desconexão aposentou a reserva; nada fica preso em CRIANDO");
      assert.equal(cob.id_externo, null);
    }

    // Ordem 2: a Gestão desconecta enquanto a emissão busca o cliente: nenhum POST /payments.
    {
      const { E } = await R.empresa("cred-r21-durante");
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      let desconectou = false;
      const fetch = (async (url: string, init: RequestInit) => {
        if (!desconectou && new URL(url).pathname.endsWith("/customers")) { desconectou = true; await desconectar(E); }
        return R.sim.fetch(url, init);
      }) as typeof R.sim.fetch;
      const desde = R.sim.chamadas.length;
      const r = await emitirPixDaParcela(R.deps({ fetch }), E.id, c.parcelas[0]);
      assert.ok(desconectou, "a desconexão aconteceu durante a busca do cliente");
      assert.equal(!r.ok && r.motivo, "PIX_NAO_CONECTADO");
      // r21 P2: a conta nova não tem cliente (a busca volta com lista vazia, o caminho que CRIARIA o cliente): nenhum POST.
      const feitas = doProvedor(desde);
      assert.ok(feitas.some((x) => x.metodo === "GET" && x.caminho.startsWith("/customers?cpfCnpj=***&")), "a busca do cliente aconteceu, sem o documento no histórico");
      assert.equal(feitas.filter((x) => x.metodo === "POST" && x.caminho === "/customers").length, 0, "nenhum POST /customers");
      assert.equal(feitas.filter((x) => x.metodo === "POST" && x.caminho === "/payments").length, 0, "nenhum POST /payments");
      const [cob] = await cobrancas(R.db, c.parcelas[0]);
      assert.equal(cob.estado, "CANCELADA");
      assert.equal(cob.id_externo, null);
    }

    // Reserva que saiu de CRIANDO (conexão ainda ATIVA) antes do POST: nenhum POST, motivo "em andamento", estado intocado.
    {
      const { E } = await R.empresa("cred-r21-reserva");
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      let mexeu = false;
      const fetch = (async (url: string, init: RequestInit) => {
        if (!mexeu && new URL(url).pathname.endsWith("/customers")) {
          mexeu = true;
          await R.db.query(`UPDATE parcela_cobrancas_pix SET estado = 'INCERTA' WHERE parcela_id = $1::uuid AND estado = 'CRIANDO'`, [c.parcelas[0]]);
        }
        return R.sim.fetch(url, init);
      }) as typeof R.sim.fetch;
      const desde = R.sim.chamadas.length;
      const r = await emitirPixDaParcela(R.deps({ fetch }), E.id, c.parcelas[0]);
      assert.ok(mexeu);
      assert.equal(!r.ok && r.motivo, "PIX_EM_ANDAMENTO");
      assert.equal(doProvedor(desde).filter((x) => x.metodo === "POST" && x.caminho === "/customers").length, 0);
      assert.equal(doProvedor(desde).filter((x) => x.metodo === "POST" && x.caminho === "/payments").length, 0);
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "INCERTA");
    }

    // r21 P2: cliente JÁ existente (reutilizado, sem POST /customers e sem o gancho): a desconexão durante a busca do
    // cliente ainda é pega pela conferência imediatamente antes do POST /payments.
    {
      const { E } = await R.empresa("cred-r21-reutiliza");
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
      let desconectou = false;
      const fetch = (async (url: string, init: RequestInit) => {
        if (!desconectou && new URL(url).pathname.endsWith("/customers")) { desconectou = true; await desconectar(E); }
        return R.sim.fetch(url, init);
      }) as typeof R.sim.fetch;
      const desde = R.sim.chamadas.length;
      const r = await emitirPixDaParcela(R.deps({ fetch }), E.id, c.parcelas[1]);
      assert.ok(desconectou);
      assert.equal(!r.ok && r.motivo, "PIX_NAO_CONECTADO");
      const feitas = doProvedor(desde);
      assert.equal(feitas.filter((x) => x.metodo === "POST").length, 0, "nem POST /customers nem POST /payments");
    }

    // Caminho bom continua: emite e entrega o QR.
    {
      const { E } = await R.empresa("cred-r21-bom");
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
      assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA");
    }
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
      return new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });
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
  const nada = { acao: "NADA" } as const;
  const inconclusivo = { acao: "INCONCLUSIVO" } as const;
  const o = (principal: unknown, busca: unknown) => ({ principal, busca, devolucao: new Map() }) as never;
  // Leitura completa sem o crédito (404 e busca vazia; só outros ids): contradiz.
  assert.equal(contradizSugestao(o("AUSENTE", []), nada, l), true);
  assert.equal(contradizSugestao(o(null, [{ ...P, id: "pay_Q", status: "PENDING" }]), nada, l), true);
  // Uma fonte mostra o id sugerido diferente (mesmo com a outra sem resposta): contradiz.
  for (const muda of [{ status: "PENDING" }, { excluida: true }, { valorCentavos: 10001 }, { liquidoCentavos: 9800 }, { pagoEm: FUTURO }])
    assert.equal(contradizSugestao(o({ ...P, ...muda }, "FALHOU"), inconclusivo, l), true, JSON.stringify(muda));
  // Só falha (nenhuma resposta) ou o mesmo crédito numa leitura incompleta: não contradiz. PRONTO e CONFERIR seguem pela registrarLinha.
  assert.equal(contradizSugestao(o("FALHOU", "FALHOU"), inconclusivo, l), false);
  assert.equal(contradizSugestao(o({ ...P }, "FALHOU"), inconclusivo, l), false);
  assert.equal(contradizSugestao(o("AUSENTE", []), { acao: "CONFERIR", evidencias: ["x"] }, l), false);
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

// ================================================================== régua final do desenho reduzido: um teste por garantia

test("G1: só o clique autenticado grava dinheiro; emissão, aviso, leitura periódica e 'Já conferi' nunca gravam", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-g1";
    const { E, conexao } = await R.empresa(cred);
    const e = await R.emitida(E);
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), [], "a emissão não grava");
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    assert.equal((await R.avisar(conexao, "evt_g1", "PAYMENT_RECEIVED", e.externo)).status, 200);
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), [], "o aviso recebido não grava");
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await estadoDoEvento(R.db, "evt_g1"), "PROCESSADO");
    await conciliarEmpresa(R.deps(), E.id);
    const l = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.equal(l.tipo, "PRONTO", "a leitura só publica a sugestão");
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), [], "o aviso processado e a leitura periódica não gravam");
    assert.notEqual(await statusParcela(R.db, e.c.parcelas[0]), "PAGA");
    // "Já conferi" numa linha CONFERIR com crédito real no provedor: resolve como VISTO, sem dinheiro.
    const f = await R.emitida(E);
    R.sim.pagar(cred, f.externo, { liquido: 98.5 });
    await R.gravarLinha(f.cob, E, f.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["TESTE:g1"] });
    const lf = (await linhaAberta(R.db, f.c.parcelas[0]))!;
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), { linhaId: lf.id, revisao: lf.revisao }), { ok: true, recebimentoId: null, reutilizado: false });
    assert.deepEqual(await recebimentos(R.db, f.c.pagamento), [], "'Já conferi' não grava");
    assert.notEqual(await statusParcela(R.db, f.c.parcelas[0]), "PAGA");
    // Só o clique grava, com a pessoa como ator.
    const r = ok(await R.clicar(E, l));
    const recs = await recebimentos(R.db, e.c.pagamento);
    assert.deepEqual(recs.map((x) => x.id), [r.recebimentoId]);
    const ator = (await R.db.query<{ por: string | null }>(`SELECT registrado_por_usuario_id::text AS por FROM pagamento_recebimentos WHERE id = $1::uuid`, [r.recebimentoId])).rows[0];
    assert.equal(ator.por, E.gestor);
  } finally {
    await R.fechar();
  }
});

test("G2: duas cobranças locais com o mesmo id externo (reconexão da mesma conta): dois cliques, um recebimento; repetir a mesma linha devolve o original", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-g2";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const r1 = ok(await R.clicar(E, p.linha));
    // Reconexão da MESMA conta (mesma credencial, mesma conta_id): versão nova da conexão.
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
    const conexao2 = await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    assert.notEqual(conexao2.conexaoId, conexao.conexaoId);
    const contas = (await R.db.query<{ conta: string }>(`SELECT DISTINCT conta_id AS conta FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [E.id])).rows;
    assert.equal(contas.length, 1, "mesma conta nas duas versões");
    // Outra parcela, outro pagamento: o provedor devolve na criação o MESMO id externo da primeira (que passa a ter a referência da nova).
    const c2 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const mesmoId = (async (url: string, init: RequestInit) => {
      const resposta = await R.sim.fetch(url, init);
      if (String(init.method ?? "GET") !== "POST" || !new URL(url).pathname.endsWith("/payments")) return resposta;
      const j = await resposta.json() as { id: string; externalReference: string };
      R.sim.pagamentos(cred).find((x) => x.id === j.id)!.deleted = true;
      R.sim.pagamentos(cred).find((x) => x.id === p.externo)!.externalReference = j.externalReference;
      return new Response(JSON.stringify({ ...j, id: p.externo }), { status: resposta.status, headers: { "content-type": "application/json" } });
    }) as typeof R.sim.fetch;
    ok(await emitirPixDaParcela(R.deps({ fetch: mesmoId }), E.id, c2.parcelas[0]));
    const [cob2] = await cobrancas(R.db, c2.parcelas[0]);
    assert.equal(cob2.id_externo, p.externo, "duas cobranças locais com o mesmo id externo");
    assert.notEqual(cob2.id, p.cob.id);
    assert.equal(await conciliarCobranca(R.deps(), E.id, cob2.id), "PRONTO");
    const l2 = (await linhaAberta(R.db, c2.parcelas[0]))!;
    // Segundo clique: colisão com o recebimento da outra cobrança recusa tudo e desce a linha.
    assert.deepEqual(await R.clicar(E, l2), { ok: false, motivo: "CREDITO_JA_REGISTRADO" });
    assert.deepEqual(await recebimentos(R.db, c2.pagamento), [], "nada gravado no segundo pagamento");
    const desceu = (await linhaAberta(R.db, c2.parcelas[0]))!;
    assert.equal(desceu.tipo, "CONFERIR");
    assert.equal(desceu.evidencias[0], RECUSA_DE("CREDITO_JA_REGISTRADO"));
    assert.equal((await cobrancas(R.db, c2.parcelas[0]))[0].estado, "ATIVA");
    const mesmaReferencia = (await R.db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pagamento_recebimentos WHERE provedor_codigo = 'ASAAS_PIX' AND referencia_externa = (SELECT referencia_externa FROM pagamento_recebimentos WHERE id = $1::uuid)`,
      [r1.recebimentoId])).rows[0].n;
    assert.equal(mesmaReferencia, "1", "um recebimento só por id externo da conta");
    // Repetir o clique na primeira linha devolve o recebimento original.
    assert.deepEqual(await R.clicar(E, p.linha), { ok: true, recebimentoId: r1.recebimentoId, reutilizado: true });
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
  } finally {
    await R.fechar();
  }
});

test("G3: aviso depois da publicação recusa o clique (AVISO_NOVO); aviso durante a consulta da leitura impede publicar PRONTO", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-g3";
    const { E, conexao } = await R.empresa(cred);
    // a) PRONTO publicado com o contador 0; um aviso normal é processado (contador 1) e a pessoa clica na tela de antes.
    const p = await R.pronta(E, cred);
    assert.equal(p.linha.avisos, "0");
    assert.equal((await R.avisar(conexao, "evt_g3_a", "PAYMENT_UPDATED", p.externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.equal(await estadoDoEvento(R.db, "evt_g3_a"), "PROCESSADO");
    assert.equal(await avisosLigados(R.db, p.cob.id), 1);
    assert.deepEqual(await R.clicar(E, p.linha), { ok: false, motivo: "AVISO_NOVO" });
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], "nenhum recebimento");
    const l = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.equal(l.tipo, "CONFERIR");
    assert.equal(l.evidencias[0], RECUSA_DE("AVISO_NOVO"));
    // b) Aviso processado enquanto a leitura consulta o provedor: o contador sob trava não é o lido antes, nada é publicado.
    const q = await R.emitida(E);
    R.sim.pagar(cred, q.externo, { liquido: 98.5 });
    R.durante({ metodo: "GET", h: async () => {
      assert.equal((await R.avisar(conexao, "evt_g3_b", "PAYMENT_RECEIVED", q.externo)).status, 200);
      await processarEventosPendentes(R.deps(), E.id);
    } });
    assert.equal(await conciliarCobranca(R.deps(), E.id, q.cob.id), "SEM_ACAO");
    assert.equal(await linhaAberta(R.db, q.c.parcelas[0]), null, "nada publicado com o contador velho");
    assert.equal(await avisosLigados(R.db, q.cob.id), 1);
    // A leitura seguinte publica com o contador atual e o clique dessa sugestão grava.
    assert.equal(await conciliarCobranca(R.deps(), E.id, q.cob.id), "PRONTO");
    const lq = (await linhaAberta(R.db, q.c.parcelas[0]))!;
    assert.equal(lq.avisos, "1");
    ok(await R.clicar(E, lq));
    assert.equal((await recebimentos(R.db, q.c.pagamento)).length, 1);
  } finally {
    await R.fechar();
  }
});

test("G4: empresa, ator e permissão vêm da sessão provada; outra empresa não vê a linha; nenhum segredo no log", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-g4-segredo-a";
    const { E: A, conexao } = await R.empresa(cred);
    const { E: B } = await R.empresa("cred-g4-segredo-b");
    const logs: string[] = [];
    const d = R.deps({ log: (evento, dados) => { logs.push(JSON.stringify([evento, dados])); } });
    const e = await R.emitida(A);
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(d, A.id, e.cob.id), "PRONTO");
    const l = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    // Sessão de B na linha de A: não existe para B (clique e "Já conferi").
    const pedido = { linhaId: l.id, revisao: l.revisao };
    assert.deepEqual(await confirmarRecebimentoPix(d, sessaoDe(B), pedido, { token: B.token, requestId: randomUUID() }), { ok: false, motivo: "NAO_ENCONTRADA" });
    assert.deepEqual(await jaConferi(d, sessaoDe(B), pedido), { ok: false, motivo: "NAO_ENCONTRADA" });
    // Sessão de B que declara a empresa A: o tenant não se prova.
    await assert.rejects(confirmarRecebimentoPix(d, { ...B.sessao, empresa_ativa_id: A.id } as never, pedido, { token: B.token, requestId: randomUUID() }), /não comprova/);
    await assert.rejects(jaConferi(d, { ...B.sessao, empresa_ativa_id: A.id } as never, pedido), /não comprova/);
    const intacta = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    assert.deepEqual([intacta.tipo, intacta.revisao], ["PRONTO", l.revisao]);
    assert.deepEqual(await recebimentos(R.db, e.c.pagamento), []);
    // A pessoa de A confirma: o ator é ela; o log não carrega credencial, token da sessão nem segredos do aviso.
    const r = ok(await confirmarRecebimentoPix(d, sessaoDe(A), pedido, { token: A.token, requestId: randomUUID() }));
    const ator = (await R.db.query<{ por: string | null }>(`SELECT registrado_por_usuario_id::text AS por FROM pagamento_recebimentos WHERE id = $1::uuid`, [r.recebimentoId])).rows[0];
    assert.equal(ator.por, A.gestor);
    assert.ok(logs.length > 0, "houve log");
    for (const segredo of [cred, "cred-g4-segredo-b", A.token, B.token, conexao.tokenWebhook, conexao.codigoWebhook, CHAVE]) {
      assert.equal(logs.some((x) => x.includes(segredo)), false, "segredo no log");
    }
  } finally {
    await R.fechar();
  }
});

// ================================================================== r13 (rodada r14)
/** Fetch que troca um campo numérico da cobrança `externo` só numa fonte: o GET direto ou a busca pela referência. */
function umaFonteCom(real: Sim["fetch"], externo: string, fonte: "GET" | "BUSCA",
  campo: "value" | "netValue" | "paymentDate" | "clientPaymentDate" | "object" | "customer" | "invoiceNumber",
  valor: number | string | null | { literal: string }) {
  // r14 P1: { literal } entra no corpo como TEXTO (nunca JSON.stringify de Number, que já teria arredondado).
  const MARCA = "__literal_r14__";
  return (async (url: string, init: RequestInit) => {
    const resposta = await real(url, init);
    const u = new URL(url);
    const caminho = u.pathname.replace(/^\/v3/, "");
    const alvo = String(init.method ?? "GET") === "GET"
      && (fonte === "GET" ? caminho === "/payments/" + externo : caminho === "/payments" && u.searchParams.has("externalReference"));
    if (!alvo || resposta.status !== 200) return resposta;
    const j = await resposta.json() as Record<string, unknown> & { data?: Array<Record<string, unknown>> };
    const v = valor !== null && typeof valor === "object" ? MARCA : valor;
    if (fonte === "GET") j[campo] = v;
    else for (const item of j.data ?? []) if (item.id === externo) item[campo] = v;
    let corpo = JSON.stringify(j);
    if (valor !== null && typeof valor === "object") corpo = corpo.split(JSON.stringify(MARCA)).join(valor.literal);
    return new Response(corpo, { status: 200, headers: { "content-type": "application/json" } });
  }) as Sim["fetch"];
}

test("r13 P1 (G3): fração de centavo em só uma fonte (bruto ou líquido, no GET ou na busca) nunca vira o valor da outra; o clique recusa sem gravar", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r13-centavos";
    const { E } = await R.empresa(cred);
    // Vizinho a: pagoEm derivado igual nas duas fontes, mas um campo cru de data difere (paymentDate em outro dia) ou falta numa
    // fonte (clientPaymentDate nulo; pagoEm cai no paymentDate, que é o mesmo dia): divergente, o clique recusa.
    const casos = [["GET", "value", 100.000001], ["BUSCA", "value", 100.000001], ["GET", "netValue", 98.500001], ["BUSCA", "netValue", 98.500001],
      ["GET", "paymentDate", "2026-01-05"], ["BUSCA", "clientPaymentDate", null],
      // r14 P1: o literal que o JSON.parse arredondaria para o mesmo número da outra fonte (100 e 98.5), em texto no corpo.
      ["BUSCA", "value", { literal: "100.000000000000001" }], ["GET", "value", { literal: "100.000000000000001" }],
      ["GET", "netValue", { literal: "98.500000000000001" }], ["BUSCA", "netValue", { literal: "98.500000000000001" }],
      // r14 vizinho a: data impossível numa fonte.
      ["GET", "paymentDate", "2026-02-30"],
      // r14 vizinho b: chave repetida em campo comparado; ficar com a última (100) igualaria a outra fonte.
      ["GET", "value", { literal: "100.01,\"value\":100" }], ["BUSCA", "netValue", { literal: "1,\"netValue\":98.5" }]] as const;
    for (const [fonte, campo, valor] of casos) {
      const p = await R.pronta(E, cred);
      const d = R.deps({ fetch: umaFonteCom(R.sim.fetch, p.externo, fonte, campo, valor) });
      assert.deepEqual(await R.clicar(E, p.linha, d), { ok: false, motivo: "OBSERVACAO_DIFERENTE" }, fonte + " " + campo);
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], fonte + " " + campo + ": nada gravado");
      assert.equal((await linhaAberta(R.db, p.c.parcelas[0]))!.tipo, "CONFERIR", fonte + " " + campo);
    }
    // A leitura periódica com a fração numa fonte também nunca publica PRONTO.
    const e = await R.emitida(E);
    R.sim.pagar(cred, e.externo, { liquido: 98.5 });
    assert.notEqual(await conciliarCobranca(R.deps({ fetch: umaFonteCom(R.sim.fetch, e.externo, "BUSCA", "value", 100.000001) }), E.id, e.cob.id), "PRONTO");
    assert.notEqual((await linhaAberta(R.db, e.c.parcelas[0]))?.tipo, "PRONTO");
  } finally {
    await R.fechar();
  }
});

test("r21 P1 (G3): GET ou item da busca declarando outro recurso (object) ou outro customer/invoiceNumber: o clique recusa sem gravar", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r21-object";
    const { E } = await R.empresa(cred);
    const casos = [["GET", "object", "customer"], ["BUSCA", "object", "customer"], ["GET", "object", 1],
      ["GET", "customer", "cus_outro"], ["BUSCA", "invoiceNumber", "000123"]] as const;
    for (const [fonte, campo, valor] of casos) {
      const p = await R.pronta(E, cred);
      const d = R.deps({ fetch: umaFonteCom(R.sim.fetch, p.externo, fonte, campo, valor) });
      const r = await R.clicar(E, p.linha, d);
      assert.equal(r.ok, false, fonte + " " + campo);
      assert.deepEqual(r, { ok: false, motivo: "OBSERVACAO_DIFERENTE" }, fonte + " " + campo);
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], fonte + " " + campo + ": nada gravado");
      assert.notEqual((await linhaAberta(R.db, p.c.parcelas[0]))?.tipo, "PRONTO", fonte + " " + campo);
    }
    // Controle: o mesmo caminho sem mudança grava (o simulador já manda object "payment").
    const p = await R.pronta(E, cred);
    assert.equal((await R.clicar(E, p.linha, R.deps({ fetch: umaFonteCom(R.sim.fetch, p.externo, "GET", "object", "payment") }))).ok, true);
  } finally {
    await R.fechar();
  }
});

test("r22 P1 (r23, G3): 206 em /refunds, envelope de outro recurso na busca ou em /refunds: o clique recusa sem gravar recebimento", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r23-envelope";
    const { E } = await R.empresa(cred);
    /** Troca a resposta de /refunds ou da busca pela referência (GET) pela que o caso monta a partir da do simulador. */
    const trocar = (alvo: "REFUNDS" | "BUSCA", montar: (o: Record<string, unknown>) => Response) => (async (url: string, init: RequestInit) => {
      const r = await R.sim.fetch(url, init);
      const u = new URL(url);
      const eh = String(init.method ?? "GET") === "GET"
        && (alvo === "REFUNDS" ? u.pathname.endsWith("/refunds") : u.pathname.endsWith("/payments") && u.searchParams.has("externalReference"));
      return eh ? montar(await r.json() as Record<string, unknown>) : r;
    }) as Deps["fetch"];
    const JSON_CT = { "content-type": "application/json" };
    const casos: Array<[string, "REFUNDS" | "BUSCA", (o: Record<string, unknown>) => Response]> = [
      ["206 em /refunds com corpo vazio", "REFUNDS", () => new Response(JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }), { status: 206, headers: JSON_CT })],
      ["busca com envelope customer e o pagamento em data", "BUSCA", (o) => new Response(JSON.stringify({ ...o, object: "customer" }), { status: 200, headers: JSON_CT })],
      ["/refunds com envelope customer e data vazio", "REFUNDS", (o) => new Response(JSON.stringify({ ...o, object: "customer" }), { status: 200, headers: JSON_CT })],
      ["/refunds sem Content-Type JSON", "REFUNDS", (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "text/plain" } })],
    ];
    for (const [rotulo, alvo, montar] of casos) {
      const p = await R.pronta(E, cred);
      const r = await R.clicar(E, p.linha, R.deps({ fetch: trocar(alvo, montar) }));
      assert.deepEqual(r, { ok: false, motivo: "OBSERVACAO_DIFERENTE" }, rotulo);
      assert.deepEqual(await recebimentos(R.db, p.c.pagamento), [], rotulo + ": nada gravado");
      assert.notEqual((await linhaAberta(R.db, p.c.parcelas[0]))?.tipo, "PRONTO", rotulo);
      assert.equal((await cobrancas(R.db, p.c.parcelas[0]))[0].estado, "ATIVA", rotulo + ": a cobrança segue sem recebimento");
    }
    // Controle: o mesmo caminho com o envelope "list" (o do simulador) grava.
    const p = await R.pronta(E, cred);
    assert.equal((await R.clicar(E, p.linha, R.deps({ fetch: trocar("REFUNDS", (o) => new Response(JSON.stringify(o), { status: 200, headers: JSON_CT })) }))).ok, true);
  } finally {
    await R.fechar();
  }
});

test("sandbox 19/12/2026: /refunds sem devolução com data null (corpo literal do Asaas) deixa o clique gravar; data null sem totalCount recusa sem gravar", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-sandbox-data-nula";
    const { E } = await R.empresa(cred);
    const JSON_CT = { "content-type": "application/json" };
    let servidos = 0;
    const refundsCom = (corpo: string) => (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      if (String(init.method ?? "GET") === "GET" && u.pathname.endsWith("/refunds")) {
        await R.sim.fetch(url, init);
        servidos += 1;
        return new Response(corpo, { status: 200, headers: JSON_CT });
      }
      return R.sim.fetch(url, init);
    }) as Deps["fetch"];
    // Variação (totalCount ausente): a releitura do clique não prova zero devoluções = recusa sem gravar.
    const v = await R.pronta(E, cred);
    const recusa = await R.clicar(E, v.linha, R.deps({ fetch: refundsCom('{"object":"list","hasMore":false,"limit":100,"offset":0,"data":null}') }));
    assert.deepEqual(recusa, { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, v.c.pagamento), [], "variação: nada gravado");
    assert.ok(servidos > 0, "a variação chegou ao adaptador");
    // Formato real: grava um recebimento CONFIRMADO e a parcela fica PAGA.
    servidos = 0;
    const p = await R.pronta(E, cred);
    const r = ok(await R.clicar(E, p.linha, R.deps({ fetch: refundsCom('{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}') })));
    assert.ok(servidos > 0, "o corpo literal chegou ao adaptador");
    const recs = await recebimentos(R.db, p.c.pagamento);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].id, r.recebimentoId);
    assert.equal(recs[0].status, "CONFIRMADO");
    assert.equal(await statusParcela(R.db, p.c.parcelas[0]), "PAGA");
  } finally {
    await R.fechar();
  }
});

test("r22 P2 (r23): a equipe lê as linhas abertas da própria empresa, paginadas; outra empresa não vê; linha fechada sai; linhaId e revisão servem às duas resoluções", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const credA = "cred-r23-lista-a";
    const credB = "cred-r23-lista-b";
    const { E: A } = await R.empresa(credA);
    const { E: B } = await R.empresa(credB);
    const prontas = [await R.pronta(A, credA), await R.pronta(A, credA), await R.pronta(A, credA)];
    // Uma linha CONFERIR em A (sem sugestão) e uma PRONTO em B.
    const conf = await R.emitida(A);
    await R.gravarLinha(conf.cob, A, conf.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["SEM_CONCLUSAO:teste"] });
    const deB = await R.pronta(B, credB);
    const estado = async () => (await R.db.query<{ n: string }>(`SELECT md5(string_agg(id::text || estado || tipo || revisao::text, ',' ORDER BY id)) AS n FROM pix_a_conferir`)).rows[0].n;
    const antes = await estado();

    // Paginação: 2 + 2, ordem estável (abertura, id), sem repetir nem pular.
    const p1 = ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { limite: 2 }));
    assert.equal(p1.linhas.length, 2);
    assert.ok(p1.proximo);
    const p2 = ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { limite: 2, depois: p1.proximo }));
    assert.equal(p2.linhas.length, 2);
    assert.equal(p2.proximo, null);
    const todas = [...p1.linhas, ...p2.linhas];
    assert.equal(new Set(todas.map((l) => l.linhaId)).size, 4);
    assert.deepEqual(todas.map((l) => l.abertaEm), [...todas.map((l) => l.abertaEm)].sort());
    assert.deepEqual(ok(await linhasAbertasPix(R.deps(), sessaoDe(A))).linhas, todas, "página padrão = as mesmas, na mesma ordem");
    // Filtro por contrato (aviso no contrato e na festa): só as dele; de outra empresa, nada; id inválido recusa.
    const doContrato = ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { contratoId: conf.c.contrato }));
    assert.deepEqual(doContrato.linhas, todas.filter((l) => l.contratoId === conf.c.contrato));
    assert.equal(doContrato.linhas.length, 1);
    assert.deepEqual(ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { contratoId: deB.c.contrato })).linhas, []);
    assert.deepEqual(await linhasAbertasPix(R.deps(), sessaoDe(A), { contratoId: "x" }), { ok: false, motivo: "PEDIDO_INVALIDO" });
    // Campos: parcela, contrato, cobrança, valor e a sugestão gravada (PRONTO); CONFERIR sem sugestão.
    const pr = todas.find((l) => l.parcelaId === prontas[0].c.parcelas[0])!;
    assert.equal(pr.tipo, "PRONTO");
    assert.equal(pr.contratoId, prontas[0].c.contrato);
    assert.equal(pr.pagamentoId, prontas[0].c.pagamento);
    assert.equal(pr.cobrancaId, prontas[0].cob.id);
    assert.deepEqual([pr.numeroParcela, pr.valorCentavos, pr.vencimento, pr.parcelaVencimento], [1, 10000, FUTURO, FUTURO]);
    assert.deepEqual(pr.sugestao && [pr.sugestao.pagamentoProvedorId, pr.sugestao.valorCentavos, pr.sugestao.taxaCentavos], [prontas[0].externo, 10000, 150]);
    assert.equal(pr.revisao, prontas[0].linha.revisao);
    const cf = todas.find((l) => l.parcelaId === conf.c.parcelas[0])!;
    assert.deepEqual([cf.tipo, cf.sugestao, cf.evidencias], ["CONFERIR", null, ["SEM_CONCLUSAO:teste"]]);
    // Nada de documento, credencial ou token no que volta.
    const texto = JSON.stringify(todas);
    for (const segredo of [credA, credB, A.token, B.token, CPF]) assert.equal(texto.includes(segredo), false, "segredo na lista");
    // Só leitura: nenhuma linha mudou (estado, tipo, revisão) e nenhum recebimento.
    assert.equal(await estado(), antes, "a leitura não muda nada");
    for (const p of prontas) assert.deepEqual(await recebimentos(R.db, p.c.pagamento), []);

    // B vê só a sua; a sessão de B declarando A não se prova; cursor de A não abre nada de A para B.
    const doB = ok(await linhasAbertasPix(R.deps(), sessaoDe(B)));
    assert.deepEqual(doB.linhas.map((l) => l.cobrancaId), [deB.cob.id]);
    // O cursor é só posição (abertura, id): com o de A, B continua vendo apenas as próprias linhas.
    for (const l of ok(await linhasAbertasPix(R.deps(), sessaoDe(B), { limite: 100, depois: p1.proximo })).linhas) assert.equal(l.cobrancaId, deB.cob.id);
    await assert.rejects(linhasAbertasPix(R.deps(), { ...B.sessao, empresa_ativa_id: A.id } as never), /não comprova/);
    // RLS no papel sem BYPASSRLS: a mesma leitura de B, com a consulta da lista rodando como esse papel (a prova de tenant
    // roda antes, como dono), também não vê A; transação desfeita.
    const comPapel: Deps["transacao"] = async (trabalho) => {
      await R.db.query("BEGIN");
      try {
        await R.db.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kidmais166_teste_rls') THEN CREATE ROLE kidmais166_teste_rls NOLOGIN; END IF; END $$`);
        // C2: a lista também lê os nomes (cliente, festa) e o total de parcelas.
        await R.db.query("GRANT SELECT ON pix_a_conferir, parcela_cobrancas_pix, pagamentos, contrato_versoes, contratos, fechamentos, pacotes, clientes, pagamento_parcelas TO kidmais166_teste_rls");
        const base = executor(R.db);
        let trocou = false;
        const comTroca = { ...base, query: async (sql: string, params?: unknown[]) => {
          if (!trocou && sql.includes("FROM pix_a_conferir l")) {
            trocou = true;
            await R.db.query("SET LOCAL ROLE kidmais166_teste_rls");
            const papel = (await R.db.query<{ b: boolean; s: boolean }>("SELECT rolbypassrls AS b, rolsuper AS s FROM pg_roles WHERE rolname = current_user")).rows[0];
            assert.deepEqual(papel, { b: false, s: false });
            try {
              return await base.query(sql, params as never);
            } finally {
              await R.db.query("RESET ROLE");
            }
          }
          return base.query(sql, params as never);
        } } as DbExecutor;
        const r = await trabalho(comTroca);
        assert.equal(trocou, true, "a consulta da lista rodou com o papel restrito");
        return r;
      } finally {
        await R.db.query("ROLLBACK");
      }
    };
    assert.deepEqual(ok(await linhasAbertasPix(R.deps({ transacao: comPapel }), sessaoDe(B))).linhas.map((l) => l.cobrancaId), [deB.cob.id]);
    assert.equal(ok(await linhasAbertasPix(R.deps({ transacao: comPapel }), sessaoDe(A))).linhas.length, 4);
    // Pedido inválido.
    for (const pedido of [{ limite: 0 }, { limite: 101 }, { limite: 1.5 }, { limite: Number.NaN }, { depois: "lixo!" }, { depois: Buffer.from("2026-01-01|x").toString("base64url") }]) {
      assert.deepEqual(await linhasAbertasPix(R.deps(), sessaoDe(A), pedido), { ok: false, motivo: "PEDIDO_INVALIDO" }, JSON.stringify(pedido));
    }
    // r23 P2: instante impossível no cursor = PEDIDO_INVALIDO antes de abrir transação (a transação aqui falha se aberta).
    const cursor = (instante: string) => Buffer.from(instante + "|" + randomUUID(), "utf8").toString("base64url");
    const semTransacao = R.deps({ transacao: async () => { throw new Error("não devia abrir transação"); } });
    for (const instante of ["2026-02-30T12:00:00.000000Z", "2026-13-01T12:00:00.000000Z", "2026-01-01T24:00:00.000000Z", "2026-01-01T12:60:00.000000Z",
      "2026-01-01T12:00:60.000000Z", "2027-02-29T12:00:00.000000Z", "2026-04-31T00:00:00.000000Z", "0000-01-01T00:00:00.000000Z", "2026-00-10T00:00:00.000000Z",
      "2026-01-00T00:00:00.000000Z", "2026-01-01T12:00:00.000Z"]) {
      assert.deepEqual(await linhasAbertasPix(semTransacao, sessaoDe(A), { depois: cursor(instante) }), { ok: false, motivo: "PEDIDO_INVALIDO" }, instante);
    }
    // Instantes reais passam (29/02 de ano bissexto, último microssegundo do dia): depois deles não há linha aberta de A.
    for (const instante of ["2028-02-29T12:00:00.000000Z", "2099-12-31T23:59:59.999999Z"]) {
      assert.deepEqual(ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { depois: cursor(instante) })).linhas, [], instante);
    }
    // E o cursor antigo (antes de tudo) devolve as 4, mostrando que o instante é usado com os microssegundos.
    assert.equal(ok(await linhasAbertasPix(R.deps(), sessaoDe(A), { depois: cursor("2000-02-29T00:00:00.000000Z") })).linhas.length, 4);

    // O linhaId e a revisão devolvidos servem às duas resoluções; a linha fechada sai da lista.
    const r = ok(await confirmarRecebimentoPix(R.deps(), sessaoDe(A), { linhaId: pr.linhaId, revisao: pr.revisao }, { token: A.token, requestId: randomUUID() }));
    assert.ok(r.recebimentoId);
    ok(await jaConferi(R.deps(), sessaoDe(A), { linhaId: cf.linhaId, revisao: cf.revisao }));
    const depois = ok(await linhasAbertasPix(R.deps(), sessaoDe(A)));
    assert.deepEqual(depois.linhas.map((l) => l.linhaId).sort(), todas.filter((l) => l !== pr && l !== cf).map((l) => l.linhaId).sort());
  } finally {
    await R.fechar();
  }
});

test("r23 P2: linha que desceu de PRONTO para CONFERIR (leitura divergente) aparece na lista sem a sugestão antiga", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r23-desceu";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const antes = ok(await linhasAbertasPix(R.deps(), sessaoDe(E))).linhas.find((l) => l.linhaId === p.linha.id)!;
    assert.equal(antes.tipo, "PRONTO");
    assert.ok(antes.sugestao, "PRONTO traz a sugestão");
    // O clique com uma fonte divergente recusa e a linha desce para CONFERIR, guardando no banco os campos da sugestão antiga.
    assert.deepEqual(await R.clicar(E, p.linha, R.deps({ fetch: umaFonteCom(R.sim.fetch, p.externo, "BUSCA", "value", 100.000001) })),
      { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    const banco = (await R.db.query<{ tipo: string; sug: string | null }>(`SELECT tipo, sugestao_pagamento_id AS sug FROM pix_a_conferir WHERE id = $1::uuid`, [p.linha.id])).rows[0];
    assert.equal(banco.tipo, "CONFERIR");
    assert.equal(banco.sug, p.externo, "o cenário do Astra: o banco conserva a sugestão antiga");
    const desceu = ok(await linhasAbertasPix(R.deps(), sessaoDe(E))).linhas.find((l) => l.linhaId === p.linha.id)!;
    assert.equal(desceu.tipo, "CONFERIR");
    assert.equal(desceu.sugestao, null, "a lista nunca devolve a sugestão de uma linha que não é PRONTO");
    assert.ok(desceu.revisao > antes.revisao);
    // A linha segue utilizável para "Já conferi" com a revisão devolvida.
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: desceu.linhaId, revisao: desceu.revisao }));
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("r13 P2: reserva INCERTA cuja busca devolve id já gravado em outra cobrança da MESMA conexão vai a CONFERIR (sem repetir sem fim); 'Já conferi' aposenta só ela", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r13-colisao";
    const { E } = await R.empresa(cred);
    // a) Recuperação da emissão pela conciliação.
    const a = await R.emitida(E);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
    await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    const [reserva] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([reserva.estado, reserva.id_externo], ["INCERTA", null]);
    // O provedor passa a mostrar, com a referência da reserva, o id que já é da cobrança `a` (mesma conexão).
    for (const x of R.sim.pagamentos(cred)) if (x.externalReference === reserva.id) x.externalReference = randomUUID();
    R.sim.pagamentos(cred).find((x) => x.id === a.externo)!.externalReference = reserva.id;
    for (let i = 0; i < 2; i += 1) assert.equal(await conciliarCobranca(R.deps(), E.id, reserva.id), "CONFERIR", "rodada " + (i + 1) + ": sem desfazer nem repetir");
    const [r1] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([r1.estado, r1.id_externo], ["INCERTA", null], "a reserva não recebe o id da outra");
    const [a1] = await cobrancas(R.db, a.c.parcelas[0]);
    assert.deepEqual([a1.estado, a1.id_externo], ["ATIVA", a.externo], "o vínculo original é preservado");
    const linha = (await linhaAberta(R.db, c.parcelas[0]))!;
    assert.equal(linha.tipo, "CONFERIR");
    assert.ok(linha.evidencias.includes("ID_DE_OUTRA_COBRANCA:" + a.externo), JSON.stringify(linha.evidencias));
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: linha.id, revisao: linha.revisao }));
    const [r2] = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual([r2.estado, r2.motivo], ["CANCELADA", "VISTO"], "a reserva em conflito é aposentada");
    const [a2] = await cobrancas(R.db, a.c.parcelas[0]);
    assert.deepEqual([a2.estado, a2.id_externo], ["ATIVA", a.externo], "a outra cobrança segue intacta");
    // b) Vizinho: a própria emissão recebe do POST um id já gravado em outra cobrança da mesma conexão.
    const b = await R.emitida(E);
    const c3 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const idRepetido = (async (url: string, init: RequestInit) => {
      const resposta = await R.sim.fetch(url, init);
      if (String(init.method ?? "GET") !== "POST" || !new URL(url).pathname.endsWith("/payments")) return resposta;
      const j = await resposta.json() as { id: string; externalReference: string };
      R.sim.pagamentos(cred).find((x) => x.id === j.id)!.externalReference = randomUUID();
      R.sim.pagamentos(cred).find((x) => x.id === b.externo)!.externalReference = j.externalReference;
      return new Response(JSON.stringify({ ...j, id: b.externo }), { status: resposta.status, headers: { "content-type": "application/json" } });
    }) as typeof R.sim.fetch;
    const r = await emitirPixDaParcela(R.deps({ fetch: idRepetido }), E.id, c3.parcelas[0]);
    const [incerta] = await cobrancas(R.db, c3.parcelas[0]);
    assert.deepEqual(r, { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: incerta.id });
    assert.deepEqual([incerta.estado, incerta.id_externo], ["INCERTA", null], "a emissão não grava o id da outra");
    assert.equal(await conciliarCobranca(R.deps(), E.id, incerta.id), "CONFERIR");
    const l3 = (await linhaAberta(R.db, c3.parcelas[0]))!;
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l3.id, revisao: l3.revisao }));
    assert.equal((await cobrancas(R.db, c3.parcelas[0]))[0].estado, "CANCELADA");
    assert.deepEqual((await cobrancas(R.db, b.c.parcelas[0])).map((x) => [x.estado, x.id_externo]), [["ATIVA", b.externo]]);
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
      await recusa("pix_a_conferir", "resolucao = 'VISTO'", "kidmais166_conferir_resolucao");
      // Só duas resoluções: CONFIRMADO (com o recebimento) e VISTO (sem recebimento); as cortadas não existem mais.
      await aceita("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'VISTO', resolvido_por = $1::uuid, resolvido_em = now()", [u]);
      await aceita("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', recebimento_id = gen_random_uuid(), resolvido_por = $1::uuid, resolvido_em = now()", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'VISTO', resolvido_por = $1::uuid", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'VISTO', resolvido_em = now()", "kidmais166_conferir_resolucao");
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'VISTO', recebimento_id = gen_random_uuid(), resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      await recusa("pix_a_conferir", "estado = 'RESOLVIDO', resolvido_por = $1::uuid, resolvido_em = now()", "kidmais166_conferir_resolucao", [u]);
      for (const cortada of ["NAO_ERA_PAGAMENTO", "REGISTRADO_MANUAL"]) {
        await db.query("SAVEPOINT r11");
        const erro = await db.query(`UPDATE r11_pix_a_conferir SET estado = 'RESOLVIDO', resolucao = $2, recebimento_id = gen_random_uuid(), resolvido_por = $1::uuid, resolvido_em = now()`,
          [u, cortada]).then(() => null, (e: { code?: string }) => e);
        await db.query("ROLLBACK TO SAVEPOINT r11");
        assert.equal(erro?.code, "23514", cortada + " não é resolução");
      }
      // Sugestão inteira ou nenhuma, contador de avisos incluído (a CONFERIR também); a PRONTO exige a sugestão com o contador.
      await aceita("pix_a_conferir", "tipo = 'CONFERIR', sugestao_pagamento_id = NULL, sugestao_valor_centavos = NULL, sugestao_taxa_centavos = NULL, sugestao_pago_em = NULL, sugestao_avisos = NULL");
      await recusa("pix_a_conferir", "tipo = 'CONFERIR', sugestao_taxa_centavos = NULL", "kidmais166_conferir_sugestao");
      await recusa("pix_a_conferir", "tipo = 'CONFERIR', sugestao_pago_em = NULL", "kidmais166_conferir_sugestao");
      await recusa("pix_a_conferir", "tipo = 'CONFERIR', sugestao_avisos = NULL", "kidmais166_conferir_sugestao");
      await recusa("pix_a_conferir", "sugestao_pagamento_id = NULL, sugestao_valor_centavos = NULL, sugestao_taxa_centavos = NULL, sugestao_pago_em = NULL, sugestao_avisos = NULL",
        "kidmais166_conferir_pronto");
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

// ------------------------------------------------------------------ r25

/**
 * Situação comercial pela linha de assinatura (067): sem linha = COMPLETO; teste vencido há 100 dias = BLOQUEADO; há 10 =
 * SOMENTE_LEITURA; vigente = COMPLETO. A guarda da 068 só deixa o fim do teste AVANÇAR (e o início é imutável), então
 * cada empresa só anda BLOQUEADO → SOMENTE_LEITURA → COMPLETO, ou de sem linha para qualquer um.
 */
async function nivelComercial(db: Client, empresa: string, nivel: "COMPLETO" | "SOMENTE_LEITURA" | "BLOQUEADO") {
  const fim = nivel === "COMPLETO" ? "-25 days" : nivel === "SOMENTE_LEITURA" ? "10 days" : "100 days";
  await db.query(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim)
    VALUES ($1::uuid, 'TESTE', clock_timestamp() - interval '130 days', clock_timestamp() - $2::interval)
    ON CONFLICT (empresa_id) DO UPDATE SET teste_fim = EXCLUDED.teste_fim`, [empresa, fim]);
}
/** Outra sessão vigente da mesma pessoa na mesma empresa (token próprio). */
async function novaSessao(db: Client, E: Empresa): Promise<Empresa> {
  const token = randomBytes(32).toString("base64url");
  const id = await umId(db, `INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
    VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours', $4::uuid) RETURNING id`,
  [E.gestor, hashToken(token), hashToken(randomBytes(32).toString("base64url")), E.id]);
  return { ...E, token, sessao: { ...E.sessao, id, autenticado_em: new Date().toISOString() } };
}

test("r25 G1: SOMENTE_LEITURA não confirma nem fecha linha (zero chamada ao provedor, nada alterado), lê a lista; BLOQUEADO nem lê; emissão e conexão só com COMPLETO", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r25-g1";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const parcela = p.c.parcelas[0];
    const pedido = { linhaId: p.linha.id, revisao: p.linha.revisao };
    const estado = async (parc: string, pagamento: string) => ({
      linha: await linhaAberta(R.db, parc), cobrancas: await cobrancas(R.db, parc), recebimentos: await recebimentos(R.db, pagamento), parcela: await statusParcela(R.db, parc),
    });
    const antes = await estado(parcela, p.c.pagamento);
    const SEM = { ok: false, motivo: "ASSINATURA_NECESSARIA" };
    const c3 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const suspensa = async () => {
      const posts = postsDeCobranca(R.sim);
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c3.parcelas[0]), { ok: false, motivo: "EMISSAO_SUSPENSA" });
      assert.equal(postsDeCobranca(R.sim), posts, "nenhum POST");
      assert.deepEqual(await cobrancas(R.db, c3.parcelas[0]), [], "nada reservado");
    };

    // a) BLOQUEADO: nem a lista; nada confirma nem emite.
    await nivelComercial(R.db, E.id, "BLOQUEADO");
    const chamadas = R.sim.chamadas.length;
    assert.deepEqual(await linhasAbertasPix(R.deps(), sessaoDe(E)), SEM);
    assert.deepEqual(await R.clicar(E, p.linha), SEM);
    await suspensa();

    // b) SOMENTE_LEITURA com sessão válida e linha PRONTO: recusa antes da consulta externa; nada muda.
    await nivelComercial(R.db, E.id, "SOMENTE_LEITURA");
    assert.deepEqual(await R.clicar(E, p.linha), SEM);
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), pedido), SEM);
    assert.equal(R.sim.chamadas.length, chamadas, "nenhuma chamada ao provedor");
    assert.deepEqual(await estado(parcela, p.c.pagamento), antes, "linha, cobrança, recebimentos e parcela intactos");
    // A lista é leitura do financeiro: SOMENTE_LEITURA lê.
    assert.deepEqual(ok(await linhasAbertasPix(R.deps(), sessaoDe(E))).linhas.map((l) => l.linhaId), [p.linha.id]);
    await suspensa();

    // c) Mudança para SOMENTE_LEITURA DURANTE a consulta externa do clique (outra empresa, sem linha de assinatura =
    // COMPLETO): a transação que grava recusa; nada gravado.
    const credB = "cred-r25-g1-b";
    const { E: B } = await R.empresa(credB);
    const pb = await R.pronta(B, credB);
    const antesB = await estado(pb.c.parcelas[0], pb.c.pagamento);
    let mudou = false;
    R.durante({ metodo: "GET", caminho: "/payments", h: async () => { await nivelComercial(R.db2, B.id, "SOMENTE_LEITURA"); mudou = true; } });
    assert.deepEqual(await R.clicar(B, pb.linha), SEM);
    assert.equal(mudou, true, "a situação mudou durante a consulta externa");
    assert.deepEqual(await estado(pb.c.parcelas[0], pb.c.pagamento), antesB, "nada gravado na transação que recusou");

    // d) A empresa A volta a COMPLETO: o mesmo clique grava (a assinatura era a única barreira), com a data civil (r25 P2).
    await nivelComercial(R.db, E.id, "COMPLETO");
    const r = ok(await R.clicar(E, p.linha));
    const gravado = (await R.db.query<{ em: string; financeiro: string }>(
      `SELECT to_char(rec.recebido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS em, ${sqlDataRecebimento("rec", "ver")}::text AS financeiro
         FROM pagamento_recebimentos rec JOIN pagamentos pag ON pag.id = rec.pagamento_id JOIN contrato_versoes ver ON ver.id = pag.contrato_versao_id
        WHERE rec.id = $1::uuid`, [r.recebimentoId])).rows[0];
    assert.deepEqual(gravado, { em: `${HOJE}T00:00:00`, financeiro: HOJE }, "convenção da baixa manual, lida pelo Financeiro no dia do Pix");

    // e) Conexão (empresa B, em SOMENTE_LEITURA): desconectar segue permitido (segurança); conectar recusa sem detalhe.
    await desconectarProvedorPix(R.deps(), sessaoDe(B), B.id, { requestId: randomUUID() });
    const conexoes = async () => (await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [B.id])).rows[0].n;
    const n = await conexoes();
    const chamadasConectar = R.sim.chamadas.length;
    await assert.rejects(conectarProvedorPix(R.deps(), sessaoDe(B), B.id, { credencial: credB, provedor: "FALSO" }, { requestId: randomUUID() }),
      (e: { code?: string; httpStatus?: number; message?: string }) => e.code === "ASSINATURA_NECESSARIA" && e.httpStatus === 402 && !/SOMENTE_LEITURA|TESTE|nivel/i.test(String(e.message)));
    assert.equal(await conexoes(), n, "nenhuma conexão nova");
    assert.equal(R.sim.chamadas.length, chamadasConectar, "recusa antes de validar a chave no provedor");
    await nivelComercial(R.db, B.id, "COMPLETO");
    await conectarProvedorPix(R.deps(), sessaoDe(B), B.id, { credencial: credB, provedor: "FALSO" }, { requestId: randomUUID() });
  } finally {
    await R.fechar();
  }
});

test("r25 G4: sessão sem id, com id inválido ou revogada (membership ativa) recusa as cinco ações, inclusive o retorno idempotente; a vigente passa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r25-g4";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const pedido = { linhaId: p.linha.id, revisao: p.linha.revisao };
    const naoComprova = /não comprova/;
    const todas = (s: never, F: Empresa) => [
      () => confirmarRecebimentoPix(R.deps(), s, pedido, { token: F.token, requestId: randomUUID() }),
      () => jaConferi(R.deps(), s, pedido),
      () => linhasAbertasPix(R.deps(), s),
      () => desconectarProvedorPix(R.deps(), s, E.id, { requestId: randomUUID() }),
      () => conectarProvedorPix(R.deps(), s, E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() }),
    ];
    const chamadas = R.sim.chamadas.length;
    for (const sessao of [{ ...E.sessao, id: undefined }, { ...E.sessao, id: "nao-e-uuid" }, { ...E.sessao, empresa_ativa_id: undefined }])
      for (const [i, acao] of todas(sessao as never, E).entries()) await assert.rejects(acao(), naoComprova, `ação ${i}`);
    assert.equal(R.sim.chamadas.length, chamadas, "nenhuma chamada ao provedor");
    assert.equal((await linhaAberta(R.db, p.c.parcelas[0]))!.tipo, "PRONTO");

    // Vigente passa; depois de revogada (membership segue ativa) nada passa, nem o clique repetido já gravado.
    const r = ok(await R.clicar(E, p.linha));
    await R.db.query(`UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE id = $1::uuid`, [E.sessao.id]);
    const ativa = (await R.db.query<{ status: string }>(`SELECT status FROM memberships WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid`, [E.gestor, E.id])).rows[0];
    assert.equal(ativa.status, "ATIVA");
    const depoisDoClique = R.sim.chamadas.length;
    for (const [i, acao] of todas(sessaoDe(E), E).entries()) await assert.rejects(acao(), naoComprova, `revogada, ação ${i}`);
    assert.equal(R.sim.chamadas.length, depoisDoClique, "revogada: nenhuma chamada ao provedor");
    // Outra sessão vigente: o idempotente devolve o mesmo recebimento e a lista lê.
    const E2 = await novaSessao(R.db, E);
    assert.deepEqual(await R.clicar(E2, p.linha), { ok: true, recebimentoId: r.recebimentoId, reutilizado: true });
    ok(await linhasAbertasPix(R.deps(), sessaoDe(E2)));
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1);
  } finally {
    await R.fechar();
  }
});

test("r25 P2 emissão: falha antes do POST /payments (conferência que cai) é FALHOU e libera nova emissão; falha depois do envio continua INCERTA", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r25-emissao";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: somarDias(FUTURO, 30) }]);
    // A transação seguinte ao POST /customers é a conferência imediatamente antes do POST /payments: cai uma vez.
    let caiu = false;
    const base = transacaoReal(R.db);
    const transacao: Deps["transacao"] = async (t) => {
      if (!caiu && R.sim.chamadas.some((x) => x.metodo === "POST" && x.caminho === "/customers")) { caiu = true; throw new Error("conexão com o banco caiu"); }
      return base(t);
    };
    const r1 = await emitirPixDaParcela(R.deps({ transacao }), E.id, c.parcelas[0]);
    assert.equal(caiu, true);
    assert.deepEqual(r1, { ok: false, motivo: "PIX_INDISPONIVEL", cobrancaId: (await cobrancas(R.db, c.parcelas[0]))[0].id });
    assert.equal(postsDeCobranca(R.sim), 0, "nenhum POST /payments");
    assert.deepEqual((await cobrancas(R.db, c.parcelas[0])).map((x) => x.estado), ["FALHOU"]);
    // Nova emissão em seguida: sai normalmente.
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    assert.equal(postsDeCobranca(R.sim), 1);
    assert.deepEqual((await cobrancas(R.db, c.parcelas[0])).map((x) => x.estado), ["FALHOU", "ATIVA"]);

    // Depois do envio (tempo esgotado no POST /payments): INCERTA, nunca repete o POST.
    R.sim.proxima("TEMPO_ESGOTADO", { metodo: "POST", caminho: /\/payments$/ });
    const r2 = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[1]);
    assert.equal(r2.ok, false);
    assert.equal((r2 as { motivo: string }).motivo, "PIX_EM_ANDAMENTO");
    assert.equal(postsDeCobranca(R.sim), 2);
    assert.deepEqual((await cobrancas(R.db, c.parcelas[1])).map((x) => x.estado), ["INCERTA"]);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[1]), { ok: false, motivo: "PIX_EM_ANDAMENTO", cobrancaId: (await cobrancas(R.db, c.parcelas[1]))[0].id });
    assert.equal(postsDeCobranca(R.sim), 2, "a INCERTA não reenvia");
  } finally {
    await R.fechar();
  }
});

test("r25 P2 data efetiva: a data gravada é lida pelo Financeiro (sqlDataRecebimento) no dia do Pix, em qualquer hora do clique", { skip: !opt(), timeout: 120_000 }, async () => {
  const db = await conectarDescartavel({ travar: false }) as unknown as Client;
  try {
    const lerFinanceiro = async (instante: string) => (await db.query<{ d: string }>(
      `SELECT ${sqlDataRecebimento("rec", "ver")}::text AS d
         FROM (SELECT $1::timestamptz AS recebido_em, 'PIX'::text AS meio_pagamento, '{"forma":"PIX"}'::jsonb AS metadata_provedor, 'x'::text AS chave_idempotencia) rec
        CROSS JOIN (SELECT gen_random_uuid() AS contrato_id) ver`, [instante])).rows[0].d;
    const casos: Array<[string, string]> = [
      ["2026-12-31", "2027-01-01T00:00:00.000Z"], ["2026-12-31", "2027-01-01T02:59:00.000Z"], ["2026-12-31", "2027-01-01T03:01:00.000Z"],
      ["2026-11-30", "2026-12-01T00:00:00.000Z"], ["2026-11-30", "2026-12-01T02:59:00.000Z"], ["2026-11-30", "2026-12-01T03:01:00.000Z"],
      ["2026-12-15", "2026-12-15T15:00:00.000Z"], ["2026-12-15", "2026-12-20T15:00:00.000Z"],
    ];
    for (const [pagoEm, clique] of casos) {
      const d = dadosDoCredito({ id: "pay_x", status: "RECEIVED", billingType: "PIX", valorCentavos: 10_000, liquidoCentavos: 9_850, referencia: randomUUID(), vencimento: pagoEm,
        pagoEm, pagoClienteEm: pagoEm, pagoProvedorEm: pagoEm, excluida: false }, new Date(clique));
      assert.ok(d, `${pagoEm} às ${clique}`);
      assert.equal(await lerFinanceiro(d.recebidoEm), pagoEm, `${pagoEm} confirmado às ${clique}`);
    }
    // O defeito do r25: o instante do clique às 21h de 31/12 é meia-noite UTC e o Financeiro o lia em janeiro.
    assert.equal(await lerFinanceiro("2027-01-01T00:00:00.000Z"), "2027-01-01");
  } finally {
    await encerrarDescartavel(db as never, false);
  }
});

test("r25 P2 ciclo: orçamento começa antes da seleção; lote limitado; drenadas vão ao fim do rodízio; a ativa no fim é atendida em ciclos limitados", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E: ativa } = await R.empresa("cred-r25-ciclo-ativa");
    await R.emitida(ativa);
    for (let i = 0; i < 6; i += 1) await R.empresa(`cred-r25-ciclo-${i}`);
    // A ativa no fim da ordem do rodízio: a rodada mais recente de todas (as outras são mais antigas ou nunca rodaram).
    const marco = (await R.db.query<{ m: string }>(`INSERT INTO pix_conciliacao_rodadas (empresa_id, concluida_em) VALUES ($1::uuid, clock_timestamp())
      ON CONFLICT (empresa_id) DO UPDATE SET concluida_em = EXCLUDED.concluida_em, dono = NULL, reservada_ate = NULL RETURNING concluida_em::text AS m`, [ativa.id])).rows[0].m;
    assert.equal((await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM pix_conciliacao_rodadas WHERE concluida_em > $1::timestamptz`, [marco])).rows[0].n, "0");
    let checagens = 0;
    const base = transacaoReal(R.db);
    const contar: Deps["transacao"] = (t) => base((tx) => t({
      query: (sql: string, v?: readonly unknown[]) => { if (sql.includes("UNION ALL SELECT 1 FROM pix_provedor_eventos WHERE empresa_id")) checagens += 1; return tx.query(sql, v); },
    } as never));
    const LOTE = 3;
    const total = Number((await R.db.query<{ n: string }>(`SELECT count(DISTINCT empresa_id)::text AS n FROM pix_provedor_rotas`)).rows[0].n);
    assert.ok(total > LOTE + 3, "mais empresas que o lote");
    const naFila = async () => (await R.db.query<{ f: boolean }>(`SELECT concluida_em = $2::timestamptz AS f FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [ativa.id, marco])).rows[0].f;
    const porCiclo: number[] = [];
    const frente = async () => JSON.stringify((await R.db.query(`SELECT r.empresa_id = $1::uuid AS ativa, c.dono IS NOT NULL AS reservada, c.reservada_ate > clock_timestamp() AS viva,
        c.concluida_em IS NULL AS nunca FROM (SELECT DISTINCT empresa_id FROM pix_provedor_rotas) r LEFT JOIN pix_conciliacao_rodadas c USING (empresa_id)
       ORDER BY coalesce(c.reservada_ate > clock_timestamp(), false), c.concluida_em NULLS FIRST LIMIT 6`, [ativa.id])).rows);
    while (await naFila()) {
      if (porCiclo.length >= Math.ceil(total / LOTE) + 1)
        assert.fail(`a ativa no fim espera no máximo ceil(${total}/${LOTE}) ciclos (${porCiclo.join(",")}); frente: ${await frente()}`);
      const antes = checagens;
      await cicloPixParcelas(R.deps({ transacao: contar }), 10 * 60_000, 45_000, LOTE);
      porCiclo.push(checagens - antes);
    }
    assert.ok(porCiclo.every((n) => n <= LOTE), `cada ciclo confere no máximo o lote (${porCiclo.join(",")})`);
    assert.ok(checagens <= total + LOTE, `drenadas não são conferidas a cada ciclo (${checagens} conferências para ${total} empresas)`);
    // Toda empresa visitada saiu da frente: concluida_em marcada.
    const semVez = (await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM (SELECT DISTINCT empresa_id FROM pix_provedor_rotas) r
      LEFT JOIN pix_conciliacao_rodadas c USING (empresa_id) WHERE c.concluida_em IS NULL`)).rows[0].n;
    assert.equal(semVez, "0");

    // O orçamento cobre a seleção: seleção que gasta o prazo inteiro deixa conferir só a primeira empresa.
    let relogio = 0;
    let primeira = true;
    const lenta: Deps["transacao"] = async (t) => { const r = await contar(t); if (primeira) { primeira = false; relogio += 1_000_000; } return r; };
    const antes = checagens;
    await cicloPixParcelas(R.deps({ transacao: lenta, relogioMs: () => relogio }), 1_000, 45_000, LOTE);
    assert.equal(checagens - antes, 1, "só a primeira empresa depois de uma seleção que esgotou o orçamento");
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r26

const SEM_AUTENTICACAO = (e: { code?: string }) => e.code === "AUTENTICACAO_ADMINISTRATIVA";

test("r26 P1: sessão inativa há 31 minutos ou anterior à troca de senha (membership ativa) recusa as cinco ações, inclusive os idempotentes, e a VISTO fica como estava; a vigente passa sem renovar a atividade", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r26-p1";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    const r = ok(await R.clicar(E, p.linha));
    // Uma CONFERIR resolvida VISTO pela sessão vigente: o "Já conferi" repetido é o retorno idempotente.
    const e2 = await R.emitida(E);
    await R.gravarLinha(e2.cob, E, e2.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["TESTE:r26"] });
    const l = (await linhaAberta(R.db, e2.c.parcelas[0]))!;
    const pedidoVisto = { linhaId: l.id, revisao: l.revisao };
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E), pedidoVisto), { ok: true, recebimentoId: null, reutilizado: false });
    const fotoVisto = async () => JSON.stringify((await R.db.query<{ j: unknown }>(`SELECT to_jsonb(c) AS j FROM pix_a_conferir c WHERE id = $1::uuid`, [l.id])).rows[0].j);
    const visto = await fotoVisto();
    const todas = (F: Empresa) => [
      () => confirmarRecebimentoPix(R.deps(), sessaoDe(F), { linhaId: p.linha.id, revisao: p.linha.revisao }, { token: F.token, requestId: randomUUID() }),
      () => jaConferi(R.deps(), sessaoDe(F), pedidoVisto),
      () => linhasAbertasPix(R.deps(), sessaoDe(F)),
      () => desconectarProvedorPix(R.deps(), sessaoDe(F), E.id, { requestId: randomUUID() }),
      () => conectarProvedorPix(R.deps(), sessaoDe(F), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() }),
    ];
    const recusaTudo = async (F: Empresa, quando: string) => {
      const chamadas = R.sim.chamadas.length;
      for (const [i, acao] of todas(F).entries()) await assert.rejects(acao(), SEM_AUTENTICACAO, `${quando}, ação ${i}`);
      assert.equal(R.sim.chamadas.length, chamadas, `${quando}: nenhuma chamada ao provedor`);
      assert.equal(await fotoVisto(), visto, `${quando}: a VISTO fica como estava`);
      assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 1, `${quando}: nada gravado`);
      const m = (await R.db.query<{ status: string }>(`SELECT status FROM memberships WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid`, [E.gestor, E.id])).rows[0];
      assert.equal(m.status, "ATIVA", "só a sessão barra: a membership segue ativa");
      assert.equal((await R.db.query(`SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA'`, [E.id])).rowCount, 1, `${quando}: a conexão segue`);
    };

    // a) Inativa há 31 minutos (não revogada, não expirada; criado_em recua junto por causa da restrição das datas).
    await R.db.query(`UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '2 hours', ultima_atividade_em = clock_timestamp() - interval '31 minutes'
      WHERE id = $1::uuid`, [E.sessao.id]);
    await recusaTudo(E, "inativa");

    // b) Outra sessão, autenticada ANTES da troca de senha.
    const E2 = await novaSessao(R.db, E);
    await R.db.query(`UPDATE usuarios_administrativos SET senha_alterada_em = clock_timestamp() WHERE id = $1::uuid`, [E.gestor]);
    await recusaTudo(E2, "senha alterada depois da sessão");

    // c) Sessão vigente (depois da troca): os idempotentes devolvem o mesmo e a lista lê; a atividade não é renovada aqui.
    const E3 = await novaSessao(R.db, E);
    const atividade = async () => (await R.db.query<{ a: string }>(`SELECT ultima_atividade_em::text AS a FROM sessoes_administrativas WHERE id = $1::uuid`, [E3.sessao.id])).rows[0].a;
    const antes = await atividade();
    assert.deepEqual(await R.clicar(E3, p.linha), { ok: true, recebimentoId: r.recebimentoId, reutilizado: true });
    assert.deepEqual(await jaConferi(R.deps(), sessaoDe(E3), pedidoVisto), { ok: true, recebimentoId: null, reutilizado: true });
    ok(await linhasAbertasPix(R.deps(), sessaoDe(E3)));
    assert.equal(await atividade(), antes, "as ações do Pix não renovam a atividade (como consultarSessao)");
    assert.equal(await fotoVisto(), visto);
  } finally {
    await R.fechar();
  }
});

test("r26 P2 conectar: a reautenticação que vence durante a consulta ao provedor e a situação comercial que muda nela recusam na transação final; nenhuma conexão", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const conexoes = async (id: string) => (await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM empresa_pix_provedor WHERE empresa_id = $1::uuid`, [id])).rows[0].n;

    // a) Reautenticação: recente no início; o limite de 5 minutos passa durante a consulta à conta no provedor.
    const credA = "cred-r26-reaut";
    const { E: A } = await R.empresa(credA);
    await desconectarProvedorPix(R.deps(), sessaoDe(A), A.id, { requestId: randomUUID() });
    // Senha trocada há um dia e sessão criada há uma hora: só a janela de 5 minutos decide (restrição das datas da sessão).
    await R.db.query(`UPDATE usuarios_administrativos SET senha_alterada_em = clock_timestamp() - interval '1 day' WHERE id = $1::uuid`, [A.gestor]);
    await R.db.query(`UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '1 hour' WHERE id = $1::uuid`, [A.sessao.id]);
    const nA = await conexoes(A.id);
    let venceu = false;
    R.durante({ metodo: "GET", h: async () => {
      await R.db2.query(`UPDATE sessoes_administrativas SET autenticado_em = clock_timestamp() - interval '6 minutes' WHERE id = $1::uuid`, [A.sessao.id]);
      venceu = true;
    } });
    await assert.rejects(conectarProvedorPix(R.deps(), sessaoDe(A), A.id, { credencial: credA, provedor: "FALSO" }, { requestId: randomUUID() }),
      (e: { code?: string }) => e.code === "PERFIL_REAUTENTICACAO");
    assert.equal(venceu, true, "a janela venceu durante a consulta ao provedor");
    assert.equal(await conexoes(A.id), nA, "nenhuma conexão criada");
    // Reautenticada: o mesmo pedido conecta (a janela era a única barreira).
    await R.db.query(`UPDATE sessoes_administrativas SET autenticado_em = clock_timestamp() WHERE id = $1::uuid`, [A.sessao.id]);
    await conectarProvedorPix(R.deps(), sessaoDe(A), A.id, { credencial: credA, provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal(Number(await conexoes(A.id)), Number(nA) + 1);

    // b) Situação comercial que vira SOMENTE_LEITURA durante a consulta ao provedor: a transação final recusa (402).
    const credB = "cred-r26-comercial";
    const { E: B } = await R.empresa(credB);
    await desconectarProvedorPix(R.deps(), sessaoDe(B), B.id, { requestId: randomUUID() });
    const nB = await conexoes(B.id);
    let mudou = false;
    R.durante({ metodo: "GET", h: async () => { await nivelComercial(R.db2, B.id, "SOMENTE_LEITURA"); mudou = true; } });
    await assert.rejects(conectarProvedorPix(R.deps(), sessaoDe(B), B.id, { credencial: credB, provedor: "FALSO" }, { requestId: randomUUID() }),
      (e: { code?: string; httpStatus?: number }) => e.code === "ASSINATURA_NECESSARIA" && e.httpStatus === 402);
    assert.equal(mudou, true, "a situação mudou durante a consulta ao provedor");
    assert.equal(await conexoes(B.id), nB, "nenhuma conexão criada");
  } finally {
    await R.fechar();
  }
});

test("r26 P2 emissão: suspensão em cada conferência para antes do POST /payments (FALHOU, nada enviado); depois do POST a cobrança fica ATIVA e o QR não sai; r26 P3: falha local no gancho = PIX_INDISPONIVEL", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const chamadasDe = (metodo: string, inicio: string) => R.sim.chamadas.filter((c) => c.metodo === metodo && c.caminho.startsWith(inicio)).length;
    const nova = async (rotulo: string) => {
      const { E } = await R.empresa(`cred-r26-emissao-${rotulo}`);
      const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
      return { E, parcela: c.parcelas[0] };
    };
    const suspensaSemEnvio = async (E: Empresa, parcela: string, d: Deps, quando: string, esperaChamadas: boolean) => {
      const chamadas = R.sim.chamadas.length;
      const posts = postsDeCobranca(R.sim);
      const r = await emitirPixDaParcela(d, E.id, parcela);
      const [cob] = await cobrancas(R.db, parcela);
      assert.deepEqual(r, { ok: false, motivo: "EMISSAO_SUSPENSA", cobrancaId: cob.id }, quando);
      assert.equal(cob.estado, "FALHOU", `${quando}: a reserva libera a parcela`);
      assert.equal(postsDeCobranca(R.sim), posts, `${quando}: nenhum POST /payments`);
      if (!esperaChamadas) assert.equal(R.sim.chamadas.length, chamadas, `${quando}: nenhuma chamada ao provedor`);
      assert.equal(await emTransacao(R.db, () => bloqueioPixDaParcela(executor(R.db), E.id, parcela)), "LIVRE", `${quando}: parcela livre`);
    };

    // 1) Na 1ª conferência (logo depois da reserva, antes de qualquer chamada externa).
    {
      const { E, parcela } = await nova("1");
      let n = 0;
      const base = transacaoReal(R.db);
      const transacao: Deps["transacao"] = async (t) => { n += 1; if (n === 2) await nivelComercial(R.db2, E.id, "SOMENTE_LEITURA"); return base(t); };
      await suspensaSemEnvio(E, parcela, R.deps({ transacao }), "1ª conferência", false);
    }
    // 2) Na conferência do gancho (busca do cliente feita; imediatamente antes do POST /customers): nem o cliente é criado.
    {
      const { E, parcela } = await nova("2");
      const clientes = chamadasDe("POST", "/customers");
      R.durante({ metodo: "GET", caminho: "/customers", h: async () => { await nivelComercial(R.db2, E.id, "SOMENTE_LEITURA"); } });
      await suspensaSemEnvio(E, parcela, R.deps(), "conferência do gancho", true);
      assert.equal(chamadasDe("POST", "/customers"), clientes, "nenhum POST /customers");
    }
    // 3) Na conferência imediatamente antes do POST /payments (a suspensão acontece durante o POST /customers).
    {
      const { E, parcela } = await nova("3");
      const clientes = chamadasDe("POST", "/customers");
      R.durante({ metodo: "POST", caminho: "/customers", h: async () => { await nivelComercial(R.db2, E.id, "SOMENTE_LEITURA"); } });
      await suspensaSemEnvio(E, parcela, R.deps(), "conferência antes do POST /payments", true);
      assert.equal(chamadasDe("POST", "/customers"), clientes + 1, "o cliente foi criado antes da suspensão");
    }
    // 4) Depois do POST /payments: a cobrança existe no provedor; fica ATIVA aqui (id e QR gravados, nada cancelado lá) e o
    //    QR não é entregue. Suspensa, nem a ATIVA é reaproveitada; de volta a COMPLETO, a mesma cobrança sai, sem novo POST.
    {
      const { E, parcela } = await nova("4");
      const posts = postsDeCobranca(R.sim);
      R.durante({ metodo: "POST", caminho: "/payments", h: async () => { await nivelComercial(R.db2, E.id, "SOMENTE_LEITURA"); } });
      const r = await emitirPixDaParcela(R.deps(), E.id, parcela);
      const [cob] = await cobrancas(R.db, parcela);
      assert.deepEqual(r, { ok: false, motivo: "EMISSAO_SUSPENSA", cobrancaId: cob.id }, "QR não entregue");
      assert.equal(postsDeCobranca(R.sim), posts + 1);
      assert.equal(cob.estado, "ATIVA", "vínculo preservado para a conciliação");
      assert.ok(cob.id_externo && cob.copia_e_cola, "id e QR gravados");
      assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, parcela), { ok: false, motivo: "EMISSAO_SUSPENSA" }, "suspensa: nem o reuso");
      await nivelComercial(R.db, E.id, "COMPLETO");
      assert.equal(ok(await emitirPixDaParcela(R.deps(), E.id, parcela)).cobrancaId, cob.id, "de volta a COMPLETO: a mesma cobrança");
      assert.equal(postsDeCobranca(R.sim), posts + 1, "nenhum POST novo");
      assert.equal(R.sim.chamadas.some((x) => x.metodo === "DELETE"), false, "nada cancelado no provedor");
    }
    // 5) r26 P3: a conferência do gancho falha por causa local (o banco): PIX_INDISPONIVEL, zero POSTs, reserva FALHOU.
    {
      const { E, parcela } = await nova("5");
      const base = transacaoReal(R.db);
      const buscas = chamadasDe("GET", "/customers");
      let lancou = false;
      const transacao: Deps["transacao"] = async (t) => {
        if (!lancou && chamadasDe("GET", "/customers") > buscas) { lancou = true; throw new Error("conexão com o banco caiu no gancho"); }
        return base(t);
      };
      const clientes = chamadasDe("POST", "/customers");
      const posts = postsDeCobranca(R.sim);
      const r = await emitirPixDaParcela(R.deps({ transacao }), E.id, parcela);
      assert.equal(lancou, true, "a conferência do gancho caiu");
      const [cob] = await cobrancas(R.db, parcela);
      assert.deepEqual(r, { ok: false, motivo: "PIX_INDISPONIVEL", cobrancaId: cob.id }, "falha nossa, não recusa do provedor");
      assert.equal(chamadasDe("POST", "/customers"), clientes, "nenhum POST /customers");
      assert.equal(postsDeCobranca(R.sim), posts, "nenhum POST /payments");
      assert.equal(cob.estado, "FALHOU");
    }
  } finally {
    await R.fechar();
  }
});

test("r26 P2 ciclo: a fila nasce com a conexão (reconexões não duplicam); a seleção lê só o lote pelo índice da fila, sem as rotas; rodada viva fora, vencida de volta; a ativa reconectada no fim recebe a vez", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-r26-ciclo";
    const { E } = await R.empresa(cred);
    const naFila = async (id: string) => Number((await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [id])).rows[0].n);
    assert.equal(await naFila(E.id), 1, "a conexão põe a empresa na fila (gatilho da 166), antes de qualquer ciclo");
    const RECONEXOES = 30;
    for (let i = 0; i < RECONEXOES; i += 1) {
      await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
      await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    }
    const rotas = Number((await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM pix_provedor_rotas WHERE empresa_id = $1::uuid`, [E.id])).rows[0].n);
    assert.equal(rotas, RECONEXOES + 1, "cada conexão deixa a sua rota (nunca apagada)");
    assert.equal(await naFila(E.id), 1, "reconectar não duplica a linha da fila");
    for (let i = 0; i < 5; i += 1) await R.empresa(`cred-r26-ciclo-${i}`);
    const LOTE = 3;

    // Plano real (ANALYZE): r27, as duas buscas pelos índices parciais (livres e reservas vencidas), cada uma entregando no
    // máximo o lote, sem linha descartada por filtro; as rotas não aparecem. Sequência e bitmap desligados para o
    // planejador não trocar os índices por varredura em tabela pequena.
    await R.db.query("BEGIN");
    try {
      for (const s of ["enable_seqscan", "enable_bitmapscan"]) await R.db.query(`SET LOCAL ${s} = off`);
      const plano = await planoReal(R.db, SELECAO_DO_CICLO.replaceAll("$1", String(LOTE)));
      conferirSelecao(plano, LOTE);
    } finally {
      await R.db.query("ROLLBACK");
    }

    // Rodada viva de outro processo: fora da seleção (não ocupa a frente); vencida: volta, na posição dela.
    const selecionadas = async () => (await R.db.query<{ empresa_id: string }>(SELECAO_DO_CICLO, [1_000_000])).rows.map((x) => x.empresa_id);
    const { E: viva } = await R.empresa("cred-r26-ciclo-viva");
    await R.db.query(`UPDATE pix_conciliacao_rodadas SET dono = gen_random_uuid(), reservada_ate = clock_timestamp() + interval '1 hour', concluida_em = NULL WHERE empresa_id = $1::uuid`, [viva.id]);
    assert.equal((await selecionadas()).includes(viva.id), false, "rodada viva de outro processo fica fora");
    await R.db.query(`UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() - interval '1 second' WHERE empresa_id = $1::uuid`, [viva.id]);
    const depois = await selecionadas();
    assert.ok(depois.includes(viva.id), "reserva vencida volta à fila");
    const esperado = (await R.db.query<{ id: string }>(`SELECT empresa_id::text AS id FROM pix_conciliacao_rodadas WHERE empresa_id = ANY($1::uuid[])
      ORDER BY concluida_em NULLS FIRST, empresa_id`, [depois])).rows.map((x) => x.id);
    assert.deepEqual(depois, esperado, "ordem do rodízio: nunca rodou primeiro, depois a concluída há mais tempo, empate pelo id");

    // A empresa das 31 rotas, com trabalho (cobrança ATIVA), no FIM da fila: recebe a vez em ciclos limitados.
    await R.emitida(E);
    const marco = (await R.db.query<{ m: string }>(`UPDATE pix_conciliacao_rodadas SET concluida_em = clock_timestamp(), dono = NULL, reservada_ate = NULL
      WHERE empresa_id = $1::uuid RETURNING concluida_em::text AS m`, [E.id])).rows[0].m;
    const total = Number((await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM pix_conciliacao_rodadas`)).rows[0].n);
    assert.ok(total > LOTE + 3, "mais empresas na fila que o lote");
    const esperando = async () => (await R.db.query<{ f: boolean }>(`SELECT concluida_em = $2::timestamptz AS f FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [E.id, marco])).rows[0].f;
    let ciclos = 0;
    while (await esperando()) {
      if (ciclos > Math.ceil(total / LOTE) + 1) assert.fail(`a ativa no fim espera no máximo ceil(${total}/${LOTE}) ciclos`);
      await cicloPixParcelas(R.deps(), 10 * 60_000, 45_000, LOTE);
      ciclos += 1;
    }
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ r27

type NoPlano = { "Node Type": string; "Index Name"?: string; "Relation Name"?: string; "Actual Rows"?: number; "Actual Loops"?: number;
  "Rows Removed by Filter"?: number; "Rows Removed by Index Recheck"?: number; Plans?: NoPlano[] };
/** Plano executado de verdade (EXPLAIN ANALYZE, JSON). */
async function planoReal(db: Client, sql: string): Promise<NoPlano> {
  return (await db.query<{ "QUERY PLAN": Array<{ Plan: NoPlano }> }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`)).rows[0]["QUERY PLAN"][0].Plan;
}
function nosDo(plano: NoPlano): NoPlano[] {
  return [plano, ...(plano.Plans ?? []).flatMap(nosDo)];
}
/** Nenhum nó descarta linha lida (filtro ou recheck) e nenhuma tabela é varrida inteira. */
function semLinhaDescartada(plano: NoPlano) {
  for (const no of nosDo(plano)) {
    assert.notEqual(no["Node Type"], "Seq Scan", JSON.stringify(plano));
    assert.equal(no["Rows Removed by Filter"] ?? 0, 0, `linhas descartadas por filtro em ${no["Node Type"]} ${no["Index Name"] ?? ""}: ${JSON.stringify(plano)}`);
    assert.equal(no["Rows Removed by Index Recheck"] ?? 0, 0, JSON.stringify(plano));
  }
}
/**
 * r27 P2 (seleção do ciclo): só os dois índices parciais da fila (livres na ordem do rodízio; reservadas pelo prazo, para
 * achar só as vencidas), cada um entregando no máximo o lote, sem descartar linha; as rotas não são lidas.
 */
function conferirSelecao(plano: NoPlano, lote: number) {
  const indices = nosDo(plano).filter((no) => no["Node Type"].startsWith("Index"));
  assert.ok(indices.some((no) => no["Index Name"] === "kidmais166_rodadas_fila"), `busca das livres pelo índice da fila: ${JSON.stringify(plano)}`);
  for (const no of indices) {
    assert.ok(["kidmais166_rodadas_fila", "kidmais166_rodadas_reservadas"].includes(no["Index Name"]!), `índice inesperado ${no["Index Name"]}: ${JSON.stringify(plano)}`);
    assert.ok((no["Actual Rows"] ?? 0) * (no["Actual Loops"] ?? 1) <= lote, `o índice ${no["Index Name"]} entrega só o lote (${no["Actual Rows"]})`);
  }
  semLinhaDescartada(plano);
  assert.equal(JSON.stringify(plano).includes("pix_provedor_rotas"), false, "as rotas não são lidas");
}

/**
 * r27: empresa no fim do teste (SOMENTE_LEITURA) mantida em COMPLETO por uma cortesia. Revogar a cortesia (outra pessoa,
 * sem tocar em empresa, usuário, membership, pagamento, cobrança, conexão ou linha, que os serviços travam) derruba o acesso
 * a COMPLETO no meio de uma espera por trava, sem criar outra espera.
 */
async function comCortesia(db: Client, E: Empresa) {
  const admin = await usuario(db);
  const id = await umId(db, `INSERT INTO empresa_excecoes_comerciais (empresa_id, tipo, valida_ate, motivo, criado_por)
    VALUES ($1::uuid, 'CORTESIA', clock_timestamp() + interval '1 day', 'Cortesia do teste r27', $2::uuid) RETURNING id`, [E.id, admin]);
  await nivelComercial(db, E.id, "SOMENTE_LEITURA");
  return (c: Client) => c.query(`UPDATE empresa_excecoes_comerciais SET revogada_em = clock_timestamp(), revogada_por = $2::uuid,
    motivo_revogacao = 'Revogada no teste r27' WHERE id = $1::uuid`, [id, admin]);
}
const fotoLinha = async (db: Client, id: string) => (await db.query<{ estado: string; revisao: number; resolvido_por: string | null; resolucao: string | null }>(
  `SELECT estado, revisao, resolvido_por::text, resolucao FROM pix_a_conferir WHERE id = $1::uuid`, [id])).rows[0];
const fotoCobranca = async (db: Client, id: string) => JSON.stringify((await db.query<{ j: unknown }>(
  `SELECT to_jsonb(c) - 'atualizado_em' AS j FROM parcela_cobrancas_pix c WHERE id = $1::uuid`, [id])).rows[0].j);

test("r27 P1 (G1): o acesso comercial que cai enquanto o clique ou o 'Já conferi' espera a trava recusa depois das travas; nenhum recebimento, linha aberta na mesma revisão", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    // a) Clique: a outra conexão segura a linha da lista (a última trava do clique); a leitura e a observação não a pedem,
    //    então o clique para nela já com pagamento, conta e cobrança travados (e depois da prova de tenant e da checagem do
    //    início); a cortesia é revogada e a trava solta. Só a checagem depois das travas vê.
    const cred = "cred-r27-p1";
    const { E } = await R.empresa(cred);
    const revogar = await comCortesia(R.db, E);
    const p = await R.pronta(E, cred);
    const antes = await fotoLinha(R.db, p.linha.id);
    const cobAntes = await fotoCobranca(R.db, p.cob.id);
    await R.db2.query("BEGIN");
    let clique: Promise<unknown>;
    try {
      await R.db2.query(`SELECT 1 FROM pix_a_conferir WHERE id = $1::uuid FOR UPDATE`, [p.linha.id]);
      clique = R.clicar(E, p.linha);
      await R.esperarTrava(R.db2, R.pid1);
      const travadas = (await R.db2.query<{ r: string }>(`SELECT DISTINCT c.relname AS r FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid = $1 AND l.granted AND l.mode = 'RowShareLock'`, [R.pid1])).rows.map((x) => x.r);
      for (const t of ["pagamentos", "parcela_cobrancas_pix", "pix_a_conferir"]) assert.ok(travadas.includes(t), `o clique já pediu ${t} FOR UPDATE: ${travadas}`);
      await revogar(R.db2);
      await R.db2.query("COMMIT");
    } catch (e) {
      await R.db2.query("ROLLBACK");
      throw e;
    }
    assert.deepEqual(await clique, { ok: false, motivo: "ASSINATURA_NECESSARIA" });
    assert.equal((await recebimentos(R.db, p.c.pagamento)).length, 0, "nenhum recebimento");
    assert.deepEqual(await fotoLinha(R.db, p.linha.id), antes, "linha aberta, mesma revisão, sem resolução");
    assert.equal(antes.estado, "ABERTO");
    assert.equal(await fotoCobranca(R.db, p.cob.id), cobAntes, "cobrança como estava");

    // b) "Já conferi" numa CONFERIR: a outra conexão segura a própria linha; o acesso cai durante a espera.
    const credB = "cred-r27-p1-visto";
    const { E: B } = await R.empresa(credB);
    const revogarB = await comCortesia(R.db, B);
    const e2 = await R.emitida(B);
    await R.gravarLinha(e2.cob, B, e2.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["TESTE:r27"] });
    const l = (await linhaAberta(R.db, e2.c.parcelas[0]))!;
    const antesB = await fotoLinha(R.db, l.id);
    const cobB = await fotoCobranca(R.db, e2.cob.id);
    await R.db2.query("BEGIN");
    let visto: Promise<unknown>;
    try {
      await R.db2.query(`SELECT 1 FROM pix_a_conferir WHERE id = $1::uuid FOR UPDATE`, [l.id]);
      visto = jaConferi(R.deps(), sessaoDe(B), { linhaId: l.id, revisao: l.revisao });
      await R.esperarTrava(R.db2, R.pid1);
      await revogarB(R.db2);
      await R.db2.query("COMMIT");
    } catch (e) {
      await R.db2.query("ROLLBACK");
      throw e;
    }
    assert.deepEqual(await visto, { ok: false, motivo: "ASSINATURA_NECESSARIA" });
    assert.deepEqual(await fotoLinha(R.db, l.id), antesB, "linha aberta, mesma revisão, sem resolvido_por");
    assert.equal(await fotoCobranca(R.db, e2.cob.id), cobB, "cobrança no estado anterior");
  } finally {
    await R.fechar();
  }
});

test("r27 P2 emissão (reuso): o acesso que cai enquanto a emissão espera a trava da cobrança ATIVA recusa EMISSAO_SUSPENSA; a cobrança fica, nenhum QR, nenhum POST", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-r27-reuso");
    const revogar = await comCortesia(R.db, E);
    const e = await R.emitida(E);
    const cobAntes = await fotoCobranca(R.db, e.cob.id);
    const posts = postsDeCobranca(R.sim);
    const chamadas = R.sim.chamadas.length;
    await R.db2.query("BEGIN");
    let emissao: Promise<unknown>;
    try {
      await R.db2.query(`SELECT 1 FROM parcela_cobrancas_pix WHERE id = $1::uuid FOR UPDATE`, [e.cob.id]);
      emissao = emitirPixDaParcela(R.deps(), E.id, e.c.parcelas[0]);
      await R.esperarTrava(R.db2, R.pid1);
      await revogar(R.db2);
      await R.db2.query("COMMIT");
    } catch (x) {
      await R.db2.query("ROLLBACK");
      throw x;
    }
    assert.deepEqual(await emissao, { ok: false, motivo: "EMISSAO_SUSPENSA" }, "nenhum QR com a empresa suspensa");
    assert.equal(await fotoCobranca(R.db, e.cob.id), cobAntes, "a cobrança ATIVA fica como estava (id, QR, estado)");
    assert.equal((await cobrancas(R.db, e.c.parcelas[0])).length, 1, "nenhuma reserva nova");
    assert.equal(postsDeCobranca(R.sim), posts, "nenhum POST /payments");
    assert.equal(R.sim.chamadas.length, chamadas, "nenhuma chamada ao provedor");
  } finally {
    await R.fechar();
  }
});

test("r27 P2 emissão (virada do dia): o dia de Brasília que vira durante a busca do cliente com o vencimento reservado já passado não envia o vencimento passado; a reserva vira FALHOU e a emissão é refeita com o dia vigente", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-r27-dia");
    // Parcela vencida: o vencimento enviado é o dia de Brasília da reserva (o vencimento da parcela já passou).
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: somarDias(HOJE, -5) }]);
    const ONTEM = somarDias(HOJE, -1);
    const antes = Date.parse(`${ONTEM}T23:59:50-03:00`);
    let virou = false;
    const agora = () => new Date(virou ? antes + 60_000 : antes);
    assert.equal(hojeBrasilia(agora()), ONTEM);
    const vencimentos: string[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      const metodo = String(init.method ?? "GET");
      const caminho = new URL(String(url)).pathname;
      if (!virou && metodo === "GET" && caminho.endsWith("/customers")) virou = true;
      if (metodo === "POST" && caminho.endsWith("/payments")) vencimentos.push(String((JSON.parse(String(init.body)) as { dueDate: unknown }).dueDate));
      return R.sim.fetch(url, init);
    }) as Sim["fetch"];
    const eventos: string[] = [];
    const resultado = await emitirPixDaParcela(R.deps({ fetch, agora, log: (evento: string) => { eventos.push(evento); } }), E.id, c.parcelas[0]);
    assert.equal(virou, true, "o dia virou durante a busca do cliente");
    assert.equal(hojeBrasilia(agora()), HOJE);
    assert.deepEqual(vencimentos, [HOJE], "um POST /payments, com o vencimento do dia vigente; nunca o de ontem");
    const r = ok(resultado);
    assert.equal(r.vencimento, HOJE);
    const lista = await cobrancas(R.db, c.parcelas[0]);
    assert.deepEqual(lista.map((x) => [x.estado, x.vencimento]), [["FALHOU", ONTEM], ["ATIVA", HOJE]], "a reserva de ontem não foi enviada e libera a parcela");
    assert.equal(lista[0].id_externo, null);
    assert.equal(r.cobrancaId, lista[1].id);
    assert.ok(eventos.includes("pix_parcela_emissao_dia_virou"), "a refeita fica no log");
  } finally {
    await R.fechar();
  }
});

test("r27 P2 ciclo: muitas reservas vivas à frente não são percorridas pela seleção; versões drenadas não são percorridas pela checagem de trabalho (índices parciais, sem linha descartada)", { skip: !opt(), timeout: 600_000 }, async () => {
  const R = await abrirReal();
  try {
    // a) Seleção: 300 rodadas vivas de outros processos, todas "nunca rodou" (a frente do rodízio), e algumas livres.
    for (let i = 0; i < 3; i += 1) await R.empresa(`cred-r27-ciclo-${i}`);
    const LOTE = 3;
    await R.db.query("BEGIN");
    try {
      await R.db.query(`WITH e AS (
          INSERT INTO empresas (codigo, nome, status) SELECT 'r27v' || g || substr(md5(random()::text), 1, 6), 'r27 viva ' || g, 'PROVISIONAMENTO'
            FROM generate_series(1, 300) g RETURNING id)
        INSERT INTO pix_conciliacao_rodadas (empresa_id, dono, reservada_ate, concluida_em)
          SELECT id, gen_random_uuid(), clock_timestamp() + interval '1 hour', NULL FROM e`);
      await R.db.query("ANALYZE pix_conciliacao_rodadas");
      const vivas = Number((await R.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM pix_conciliacao_rodadas WHERE dono IS NOT NULL AND reservada_ate > clock_timestamp()`)).rows[0].n);
      assert.ok(vivas >= 300, "reservas vivas à frente");
      for (const s of ["enable_seqscan", "enable_bitmapscan"]) await R.db.query(`SET LOCAL ${s} = off`);
      conferirSelecao(await planoReal(R.db, SELECAO_DO_CICLO.replaceAll("$1", String(LOTE))), LOTE);
      const escolhidas = (await R.db.query<{ empresa_id: string }>(SELECAO_DO_CICLO, [LOTE])).rows.map((x) => x.empresa_id);
      assert.equal(escolhidas.length, LOTE);
      const vivasEscolhidas = (await R.db.query(`SELECT 1 FROM pix_conciliacao_rodadas WHERE empresa_id = ANY($1::uuid[]) AND dono IS NOT NULL`, [escolhidas])).rowCount;
      assert.equal(vivasEscolhidas, 0, "nenhuma rodada viva selecionada");
    } finally {
      await R.db.query("ROLLBACK");
    }

    // b) Checagem de trabalho: 20 reconexões deixam 20 versões DESCONECTADAS; com as credenciais apagadas (drenadas), a
    //    checagem acha só pelo índice das que ainda têm credencial, sem ler as drenadas.
    const cred = "cred-r27-drenadas";
    const { E } = await R.empresa(cred);
    for (let i = 0; i < 20; i += 1) {
      await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
      await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: cred, provedor: "FALSO" }, { requestId: randomUUID() });
    }
    await R.db.query("BEGIN");
    try {
      await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
      const pendentes = await R.db.query(`UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL,
          credencial_apagada_em = clock_timestamp() WHERE empresa_id = $1::uuid AND estado = 'DESCONECTADA' AND credencial_cifrada IS NOT NULL`, [E.id]);
      assert.equal(pendentes.rowCount, 20, "20 versões drenadas");
      await R.db.query("ANALYZE empresa_pix_provedor");
      for (const s of ["enable_seqscan", "enable_bitmapscan"]) await R.db.query(`SET LOCAL ${s} = off`);
      const sql = CHECAGEM_DE_TRABALHO.replaceAll("$1::uuid", `'${E.id}'::uuid`);
      const plano = await planoReal(R.db, sql);
      const doProvedor = nosDo(plano).filter((no) => no["Relation Name"] === "empresa_pix_provedor");
      assert.deepEqual(doProvedor.map((no) => no["Index Name"]), ["kidmais166_provedor_drenando", "kidmais166_provedor_uma_ativa", "kidmais166_provedor_empresa_id_uk"], JSON.stringify(plano));
      semLinhaDescartada(plano);
      assert.equal((await R.db.query(CHECAGEM_DE_TRABALHO, [E.id])).rowCount, 0, "drenada e sem cobrança: nada a fazer");
    } finally {
      await R.db.query("ROLLBACK");
    }
  } finally {
    await R.fechar();
  }
});

test("r27 P3: sessão inativa tentando 'Já conferi' numa CONFERIR ainda ABERTA recusa; linha aberta, mesma revisão, sem resolvido_por, cobrança como estava", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-r27-p3");
    const e = await R.emitida(E);
    await R.gravarLinha(e.cob, E, e.c.parcelas[0], { tipo: "CONFERIR", evidencias: ["TESTE:r27-p3"] });
    const l = (await linhaAberta(R.db, e.c.parcelas[0]))!;
    const antes = await fotoLinha(R.db, l.id);
    const cob = await fotoCobranca(R.db, e.cob.id);
    await R.db.query(`UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '2 hours', ultima_atividade_em = clock_timestamp() - interval '31 minutes'
      WHERE id = $1::uuid`, [E.sessao.id]);
    await assert.rejects(jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }), SEM_AUTENTICACAO);
    assert.deepEqual(await fotoLinha(R.db, l.id), { ...antes, estado: "ABERTO", resolvido_por: null, resolucao: null });
    assert.equal(await fotoCobranca(R.db, e.cob.id), cob, "cobrança no estado anterior (não aposentada)");
    // A mesma linha, com outra sessão vigente: o "Já conferi" passa (a recusa era só da sessão).
    const E2 = await novaSessao(R.db, E);
    ok(await jaConferi(R.deps(), sessaoDe(E2), { linhaId: l.id, revisao: l.revisao }));
  } finally {
    await R.fechar();
  }
});

test("r27 varredura: desconectar com a reautenticação vencendo enquanto espera a trava da conexão recusa depois da trava; a conexão segue ATIVA", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E, conexao } = await R.empresa("cred-r27-desconectar");
    await R.db.query(`UPDATE usuarios_administrativos SET senha_alterada_em = clock_timestamp() - interval '1 day' WHERE id = $1::uuid`, [E.gestor]);
    await R.db.query(`UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '1 hour', autenticado_em = clock_timestamp() WHERE id = $1::uuid`, [E.sessao.id]);
    const id = (conexao as { id?: string }).id ?? (await R.db.query<{ id: string }>(`SELECT id::text FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA'`, [E.id])).rows[0].id;
    await R.db2.query("BEGIN");
    let desconexao: Promise<unknown>;
    try {
      await R.db2.query(`SELECT 1 FROM empresa_pix_provedor WHERE id = $1::uuid FOR UPDATE`, [id]);
      desconexao = desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
      await R.esperarTrava(R.db2, R.pid1);
      await R.db2.query(`UPDATE sessoes_administrativas SET autenticado_em = clock_timestamp() - interval '6 minutes' WHERE id = $1::uuid`, [E.sessao.id]);
      await R.db2.query("COMMIT");
    } catch (x) {
      await R.db2.query("ROLLBACK");
      throw x;
    }
    await assert.rejects(desconexao, (e: { code?: string }) => e.code === "PERFIL_REAUTENTICACAO");
    assert.equal((await R.db.query(`SELECT 1 FROM empresa_pix_provedor WHERE id = $1::uuid AND estado = 'ATIVA' AND credencial_cifrada IS NOT NULL`, [id])).rowCount, 1, "a conexão segue");
  } finally {
    await R.fechar();
  }
});

// ------------------------------------------------------------------ C2 (21/12/2026): leituras das telas e da família

test("166 C2: estado da conexão sem credencial e por empresa; lista com nomes; modo da família; parcela de outro contrato não é emitida", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c2-a");
    // Empresa B sem conexão: o estado é dela, nunca o da A.
    await R.db.query("BEGIN");
    const B = await novaEmpresa(R.db);
    await R.db.query("COMMIT");
    const estadoB = await estadoConexaoPix(R.deps(), sessaoDe(B), B.id);
    assert.deepEqual(estadoB, { ok: true, instalado: true, podeGerir: true, podeConectar: true, emissaoLigada: true, conexao: null });
    // Pedir a empresa A com a sessão da B não lê a A (o tenant vem só da sessão).
    await assert.rejects(estadoConexaoPix(R.deps(), sessaoDe(B), E.id));

    const p = await R.pronta(E, "cred-c2-a");
    const estadoA = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id);
    assert.equal(estadoA.ok && estadoA.instalado && estadoA.conexao?.ambiente, "LOCAL");
    assert.equal(estadoA.ok && estadoA.instalado && estadoA.conexao?.pixAConfirmar, 1);
    assert.equal(estadoA.ok && estadoA.instalado && estadoA.conexao?.conectadaPor, "Teste Pix");
    const texto = JSON.stringify(estadoA);
    assert.doesNotMatch(texto, /cred-c2-a|credencial|cifrad|webhook|token/i, "nada de segredo na resposta da tela");

    // Lista: nome do cliente, festa, data e total de parcelas (sem documento).
    const lista = await linhasAbertasPix(R.deps(), sessaoDe(E), {});
    assert.equal(lista.ok, true);
    const [linha] = (lista as Extract<typeof lista, { ok: true }>).linhas;
    assert.deepEqual([linha.parcelaId, linha.cliente, linha.festa, linha.dataEvento, linha.numeroParcela, linha.totalParcelas],
      [p.c.parcelas[0], "Maria Silva", "Festa Completa", EVENTO, 1, 1]);
    const cpfDaLinha = (await R.db.query<{ cpf: string }>(
      `SELECT cl.cpf FROM contratos c JOIN fechamentos f ON f.id = c.fechamento_id JOIN clientes cl ON cl.id = f.cliente_id WHERE c.id = $1::uuid`, [p.c.contrato])).rows[0].cpf;
    assert.match(cpfDaLinha, /^\d{11}$/);
    assert.equal(JSON.stringify(linha).includes(cpfDaLinha), false, "sem o documento do cliente desta linha");
    assert.deepEqual((await linhasAbertasPix(R.deps(), sessaoDe(B), {}) as { linhas: unknown[] }).linhas, [], "a B não vê a linha da A");

    // Família: modo ASAAS só com a chave ligada e a conexão ATIVA; parcela em confirmação; outra parcela/contrato = não encontrada.
    const outro = await R.contratoReal(E, [{ valor: 50, vencimento: FUTURO }]);
    await emTransacao(R.db, async () => {
      const tx = executor(R.db);
      assert.equal(await modoPixDaEmpresa(tx, E.id, ENV), "ASAAS");
      assert.equal(await modoPixDaEmpresa(tx, E.id, { ...ENV, PIX_PARCELA_PROVEDOR_ENABLED: "off" }), "CHAVE");
      assert.equal(await modoPixDaEmpresa(tx, B.id, ENV), "CHAVE", "sem conexão, chave estática");
      assert.deepEqual(await prepararPixDaFamilia(tx, E.id, p.c.contrato, p.c.parcelas[0], ENV), { modo: "ASAAS", parcelaId: p.c.parcelas[0] });
      assert.deepEqual(await prepararPixDaFamilia(tx, E.id, p.c.contrato, outro.parcelas[0], ENV), { modo: "ASAAS", motivo: "PARCELA_NAO_ENCONTRADA" }, "parcela de outro contrato");
      assert.deepEqual(await prepararPixDaFamilia(tx, E.id, p.c.contrato, "nao-e-uuid", ENV), { modo: "ASAAS", motivo: "PARCELA_NAO_ENCONTRADA" });
      assert.deepEqual(await prepararPixDaFamilia(tx, B.id, p.c.contrato, p.c.parcelas[0], ENV), { modo: "CHAVE" });
      assert.deepEqual([...await parcelasEmConfirmacao(tx, E.id, [p.c.parcelas[0], outro.parcelas[0]])], [p.c.parcelas[0]]);
      assert.deepEqual([...await parcelasEmConfirmacao(tx, B.id, [p.c.parcelas[0]])], [], "a B não enxerga a linha da A");
    });

    // Desconectada: volta à chave estática e o estado mostra sem conexão.
    await R.db.query(`UPDATE sessoes_administrativas SET autenticado_em = clock_timestamp() WHERE id = $1::uuid`, [E.sessao.id]);
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, { requestId: randomUUID() });
    await emTransacao(R.db, async () => assert.equal(await modoPixDaEmpresa(executor(R.db), E.id, ENV), "CHAVE"));
    const depois = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id);
    assert.equal(depois.ok && depois.instalado && depois.conexao, null);
  } finally {
    await R.fechar();
  }
});

test("166 C2 r1: desconectar em qualquer situação comercial, só a conta vista na tela; COM_ERRO aparece e segura a vaga", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c2-r1");
    const ctx = () => ({ requestId: randomUUID() });
    const estado = async () => {
      const e = await estadoConexaoPix(R.deps(), sessaoDe(E), E.id);
      assert.ok(e.ok && e.instalado);
      return e;
    };
    const viva = async () => (await R.db.query<{ versao: number; estado: string }>(
      `SELECT versao, estado FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado <> 'DESCONECTADA'`, [E.id])).rows;
    const vista = (await estado()).conexao!.versao;

    // Outra pessoa troca a conta depois que esta tela abriu: o pedido antigo não derruba a nova.
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, ctx(), vista);
    await conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: "cred-c2-r1-b", provedor: "FALSO" }, ctx());
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    await assert.rejects(desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, ctx(), vista), (e: { code?: string }) => e.code === "PIX_CONEXAO_MUDOU");
    assert.deepEqual((await viva()).map((x) => x.estado), ["ATIVA"]);
    assert.equal((await cobrancas(R.db, c.parcelas[0]))[0].estado, "ATIVA", "a cobrança da conta nova não foi aposentada");

    // COM_ERRO: a tela mostra, a família volta à chave e outra conta só entra depois de desconectar.
    await R.db.query(`UPDATE empresa_pix_provedor SET estado = 'COM_ERRO' WHERE empresa_id = $1::uuid AND estado = 'ATIVA'`, [E.id]);
    assert.equal((await estado()).conexao?.comErro, true);
    await emTransacao(R.db, async () => assert.equal(await modoPixDaEmpresa(executor(R.db), E.id, ENV), "CHAVE"));
    await assert.rejects(conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: "cred-c2-r1-c", provedor: "FALSO" }, ctx()),
      (e: { code?: string }) => e.code === "PIX_JA_CONECTADO");

    // Bloqueio e leitura: a Gestão ainda vê o mínimo e desconecta; conectar continua recusado.
    await nivelComercial(R.db, E.id, "BLOQUEADO");
    const bloqueada = await estado();
    assert.deepEqual([bloqueada.podeGerir, bloqueada.podeConectar, bloqueada.conexao?.conectadaPor, bloqueada.conexao?.pixAConfirmar], [true, false, null, null]);
    await desconectarProvedorPix(R.deps(), sessaoDe(E), E.id, ctx(), bloqueada.conexao!.versao);
    assert.deepEqual(await viva(), []);
    await assert.rejects(conectarProvedorPix(R.deps(), sessaoDe(E), E.id, { credencial: "cred-c2-r1-d", provedor: "FALSO" }, ctx()),
      (e: { code?: string }) => e.code === "ASSINATURA_NECESSARIA");
    await nivelComercial(R.db, E.id, "SOMENTE_LEITURA");
    assert.deepEqual([(await estado()).podeGerir, (await estado()).podeConectar], [true, false]);
  } finally {
    await R.fechar();
  }
});

test("166 C2 r1: acesso da família encerrado durante a emissão: na espera da trava, antes do POST e depois dele", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c2-acesso");
    // Uma sessão gravada no banco faz o papel da sessão da família: a releitura do acesso é uma consulta de verdade.
    let F = E;
    const abrir = async () => { F = await novaSessao(R.db, E); };
    const encerrar = async (db: Client) => { await db.query("UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE id = $1::uuid", [F.sessao.id]); };
    const acesso = async (tx: DbExecutor) => (await tx.query("SELECT 1 FROM sessoes_administrativas WHERE id = $1::uuid AND revogado_em IS NULL", [F.sessao.id])).rows.length > 0;

    // 1. Encerrada enquanto a emissão espera a trava do pagamento: nada reservado, nada enviado.
    await abrir();
    const c1 = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    await R.db2.query("BEGIN");
    await R.db2.query("SELECT 1 FROM pagamentos WHERE id = $1::uuid FOR UPDATE", [c1.pagamento]);
    const emissao = emitirPixDaParcela(R.deps(), E.id, c1.parcelas[0], acesso);
    await R.esperarTrava(R.db2, R.pid1);
    await encerrar(R.db2);
    await R.db2.query("COMMIT");
    assert.deepEqual(await emissao, { ok: false, motivo: "ACESSO_ENCERRADO" });
    assert.deepEqual(await cobrancas(R.db, c1.parcelas[0]), []);
    assert.equal(postsDeCobranca(R.sim), 0);

    // 2. Encerrada na busca do cliente, antes do POST da cobrança: a reserva libera a parcela.
    await abrir();
    R.durante({ metodo: "GET", caminho: "/customers", h: async () => encerrar(R.db2) });
    const antes = await emitirPixDaParcela(R.deps(), E.id, c1.parcelas[0], acesso);
    assert.equal(!antes.ok && antes.motivo, "ACESSO_ENCERRADO");
    assert.deepEqual((await cobrancas(R.db, c1.parcelas[0])).map((x) => x.estado), ["FALHOU"]);
    assert.equal(postsDeCobranca(R.sim), 0);

    // 3. Encerrada durante o POST: a cobrança existe e fica ATIVA, mas o QR não sai; quem tem acesso a reaproveita.
    await abrir();
    R.durante({ metodo: "POST", caminho: "/payments", h: async () => encerrar(R.db2) });
    const depois = await emitirPixDaParcela(R.deps(), E.id, c1.parcelas[0], acesso);
    assert.equal(!depois.ok && depois.motivo, "ACESSO_ENCERRADO");
    assert.equal(postsDeCobranca(R.sim), 1);
    const semAcesso = await emitirPixDaParcela(R.deps(), E.id, c1.parcelas[0], acesso);
    assert.equal(!semAcesso.ok && semAcesso.motivo, "ACESSO_ENCERRADO", "nem a cobrança pronta é devolvida");
    await abrir();
    assert.equal(ok(await emitirPixDaParcela(R.deps(), E.id, c1.parcelas[0], acesso)).reutilizada, true);
    assert.equal(postsDeCobranca(R.sim), 1);
  } finally {
    await R.fechar();
  }
});

test("166 C2 r3: QR estático espera o conectar em curso; cobrança aberta vale com a emissão desligada; estado do Pix por parcela", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-c2-r3");
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    // O conectar em curso, na forma que importa: a empresa em FOR UPDATE e a conexão ATIVA ainda não confirmada.
    await R.db.query("UPDATE empresa_pix_provedor SET estado = 'COM_ERRO' WHERE empresa_id = $1::uuid", [E.id]);
    await R.db2.query("BEGIN");
    await R.db2.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", [E.id]);
    await R.db2.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await R.db2.query("UPDATE empresa_pix_provedor SET estado = 'ATIVA' WHERE empresa_id = $1::uuid", [E.id]);
    await R.db.query("BEGIN");
    assert.equal(await modoPixDaEmpresa(executor(R.db), E.id, ENV), "CHAVE", "sem a trava, leria o modo antigo");
    const preparo = prepararPixDaFamilia(executor(R.db), E.id, c.contrato, c.parcelas[0], ENV);
    await R.esperarTrava(R.db2, R.pid1);
    await R.db2.query("COMMIT");
    assert.deepEqual(await preparo, { modo: "ASAAS", parcelaId: c.parcelas[0] }, "com a trava, vê a conexão confirmada");
    await R.db.query("COMMIT");

    // Cobrança emitida: segue aberta para a tela mesmo com a chave de emissão desligada (modo CHAVE).
    ok(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]));
    const p = await R.pronta(E, "cred-c2-r3");
    await emTransacao(R.db, async () => {
      const tx = executor(R.db);
      assert.equal(await modoPixDaEmpresa(tx, E.id, { ...ENV, PIX_PARCELA_PROVEDOR_ENABLED: "off" }), "CHAVE");
      assert.deepEqual([...await parcelasComCobrancaAberta(tx, E.id, [c.parcelas[0]])], [c.parcelas[0]]);
      assert.deepEqual([...await pixAConfirmarPorParcela(tx, E.id)], [[p.c.parcelas[0], "PRONTO"]]);
    });
    await R.db.query("UPDATE pix_a_conferir SET tipo = 'CONFERIR', revisao = revisao + 1 WHERE empresa_id = $1::uuid AND estado = 'ABERTO'", [E.id]);
    await R.db.query("BEGIN");
    const B = await novaEmpresa(R.db);
    await R.db.query("COMMIT");
    await emTransacao(R.db, async () => {
      const tx = executor(R.db);
      assert.deepEqual([...await pixAConfirmarPorParcela(tx, E.id)], [[p.c.parcelas[0], "CONFERIR"]]);
      assert.deepEqual([...await pixAConfirmarPorParcela(tx, B.id)], [], "a B não vê a linha da A");
      assert.deepEqual([...await parcelasComCobrancaAberta(tx, B.id, [c.parcelas[0]])], []);
    });
  } finally {
    await R.fechar();
  }
});

test("166 C2 r4: GET e POST do Pix da família não cruzam travas com a revogação da sessão (empresa antes da sessão)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  const antes = { ...process.env };
  const ORIGEM = "https://familia.example.test";
  try {
    const { E } = await R.empresa("cred-c2-r4");
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const codigoEmpresa = (await R.db.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [E.id])).rows[0].codigo;
    const festa = (await R.db.query<{ id: string }>("SELECT id FROM festas WHERE contrato_id = $1::uuid", [c.contrato])).rows[0].id;
    const pessoa = await umId(R.db, "INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_usuario_id) VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid) RETURNING id",
      [festa, E.id, c.cliente, E.gestor]);
    const { hashTokenArea, nomeCookieArea } = carregar<typeof import("../../../area-familia/tokens.ts")>("lib/area-familia/tokens.ts");
    Object.assign(process.env, ENV, { AREA_FAMILIA_ENABLED: "true", AREA_FAMILIA_PUBLIC_ORIGIN: ORIGEM, IDENTIDADE_OTP_PEPPER: randomBytes(24).toString("hex") });
    (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = {
      query: (sql: string, v?: unknown[]) => R.db.query(sql, v), connect: async () => ({ query: (sql: string, v?: unknown[]) => R.db.query(sql, v), release() {} }),
    };
    const rota = carregar<Record<"GET" | "POST", (r: unknown, x: unknown) => Promise<Response>>>("app/b/[empresa]/minha-festa/api/pix/route.ts");
    for (const metodo of ["GET", "POST"] as const) {
      const token = randomBytes(32).toString("base64url");
      // Sessão com uso antigo (a próxima leitura marca o uso e a trava); gatilhos desligados só nesta linha da fixture.
      await R.db.query("SET session_replication_role = replica");
      const sessao = await umId(R.db, `INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, validacao_id, token_hash, lembrar, criado_em, ultimo_uso_em, expira_em)
        VALUES ($1::uuid, $2::uuid, $3::uuid, gen_random_uuid(), $4, false, now() - interval '20 minutes', now() - interval '10 minutes', now() + interval '3 hours') RETURNING id`, [pessoa, festa, E.id, hashTokenArea(token)]);
      await R.db.query("SET session_replication_role = origin");
      const url = new URL(`${ORIGEM}/b/${codigoEmpresa}/minha-festa/api/pix${metodo === "GET" ? `?parcela=${c.parcelas[0]}` : ""}`);
      const pedido = Object.assign(new Request(url, { method: metodo, headers: { origin: ORIGEM, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        ...(metodo === "POST" ? { body: JSON.stringify({ parcela: c.parcelas[0] }) } : {}) }), { nextUrl: url, cookies: { get: (n: string) => (n === nomeCookieArea(codigoEmpresa) ? { value: token } : undefined) } });
      // A remoção do responsável: empresa em FOR UPDATE (prova de tenant) e depois a revogação da sessão.
      await R.db2.query("BEGIN");
      await R.db2.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", [E.id]);
      const resposta = rota[metodo](pedido, { params: Promise.resolve({ empresa: codigoEmpresa }) });
      await R.esperarTrava(R.db2, R.pid1);
      // Esperando a empresa, o pedido ainda não marcou o uso: a leitura preliminar não escreve na sessão.
      assert.equal((await R.db2.query<{ antigo: boolean }>("SELECT ultimo_uso_em < now() - interval '9 minutes' AS antigo FROM area_familia_sessoes WHERE id = $1::uuid", [sessao])).rows[0].antigo, true, metodo);
      await R.db2.query("SET LOCAL lock_timeout = '3s'");
      await R.db2.query("UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR' WHERE id = $1::uuid", [sessao]);
      await R.db2.query("COMMIT");
      const r = await resposta;
      assert.deepEqual([r.status, (await r.json() as { codigo: string }).codigo], [401, "SESSAO_ENCERRADA"], metodo);
    }
    assert.deepEqual(await cobrancas(R.db, c.parcelas[0]), []);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
    await R.db2.query("ROLLBACK").catch(() => undefined);
    await R.fechar();
  }
});

test("cobrança devolvida em nome de outro cliente: nenhum QR sai, a cobrança é aposentada com o id e a equipe confere; a parcela fica bloqueada", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-cliente-divergente");
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    R.sim.proximaCriacao({ customer: "cus_de_outra_pessoa" });
    const buscasDeQr = () => R.sim.chamadas.filter((x) => x.caminho.endsWith("/pixQrCode")).length;
    const qrAntes = buscasDeQr();
    const r = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
    assert.equal(r.ok, false);
    assert.equal((r as { motivo: string }).motivo, "PIX_EM_CONFERENCIA");
    assert.equal(buscasDeQr(), qrAntes, "o QR nem é buscado");
    const guardada = async () => (await R.db.query<{ id: string; estado: string; motivo: string; externo: string | null; qr: string | null }>(
      `SELECT id::text, estado, motivo_cancelamento AS motivo, id_externo AS externo, copia_e_cola AS qr FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid`, [c.parcelas[0]])).rows;
    const [g] = await guardada();
    assert.equal(g.estado, "CANCELADA");
    assert.equal(g.motivo, "CLIENTE_DIVERGENTE");
    assert.ok(g.externo, "o id do provedor fica gravado");
    assert.equal(g.qr, null);
    assert.equal((await linhaAberta(R.db, c.parcelas[0]))?.tipo, "CONFERIR");
    // A conciliação que reencontra a cobrança não a reabre nem grava QR; a parcela segue bloqueada, sem novo POST.
    const posts = postsDeCobranca(R.sim);
    const buscas = () => R.sim.chamadas.filter((x) => x.metodo === "GET" && x.caminho.startsWith("/payments?externalReference=")).length;
    const buscasAntes = buscas();
    await naVez(R.db, g.id);
    await conciliarCobranca(R.deps(), E.id, g.id);
    assert.ok(buscas() > buscasAntes, "a conciliação reencontrou a cobrança pela referência");
    assert.equal(buscasDeQr(), qrAntes, "sem buscar o QR");
    assert.deepEqual(await guardada(), [g]);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
    assert.equal(postsDeCobranca(R.sim), posts);
  } finally {
    await R.fechar();
  }
});

test("ciclo com reservas vencidas: a visita sem trabalho solta a reserva, e a outra vencida com cobrança em aberto recebe a vez no ciclo seguinte (lote 1)", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E: vazia } = await R.empresa("cred-vencida-vazia");
    const { E: comPix } = await R.empresa("cred-vencida-com-pix");
    await R.emitida(comPix);
    // Só estas duas entre as vencidas; as demais ficam com reserva viva (fora da seleção).
    await R.db.query(`UPDATE pix_conciliacao_rodadas SET dono = gen_random_uuid(), reservada_ate = clock_timestamp() + interval '1 hour'`);
    const vencer = (id: string, minutos: number) => R.db.query(
      `UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() - make_interval(mins => $2), concluida_em = NULL WHERE empresa_id = $1::uuid`, [id, minutos]);
    await vencer(vazia.id, 20);
    await vencer(comPix.id, 10);
    const linha = async (id: string) => (await R.db.query<{ dono: string | null; ate: Date | null; fim: Date | null }>(
      `SELECT dono::text, reservada_ate AS ate, concluida_em AS fim FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid`, [id])).rows[0];
    assert.equal(await cicloPixParcelas(R.deps(), 10 * 60_000, 45_000, 1), 0, "a mais antiga não tem trabalho");
    const solta = await linha(vazia.id);
    assert.equal(solta.dono, null, "reserva vencida solta");
    assert.equal(solta.ate, null);
    assert.ok(solta.fim, "vai para o fim do rodízio");
    assert.equal(await cicloPixParcelas(R.deps(), 10 * 60_000, 45_000, 1), 1, "a vencida com cobrança recebe a vez");
    assert.ok((await linha(comPix.id)).fim);
  } finally {
    await R.fechar();
  }
});

/** Emissão com a conciliação agindo entre a criação no provedor e a resposta do POST (a reserva já passou do prazo de CRIANDO parado). */
function comConciliacaoNoPost(R: Awaited<ReturnType<typeof abrirReal>>, E: Empresa, parcela: string, depois: (cobranca: string, resposta: Response) => Promise<Response>) {
  return (async (url: string, init: RequestInit) => {
    const resposta = await R.sim.fetch(url, init);
    if (init.method !== "POST" || !new URL(url).pathname.endsWith("/payments")) return resposta;
    const id = (await cobrancas(R.db, parcela))[0].id;
    await semGatilhos(R.db2, "UPDATE parcela_cobrancas_pix SET criado_em = now() - interval '10 minutes' WHERE id = $1::uuid", [id]);
    await conciliarCobranca(R.deps(), E.id, id);
    return depois(id, resposta);
  }) as typeof R.sim.fetch;
}
const JSON_POST = { "content-type": "application/json" };

test("cliente divergente com a conciliação no meio: o QR nunca é gravado; a chamada feita antes da resposta do POST e a seguinte não o recebem", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-cliente-divergente-corrida";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    const outro = (await (await R.sim.fetch("https://asaas-simulado.invalid/v3/customers", { method: "POST", redirect: "error",
      headers: { access_token: cred, ...JSON_POST }, body: JSON.stringify({ name: "Outra Pessoa", cpfCnpj: "11144477735" }) })).json() as { id: string }).id;
    R.sim.proximaCriacao({ customer: outro });
    const buscasDeQr = () => R.sim.chamadas.filter((x) => x.caminho.endsWith("/pixQrCode")).length;
    const qrAntes = buscasDeQr();
    let noMeio: unknown;
    const fetch = comConciliacaoNoPost(R, E, c.parcelas[0], async (_id, resposta) => {
      noMeio = await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]);
      return resposta;
    });
    const r = await emitirPixDaParcela(R.deps({ fetch }), E.id, c.parcelas[0]);
    assert.deepEqual(noMeio, { ok: false, motivo: "PIX_EM_CONFERENCIA" }, "a chamada simultânea não recebe o QR");
    assert.equal(r.ok, false);
    assert.equal(buscasDeQr(), qrAntes, "nenhuma busca de QR");
    const g = (await R.db.query<{ estado: string; motivo: string; qr: string | null }>(
      `SELECT estado, motivo_cancelamento AS motivo, copia_e_cola AS qr FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid`, [c.parcelas[0]])).rows;
    assert.deepEqual(g, [{ estado: "CANCELADA", motivo: "CLIENTE_DIVERGENTE", qr: null }]);
    assert.equal((await linhaAberta(R.db, c.parcelas[0]))?.tipo, "CONFERIR");
    const posts = postsDeCobranca(R.sim);
    assert.deepEqual(await emitirPixDaParcela(R.deps(), E.id, c.parcelas[0]), { ok: false, motivo: "PIX_EM_CONFERENCIA" });
    assert.equal(postsDeCobranca(R.sim), posts);
  } finally {
    await R.fechar();
  }
});

test("cliente certo recuperado pela conciliação ganha o QR; cliente que o provedor não confirma fica sem QR e sem linha", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const { E } = await R.empresa("cred-cliente-recuperado");
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
    const recuperar = async (parcela: string) => {
      R.sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
      assert.equal((await emitirPixDaParcela(R.deps(), E.id, parcela)).ok, false);
      const id = (await cobrancas(R.db, parcela))[0].id;
      await conciliarCobranca(R.deps(), E.id, id);
      return (await R.db.query<{ estado: string; qr: boolean }>(`SELECT estado, copia_e_cola IS NOT NULL AS qr FROM parcela_cobrancas_pix WHERE id = $1::uuid`, [id])).rows[0];
    };
    assert.deepEqual(await recuperar(c.parcelas[0]), { estado: "ATIVA", qr: true });
    R.sim.proximaCriacao({ customer: "cus_que_nao_existe" });
    assert.deepEqual(await recuperar(c.parcelas[1]), { estado: "ATIVA", qr: false });
    assert.equal(await linhaAberta(R.db, c.parcelas[1]), null);
    assert.equal((await emitirPixDaParcela(R.deps(), E.id, c.parcelas[1])).ok, false);
  } finally {
    await R.fechar();
  }
});

test("POST que volta com outro id depois de a conciliação ligar o primeiro: o segundo fica guardado e o crédito nele aparece mesmo fora da busca pela referência", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-segundo-id";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }, { valor: 100, vencimento: FUTURO }]);
    for (const [parcela, customer] of [[c.parcelas[0], "cus_de_outra_pessoa"], [c.parcelas[1], null]] as const) {
      let b = "";
      const fetch = comConciliacaoNoPost(R, E, parcela, async (id, resposta) => {
        const a = (await resposta.clone().json()) as { customer: string };
        const segunda = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", { method: "POST", redirect: "error", headers: { access_token: cred, ...JSON_POST },
          body: JSON.stringify({ customer: customer ?? a.customer, billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: id }) });
        b = ((await segunda.clone().json()) as { id: string }).id;
        return segunda;
      });
      assert.equal((await emitirPixDaParcela(R.deps({ fetch }), E.id, parcela)).ok, false);
      const cob = (await cobrancas(R.db, parcela))[0];
      assert.notEqual(cob.id_externo, b, "o id ligado pela conciliação é preservado");
      assert.ok((await vistosId(R.db, cob.id)).includes(b), "o segundo id fica guardado");
      // A busca pela referência deixa de trazer B; a consulta direta mostra o crédito.
      R.sim.pagar(cred, b, { liquido: 98.5 });
      const semB = (async (url: string, init: RequestInit) => {
        const resposta = await R.sim.fetch(url, init);
        if (!new URL(url).searchParams.has("externalReference")) return resposta;
        const corpo = (await resposta.json()) as { data: { id: string }[]; totalCount: number };
        const data = corpo.data.filter((x) => x.id !== b);
        return new Response(JSON.stringify({ ...corpo, data, totalCount: data.length }), { status: 200, headers: JSON_POST });
      }) as typeof R.sim.fetch;
      if (cob.estado === "CANCELADA") await naVez(R.db, cob.id);
      assert.equal(await conciliarCobranca(R.deps({ fetch: semB }), E.id, cob.id), "CONFERIR");
      assert.ok((await linhaAberta(R.db, parcela))!.evidencias.some((x) => x.startsWith(b + ":") && x.includes("RECEIVED")), "o crédito em B aparece para a equipe");
    }
  } finally {
    await R.fechar();
  }
});

test("segundo id chega enquanto a conciliação já viu o crédito no primeiro: a linha fica CONFERIR, nunca PRONTO", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-segundo-id-corrida";
    const { E } = await R.empresa(cred);
    const c = await R.contratoReal(E, [{ valor: 100, vencimento: FUTURO }]);
    let observou = () => {};
    const observada = new Promise<void>((r) => { observou = r; });
    let liberar = () => {};
    const portao = new Promise<void>((r) => { liberar = r; });
    let conciliacao: Promise<string> = Promise.resolve("");
    let b = "";
    const fetch = comConciliacaoNoPost(R, E, c.parcelas[0], async (id, resposta) => {
      const a = (await resposta.clone().json()) as { id: string; customer: string };
      R.sim.pagar(cred, a.id, { liquido: 98.5 });
      // Vê o crédito em A e só A na busca; para na última leitura (devoluções), fora de transação.
      const pausada = (async (url: string, init: RequestInit) => {
        const r = await R.sim.fetch(url, init);
        if (new URL(url).pathname.endsWith("/refunds")) { observou(); await portao; }
        return r;
      }) as typeof R.sim.fetch;
      conciliacao = conciliarCobranca(R.deps2({ fetch: pausada }), E.id, id);
      await observada;
      const segunda = await R.sim.fetch("https://asaas-simulado.invalid/v3/payments", { method: "POST", redirect: "error", headers: { access_token: cred, ...JSON_POST },
        body: JSON.stringify({ customer: a.customer, billingType: "PIX", value: 100, dueDate: FUTURO, externalReference: id }) });
      b = ((await segunda.clone().json()) as { id: string }).id;
      return segunda;
    });
    assert.equal((await emitirPixDaParcela(R.deps({ fetch }), E.id, c.parcelas[0])).ok, false);
    assert.equal((await linhaAberta(R.db, c.parcelas[0]))?.tipo, "CONFERIR", "a emissão já abriu a linha");
    liberar();
    await conciliacao;
    const l = (await linhaAberta(R.db, c.parcelas[0]))!;
    assert.equal(l.tipo, "CONFERIR", "a observação incompleta não vira PRONTO");
    assert.ok(l.evidencias.some((x) => x.startsWith(b + ":")), "o segundo id está na linha");
    assert.deepEqual(await recebimentos(R.db, c.pagamento), []);
  } finally {
    await R.fechar();
  }
});

test("falhas raras do clique: a disputa vista e não guardada (sessão que cai, resposta ilegível) nunca grava dinheiro e aparece na leitura seguinte", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-clique-raro";
    const { E } = await R.empresa(cred);
    // A sessão é revogada enquanto o clique consulta o Asaas, que já mostra a disputa: nada é guardado, nada é gravado.
    const p = await R.pronta(E, cred);
    const F = await novaSessao(R.db, E);
    R.durante({ metodo: "GET", caminho: "/payments/" + p.externo, h: async () => {
      await R.db.query(`UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE id = $1::uuid`, [F.sessao.id]);
      R.sim.disputar(cred, p.externo);
    } });
    await assert.rejects(R.clicar(F, p.linha), /não comprova/);
    assert.deepEqual(await recebimentos(R.db, p.c.pagamento), []);
    const antes = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.deepEqual([antes.tipo, antes.revisao], ["PRONTO", p.linha.revisao], "até a próxima leitura a linha segue pronta");
    await conciliarCobranca(R.deps(), E.id, p.cob.id);
    const depois = (await linhaAberta(R.db, p.c.parcelas[0]))!;
    assert.equal(depois.tipo, "CONFERIR");
    assert.ok(depois.evidencias.includes(`${p.externo}:CHARGEBACK_REQUESTED:10000`), JSON.stringify(depois.evidencias));
    // Resposta ilegível no clique: recusa e desce sem dizer o que houve; a leitura seguinte, legível, acrescenta a disputa.
    const q = await R.pronta(E, cred);
    const cru = R.sim.pagamentos(cred).find((x) => x.id === q.externo)! as unknown as { status: unknown };
    cru.status = 123;
    assert.deepEqual(await R.clicar(E, q.linha), { ok: false, motivo: "OBSERVACAO_DIFERENTE" });
    assert.deepEqual(await recebimentos(R.db, q.c.pagamento), []);
    const semNome = (await linhaAberta(R.db, q.c.parcelas[0]))!;
    assert.equal(semNome.tipo, "CONFERIR");
    assert.doesNotMatch(semNome.evidencias.join(), /CHARGEBACK/);
    R.sim.disputar(cred, q.externo);
    await conciliarCobranca(R.deps(), E.id, q.cob.id);
    assert.match((await linhaAberta(R.db, q.c.parcelas[0]))!.evidencias.join(), /CHARGEBACK_REQUESTED/);
  } finally {
    await R.fechar();
  }
});

test("valor devolvido: a linha aberta mostra sempre o da última leitura (some na dúvida, volta certo), sem fato novo; conferida, não reabre; a linha antiga ganha o número", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-valor-devolvido";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    R.sim.estornar(cred, p.externo, 9.21);
    const ler = async () => { await naVez(R.db, p.cob.id); await conciliarEmpresa(R.deps(), E.id); return (await linhaAberta(R.db, p.c.parcelas[0]))!; };
    const marca = (l: { evidencias: string[] }) => l.evidencias.filter((e) => e.startsWith("VALOR_DEVOLVIDO:"));
    const vistos = async () => (await R.db.query(`SELECT valor FROM pix_cobranca_vistos WHERE cobranca_id = $1::uuid AND tipo = 'FATO' ORDER BY valor`, [p.cob.id])).rows.map((v) => v.valor as string);
    const l1 = await ler();
    assert.deepEqual(marca(l1), ["VALOR_DEVOLVIDO:1:921"]);
    const fatos = await vistos();
    assert.ok(!fatos.some((v) => v.startsWith("VALOR_DEVOLVIDO")), "não é fato");
    const l2 = await ler();
    assert.deepEqual([l2.revisao, l2.evidencias], [l1.revisao, l1.evidencias], "mesma leitura, mesma linha");
    // O Asaas passa a mostrar a mesma devolução como cancelada: o número sai, os fatos ficam.
    const estorno = R.sim.pagamentos(cred).find((x) => x.id === p.externo)!.refunds[0] as { status: string; value: number };
    estorno.status = "CANCELLED";
    const l3 = await ler();
    assert.deepEqual([marca(l3), l3.revisao], [[], l1.revisao + 1]);
    assert.deepEqual(l3.evidencias, l1.evidencias.slice(1));
    estorno.status = "DONE"; estorno.value = 5;
    const l4 = await ler();
    assert.deepEqual(marca(l4), ["VALOR_DEVOLVIDO:1:500"], "um valor só, o de agora (vale também para a linha aberta sem número)");
    assert.deepEqual(await vistos(), fatos, "nenhum fato novo");
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l4.id, revisao: l4.revisao }));
    estorno.value = 4;
    assert.equal(await ler() ?? null, null, "conferida: valor diferente não reabre");
    R.sim.estornar(cred, p.externo, 1);
    assert.deepEqual(marca(await ler()), ["VALOR_DEVOLVIDO:2:500"], "outra devolução reabre, com a soma");
  } finally {
    await R.fechar();
  }
});

test("valor devolvido: fato e valor aparecem juntos em cada revisão; aviso novo tira o antigo; resumo cheio não perde a disputa", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-valor-junto";
    const { E, conexao } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    const ler = async () => { await naVez(R.db, p.cob.id); await conciliarEmpresa(R.deps(), E.id); };
    const linha = async () => (await linhaAberta(R.db, p.c.parcelas[0]))!;
    R.sim.estornar(cred, p.externo, 9.21);
    await ler();
    // Cada transação confirmada é o que a equipe poderia ver: nunca a contagem nova com o valor antigo.
    R.sim.estornar(cred, p.externo, 1);
    const visto: string[][] = [];
    const deps = R.deps();
    const espia: Deps = { ...deps, transacao: async (f) => { const r = await deps.transacao(f); const l = await linhaAberta(R.db, p.c.parcelas[0]); if (l) visto.push(l.evidencias); return r; } };
    await naVez(R.db, p.cob.id);
    await conciliarEmpresa(espia, E.id);
    const comSegunda = visto.filter((e) => /DEVOLUCAO_2/.test(e.join()));
    assert.ok(comSegunda.length > 0);
    for (const e of comSegunda) assert.equal(e[0], "VALOR_DEVOLVIDO:2:1021");
    // Aviso novo, antes da leitura: o valor anterior sai junto com a chegada do fato.
    assert.equal((await R.avisar(conexao, "evt_valor_junto", "PAYMENT_REFUNDED", p.externo)).status, 200);
    await processarEventosPendentes(R.deps(), E.id);
    assert.doesNotMatch((await linha()).evidencias.join(), /VALOR_DEVOLVIDO/);
    await ler();
    assert.equal((await linha()).evidencias[0], "VALOR_DEVOLVIDO:2:1021");
    // Resumo cheio com a disputa na última posição: o valor não entra e ela fica.
    const l = await linha();
    const cheias = [`${p.externo}:RECEIVED:10000:DEVOLUCAO_2`, ...Array.from({ length: 18 }, (_, i) => `AVISO:evt_cheia_${i}`), `${p.externo}:CHARGEBACK_REQUESTED:10000`];
    await R.db.query("BEGIN");
    await R.db.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [E.id]);
    await R.db.query("UPDATE pix_a_conferir SET evidencias = $2::text[], evidencias_total = 30, revisao = revisao + 1 WHERE id = $1::uuid", [l.id, cheias]);
    await R.db.query("COMMIT");
    await ler();
    assert.deepEqual((await linha()).evidencias, cheias);
  } finally {
    await R.fechar();
  }
});

test("valor devolvido: nunca vai para a devolução de outro pagamento, nem toma por marca o fato de um pagamento de nome parecido", { skip: !opt(), timeout: 300_000 }, async () => {
  const R = await abrirReal();
  try {
    const cred = "cred-valor-outro";
    const { E } = await R.empresa(cred);
    const p = await R.pronta(E, cred);
    ok(await R.clicar(E, p.linha));
    R.sim.estornar(cred, p.externo, 9.21);
    const ler = async () => { await naVez(R.db, p.cob.id); await conciliarEmpresa(R.deps(), E.id); return (await linhaAberta(R.db, p.c.parcelas[0]))!; };
    const l = await ler();
    assert.equal(l.evidencias[0], "VALOR_DEVOLVIDO:1:921");
    ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: l.id, revisao: l.revisao }));
    // Outra linha da mesma cobrança, sobre a devolução de outro pagamento: a leitura prova só a do primeiro, já conferida.
    for (const fato of ["pay_Q:RECEIVED:10000:DEVOLUCAO_1", "VALOR_DEVOLVIDO:RECEIVED:10000:DEVOLUCAO_1"]) {
      await R.gravarLinha(p.cob, E, p.c.parcelas[0], { tipo: "CONFERIR", evidencias: [fato] });
      const q = await ler();
      assert.deepEqual(q.evidencias, [fato]);
      ok(await jaConferi(R.deps(), sessaoDe(E), { linhaId: q.id, revisao: q.revisao }));
    }
  } finally {
    await R.fechar();
  }
});
