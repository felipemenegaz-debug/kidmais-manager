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
 * conexões (c1 e c2 = duas telas ou dois toques; c3 grava fixtures e observa). Roda no modelo 168, no 167 e no 165 (r7: sem a
 * 167 a leitura dos convites responde "não instalado" e os comandos dão o 503 da equipe): sem a 168 os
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
type VagaC = { vagaId: string; revisao: number; lista: string; situacao: string; revisarTurno: boolean; oQueFazer: string | null; reservas: Reserva[];
  proxima: null | { reservaId: string; nome: string }; convite: null | (R & { id: string; valorCentavos?: number | null }); historico: Array<R & { estado: string }> };
type Convites = { instalado: boolean; convitesNoPlano: boolean; veValores?: boolean; vagas: VagaC[]; eventos: Array<R & { tipo: string; origem: string; dados: R; valores?: R | null }> };
type Conv = {
  comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<Convites>;
  MSG_TERMOS_MUDARAM: string; MSG_JA_HA_CONVITE: string; MSG_LISTA_MUDOU: string; MOTIVO_NOVA_APROVACAO: string; MSG_NAO_APROVADA: string; MSG_CONVITES_INDISPONIVEIS: string; MSG_CONVITE_FECHADO: string;
  MSG_APROVACAO_MUDOU: string; MSG_CONFLITOS_DEMAIS: string;
};
type Pub = { responderConvitePublico(raw: unknown): Promise<R & { situacao: string; termos?: string; valorCentavos?: number | null }>; INDISPONIVEL: R; VAGA_PREENCHIDA: R; CONVITE_ENCERRADO: R;
  NAO_CONFIRMADO: R; MOTIVO_REMARCADA: string };
type Eq = {
  consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ id: string; revisao: number; titular: null | { prestadorId: string; valorCentavos?: number | null } }> }>;
  comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }>;
  MSG_TELA_ANTIGA_VAGA: string; MSG_SO_GESTAO_VALOR: string;
  conflitos(tx: unknown, empresaId: string, prestadorId: string, turno: { inicio: Date; fim: Date }, excetoVagaId: string | null): Promise<Array<{ designacao_id: string; inicio: Date; fim: Date }>>;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };
