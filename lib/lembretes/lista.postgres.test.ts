import test from "node:test";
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
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";

/**
 * Lembretes (fatia 1a) no PostgreSQL DESCARTÁVEL: a lista sobre contratos formalizados e o caminho real do Pix do Asaas
 * (emitir, pagar no simulador, a rotina perceber, a pessoa confirmar ou marcar "Já conferi"). Nenhuma rede. Tudo numa
 * transação externa nunca confirmada; a lista roda em subtransação READ ONLY, como na rota: se gravasse, falharia.
 * Fixtures copiadas de lib/pagamentos/pix/parcela/baixa-pix.postgres.test.ts.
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

test("lembretes: a lista acompanha o Pix do Asaas do começo ao fim, sem gravar nada", { skip: !opt(), timeout: 600_000 }, async () => {
  const cliente = await conectarDescartavel();
  const db = cliente as unknown as Client;
  const flag = process.env.PIX_PARCELA_PROVEDOR_ENABLED;
  process.env.PIX_PARCELA_PROVEDOR_ENABLED = "on";
  try {
    await db.query("BEGIN");
    instalarPool(db);
    const sim = criarSimuladorAsaas({ hoje: () => HOJE });
    const transacao = transacaoSalva(db);
    const deps = (): Deps => ({ env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao });
    const A = await novaEmpresa(db);
    const B = await novaEmpresa(db);
    const c = await contrato(db, A, [{ valor: 100, vencimento: VENCE }, { valor: 200, vencimento: somarDias(VENCE, 60) }]);
    const outra = await contrato(db, A, [{ valor: 300, vencimento: VENCE }]);

    // Sem conta no Asaas: a lista funciona e a tela sabe avisar que o Pix não é percebido.
    const antes = await lista(db, A.id);
    assert.equal(antes.pix, "DESLIGADO");
    assert.equal(situacao(antes, c.parcelas[0]), "LIVRE");
    assert.equal(situacao(antes, c.parcelas[1]), null, "fora dos 30 dias");
    assert.deepEqual(await lista(db, A.id), antes, "repetir dá a mesma lista");
    const m = antes.livres.find((x) => x.parcelas[0]?.parcelaId === c.parcelas[0])!;
    assert.deepEqual([m.parcelas[0].numero, m.parcelas[0].total, m.parcelas[0].saldoCentavos, m.vencimento], [1, 2, 10000, VENCE]);
    assert.match(m.texto!, /parcela 1 de 2/);
    const deB = await lista(db, B.id);
    assert.deepEqual([deB.livres, deB.impedidas, deB.vencidas.quantidade], [[], [], 0], "outra empresa não vê nada");

    await conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-lb", provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal((await lista(db, A.id)).pix, "LIGADO");
    process.env.PIX_PARCELA_PROVEDOR_ENABLED = "off";
    assert.equal((await lista(db, A.id)).pix, "SO_ANTIGOS", "emissão desligada não é conta desligada");
    process.env.PIX_PARCELA_PROVEDOR_ENABLED = "on";

    // Pix gerado e não pago: ainda pode lembrar.
    const emitir = async (parcela: string) => {
      const r = await emitirPixDaParcela(deps(), A.id, parcela);
      assert.equal(r.ok, true, JSON.stringify(r));
      return (await db.query<{ id: string; externo: string }>("SELECT id::text, id_externo AS externo FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em DESC LIMIT 1", [parcela])).rows[0];
    };
    const e1 = await emitir(c.parcelas[0]);
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), "LIVRE", "P4: gerado e não pago");

    // Emissão cuja resposta se perdeu: segura já, antes de qualquer conciliação.
    const incerta = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
    // A resposta do POST se perde e nenhuma consulta depois dele conclui.
    let postou = false;
    const perdida = async (...a: Parameters<typeof sim.fetch>) => {
      if (postou) throw new Error("sem rede");
      const r = await sim.fetch(...a);
      if (a[1]?.method === "POST" && /\/payments$/.test(String(a[0]))) { postou = true; throw new Error("resposta perdida"); }
      return r;
    };
    await emitirPixDaParcela({ ...deps(), fetch: perdida as typeof fetch }, A.id, incerta.parcelas[0]).catch(() => null);
    assert.ok(postou);
    const estado = (await db.query<{ estado: string; marca: string | null }>("SELECT estado, sem_conclusao_desde::text AS marca FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid", [incerta.parcelas[0]])).rows;
    assert.deepEqual(estado, [{ estado: "INCERTA", marca: null }]);
    assert.equal(situacao(await lista(db, A.id), incerta.parcelas[0]), "PIX_SEM_RESPOSTA");

    // Provedor sem resposta (P5) e, voltando, livre de novo.
    await db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp() WHERE id = $1::uuid", [e1.id]);
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), "PIX_SEM_RESPOSTA");
    await db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = NULL WHERE id = $1::uuid", [e1.id]);

    // Pago: a rotina percebe e segura só esta parcela (P1); o clique dá baixa e ela some (P2).
    sim.pagar("cred-lb", e1.externo, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(deps(), A.id, e1.id), "PRONTO");
    const recebido = await lista(db, A.id);
    assert.equal(situacao(recebido, c.parcelas[0]), "PIX_PRONTO");
    assert.equal(recebido.impedidas.find((x) => x.motivo === "PIX_PRONTO")!.texto, null, "sem texto de cobrança para copiar");
    assert.equal(situacao(recebido, outra.parcelas[0]), "LIVRE");
    const aberta = async (parcela: string) => (await db.query<{ id: string; revisao: number }>("SELECT id::text, revisao FROM pix_a_conferir WHERE parcela_id = $1::uuid AND estado = 'ABERTO'", [parcela])).rows[0];
    const abertas = await linhasAbertasPix(deps(), A.sessao as never);
    assert.equal(abertas.ok, true);
    const l1 = await aberta(c.parcelas[0]);
    const confirmado = await confirmarRecebimentoPix(deps(), A.sessao as never, { linhaId: l1.id, revisao: l1.revisao }, { token: A.token, requestId: randomUUID() });
    assert.equal(confirmado.ok, true, JSON.stringify(confirmado));
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), null, "paga: some das duas abas");

    // "Já conferi" não é dinheiro: a parcela continua aberta e segurada (P3) até haver baixa.
    const e2 = await emitir(outra.parcelas[0]);
    sim.pagar("cred-lb", e2.externo, { liquido: 298 });
    sim.estornar("cred-lb", e2.externo, 100);
    assert.equal(await conciliarCobranca(deps(), A.id, e2.id), "CONFERIR");
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIR");
    const l2 = await aberta(outra.parcelas[0]);
    const visto = await jaConferi(deps(), A.sessao as never, { linhaId: l2.id, revisao: l2.revisao });
    assert.equal(visto.ok, true, JSON.stringify(visto));
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA");
    // Recebimento parcial registrado antes do clique: vale a hora em que foi confirmado, não a do registro.
    await db.query("SAVEPOINT parcial");
    await db.query("SET LOCAL session_replication_role = replica");
    const rec = await umId(db, `INSERT INTO pagamento_recebimentos (pagamento_id, valor_bruto, meio_pagamento, recebido_em, status, criado_em, confirmado_em)
      SELECT pl.pagamento_id, 100, 'PIX', now(), 'CONFIRMADO', now() - interval '1 day', now() - interval '1 day' FROM pagamento_parcelas pp JOIN pagamento_planos pl ON pl.id = pp.plano_id WHERE pp.id = $1::uuid RETURNING id`, [outra.parcelas[0]]);
    await db.query("INSERT INTO pagamento_recebimento_alocacoes (recebimento_id, parcela_id, valor_alocado) VALUES ($1::uuid, $2::uuid, 100)", [rec, outra.parcelas[0]]);
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA", "confirmado antes do clique não libera");
    await db.query("UPDATE pagamento_recebimentos SET confirmado_em = clock_timestamp() WHERE id = $1::uuid", [rec]);
    const saldo = await lista(db, A.id);
    assert.equal(situacao(saldo, outra.parcelas[0]), "LIVRE");
    assert.equal(saldo.livres.find((x) => x.parcelas[0]?.parcelaId === outra.parcelas[0])!.parcelas[0].saldoCentavos, 20_000, "só o que falta");
    await db.query("ROLLBACK TO SAVEPOINT parcial");

    // Conta desligada com QR aberto: ninguém perceberia o pagamento. Segura também depois de reconectar, antes da conciliação.
    const terceira = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
    const e3 = await emitir(terceira.parcelas[0]);
    await desconectarProvedorPix(deps(), A.sessao as never, A.id, { requestId: randomUUID() });
    const desligada = await lista(db, A.id);
    assert.equal(situacao(desligada, terceira.parcelas[0]), "PIX_DESCONECTADO");
    assert.equal(situacao(desligada, outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA", "o que uma pessoa já olhou prevalece");
    assert.equal(desligada.pix, "DESLIGADO");
    sim.pagar("cred-lb", e3.externo, { liquido: 98 });
    await conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-lb", provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal(situacao(await lista(db, A.id), terceira.parcelas[0]), "PIX_DESCONECTADO", "pago enquanto desligada: não libera ao reconectar");
    assert.equal(await conciliarCobranca(deps(), A.id, e3.id), "CONFERIR");
    assert.equal(situacao(await lista(db, A.id), terceira.parcelas[0]), "PIX_CONFERIR");
  } finally {
    if (flag === undefined) delete process.env.PIX_PARCELA_PROVEDOR_ENABLED; else process.env.PIX_PARCELA_PROVEDOR_ENABLED = flag;
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});

test("lembretes: baixa manual, cancelamento, PARAR, sem telefone, 'Já paguei', vencida e festa", { skip: !opt(), timeout: 600_000 }, async () => {
  const cliente = await conectarDescartavel();
  const db = cliente as unknown as Client;
  try {
    await db.query("BEGIN");
    instalarPool(db);
    const A = await novaEmpresa(db);
    const um = (opcoes: Parameters<typeof contrato>[3] = {}, vencimento = VENCE) => contrato(db, A, [{ valor: 100, vencimento }], opcoes);
    const semGatilhos = async (sql: string, valores: unknown[]) => {
      await db.query("SET LOCAL session_replication_role = replica");
      assert.equal((await db.query(sql, valores)).rowCount, 1);
      await db.query("SET LOCAL session_replication_role = origin");
    };

    const parcial = await um();
    const baixar = (valor: number) => registrarRecebimentoPagamento({
      pagamentoId: parcial.pagamento, meioPagamento: "PIX", valorBruto: valor, recebidoEm: HOJE, chaveIdempotencia: randomUUID(),
      metadataProvedor: { forma: "PIX" }, confirmarAgora: true, alocacoes: [{ parcelaId: parcial.parcelas[0], valor }],
    }, { token: A.token, usuarioId: A.gestor, origem: "teste", requestId: randomUUID(), executor: executor(db) });
    await baixar(40);
    const meio = (await lista(db, A.id)).livres.find((x) => x.parcelas[0]?.parcelaId === parcial.parcelas[0])!;
    assert.equal(meio.parcelas[0].saldoCentavos, 6000, "lembra só do que falta");
    assert.match(meio.texto!, /60,00/);
    await baixar(60);
    assert.equal(situacao(await lista(db, A.id), parcial.parcelas[0]), null, "quitada à mão some");
    await semGatilhos("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [parcial.contrato]);
    assert.equal(situacao(await lista(db, A.id), parcial.parcelas[0]), null, "paga e depois cancelada não volta como impedida");

    const cancelado = await um({ evento: somarDias(HOJE, 20) });
    await semGatilhos("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [cancelado.contrato]);
    const semAssinatura = await um();
    await semGatilhos("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [semAssinatura.contrato]);
    const semTelefone = await um({ telefone: null });
    const parou = await um({ telefone: "11955990001" });
    await db.query("INSERT INTO marketing_saidas_contato (empresa_id, tipo, valor, origem) VALUES ($1::uuid, 'TELEFONE', '5511955990001', 'RESPOSTA_PARAR')", [A.id]);
    const avisou = await um();
    const festaId = await umId(db, "SELECT id FROM festas WHERE contrato_id = $1::uuid", [avisou.contrato]);
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("INSERT INTO area_familia_avisos_pagamento (festa_id, empresa_id, pessoa_id, parcela_id, parcela_numero, saldo_centavos) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 10000)",
      [festaId, A.id, randomUUID(), avisou.parcelas[0]]);
    await db.query("SET LOCAL session_replication_role = origin");
    const vencida = await um({}, somarDias(HOJE, -18));
    const comFesta = await um({ evento: somarDias(HOJE, 25) }, somarDias(HOJE, 90));

    const l = await lista(db, A.id);
    assert.equal(situacao(l, cancelado.parcelas[0]), "CONTRATO_CANCELADO");
    assert.equal(l.impedidas.find((x) => x.parcelas[0]?.parcelaId === cancelado.parcelas[0])!.parcelas[0].saldoCentavos, 0, "sem inventar saldo");
    assert.equal(situacao(l, semAssinatura.parcelas[0]), "CONTRATO_SEM_ASSINATURA");
    assert.equal(situacao(l, semTelefone.parcelas[0]), "SEM_TELEFONE");
    assert.equal(situacao(l, parou.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(l, avisou.parcelas[0]), "FAMILIA_AVISOU");
    assert.equal(situacao(l, vencida.parcelas[0]), null, "vencida não entra na lista");
    assert.deepEqual(l.vencidas, { quantidade: 1, totalCentavos: 10000 });
    assert.ok(l.impedidas.some((x) => x.festa?.contratoId === cancelado.contrato && x.motivo === "CONTRATO_CANCELADO"), "festa cancelada mostra o motivo");
    const festas = l.livres.filter((x) => x.festa?.contratoId === comFesta.contrato);
    assert.deepEqual(festas.map((x) => x.tipo), ["FESTA", "FESTA_SEGUNDA"]);
    assert.match(festas[0].texto!, /para 20 convidados/);

    // Mudou a data da festa: a agenda se refaz sozinha (nada guardado).
    await semGatilhos("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,data}', to_jsonb($2::text)) WHERE id = $1::uuid", [comFesta.versao, somarDias(HOJE, 28)]);
    const depois = (await lista(db, A.id)).livres.filter((x) => x.festa?.contratoId === comFesta.contrato);
    assert.deepEqual(depois.map((x) => x.festa!.data), [somarDias(HOJE, 28), somarDias(HOJE, 28)]);
    const comParcela = await um({ evento: somarDias(HOJE, 50) });
    await semGatilhos("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,data}', to_jsonb($2::text)) WHERE id = $1::uuid", [comParcela.versao, somarDias(HOJE, 55)]);
    const remarcada = (await lista(db, A.id)).livres.find((x) => x.parcelas[0]?.parcelaId === comParcela.parcelas[0])!;
    assert.ok(remarcada.texto!.includes(somarDias(HOJE, 55).split("-").reverse().join("/")), "a parcela usa a data nova da festa");

    // Consulta todo dia pela entrada do serviço, com as mesmas parcelas abertas: nunca 4 em 7 dias (Astra r2 e r3).
    await db.query("SAVEPOINT diaria");
    const segunda = Array.from({ length: 7 }, (_, i) => somarDias(HOJE, i + 1)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1)!;
    const recorrente = await contrato(db, A, Array.from({ length: 20 }, (_, i) => ({ valor: 100, vencimento: somarDias(segunda, Math.floor(i / 2) * 7 + (i % 2) * 3) })), { evento: somarDias(HOJE, 300) });
    const liberados: string[] = [];
    for (let dia = HOJE; dia <= somarDias(segunda, 63); dia = somarDias(dia, 1)) {
      const doDia = (await listarLembretes(executor(db), A.id, new Date(`${dia}T12:00:00Z`))).livres;
      liberados.push(...doDia.filter((x) => x.envio === dia && x.clienteId === recorrente.cliente).map((x) => x.envio));
    }
    assert.ok(liberados.length > 20, String(liberados.length));
    for (const d of liberados) assert.ok(liberados.filter((x) => x <= d && x > somarDias(d, -7)).length <= 3, d);
    await db.query("ROLLBACK TO SAVEPOINT diaria");

    // PARAR do atendimento, descadastro e e-mail; e o número de consultas não cresce com as famílias.
    const contar = async () => { let n = 0; const x = executor(db); await listarLembretes({ query: (t, v) => { n += 1; return x.query(t, v); } }, A.id); return n; };
    const consultas = await contar();
    const descadastrou = await um(), porEmail = await um(), noAtendimento = await um({ telefone: "11955990002" });
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("INSERT INTO marketing_contato_preferencias (empresa_id, cliente_id, descadastrado_em, descadastro_origem) VALUES ($1::uuid, $2::uuid, now(), 'EQUIPE')", [A.id, descadastrou.cliente]);
    // Só na conversa, sem DDI e sem a marca de saída: a leitura em lote também alcança.
    await db.query("INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, nao_contatar) VALUES ($1::uuid, 'staging', '11955990002', true)", [A.id]);
    await db.query("SET LOCAL session_replication_role = origin");
    await db.query("UPDATE clientes SET email = 'Parou@Exemplo.test' WHERE id = $1::uuid", [porEmail.cliente]);
    await db.query("INSERT INTO marketing_saidas_contato (empresa_id, tipo, valor, origem) VALUES ($1::uuid, 'EMAIL', 'parou@exemplo.test', 'EQUIPE')", [A.id]);
    const fim = await lista(db, A.id);
    assert.equal(situacao(fim, descadastrou.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(fim, porEmail.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(fim, noAtendimento.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(await contar(), consultas);
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});
