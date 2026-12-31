import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Client } from "pg";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";
import { localSaoPaulo } from "../equipe/domain.ts";

/**
 * Porta da festa (187, F1a) no PostgreSQL REAL, com o serviço de produção e conexões e COMMITs de verdade (o banco de trabalho é
 * recriado a cada suíte): aceite do plano. Na 185, sem as tabelas, prova o 503.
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

const cod = () => `pf${randomBytes(3).toString("hex")}`;
const id = async (db: Client, sql: string, v: unknown[]) => (await db.query<{ id: string }>(sql, v)).rows[0].id;

async function empresa(db: Client) {
  const e = await id(db, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Empresa PF', 'PROVISIONAMENTO') RETURNING id`, [cod()]);
  await db.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
  return e;
}

type Vinculo = { empresa: string; papel?: string; capacidades?: string[] };
/** Identidade global + uma membership por empresa (papel e capacidades DAQUELA membership) + sessão. */
async function usuario(db: Client, vinculos: Vinculo[], papelGlobal = "REPRESENTANTE_AUTORIZADO") {
  const email = `${cod()}@example.test`;
  const u = await id(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Usuário PF', $2, $3, true) RETURNING id`,
    [email, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`, papelGlobal]);
  const memberships: Record<string, string> = {};
  for (const v of vinculos) {
    const m = await id(db, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), $3) RETURNING id`, [v.empresa, u, v.papel ?? papelGlobal]);
    await db.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
    for (const c of v.capacidades ?? []) {
      await db.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture 056')`, [v.empresa, m, c, u]);
    }
    memberships[v.empresa] = m;
  }
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  await db.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
     VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(csrf)]);
  return { id: u, token, csrf, email, memberships, sessao: { usuario_id: u, papel: papelGlobal } };
}

/** Contrato ASSINADO com versão vigente e a Festa dele, na empresa dada. */
async function festa(db: Client, empresaId: string, criador: string, ev: { data: string; inicio: string; fim: string }, convidados = 20) {
  const pacote = await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa PF', 1, true, true) RETURNING id`, [empresaId, cod().toUpperCase()]);
  const tabela = await id(db, `INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela PF', '2026-01-01', false, $2::uuid) RETURNING id`, [cod(), empresaId]);
  const preco = await id(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 100, 'PADRAO') RETURNING id`, [tabela, pacote]);
  const agenda = await id(db, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao) VALUES ($1, 'Agenda PF', '10:00', '18:00', 9) RETURNING id`, [cod()]);
  const cliente = await id(db, `INSERT INTO clientes (nome_completo, empresa_id) VALUES ('Cliente PF', $1::uuid) RETURNING id`, [empresaId]);
  const fechamento = await id(db, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
      categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status)
    VALUES ($7::date, '14:00', '18:00', $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'PADRAO', 'PADRAO', 20, 20, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $6::uuid, 'AGUARDANDO_PAGAMENTO') RETURNING id`,
    [agenda, empresaId, pacote, tabela, preco, cliente, ev.data]);
  const contrato = await id(db, `INSERT INTO contratos (fechamento_id, status, assinado_em) VALUES ($1::uuid, 'ASSINADO', now()) RETURNING id`, [fechamento]);
  const snapshot = { comercial: { valorFinalContrato: 100 }, aniversariante: { nome: "Bia Sintética" }, evento: { data: ev.data, horarioInicio: ev.inicio, horarioFim: ev.fim, convidados: convidados - 5, convidadosFaturados: convidados, pacote: { codigo: "PF", nome: "Festa PF" } }, contratacao: { buffet: {}, adicionais: [] } };
  const hash = hashSnapshotContrato(snapshot);
  // Formalização 019 completa (o que kidmais019_formalizacao exige na criação da Festa): documento revisado,
  // edição CONCLUIDA, assinaturas KIDMAIS e CLIENTE sobre o mesmo PDF e o mesmo snapshot.
  const pdf = Buffer.from(`%PDF-1.4
% PF contrato ${randomUUID()}
%%EOF
`);
  const pdfHash = createHash("sha256").update(pdf).digest("hex");
  const versao = await id(db, `INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
     VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
  const doc = await id(db, `INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
     VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_PF', 1, $3, $4, $5, $6::uuid) RETURNING id`, [versao, hash, pdfHash, pdf.length, pdf, criador]);
  const comprovante = await id(db, `INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf)
     VALUES ($1::uuid, 'COMPROVANTE_ASSINATURA', 1, $2, 'COMPROVANTE_PF', 1, $3, $4, $5) RETURNING id`, [versao, hash, pdfHash, pdf.length, pdf]);
  await db.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
     VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, criador, doc]);
  const validacao = await id(db, `INSERT INTO validacoes_identidade_cliente (cliente_id, canal, status, confirmado_em, token_prova_hash, prova_expira_em) VALUES ($1::uuid, 'EMAIL', 'CONFIRMADA', now(), $2, now() + interval '10 minutes') RETURNING id`, [cliente, randomBytes(32).toString("hex")]);
  await db.query(`INSERT INTO contrato_assinaturas (contrato_versao_id, parte, documento_id, usuario_id, sessao_id, autenticacao_metodo, autenticado_em, identidade_snapshot, snapshot_hash, pdf_hash, metodo, provider, assinado_em, request_id, chave_idempotencia, comprovante_documento_id)
     VALUES ($1::uuid, 'KIDMAIS', $2::uuid, $3::uuid, $4::uuid, 'SENHA', now(), $5::jsonb, $6, $7, 'SESSAO_REAUTENTICADA', 'INTERNAL', now(), $8::uuid, $9::uuid, $10::uuid)`,
    [versao, doc, criador, randomUUID(), JSON.stringify({ usuarioId: criador, papel: "REPRESENTANTE_AUTORIZADO", nome: "Usuário PF", cargo: null }), hash, pdfHash, randomUUID(), randomUUID(), comprovante]);
  await db.query(`INSERT INTO contrato_assinaturas (contrato_versao_id, parte, documento_id, validacao_identidade_id, identidade_snapshot, snapshot_hash, pdf_hash, metodo, provider, assinado_em, request_id, chave_idempotencia, comprovante_documento_id)
     VALUES ($1::uuid, 'CLIENTE', $2::uuid, $3::uuid, $4::jsonb, $5, $6, 'OTP', 'INTERNAL', now(), $7::uuid, $8::uuid, $9::uuid)`,
    [versao, doc, validacao, JSON.stringify({ schemaVersao: 1, clienteId: cliente, nome: "Cliente PF" }), hash, pdfHash, randomUUID(), randomUUID(), comprovante]);
  await db.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
  const f = await id(db, `INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id`,
    [contrato, versao, randomUUID(), createHash("sha256").update("pf").digest("hex"), criador]);
  return { festa: f, versao, cliente, contrato };
}


