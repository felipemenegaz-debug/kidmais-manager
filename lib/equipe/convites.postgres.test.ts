import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import ts from "typescript";
import type { Client } from "pg";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";
import { cliente, cod, comercial, empresa, executor, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * Reservas e convites da equipe (M02-F2, 168) pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL, com dados COMMITADOS e três
 * conexões (c1 e c2 = duas telas ou dois toques; c3 grava fixtures e observa). Roda no modelo 168 e no 167: sem a 168 os
 * comandos dão 503 claro, a leitura diz "não instalado", a página pública responde indisponível e a F1 segue igual.
 * Fixtures 100% sintéticas; contrato formalizado e plano gravados com session_replication_role = replica (precedente:
 * equipe.postgres.test.ts). Todo o console é capturado: nenhum segredo de link pode aparecer em log.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const exigirCjs = createRequire(import.meta.url);
const extensoes = exigirCjs.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, filename: string) => void>;
extensoes[".ts"] = (m, filename) => {
  const saida = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, caminho: string) => `require(${JSON.stringify(resolve(raiz, caminho))})`);
  m._compile(saida, filename);
};
process.env.EQUIPE_ENABLED = "true";
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${"x".repeat(24)}`;

type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type R = Record<string, unknown>;
type Reserva = { id: string; prestadorId: string; nome: string; ordem: number; aprovada: boolean; aprovacaoVale: boolean; jaConvidado: boolean; valorCentavos?: number | null };
type VagaC = { vagaId: string; revisao: number; situacao: string; revisarTurno: boolean; oQueFazer: string | null; reservas: Reserva[];
  proxima: null | { reservaId: string; nome: string }; convite: null | (R & { id: string; valorCentavos?: number | null }); historico: Array<R & { estado: string }> };
type Convites = { instalado: boolean; convitesNoPlano: boolean; veValores?: boolean; vagas: VagaC[]; eventos: Array<R & { tipo: string; origem: string; dados: R; valores?: R | null }> };
type Conv = {
  comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<Convites>;
  MSG_TERMOS_MUDARAM: string; MSG_JA_HA_CONVITE: string; MSG_NAO_APROVADA: string; MSG_CONVITES_INDISPONIVEIS: string; MSG_CONVITE_FECHADO: string;
};
type Pub = { responderConvitePublico(raw: unknown): Promise<R & { situacao: string; termos?: string; valorCentavos?: number | null }>; INDISPONIVEL: R };
type Eq = {
  consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ id: string; revisao: number; titular: null | { prestadorId: string; valorCentavos?: number | null } }> }>;
  comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }>;
  MSG_TELA_ANTIGA_VAGA: string; MSG_SO_GESTAO_VALOR: string;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };

const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
const pid = async (c: Client) => Number((await c.query("SELECT pg_backend_pid() AS p")).rows[0].p);
const adiado = () => { let liberar!: () => void; const p = new Promise<void>((r) => { liberar = r; }); return { p, liberar }; };
async function esperarBloqueio(obs: Client, alvo: number, bloqueador: number) {
  for (let i = 0; i < 500; i++) {
    await obs.query("SELECT pg_stat_clear_snapshot()");
    const r = (await obs.query("SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS b", [alvo, bloqueador])).rows[0];
    if (r?.b) return;
    await new Promise((fim) => setTimeout(fim, 10));
  }
  throw new Error(`backend ${alvo} não ficou bloqueado por ${bloqueador}`);
}

test("M02-F2: reservas, convites e página pública pelos serviços reais", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c2 = await conectarDescartavel({ travar: false });
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  let barreira: { conexao: Client; trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (c: Client) => ({ async query(sql: string, v?: unknown[]) {
    const r = await c.query(sql, v);
    if (barreira && barreira.conexao === c && barreira.trecho.test(sql)) { const b = barreira; barreira = null; b.chegou.liberar(); await b.seguir.p; }
    return r;
  }, release() {} });
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v), connect: async () => conexaoDa(tela.getStore() ?? c1) };
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  // Todo o console do processo enquanto o teste roda: nenhum segredo pode aparecer.
  const log: string[] = [];
  const originais = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = (...a: unknown[]) => { log.push(format(...a)); originais[k](...a); };
  const segredos: string[] = [];
  try {
    const cv = exigirCjs(resolve(raiz, "lib/equipe/convites.ts")) as Conv;
    const pub = exigirCjs(resolve(raiz, "lib/equipe/convites-publico.ts")) as Pub;
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const planos = exigirCjs(resolve(raiz, "lib/assinatura/limites-usuarios.ts")) as Planos;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const instalada = (await um("SELECT to_regclass('public.festa_vaga_ofertas') IS NOT NULL AS ok")).ok as boolean;

    // ---------------------------------------------------------------- fixtures
    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@convites.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture convites')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Convites A sintético"), B = await empresa(c3, "Buffet Convites B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gA2 = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A segunda tela");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    type P = typeof gA;

    let dia = 0, tel = 0;
    const bases = new Map<string, Awaited<ReturnType<typeof comercial>>>([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.UTC(2027, 5, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Convites Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@convites.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, "15:00", "19:00");
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% convites ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("convites").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data, empresa: e };
      });
    }
    type Festa = Awaited<ReturnType<typeof festaFormal>>;
    async function remarcar(p: Festa, data: string) {
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const n = Number((await um("SELECT max(numero_versao) AS n FROM contrato_versoes WHERE contrato_id = $1::uuid", [p.contrato])).n) + 1;
        const snapshot = snapshotDe(p.f, data, "15:00", "19:00");
        await c3.query("UPDATE contrato_versoes SET status = 'SUBSTITUIDA', substituido_em = now() WHERE contrato_id = $1::uuid AND status = 'ASSINADA'", [p.contrato]);
        const v = (await c3.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, $2, 'ASSINADA', $3::jsonb, $4, now(), 1, $5, 'OTP') RETURNING id::text AS id`, [p.contrato, n, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)])).rows[0].id;
        await c3.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [p.contrato, v]);
        await c3.query("UPDATE contratos SET versao_atual = $2 WHERE id = $1::uuid", [p.contrato, n]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return v;
      });
    }
    async function plano(e: string, nome: "ESSENCIAL" | "PROFISSIONAL" | "PREMIUM", dono: string) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), $2, 'MENSAL', 'teste-168', 9700, 9700, $3) RETURNING id::text AS id`, [e, nome, dono])).rows[0].id;
        await c3.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $2 WHERE id = $1`, [k, cod("pay_")]);
        await c3.query(`INSERT INTO empresa_assinaturas (empresa_id, plano, situacao, ciclo, periodo_atual_fim, teste_inicio, teste_fim, contratacao_atual_id)
          VALUES ($1, $2, 'ATIVA', 'MENSAL', now() + interval '30 days', now() - interval '40 days', now() - interval '10 days', $3)
          ON CONFLICT (empresa_id) DO UPDATE SET plano = EXCLUDED.plano, contratacao_atual_id = EXCLUDED.contratacao_atual_id`, [e, nome, k]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      return planos.planoConfirmado(executor(c3), e);
    }

    // Atalhos pelos serviços reais.
    const eqCmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const cmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const ler = (p: Festa, g: P = gA) => naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, g.ctx()));
    const lerEq = (p: Festa, g: P = gA) => naTela(c1, () => eq.consultarEquipeDaFesta(p.festaId, g.ctx()));
    const publico = (corpo: R, c = c1) => naTela(c, () => pub.responderConvitePublico(corpo));
    const prestador = async (nome: string, g: P = gA, telefone?: string) =>
      (await naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome, ...(telefone ? { telefone } : {}) }, g.ctx()))).prestadorId;
    const novaVaga = async (p: Festa, g: P = gA, extra: R = {}) =>
      (await eqCmd(p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true, ...extra }, g)).vagaId as string;
    const vagaC = async (p: Festa, vagaId: string, g: P = gA) => (await ler(p, g)).vagas.find((v) => v.vagaId === vagaId)!;
    /** Reserva aprovada pela Gestão (R$ 180, compensação R$ 50 por padrão). */
    async function reservaAprovada(p: Festa, vagaId: string, prestadorId: string, valor = 18000, comp = 5000) {
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId }) as { reservaId: string };
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: valor, compensacaoCentavos: comp });
      return reservaId;
    }
    async function oferta(p: Festa, vagaId: string, reservaId: string, g: P = gA, prazoMinutos = 120) {
      const v = await vagaC(p, vagaId);
      const r = await cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos, confirmarAvisos: true }, g) as { ofertaId: string; segredo: string; revisao: number };
      assert.match(r.segredo, /^[A-Za-z0-9_-]{43}$/);
      segredos.push(r.segredo);
      return r;
    }
    const termosDe = async (segredo: string) => {
      const v = await publico({ acao: "ver", segredo });
      assert.equal(v.situacao, "ABERTA");
      return v.termos as string;
    };
    const estado = async (ofertaId: string) => (await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).estado as string;
    const designacoes = async (vagaId: string) => Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE vaga_id = $1::uuid", [vagaId])).n);
    const aceites = async (vagaId: string) => Number((await um("SELECT count(*) AS n FROM festa_vaga_aceites WHERE vaga_id = $1::uuid", [vagaId])).n);

    // ---------------------------------------------------------------- Sem a 168: F1 igual, convites indisponíveis com clareza
    if (!instalada) {
      await t.test("sem a 168: leitura diz não instalado, comando 503 claro, link indisponível, F1 funciona", async () => {
        const p = await festaFormal(A);
        const ana = await prestador("Ana Sem168 Sintética");
        const vagaId = await novaVaga(p);
        await eqCmd(p, { acao: "designar", vagaId, revisao: 1, prestadorId: ana, confirmarAvisos: true });
        assert.equal((await lerEq(p)).vagas[0].titular?.prestadorId, ana, "F1 segue escalando");
        const l = await ler(p);
        assert.equal(l.instalado, false);
        await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: ana }), erro(503, new RegExp(cv.MSG_CONVITES_INDISPONIVEIS)));
        assert.deepEqual(await publico({ acao: "ver", segredo: randomBytes(32).toString("base64url") }), pub.INDISPONIVEL);
      });
      return;
    }

    // ---------------------------------------------------------------- Fluxo feliz, GET não consome, mensagem e origem do aceite
    await t.test("aprovação, oferta, ver não consome, aceite cria a titular pela posse do link; valores só na Gestão", async () => {
      const p = await festaFormal(A);
      const ana = await prestador("Ana Convite Sintética", gA, "61911110001");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, ana);
      const o = await oferta(p, vagaId, reservaId, opA);
      // "ver" é a ação explícita; repetido não consome nem muda o estado.
      const v1 = await publico({ acao: "ver", segredo: o.segredo });
      const v2 = await publico({ acao: "ver", segredo: o.segredo });
      assert.equal(v1.situacao, "ABERTA"); assert.equal(v2.situacao, "ABERTA");
      assert.equal(v1.valorCentavos, 18000); assert.equal(v1.nome, "Ana");
      assert.equal(await estado(o.ofertaId), "ABERTA");
      const abertos = (await ler(p)).eventos.filter((e) => e.tipo === "LINK_ABERTO");
      assert.equal(abertos.length, 1, "abertura registrada uma vez por emissão");
      assert.equal(abertos[0].origem, "POSSE_DO_LINK");
      const r = await publico({ acao: "aceitar", segredo: o.segredo, termos: v1.termos });
      assert.equal(r.situacao, "ACEITA");
      assert.equal(await estado(o.ofertaId), "ACEITA");
      const aceite = await um("SELECT origem, valor_centavos::int AS v, compensacao_centavos::int AS c FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [o.ofertaId]);
      assert.deepEqual(aceite, { origem: "POSSE_DO_LINK", v: 18000, c: 5000 });
      const e = await lerEq(p);
      assert.equal(e.vagas[0].titular?.prestadorId, ana);
      assert.equal(e.vagas[0].titular?.valorCentavos, 18000);
      const g = await vagaC(p, vagaId);
      assert.equal(g.situacao, "ACEITA");
      // Quem só opera: nenhum valor na leitura (reservas, convite, histórico, eventos).
      const op = await ler(p, opA);
      assert.equal(op.veValores, false);
      assert.ok(!JSON.stringify(op).includes("18000") && !JSON.stringify(op).includes("5000"), "operador não recebe valor");
      assert.ok(JSON.stringify(await ler(p)).includes("18000"), "a Gestão recebe o valor");
      // Depois do aceite o link não mostra mais nada.
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.INDISPONIVEL);
    });

    // ---------------------------------------------------------------- Termos: 180 aprovado não vira 220 nem outro turno
    await t.test("reserva aprovada a R$ 180 não recebe oferta de R$ 220 nem de outro turno; não Gestão não manda valor nem aprova", async () => {
      const p = await festaFormal(A);
      const bia = await prestador("Bia Termos Sintética");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, bia);
      let v = await vagaC(p, vagaId);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos: 60, valorCentavos: 22000, confirmarAvisos: true }),
        erro(409, new RegExp(cv.MSG_TERMOS_MUDARAM.slice(0, 30))), "220 com aprovação de 180");
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos: 60, valorCentavos: 18000, confirmarAvisos: true }, opA),
        erro(403, new RegExp(eq.MSG_SO_GESTAO_VALOR)), "operador mandando valor");
      await assert.rejects(cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 0 }, opA), erro(403, new RegExp(eq.MSG_SO_GESTAO_VALOR)));
      // Outro turno: a aprovação deixa de valer.
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: v.revisao, funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
      v = await vagaC(p, vagaId);
      assert.equal(v.reservas[0].aprovada, true); assert.equal(v.reservas[0].aprovacaoVale, false);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos: 60, confirmarAvisos: true }),
        erro(409, new RegExp(cv.MSG_TERMOS_MUDARAM.slice(0, 30))), "outro turno");
      // Reaprovado no turno novo, quem só opera cria a oferta da reserva aprovada.
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      const o = await oferta(p, vagaId, reservaId, opA);
      assert.equal(await estado(o.ofertaId), "ABERTA");
      // Mudar os termos com a oferta aberta revoga a oferta: o link morre.
      v = await vagaC(p, vagaId);
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: v.revisao, funcao: "Monitor", tarefas: "Recreação e pintura", data: p.data, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.INDISPONIVEL);
      // Sem aprovação nenhuma: recusa clara.
      const cris = await prestador("Cris Sem Aprovação Sintética");
      const { reservaId: r2 } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: cris }) as { reservaId: string };
      v = await vagaC(p, vagaId);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId: r2, prazoMinutos: 60 }), erro(409, new RegExp(cv.MSG_NAO_APROVADA)));
    });

    // ---------------------------------------------------------------- Link: reemissão, revogação, voltar
    await t.test("link antigo após reemissão não serve; voltar após revogação não aceita; recusa mostra a próxima reserva", async () => {
      const p = await festaFormal(A);
      const davi = await prestador("Davi Link Sintético"), eva = await prestador("Eva Link Sintética");
      const vagaId = await novaVaga(p);
      const r1 = await reservaAprovada(p, vagaId, davi);
      await reservaAprovada(p, vagaId, eva);
      const o = await oferta(p, vagaId, r1);
      const termosAntigos = await termosDe(o.segredo);
      const novo = await cmd(p, { acao: "gerar_link", vagaId, ofertaId: o.ofertaId }) as { segredo: string };
      segredos.push(novo.segredo);
      assert.notEqual(novo.segredo, o.segredo);
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.INDISPONIVEL, "link antigo depois da reemissão");
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos: termosAntigos }), pub.INDISPONIVEL, "aceite pelo link antigo");
      const termos = await termosDe(novo.segredo);
      await cmd(p, { acao: "revogar_oferta", vagaId, ofertaId: o.ofertaId, motivo: "Mudou de ideia (sintético)" });
      // "Voltar" no navegador: a tela ainda tem os termos, mas a oferta foi revogada.
      assert.deepEqual(await publico({ acao: "aceitar", segredo: novo.segredo, termos }), pub.INDISPONIVEL, "voltar após revogação");
      assert.equal(await designacoes(vagaId), 0);
      // Nova oferta para Davi e recusa: a tela mostra Eva como próxima, com convite de um toque.
      const o2 = await oferta(p, vagaId, r1);
      assert.equal((await publico({ acao: "recusar", segredo: o2.segredo, termos: await termosDe(o2.segredo) })).situacao, "RECUSADA");
      const v = await vagaC(p, vagaId);
      assert.equal(v.situacao, "RECUSADA");
      assert.equal(v.proxima?.nome, "Eva Link Sintética");
      assert.match(v.oQueFazer ?? "", /Próxima reserva: Eva/);
      await assert.rejects(cmd(p, { acao: "gerar_link", vagaId, ofertaId: o2.ofertaId }), erro(409, new RegExp(cv.MSG_CONVITE_FECHADO)));
    });

    // ---------------------------------------------------------------- Prazo
    await t.test("vencimento: agora >= prazo vence pela hora do servidor; aceite antes do prazo vale; depois não", async () => {
      const p = await festaFormal(A);
      const fabi = await prestador("Fabi Prazo Sintética"), gil = await prestador("Gil Prazo Sintético");
      const vagaId = await novaVaga(p);
      const r1 = await reservaAprovada(p, vagaId, fabi);
      await reservaAprovada(p, vagaId, gil);
      // Vencimento antes do aceite: prazo exatamente agora (sem rotina; a hora é a do servidor).
      const o = await oferta(p, vagaId, r1);
      const termos = await termosDe(o.segredo);
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '1 hour', prazo = clock_timestamp() WHERE id = $1::uuid", [o.ofertaId]);
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.INDISPONIVEL, "aceite depois do prazo");
      assert.equal(await estado(o.ofertaId), "VENCIDA");
      assert.equal(await designacoes(vagaId), 0);
      const v = await vagaC(p, vagaId);
      assert.equal(v.situacao, "VENCIDA"); assert.equal(v.proxima?.nome, "Gil Prazo Sintético");
      // Aceite antes do vencimento: vale; o prazo passar depois não muda nada.
      const o2 = await oferta(p, vagaId, v.proxima!.reservaId);
      assert.equal((await publico({ acao: "aceitar", segredo: o2.segredo, termos: await termosDe(o2.segredo) })).situacao, "ACEITA");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '1 hour', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid AND estado = 'ACEITA'", [o2.ofertaId]);
      await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: fabi }).catch(() => null);
      assert.equal(await estado(o2.ofertaId), "ACEITA");
      assert.equal(await aceites(vagaId), 1);
    });

    // ---------------------------------------------------------------- Corridas nas duas ordens
    const corrida = async <T, U>(primeira: Client, trecho: RegExp, a: () => Promise<T>, b: (c: Client) => Promise<U>) => {
      const segunda = primeira === c1 ? c2 : c1;
      barreira = { conexao: primeira, trecho, chegou: adiado(), seguir: adiado() };
      const bar = barreira;
      const pa = naTela(primeira, a);
      // Se a primeira terminar sem chegar ao trecho, a corrida não aconteceu: falha na hora em vez de esperar o tempo-limite.
      const semBarreira = pa.then(() => { throw new Error(`a primeira operação terminou sem passar por ${trecho}`); });
      semBarreira.catch(() => undefined);
      await Promise.race([bar.chegou.p, semBarreira]).finally(() => { if (barreira === bar) barreira = null; });
      const pb = b(segunda).then((x) => ({ ok: x }), (e: unknown) => ({ erro: `${(e as { status?: number }).status}:${(e as Error).message}` }));
      await esperarBloqueio(c3, await pid(segunda), await pid(primeira));
      bar.seguir.liberar();
      return { a: await pa, b: await pb };
    };

    await t.test("clique duplo no aceite (dois toques simultâneos): uma titular, um aceite, os dois veem ACEITA", async () => {
      for (const primeira of [c1, c2]) {
        const p = await festaFormal(A);
        const h = await prestador(`Hugo Duplo ${primeira === c1 ? 1 : 2} Sintético`);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, h));
        const termos = await termosDe(o.segredo);
        const r = await corrida(primeira, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }),
          (c) => publico({ acao: "aceitar", segredo: o.segredo, termos }, c));
        assert.equal(r.a.situacao, "ACEITA"); assert.deepEqual(r.b, { ok: { situacao: "ACEITA" } });
        assert.equal(await designacoes(vagaId), 1); assert.equal(await aceites(vagaId), 1);
      }
    });

    await t.test("duas ofertas na mesma vaga (duas telas): uma vence, a outra recebe tela antiga", async () => {
      for (const primeira of [c1, c2]) {
        const p = await festaFormal(A);
        const i1 = await prestador("Ivo Duas Sintético"), i2 = await prestador("Iara Duas Sintética");
        const vagaId = await novaVaga(p);
        const ra = await reservaAprovada(p, vagaId, i1), rb = await reservaAprovada(p, vagaId, i2);
        const rev = (await vagaC(p, vagaId)).revisao;
        const r = await corrida(primeira, /INSERT INTO festa_vaga_ofertas/,
          () => cv.comandarConvites(p.festaId, { acao: "criar_oferta", chave: randomUUID(), versaoId: p.versao, vagaId, revisao: rev, reservaId: ra, prazoMinutos: 60, confirmarAvisos: true }, gA.ctx()),
          (c) => cmd(p, { acao: "criar_oferta", vagaId, revisao: rev, reservaId: rb, prazoMinutos: 60, confirmarAvisos: true }, gA2, c));
        segredos.push(String(r.a.segredo));
        assert.deepEqual(r.b, { erro: `409:${eq.MSG_TELA_ANTIGA_VAGA}` });
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vagaId])).n), 1);
        // Com a oferta aberta, mesmo com a revisão nova, não nasce a segunda.
        await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: (await vagaC(p, vagaId)).revisao, reservaId: rb, prazoMinutos: 60, confirmarAvisos: true }),
          erro(409, new RegExp(cv.MSG_JA_HA_CONVITE)));
      }
    });

    await t.test("aceite × troca de titular, nas duas ordens", async () => {
      // Aceite primeiro: a troca com a revisão vista antes recebe tela antiga; a titular é quem aceitou.
      {
        const p = await festaFormal(A);
        const j = await prestador("Jade Aceita Sintética"), k = await prestador("Kiko Troca Sintético");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, j));
        const termos = await termosDe(o.segredo);
        const rev = (await lerEq(p)).vagas[0].revisao;
        const r = await corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }),
          (c) => eqCmd(p, { acao: "designar", vagaId, revisao: rev, prestadorId: k, confirmarAvisos: true }, gA2, c));
        assert.equal(r.a.situacao, "ACEITA"); assert.deepEqual(r.b, { erro: `409:${eq.MSG_TELA_ANTIGA_VAGA}` });
        assert.equal((await lerEq(p)).vagas[0].titular?.prestadorId, j);
      }
      // Troca primeiro: a oferta é revogada na mesma transação; o aceite que esperava responde indisponível.
      {
        const p = await festaFormal(A);
        const j = await prestador("Joana Aceita Sintética"), k = await prestador("Kátia Troca Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, j));
        const termos = await termosDe(o.segredo);
        const rev = (await lerEq(p)).vagas[0].revisao;
        const r = await corrida(c1, /UPDATE festa_vaga_ofertas/, () => eq.comandarEquipe(p.festaId, { acao: "designar", chave: randomUUID(), versaoId: p.versao, vagaId, revisao: rev, prestadorId: k, confirmarAvisos: true }, gA.ctx()),
          (c) => publico({ acao: "aceitar", segredo: o.segredo, termos }, c));
        assert.deepEqual(r.b, { ok: pub.INDISPONIVEL });
        assert.equal(await estado(o.ofertaId), "REVOGADA");
        assert.equal((await lerEq(p)).vagas[0].titular?.prestadorId, k);
        assert.equal(await aceites(vagaId), 0);
      }
    });

    await t.test("aceite × cancelamento da contratação, nas duas ordens", async () => {
      const revisoes = new Map<string, number>();
      const cancelar = (p: Festa, c?: Client) => {
        const f = () => festas.comandarFesta(p.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: revisoes.get(p.festaId), versaoId: p.versao, motivo: "Família desistiu (sintético)" }, gA.ctx());
        return c ? naTela(c, f) : f();
      };
      const anotar = async (p: Festa) => { revisoes.set(p.festaId, Number((await um("SELECT revisao FROM festas WHERE id = $1::uuid", [p.festaId])).revisao)); };
      {
        const p = await festaFormal(A);
        const l = await prestador("Lia Cancela Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, l));
        const termos = await termosDe(o.segredo);
        await anotar(p);
        const r = await corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }), (c) => cancelar(p, c));
        assert.equal(r.a.situacao, "ACEITA"); assert.ok("ok" in r.b, JSON.stringify(r.b));
        // O cancelamento encerra a titular; o aceite (imutável) fica no histórico.
        assert.equal((await um("SELECT count(*) AS n FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vagaId])).n, "0");
        assert.equal(await aceites(vagaId), 1); assert.equal(await estado(o.ofertaId), "ACEITA");
      }
      {
        const p = await festaFormal(A);
        const m = await prestador("Mia Cancela Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, m));
        const termos = await termosDe(o.segredo);
        await anotar(p);
        const r = await corrida(c1, /UPDATE festa_vaga_ofertas/, () => cancelar(p), (c) => publico({ acao: "aceitar", segredo: o.segredo, termos }, c));
        assert.deepEqual(r.b, { ok: pub.INDISPONIVEL });
        assert.equal(await estado(o.ofertaId), "REVOGADA"); assert.equal(await designacoes(vagaId), 0);
        await assert.rejects(cmd(p, { acao: "gerar_link", vagaId, ofertaId: o.ofertaId }), erro(409));
      }
    });

    await t.test("aceite × remarcação, nas duas ordens", async () => {
      {
        // Remarcação antes: o aceite com a tela antiga responde indisponível (vaga com revisão de turno pendente).
        const p = await festaFormal(A);
        const n = await prestador("Nina Remarca Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, n));
        const termos = await termosDe(o.segredo);
        await remarcar(p, dataUnica());
        assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.INDISPONIVEL);
        assert.equal(await designacoes(vagaId), 0);
        assert.equal((await vagaC(p, vagaId)).revisarTurno, true);
      }
      {
        // Aceite antes: a titular fica e a remarcação marca o turno para revisar (regra da F1).
        const p = await festaFormal(A);
        const o2 = await prestador("Otto Remarca Sintético");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, o2));
        assert.equal((await publico({ acao: "aceitar", segredo: o.segredo, termos: await termosDe(o.segredo) })).situacao, "ACEITA");
        await remarcar(p, dataUnica());
        const v = await vagaC(p, vagaId);
        assert.equal(v.revisarTurno, true); assert.equal(v.situacao, "ACEITA");
      }
    });

    // ---------------------------------------------------------------- Isolamento
    await t.test("mesmo telefone em dois buffets: links, leituras e comandos não cruzam", async () => {
      const pa = await festaFormal(A), pb = await festaFormal(B);
      const xa = await prestador("Xis Mesmo Telefone A", gA, "61988887777"), xb = await prestador("Xis Mesmo Telefone B", gB, "61988887777");
      const va = await novaVaga(pa), vb = await novaVaga(pb, gB);
      const ra = await reservaAprovada(pa, va, xa);
      const { reservaId: rb } = await naTela(c1, () => cv.comandarConvites(pb.festaId, { acao: "adicionar_reserva", chave: randomUUID(), versaoId: pb.versao, vagaId: vb, prestadorId: xb }, gB.ctx())) as { reservaId: string };
      await naTela(c1, () => cv.comandarConvites(pb.festaId, { acao: "aprovar_reserva", chave: randomUUID(), versaoId: pb.versao, vagaId: vb, reservaId: rb, valorCentavos: 12345, compensacaoCentavos: 0 }, gB.ctx()));
      const oa = await oferta(pa, va, ra);
      const revB = (await naTela(c1, () => cv.consultarConvitesDaFesta(pb.festaId, gB.ctx()))).vagas[0].revisao;
      const ob = await naTela(c1, () => cv.comandarConvites(pb.festaId, { acao: "criar_oferta", chave: randomUUID(), versaoId: pb.versao, vagaId: vb, revisao: revB, reservaId: rb, prazoMinutos: 60, confirmarAvisos: true }, gB.ctx())) as { ofertaId: string; segredo: string };
      segredos.push(ob.segredo);
      // O link de A aceita só em A.
      assert.equal((await publico({ acao: "aceitar", segredo: oa.segredo, termos: await termosDe(oa.segredo) })).situacao, "ACEITA");
      assert.equal(await estado(ob.ofertaId), "ABERTA");
      assert.equal(await designacoes(vb), 0);
      const vB = await publico({ acao: "ver", segredo: ob.segredo });
      assert.equal(vB.valorCentavos, 12345); assert.ok(!JSON.stringify(vB).includes("Convites A"));
      // Leitura e comandos cruzados respondem como inexistentes.
      await assert.rejects(naTela(c1, () => cv.consultarConvitesDaFesta(pa.festaId, gB.ctx())), erro(404));
      await assert.rejects(cmd(pa, { acao: "adicionar_reserva", vagaId: va, prestadorId: xb }), erro(404));
      await assert.rejects(cmd(pa, { acao: "gerar_link", vagaId: va, ofertaId: ob.ofertaId }), erro(404));
      await assert.rejects(cmd(pa, { acao: "aprovar_reserva", vagaId: va, reservaId: rb, valorCentavos: 1, compensacaoCentavos: 0 }), erro(404));
      await assert.rejects(cmd(pa, { acao: "revogar_oferta", vagaId: vb, ofertaId: ob.ofertaId, motivo: "forjado" }), erro(404));
      assert.ok(!JSON.stringify(await ler(pa)).includes("12345"), "valor de B fora da leitura de A");
    });

    // ---------------------------------------------------------------- Repetição idempotente sem segredo
    await t.test("repetição da criação devolve o mesmo resultado sem o segredo e um evento só", async () => {
      const p = await festaFormal(A);
      const q = await prestador("Quim Repete Sintético");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, q);
      const corpo = { acao: "criar_oferta", chave: randomUUID(), versaoId: p.versao, vagaId, revisao: (await vagaC(p, vagaId)).revisao, reservaId, prazoMinutos: 60, confirmarAvisos: true };
      const r1 = await naTela(c1, () => cv.comandarConvites(p.festaId, corpo, gA.ctx())) as R;
      const r2 = await naTela(c1, () => cv.comandarConvites(p.festaId, corpo, gA.ctx())) as R;
      segredos.push(String(r1.segredo));
      assert.equal(r2.repetido, true); assert.equal(r2.segredo, undefined); assert.equal(r2.ofertaId, r1.ofertaId);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_CRIADA'", [r1.ofertaId])).n), 1);
    });

    // ---------------------------------------------------------------- Plano
    await t.test("Essencial: convites recusados com mensagem clara, F1 funcionando, histórico visível depois de trocar de plano", async () => {
      const E = await emTx(() => empresa(c3, "Buffet Convites Essencial sintético"));
      const baseE = await emTx(() => comercial(c3, E));
      const gE = await pessoa(E, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Essencial");
      bases.set(E, baseE); donos.set(E, gE.u);
      assert.equal(await plano(E, "PROFISSIONAL", gE.u), "profissional");
      const p = await festaFormal(E);
      const r = await prestador("Rui Plano Sintético", gE);
      const vagaId = await novaVaga(p, gE);
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: r }, gE) as { reservaId: string };
      assert.equal(await plano(E, "ESSENCIAL", gE.u), "essencial");
      await assert.rejects(cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 100, compensacaoCentavos: 0 }, gE),
        (e: unknown) => (e as { httpStatus?: number }).httpStatus === 403 && (e as { code?: string }).code === "RECURSO_FORA_DO_PLANO" && /Profissional/.test((e as Error).message) && /continuam guardados/.test((e as Error).message));
      const l = await ler(p, gE);
      assert.equal(l.convitesNoPlano, false);
      assert.equal(l.vagas[0].reservas.length, 1, "histórico visível no Essencial");
      assert.match(l.vagas[0].oQueFazer ?? "", /Escale direto na vaga/);
      await eqCmd(p, { acao: "designar", vagaId, revisao: (await lerEq(p, gE)).vagas[0].revisao, prestadorId: r, confirmarAvisos: true }, gE);
      assert.equal((await lerEq(p, gE)).vagas[0].titular?.prestadorId, r, "F1 escala no Essencial");
    });

    // ---------------------------------------------------------------- Segredo: nunca em log nem no banco
    await t.test("segredo do link nunca aparece em log nem em linha do banco (só o hash)", async () => {
      assert.ok(segredos.length >= 10, `segredos exercitados: ${segredos.length}`);
      const texto = log.join("\n");
      for (const s of segredos) assert.ok(!texto.includes(s), "segredo em log");
      const banco = (await um(`SELECT concat_ws('|', (SELECT string_agg(t::text, '|') FROM festa_vaga_ofertas t), (SELECT string_agg(t::text, '|') FROM festa_equipe_convite_eventos t),
        (SELECT string_agg(t::text, '|') FROM festa_vaga_aceites t), (SELECT string_agg(t::text, '|') FROM festa_vaga_reservas t)) AS x`)).x as string;
      for (const s of segredos) assert.ok(!banco.includes(s), "segredo gravado");
      const hashes = segredos.map((s) => createHash("sha256").update(s, "utf8").digest("hex"));
      assert.ok(hashes.some((h) => banco.includes(h)), "o banco guarda o hash");
    });
  } finally {
    for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = originais[k];
    delete global.__kidmaisPgPool;
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c);
  }
});