type Recursos = { direitoComprovado(tx: unknown, empresaId: string, recurso: "EQUIPE_CONVITES"): Promise<boolean>; recursoIncluido(tx: unknown, empresaId: string, recurso: "EQUIPE_CONVITES"): Promise<boolean> };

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
    const recursos = exigirCjs(resolve(raiz, "lib/assinatura/recursos-plano.ts")) as Recursos;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const dom = exigirCjs(resolve(raiz, "lib/equipe/convites-dominio.ts")) as { tokenConflito(c: { designacao_id: string; inicio: Date; fim: Date; inicio_us?: string; fim_us?: string }): string };
    /** Conflito como a tela mostra (r5): designação e intervalo atuais dela. */
    const tok = async (d: string) => dom.tokenConflito({ designacao_id: d, ...(await um("SELECT v.inicio, v.fim, (extract(epoch FROM v.inicio)*1000000)::bigint::text AS inicio_us, (extract(epoch FROM v.fim)*1000000)::bigint::text AS fim_us FROM festa_designacoes d JOIN festa_vagas v ON v.id = d.vaga_id WHERE d.id = $1::uuid", [d])) });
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
    type OpRemarcar = { origem: boolean; ini: string; fim: string };
    /** Passos da remarcação dentro de uma transação já aberta em `c` (nova versão assinada vigente). Pela origem o gatilho da 168
     *  encerra as ofertas abertas como numa remarcação de verdade; pela réplica só o serviço percebe a diferença. */
    async function passosRemarcar(c: Client, p: Festa, data: string, { origem, ini, fim }: OpRemarcar) {
      await travaAgendaFixture(c, p.empresa);
      await c.query("SELECT 1 FROM contrato_fluxos WHERE contrato_id = $1::uuid FOR UPDATE", [p.contrato]);
      await c.query("SET LOCAL session_replication_role = replica");
      const n = Number((await c.query("SELECT max(numero_versao) AS n FROM contrato_versoes WHERE contrato_id = $1::uuid", [p.contrato])).rows[0].n) + 1;
      const snapshot = snapshotDe(p.f, data, ini, fim);
      await c.query("UPDATE contrato_versoes SET status = 'SUBSTITUIDA', substituido_em = now() WHERE contrato_id = $1::uuid AND status = 'ASSINADA'", [p.contrato]);
      const v = (await c.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
        VALUES ($1::uuid, $2, 'ASSINADA', $3::jsonb, $4, now(), 1, $5, 'OTP') RETURNING id::text AS id`, [p.contrato, n, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)])).rows[0].id;
      // Só o gatilho da 168 dispara (ENABLE ALWAYS dentro da transação, desfeito antes do COMMIT); os da formalização ficam na réplica.
      if (origem) await c.query("ALTER TABLE contrato_fluxos ENABLE ALWAYS TRIGGER kidmais168_fluxos_remarcacao");
      await c.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [p.contrato, v]);
      if (origem) await c.query("ALTER TABLE contrato_fluxos ENABLE TRIGGER kidmais168_fluxos_remarcacao");
      await c.query("UPDATE contratos SET versao_atual = $2 WHERE id = $1::uuid", [p.contrato, n]);
      await c.query("SET LOCAL session_replication_role = origin");
      p.versao = v;
      return v;
    }
    const remarcar = (p: Festa, data: string, { origem = true, ini = "15:00", fim = "19:00" }: Partial<OpRemarcar> = {}) =>
      emTx(() => passosRemarcar(c3, p, data, { origem, ini, fim }));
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

    // r6 (P2 do Astra): sem contrato confirmado não há reservas nem convites; os buffets do teste têm plano comprovado.
    assert.equal(await plano(A, "PROFISSIONAL", gA.u), "profissional");
    assert.equal(await plano(B, "PREMIUM", gB.u), "premium");

    // Atalhos pelos serviços reais.
    const eqCmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const DA_LISTA = new Set(["adicionar_reserva", "reordenar_reservas", "remover_reserva", "aprovar_reserva"]);
    /**
     * Comando como a tela manda: nos comandos da lista, a versão da lista e a revisão da vaga lidas na hora; no criar_oferta, o id
     * da aprovação que a leitura mostra e, com confirmarAvisos, os conflitos que a tela mostraria. O teste pode passar outros.
     */
    const cmd = async (p: Festa, corpo: R, g: P = gA, c = c1) => {
      const extra: R = {};
      if (DA_LISTA.has(String(corpo.acao)) && !("lista" in corpo && "revisao" in corpo)) {
        const v = await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, g.ctx())).then((l) => l.vagas.find((x) => x.vagaId === corpo.vagaId), () => undefined);
        if (v) { extra.lista = v.lista; extra.revisao = v.revisao; }
      }
      if (corpo.acao === "criar_oferta" && typeof corpo.reservaId === "string") {
        const r = await um("SELECT r.aprovacao_id::text AS a, r.prestador_id::text AS p, r.empresa_id::text AS e, v.inicio, v.fim FROM festa_vaga_reservas r JOIN festa_vagas v ON v.id = r.vaga_id WHERE r.id = $1::uuid", [corpo.reservaId]).catch(() => undefined);
        if (r && !("aprovacao" in corpo)) extra.aprovacao = r.a ?? randomUUID();
        if (r && corpo.confirmarAvisos && !("conflitosVistos" in corpo))
          extra.conflitosVistos = (await eq.conflitos(executor(c3), r.e, r.p, { inicio: r.inicio, fim: r.fim }, String(corpo.vagaId))).map((x) => dom.tokenConflito(x)).slice(0, 50);
      }
      return naTela(c, () => cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...extra, ...corpo }, g.ctx()));
    };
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
      const v = await vagaC(p, vagaId, g);
      const r = await cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos, confirmarAvisos: true }, g) as { ofertaId: string; segredo: string; revisao: number };
      assert.match(r.segredo, /^[A-Za-z0-9_-]{43}$/);
      segredos.push(r.segredo);
      return r;
    }
    /** Id opaco da aprovação que a leitura mostra (para as chamadas diretas ao serviço). */
    const aprovacaoDe = async (reservaId: string) => (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a as string;
    const termosDe = async (segredo: string) => {
      const v = await publico({ acao: "ver", segredo });
      assert.equal(v.situacao, "ABERTA");
      return v.termos as string;
    };
    const estado = async (ofertaId: string) => (await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).estado as string;
    const designacoes = async (vagaId: string) => Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE vaga_id = $1::uuid", [vagaId])).n);
    const aceites = async (vagaId: string) => Number((await um("SELECT count(*) AS n FROM festa_vaga_aceites WHERE vaga_id = $1::uuid", [vagaId])).n);

    // ---------------------------------------------------------------- Sem a 167 (r7, P2 do Astra): a leitura dos convites não dá 503
    if (!(await um("SELECT to_regclass('public.festa_equipe_eventos') IS NOT NULL AS ok")).ok) {
      await t.test("r7, sem a 167 e com a chave ligada: a leitura dos convites confere sessão, empresa, capacidade e posse da festa e responde não instalado; comandos e leitura da F1 seguem com 503", async () => {
        const p = await festaFormal(A);
        // Quem pode ler recebe "não instalado" (a tela esconde o bloco), com o direito do plano já calculado.
        assert.deepEqual(await ler(p), { festaId: p.festaId, instalado: false, convitesNoPlano: true, vagas: [], eventos: [] });
        assert.deepEqual(await ler(p, opA), { festaId: p.festaId, instalado: false, convitesNoPlano: true, vagas: [], eventos: [] });
        // As conferências continuam valendo antes da resposta: sessão, capacidade, festa de outra empresa e festa inexistente.
        const semCap = await pessoa(A, "ADMINISTRATIVO", [], "Sem capacidade A");
        await assert.rejects(ler(p, semCap), erro(403, /FESTA_CONSULTAR/));
        await assert.rejects(ler(p, gB), erro(404, /Festa não encontrada/));
        await assert.rejects(naTela(c1, () => cv.consultarConvitesDaFesta(randomUUID(), gA.ctx())), erro(404, /Festa não encontrada/));
        const semSessao = await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, { ...gA.ctx(), token: randomBytes(32).toString("base64url") })).then(() => "leu", () => "recusou");
        assert.equal(semSessao, "recusou", "sessão inválida não lê");
        // Comandos dos convites e a leitura da F1 continuam com o 503 claro da equipe.
        const id = randomUUID(), base = { vagaId: id, lista: "0".repeat(64), revisao: 1 };
        for (const corpo of [
          { acao: "adicionar_reserva", ...base, prestadorId: id }, { acao: "aprovar_reserva", ...base, reservaId: id, valorCentavos: 100, compensacaoCentavos: 0 },
          { acao: "criar_oferta", vagaId: id, revisao: 1, reservaId: id, aprovacao: id, prazoMinutos: 60, confirmarAvisos: true },
          { acao: "gerar_link", vagaId: id, ofertaId: id }, { acao: "revogar_oferta", vagaId: id, ofertaId: id, motivo: "Sem a 167 (sintético)" },
        ]) await assert.rejects(cmd(p, corpo), erro(503, /A equipe da festa ainda não está disponível/), String(corpo.acao));
        await assert.rejects(lerEq(p), erro(503, /A equipe da festa ainda não está disponível/));
        assert.deepEqual(await publico({ acao: "ver", segredo: randomBytes(32).toString("base64url") }), pub.INDISPONIVEL);
        // Nenhuma tabela da equipe existe e nenhuma consulta bateu em tabela ausente.
        assert.deepEqual(await um("SELECT to_regclass('public.festa_vagas') IS NULL AND to_regclass('public.festa_equipe_eventos') IS NULL AND to_regclass('public.festa_vaga_ofertas') IS NULL AS sem"), { sem: true });
        assert.ok(!/42P01|does not exist|não existe a relação/i.test(log.join("\n")), "nenhuma consulta bateu em tabela ausente");
      });
      return;
    }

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
        await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: ana, lista: "0".repeat(64), revisao: 1 }), erro(503, new RegExp(cv.MSG_CONVITES_INDISPONIVEIS)));
        assert.deepEqual(await publico({ acao: "ver", segredo: randomBytes(32).toString("base64url") }), pub.INDISPONIVEL);
      });

      // r6 (passo 4): staging tem a 167 aplicada e a chave ligada, sem a 168. Com o código da F2, a F1 inteira segue de pé, os
      // convites respondem "indisponível" com mensagem humana (nunca erro de SQL) e nada da F1 depende das tabelas da 168.
      await t.test("r6, sem a 168: todos os comandos da F1 gravam, cada comando dos convites dá 503 claro, o link responde indisponível nas três ações", async () => {
        const p = await festaFormal(A);
        const bia = await prestador("Bia Sem168 Sintética"), caio = await prestador("Caio Sem168 Sintético");
        const vagaId = await novaVaga(p);
        const rev = async () => (await lerEq(p)).vagas.find((v) => v.id === vagaId)!.revisao;
        // F1: designar, confirmar valor, editar (passa por aceiteDaDesignacao e revogarOfertasAbertas, que sem a 168 não fazem nada),
        // trocar titular, remover titular, inativar profissional (revogarOfertasDoPrestador), encerrar vaga.
        await eqCmd(p, { acao: "designar", vagaId, revisao: await rev(), prestadorId: bia, confirmarAvisos: true });
        await eqCmd(p, { acao: "confirmar_valor", vagaId, revisao: await rev(), valorCentavos: 15000 });
        await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: await rev(), funcao: "Monitor", tarefas: "Recreação e pintura", data: p.data, horaInicio: "15:30", horaFim: "19:00", confirmarAvisos: true });
        await eqCmd(p, { acao: "designar", vagaId, revisao: await rev(), prestadorId: caio, motivo: "Troca sintética", confirmarAvisos: true });
        assert.equal((await lerEq(p)).vagas[0].titular?.prestadorId, caio);
        await eqCmd(p, { acao: "remover_titular", vagaId, revisao: await rev(), motivo: "Remoção sintética" });
        const revBia = Number((await um("SELECT revisao FROM prestadores WHERE id = $1::uuid", [bia])).revisao);
        await naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: bia, revisao: revBia, tipo: "PESSOA", nome: "Bia Sem168 Sintética", funcoes: [], ativo: false }, gA.ctx()));
        assert.equal((await um("SELECT ativo FROM prestadores WHERE id = $1::uuid", [bia])).ativo, false);
        // Remarcação (não existe o gatilho da 168) e revisão do turno.
        const nova = dataUnica();
        await remarcar(p, nova, { origem: false, ini: "16:00", fim: "20:00" });
        await eqCmd(p, { acao: "revisar_turno", vagaId, revisao: await rev(), data: nova, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
        // Convites: a leitura responde "não instalado" (mesmo depois de tudo isso) e cada comando recusa com a mesma mensagem.
        const l = await ler(p);
        assert.deepEqual({ instalado: l.instalado, vagas: l.vagas, eventos: l.eventos }, { instalado: false, vagas: [], eventos: [] });
        const id = randomUUID(), base = { vagaId, lista: "0".repeat(64), revisao: 1 };
        for (const corpo of [
          { acao: "adicionar_reserva", ...base, prestadorId: caio }, { acao: "reordenar_reservas", ...base, ordem: [id] }, { acao: "remover_reserva", ...base, reservaId: id },
          { acao: "aprovar_reserva", ...base, reservaId: id, valorCentavos: 100, compensacaoCentavos: 0 },
          { acao: "criar_oferta", vagaId, revisao: 1, reservaId: id, aprovacao: id, prazoMinutos: 60, confirmarAvisos: true },
          { acao: "gerar_link", vagaId, ofertaId: id }, { acao: "revogar_oferta", vagaId, ofertaId: id, motivo: "Sem a 168 (sintético)" },
        ]) await assert.rejects(cmd(p, corpo), erro(503, new RegExp(cv.MSG_CONVITES_INDISPONIVEIS)), String(corpo.acao));
        const segredo = randomBytes(32).toString("base64url");
        for (const corpo of [{ acao: "ver", segredo }, { acao: "aceitar", segredo, termos: "a".repeat(64) }, { acao: "recusar", segredo, termos: "a".repeat(64) }])
          assert.deepEqual(await publico(corpo), pub.INDISPONIVEL, corpo.acao);
        await eqCmd(p, { acao: "encerrar_vaga", vagaId, revisao: await rev(), motivo: "Encerramento sintético" });
        // Cancelamento com a chave ligada (encerra a equipe na mesma transação) e retomada depois de cancelar com a chave desligada,
        // provocada pela leitura dos CONVITES como primeira operação: tudo sem as tabelas da 168.
        const revFesta = async (x: Festa) => Number((await um("SELECT revisao FROM festas WHERE id = $1::uuid", [x.festaId])).revisao);
        const cancelar = async (x: Festa) => festas.comandarFesta(x.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: await revFesta(x), versaoId: x.versao, motivo: "Família desistiu (sintético)" }, gA.ctx());
        const p2 = await festaFormal(A);
        const v2 = await novaVaga(p2);
        await eqCmd(p2, { acao: "designar", vagaId: v2, revisao: 1, prestadorId: caio, confirmarAvisos: true });
        await cancelar(p2);
        assert.equal((await um("SELECT encerrada_em IS NOT NULL AS ok FROM festa_vagas WHERE id = $1::uuid", [v2])).ok, true, "cancelamento encerra a vaga");
        const p3 = await festaFormal(A);
        const v3 = await novaVaga(p3);
        await eqCmd(p3, { acao: "designar", vagaId: v3, revisao: 1, prestadorId: caio, confirmarAvisos: true });
        process.env.EQUIPE_ENABLED = "false";
        try { await cancelar(p3); } finally { process.env.EQUIPE_ENABLED = "true"; }
        assert.equal((await um("SELECT encerrada_em IS NULL AS ok FROM festa_vagas WHERE id = $1::uuid", [v3])).ok, true, "na pausa nada é encerrado");
        assert.equal((await ler(p3)).instalado, false);
        assert.deepEqual(await um("SELECT (SELECT encerrada_em IS NOT NULL FROM festa_vagas WHERE id = $1::uuid) AS vaga, (SELECT count(*)::int FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL) AS vigentes", [v3]),
          { vaga: true, vigentes: 0 }, "a leitura dos convites fez a retomada da F1 sem a 168");
        assert.equal((await lerEq(p3)).vagas.length, 1);
        // Nenhum objeto da 168 existe e nenhum erro de SQL vazou para o log.
        assert.deepEqual(await um("SELECT to_regclass('public.festa_vaga_reservas') IS NULL AND to_regclass('public.festa_vaga_ofertas') IS NULL AND to_regclass('public.festa_vaga_aceites') IS NULL AND to_regclass('public.festa_equipe_convite_eventos') IS NULL AS sem"), { sem: true });
        assert.ok(!/42P01|does not exist|não existe a relação/i.test(log.join("\n")), "nenhuma consulta bateu em tabela ausente");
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
      // Só como número do JSON: "5000" solto aparece por acaso em ids e horários.
      assert.doesNotMatch(JSON.stringify(op), /:(?:18000|5000)[,}\]]/, "operador não recebe valor");
      assert.ok(JSON.stringify(await ler(p)).includes("18000"), "a Gestão recebe o valor");
      // Depois do aceite o link só confirma o aceite (sem detalhes) enquanto a escala dele vale.
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), { situacao: "ACEITA" });
    });

    // ---------------------------------------------------------------- Termos: 180 aprovado não vira 220 nem outro turno
    await t.test("usabilidade (20/12): O que fazer agora fala com quem lê: Gestão aprova, operador pede à Gestão, lista vazia cita o botão", async () => {
      const p = await festaFormal(A);
      const lia = await prestador("Lia Texto Sintética");
      const vagaId = await novaVaga(p);
      assert.equal((await vagaC(p, vagaId, gA)).oQueFazer, null, "para a Gestão a frase só repetiria o botão de destaque");
      assert.equal((await vagaC(p, vagaId, opA)).oQueFazer, "Toque em Chamar pelo WhatsApp para indicar alguém: a Gestão aprova o valor antes do convite.");
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: lia }) as { reservaId: string };
      assert.equal((await vagaC(p, vagaId)).oQueFazer, "Há reserva aguardando a sua aprovação do valor: toque em Chamar pelo WhatsApp e confirme o valor.");
      assert.equal((await vagaC(p, vagaId, opA)).oQueFazer, "Peça à Gestão para aprovar o valor de uma reserva; depois, toque em Chamar pelo WhatsApp.");
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      for (const g of [gA, opA]) assert.equal((await vagaC(p, vagaId, g)).oQueFazer, "Próxima reserva: Lia Texto Sintética. Toque em Chamar pelo WhatsApp.");
    });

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
      // Outro turno: a aprovação deixa de existir no mesmo comando (r3, gatilho da 168) e a tela diz por quê.
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: v.revisao, funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
      v = await vagaC(p, vagaId);
      assert.equal(v.reservas[0].aprovada, false); assert.equal(v.reservas[0].aprovacaoVale, false);
      assert.equal((v.reservas[0] as R).aprovacaoInvalidada, true);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos: 60, confirmarAvisos: true }),
        erro(409, new RegExp(cv.MSG_NAO_APROVADA)), "outro turno");
      // Reaprovado no turno novo, quem só opera cria a oferta da reserva aprovada.
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      const o = await oferta(p, vagaId, reservaId, opA);
      assert.equal(await estado(o.ofertaId), "ABERTA");
      // Mudar os termos com a oferta aberta revoga a oferta: o link morre.
      v = await vagaC(p, vagaId);
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: v.revisao, funcao: "Monitor", tarefas: "Recreação e pintura", data: p.data, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO);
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
      assert.deepEqual(await publico({ acao: "aceitar", segredo: novo.segredo, termos }), pub.CONVITE_ENCERRADO, "voltar após revogação");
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
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() WHERE id = $1::uuid", [o.ofertaId]);
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO, "aceite depois do prazo");
      assert.equal(await estado(o.ofertaId), "VENCIDA");
      assert.equal(await designacoes(vagaId), 0);
      const v = await vagaC(p, vagaId);
      assert.equal(v.situacao, "VENCIDA"); assert.equal(v.proxima?.nome, "Gil Prazo Sintético");
      // Aceite antes do vencimento: vale; o prazo passar depois não muda nada.
      const o2 = await oferta(p, vagaId, v.proxima!.reservaId);
      assert.equal((await publico({ acao: "aceitar", segredo: o2.segredo, termos: await termosDe(o2.segredo) })).situacao, "ACEITA");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid AND estado = 'ACEITA'", [o2.ofertaId]);
      await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: fabi }).catch(() => null);
      assert.equal(await estado(o2.ofertaId), "ACEITA");
      assert.equal(await aceites(vagaId), 1);
    });

    // ---------------------------------------------------------------- Corridas nas duas ordens
    let falharEspera: null | (() => Promise<void>) = null;
    const corrida = async <T, U>(primeira: Client, trecho: RegExp, a: () => Promise<T>, b: (c: Client) => Promise<U>) => {
      const segunda = primeira === c1 ? c2 : c1;
      // r6 (P3 do Astra): PIDs antes da disputa; a barreira é liberada em finally e as duas operações terminam antes de a falha
      // original subir. Sem isso, uma regressão na ordem das travas deixava a primeira parada, com travas e conexão presas, e a
      // falha localizada virava tempo-limite da suíte.
      const pidPrimeira = await pid(primeira), pidSegunda = await pid(segunda);
      barreira = { conexao: primeira, trecho, chegou: adiado(), seguir: adiado() };
      const bar = barreira;
      const pa = naTela(primeira, a);
      pa.catch(() => undefined);
      // Se a primeira terminar sem chegar ao trecho, a corrida não aconteceu: falha na hora em vez de esperar o tempo-limite.
      const semBarreira = pa.then(() => { throw new Error(`a primeira operação terminou sem passar por ${trecho}`); });
      semBarreira.catch(() => undefined);
      let pb: Promise<{ ok: U } | { erro: string }> | null = null;
      try {
        await Promise.race([bar.chegou.p, semBarreira]);
        pb = b(segunda).then((x) => ({ ok: x }), (e: unknown) => ({ erro: `${(e as { status?: number }).status}:${(e as Error).message}` }));
        await (falharEspera ?? esperarBloqueio)(c3, pidSegunda, pidPrimeira);
      } finally {
        if (barreira === bar) barreira = null;
        bar.seguir.liberar();
        await Promise.allSettled([pa, ...(pb ? [pb] : [])]);
      }
      return { a: await pa, b: (await pb)! };
    };

    await t.test("r6: se a espera do bloqueio falha, a corrida libera a barreira e as duas operações terminam (conexões livres para o próximo teste)", async () => {
      const p = await festaFormal(A);
      const h = await prestador("Helga Barreira Sintética");
      const vagaId = await novaVaga(p);
      const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, h));
      const termos = await termosDe(o.segredo);
      falharEspera = async () => { throw new Error("espera do bloqueio falhou (sintético)"); };
      try {
        await assert.rejects(corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }),
          (c) => publico({ acao: "aceitar", segredo: o.segredo, termos }, c)), /espera do bloqueio falhou/);
      } finally { falharEspera = null; }
      // A primeira não ficou parada na barreira: gravou e soltou as travas; as duas conexões respondem na hora.
      assert.equal(barreira, null);
      assert.equal(await estado(o.ofertaId), "ACEITA"); assert.equal(await aceites(vagaId), 1);
      for (const c of [c1, c2]) assert.equal((await c.query("SELECT 1 AS ok")).rows[0].ok, 1);
      assert.equal(Number((await um("SELECT count(*) AS n FROM pg_locks l JOIN pg_class k ON k.oid = l.relation WHERE k.relname = 'festa_vagas' AND l.pid = ANY($1::int[])", [[await pid(c1), await pid(c2)]])).n), 0);
    });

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

    await t.test("duas ofertas na mesma vaga (duas telas): uma vence, a outra recebe tela antiga; nas duas ordens dos convites (r6)", async () => {
      // r6 (P3 do Astra): além da conexão, alternam a reserva, a aprovação e quem opera. Em cada ordem, a única oferta aberta e
      // o evento de criação são do profissional de quem chegou primeiro.
      for (const primeira of [c1, c2]) for (const invertida of [false, true]) {
        const p = await festaFormal(A);
        const i1 = await prestador(`Ivo Duas ${invertida ? "B" : "A"} Sintético`), i2 = await prestador(`Iara Duas ${invertida ? "B" : "A"} Sintética`);
        const vagaId = await novaVaga(p);
        const ra = await reservaAprovada(p, vagaId, i1), rb = await reservaAprovada(p, vagaId, i2);
        const rev = (await vagaC(p, vagaId)).revisao;
        const ganha = invertida ? { reserva: rb, prestador: i2, quem: gA2 } : { reserva: ra, prestador: i1, quem: gA };
        const perde = invertida ? { reserva: ra, prestador: i1, quem: gA } : { reserva: rb, prestador: i2, quem: gA2 };
        const apGanha = await aprovacaoDe(ganha.reserva);
        const r = await corrida(primeira, /INSERT INTO festa_vaga_ofertas/,
          () => cv.comandarConvites(p.festaId, { acao: "criar_oferta", chave: randomUUID(), versaoId: p.versao, vagaId, revisao: rev, reservaId: ganha.reserva, aprovacao: apGanha, prazoMinutos: 60, confirmarAvisos: true }, ganha.quem.ctx()),
          (c) => cmd(p, { acao: "criar_oferta", vagaId, revisao: rev, reservaId: perde.reserva, prazoMinutos: 60, confirmarAvisos: true }, perde.quem, c));
        segredos.push(String(r.a.segredo));
        assert.deepEqual(r.b, { erro: `409:${eq.MSG_TELA_ANTIGA_VAGA}` });
        const abertas = (await c3.query("SELECT id::text AS id, prestador_id::text AS p, reserva_id::text AS r, criado_por::text AS u, estado FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vagaId])).rows;
        assert.deepEqual(abertas, [{ id: String(r.a.ofertaId), p: ganha.prestador, r: ganha.reserva, u: ganha.quem.u, estado: "ABERTA" }], "uma oferta só, de quem chegou primeiro");
        const criadas = (await c3.query("SELECT oferta_id::text AS o, prestador_id::text AS p, reserva_id::text AS r, usuario_id::text AS u FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid AND tipo = 'OFERTA_CRIADA'", [vagaId])).rows;
        assert.deepEqual(criadas, [{ o: String(r.a.ofertaId), p: ganha.prestador, r: ganha.reserva, u: ganha.quem.u }], "um evento de criação, do mesmo profissional");
        // Com a oferta aberta, mesmo com a revisão nova, não nasce a segunda.
        await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: (await vagaC(p, vagaId)).revisao, reservaId: perde.reserva, prazoMinutos: 60, confirmarAvisos: true }, perde.quem),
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
        assert.deepEqual(r.b, { ok: pub.VAGA_PREENCHIDA });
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
        assert.deepEqual(r.b, { ok: pub.CONVITE_ENCERRADO });
        assert.equal(await estado(o.ofertaId), "REVOGADA"); assert.equal(await designacoes(vagaId), 0);
        await assert.rejects(cmd(p, { acao: "gerar_link", vagaId, ofertaId: o.ofertaId }), erro(409));
      }
    });

    await t.test("remarcação encerra de vez as ofertas abertas (gatilho e serviço), nas duas ordens, e a volta ao horário não reabre", async () => {
      {
        // Pelo gatilho (como numa remarcação de verdade): REVOGADA na mesma transação, com evento do sistema; a volta não reabre.
        const p = await festaFormal(A);
        const n = await prestador("Nina Remarca Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, n));
        const termos = await termosDe(o.segredo);
        await remarcar(p, dataUnica());
        assert.equal(await estado(o.ofertaId), "REVOGADA", "gatilho da 168 revoga na mesma transação");
        const ev = await um("SELECT origem, dados->>'motivo' AS motivo FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [o.ofertaId]);
        assert.deepEqual(ev, { origem: "SISTEMA", motivo: "A festa foi remarcada." });
        await remarcar(p, p.data);
        assert.equal(await estado(o.ofertaId), "REVOGADA", "voltar ao horário original não reabre");
        assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO);
        assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO);
        assert.equal(await designacoes(vagaId), 0);
        // Mesma data e horário (nova versão sem mudar o evento): a oferta aberta segue valendo.
        const o2 = await oferta(p, vagaId, (await vagaC(p, vagaId)).reservas[0].id);
        await remarcar(p, p.data);
        assert.equal(await estado(o2.ofertaId), "ABERTA", "versão nova sem mudar data/horário não revoga");
        await remarcar(p, p.data, { fim: "20:00" });
        assert.equal(await estado(o2.ofertaId), "REVOGADA", "só o fim mudou: revoga");
      }
      {
        // Sem o gatilho (só o serviço percebe a diferença): o aceite encerra de vez, com o motivo da remarcação.
        const p = await festaFormal(A);
        const n = await prestador("Nádia Remarca Sintética");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, n));
        const termos = await termosDe(o.segredo);
        await remarcar(p, dataUnica(), { origem: false });
        assert.equal(await estado(o.ofertaId), "ABERTA");
        assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO);
        assert.equal(await estado(o.ofertaId), "REVOGADA");
        assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).motivo_fim, pub.MOTIVO_REMARCADA);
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
      {
        // Corrida: a remarcação com a transação aberta segura o aceite (trava do fluxo); depois dela o aceite responde encerrado.
        const p = await festaFormal(A);
        const pe = await prestador("Pedro Corrida Remarca Sintético");
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, pe));
        const termos = await termosDe(o.segredo);
        const c4 = await conectarDescartavel({ travar: false });
        try {
          // r7 (P3 do Astra): PIDs antes da disputa (a consulta do PID não pode entrar atrás do SQL bloqueado); se a espera
          // falhar, a transação auxiliar é desfeita e o aceite termina antes de a falha subir.
          const pidC1 = await pid(c1), pidC2 = await pid(c2), pidC4 = await pid(c4);
          await c4.query("BEGIN");
          await passosRemarcar(c4, p, dataUnica(), { origem: true, ini: "15:00", fim: "19:00" });
          const pa = publico({ acao: "aceitar", segredo: o.segredo, termos }, c2);
          pa.catch(() => undefined);
          let gravou = false;
          try {
            await esperarBloqueio(c3, pidC2, pidC4);
            await c4.query("COMMIT");
            gravou = true;
          } finally {
            if (!gravou) await c4.query("ROLLBACK").catch(() => undefined);
            await Promise.allSettled([pa]);
          }
          assert.deepEqual(await pa, pub.CONVITE_ENCERRADO);
          assert.equal(await designacoes(vagaId), 0);
          assert.equal(await estado(o.ofertaId), "REVOGADA");
          // Ordem inversa: o aceite segura a remarcação até gravar; a remarcação não acha oferta aberta e só marca o turno.
          const p2 = await festaFormal(A);
          const pa2 = await prestador("Paula Corrida Remarca Sintética");
          const vaga2 = await novaVaga(p2);
          const o2 = await oferta(p2, vaga2, await reservaAprovada(p2, vaga2, pa2));
          const termos2 = await termosDe(o2.segredo);
          barreira = { conexao: c1, trecho: /INSERT INTO festa_vaga_aceites/, chegou: adiado(), seguir: adiado() };
          const bar = barreira;
          const aceite = naTela(c1, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o2.segredo, termos: termos2 }));
          aceite.catch(() => undefined);
          const semBarreira = aceite.then(() => { throw new Error("o aceite terminou sem chegar à gravação"); });
          semBarreira.catch(() => undefined);
          let rem: Promise<unknown> | null = null;
          try {
            await Promise.race([bar.chegou.p, semBarreira]);
            await c4.query("BEGIN");
            rem = passosRemarcar(c4, p2, dataUnica(), { origem: true, ini: "15:00", fim: "19:00" }).then(() => c4.query("COMMIT"));
            rem.catch(() => undefined);
            await esperarBloqueio(c3, pidC4, pidC1);
          } finally {
            // Barreira solta e as duas operações terminadas antes de qualquer falha subir (nada fica parado com trava).
            if (barreira === bar) barreira = null;
            bar.seguir.liberar();
            await Promise.allSettled([aceite, ...(rem ? [rem] : [])]);
          }
          assert.equal((await aceite).situacao, "ACEITA");
          await rem;
          assert.equal(await estado(o2.ofertaId), "ACEITA");
          assert.equal((await vagaC(p2, vaga2)).revisarTurno, true);
        } finally {
          await c4.query("ROLLBACK").catch(() => undefined);
          await encerrarDescartavel(c4);
        }
      }
    });

    await t.test("mudança de unidade ou salão revoga a oferta aberta; gravar o mesmo valor não revoga", async () => {
      const p = await festaFormal(A);
      const q = await prestador("Quésia Unidade Sintética");
      const vagaId = await novaVaga(p);
      const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, q));
      const termos = await termosDe(o.segredo);
      const u = (await c3.query<{ id: string }>(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade Leste sintética', 'SUSPENSO') RETURNING id::text AS id`, [A, `u-${cod("e")}`])).rows[0].id;
      // Só o gatilho da 168 roda (os outros gatilhos de fechamentos ficam na réplica, como a fixture da F1).
      const mover = (destino: string | null) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("ALTER TABLE fechamentos ENABLE ALWAYS TRIGGER kidmais168_fechamentos_remarcacao");
        await c3.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [p.f, destino]);
        await c3.query("ALTER TABLE fechamentos ENABLE TRIGGER kidmais168_fechamentos_remarcacao");
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      const atual = (await um("SELECT estabelecimento_id::text AS e FROM fechamentos WHERE id = $1::uuid", [p.f])).e as string | null;
      await mover(atual);
      assert.equal(await estado(o.ofertaId), "ABERTA", "mesmo valor: nada muda");
      await mover(u);
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).motivo_fim, "A festa mudou de unidade ou salão.");
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO);
      assert.equal((await um("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'kidmais168_fechamentos_remarcacao' AND tgenabled = 'O'")).n, 1, "gatilho voltou ao normal");
    });

    // ---------------------------------------------------------------- Isolamento
    await t.test("mesmo telefone em dois buffets: links, leituras e comandos não cruzam", async () => {
      const pa = await festaFormal(A), pb = await festaFormal(B);
      const xa = await prestador("Xis Mesmo Telefone A", gA, "61988887777"), xb = await prestador("Xis Mesmo Telefone B", gB, "61988887777");
      const va = await novaVaga(pa), vb = await novaVaga(pb, gB);
      const ra = await reservaAprovada(pa, va, xa);
      const { reservaId: rb } = await cmd(pb, { acao: "adicionar_reserva", vagaId: vb, prestadorId: xb }, gB) as { reservaId: string };
      await cmd(pb, { acao: "aprovar_reserva", vagaId: vb, reservaId: rb, valorCentavos: 12345, compensacaoCentavos: 0 }, gB);
      const oa = await oferta(pa, va, ra);
      const apB = await aprovacaoDe(rb);
      const revB = (await naTela(c1, () => cv.consultarConvitesDaFesta(pb.festaId, gB.ctx()))).vagas[0].revisao;
      const ob = await naTela(c1, () => cv.comandarConvites(pb.festaId, { acao: "criar_oferta", chave: randomUUID(), versaoId: pb.versao, vagaId: vb, revisao: revB, reservaId: rb, aprovacao: apB, prazoMinutos: 60, confirmarAvisos: true }, gB.ctx())) as { ofertaId: string; segredo: string };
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
      const corpo = { acao: "criar_oferta", chave: randomUUID(), versaoId: p.versao, vagaId, revisao: (await vagaC(p, vagaId)).revisao, reservaId, aprovacao: await aprovacaoDe(reservaId), prazoMinutos: 60, confirmarAvisos: true };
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
      assert.equal(l.vagas[0].oQueFazer, null, "no Essencial só o aviso do topo");
      await eqCmd(p, { acao: "designar", vagaId, revisao: (await lerEq(p, gE)).vagas[0].revisao, prestadorId: r, confirmarAvisos: true }, gE);
      assert.equal((await lerEq(p, gE)).vagas[0].titular?.prestadorId, r, "F1 escala no Essencial");
    });

    // ---------------------------------------------------------------- r2: integridade em cadeia no banco
    const rejeita = async (sql: string, v: unknown[], codigo: string, re?: RegExp) => {
      await c3.query("BEGIN");
      try {
        await c3.query(sql, v);
        assert.fail(`deveria rejeitar: ${sql.slice(0, 60)}`);
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_ASSERTION") throw e;
        assert.equal((e as { code?: string }).code, codigo, (e as Error).message);
        if (re) assert.match((e as Error).message, re);
      } finally { await c3.query("ROLLBACK"); }
    };
    await t.test("r2: o banco recusa oferta, evento e aceite que misturam vaga, reserva, profissional ou empresa", async () => {
      const p = await festaFormal(A);
      const x = await prestador("Xavier Cadeia Sintético"), y = await prestador("Yara Cadeia Sintética"), z = await prestador("Zeca Cadeia Sintético");
      const v1 = await novaVaga(p), v2 = await novaVaga(p);
      const rx = await reservaAprovada(p, v1, x);
      const o1 = await oferta(p, v1, rx);
      const ry = await reservaAprovada(p, v2, y);
      const o2 = await oferta(p, v2, ry);
      const outroB = await prestador("Bruno Cadeia B Sintético", gB);
      await rejeita("UPDATE festa_vaga_ofertas SET prestador_id = $2::uuid WHERE id = $1::uuid", [o1.ofertaId, y], "23503");
      await rejeita("UPDATE festa_vaga_ofertas SET reserva_id = $2::uuid WHERE id = $1::uuid", [o1.ofertaId, ry], "23503");
      await rejeita(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, dados)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'LINK_ABERTO', 'SISTEMA', '{}'::jsonb)`, [A, p.festaId, v2, rx, o1.ofertaId, x], "23503");
      await rejeita(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, prestador_id, tipo, origem, dados)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'RESERVA_REMOVIDA', 'SISTEMA', '{}'::jsonb)`, [A, p.festaId, v1, ry, y], "23503");
      // r3: evento que cita oferta sem reserva e profissional (o nulo pularia a chave composta) é recusado pela cadeia.
      await rejeita(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, oferta_id, tipo, origem, dados)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'LINK_ABERTO', 'SISTEMA', '{}'::jsonb)`, [A, p.festaId, v1, o1.ofertaId], "23514", /kidmais168_eventos_cadeia_check/);
      // r3: oferta de Xavier com o profissional Yara (mesma vaga e reserva certa) também é recusada.
      await rejeita(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, dados)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'LINK_ABERTO', 'SISTEMA', '{}'::jsonb)`, [A, p.festaId, v1, rx, o1.ofertaId, y], "23503");
      await rejeita(`INSERT INTO festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, tipo, origem, dados)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'LINK_ABERTO', 'SISTEMA', '{}'::jsonb)`, [B, p.festaId, v1], "23503");
      await rejeita("UPDATE festa_vaga_ofertas SET prestador_id = $2::uuid WHERE id = $1::uuid", [o1.ofertaId, outroB], "23503");
      // Aceite com a designação de outro profissional na mesma vaga (a F1 escalou Zeca e revogou a oferta de Yara).
      await eqCmd(p, { acao: "designar", vagaId: v2, revisao: (await lerEq(p)).vagas.find((v) => v.id === v2)!.revisao, prestadorId: z, confirmarAvisos: true });
      assert.equal(await estado(o2.ofertaId), "REVOGADA");
      const dz = (await um("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [v2])).id as string;
      await rejeita(`INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, '{}'::jsonb, $7)`, [A, p.festaId, v2, o2.ofertaId, y, dz, "a".repeat(64)], "23503", /designação do aceite/);
    });

    // ---------------------------------------------------------------- r2: travas e transições condicionais
    await t.test("r2: ver espera a revogação em andamento e não mostra detalhes de convite revogado", async () => {
      for (const primeira of [c1, c2]) {
        const p = await festaFormal(A);
        const w = await prestador(`Wagner Ver ${primeira === c1 ? 1 : 2} Sintético`);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, w));
        const r = await corrida(primeira, /UPDATE festa_vaga_ofertas/,
          () => cv.comandarConvites(p.festaId, { acao: "revogar_oferta", chave: randomUUID(), versaoId: p.versao, vagaId, ofertaId: o.ofertaId, motivo: "Revogado (sintético)" }, gA.ctx()),
          (c) => publico({ acao: "ver", segredo: o.segredo }, c));
        assert.deepEqual(r.b, { ok: pub.CONVITE_ENCERRADO });
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'LINK_ABERTO'", [o.ofertaId])).n), 0);
      }
    });

    await t.test("r2: o prazo vencendo no meio do aceite ou da recusa não grava nada (transição condicional pela hora do servidor)", async () => {
      for (const acao of ["aceitar", "recusar"] as const) {
        const p = await festaFormal(A);
        const pr = await prestador(`Prazo Meio ${acao} Sintético`);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, pr));
        const termos = await termosDe(o.segredo);
        await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '1500 milliseconds' WHERE id = $1::uuid", [o.ofertaId]);
        barreira = { conexao: c1, trecho: /FROM prestadores WHERE id=\$1::uuid AND empresa_id=\$2::uuid FOR UPDATE/, chegou: adiado(), seguir: adiado() };
        const bar = barreira;
        const pa = naTela(c1, () => pub.responderConvitePublico({ acao, segredo: o.segredo, termos }));
        await bar.chegou.p;
        await new Promise((fim) => setTimeout(fim, 1700));
        bar.seguir.liberar();
        assert.deepEqual(await pa, pub.CONVITE_ENCERRADO, acao);
        assert.equal(await estado(o.ofertaId), "VENCIDA");
        assert.equal(await designacoes(vagaId), 0);
        assert.equal(await aceites(vagaId), 0);
      }
    });

    await t.test("r2: dois aceites do mesmo profissional em festas no mesmo horário se enfileiram; o segundo não confirma", async () => {
      const data = dataUnica();
      const p1 = await festaFormal(A, data), p2 = await festaFormal(A, data);
      const r = await prestador("Rita Dois Aceites Sintética");
      const v1 = await novaVaga(p1), v2 = await novaVaga(p2);
      const o1 = await oferta(p1, v1, await reservaAprovada(p1, v1, r));
      const o2 = await oferta(p2, v2, await reservaAprovada(p2, v2, r));
      const t1 = await termosDe(o1.segredo), t2 = await termosDe(o2.segredo);
      const res = await corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o1.segredo, termos: t1 }),
        (c) => publico({ acao: "aceitar", segredo: o2.segredo, termos: t2 }, c));
      assert.equal(res.a.situacao, "ACEITA");
      assert.deepEqual(res.b, { ok: pub.NAO_CONFIRMADO });
      assert.equal(await estado(o2.ofertaId), "ABERTA", "o convite segue aberto para o buffet decidir");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE prestador_id = $1::uuid AND fim_vigencia IS NULL", [r])).n), 1);
    });

    // ---------------------------------------------------------------- r2: conflito confirmado ao convidar
    await t.test("r2: conflito confirmado ao convidar fica gravado e não barra o aceite; conflito novo barra", async () => {
      const data = dataUnica();
      const pA = await festaFormal(A, data), pB = await festaFormal(A, data), pC = await festaFormal(A, data), pD = await festaFormal(A, data);
      const s = await prestador("Sara Conflito Sintética");
      const vA = await novaVaga(pA);
      await eqCmd(pA, { acao: "designar", vagaId: vA, revisao: 1, prestadorId: s, confirmarAvisos: true });
      const dA = (await um("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vA])).id as string;
      // Convite com o conflito já conhecido e confirmado: aceite vale.
      const vB = await novaVaga(pB);
      const oB = await oferta(pB, vB, await reservaAprovada(pB, vB, s));
      assert.deepEqual((await um("SELECT conflitos_autorizados::text[] AS c FROM festa_vaga_ofertas WHERE id = $1::uuid", [oB.ofertaId])).c, [await tok(dA)]);
      assert.equal((await publico({ acao: "aceitar", segredo: oB.segredo, termos: await termosDe(oB.segredo) })).situacao, "ACEITA");
      // Sem confirmar os avisos, o convite com conflito não nasce.
      const vC = await novaVaga(pC);
      const rC = await reservaAprovada(pC, vC, s);
      await assert.rejects(cmd(pC, { acao: "criar_oferta", vagaId: vC, revisao: (await vagaC(pC, vC)).revisao, reservaId: rC, prazoMinutos: 60 }), erro(409));
      // Conflito que surgiu depois do convite (nova escala): não aceita sozinho.
      const vD = await novaVaga(pD);
      const s2 = await prestador("Sílvio Conflito Novo Sintético");
      const oD = await oferta(pD, vD, await reservaAprovada(pD, vD, s2));
      assert.deepEqual((await um("SELECT conflitos_autorizados::text[] AS c FROM festa_vaga_ofertas WHERE id = $1::uuid", [oD.ofertaId])).c, []);
      await eqCmd(pC, { acao: "designar", vagaId: vC, revisao: (await lerEq(pC)).vagas.find((v) => v.id === vC)!.revisao, prestadorId: s2, confirmarAvisos: true });
      assert.deepEqual(await publico({ acao: "aceitar", segredo: oD.segredo, termos: await termosDe(oD.segredo) }), pub.NAO_CONFIRMADO);
      assert.equal(await estado(oD.ofertaId), "ABERTA");
      assert.equal(await designacoes(vD), 0);
    });

    // ---------------------------------------------------------------- r3: o que a tela mostrou é o que vale
    await t.test("r3: ida e volta do turno não revalida a aprovação; reordenar mantém aprovação e convite aberto", async () => {
      const p = await festaFormal(A);
      const ana = await prestador("Ana Ida Volta Sintética"), bia = await prestador("Bia Ida Volta Sintética");
      const vagaId = await novaVaga(p);
      const ra = await reservaAprovada(p, vagaId, ana), rb = await reservaAprovada(p, vagaId, bia);
      const vista = await aprovacaoDe(ra);
      const editar = async (ini: string, fim: string) => eqCmd(p, { acao: "editar_vaga", vagaId, revisao: (await vagaC(p, vagaId)).revisao, funcao: "Monitor", tarefas: "Recreação",
        data: p.data, horaInicio: ini, horaFim: fim, confirmarAvisos: true });
      await editar("16:00", "20:00"); await editar("15:00", "19:00");
      const v = await vagaC(p, vagaId);
      assert.deepEqual(v.reservas.map((r) => [r.aprovada, (r as R).aprovacaoInvalidada]), [[false, true], [false, true]], "aprovações desfeitas e não voltam");
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId: ra, aprovacao: vista, prazoMinutos: 60, confirmarAvisos: true }),
        erro(409, new RegExp(cv.MSG_NAO_APROVADA)), "convite com a aprovação de antes da ida e volta");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE reserva_id = $1::uuid AND tipo = 'APROVACAO_INVALIDADA'", [ra])).n), 1);
      // Reaprovadas: reordenar não muda o id da aprovação nem fecha o convite aberto.
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: ra, valorCentavos: 18000, compensacaoCentavos: 0 });
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: rb, valorCentavos: 18000, compensacaoCentavos: 0 });
      const antes = [await aprovacaoDe(ra), await aprovacaoDe(rb)];
      const o = await oferta(p, vagaId, ra);
      await cmd(p, { acao: "reordenar_reservas", vagaId, ordem: [rb, ra] });
      assert.deepEqual([await aprovacaoDe(ra), await aprovacaoDe(rb)], antes, "reordenar mantém as aprovações");
      assert.equal(await estado(o.ofertaId), "ABERTA", "reordenar mantém o convite aberto");
    });

    await t.test("r3: criar_oferta exige a aprovação que a tela mostrou; mesmos termos mantêm o id; quem só opera recebe o id sem valores", async () => {
      const p = await festaFormal(A);
      const cia = await prestador("Cia Aprovação Sintética");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, cia, 18000, 0);
      const doOperador = (await vagaC(p, vagaId, opA)).reservas[0] as Reserva & { aprovacao?: string };
      assert.match(String(doOperador.aprovacao), /^[0-9a-f-]{36}$/, "id opaco na leitura do operador");
      assert.ok(!JSON.stringify(await ler(p, opA)).includes("18000"), "sem valor para quem só opera");
      // Gestão aprova de novo com os MESMOS termos: o id não muda e a tela do operador continua valendo.
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      assert.equal(await aprovacaoDe(reservaId), doOperador.aprovacao);
      // Gestão troca 180 por 220 depois da leitura do operador: o convite pedido com a aprovação antiga é recusado.
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 22000, compensacaoCentavos: 0 });
      const rev = (await vagaC(p, vagaId)).revisao;
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: rev, reservaId, aprovacao: doOperador.aprovacao, prazoMinutos: 60, confirmarAvisos: true }, opA),
        erro(409, new RegExp(cv.MSG_APROVACAO_MUDOU)));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vagaId])).n), 0);
      const o = await oferta(p, vagaId, reservaId, opA);
      assert.equal((await um("SELECT valor_centavos::int AS v FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).v, 22000);
    });

    await t.test("r3: conflito novo entre a leitura e o convite pede confirmação de novo; mais de 50 conflitos recusa com mensagem clara", async () => {
      const data = dataUnica();
      const pA = await festaFormal(A, data), pB = await festaFormal(A, data), pE = await festaFormal(A, data);
      const s = await prestador("Saulo Conflito Visto Sintético");
      const vA = await novaVaga(pA);
      await eqCmd(pA, { acao: "designar", vagaId: vA, revisao: 1, prestadorId: s, confirmarAvisos: true });
      const dA = (await um("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vA])).id as string;
      const vB = await novaVaga(pB);
      const rB = await reservaAprovada(pB, vB, s);
      // A tela mostrou só o conflito de A; antes do toque, Saulo é escalado em E no mesmo horário.
      const vE = await novaVaga(pE);
      await eqCmd(pE, { acao: "designar", vagaId: vE, revisao: 1, prestadorId: s, confirmarAvisos: true });
      const dE = (await um("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vE])).id as string;
      const rev = (await vagaC(pB, vB)).revisao;
      const tokens = [await tok(dA), await tok(dE)];
      await assert.rejects(cmd(pB, { acao: "criar_oferta", vagaId: vB, revisao: rev, reservaId: rB, prazoMinutos: 60, confirmarAvisos: true, conflitosVistos: [await tok(dA)] }),
        (e: unknown) => (e as { status?: number }).status === 409 && ((e as { avisos?: Array<{ conflitoVisto?: string }> }).avisos ?? []).map((a) => a.conflitoVisto).filter(Boolean).sort().join() === tokens.sort().join(),
        "conflito novo: confere de novo com os dois");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vB])).n), 0);
      const o = await cmd(pB, { acao: "criar_oferta", vagaId: vB, revisao: rev, reservaId: rB, prazoMinutos: 60, confirmarAvisos: true, conflitosVistos: [await tok(dE), await tok(dA)] }) as { ofertaId: string; segredo: string };
      segredos.push(o.segredo);
      assert.deepEqual(((await um("SELECT conflitos_autorizados::text[] AS c FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).c as string[]).sort(), tokens.sort());
      // 51 escalas no mesmo horário: recusa clara (nunca um recorte silencioso dos 50 primeiros).
      const pM = await festaFormal(A), pN = await festaFormal(A, pM.data);
      const m = await prestador("Moacir Cinquenta e Um Sintético");
      const molde = await novaVaga(pM);
      await emTx(async () => {
        const vagas = (await c3.query<{ id: string }>(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por)
          SELECT empresa_id, festa_id, 'Monitor ' || g, inicio, fim, ref_versao_id, ref_data, criado_por FROM festa_vagas, generate_series(1, 51) g WHERE id = $1::uuid RETURNING id::text AS id`, [molde])).rows;
        for (const v of vagas) await c3.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 1000, $4::uuid)", [A, v.id, m, gA.u]);
      });
      const vN = await novaVaga(pN);
      const rN = await reservaAprovada(pN, vN, m);
      await assert.rejects(cmd(pN, { acao: "criar_oferta", vagaId: vN, revisao: (await vagaC(pN, vN)).revisao, reservaId: rN, prazoMinutos: 60, confirmarAvisos: true }),
        erro(409, new RegExp(cv.MSG_CONFLITOS_DEMAIS)));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vN])).n), 0);
    });

    await t.test("r3: adicionar, remover e reordenar com a revisão antiga da vaga recebem tela antiga", async () => {
      const p = await festaFormal(A);
      const d1 = await prestador("Dora Revisão Sintética"), d2 = await prestador("Duda Revisão Sintética"), d3 = await prestador("Dino Revisão Sintético");
      const vagaId = await novaVaga(p);
      const { reservaId: r1 } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: d1 }) as { reservaId: string };
      const { reservaId: r2 } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: d2 }) as { reservaId: string };
      const visto = await vagaC(p, vagaId);
      // Outra tela muda a vaga (só as tarefas): a lista é a mesma, a revisão não.
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: visto.revisao, funcao: "Monitor", tarefas: "Recreação e lanche", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }, gA2);
      assert.equal((await vagaC(p, vagaId)).lista, visto.lista, "a lista não mudou");
      const antiga = { lista: visto.lista, revisao: visto.revisao };
      await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: d3, ...antiga }), erro(409, new RegExp(eq.MSG_TELA_ANTIGA_VAGA)), "adicionar");
      await assert.rejects(cmd(p, { acao: "remover_reserva", vagaId, reservaId: r1, ...antiga }), erro(409, new RegExp(eq.MSG_TELA_ANTIGA_VAGA)), "remover");
      await assert.rejects(cmd(p, { acao: "reordenar_reservas", vagaId, ordem: [r2, r1], ...antiga }), erro(409, new RegExp(eq.MSG_TELA_ANTIGA_VAGA)), "reordenar");
      assert.deepEqual((await vagaC(p, vagaId)).reservas.map((r) => r.id), [r1, r2], "nada mudou");
    });

    await t.test("r3: gerar link novo e revogar com o prazo vencendo no meio gravam VENCIDA com evento e não entregam segredo", async () => {
      for (const acao of ["gerar_link", "revogar_oferta"] as const) {
        const p = await festaFormal(A);
        const pr = await prestador(`Prazo ${acao} Sintético`);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, pr));
        const hashAntes = (await um("SELECT token_hash FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).token_hash as string;
        await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '1500 milliseconds' WHERE id = $1::uuid", [o.ofertaId]);
        barreira = { conexao: c1, trecho: /FOR UPDATE OF o/, chegou: adiado(), seguir: adiado() };
        const bar = barreira;
        const corpo = acao === "gerar_link" ? { acao, vagaId, ofertaId: o.ofertaId } : { acao, vagaId, ofertaId: o.ofertaId, motivo: "Revogado no prazo (sintético)" };
        const pa = cmd(p, corpo);
        await bar.chegou.p;
        await new Promise((fim) => setTimeout(fim, 1700));
        bar.seguir.liberar();
        const r = await pa as R;
        assert.equal(r.vencida, true, acao); assert.equal(r.segredo, undefined, `${acao}: nenhum segredo`);
        const linha = await um("SELECT estado, motivo_fim, token_hash, emissoes::int AS n FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId]);
        assert.deepEqual([linha.estado, linha.motivo_fim, linha.token_hash, linha.n], ["VENCIDA", "Prazo encerrado", hashAntes, 1], acao);
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [o.ofertaId])).n), 1, acao);
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo IN ('LINK_GERADO', 'OFERTA_REVOGADA')", [o.ofertaId])).n), 0, acao);
      }
    });

    // ---------------------------------------------------------------- r2: repetição de aceite e recusa
    await t.test("r2: recusa repetida responde RECUSADA; aceite repetido responde ACEITA só enquanto a escala do aceite vale", async () => {
      const p = await festaFormal(A);
      const u1 = await prestador("Ulisses Repete Sintético"), u2 = await prestador("Úrsula Repete Sintética"), u3 = await prestador("Ugo Repete Sintético");
      const vagaId = await novaVaga(p);
      const r1 = await reservaAprovada(p, vagaId, u1);
      const o1 = await oferta(p, vagaId, r1);
      const t1 = await termosDe(o1.segredo);
      assert.equal((await publico({ acao: "recusar", segredo: o1.segredo, termos: t1 })).situacao, "RECUSADA");
      assert.deepEqual(await publico({ acao: "recusar", segredo: o1.segredo, termos: t1 }), { situacao: "RECUSADA" });
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o1.segredo, termos: t1 }), pub.CONVITE_ENCERRADO, "aceitar depois de recusar");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_RECUSADA'", [o1.ofertaId])).n), 1);
      const o2 = await oferta(p, vagaId, await reservaAprovada(p, vagaId, u2));
      const t2 = await termosDe(o2.segredo);
      assert.equal((await publico({ acao: "aceitar", segredo: o2.segredo, termos: t2 })).situacao, "ACEITA");
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o2.segredo, termos: t2 }), { situacao: "ACEITA" });
      assert.deepEqual(await publico({ acao: "recusar", segredo: o2.segredo, termos: t2 }), pub.VAGA_PREENCHIDA, "recusar depois de aceitar");
      assert.equal(await aceites(vagaId), 1);
      // A Gestão trocou a titular: o aceite antigo não é mais "ACEITA" e não revela quem ficou.
      await eqCmd(p, { acao: "designar", vagaId, revisao: (await lerEq(p)).vagas[0].revisao, prestadorId: u3, confirmarAvisos: true, motivo: "Troca sintética" });
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o2.segredo, termos: t2 }), pub.VAGA_PREENCHIDA);
      assert.deepEqual(await publico({ acao: "ver", segredo: o2.segredo }), pub.VAGA_PREENCHIDA);
      await eqCmd(p, { acao: "remover_titular", vagaId, revisao: (await lerEq(p)).vagas[0].revisao, motivo: "Ajuste sintético" });
      assert.deepEqual(await publico({ acao: "ver", segredo: o2.segredo }), pub.CONVITE_ENCERRADO);
    });

    // ---------------------------------------------------------------- r2: versão da lista e revisão da vaga
    await t.test("r2: aprovar com a vaga mudada ou a lista mudada recebe tela antiga; reordenar e adicionar com lista velha também", async () => {
      const p = await festaFormal(A);
      const a1 = await prestador("Alice Lista Sintética"), a2 = await prestador("Artur Lista Sintético"), a3 = await prestador("Ana Lista Sintética");
      const vagaId = await novaVaga(p);
      const { reservaId: ra } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: a1 }) as { reservaId: string };
      const visto = await vagaC(p, vagaId);
      // Outra tela muda o turno: a aprovação com a revisão vista antes não pode fixar os termos novos sem a Gestão ver.
      await eqCmd(p, { acao: "editar_vaga", vagaId, revisao: visto.revisao, funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "16:00", horaFim: "19:00", confirmarAvisos: true }, gA2);
      await assert.rejects(cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: ra, valorCentavos: 18000, compensacaoCentavos: 0, revisao: visto.revisao, lista: visto.lista }),
        erro(409, new RegExp(eq.MSG_TELA_ANTIGA_VAGA)));
      const { reservaId: rb } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: a2 }) as { reservaId: string };
      const agora = await vagaC(p, vagaId);
      await assert.rejects(cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: ra, valorCentavos: 18000, compensacaoCentavos: 0, revisao: agora.revisao, lista: visto.lista }),
        erro(409, new RegExp(cv.MSG_LISTA_MUDOU)), "lista mudou desde a tela");
      // Duas telas reordenam a mesma lista: a segunda recebe "lista mudou".
      await cmd(p, { acao: "reordenar_reservas", vagaId, ordem: [rb, ra], lista: agora.lista });
      await assert.rejects(cmd(p, { acao: "reordenar_reservas", vagaId, ordem: [ra, rb], lista: agora.lista }, gA2), erro(409, new RegExp(cv.MSG_LISTA_MUDOU)));
      await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: a3, lista: agora.lista }), erro(409, new RegExp(cv.MSG_LISTA_MUDOU)));
      await assert.rejects(cmd(p, { acao: "remover_reserva", vagaId, reservaId: ra, lista: agora.lista }), erro(409, new RegExp(cv.MSG_LISTA_MUDOU)));
      assert.deepEqual((await vagaC(p, vagaId)).reservas.map((r) => r.id), [rb, ra]);
    });

    await t.test("r2: posições compactas: com a lista em 1000, adicionar não estoura e renumera 1..n", async () => {
      const p = await festaFormal(A);
      const b1 = await prestador("Beto Posição Sintético"), b2 = await prestador("Bela Posição Sintética");
      const vagaId = await novaVaga(p);
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: b1 }) as { reservaId: string };
      await c3.query("UPDATE festa_vaga_reservas SET ordem = 1000 WHERE id = $1::uuid", [reservaId]);
      await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: b2 });
      assert.deepEqual((await c3.query("SELECT ordem FROM festa_vaga_reservas WHERE vaga_id = $1::uuid AND removida_em IS NULL ORDER BY ordem", [vagaId])).rows.map((r) => r.ordem), [1, 2]);
    });

    // ---------------------------------------------------------------- r2: nova aprovação revoga a oferta aberta
    await t.test("r2: aprovar de novo com termos novos revoga a oferta aberta (evento e motivo); com os mesmos termos não", async () => {
      const p = await festaFormal(A);
      const c = await prestador("Carla Reaprova Sintética");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, c);
      const o = await oferta(p, vagaId, reservaId);
      const termos = await termosDe(o.segredo);
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 5000 });
      assert.equal(await estado(o.ofertaId), "ABERTA", "mesmos termos: segue aberta");
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 22000, compensacaoCentavos: 5000 });
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      const ev = (await ler(p)).eventos.find((e) => e.tipo === "OFERTA_REVOGADA" && e.dados.motivo === cv.MOTIVO_NOVA_APROVACAO);
      assert.ok(ev, "evento com o motivo da nova aprovação");
      assert.equal(ev.origem, "PAINEL");
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO, "tela antiga não aceita os termos de R$ 180");
      assert.equal(await designacoes(vagaId), 0);
    });

    // ---------------------------------------------------------------- r2: abertura do link e relógio único
    await t.test("r2: sem LINK_ABERTO antes do ver; link novo zera a abertura; prazo e emissão no mesmo relógio", async () => {
      const p = await festaFormal(A);
      const d = await prestador("Dora Abertura Sintética");
      const vagaId = await novaVaga(p);
      const reservaId = await reservaAprovada(p, vagaId, d);
      const v = await vagaC(p, vagaId);
      const r = await cmd(p, { acao: "criar_oferta", vagaId, revisao: v.revisao, reservaId, prazoMinutos: 60, confirmarAvisos: true }) as { ofertaId: string; segredo: string };
      segredos.push(r.segredo);
      const linha = async () => um(`SELECT prazo - criado_em = interval '1 hour' AS uma_hora, link_emitido_em = criado_em AS mesmo, link_aberto_em IS NOT NULL AS aberto,
        (SELECT count(*)::int FROM festa_equipe_convite_eventos e WHERE e.oferta_id = o.id AND e.tipo = 'LINK_ABERTO') AS aberturas FROM festa_vaga_ofertas o WHERE id = $1::uuid`, [r.ofertaId]);
      assert.deepEqual(await linha(), { uma_hora: true, mesmo: true, aberto: false, aberturas: 0 }, "prazo mínimo de 1 h exato, pelo mesmo relógio");
      await publico({ acao: "ver", segredo: r.segredo });
      assert.deepEqual(await linha(), { uma_hora: true, mesmo: true, aberto: true, aberturas: 1 });
      const novo = await cmd(p, { acao: "gerar_link", vagaId, ofertaId: r.ofertaId }) as { segredo: string };
      segredos.push(novo.segredo);
      assert.equal((await linha()).aberto, false, "link novo: abertura zerada");
      await publico({ acao: "ver", segredo: novo.segredo });
      assert.equal((await linha()).aberturas, 2);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId, revisao: 1, reservaId, prazoMinutos: 59 }), { name: "ZodError" });
    });

    // ---------------------------------------------------------------- r2: Essencial com convite aberto
    await t.test("r2: rebaixado ao Essencial, o link aberto ainda aceita, a Gestão pode revogar e o resto é recusado com a mensagem do plano", async () => {
      const E = await emTx(() => empresa(c3, "Buffet Convites Rebaixado sintético"));
      const baseE = await emTx(() => comercial(c3, E));
      const gE = await pessoa(E, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Rebaixada");
      bases.set(E, baseE); donos.set(E, gE.u);
      await plano(E, "PROFISSIONAL", gE.u);
      const p = await festaFormal(E);
      const e1 = await prestador("Edu Rebaixado Sintético", gE), e2 = await prestador("Elis Rebaixada Sintética", gE);
      const v1 = await novaVaga(p, gE), v2 = await novaVaga(p, gE);
      const { reservaId: r1 } = await cmd(p, { acao: "adicionar_reserva", vagaId: v1, prestadorId: e1 }, gE) as { reservaId: string };
      await cmd(p, { acao: "aprovar_reserva", vagaId: v1, reservaId: r1, valorCentavos: 15000, compensacaoCentavos: 0 }, gE);
      const o1 = await oferta(p, v1, r1, gE);
      const { reservaId: r2 } = await cmd(p, { acao: "adicionar_reserva", vagaId: v2, prestadorId: e2 }, gE) as { reservaId: string };
      await cmd(p, { acao: "aprovar_reserva", vagaId: v2, reservaId: r2, valorCentavos: 15000, compensacaoCentavos: 0 }, gE);
      const o2 = await oferta(p, v2, r2, gE);
      assert.equal(await plano(E, "ESSENCIAL", gE.u), "essencial");
      const foraDoPlano = (e: unknown) => (e as { code?: string }).code === "RECURSO_FORA_DO_PLANO";
      await assert.rejects(cmd(p, { acao: "gerar_link", vagaId: v1, ofertaId: o1.ofertaId }, gE), foraDoPlano);
      await assert.rejects(cmd(p, { acao: "reordenar_reservas", vagaId: v2, ordem: [r2] }, gE), foraDoPlano);
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId: v2, revisao: (await vagaC(p, v2, gE)).revisao, reservaId: r2, prazoMinutos: 60, confirmarAvisos: true }, gE), foraDoPlano);
      // O link já enviado continua valendo e aceita.
      assert.equal((await publico({ acao: "aceitar", segredo: o1.segredo, termos: await termosDe(o1.segredo) })).situacao, "ACEITA");
      // Revogar é permitido no Essencial.
      await cmd(p, { acao: "revogar_oferta", vagaId: v2, ofertaId: o2.ofertaId, motivo: "Plano mudou (sintético)" }, gE);
      assert.equal(await estado(o2.ofertaId), "REVOGADA");
      assert.equal((await ler(p, gE)).vagas.every((v) => v.oQueFazer === null), true, "no Essencial só o aviso do topo");
    });

    // ---------------------------------------------------------------- r4: aceite × F1, travas e FK composta
    const vagaEq = async (p: Festa, vagaId: string) => (await lerEq(p)).vagas.find((v) => v.id === vagaId)!;
    const aceitarPorLink = async (p: Festa, vagaId: string, nome: string) => {
      const pr = await prestador(nome);
      const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, pr));
      assert.equal((await publico({ acao: "aceitar", segredo: o.segredo, termos: await termosDe(o.segredo) })).situacao, "ACEITA");
      return { pr, o };
    };
    const linhaAceite = async (ofertaId: string) => JSON.stringify((await um("SELECT to_jsonb(a) AS j FROM festa_vaga_aceites a WHERE oferta_id = $1::uuid", [ofertaId])).j);
    const designacaoDe = async (vagaId: string, prestadorId: string) =>
      um("SELECT id::text AS id, fim_vigencia, motivo_fim FROM festa_designacoes WHERE vaga_id = $1::uuid AND prestador_id = $2::uuid ORDER BY inicio_vigencia DESC LIMIT 1", [vagaId, prestadorId]);
    const MOTIVO_TERMOS = (exigirCjs(resolve(raiz, "lib/equipe/aceite-vigencia.ts")) as { MOTIVO_TERMOS_MUDARAM: string }).MOTIVO_TERMOS_MUDARAM;

    await t.test("r4: mudar função, tarefas ou turno de vaga com titular vindo de aceite encerra a escala (motivo e eventos); aceite intacto; link e painel deixam de dizer ACEITA", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const { pr, o } = await aceitarPorLink(p, vagaId, "Amanda Termos Sintética");
      const antes = await linhaAceite(o.ofertaId);
      const editar = (extra: R) => eqCmd(p, { acao: "editar_vaga", vagaId, funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", ...extra });
      // Só o valor da vaga (Gestão): os termos do aceite não mudam, a escala continua.
      await editar({ revisao: (await vagaEq(p, vagaId)).revisao, valorCentavos: 25000 });
      assert.equal((await designacaoDe(vagaId, pr)).fim_vigencia, null, "valor da vaga não encerra o aceite");
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), { situacao: "ACEITA" });
      // Turno novo sem confirmar: aviso de que o aceite deixa de valer, nada gravado.
      await assert.rejects(editar({ revisao: (await vagaEq(p, vagaId)).revisao, horaFim: "20:00" }), (e: unknown) =>
        JSON.stringify((e as { avisos?: unknown }).avisos ?? "").includes("ACEITE_ENCERRA"));
      assert.equal((await designacaoDe(vagaId, pr)).fim_vigencia, null);
      // Confirmado: a escala termina na mesma transação, com motivo; o aceite (linha) não muda.
      await editar({ revisao: (await vagaEq(p, vagaId)).revisao, horaFim: "20:00", confirmarAvisos: true });
      const d = await designacaoDe(vagaId, pr);
      assert.ok(d.fim_vigencia, "escala encerrada");
      assert.equal(d.motivo_fim, MOTIVO_TERMOS);
      assert.equal(await linhaAceite(o.ofertaId), antes, "aceite imutável");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'ACEITE_ENCERRADO' AND origem = 'PAINEL'", [o.ofertaId])).n), 1);
      const f1 = await um("SELECT dados FROM festa_equipe_eventos WHERE vaga_id = $1::uuid AND tipo = 'VAGA_ATUALIZADA' ORDER BY criado_em DESC LIMIT 1", [vagaId]);
      assert.equal((f1.dados as R & { titularEncerrado: { prestadorId: string } }).titularEncerrado.prestadorId, pr);
      assert.equal((f1.dados as R).motivo, MOTIVO_TERMOS);
      assert.equal((await vagaEq(p, vagaId)).titular, null, "vaga descoberta");
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO, "o link não diz mais ACEITA");
      const g = await vagaC(p, vagaId);
      assert.notEqual(g.situacao, "ACEITA");
      assert.equal((g as unknown as R).termosMudaramDepoisDoAceite, true);
      assert.match(String(g.oQueFazer), /termos mudaram depois do aceite: convide de novo/);
      const h = g.historico.find((x) => x.id === o.ofertaId || x.ofertaId === o.ofertaId) ?? g.historico[0];
      assert.equal(h.estado, "ACEITE_ENCERRADO");
      assert.equal(h.motivoFim, MOTIVO_TERMOS);
    });

    await t.test("r4: revisar o turno depois da remarcação encerra o aceite; titular escolhido direto segue a regra da F1", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const { pr, o } = await aceitarPorLink(p, vagaId, "Bruna Revisar Sintética");
      const nova = dataUnica();
      await remarcar(p, nova);
      assert.equal((await designacaoDe(vagaId, pr)).fim_vigencia, null, "a remarcação sozinha não encerra a escala");
      await eqCmd(p, { acao: "revisar_turno", vagaId, revisao: (await vagaEq(p, vagaId)).revisao, data: nova, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true });
      const d = await designacaoDe(vagaId, pr);
      assert.ok(d.fim_vigencia);
      assert.equal(d.motivo_fim, MOTIVO_TERMOS);
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO);
      const f1 = await um("SELECT dados FROM festa_equipe_eventos WHERE vaga_id = $1::uuid AND tipo = 'TURNO_REVISADO' ORDER BY criado_em DESC LIMIT 1", [vagaId]);
      assert.equal((f1.dados as R).motivo, MOTIVO_TERMOS);
      // Titular direto (sem aceite): mudar o turno mantém a escala (regra da F1, inalterada).
      const p2 = await festaFormal(A);
      const v2 = await novaVaga(p2);
      const manual = await prestador("Carla Direta Sintética");
      await eqCmd(p2, { acao: "designar", vagaId: v2, revisao: 1, prestadorId: manual, confirmarAvisos: true });
      await eqCmd(p2, { acao: "editar_vaga", vagaId: v2, revisao: (await vagaEq(p2, v2)).revisao, funcao: "Garçom", tarefas: "", data: p2.data, horaInicio: "16:00", horaFim: "20:00", confirmarAvisos: true });
      assert.equal((await designacaoDe(v2, manual)).fim_vigencia, null, "titular direto continua");
      assert.equal((await vagaEq(p2, v2)).titular?.prestadorId, manual);
    });

    await t.test("r4: editar_vaga e revisar_turno travam o cadastro do titular antes de ler conflitos; o aceite rival espera e o conflito aparece", async () => {
      for (const acao of ["editar_vaga", "revisar_turno"] as const) {
        // Ordem 1: o comando da F1 chega aos conflitos com o cadastro do titular já travado (NOWAIT de fora recusa).
        const data = dataUnica();
        const p = await festaFormal(A, data);
        const vagaId = await novaVaga(p);
        const titular = await prestador(`Dora Trava ${acao} Sintética`);
        await eqCmd(p, { acao: "designar", vagaId, revisao: 1, prestadorId: titular, confirmarAvisos: true });
        if (acao === "revisar_turno") await remarcar(p, data, { ini: "15:30", fim: "19:30" });
        const corpo = { acao, vagaId, revisao: (await vagaEq(p, vagaId)).revisao, data, horaInicio: "15:00", horaFim: "20:00", confirmarAvisos: true,
          ...(acao === "editar_vaga" ? { funcao: "Monitor", tarefas: "Recreação" } : {}) };
        barreira = { conexao: c1, trecho: /FROM festa_designacoes d\s+JOIN festa_vagas v ON v\.empresa_id=d\.empresa_id AND v\.id=d\.vaga_id AND v\.encerrada_em IS NULL/, chegou: adiado(), seguir: adiado() };
        const bar = barreira;
        const pc = eqCmd(p, corpo);
        pc.catch(() => undefined);
        const sem = pc.then(() => { throw new Error("terminou sem ler conflitos"); });
        sem.catch(() => undefined);
        // r7 (P3 do Astra): a barreira é solta, a transação auxiliar desfeita e o comando terminado também quando a conferência falha.
        try {
          await Promise.race([bar.chegou.p, sem]);
          await c3.query("BEGIN");
          await assert.rejects(c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE NOWAIT", [titular]), (e: unknown) => (e as { code?: string }).code === "55P03",
            `${acao}: cadastro do titular travado antes dos conflitos`);
        } finally {
          if (barreira === bar) barreira = null;
          await c3.query("ROLLBACK").catch(() => undefined);
          bar.seguir.liberar();
          await pc.catch(() => undefined);
        }
        await pc;

        // Ordem 2: aceite do mesmo profissional em outra festa no horário, parado antes de gravar; o comando espera e vê o conflito.
        const q = await festaFormal(A, data);
        const vq = await novaVaga(q);
        const oq = await oferta(q, vq, await reservaAprovada(q, vq, titular));
        const tq = await termosDe(oq.segredo);
        const p2 = await festaFormal(A, data);
        const v2 = await novaVaga(p2, gA, { horaInicio: "08:00", horaFim: "10:00" });
        await eqCmd(p2, { acao: "designar", vagaId: v2, revisao: 1, prestadorId: titular, confirmarAvisos: true });
        if (acao === "revisar_turno") await remarcar(p2, data, { ini: "08:30", fim: "10:30" });
        const corpo2 = { acao, vagaId: v2, revisao: (await vagaEq(p2, v2)).revisao, data, horaInicio: "14:00", horaFim: "18:00",
          ...(acao === "editar_vaga" ? { funcao: "Monitor", tarefas: "Recreação" } : {}) };
        const r = await corrida(c2, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: oq.segredo, termos: tq }),
          (c) => eqCmd(p2, corpo2, gA, c));
        assert.equal((r.a as R).situacao, "ACEITA");
        assert.match(String((r.b as { erro?: string }).erro), /^409:/, `${acao}: o conflito gravado pelo aceite aparece para o comando`);
        // P3 da Fable (r4): a data do conflito em dd/mm às hh:mm (horário de São Paulo).
        const dm = `${data.slice(8, 10)}/${data.slice(5, 7)}`;
        await assert.rejects(eqCmd(p2, corpo2), (e: unknown) => ((e as { avisos?: Array<{ tipo: string; mensagem: string }> }).avisos ?? [])
          .some((x) => x.tipo === "CONFLITO" && x.mensagem.includes(`de ${dm} às 15:00 a ${dm} às 19:00`)));
      }
    });

    await t.test("r4: criar_oferta exige o cadastro ativo lido com trava; inativação em paralelo que grava antes = nenhum convite; inativar revoga o convite aberto", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const ina = await prestador("Elisa Inativa Sintética");
      const reservaId = await reservaAprovada(p, vagaId, ina);
      const revisao = (await vagaC(p, vagaId)).revisao;
      const eventosAntes = Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid", [vagaId])).n);
      const [pid1, pid2] = [await pid(c1), await pid(c2)];
      await c2.query("BEGIN");
      await c2.query("UPDATE prestadores SET ativo = false, revisao = revisao + 1 WHERE id = $1::uuid", [ina]);
      const pc = cmd(p, { acao: "criar_oferta", vagaId, revisao, reservaId, prazoMinutos: 60, confirmarAvisos: true });
      pc.catch(() => undefined);
      await esperarBloqueio(c3, pid1, pid2);
      await c2.query("COMMIT");
      await assert.rejects(pc, erro(409, /Profissional inativo/));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vagaId])).n), 0, "nenhuma oferta");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid", [vagaId])).n), eventosAntes, "nenhum evento");
      // Inativar pelo serviço com convite aberto: o convite é revogado na mesma transação, com evento e motivo.
      const p2 = await festaFormal(A);
      const v2 = await novaVaga(p2);
      const fe = await prestador("Fábio Inativado Sintético");
      const o = await oferta(p2, v2, await reservaAprovada(p2, v2, fe));
      const rev = Number((await um("SELECT revisao FROM prestadores WHERE id = $1::uuid", [fe])).revisao);
      await naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: fe, revisao: rev, tipo: "PESSOA", nome: "Fábio Inativado Sintético", funcoes: [], ativo: false }, gA.ctx()));
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).motivo_fim, "O profissional foi inativado.");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [o.ofertaId])).n), 1);
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO);
    });

    await t.test("D-EF-8: remover os dados revoga o convite aberto, retira da lista e tira o nome do histórico; aceite com compensação mantém o nome do pagamento", async () => {
      const rem = exigirCjs(resolve(raiz, "lib/equipe/remocao-dados.ts")) as { consultarRemocao(id: string, ctx: ReturnType<P["ctx"]>): Promise<{ revisao: number; nomeFicaAte: string | null }>; removerDados(id: string, raw: unknown, ctx: ReturnType<P["ctx"]>): Promise<R> };
      const remover = async (id: string) => {
        const { revisao, nomeFicaAte } = await naTela(c1, () => rem.consultarRemocao(id, gA.ctx()));
        return naTela(c1, () => rem.removerDados(id, { chave: randomUUID(), revisao, nomeFicaAte }, gA.ctx()));
      };
      const rastro = async (nome: string) => Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE dados::text LIKE '%'||$1||'%'", [nome])).n);
      const p = await festaFormal(A), v = await novaVaga(p), v2 = await novaVaga(p);
      const gil = await prestador("Gil Convidado Sintético", gA, "61900007002"), noe = await prestador("Noé Fica Sintético");
      const antes = await oferta(p, v, await reservaAprovada(p, v, gil));
      await cmd(p, { acao: "revogar_oferta", vagaId: v, ofertaId: antes.ofertaId, motivo: "Contratação cancelada a pedido de Gil Convidado Sintético" });
      // Revogada à mão com texto igual ao da outra pessoa, e uma revogação automática: só muda a dela, escrita à mão.
      const igual = "Contratação cancelada: mudança de agenda", v4 = await novaVaga(p), v5 = await novaVaga(p);
      const dela = await oferta(p, v4, await reservaAprovada(p, v4, gil)), doNoe = await oferta(p, v5, await reservaAprovada(p, v5, noe));
      for (const [vg, of] of [[v4, dela], [v5, doNoe]] as const) await cmd(p, { acao: "revogar_oferta", vagaId: vg, ofertaId: of.ofertaId, motivo: igual });
      const o = await oferta(p, v2, await reservaAprovada(p, v2, gil));
      await cmd(p, { acao: "adicionar_reserva", vagaId: v, prestadorId: noe }); 
      assert.ok(await rastro("Gil Convidado") > 0);
      assert.equal((await remover(gil)).nomeFicaAte, null);
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO);
      assert.equal(await rastro("Gil Convidado"), 0); assert.ok(await rastro("Noé Fica") > 0);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_reservas WHERE prestador_id = $1::uuid AND removida_em IS NULL", [gil])).n), 0, "fora das listas");
      assert.ok(!JSON.stringify(await ler(p)).includes("Gil Convidado"));
      const motivos = async (id: string) => { const r = await um("SELECT o.motivo_fim AS na_oferta,(SELECT e.dados->>'motivo' FROM festa_equipe_convite_eventos e WHERE e.oferta_id=o.id AND e.tipo='OFERTA_REVOGADA') AS no_evento FROM festa_vaga_ofertas o WHERE o.id=$1::uuid", [id]); return [r.na_oferta, r.no_evento]; };
      const REMOVIDO = "Texto removido com os dados do profissional.", INATIVADO = "O profissional foi inativado.";
      assert.deepEqual(await Promise.all([antes, dela, doNoe, o].map((x) => motivos(x.ofertaId))), [[REMOVIDO, REMOVIDO], [REMOVIDO, REMOVIDO], [igual, igual], [INATIVADO, INATIVADO]]);
      // Aceitou com compensação combinada e saiu antes da festa: o nome fica para comprovar o que for devido.
      const p2 = await festaFormal(A), v3 = await novaVaga(p2), rita = await prestador("Rita Compensada Sintética"), o3 = await oferta(p2, v3, await reservaAprovada(p2, v3, rita));
      assert.equal((await publico({ acao: "aceitar", segredo: o3.segredo, termos: await termosDe(o3.segredo) })).situacao, "ACEITA");
      await assert.rejects(remover(rita), erro(409, /ainda está escalada/));
      await eqCmd(p2, { acao: "remover_titular", vagaId: v3, revisao: (await vagaC(p2, v3)).revisao, motivo: "Festa menor" });
      // O prazo é do turno aceito, mesmo que a vaga mude de dia depois.
      const doAceite = (await um("SELECT to_char((termos->>'fim')::timestamptz AT TIME ZONE 'America/Sao_Paulo'+interval '5 years','YYYY-MM-DD') AS d FROM festa_vaga_aceites WHERE vaga_id = $1::uuid", [v3])).d;
      await c3.query("UPDATE festa_vagas SET inicio=inicio+interval '40 days',fim=fim+interval '40 days' WHERE id=$1::uuid", [v3]);
      assert.equal((await remover(rita)).nomeFicaAte, doAceite);
      assert.equal((await um("SELECT nome FROM prestadores WHERE id = $1::uuid", [rita])).nome, "Rita Compensada Sintética");
      assert.equal(await aceites(v3), 1, "o aceite imutável continua");
      assert.ok(!JSON.stringify(await ler(p2)).includes("Rita Compensada"), "o histórico dos convites não traz o nome guardado para o pagamento");
    });

    await t.test("r4: FK composta do aceite com duas conexões: designação trocada em outra transação faz o aceite esperar e ser recusado; fim da vigência continua permitido", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const x = await prestador("Gil Composta Sintético"), y = await prestador("Hana Composta Sintética");
      const rx = await reservaAprovada(p, vagaId, x);
      const o = await oferta(p, vagaId, rx);
      const des = (await um(`INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 18000, $4::uuid) RETURNING id::text AS id`,
        [A, vagaId, x, gA.u])).id as string;
      const ACE = `INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash, valor_centavos, compensacao_centavos)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, '{}'::jsonb, $7, 18000, 5000)`;
      const args = [A, p.festaId, vagaId, o.ofertaId, x, des, "e".repeat(64)];
      try {
        const [pid1, pid2] = [await pid(c1), await pid(c2)];
        await c2.query("BEGIN");
        await c2.query("UPDATE festa_designacoes SET prestador_id = $2::uuid WHERE id = $1::uuid", [des, y]);
        await c1.query("BEGIN");
        const ins = c1.query(ACE, args);
        ins.catch(() => undefined);
        // Sem a FK composta (só o id), a troca de profissional não trava a chave e o aceite gravaria na hora, incoerente.
        await esperarBloqueio(c3, pid1, pid2);
        await c2.query("COMMIT");
        await assert.rejects(ins, (e: unknown) => (e as { constraint?: string }).constraint === "kidmais168_aceites_designacao_fk");
        await c1.query("ROLLBACK");
      } finally {
        await c2.query("ROLLBACK").catch(() => undefined);
        await c1.query("ROLLBACK").catch(() => undefined);
      }
      // Coerente de novo: o aceite grava e encerrar a vigência da designação dele continua permitido.
      await c3.query("UPDATE festa_designacoes SET prestador_id = $2::uuid WHERE id = $1::uuid", [des, x]);
      await c3.query(ACE, args);
      await c3.query("UPDATE festa_designacoes SET fim_vigencia = clock_timestamp(), motivo_fim = 'Encerrada no teste r4', encerrada_por = $2::uuid WHERE id = $1::uuid", [des, gA.u]);
      assert.ok((await um("SELECT fim_vigencia FROM festa_designacoes WHERE id = $1::uuid", [des])).fim_vigencia);
    });

    // ---------------------------------------------------------------- r5: empresa com trava, ordem das travas, conflito pelo intervalo, um só relógio
    const eventosDa = async (ofertaId: string) => Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid", [ofertaId])).n);
    const reativarA = () => c3.query("UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid AND status = 'SUSPENSA'", [A]);

    await t.test("r5: suspensão da empresa que grava antes vence ver, aceitar e recusar (sem dados, sem evento, sem escala)", async () => {
      for (const acao of ["ver", "aceitar", "recusar"] as const) for (const comUsuario of [true, false]) {
        const p = await festaFormal(A);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador(`Suzi Suspensa ${acao} ${comUsuario ? 1 : 2} Sintética`)));
        const termos = acao === "ver" ? undefined : await termosDe(o.segredo);
        const eventosAntes = await eventosDa(o.ofertaId);
        const [pid1, pid2] = [await pid(c1), await pid(c2)];
        try {
          // Como alterarSituacaoEmpresa: usuários (ou não) → empresa FOR UPDATE → UPDATE do status, ainda sem COMMIT.
          await c2.query("BEGIN");
          if (comUsuario) await c2.query("SELECT 1 FROM usuarios_administrativos WHERE id = $1::uuid FOR UPDATE", [gA.u]);
          await c2.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", [A]);
          await c2.query("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid", [A]);
          const pr = publico({ acao, segredo: o.segredo, ...(termos ? { termos } : {}) });
          pr.catch(() => undefined);
          // Sem a trava da empresa (status lido sem FOR SHARE), a página respondia com a empresa ainda ATIVA e não esperava.
          await esperarBloqueio(c3, pid1, pid2);
          await c2.query("COMMIT");
          assert.deepEqual(await pr, pub.CONVITE_ENCERRADO, `${acao}: a suspensão gravada antes vence`);
        } finally {
          await c2.query("ROLLBACK").catch(() => undefined);
          await reativarA();
        }
        assert.equal(await eventosDa(o.ofertaId), eventosAntes, `${acao}: nenhum evento`);
        assert.equal(await designacoes(vagaId), 0, `${acao}: nenhuma escala`);
        assert.equal(await estado(o.ofertaId), "ABERTA", `${acao}: o convite fica como estava`);
      }
    });

    await t.test("r5: com a página segurando a empresa (FOR SHARE), a suspensão espera o fim dela", async () => {
      for (const acao of ["ver", "aceitar"] as const) {
        const p = await festaFormal(A);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador(`Sabrina Segura ${acao} Sintética`)));
        const termos = acao === "ver" ? undefined : await termosDe(o.segredo);
        barreira = { conexao: c1, trecho: /FROM empresas WHERE id=\$1::uuid FOR SHARE/, chegou: adiado(), seguir: adiado() };
        const bar = barreira;
        const pr = publico({ acao, segredo: o.segredo, ...(termos ? { termos } : {}) });
        const sem = pr.then(() => { throw new Error("terminou sem travar a empresa"); });
        sem.catch(() => undefined);
        await Promise.race([bar.chegou.p, sem]).finally(() => { if (barreira === bar) barreira = null; });
        try {
          await c3.query("BEGIN");
          await c3.query("SET LOCAL lock_timeout = '200ms'");
          await assert.rejects(c3.query("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid", [A]), (e: unknown) => (e as { code?: string }).code === "55P03",
            `${acao}: a suspensão espera a página`);
        } finally {
          await c3.query("ROLLBACK");
          bar.seguir.liberar();
        }
        assert.equal((await pr).situacao, acao === "ver" ? "ABERTA" : "ACEITA");
      }
    });

    await t.test("r5: aceite × comando do painel do próprio criador do convite: sem deadlock, os dois gravam", async () => {
      for (const painel of ["prestador", "equipe"] as const) {
        const p = await festaFormal(A);
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador(`Clara Criador ${painel} Sintética`)), gA);
        assert.equal((await um("SELECT criado_por::text AS u FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).u, gA.u);
        const termos = await termosDe(o.segredo);
        const outra = await festaFormal(A);
        // O aceite para logo antes de gravar a escala (FK criada_por → criador); o criador manda um comando que trava usuário → empresa.
        const r = await corrida(c1, /SET estado=\$3,encerrada_em=agora\.t/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }),
          (c) => painel === "prestador"
            ? naTela(c, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome: "Caio Paralelo Sintético" }, gA.ctx()))
            : eqCmd(outra, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: outra.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }, gA, c));
        assert.equal((r.a as R).situacao, "ACEITA", `${painel}: o aceite grava`);
        assert.ok("ok" in (r.b as R), `${painel}: o comando do criador grava (${JSON.stringify(r.b)})`);
        assert.equal(await designacoes(vagaId), 1);
      }
    });

    await t.test("r5: conflito confirmado vale pela designação E pelo intervalo visto: mudar o horário da mesma escala pede confirmação e segura o aceite", async () => {
      const data = dataUnica();
      const pA = await festaFormal(A, data), pB = await festaFormal(A, data);
      const s = await prestador("Sandro Intervalo Sintético");
      const vA = await novaVaga(pA);
      await eqCmd(pA, { acao: "designar", vagaId: vA, revisao: 1, prestadorId: s, confirmarAvisos: true });
      const dA = (await um("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vA])).id as string;
      const vB = await novaVaga(pB);
      const rB = await reservaAprovada(pB, vB, s);
      const moverA = async (ini: string, fim: string) => eqCmd(pA, { acao: "editar_vaga", vagaId: vA, revisao: (await vagaEq(pA, vA)).revisao, funcao: "Monitor", tarefas: "Recreação",
        data, horaInicio: ini, horaFim: fim, confirmarAvisos: true });
      // 1) A tela mostrou a escala de A das 15h às 19h; antes do toque, a mesma escala passa para 15h30–19h30.
      const visto = await tok(dA);
      await moverA("15:30", "19:30");
      assert.equal((await designacaoDe(vA, s)).fim_vigencia, null, "titular direto continua (F1)");
      const rev = (await vagaC(pB, vB)).revisao;
      const novo = await tok(dA);
      assert.notEqual(novo, visto);
      await assert.rejects(cmd(pB, { acao: "criar_oferta", vagaId: vB, revisao: rev, reservaId: rB, prazoMinutos: 60, confirmarAvisos: true, conflitosVistos: [visto] }),
        (e: unknown) => (e as { status?: number }).status === 409 && ((e as { avisos?: Array<{ conflitoVisto?: string }> }).avisos ?? []).some((a) => a.conflitoVisto === novo),
        "mesma designação em outro horário: confere de novo");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vB])).n), 0);
      const o = await cmd(pB, { acao: "criar_oferta", vagaId: vB, revisao: rev, reservaId: rB, prazoMinutos: 60, confirmarAvisos: true, conflitosVistos: [novo] }) as { ofertaId: string; segredo: string };
      segredos.push(o.segredo);
      assert.deepEqual((await um("SELECT conflitos_autorizados::text[] AS c FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).c, [novo]);
      // 2) Depois do convite, a escala confirmada muda de horário outra vez: o aceite não vale sozinho.
      const termos = await termosDe(o.segredo);
      await moverA("16:00", "20:00");
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.NAO_CONFIRMADO);
      assert.equal(await estado(o.ofertaId), "ABERTA");
      assert.equal(await designacoes(vB), 0);
      // De volta ao horário confirmado, o mesmo convite aceita.
      await moverA("15:30", "19:30");
      assert.equal((await publico({ acao: "aceitar", segredo: o.segredo, termos })).situacao, "ACEITA");
    });

    await t.test("r5: um só relógio: o instante gravado na oferta e na escala é o do evento", async () => {
      // Exercita cada transição desta frente com evento (aceite, recusa, revogação, vencimento, reemissão, abertura, criação,
      // remarcação, inativação e fim da escala vinda de aceite) e compara instante gravado e evento, de todas as ofertas do teste.
      const p = await festaFormal(A);
      const nova = async (nome: string) => { const v = await novaVaga(p); return { v, o: await oferta(p, v, await reservaAprovada(p, v, await prestador(nome))) }; };
      const rec = await nova("Rita Relógio Sintética");
      await publico({ acao: "recusar", segredo: rec.o.segredo, termos: await termosDe(rec.o.segredo) });
      const rev = await nova("Rui Relógio Sintético");
      await cmd(p, { acao: "revogar_oferta", vagaId: rev.v, ofertaId: rev.o.ofertaId, motivo: "Teste do relógio (sintético)" });
      const ven = await nova("Vera Relógio Sintética");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', link_emitido_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [ven.o.ofertaId]);
      await cmd(p, { acao: "gerar_link", vagaId: ven.v, ofertaId: ven.o.ofertaId });
      assert.equal(await estado(ven.o.ofertaId), "VENCIDA");
      const reem = await nova("Rafa Relógio Sintética");
      const novoLink = await cmd(p, { acao: "gerar_link", vagaId: reem.v, ofertaId: reem.o.ofertaId }) as { segredo: string };
      segredos.push(novoLink.segredo);
      await termosDe(novoLink.segredo);
      const ina = await nova("Ivo Relógio Sintético");
      const prIna = (await um("SELECT prestador_id::text AS p FROM festa_vaga_ofertas WHERE id = $1::uuid", [ina.o.ofertaId])).p as string;
      const revIna = Number((await um("SELECT revisao FROM prestadores WHERE id = $1::uuid", [prIna])).revisao);
      await naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: prIna, revisao: revIna, tipo: "PESSOA", nome: "Ivo Relógio Sintético", funcoes: [], ativo: false }, gA.ctx()));
      const ace = await nova("Ana Relógio Sintética");
      await publico({ acao: "aceitar", segredo: ace.o.segredo, termos: await termosDe(ace.o.segredo) });
      await eqCmd(p, { acao: "editar_vaga", vagaId: ace.v, revisao: (await vagaEq(p, ace.v)).revisao, funcao: "Garçom", tarefas: "", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true });
      const vr = await novaVaga(p);
      const { reservaId: rr } = await cmd(p, { acao: "adicionar_reserva", vagaId: vr, prestadorId: await prestador("Rosa Removida Sintética") }) as { reservaId: string };
      await cmd(p, { acao: "remover_reserva", vagaId: vr, reservaId: rr });
      // Reserva: aprovação (a última de cada uma) e remoção gravadas no instante do evento.
      const reservas = await um(`SELECT count(*) FILTER (WHERE r.aprovada_em IS NOT NULL AND r.aprovada_em IS DISTINCT FROM (SELECT max(e.criado_em) FROM festa_equipe_convite_eventos e
          WHERE e.reserva_id = r.id AND e.tipo = 'RESERVA_APROVADA')) AS aprovada,
          count(*) FILTER (WHERE r.removida_em IS NOT NULL AND r.removida_em IS DISTINCT FROM (SELECT e.criado_em FROM festa_equipe_convite_eventos e
          WHERE e.reserva_id = r.id AND e.tipo = 'RESERVA_REMOVIDA')) AS removida,
          count(*) FILTER (WHERE r.aprovada_em IS NOT NULL) AS aprovadas, count(*) FILTER (WHERE r.removida_em IS NOT NULL) AS removidas
        FROM festa_vaga_reservas r WHERE r.festa_id = $1::uuid`, [p.festaId]);
      assert.deepEqual([reservas.aprovada, reservas.removida].map(Number), [0, 0], JSON.stringify(reservas));
      assert.ok(Number(reservas.aprovadas) >= 3 && Number(reservas.removidas) === 1, JSON.stringify(reservas));
      const rem = await nova("Remo Relógio Sintético");
      await remarcar(p, dataUnica());
      assert.equal(await estado(rem.o.ofertaId), "REVOGADA");
      // Oferta: estado final (encerrada_em), criação (criado_em), emissão (link_emitido_em) e abertura (link_aberto_em).
      const divergentes = await um(`SELECT count(*) FILTER (WHERE e.tipo IN ('OFERTA_ACEITA','OFERTA_RECUSADA','OFERTA_REVOGADA','OFERTA_VENCIDA') AND e.criado_em IS DISTINCT FROM o.encerrada_em) AS fim,
          count(*) FILTER (WHERE e.tipo = 'OFERTA_CRIADA' AND o.id <> $2::uuid AND e.criado_em IS DISTINCT FROM o.criado_em) AS criada,
          count(*) FILTER (WHERE e.tipo = 'LINK_GERADO' AND o.id <> $2::uuid AND e.criado_em IS DISTINCT FROM o.link_emitido_em) AS link,
          count(*) FILTER (WHERE e.tipo = 'LINK_ABERTO' AND o.emissoes = 1 AND e.criado_em IS DISTINCT FROM o.link_aberto_em AND o.link_aberto_em IS NOT NULL) AS aberto,
          count(*) FILTER (WHERE e.tipo IN ('OFERTA_ACEITA','OFERTA_RECUSADA','OFERTA_REVOGADA','OFERTA_VENCIDA')) AS total
        FROM festa_equipe_convite_eventos e JOIN festa_vaga_ofertas o ON o.id = e.oferta_id WHERE o.festa_id = $1::uuid AND o.criado_em > clock_timestamp() - interval '1 day'`, [p.festaId, ven.o.ofertaId]);
      assert.deepEqual([divergentes.fim, divergentes.criada, divergentes.link, divergentes.aberto].map(Number), [0, 0, 0, 0], JSON.stringify(divergentes));
      assert.ok(Number(divergentes.total) >= 6, `transições conferidas: ${divergentes.total}`);
      // Motivo do evento = motivo gravado na oferta.
      assert.equal(Number((await um(`SELECT count(*) AS n FROM festa_equipe_convite_eventos e JOIN festa_vaga_ofertas o ON o.id = e.oferta_id
        WHERE o.festa_id = $1::uuid AND e.tipo IN ('OFERTA_REVOGADA','OFERTA_VENCIDA') AND e.dados->>'motivo' IS DISTINCT FROM o.motivo_fim`, [p.festaId])).n), 0);
      // Escala vinda de aceite: fim da vigência e motivo = os do evento ACEITE_ENCERRADO.
      const d = await um(`SELECT d.fim_vigencia = e.criado_em AS igual, d.motivo_fim = e.dados->>'motivo' AS motivo FROM festa_vaga_aceites a JOIN festa_designacoes d ON d.id = a.designacao_id
        JOIN festa_equipe_convite_eventos e ON e.oferta_id = a.oferta_id AND e.tipo = 'ACEITE_ENCERRADO' WHERE a.oferta_id = $1::uuid`, [ace.o.ofertaId]);
      assert.deepEqual([d.igual, d.motivo], [true, true]);
    });

    // ---------------------------------------------------------------- r6: primeira operação depois da pausa, um só instante, plano comprovado
    const comChave = async <T>(valor: "true" | "false", f: () => Promise<T>) => {
      const antes = process.env.EQUIPE_ENABLED;
      process.env.EQUIPE_ENABLED = valor;
      try { return await f(); } finally { process.env.EQUIPE_ENABLED = antes; }
    };
    const revisaoDaFesta = async (p: Festa) => Number((await um("SELECT revisao FROM festas WHERE id = $1::uuid", [p.festaId])).revisao);
    /** O fato acontece com EQUIPE_ENABLED desligada: a F1 não encerra nada (a retomada é que encerra depois). */
    const naPausa = async (p: Festa, fato: "cancelar_contratacao" | "invalidar") => {
      // Remover por engano só vale para festa de contrato ainda não assinado (precedente: equipe-retomada.postgres.test.ts).
      if (fato === "invalidar") await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [p.contrato]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      return comChave("false", async () => festas.comandarFesta(p.festaId,
        { acao: fato, chave: randomUUID(), revisao: await revisaoDaFesta(p), versaoId: p.versao, motivo: "Fato na pausa (sintético)" }, gA.ctx()));
    };
    /** Festa com uma vaga aceita por link e outra com convite aguardando. */
    const festaComAceiteEConvite = async (rotulo: string) => {
      const p = await festaFormal(A);
      const v1 = await novaVaga(p), v2 = await novaVaga(p, gA, { funcao: "Garçom" });
      const o1 = await oferta(p, v1, await reservaAprovada(p, v1, await prestador(`Paula Pausa ${rotulo} Sintética`)));
      const termos1 = await termosDe(o1.segredo);
      assert.equal((await publico({ acao: "aceitar", segredo: o1.segredo, termos: termos1 })).situacao, "ACEITA");
      const o2 = await oferta(p, v2, await reservaAprovada(p, v2, await prestador(`Pedro Pausa ${rotulo} Sintético`)));
      const termos2 = await termosDe(o2.segredo);
      return { p, v1, v2, o1, o2, termos1, termos2 };
    };
    const contagens = async (p: Festa) => um(`SELECT
      (SELECT count(*)::int FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo LIKE 'EQUIPE_ENCERRADA%') AS retomadas,
      (SELECT count(*)::int FROM festa_equipe_convite_eventos WHERE festa_id = $1::uuid) AS convites,
      (SELECT count(*)::int FROM festa_equipe_convite_eventos WHERE festa_id = $1::uuid AND tipo = 'OFERTA_REVOGADA' AND origem = 'SISTEMA') AS revogadas,
      (SELECT count(*)::int FROM festa_designacoes d JOIN festa_vagas v ON v.id = d.vaga_id WHERE v.festa_id = $1::uuid AND d.fim_vigencia IS NULL) AS vigentes,
      (SELECT count(*)::int FROM festa_vagas WHERE festa_id = $1::uuid AND encerrada_em IS NULL) AS abertas`, [p.festaId]);

    await t.test("r6: festa cancelada ou removida com a chave desligada: o link como PRIMEIRA operação depois da retomada não diz ACEITA nem vaga preenchida, e não grava nada", async () => {
      for (const fato of ["cancelar_contratacao", "invalidar"] as const) {
        const s = await festaComAceiteEConvite(fato === "invalidar" ? "Removida" : "Cancelada");
        await naPausa(s.p, fato);
        const antes = await contagens(s.p);
        // A pausa deixou tudo como estava: escala vigente, vagas abertas, convite ABERTA. Nenhuma leitura do painel ainda.
        assert.deepEqual({ retomadas: antes.retomadas, vigentes: antes.vigentes, abertas: antes.abertas }, { retomadas: 0, vigentes: 1, abertas: 2 }, fato);
        assert.equal(await estado(s.o1.ofertaId), "ACEITA"); assert.equal(await estado(s.o2.ofertaId), "ABERTA");
        // Quem aceitou: ver e a repetição do aceite. Antes da r6 respondiam ACEITA (só olhavam o fim da vigência).
        assert.deepEqual(await publico({ acao: "ver", segredo: s.o1.segredo }), pub.CONVITE_ENCERRADO, `${fato}: ver do aceito`);
        assert.deepEqual(await publico({ acao: "aceitar", segredo: s.o1.segredo, termos: s.termos1 }), pub.CONVITE_ENCERRADO, `${fato}: aceite repetido`);
        // Quem ainda não respondeu: nada de detalhes, nada de aceite, nada de recusa.
        assert.deepEqual(await publico({ acao: "ver", segredo: s.o2.segredo }), pub.CONVITE_ENCERRADO, `${fato}: ver do aberto`);
        assert.deepEqual(await publico({ acao: "aceitar", segredo: s.o2.segredo, termos: s.termos2 }), pub.CONVITE_ENCERRADO, `${fato}: aceitar`);
        assert.deepEqual(await publico({ acao: "recusar", segredo: s.o2.segredo, termos: s.termos2 }), pub.CONVITE_ENCERRADO, `${fato}: recusar`);
        assert.deepEqual(await contagens(s.p), antes, `${fato}: a página pública não gravou nada`);
        assert.equal(await designacoes(s.v2), 0);
      }
    });

    await t.test("r6: leitura dos convites como PRIMEIRA operação depois da pausa faz a retomada da festa: nada aguardando nem aceito, um evento só", async () => {
      for (const fato of ["cancelar_contratacao", "invalidar"] as const) {
        const s = await festaComAceiteEConvite(fato === "invalidar" ? "Leitura removida" : "Leitura cancelada");
        await naPausa(s.p, fato);
        const outra = await festaComAceiteEConvite("Outra festa");
        const l = await ler(s.p);
        assert.deepEqual(l.vagas.map((v) => [v.situacao, v.convite, v.proxima, v.oQueFazer]), [["ENCERRADA", null, null, null], ["ENCERRADA", null, null, null]], fato);
        assert.equal((l as unknown as { podeOperar: boolean }).podeOperar, false);
        assert.deepEqual(l.vagas.map((v) => v.historico.map((h) => h.estado)), [["ACEITE_ENCERRADO"], ["REVOGADA"]], `${fato}: o histórico explica`);
        const depois = await contagens(s.p);
        assert.deepEqual({ retomadas: depois.retomadas, revogadas: depois.revogadas, vigentes: depois.vigentes, abertas: depois.abertas }, { retomadas: 1, revogadas: 1, vigentes: 0, abertas: 0 }, fato);
        assert.equal(await estado(s.o2.ofertaId), "REVOGADA"); assert.equal(await estado(s.o1.ofertaId), "ACEITA");
        const ev = await um("SELECT dados FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo LIKE 'EQUIPE_ENCERRADA%'", [s.p.festaId]);
        assert.deepEqual({ retomada: ev.dados.retomada, origem: ev.dados.origem, provocadaPor: ev.dados.provocadaPor }, { retomada: true, origem: "RECONCILIACAO_AUTOMATICA", provocadaPor: "LEITURA_DA_FESTA" });
        // Repetir as leituras (convites e equipe) não grava de novo; a outra festa da empresa não é tocada (D6).
        await ler(s.p); await lerEq(s.p); await ler(s.p);
        assert.deepEqual(await contagens(s.p), depois, `${fato}: sem evento duplicado`);
        const o = await contagens(outra.p);
        assert.deepEqual({ retomadas: o.retomadas, vigentes: o.vigentes, abertas: o.abertas }, { retomadas: 0, vigentes: 1, abertas: 2 }, "só a festa lida");
        assert.equal((await ler(outra.p)).vagas.map((v) => v.situacao).join(), "ACEITA,AGUARDANDO");
        // O link depois da retomada continua fechado.
        assert.deepEqual(await publico({ acao: "ver", segredo: s.o1.segredo }), pub.CONVITE_ENCERRADO);
        assert.deepEqual(await publico({ acao: "aceitar", segredo: s.o2.segredo, termos: s.termos2 }), pub.CONVITE_ENCERRADO);
      }
    });

    await t.test("r6: as duas leituras do painel em paralelo depois da pausa, nas duas ordens: respostas iguais à escala reconciliada e um evento só", async () => {
      type EquipeLida = { cancelada: boolean; vagas: Array<{ encerrada: boolean; titular: unknown }> };
      for (const convitesPrimeiro of [true, false]) for (const primeira of [c1, c2]) {
        const s = await festaComAceiteEConvite(`Paralela ${convitesPrimeiro ? "C" : "E"}${primeira === c1 ? 1 : 2}`);
        await naPausa(s.p, "cancelar_contratacao");
        const lerConvites = (g: P) => cv.consultarConvitesDaFesta(s.p.festaId, g.ctx());
        const lerEquipe = (g: P) => eq.consultarEquipeDaFesta(s.p.festaId, g.ctx()) as unknown as Promise<EquipeLida>;
        // A primeira para logo depois de encerrar as vagas (ainda sem COMMIT); a segunda espera na trava da empresa.
        const r = convitesPrimeiro
          ? await corrida(primeira, /UPDATE festa_vagas SET encerrada_em=clock_timestamp\(\)/, () => lerConvites(gA), (c) => naTela(c, () => lerEquipe(gA2)))
          : await corrida(primeira, /UPDATE festa_vagas SET encerrada_em=clock_timestamp\(\)/, () => lerEquipe(gA), (c) => naTela(c, () => lerConvites(gA2)));
        assert.ok("ok" in r.b, JSON.stringify(r.b));
        const [conv, equipe] = (convitesPrimeiro ? [r.a, (r.b as { ok: unknown }).ok] : [(r.b as { ok: unknown }).ok, r.a]) as [Convites, EquipeLida];
        assert.deepEqual(conv.vagas.map((v) => [v.situacao, v.convite]), [["ENCERRADA", null], ["ENCERRADA", null]]);
        assert.deepEqual(conv.vagas.map((v) => v.historico.map((h) => h.estado)), [["ACEITE_ENCERRADO"], ["REVOGADA"]]);
        assert.equal(equipe.cancelada, true);
        assert.deepEqual(equipe.vagas.map((v) => [v.encerrada, v.titular]), [[true, null], [true, null]]);
        const n = await contagens(s.p);
        assert.deepEqual({ retomadas: n.retomadas, revogadas: n.revogadas, vigentes: n.vigentes, abertas: n.abertas }, { retomadas: 1, revogadas: 1, vigentes: 0, abertas: 0 });
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [s.o2.ofertaId])).n), 1);
      }
    });

    /** Para a operação em `trecho` (na conexão c1), espera o prazo da oferta passar pela hora do banco e solta. */
    const atePassarOPrazo = async <T>(ofertaId: string, trecho: RegExp, f: () => Promise<T>) => {
      barreira = { conexao: c1, trecho, chegou: adiado(), seguir: adiado() };
      const bar = barreira;
      const pr = naTela(c1, f);
      pr.catch(() => undefined);
      const sem = pr.then(() => { throw new Error(`terminou sem passar por ${trecho}`); });
      sem.catch(() => undefined);
      try {
        await Promise.race([bar.chegou.p, sem]);
        for (let i = 0; i < 1000; i++) {
          if ((await um("SELECT clock_timestamp() >= prazo AS passou FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).passou) break;
          await new Promise((fim) => setTimeout(fim, 20));
        }
      } finally {
        if (barreira === bar) barreira = null;
        bar.seguir.liberar();
        await pr.catch(() => undefined);
      }
      assert.equal((await um("SELECT clock_timestamp() >= prazo AS passou FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).passou, true);
      return pr;
    };
    const prazoEm = (ofertaId: string, ms: number) => c3.query(
      "UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + make_interval(secs => $2::numeric / 1000) WHERE id = $1::uuid", [ofertaId, ms]);

    await t.test("r6: ver com o prazo vencendo entre a trava da oferta e o registro da abertura não mostra nada nem grava LINK_ABERTO; releitura válida não grava de novo", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Vera Prazo Ver Sintética")));
      const abertura = () => um("SELECT link_aberto_em::text AS em, (SELECT count(*)::int FROM festa_equipe_convite_eventos WHERE oferta_id = o.id AND tipo = 'LINK_ABERTO') AS eventos FROM festa_vaga_ofertas o WHERE o.id = $1::uuid", [o.ofertaId]);
      await prazoEm(o.ofertaId, 2500);
      // A oferta é travada dentro do prazo; o prazo passa antes da instrução que decide e grava.
      const r = await atePassarOPrazo(o.ofertaId, /FROM festa_vaga_ofertas o WHERE o\.token_hash=\$1 FOR UPDATE/, () => pub.responderConvitePublico({ acao: "ver", segredo: o.segredo }));
      assert.deepEqual(r, pub.CONVITE_ENCERRADO, "vencido no instante que decide: nenhum detalhe");
      assert.deepEqual(await abertura(), { em: null, eventos: 0 }, "nenhuma abertura gravada depois do prazo");
      // Releitura válida: a primeira abertura grava uma vez, com o instante do evento, antes do prazo; a segunda não grava.
      const o2 = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Vito Prazo Ver Sintético")));
      assert.equal(await estado(o.ofertaId), "VENCIDA", "o painel é que registra o vencimento; o ver não grava");
      assert.equal((await publico({ acao: "ver", segredo: o2.segredo })).situacao, "ABERTA");
      const a1 = await um("SELECT o.link_aberto_em::text AS em, o.link_aberto_em < o.prazo AS no_prazo, (SELECT string_agg(e.criado_em::text, ',') FROM festa_equipe_convite_eventos e WHERE e.oferta_id = o.id AND e.tipo = 'LINK_ABERTO') AS eventos FROM festa_vaga_ofertas o WHERE o.id = $1::uuid", [o2.ofertaId]);
      assert.ok(a1.em && a1.no_prazo); assert.equal(a1.eventos, a1.em, "um evento, com o instante gravado na oferta");
      assert.equal((await publico({ acao: "ver", segredo: o2.segredo })).situacao, "ABERTA");
      const a2 = await um("SELECT o.link_aberto_em::text AS em, (SELECT string_agg(e.criado_em::text, ',') FROM festa_equipe_convite_eventos e WHERE e.oferta_id = o.id AND e.tipo = 'LINK_ABERTO') AS eventos FROM festa_vaga_ofertas o WHERE o.id = $1::uuid", [o2.ofertaId]);
      assert.deepEqual(a2, { em: a1.em, eventos: a1.em }, "a releitura não regrava a abertura");
      // Emissão já aberta e prazo vencido: a leitura vencida não mostra detalhes e a abertura fica como estava.
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '3 hours', link_emitido_em = clock_timestamp() - interval '3 hours', link_aberto_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() WHERE id = $1::uuid", [o2.ofertaId]);
      const antes = await um("SELECT link_aberto_em::text AS em FROM festa_vaga_ofertas WHERE id = $1::uuid", [o2.ofertaId]);
      assert.deepEqual(await publico({ acao: "ver", segredo: o2.segredo }), pub.CONVITE_ENCERRADO);
      assert.deepEqual(await um("SELECT link_aberto_em::text AS em FROM festa_vaga_ofertas WHERE id = $1::uuid", [o2.ofertaId]), antes);
    });

    await t.test("r6: aceite tempestivo com o prazo passando logo depois da transição: aceite imutável, escala, vaga e evento guardam o instante autorizado, antes do prazo", async () => {
      const p = await festaFormal(A);
      const vagaId = await novaVaga(p);
      const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Tina Tempestiva Sintética")));
      const termos = await termosDe(o.segredo);
      await prazoEm(o.ofertaId, 2500);
      const r = await atePassarOPrazo(o.ofertaId, /SET estado=\$3,encerrada_em=agora\.t/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }));
      assert.equal((r as R).situacao, "ACEITA");
      const x = await um(`SELECT o.encerrada_em::text AS transicao, o.encerrada_em < o.prazo AS no_prazo, a.aceito_em::text AS aceite, d.inicio_vigencia::text AS escala, v.atualizado_em::text AS vaga,
          (SELECT string_agg(e.criado_em::text, ',') FROM festa_equipe_convite_eventos e WHERE e.oferta_id = o.id AND e.tipo = 'OFERTA_ACEITA') AS evento
        FROM festa_vaga_ofertas o JOIN festa_vaga_aceites a ON a.oferta_id = o.id JOIN festa_designacoes d ON d.id = a.designacao_id JOIN festa_vagas v ON v.id = o.vaga_id WHERE o.id = $1::uuid`, [o.ofertaId]);
      assert.equal(x.no_prazo, true, "a transição valeu antes do prazo");
      assert.deepEqual({ aceite: x.aceite, escala: x.escala, vaga: x.vaga, evento: x.evento }, { aceite: x.transicao, escala: x.transicao, vaga: x.transicao, evento: x.transicao },
        "nenhum registro do aceite fica com hora posterior ao prazo");
    });

    await t.test("r6: reservas e convites só com direito COMPROVADO: empresa ativa sem contrato confirmado não cria; histórico e revogação seguem; isenção e teste em curso passam", async () => {
      const N = await emTx(() => empresa(c3, "Buffet Convites Sem Contrato sintético"));
      const baseN = await emTx(() => comercial(c3, N));
      const gN = await pessoa(N, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Sem Contrato");
      bases.set(N, baseN); donos.set(N, gN.u);
      const direito = () => recursos.direitoComprovado(executor(c3), N, "EQUIPE_CONVITES");
      const foraDoPlano = (e: unknown) => (e as { code?: string; httpStatus?: number }).code === "RECURSO_FORA_DO_PLANO" && (e as { httpStatus?: number }).httpStatus === 403
        && /Profissional e Premium/.test((e as Error).message);
      const p = await festaFormal(N);
      const n1 = await prestador("Nina Sem Contrato Sintética", gN), n2 = await prestador("Nilo Sem Contrato Sintético", gN);
      const vagaId = await novaVaga(p, gN);
      // 1. Nenhuma linha de assinatura (empresa ativa, não isenta, sem contrato): a regra antiga concedia (planoConfirmado = null).
      assert.equal(await planos.planoConfirmado(executor(c3), N), null);
      assert.equal(await recursos.recursoIncluido(executor(c3), N, "EQUIPE_CONVITES"), true, "a regra geral concederia: por isso os convites não a usam");
      assert.equal(await direito(), false);
      await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: n1, lista: "0".repeat(64), revisao: 1 }, gN), foraDoPlano);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_reservas WHERE empresa_id = $1::uuid", [N])).n), 0, "nenhuma reserva gravada");
      const l0 = await ler(p, gN);
      assert.equal(l0.convitesNoPlano, false); assert.equal(l0.vagas[0].oQueFazer, null);
      // A F1 segue igual.
      await eqCmd(p, { acao: "designar", vagaId, revisao: 1, prestadorId: n1, confirmarAvisos: true }, gN);
      await eqCmd(p, { acao: "remover_titular", vagaId, revisao: (await lerEq(p, gN)).vagas[0].revisao, motivo: "Volta a descoberta (sintético)" }, gN);
      // 2. Contrato Profissional confirmado: cria reserva, aprova e convida.
      assert.equal(await plano(N, "PROFISSIONAL", gN.u), "profissional");
      assert.equal(await direito(), true);
      const r1 = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: n1 }, gN) as { reservaId: string };
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: r1.reservaId, valorCentavos: 12000, compensacaoCentavos: 0 }, gN);
      const o = await oferta(p, vagaId, r1.reservaId, gN);
      // 3. A assinatura perde o contrato confirmado (legado): nada novo, mas o histórico aparece e o convite aberto pode ser revogado.
      const semContrato = (situacao: string, testeFim: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`UPDATE empresa_assinaturas SET contratacao_atual_id = NULL, plano = 'UNICO', situacao = $2, teste_inicio = clock_timestamp() - interval '20 days', teste_fim = clock_timestamp() + $3::interval WHERE empresa_id = $1::uuid`, [N, situacao, testeFim]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      await semContrato("ATIVA", "-10 days");
      assert.equal(await direito(), false, "assinatura sem contrato confirmado");
      await assert.rejects(cmd(p, { acao: "gerar_link", vagaId, ofertaId: o.ofertaId }, gN), foraDoPlano);
      await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: n2 }, gN), foraDoPlano);
      await assert.rejects(cmd(p, { acao: "aprovar_reserva", vagaId, reservaId: r1.reservaId, valorCentavos: 13000, compensacaoCentavos: 0 }, gN), foraDoPlano);
      const l1 = await ler(p, gN);
      assert.equal(l1.convitesNoPlano, false);
      assert.equal(l1.vagas[0].reservas.length, 1, "histórico visível"); assert.equal(l1.vagas[0].historico.length, 1); assert.ok(l1.eventos.length >= 3);
      await cmd(p, { acao: "revogar_oferta", vagaId, ofertaId: o.ofertaId, motivo: "Sem contrato (sintético)" }, gN);
      assert.equal(await estado(o.ofertaId), "REVOGADA");
      // 4. Teste grátis vencido não passa; teste em curso passa (mesma regra do Atendimento WhatsApp e das unidades).
      await semContrato("TESTE", "-1 days");
      assert.equal(await direito(), false, "teste vencido");
      await assert.rejects(cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: n2 }, gN), foraDoPlano);
      await semContrato("TESTE", "5 days");
      assert.equal(await direito(), true, "teste em curso");
      await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId: n2 }, gN);
      assert.equal((await ler(p, gN)).convitesNoPlano, true);
      // 5. Isenção passa mesmo sem contrato e com o teste vencido.
      await semContrato("TESTE", "-1 days");
      assert.equal(await direito(), false);
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("INSERT INTO assinatura_isencoes (empresa_id, documento_verificado, motivo, concedida_por) VALUES ($1::uuid, $2, 'Isenção sintética do teste', $3::uuid)", [N, "81467890000163", gN.u]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      assert.equal(await direito(), true, "isenta");
      await cmd(p, { acao: "reordenar_reservas", vagaId, ordem: (await vagaC(p, vagaId, gN)).reservas.map((x) => x.id).reverse() }, gN);
      // 6. Empresa de origem (código kidmais, sem linha de assinatura): passa; com linha de assinatura sem contrato deixa de ser a exceção.
      const k = (await um("SELECT id::text AS id, (SELECT count(*)::int FROM empresa_assinaturas a WHERE a.empresa_id = e.id) AS linhas FROM empresas e WHERE e.codigo = 'kidmais'")) as { id: string; linhas: number } | undefined;
      assert.ok(k, "a empresa de origem existe no modelo (046)");
      if (k.linhas === 0) {
        assert.equal(await recursos.direitoComprovado(executor(c3), k.id, "EQUIPE_CONVITES"), true, "empresa de origem sem situação comercial");
        await c3.query("BEGIN");
        try {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim, documento_teste) VALUES ($1::uuid, 'TESTE', clock_timestamp() - interval '100 days', clock_timestamp() - interval '85 days', '81467890000244')", [k.id]);
          assert.equal(await recursos.direitoComprovado(executor(c3), k.id, "EQUIPE_CONVITES"), false, "com assinatura sem contrato não é mais a exceção de origem");
        } finally { await c3.query("ROLLBACK"); }
      }
    });

    // ---------------------------------------------------------------- Segredo: nunca em log nem no banco
    // ---------------------------------------------------------------- r7: correções finais (P2 do Astra na r6)
    await t.test("r7: salvar a vaga com os mesmos dados não revoga o convite aberto nem muda a revisão; o link original aceita; mudar só o valor ou só as tarefas revoga", async () => {
      const p = await festaFormal(A);
      const mesmos = { acao: "editar_vaga", funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true };
      const revogadas = async (ofertaId: string) => Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo IN ('OFERTA_REVOGADA', 'OFERTA_VENCIDA')", [ofertaId])).n);
      const editadas = async (vagaId: string) => Number((await um("SELECT count(*) AS n FROM festa_equipe_eventos WHERE vaga_id = $1::uuid AND tipo = 'VAGA_ATUALIZADA'", [vagaId])).n);
      {
        // Mesmos dados, três vezes: Gestão sem valor, Gestão repetindo o valor atual (R$ 200) e quem só opera.
        const vagaId = await novaVaga(p, gA, { valorCentavos: 20000 });
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Zara Mesmos Dados Sintética")));
        const termos = await termosDe(o.segredo);
        const antes = await um("SELECT revisao, atualizado_em::text AS em FROM festa_vagas WHERE id = $1::uuid", [vagaId]);
        assert.equal(antes.revisao, o.revisao, "a revisão da vaga é a que o convite guarda");
        await eqCmd(p, { ...mesmos, vagaId, revisao: o.revisao });
        await eqCmd(p, { ...mesmos, vagaId, revisao: o.revisao, valorCentavos: 20000 });
        await eqCmd(p, { ...mesmos, vagaId, revisao: o.revisao }, opA);
        assert.equal(await estado(o.ofertaId), "ABERTA", "salvar sem mudar nada não revoga");
        assert.equal(await revogadas(o.ofertaId), 0);
        assert.deepEqual(await um("SELECT revisao, atualizado_em::text AS em FROM festa_vagas WHERE id = $1::uuid", [vagaId]), antes, "a vaga não é regravada");
        assert.equal(await editadas(vagaId), 3, "cada salvamento fica no histórico da equipe (a repetição pela chave continua valendo)");
        const g = await vagaC(p, vagaId);
        assert.equal(g.situacao, "AGUARDANDO"); assert.equal(g.convite?.id, o.ofertaId); assert.equal(g.reservas[0].aprovacaoVale, true);
        // Tela A, rodada 2 (P2-1 da Fable): a frase vale com e sem o link à mão.
        assert.match(String(g.oQueFazer), /^Aguardando resposta até \d{2}\/\d{2} às \d{2}:\d{2}\. Se a mensagem ainda não foi enviada, mande pelo WhatsApp\. Para revogar o convite, abra Mais opções\.$/);
        // O link original (emitido antes dos salvamentos) mostra e aceita.
        assert.equal(await termosDe(o.segredo), termos);
        assert.equal((await publico({ acao: "aceitar", segredo: o.segredo, termos })).situacao, "ACEITA");
        assert.equal(await aceites(vagaId), 1);
        // Com a titular vinda do aceite, salvar os mesmos dados também não mexe em nada: a escala e o aceite continuam.
        const rev = (await vagaEq(p, vagaId)).revisao;
        await eqCmd(p, { ...mesmos, vagaId, revisao: rev });
        assert.equal((await vagaEq(p, vagaId)).revisao, rev);
        assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), { situacao: "ACEITA" });
      }
      {
        // Mudou só o valor da vaga (Gestão): continua revogando o convite aberto, como decidido.
        const vagaId = await novaVaga(p, gA, { valorCentavos: 20000 });
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Zeca Valor Sintético")));
        const termos = await termosDe(o.segredo);
        await eqCmd(p, { ...mesmos, vagaId, revisao: o.revisao, valorCentavos: 25000 });
        assert.equal(await estado(o.ofertaId), "REVOGADA");
        assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).motivo_fim, "A vaga foi alterada (função, tarefas, turno ou valor).");
        assert.equal(await revogadas(o.ofertaId), 1);
        assert.deepEqual(await um("SELECT revisao, valor_centavos::int AS valor FROM festa_vagas WHERE id = $1::uuid", [vagaId]), { revisao: o.revisao + 1, valor: 25000 });
        assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO);
        // Valor "desconhecido" (null) no lugar de R$ 250 também é mudança.
        const o2 = await oferta(p, vagaId, (await vagaC(p, vagaId)).reservas[0].id);
        await eqCmd(p, { ...mesmos, vagaId, revisao: o2.revisao, valorCentavos: null });
        assert.equal(await estado(o2.ofertaId), "REVOGADA");
      }
      for (const [nome, extra] of [["tarefas", { tarefas: "Recreação e pintura" }], ["função", { funcao: "Garçom" }], ["turno", { horaFim: "19:30" }]] as const) {
        // Mudou só um termo: revoga o convite aberto e desfaz a aprovação da reserva (gatilho da 168).
        const vagaId = await novaVaga(p);
        const o = await oferta(p, vagaId, await reservaAprovada(p, vagaId, await prestador("Zilda Termo " + nome + " Sintética")));
        await eqCmd(p, { ...mesmos, ...extra, vagaId, revisao: o.revisao });
        assert.equal(await estado(o.ofertaId), "REVOGADA", nome);
        const g = await vagaC(p, vagaId);
        assert.equal(g.revisao, o.revisao + 1, nome); assert.equal(g.reservas[0].aprovacaoVale, false, nome);
        assert.deepEqual(await publico({ acao: "ver", segredo: o.segredo }), pub.CONVITE_ENCERRADO, nome);
      }
    });

    await t.test("r7: conflito novo com o prazo vencendo durante a espera do aceite: a oferta vira VENCIDA com evento e a resposta é a de convite encerrado; dentro do prazo segue aberta", async () => {
      const data = dataUnica();
      const pX = await festaFormal(A, data), pY = await festaFormal(A, data);
      const s = await prestador("Yara Conflito Prazo Sintética");
      const vX = await novaVaga(pX), vY = await novaVaga(pY);
      const o = await oferta(pX, vX, await reservaAprovada(pX, vX, s));
      const termos = await termosDe(o.segredo);
      // Conflito que surgiu depois do convite: a mesma pessoa escalada direto em outra festa no mesmo horário.
      await eqCmd(pY, { acao: "designar", vagaId: vY, revisao: 1, prestadorId: s, confirmarAvisos: true });
      // Dentro do prazo: "não confirmado", convite aberto, nada gravado.
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.NAO_CONFIRMADO);
      assert.equal(await estado(o.ofertaId), "ABERTA");
      // A oferta é travada e lida dentro do prazo; o prazo passa enquanto o aceite espera pelo cadastro do profissional.
      await prazoEm(o.ofertaId, 2500);
      const r = await atePassarOPrazo(o.ofertaId, /FROM prestadores WHERE id=\$1::uuid AND empresa_id=\$2::uuid FOR UPDATE/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: o.segredo, termos }));
      assert.deepEqual(r, pub.CONVITE_ENCERRADO, "vencido durante a espera: resposta de convite encerrado, não a de conflito");
      const x = await um(`SELECT o.estado, o.motivo_fim, o.encerrada_em >= o.prazo AS depois_do_prazo, o.encerrada_em::text AS em,
          (SELECT string_agg(e.tipo || ':' || e.origem || ':' || e.criado_em::text, ',') FROM festa_equipe_convite_eventos e WHERE e.oferta_id = o.id AND e.tipo IN ('OFERTA_VENCIDA', 'OFERTA_REVOGADA', 'OFERTA_ACEITA')) AS eventos
        FROM festa_vaga_ofertas o WHERE o.id = $1::uuid`, [o.ofertaId]);
      assert.deepEqual({ estado: x.estado, motivo: x.motivo_fim, depois: x.depois_do_prazo }, { estado: "VENCIDA", motivo: "Prazo encerrado", depois: true });
      assert.equal(x.eventos, "OFERTA_VENCIDA:SISTEMA:" + x.em, "um evento de vencimento, com o instante gravado na oferta");
      assert.equal(await designacoes(vX), 0); assert.equal(await aceites(vX), 0);
      assert.equal((await vagaC(pX, vX)).situacao, "VENCIDA");
      // Repetir o toque não grava outro evento.
      assert.deepEqual(await publico({ acao: "aceitar", segredo: o.segredo, termos }), pub.CONVITE_ENCERRADO);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [o.ofertaId])).n), 1);
    });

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