const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const HORA = 3_600_000;
/** Festa cujo início fica a tantas horas de agora, com 4 h de duração. Só no contrato (o que a porta lê): o fechamento não aceita passar da meia-noite. */
const evento = (emHoras: number) => {
  const i = localSaoPaulo(new Date(Date.now() + emHoras * HORA)), f = localSaoPaulo(new Date(Date.now() + (emHoras + 4) * HORA));
  return { data: i.slice(0, 10), inicio: i.slice(11, 16), fim: f.slice(11, 16) };
};
const EQUIPE = ["FESTA_CONSULTAR", "FESTA_OPERAR"], GESTAO = [...EQUIPE, "FESTA_CORRIGIR"];
type Contagem = { pessoas: number; pagantes: number; acima: number; contratados: number | null };
type Item = { chave: string; nome: string; situacao: string; adultos: number; criancas: number };
type Porta = { festa: Record<string, unknown>; porta: { situacao: string }; pode: { marcar: boolean; definirRegra: boolean }; temConvite: boolean; idadeTravada: boolean; regra: { situacao: string; revisao: number; regra: Record<string, unknown> };
  contagem: Contagem; itens: Item[]; chegadas: Array<{ id: string; chave: string | null; nome: string | null; marcadoEm: Date; desfeita: { em: Date; motivo: string | null } | null }>; repetidas: string[] };
type Resposta = { id: string; repetida: boolean; contagem: Contagem };

