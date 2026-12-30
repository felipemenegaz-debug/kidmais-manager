import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { hashToken } from "../autenticacao/senha.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";

/**
 * Apoio das suítes dos lembretes no PostgreSQL DESCARTÁVEL: carrega o código real, cria empresa, sessão e contrato formalizado e
 * finge o Asaas com o simulador. Nenhuma rede. Fixtures copiadas de lib/pagamentos/pix/parcela/baixa-pix.postgres.test.ts.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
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
type Emissao = typeof import("../pagamentos/pix/parcela/emissao.ts");
const { emitirPixDaParcela } = carregar<Emissao>("lib/pagamentos/pix/parcela/emissao.ts");
const { conciliarCobranca } = carregar<typeof import("../pagamentos/pix/parcela/conciliacao.ts")>("lib/pagamentos/pix/parcela/conciliacao.ts");
const { conectarProvedorPix, desconectarProvedorPix } = carregar<typeof import("../pagamentos/pix/parcela/conexao.ts")>("lib/pagamentos/pix/parcela/conexao.ts");
const { confirmarRecebimentoPix, jaConferi, linhasAbertasPix } = carregar<typeof import("../pagamentos/pix/parcela/confirmacao.ts")>("lib/pagamentos/pix/parcela/confirmacao.ts");
const { criarSimuladorAsaas } = carregar<typeof import("../pagamentos/pix/provedor/falso.ts")>("lib/pagamentos/pix/provedor/falso.ts");
const { registrarRecebimentoPagamento } = carregar<typeof import("../pagamentos/services/pagamento.service.ts")>("lib/pagamentos/services/pagamento.service.ts");
const { listarLembretes } = carregar<typeof import("./servico.ts")>("lib/lembretes/servico.ts");
const { pedidoLembrete, decidirLembrete } = carregar<typeof import("./pausas.ts")>("lib/lembretes/pausas.ts");
const { hojeBrasilia, somarDias } = carregar<typeof import("../financeiro/calculos.ts")>("lib/financeiro/calculos.ts");

type Deps = Parameters<Emissao["emitirPixDaParcela"]>[0];
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const codigo = () => `lb${randomBytes(4).toString("hex")}`;
const sha256 = (dados: Buffer | string) => createHash("sha256").update(dados).digest("hex");
const ENV = { NODE_ENV: "test", PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PIX_PROVEDOR_CREDENTIAL_KEY_VERSION: "1", PIX_PARCELA_PROVEDOR_ENABLED: "on" };
let telefones = 0;
const novoTelefone = () => `11955${String(++telefones).padStart(6, "0")}`;
const HOJE = hojeBrasilia(new Date());
const VENCE = somarDias(HOJE, 12);
const EVENTO = somarDias(HOJE, 180);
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


function instalarPool(db: Client) {
  const troca: Record<string, string> = { BEGIN: "SAVEPOINT operacao", COMMIT: "RELEASE SAVEPOINT operacao", ROLLBACK: "ROLLBACK TO SAVEPOINT operacao" };
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = {
    query: (sql: string, values?: unknown[]) => db.query(sql, values),
    connect: async () => ({ query: (sql: string, values?: unknown[]) => db.query(troca[sql] ?? sql, values), release() {} }),
  };
}


// Fixtures: contrato formalizado como o fluxo nativo.
async function umId(db: Client, sql: string, valores: unknown[] = []) {
  return (await db.query<{ id: string }>(sql, valores)).rows[0].id;
}
/** A identidade vem da suíte: fora de arquivo de teste, só a criação por empresa insere usuário administrativo. */
export type CriarIdentidade = (db: Client) => Promise<string>;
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
async function novaEmpresaCom(db: Client, criarIdentidade: CriarIdentidade): Promise<Empresa> {
  const id = await umId(db, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, $1, 'PROVISIONAMENTO') RETURNING id`, [codigo()]);
  await db.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [id]);
  const gestor = await criarIdentidade(db);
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
async function contrato(db: Client, empresa: Empresa, parcelas: Array<{ valor: number; vencimento: string; reserva?: boolean }>, opcoes: { evento?: string; telefone?: string | null } = {}): Promise<Contrato> {
  const evento = opcoes.evento ?? EVENTO;
  const telefone = opcoes.telefone === undefined ? novoTelefone() : opcoes.telefone;
  const total = parcelas.reduce((s, p) => s + p.valor, 0);
  await db.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [empresa.id]);
  const pacote = await umId(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa Completa', 1, true, true) RETURNING id`, [empresa.id, codigo().toUpperCase()]);
  const tabela = await umId(db, `INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela', '2026-01-01', false, $2::uuid) RETURNING id`, [codigo(), empresa.id]);
  const preco = await umId(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 100, 'PADRAO') RETURNING id`, [tabela, pacote]);
  const agenda = await umId(db, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao) VALUES ($1, 'Agenda', '10:00', '18:00', 9) RETURNING id`, [codigo()]);
  const cpfContratante = novoCpf();
  const cliente = await umId(db, `INSERT INTO clientes (nome_completo, empresa_id, cpf, whatsapp) VALUES ('Maria Silva', $1::uuid, $2, $3) RETURNING id`, [empresa.id, cpfContratante, telefone]);
  const h = proximoHorario();
  const fechamento = await umId(db,
    `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
       categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status)
     VALUES ($1::date, $8::time, $9::time, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'PADRAO', 'PADRAO', 20, 20, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $7::uuid, 'AGUARDANDO_PAGAMENTO') RETURNING id`,
    [evento, agenda, empresa.id, pacote, tabela, preco, cliente, h.inicio, h.fim]);
  const contratoId = await umId(db, `INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id`, [fechamento]);
  const snapshot = { contratante: { clienteId: cliente, nomeCompleto: "Maria Silva", cpf: cpfContratante }, comercial: { valorFinalContrato: total }, evento: { data: evento, horarioInicio: h.inicio, horarioFim: h.fim, convidados: 20 } };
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

type Lista = Awaited<ReturnType<typeof listarLembretes>>;
/** Como na rota: só leitura. A subtransação volta ao normal no ROLLBACK TO. */
async function lista(db: Client, empresa: string): Promise<Lista> {
  await db.query("SAVEPOINT leitura");
  try {
    await db.query("SET TRANSACTION READ ONLY");
    return await listarLembretes(executor(db), empresa);
  } finally { await db.query("ROLLBACK TO SAVEPOINT leitura"); }
}
/** Situação de uma parcela na lista: "LIVRE", o motivo, ou null quando não aparece. */
const situacao = (l: Lista, parcela: string) => {
  const tem = (x: Lista["livres"][number]) => x.parcelas.some((p) => p.parcelaId === parcela);
  const livre = l.livres.some(tem);
  const presa = l.impedidas.find(tem);
  assert.ok(!(livre && presa), "nunca nas duas abas");
  return livre ? "LIVRE" : presa?.motivo ?? null;
};

export { codigo, novaEmpresaCom, contrato, carregar, transacaoSalva, instalarPool, executor, umId, opt, ENV, HOJE, VENCE, somarDias, criarSimuladorAsaas, conectarProvedorPix, desconectarProvedorPix, emitirPixDaParcela, conciliarCobranca, confirmarRecebimentoPix, jaConferi, linhasAbertasPix, registrarRecebimentoPagamento, listarLembretes, decidirLembrete, pedidoLembrete, lista, situacao, type Deps, type Empresa, type Lista };