test("Porta (187) no banco real: repetição, dois aparelhos, outra empresa, horário, cancelada, regra e desfazer", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const db = await conectarDescartavel() as unknown as Client;
  const conexoes: Client[] = [], livres: Client[] = [], fila: Array<(c: Client) => void> = [];
  try {
    for (let n = 0; n < 6; n++) { const c = await conectarDescartavel({ travar: false }) as unknown as Client; conexoes.push(c); livres.push(c); }
    const soltar = (c: Client) => { const f = fila.shift(); if (f) f(c); else livres.push(c); };
    const pegar = async () => livres.pop() ?? await new Promise<Client>((ok) => fila.push(ok));
    (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = {
      query: async (sql: string, v?: unknown[]) => { const c = await pegar(); try { return await c.query(sql, v); } finally { soltar(c); } },
      connect: async () => { const c = await pegar(); return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release: () => soltar(c) }; },
    };
    const svc = exigir(resolve(root, "lib/porta/service.ts")) as {
      consultarPorta(f: string, c: unknown): Promise<Porta>; comandarPorta(f: string, raw: unknown, c: unknown): Promise<Resposta & { regra: Porta["regra"] }>;
      consultarRegraDaEmpresa(c: unknown): Promise<{ revisao: number; salva: boolean; podeEditar: boolean; regra: Record<string, unknown> }>;
      salvarRegraDaEmpresa(raw: unknown, c: unknown): Promise<{ revisao: number }>;
    };
    const ctx = (u: { token: string }) => ({ token: u.token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null });
    const recusa = (p: Promise<unknown>, status: number, re: RegExp, rotulo: string) => assert.rejects(p, (e: { status?: number; httpStatus?: number; message: string }) => {
      assert.equal(e.status ?? e.httpStatus, status, `${rotulo}: ${e.message}`); assert.match(e.message, re, rotulo); return true;
    }, rotulo);
    // Fixture gravada de verdade. As guardas diferidas da formalização não são o objeto aqui (mesma ressalva de tenant-festa.postgres.test.ts).
    // Com o papel de réplica, só os gatilhos ficam fora; a festa gravada é a mesma do contrato assinado.
    const novaFesta = (empresaId: string, criador: string, emHoras: number) => gravar(async () => { await db.query("SET LOCAL session_replication_role = replica"); return festa(db, empresaId, criador, evento(emHoras)); });
    const gravar = async <T>(fn: () => Promise<T>) => { await db.query("BEGIN"); try { const r = await fn(); await db.query("COMMIT"); return r; } catch (e) { await db.query("ROLLBACK"); throw e; } };

    const A = await gravar(() => empresa(db)), B = await gravar(() => empresa(db));
    const gestao = await gravar(() => usuario(db, [{ empresa: A, capacidades: GESTAO }]));
    const equipe = await gravar(() => usuario(db, [{ empresa: A, papel: "ADMINISTRATIVO", capacidades: EQUIPE }], "ADMINISTRATIVO"));
    const soVe = await gravar(() => usuario(db, [{ empresa: A, papel: "ADMINISTRATIVO", capacidades: ["FESTA_CONSULTAR"] }], "ADMINISTRATIVO"));
    const semNada = await gravar(() => usuario(db, [{ empresa: A, papel: "ADMINISTRATIVO" }], "ADMINISTRATIVO"));
    const outra = await gravar(() => usuario(db, [{ empresa: B, capacidades: GESTAO }]));
    const f1 = await novaFesta(A, gestao.id, -1);

    if (!(await db.query<{ ok: boolean }>("SELECT to_regclass('public.festa_chegadas') IS NOT NULL AS ok")).rows[0].ok) {
      await recusa(svc.consultarPorta(f1.festa, ctx(gestao)), 503, /ainda não está disponível/, "consulta sem a 187");
      await recusa(svc.consultarRegraDaEmpresa(ctx(gestao)), 503, /ainda não está disponível/, "regra sem a 187");
      return;
    }

    const token = () => randomBytes(32).toString("base64url");
    const convidar = (f: typeof f1, empresaId: string) => id(db, `INSERT INTO convites (empresa_id, festa_id, cliente_id, estabelecimento_id, publico_token, rascunho, versao_contrato_id)
      VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, $4, '{}'::jsonb, $5::uuid) RETURNING id`, [empresaId, f.festa, f.cliente, token(), f.versao]);
    const convite = await convidar(f1, A);
    const familia = async (c: string, e: string, nome: string, adultos: number, criancas: number) => {
      const i = randomUUID();
      await db.query("INSERT INTO convite_familias (id, convite_id, empresa_id, nome, adultos_previstos, criancas_previstas, token_hash) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)", [i, c, e, nome, adultos, criancas, randomBytes(32).toString("hex")]);
      return i;
    };
    const souza = await familia(convite, A, "Souza", 2, 1), lima = await familia(convite, A, "Lima", 2, 2);
    const chaveReal = randomUUID();
    await db.query("INSERT INTO convite_respostas (convite_id, chave, nome, presenca, adultos, criancas) VALUES ($1::uuid, $2::uuid, 'Rocha', true, 2, 1)", [convite, chaveReal]);

    const T1 = randomUUID(), T2 = randomUUID();
    const marcar = (extra: Record<string, unknown>) => ({ acao: "marcar", id: randomUUID(), aparelho: T1, haSegundos: 0, adultos: 2, criancas: 1, criancasGratis: 0, babas: 0, criancaGratisMeses: 71, ...extra });
    const daFamilia = (familiaId: string, extra: Record<string, unknown> = {}) => marcar({ tipo: "FAMILIA", familiaId, ...extra });
    const desfazer = (chegadaId: string, extra: Record<string, unknown> = {}) => ({ acao: "desfazer", id: randomUUID(), aparelho: T1, haSegundos: 0, chegadaId, ...extra });
    const total = async (f = f1.festa) => Number((await db.query<{ n: string }>("SELECT count(*) n FROM festa_chegadas WHERE festa_id = $1::uuid", [f])).rows[0].n);
    const regra = { criancaGratisMeses: 71, limiteTipo: "TERCO_CONTRATADOS", limiteFixo: null, aniversariantePaga: false, familiaPaga: false, babaPaga: true };

    await t.test("quem pode: sem capacidade não vê; quem só vê não marca; Equipe marca e não define a regra; outra empresa recebe 404", async () => {
      await recusa(svc.consultarPorta(f1.festa, ctx(semNada)), 403, /FESTA_CONSULTAR/, "sem capacidade");
      assert.deepEqual((await svc.consultarPorta(f1.festa, ctx(soVe))).pode, { marcar: false, definirRegra: false });
      await recusa(svc.comandarPorta(f1.festa, daFamilia(souza), ctx(soVe)), 403, /FESTA_OPERAR/, "só vê");
      await recusa(svc.comandarPorta(f1.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(equipe)), 403, /Gestão/, "Equipe confirma regra");
      await recusa(svc.salvarRegraDaEmpresa({ ...regra, revisao: 0 }, ctx(equipe)), 403, /Gestão/, "Equipe salva regra");
      await recusa(svc.consultarPorta(f1.festa, ctx(outra)), 404, /não encontrada/, "outra empresa consulta");
      await recusa(svc.comandarPorta(f1.festa, daFamilia(souza), ctx(outra)), 404, /não encontrada/, "outra empresa marca");
      await recusa(svc.comandarPorta(f1.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(outra)), 404, /não encontrada/, "outra empresa confirma");
      await recusa(svc.consultarPorta(randomUUID(), ctx(gestao)), 404, /não encontrada/, "festa inexistente");
      assert.equal(await total(), 0);
    });

    await t.test("regra: festa anterior à regra pede a Gestão antes da primeira marcação; revisão velha recusa", async () => {
      assert.equal((await svc.consultarPorta(f1.festa, ctx(equipe))).regra.situacao, "PENDENTE");
      await recusa(svc.comandarPorta(f1.festa, daFamilia(souza), ctx(equipe)), 409, /Gestão precisa confirmar/, "sem regra");
      const antes = await svc.consultarRegraDaEmpresa(ctx(equipe));
      assert.deepEqual([antes.salva, antes.revisao, antes.podeEditar, antes.regra], [false, 0, false, regra]);
      assert.equal((await svc.salvarRegraDaEmpresa({ ...regra, revisao: 0 }, ctx(gestao))).revisao, 1);
      await recusa(svc.salvarRegraDaEmpresa({ ...regra, revisao: 0 }, ctx(gestao)), 409, /alterada por outra pessoa/, "revisão velha");
      assert.equal((await svc.consultarPorta(f1.festa, ctx(equipe))).regra.situacao, "PENDENTE", "salvar agora não vale para a festa já contratada");
      assert.equal((await svc.comandarPorta(f1.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao))).regra.situacao, "CONFIRMADA");
      await recusa(svc.comandarPorta(f1.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao)), 409, /alterada/, "confirmação velha");
      assert.equal((await db.query("SELECT 1 FROM auditoria WHERE acao IN ('PORTA_REGRA_EMPRESA_SALVA', 'PORTA_REGRA_FESTA_CONFIRMADA')")).rowCount, 2);
    });

    let primeira = "";
    await t.test("repetição grava uma vez, também em paralelo; o mesmo id com outros dados recusa", async () => {
      const p = daFamilia(souza, { criancasGratis: 1 });
      primeira = p.id as string;
      const r = await Promise.all(Array.from({ length: 5 }, (_, n) => svc.comandarPorta(f1.festa, { ...p, haSegundos: n }, ctx(equipe))));
      assert.equal(r.filter((x) => !x.repetida).length, 1);
      assert.equal(await total(), 1);
      for (const x of r) assert.deepEqual([x.contagem.pessoas, x.contagem.pagantes, x.contagem.contratados], [3, 2, 20]);
      const comNome = marcar({ tipo: "SEM_CONVITE", nome: "Ana Sintética" });
      await svc.comandarPorta(f1.festa, comNome, ctx(equipe));
      assert.equal((await svc.comandarPorta(f1.festa, { ...comNome, nome: null }, ctx(equipe))).repetida, true, "a fila que perdeu o nome não duplica");
      await svc.comandarPorta(f1.festa, desfazer(comNome.id as string), ctx(gestao));
      await recusa(svc.comandarPorta(f1.festa, { ...p, adultos: 3 }, ctx(equipe)), 409, /já foi usada/, "mesmo id, outros dados");
      const fB = await novaFesta(B, outra.id, -1);
      await svc.comandarPorta(fB.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(outra));
      await recusa(svc.comandarPorta(fB.festa, marcar({ tipo: "SEM_CONVITE", id: p.id }), ctx(outra)), 409, /já foi usada/, "id de outra empresa");
      await recusa(svc.comandarPorta(fB.festa, daFamilia(souza), ctx(outra)), 404, /Família não encontrada/, "família de outra empresa");
      assert.equal(await total(fB.festa), 0);
    });

    await t.test("dois aparelhos ao mesmo tempo somam, e a família acima do confirmado aparece para conferir", async () => {
      await Promise.all([T1, T2].flatMap((aparelho) => [1, 2, 3].map((n) => svc.comandarPorta(f1.festa, marcar({ tipo: "SEM_CONVITE", aparelho, adultos: n, criancas: 0 }), ctx(aparelho === T1 ? equipe : gestao)))));
      await svc.comandarPorta(f1.festa, daFamilia(lima, { criancas: 2 }), ctx(equipe));
      assert.deepEqual((await svc.consultarPorta(f1.festa, ctx(equipe))).repetidas, []);
      const repetida = daFamilia(lima, { criancas: 2, aparelho: T2 });
      const r = await svc.comandarPorta(f1.festa, repetida, ctx(gestao));
      assert.deepEqual([r.contagem.pessoas, r.contagem.pagantes, r.contagem.acima], [23, 22, 2]);
      assert.deepEqual((await svc.consultarPorta(f1.festa, ctx(equipe))).repetidas, [`f:${lima}`]);
      await svc.comandarPorta(f1.festa, desfazer(repetida.id as string, { motivo: "MARCACAO_REPETIDA" }), ctx(equipe));
      const v = await svc.consultarPorta(f1.festa, ctx(equipe));
      assert.deepEqual([v.repetidas, v.contagem.pessoas, v.contagem.pagantes, v.contagem.acima], [[], 19, 18, 0]);
      assert.equal(v.chegadas.find((c) => c.id === repetida.id)?.desfeita?.motivo, "MARCACAO_REPETIDA", "a original fica no histórico");
    });

    await t.test("link geral usa código derivado; a resposta não leva a chave, valor, telefone nem o nome completo", async () => {
      const v = await svc.consultarPorta(f1.festa, ctx(equipe)), rocha = v.itens.find((i) => i.nome === "Rocha")!;
      assert.match(rocha.chave, /^g:[0-9a-f]{32}$/);
      const p = marcar({ tipo: "LINK_GERAL", codigo: rocha.chave.slice(2) });
      await svc.comandarPorta(f1.festa, p, ctx(equipe));
      await recusa(svc.comandarPorta(f1.festa, marcar({ tipo: "LINK_GERAL", codigo: "0".repeat(32) }), ctx(equipe)), 404, /Família não encontrada/, "código inventado");
      const w = await svc.consultarPorta(f1.festa, ctx(equipe)), texto = JSON.stringify(w);
      assert.equal(w.chegadas.find((c) => c.id === p.id)?.chave, rocha.chave);
      assert.ok(!texto.includes(chaveReal) && !texto.includes("Bia Sintética") && !texto.includes("Cliente PF"));
      assert.doesNotMatch(texto, /valor|preco|telefone|email|endereco|nascimento|token/i);
      assert.deepEqual([w.festa.nome, w.porta.situacao, w.temConvite], ["Bia", "ABERTA", true]);
      await svc.comandarPorta(f1.festa, desfazer(p.id as string), ctx(equipe));
    });

    await t.test("desfazer: na hora sem motivo; depois de 1 minuto pede motivo; duas vezes, uma vale; desfazer não se desfaz", async () => {
      // Teto de segurança: barra chegada nova, nunca a correção.
      const cheia = await novaFesta(A, gestao.id, -1), ultima = randomUUID();
      await svc.comandarPorta(cheia.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao));
      await db.query(`INSERT INTO festa_chegadas (id, empresa_id, festa_id, tipo, adultos, criancas, criancas_gratis, babas, aniversariantes, aparelho, marcado_em, usuario_id, pedido_hash)
        SELECT CASE WHEN n = 5000 THEN $4::uuid ELSE gen_random_uuid() END, $1::uuid, $2::uuid, 'SEM_CONVITE', 1, 0, 0, 0, 0, gen_random_uuid(), clock_timestamp() - interval '1 second', $3::uuid, repeat('a', 64) FROM generate_series(1, 5000) n`, [A, cheia.festa, equipe.id, ultima]);
      await assert.rejects(svc.comandarPorta(cheia.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe)), (e: { code?: string }) => e.code === "LIMITE_ATINGIDO");
      assert.equal((await svc.comandarPorta(cheia.festa, desfazer(ultima, { motivo: "MARCACAO_REPETIDA" }), ctx(equipe))).contagem.pessoas, 4999);
      const antiga = marcar({ tipo: "SEM_CONVITE", haSegundos: 120, nome: "Ana Sintética" });
      await svc.comandarPorta(f1.festa, antiga, ctx(equipe));
      await recusa(svc.comandarPorta(f1.festa, desfazer(antiga.id as string), ctx(equipe)), 400, /motivo/, "sem motivo");
      await recusa(svc.comandarPorta(f1.festa, desfazer(antiga.id as string, { haSegundos: 1800 }), ctx(equipe)), 400, /motivo/, "idade inventada não escapa do motivo");
      await recusa(svc.comandarPorta(f1.festa, desfazer(antiga.id as string, { haSegundos: 120 }), ctx(equipe)), 400, /motivo/, "idade igual à da chegada também não");
      const r = await Promise.allSettled([1, 2].map(() => svc.comandarPorta(f1.festa, desfazer(antiga.id as string, { motivo: "CONTEI_ERRADO" }), ctx(equipe))));
      assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      const d = (await db.query<{ id: string }>("SELECT id FROM festa_chegadas WHERE desfaz_id = $1::uuid", [antiga.id])).rows[0].id;
      await recusa(svc.comandarPorta(f1.festa, desfazer(d, { motivo: "CONTEI_ERRADO" }), ctx(equipe)), 404, /não encontrada/, "desfazer o desfazer");
      const nova = marcar({ tipo: "SEM_CONVITE" });
      await svc.comandarPorta(f1.festa, nova, ctx(equipe));
      const volta = desfazer(nova.id as string, { haSegundos: 120 });
      await svc.comandarPorta(f1.festa, volta, ctx(equipe));
      const h = (await svc.consultarPorta(f1.festa, ctx(equipe))).chegadas.find((c) => c.id === nova.id)!;
      assert.ok(h.desfeita!.em >= h.marcadoEm, "o desfazer nunca aparece antes da chegada");
      assert.equal((await svc.comandarPorta(f1.festa, { ...volta, haSegundos: 172801 }, ctx(equipe))).repetida, true, "reenvio do desfazer já gravado");
    });

    await t.test("aniversariante, pais e irmãos: entram na contagem e só pagam se a regra disser; mudar a regra recalcula", async () => {
      const antes = (await svc.consultarPorta(f1.festa, ctx(equipe))).contagem;
      const c = await svc.comandarPorta(f1.festa, { acao: "marcar", tipo: "CASA", id: randomUUID(), aparelho: T1, haSegundos: 0, adultos: 2, criancas: 1, aniversariantes: 1 }, ctx(equipe));
      assert.deepEqual([c.contagem.pessoas - antes.pessoas, c.contagem.pagantes - antes.pagantes], [4, 0]);
      const r = await svc.comandarPorta(f1.festa, { acao: "confirmar_regra", regra: { ...regra, aniversariantePaga: true, familiaPaga: true }, revisao: 1 }, ctx(gestao));
      assert.deepEqual([r.regra.revisao, r.contagem.pagantes - antes.pagantes], [2, 4]);
    });

    await t.test("festa contratada depois da regra: a primeira marcação copia a regra do buffet, uma vez só; festa sem convite também abre", async () => {
      const f = await novaFesta(A, gestao.id, -1);
      const v = await svc.consultarPorta(f.festa, ctx(equipe));
      assert.deepEqual([v.temConvite, v.regra.situacao, v.itens], [false, "AUTOMATICA", []]);
      await Promise.all([1, 2, 3].map(() => svc.comandarPorta(f.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe))));
      assert.deepEqual((await db.query("SELECT origem, revisao FROM festa_porta_regras WHERE festa_id = $1::uuid", [f.festa])).rows, [{ origem: "AUTOMATICA", revisao: 1 }]);
      assert.equal(await total(f.festa), 3);
      await svc.salvarRegraDaEmpresa({ ...regra, criancaGratisMeses: null, revisao: 1 }, ctx(gestao));
      assert.equal((await svc.consultarPorta(f.festa, ctx(equipe))).regra.regra.criancaGratisMeses, 71, "mudar a do buffet não muda a festa");
      await recusa(svc.comandarPorta(f.festa, daFamilia(souza), ctx(equipe)), 404, /Família não encontrada/, "família de outra festa");
      // Salvar de novo não tira a regra de quem já estava coberto: vale a versão da época do contrato.
      const g = await novaFesta(A, gestao.id, -1);
      await svc.salvarRegraDaEmpresa({ ...regra, limiteTipo: "SEM_LIMITE", revisao: 2 }, ctx(gestao));
      const w = await svc.consultarPorta(g.festa, ctx(equipe));
      assert.deepEqual([w.regra.situacao, w.regra.regra.criancaGratisMeses, w.regra.regra.limiteTipo], ["AUTOMATICA", null, "TERCO_CONTRATADOS"]);
      // Contrato importado: o documento antigo pode dizer outra coisa, então a Gestão confirma.
      const h = await novaFesta(A, gestao.id, -1);
      await db.query("SET session_replication_role = replica");
      try { await db.query("UPDATE fechamentos SET origem_fechamento = 'IMPORTACAO_HISTORICA' WHERE id = (SELECT fechamento_id FROM contratos WHERE id = $1::uuid)", [h.contrato]); } finally { await db.query("SET session_replication_role = origin"); }
      assert.equal((await svc.consultarPorta(h.festa, ctx(equipe))).regra.situacao, "PENDENTE");
      await assert.rejects(svc.comandarPorta(h.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe)), (e: { code?: string }) => e.code === "REGRA_PENDENTE");
    });

    await t.test("toda recusa sai da rota com código fixo; outra empresa e festa inexistente respondem igual", async () => {
      const http = exigir(resolve(root, "lib/equipe/http.ts")) as { respostaDeErro(e: unknown): Response };
      const resposta = async (p: Promise<unknown>) => { const r = http.respostaDeErro(await p.then(() => assert.fail("passou"), (e) => e)); return { status: r.status, corpo: await r.json() as { ok: boolean; erro: string; codigo?: string } }; };
      const casos: Array<[() => Promise<unknown>, number, string]> = [
        [() => svc.consultarPorta(f1.festa, ctx(semNada)), 403, "SEM_PERMISSAO"],
        [() => svc.comandarPorta(f1.festa, daFamilia(souza), ctx(soVe)), 403, "SEM_PERMISSAO"],
        [() => svc.comandarPorta(f1.festa, daFamilia(randomUUID()), ctx(equipe)), 404, "CONVIDADO_NAO_ENCONTRADO"],
        [() => svc.comandarPorta(f1.festa, desfazer(randomUUID()), ctx(equipe)), 404, "CHEGADA_NAO_ENCONTRADA"],
      ];
      for (const [p, status, codigo] of casos) { const r = await resposta(p()); assert.deepEqual([r.status, r.corpo.codigo], [status, codigo], r.corpo.erro); }
      const alheia = await resposta(svc.consultarPorta(f1.festa, ctx(outra)));
      assert.deepEqual([alheia.status, alheia.corpo.codigo], [404, "FESTA_NAO_ENCONTRADA"]);
      assert.deepEqual(alheia, await resposta(svc.consultarPorta(randomUUID(), ctx(outra))));
    });

    await t.test("idade: com criança marcada não muda; desfeita, muda; marcação com a idade antiga recusa e não grava", async () => {
      const f = await novaFesta(A, gestao.id, -1);
      const codigo = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: { code?: string; httpStatus?: number }) => { assert.deepEqual([e.code, e.httpStatus], [code, 409]); return true; });
      const confirmar = (r: Record<string, unknown>, revisao: number) => svc.comandarPorta(f.festa, { acao: "confirmar_regra", regra: { ...regra, ...r }, revisao }, ctx(gestao));
      await confirmar({}, 0);
      await svc.comandarPorta(f.festa, marcar({ tipo: "SEM_CONVITE", criancas: 0, criancaGratisMeses: 59 }), ctx(equipe));
      await svc.comandarPorta(f.festa, { acao: "marcar", tipo: "CASA", id: randomUUID(), aparelho: T1, haSegundos: 0, adultos: 2, criancas: 1, aniversariantes: 1 }, ctx(equipe));
      assert.equal((await svc.consultarPorta(f.festa, ctx(equipe))).idadeTravada, false, "sem criança separada por idade");
      assert.equal((await confirmar({ criancaGratisMeses: 83 }, 1)).regra.revisao, 2);
      // Fila sem internet, separada com a idade de antes.
      const antiga = marcar({ tipo: "SEM_CONVITE", haSegundos: 600 });
      await codigo(svc.comandarPorta(f.festa, antiga, ctx(equipe)), "IDADE_MUDOU");
      assert.equal(await total(f.festa), 2);
      const conferida = { ...antiga, criancasGratis: 1, criancaGratisMeses: 83 };
      assert.equal((await svc.comandarPorta(f.festa, conferida, ctx(equipe))).repetida, false, "o mesmo id vale depois de conferir");
      assert.equal((await svc.consultarPorta(f.festa, ctx(equipe))).idadeTravada, true);
      for (const criancaGratisMeses of [71, null]) await codigo(confirmar({ criancaGratisMeses }, 2), "IDADE_TRAVADA");
      assert.equal((await confirmar({ criancaGratisMeses: 83, limiteTipo: "SEM_LIMITE", babaPaga: false }, 2)).regra.revisao, 3, "o resto continua editável");
      await svc.comandarPorta(f.festa, desfazer(conferida.id as string, { motivo: "CONTEI_ERRADO" }), ctx(gestao));
      assert.equal((await confirmar({}, 3)).regra.revisao, 4);
      assert.equal((await svc.comandarPorta(f.festa, conferida, ctx(equipe))).repetida, true, "reenvio do que já foi gravado responde antes da idade");
      // Mudança e chegada ao mesmo tempo: uma das duas é recusada, nunca as duas entram.
      const r = await Promise.allSettled([confirmar({ criancaGratisMeses: 59 }, 4), svc.comandarPorta(f.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe))]);
      assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      assert.match(String((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.code), /^IDADE_(MUDOU|TRAVADA)$/);
      // Regra do buffet ainda não copiada: a recusa pela idade também não deixa a cópia para trás.
      const g = await novaFesta(A, gestao.id, -1);
      await codigo(svc.comandarPorta(g.festa, marcar({ tipo: "SEM_CONVITE", criancaGratisMeses: 59 }), ctx(equipe)), "IDADE_MUDOU");
      assert.equal((await svc.consultarPorta(g.festa, ctx(equipe))).regra.situacao, "AUTOMATICA");
    });

    await t.test("buffet em somente leitura: consulta abre e nada diz que pode gravar", async () => {
      const C = await gravar(() => empresa(db));
      const dona = await gravar(() => usuario(db, [{ empresa: C, capacidades: GESTAO }])), recepcao = await gravar(() => usuario(db, [{ empresa: C, papel: "ADMINISTRATIVO", capacidades: EQUIPE }], "ADMINISTRATIVO"));
      const f = await novaFesta(C, dona.id, -1);
      assert.deepEqual((await svc.consultarPorta(f.festa, ctx(dona))).pode, { marcar: true, definirRegra: true });
      await db.query("INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim) VALUES ($1::uuid, 'TESTE', clock_timestamp() - interval '40 days', clock_timestamp() - interval '10 days')", [C]);
      for (const u of [dona, recepcao]) assert.deepEqual((await svc.consultarPorta(f.festa, ctx(u))).pode, { marcar: false, definirRegra: false });
      assert.equal((await svc.consultarRegraDaEmpresa(ctx(dona))).podeEditar, false);
      await assert.rejects(svc.comandarPorta(f.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(recepcao)), (e: { code?: string; httpStatus?: number }) => e.code === "ACESSO_COMERCIAL" && e.httpStatus === 402);
    });

    await t.test("rotas: dado inválido e JSON quebrado respondem 400 com código fixo", async () => {
      const { NextRequest } = exigir("next/server") as typeof import("next/server");
      type Rota = { POST(r: unknown, c?: unknown): Promise<Response> };
      const festaRota = exigir(resolve(root, "app/api/admin/festas/[festaId]/porta/route.ts")) as Rota, regraRota = exigir(resolve(root, "app/api/admin/configuracoes/porta/route.ts")) as Rota;
      const antes = process.env.PORTA_FESTA_ENABLED;
      process.env.PORTA_FESTA_ENABLED = "true";
      try {
        const pedir = (caminho: string, body: string) => new NextRequest(`http://localhost:3000${caminho}`, { method: "POST", body, headers: { "content-type": "application/json", host: "localhost:3000", origin: "http://localhost:3000",
          cookie: `kidmais_admin_dev=${gestao.token}`, "x-csrf-token": gestao.csrf } });
        const naFesta = (body: string, festaId = f1.festa) => festaRota.POST(pedir(`/api/admin/festas/${festaId}/porta`, body), { params: Promise.resolve({ festaId }) });
        const naRegra = (body: string) => regraRota.POST(pedir("/api/admin/configuracoes/porta", body), {});
        const esperado = { ok: false, erro: "Dados inválidos. Confira os campos.", codigo: "DADOS_INVALIDOS" };
        for (const [rotulo, p] of [["adultos 51", naFesta(JSON.stringify(marcar({ tipo: "SEM_CONVITE", adultos: 51 })))], ["JSON quebrado", naFesta("{")], ["festa sem id", naFesta("{}", "x")],
          ["nome com um emoji só", naFesta(JSON.stringify(marcar({ tipo: "SEM_CONVITE", nome: "\u{1F600}" })))],
          ["regra inválida", naRegra(JSON.stringify({ ...regra, limiteFixo: 3, revisao: 0 }))], ["regra quebrada", naRegra("{")]] as Array<[string, Promise<Response>]>) {
          const r = await p; assert.deepEqual([r.status, await r.json()], [400, esperado], rotulo);
        }
        const boa = await naFesta(JSON.stringify(desfazer(randomUUID())));
        assert.deepEqual([boa.status, (await boa.json() as { codigo?: string }).codigo], [404, "CHEGADA_NAO_ENCONTRADA"], "a regra de negócio segue com o código dela");
      } finally { if (antes === undefined) delete process.env.PORTA_FESTA_ENABLED; else process.env.PORTA_FESTA_ENABLED = antes; }
    });

    await t.test("horário: antes e depois recusa; atraso dentro do horário entra; reenvio depois de fechar responde igual", async () => {
      const cedo = await novaFesta(A, gestao.id, 3), tarde = await novaFesta(A, gestao.id, -8);
      for (const f of [cedo, tarde]) await svc.comandarPorta(f.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao));
      await recusa(svc.comandarPorta(cedo.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe)), 409, /abre 2 horas antes/, "cedo");
      await recusa(svc.comandarPorta(tarde.festa, marcar({ tipo: "SEM_CONVITE" }), ctx(equipe)), 409, /fechou 3 horas depois/, "tarde");
      const p = marcar({ tipo: "SEM_CONVITE", haSegundos: 5 * 3600 });
      assert.equal((await svc.comandarPorta(tarde.festa, p, ctx(equipe))).repetida, false);
      assert.equal((await svc.comandarPorta(tarde.festa, { ...p, haSegundos: 0 }, ctx(equipe))).repetida, true);
      // Prazo de 48 h: o que já foi gravado continua reconhecido; envio novo vencido recebe código próprio e não grava.
      assert.equal((await svc.comandarPorta(tarde.festa, { ...p, haSegundos: 172801 }, ctx(equipe))).repetida, true);
      await assert.rejects(svc.comandarPorta(tarde.festa, marcar({ tipo: "SEM_CONVITE", haSegundos: 172801 }), ctx(equipe)), (e: { code?: string }) => e.code === "ENVIO_VENCIDO");
      await assert.rejects(svc.comandarPorta(tarde.festa, marcar({ tipo: "SEM_CONVITE", haSegundos: Number.MAX_SAFE_INTEGER }), ctx(equipe)), (e: { code?: string }) => e.code === "ENVIO_VENCIDO");
      await recusa(svc.comandarPorta(tarde.festa, desfazer(p.id as string, { motivo: "MARCACAO_REPETIDA" }), ctx(equipe)), 409, /fechou/, "Equipe desfaz depois de fechar");
      // Hora do aparelho dentro da janela, mas a porta já fechou no servidor: a decisão é da Gestão, com motivo.
      await assert.rejects(svc.comandarPorta(tarde.festa, desfazer(p.id as string, { haSegundos: 5 * 3600 }), ctx(equipe)), (e: { code?: string }) => e.code === "PORTA_FECHADA");
      await assert.rejects(svc.comandarPorta(tarde.festa, desfazer(p.id as string, { haSegundos: 5 * 3600 }), ctx(gestao)), (e: { code?: string }) => e.code === "MOTIVO_OBRIGATORIO");
      await recusa(svc.comandarPorta(tarde.festa, desfazer(p.id as string), ctx(gestao)), 400, /motivo/, "Gestão sem motivo");
      assert.equal(await total(tarde.festa), 1); assert.equal(await total(cedo.festa), 0);
      assert.equal((await svc.comandarPorta(tarde.festa, desfazer(p.id as string, { motivo: "MARCACAO_REPETIDA" }), ctx(gestao))).contagem.pessoas, 0);
    });

    await t.test("a consulta não espera nem trava: responde com a empresa, o contrato, a festa e o convite travados por outra pessoa", async () => {
      await db.query("BEGIN");
      try {
        await db.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", [A]);
        await db.query("SELECT 1 FROM contratos WHERE id = $1::uuid FOR UPDATE", [f1.contrato]);
        await db.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR UPDATE", [f1.festa]);
        await db.query("SELECT 1 FROM convites WHERE id = $1::uuid FOR UPDATE", [convite]);
        const r = await Promise.race([svc.consultarPorta(f1.festa, ctx(equipe)), new Promise<null>((ok) => setTimeout(ok, 5000, null))]);
        assert.ok(r, "a consulta esperou a trava");
      } finally { await db.query("ROLLBACK"); }
    });

    await t.test("o banco recusa por conta própria: outra empresa, outra festa, alterar, apagar; só o nome pode sair", async () => {
      const cols = "id, empresa_id, festa_id, tipo, convite_id, familia_id, resposta_codigo, nome, adultos, criancas, criancas_gratis, babas, aniversariantes, desfaz_id, motivo, aparelho, marcado_em, usuario_id, pedido_hash";
      const nega = async (sql: string, v: unknown[], re: RegExp, rotulo: string) => { await assert.rejects(db.query(sql, v), (e: Error & { constraint?: string }) => re.test(`${e.message} ${e.constraint}`), rotulo); };
      const copiar = (troca: Record<string, string>) => `INSERT INTO festa_chegadas (${cols}) SELECT ${cols.split(", ").map((c) => c === "id" ? "gen_random_uuid()" : troca[c] ?? c).join(", ")} FROM festa_chegadas WHERE id = $1::uuid`;
      const f2 = await novaFesta(A, gestao.id, -1);
      await nega(copiar({ empresa_id: `'${B}'::uuid` }), [primeira], /não é desta empresa/, "outra empresa");
      await nega(copiar({ festa_id: `'${f2.festa}'::uuid` }), [primeira], /convite não é desta festa/, "convite de outra festa");
      await nega(copiar({ criancas_gratis: "2::smallint" }), [primeira], /kidmais187_chegada_quantidades/, "isenção maior");
      await nega(copiar({ familia_id: "NULL::uuid" }), [primeira], /kidmais187_chegada_origem/, "família sem família");
      await nega(copiar({ nome: "'Criança'" }), [primeira], /kidmais187_chegada_origem/, "nome em família");
      await nega(copiar({ marcado_em: "clock_timestamp() + interval '1 hour'" }), [primeira], /kidmais187_chegada_prazo/, "no futuro");
      const DESFAZ = "INSERT INTO festa_chegadas (id, empresa_id, festa_id, tipo, adultos, criancas, criancas_gratis, babas, aniversariantes, desfaz_id, aparelho, marcado_em, usuario_id, pedido_hash) VALUES ($1::uuid, $2::uuid, $3::uuid, 'DESFAZER', 0, 0, 0, 0, 0, $4::uuid, $1::uuid, clock_timestamp(), $5::uuid, repeat('b', 64))";
      const proprio = randomUUID();
      await nega(DESFAZ, [proprio, A, f1.festa, proprio, gestao.id], /já gravada nesta festa/, "desfazer a si mesmo");
      await nega(DESFAZ, [randomUUID(), A, f1.festa, randomUUID(), gestao.id], /já gravada nesta festa/, "desfazer inexistente");
      await nega(DESFAZ, [randomUUID(), A, f2.festa, primeira, gestao.id], /já gravada nesta festa/, "desfazer de outra festa");
      await nega("UPDATE festa_chegadas SET adultos = 9 WHERE id = $1::uuid", [primeira], /não é alterada/, "alterar");
      await nega("DELETE FROM festa_chegadas WHERE id = $1::uuid", [primeira], /não é apagada/, "apagar");
      await nega("UPDATE porta_regras_empresa SET baba_paga = false", [], /não aceita UPDATE/, "alterar regra antiga");
      await nega("DELETE FROM porta_regras_empresa", [], /não aceita DELETE/, "apagar regra antiga");
      await nega("TRUNCATE festa_chegadas", [], /não aceita TRUNCATE/, "truncate");
      await nega("INSERT INTO festa_porta_regras (festa_id, empresa_id, limite_tipo, aniversariante_paga, familia_paga, baba_paga, origem, atualizado_por) VALUES ($1::uuid, $2::uuid, 'SEM_LIMITE', false, false, true, 'GESTAO', $3::uuid)", [f2.festa, B, gestao.id], /não é desta empresa/, "regra de outra empresa");
      assert.equal((await db.query("UPDATE festa_chegadas SET nome = NULL WHERE nome = 'Ana Sintética'")).rowCount, 2);
    });

    await t.test("festa cancelada fecha a porta, e nada fora das tabelas da porta mudou", async () => {
      assert.deepEqual((await db.query("SELECT presenca, adultos, criancas FROM convite_respostas WHERE convite_id = $1::uuid", [convite])).rows, [{ presenca: true, adultos: 2, criancas: 1 }]);
      assert.equal((await db.query("SELECT 1 FROM festa_contagens_convidados WHERE festa_id = $1::uuid", [f1.festa])).rowCount, 0);
      const antes = await total();
      await db.query("SET session_replication_role = replica");
      try { await db.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [f1.contrato]); } finally { await db.query("SET session_replication_role = origin"); }
      await recusa(svc.consultarPorta(f1.festa, ctx(gestao)), 409, /cancelada/, "consulta");
      await recusa(svc.comandarPorta(f1.festa, daFamilia(souza), ctx(gestao)), 409, /cancelada/, "marcar");
      assert.equal(await total(), antes);
    });
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    for (const c of conexoes) await encerrarDescartavel(c as never, false);
    await encerrarDescartavel(db as never);
  }
});
