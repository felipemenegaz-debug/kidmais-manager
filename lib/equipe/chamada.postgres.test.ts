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
 * Tela B, fatia B1a (175): chamada em lote da equipe pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL. Primeiro aceite fica com a
 * vaga, quem aceita depois entra na lista de espera; valor padrão na ordem decidida por Felipe (vaga → profissional → regra →
 * Gestão); empresa A não toca nada da B; sem a 175 os comandos novos dão 503 e os antigos seguem iguais. Três conexões (c1 e c2 =
 * duas telas ou dois toques; c3 grava fixtures e observa), dados COMMITADOS. Roda no modelo 175, no 172 e no 168.
 * Fixtures 100% sintéticas (mesmo preparo de convites.postgres.test.ts). Nenhum segredo de link pode aparecer em log nem no banco.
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
type ConviteChamada = { ofertaId: string; prestadorId: string; nome: string; segredo?: string };
type Chamada = { vagaId: string; chamadaId: string; revisao: number; prazo: string; convites: ConviteChamada[]; repetido?: boolean };
type LidaChamada = { chamadaId: string; vagaId: string; vagas: string[]; livres: number; ativa: boolean; aviso: string | null;
  convites: Array<R & { ofertaId: string; nome: string; estado: string; vagaOcupada: string | null }>;
  espera: Array<{ ofertaId: string; nome: string; podeReabrir: boolean }>; aguardandoResposta?: number; primeiraDaEspera: null | { ofertaId: string; nome: string } };
type Convites = { instalado: boolean; chamadaInstalada?: boolean; chamadas?: LidaChamada[]; ultimaFesta?: null | { data: string; porFuncao: Array<{ funcao: string; pessoas: Array<{ prestadorId: string; nome: string }> }> };
  vagas: Array<R & { vagaId: string; revisao: number; lista?: string }>; eventos: Array<R & { tipo: string; dados: R; valores?: R | null }> };
type Conv = {
  comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<Convites>;
  MSG_ESTA_NA_ESPERA: string; MOTIVO_NOVA_APROVACAO: string; MOTIVO_RESERVA_REMOVIDA: string;
};
type Chm = { MSG_CHAMADA_INDISPONIVEL: string; MSG_PECA_GESTAO_VALOR: string; MSG_INFORME_VALOR: string; MSG_SEM_VAGA_LIVRE: string; MOTIVO_REABERTO: string; MOTIVO_SAIU_DA_ESPERA: string; MSG_FORA_DA_ESPERA: string; MSG_NAO_E_A_PRIMEIRA: string; MSG_REABERTA_AGUARDANDO: string;
  ordemDaFila<T extends { id: string; ordem_us: string }>(fila: T[]): T[];
  valorPadrao(e: { vaga: number | null; profissional: number | null; regra: number | null; gestao: number | null }): null | { valor: number; origem: string } };
type Pub = { responderConvitePublico(raw: unknown): Promise<R & { situacao: string; termos?: string }>; CONVITE_ENCERRADO: R; VAGA_PREENCHIDA: R; MSG_ESPERA: string; MOTIVO_VAGA_OCUPADA_PELA_CHAMADA: string; MOTIVO_JA_ESCALADA: string; NAO_CONFIRMADO: R };
type Msg = { mensagemPronta(m: R): string };
type Eq = {
  comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }>;
  MSG_SO_GESTAO_VALOR: string;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };

const erro = (status: number, re?: RegExp | string) => (e: unknown) => (e as { status?: number }).status === status
  && (!re || (typeof re === "string" ? (e as Error).message === re : re.test((e as Error).message)));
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

test("valor padrão da chamada: vaga → profissional → regra → Gestão; nenhum = sem valor", () => {
  const chm = exigirCjs(resolve(raiz, "lib/equipe/convites-chamada.ts")) as Chm;
  assert.deepEqual(chm.valorPadrao({ vaga: 100, profissional: 200, regra: 300, gestao: 400 }), { valor: 100, origem: "VAGA" });
  assert.deepEqual(chm.valorPadrao({ vaga: null, profissional: 200, regra: 300, gestao: 400 }), { valor: 200, origem: "PROFISSIONAL" });
  assert.deepEqual(chm.valorPadrao({ vaga: null, profissional: null, regra: 300, gestao: 400 }), { valor: 300, origem: "REGRA" });
  assert.deepEqual(chm.valorPadrao({ vaga: null, profissional: null, regra: null, gestao: 400 }), { valor: 400, origem: "GESTAO" });
  assert.equal(chm.valorPadrao({ vaga: null, profissional: null, regra: null, gestao: null }), null);
  // Zero é valor (voluntário), não ausência.
  assert.deepEqual(chm.valorPadrao({ vaga: 0, profissional: 200, regra: null, gestao: null }), { valor: 0, origem: "VAGA" });
});

test("Tela B (175): chamada em lote, primeiro aceite fica, lista de espera", { skip: !opt(), timeout: 600_000 }, async (t) => {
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
  const log: string[] = [];
  const originais = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = (...a: unknown[]) => { log.push(format(...a)); originais[k](...a); };
  const segredos: string[] = [];
  try {
    const cv = exigirCjs(resolve(raiz, "lib/equipe/convites.ts")) as Conv;
    const chm = exigirCjs(resolve(raiz, "lib/equipe/convites-chamada.ts")) as Chm;
    const pub = exigirCjs(resolve(raiz, "lib/equipe/convites-publico.ts")) as Pub;
    const msgm = exigirCjs(resolve(raiz, "lib/equipe/convites-mensagem.ts")) as Msg;
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const planos = exigirCjs(resolve(raiz, "lib/assinatura/limites-usuarios.ts")) as Planos;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const com168 = (await um("SELECT to_regclass('public.festa_vaga_ofertas') IS NOT NULL AS ok")).ok as boolean;
    const com175 = (await um("SELECT to_regprocedure('public.kidmais175_aceite_da_chamada()') IS NOT NULL AS ok")).ok as boolean;
    assert.ok(com168, "a suíte da chamada roda a partir do modelo 168");

    // ---------------------------------------------------------------- fixtures (mesmas de convites.postgres.test.ts)
    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@chamada.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture chamada')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Chamada A sintético"), B = await empresa(c3, "Buffet Chamada B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    type P = typeof gA;

    let dia = 0, tel = 0;
    const bases = new Map([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.UTC(2027, 7, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Chamada Sintética", `55119666${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@chamada.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, "15:00", "19:00");
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% chamada ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("chamada").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data, empresa: e };
      });
    }
    type Festa = Awaited<ReturnType<typeof festaFormal>>;
    /** Remarcação com nova versão assinada vigente; o gatilho da 168 encerra as ofertas ABERTAS como numa remarcação de verdade. */
    async function remarcar(p: Festa, data: string) {
      await emTx(async () => {
        await travaAgendaFixture(c3, p.empresa);
        await c3.query("SELECT 1 FROM contrato_fluxos WHERE contrato_id = $1::uuid FOR UPDATE", [p.contrato]);
        await c3.query("SET LOCAL session_replication_role = replica");
        const n = Number((await c3.query("SELECT max(numero_versao) AS n FROM contrato_versoes WHERE contrato_id = $1::uuid", [p.contrato])).rows[0].n) + 1;
        const snapshot = snapshotDe(p.f, data, "15:00", "19:00");
        await c3.query("UPDATE contrato_versoes SET status = 'SUBSTITUIDA', substituido_em = now() WHERE contrato_id = $1::uuid AND status = 'ASSINADA'", [p.contrato]);
        const v = (await c3.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, $2, 'ASSINADA', $3::jsonb, $4, now(), 1, $5, 'OTP') RETURNING id::text AS id`, [p.contrato, n, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)])).rows[0].id;
        await c3.query("ALTER TABLE contrato_fluxos ENABLE ALWAYS TRIGGER kidmais168_fluxos_remarcacao");
        await c3.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [p.contrato, v]);
        await c3.query("ALTER TABLE contrato_fluxos ENABLE TRIGGER kidmais168_fluxos_remarcacao");
        await c3.query("UPDATE contratos SET versao_atual = $2 WHERE id = $1::uuid", [p.contrato, n]);
        await c3.query("SET LOCAL session_replication_role = origin");
        p.versao = v;
      });
    }
    async function plano(e: string, nome: "PROFISSIONAL" | "PREMIUM", dono: string) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), $2, 'MENSAL', 'teste-175', 9700, 9700, $3) RETURNING id::text AS id`, [e, nome, dono])).rows[0].id;
        await c3.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $2 WHERE id = $1`, [k, cod("pay_")]);
        await c3.query(`INSERT INTO empresa_assinaturas (empresa_id, plano, situacao, ciclo, periodo_atual_fim, teste_inicio, teste_fim, contratacao_atual_id)
          VALUES ($1, $2, 'ATIVA', 'MENSAL', now() + interval '30 days', now() - interval '40 days', now() - interval '10 days', $3)
          ON CONFLICT (empresa_id) DO UPDATE SET plano = EXCLUDED.plano, contratacao_atual_id = EXCLUDED.contratacao_atual_id`, [e, nome, k]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      return planos.planoConfirmado(executor(c3), e);
    }
    assert.equal(await plano(A, "PROFISSIONAL", gA.u), "profissional");
    assert.equal(await plano(B, "PREMIUM", gB.u), "premium");

    // ---------------------------------------------------------------- atalhos pelos serviços reais
    const eqCmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const cmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const ler = (p: Festa, g: P = gA) => naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, g.ctx()));
    const publico = (corpo: R, c = c1) => naTela(c, () => pub.responderConvitePublico(corpo));
    const prestador = async (nome: string, valorPadraoCentavos?: number, g: P = gA) =>
      (await naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome, ...(valorPadraoCentavos !== undefined ? { valorPadraoCentavos } : {}) }, g.ctx()))).prestadorId;
    const novaVaga = async (p: Festa, extra: R = {}, g: P = gA) =>
      (await eqCmd(p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true, ...extra }, g)).vagaId as string;
    /** Espera, pelo relógio do banco (conexão livre c2), o prazo da oferta passar; com antes=true falha se já tinha passado. */
    const prazoPassou = async (ofertaId: string, antes: boolean) => {
      const passou = async () => (await c2.query("SELECT clock_timestamp() >= prazo AS p FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).rows[0].p as boolean;
      if (antes) assert.equal(await passou(), false, "o comando chegou à barreira depois do prazo: aumente a folga do teste");
      while (!(await passou())) await new Promise((ok) => setTimeout(ok, 50));
    };
    const revisaoDa = async (vagaId: string) => Number((await um("SELECT revisao FROM festa_vagas WHERE id = $1::uuid", [vagaId])).revisao);
    /** Grupo de `n` vagas iguais: uma criada e as outras pelo comando novo "mais vagas iguais". */
    async function grupo(p: Festa, n: number, extra: R = {}) {
      const v = await novaVaga(p, extra);
      if (n === 1) return [v];
      const r = await eqCmd(p, { acao: "mais_vagas", vagaId: v, revisao: await revisaoDa(v), quantidade: n - 1, confirmarAvisos: true }) as { criadas: number; vagaIds: string[] };
      assert.equal(r.criadas, n - 1);
      return [v, ...r.vagaIds];
    }
    const chamar = async (p: Festa, vagaId: string, pessoas: string[], g: P = gA, extra: R = {}, c = c1) => {
      const r = await cmd(p, { acao: "chamar_pessoas", vagaId, revisao: await revisaoDa(vagaId), pessoas, prazoMinutos: 120, confirmarAvisos: true, ...extra }, g, c) as unknown as Chamada;
      for (const x of r.convites) if (x.segredo) { assert.match(x.segredo, /^[A-Za-z0-9_-]{43}$/); segredos.push(x.segredo); }
      return r;
    };
    const segredoDe = (r: Chamada, prestadorId: string) => r.convites.find((x) => x.prestadorId === prestadorId)!.segredo!;
    const termosDe = async (segredo: string) => {
      const v = await publico({ acao: "ver", segredo });
      assert.equal(v.situacao, "ABERTA");
      return v.termos as string;
    };
    const aceitar = async (segredo: string, c = c1) => publico({ acao: "aceitar", segredo, termos: await termosDe(segredo) }, c);
    const estado = async (ofertaId: string) => (await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).estado as string;
    const titular = async (vagaId: string) => ((await um("SELECT prestador_id::text AS p FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vagaId])) ?? {}).p as string | undefined;
    const chamadaLida = async (p: Festa, chamadaId: string, g: P = gA) => (await ler(p, g)).chamadas!.find((x) => x.chamadaId === chamadaId)!;

    // ---------------------------------------------------------------- Sem a 175: comandos novos 503, antigos iguais
    if (!com175) {
      await t.test("sem a 175: chamar, reabrir e mais vagas iguais respondem 503 claro; reserva, convite e aceite da F2 seguem funcionando", async () => {
        const p = await festaFormal(A);
        const v1 = await novaVaga(p);
        // Mais vagas iguais também depende da 175 (r2, P2 do Astra): 503 e nenhuma vaga criada.
        await assert.rejects(eqCmd(p, { acao: "mais_vagas", vagaId: v1, revisao: await revisaoDa(v1), quantidade: 2, confirmarAvisos: true }), erro(503, chm.MSG_CHAMADA_INDISPONIVEL));
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vagas WHERE festa_id = $1::uuid", [p.festaId])).n), 1, "nenhuma vaga criada");
        // Com a versão da tela desatualizada, o 503 vem antes do erro de versão (r9, P3 do Astra).
        const rv1 = await revisaoDa(v1);
        await assert.rejects(naTela(c1, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: randomUUID(), acao: "mais_vagas", vagaId: v1,
          revisao: rv1, quantidade: 2, confirmarAvisos: true }, gA.ctx())), erro(503, chm.MSG_CHAMADA_INDISPONIVEL));
        const ana = await prestador("Ana Sem175 Sintética");
        for (const corpo of [
          { acao: "chamar_pessoas", vagaId: v1, revisao: await revisaoDa(v1), pessoas: [ana], confirmarAvisos: true },
          { acao: "reabrir_espera", vagaId: v1, ofertaId: randomUUID(), confirmarAvisos: true },
        ]) await assert.rejects(cmd(p, corpo), erro(503, chm.MSG_CHAMADA_INDISPONIVEL), String(corpo.acao));
        // Mesmo para quem não é da Gestão e para a outra empresa: a resposta é a mesma, sem gravar nada.
        await assert.rejects(cmd(p, { acao: "chamar_pessoas", vagaId: v1, revisao: 1, pessoas: [ana] }, opA), erro(503, chm.MSG_CHAMADA_INDISPONIVEL));
        // F2 igual: reserva aprovada pela Gestão, convite, aceite pelo link.
        const ler1 = await ler(p);
        assert.equal(ler1.chamadaInstalada, false);
        assert.deepEqual(ler1.chamadas, []);
        const lista = (ler1.vagas.find((x) => x.vagaId === v1)!.lista);
        const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId: v1, lista, revisao: await revisaoDa(v1), prestadorId: ana }) as { reservaId: string };
        const lista2 = ((await ler(p)).vagas.find((x) => x.vagaId === v1)!.lista);
        await cmd(p, { acao: "aprovar_reserva", vagaId: v1, lista: lista2, revisao: await revisaoDa(v1), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
        const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a;
        const o = await cmd(p, { acao: "criar_oferta", vagaId: v1, revisao: await revisaoDa(v1), reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: true }) as { ofertaId: string; segredo: string };
        segredos.push(o.segredo);
        assert.deepEqual(await aceitar(o.segredo), { situacao: "ACEITA" });
        assert.equal(await titular(v1), ana);
        assert.equal(await estado(o.ofertaId), "ACEITA");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE festa_id = $1::uuid AND tipo = 'CHAMADA_CRIADA'", [p.festaId])).n), 0);
      });
      return;
    }

    // ---------------------------------------------------------------- Com a 175
    const corrida = async <T, U>(primeira: Client, trecho: RegExp, a: () => Promise<T>, b: (c: Client) => Promise<U>) => {
      const segunda = primeira === c1 ? c2 : c1;
      const pidPrimeira = await pid(primeira), pidSegunda = await pid(segunda);
      barreira = { conexao: primeira, trecho, chegou: adiado(), seguir: adiado() };
      const bar = barreira;
      const pa = naTela(primeira, a);
      pa.catch(() => undefined);
      const semBarreira = pa.then(() => { throw new Error(`a primeira operação terminou sem passar por ${trecho}`); });
      semBarreira.catch(() => undefined);
      let pb: Promise<{ ok: U } | { erro: string }> | null = null;
      try {
        await Promise.race([bar.chegou.p, semBarreira]);
        pb = b(segunda).then((x) => ({ ok: x }), (e: unknown) => ({ erro: `${(e as { status?: number }).status}:${(e as Error).message}` }));
        await esperarBloqueio(c3, pidSegunda, pidPrimeira);
      } finally {
        if (barreira === bar) barreira = null;
        bar.seguir.liberar();
        await Promise.allSettled([pa, ...(pb ? [pb] : [])]);
      }
      return { a: await pa, b: (await pb)! };
    };

    await t.test("critério 2: três convites para duas vagas iguais; os dois primeiros aceites ocupam as duas e o terceiro vê a lista de espera", async () => {
      const p = await festaFormal(A);
      const [v1, v2] = await grupo(p, 2, { valorCentavos: 20000 });
      const ana = await prestador("Ana Chamada Sintética"), bia = await prestador("Bia Chamada Sintética"), caio = await prestador("Caio Chamada Sintético");
      const r = await chamar(p, v1, [ana, bia, caio]);
      assert.equal(r.convites.length, 3);
      // A mensagem do grupo usa o primeiro nome e o link de cada pessoa (segredo só nesta resposta).
      assert.deepEqual(r.convites.map((x) => x.nome).sort(), ["Ana", "Bia", "Caio"]);
      assert.equal(new Set(r.convites.map((x) => x.segredo)).size, 3);
      assert.deepEqual(await aceitar(segredoDe(r, ana)), { situacao: "ACEITA" });
      assert.equal(await titular(v1), ana, "o primeiro aceite ocupa a âncora");
      // O segundo aceite ocupa a outra vaga igual (aceite em vaga diferente da oferta, liberado pela 175).
      assert.deepEqual(await aceitar(segredoDe(r, bia)), { situacao: "ACEITA" });
      assert.equal(await titular(v2), bia);
      const ac = await um("SELECT a.vaga_id::text AS vaga, o.vaga_id::text AS oferta FROM festa_vaga_aceites a JOIN festa_vaga_ofertas o ON o.id = a.oferta_id WHERE a.prestador_id = $1::uuid", [bia]);
      assert.deepEqual(ac, { vaga: v2, oferta: v1 });
      // O terceiro vê que está cheio e, ao aceitar, entra na lista de espera.
      const vista = await publico({ acao: "ver", segredo: segredoDe(r, caio) });
      assert.equal(vista.situacao, "ABERTA");
      assert.equal(vista.cheia, true);
      assert.equal(vista.chamada, true);
      const esp = await publico({ acao: "aceitar", segredo: segredoDe(r, caio), termos: vista.termos });
      assert.equal(esp.situacao, "ESPERA");
      assert.equal(esp.mensagem, pub.MSG_ESPERA);
      const oCaio = r.convites.find((x) => x.prestadorId === caio)!.ofertaId;
      assert.equal(await estado(oCaio), "ESPERA");
      // Ver de novo e repetir o aceite respondem a espera sem gravar outro evento.
      assert.equal((await publico({ acao: "ver", segredo: segredoDe(r, caio) })).situacao, "ESPERA");
      assert.equal((await publico({ acao: "aceitar", segredo: segredoDe(r, caio), termos: vista.termos })).situacao, "ESPERA");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_EM_ESPERA'", [oCaio])).n), 1);
      // Painel: a chamada com as duas vagas ocupadas, a espera em ordem e nenhuma vaga livre (sem aviso).
      const lida = await chamadaLida(p, r.chamadaId);
      assert.deepEqual(lida.vagas.sort(), [v1, v2].sort());
      assert.equal(lida.livres, 0);
      assert.deepEqual(lida.espera.map((x) => x.nome), ["Caio Chamada Sintético"]);
      assert.equal(lida.aviso, null);
      assert.equal(lida.convites.find((x) => x.nome.startsWith("Bia"))!.vagaOcupada, v2);
      // Repetir a chamada com a mesma chave devolve o mesmo resultado, sem segredo e sem convite novo.
      const chave = randomUUID();
      const p2 = await festaFormal(A);
      const [w] = await grupo(p2, 1, { valorCentavos: 20000 });
      const dani = await prestador("Dani Repetição Sintética");
      const corpo = { acao: "chamar_pessoas", chave, vagaId: w, revisao: await revisaoDa(w), pessoas: [dani], prazoMinutos: 120, confirmarAvisos: true };
      const primeira = await cmd(p2, corpo) as unknown as Chamada;
      segredos.push(primeira.convites[0].segredo!);
      const repetida = await cmd(p2, corpo) as unknown as Chamada;
      assert.equal(repetida.repetido, true);
      assert.equal(repetida.chamadaId, primeira.chamadaId);
      assert.equal(repetida.convites[0].segredo, undefined, "a repetição nunca devolve o link");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [w])).n), 1);
      // A mesma pessoa não é chamada duas vezes para a função enquanto o convite dela está vivo.
      await assert.rejects(chamar(p2, w, [dani]), erro(409, /já foi chamada para esta função/));
    });

    await t.test("critério 1: duas pessoas aceitam ao mesmo tempo a última vaga; uma fica, a outra vai para a espera; sem deadlock nas ordens novas", async () => {
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1, { valorCentavos: 15000 });
      const eva = await prestador("Eva Corrida Sintética"), fabio = await prestador("Fábio Corrida Sintético");
      const r = await chamar(p, v, [eva, fabio]);
      const tEva = await termosDe(segredoDe(r, eva)), tFabio = await termosDe(segredoDe(r, fabio));
      const x = await corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: segredoDe(r, eva), termos: tEva }),
        (c) => publico({ acao: "aceitar", segredo: segredoDe(r, fabio), termos: tFabio }, c));
      assert.deepEqual(x.a, { situacao: "ACEITA" });
      assert.ok("ok" in x.b, JSON.stringify(x.b));
      assert.equal((x.b as { ok: R }).ok.situacao, "ESPERA");
      assert.equal(await titular(v), eva);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE vaga_id = $1::uuid", [v])).n), 1);

      // Painel × página: a chamada nova parada depois de travar as vagas; o aceite espera e entra depois (vaga ainda livre).
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const gil = await prestador("Gil Painel Sintético"), hana = await prestador("Hana Painel Sintética");
      const rg = await chamar(q, w, [gil]);
      const tGil = await termosDe(segredoDe(rg, gil));
      const rev = await revisaoDa(w);
      const y = await corrida(c1, /INSERT INTO festa_vaga_ofertas/, () => cv.comandarConvites(q.festaId, { acao: "chamar_pessoas", chave: randomUUID(), versaoId: q.versao, vagaId: w,
        revisao: rev, pessoas: [hana], prazoMinutos: 120, confirmarAvisos: true }, gA.ctx()), (c) => publico({ acao: "aceitar", segredo: segredoDe(rg, gil), termos: tGil }, c));
      const rh = y.a as unknown as Chamada;
      segredos.push(rh.convites[0].segredo!);
      assert.deepEqual((y.b as { ok: R }).ok, { situacao: "ACEITA" });
      assert.equal(await titular(w), gil);
      // E na ordem inversa: o aceite parado com as vagas travadas; a chamada espera e então encontra o grupo cheio.
      const s = await festaFormal(A);
      const [z] = await grupo(s, 1, { valorCentavos: 15000 });
      const ivo = await prestador("Ivo Página Sintético"), jade = await prestador("Jade Página Sintética");
      const ri = await chamar(s, z, [ivo]);
      const tIvo = await termosDe(segredoDe(ri, ivo));
      const revZ = await revisaoDa(z);
      const w2 = await corrida(c1, /INSERT INTO festa_vaga_aceites/, () => pub.responderConvitePublico({ acao: "aceitar", segredo: segredoDe(ri, ivo), termos: tIvo }),
        (c) => naTela(c, () => cv.comandarConvites(s.festaId, { acao: "chamar_pessoas", chave: randomUUID(), versaoId: s.versao, vagaId: z, revisao: revZ, pessoas: [jade], prazoMinutos: 120, confirmarAvisos: true }, gA.ctx())));
      assert.deepEqual(w2.a, { situacao: "ACEITA" });
      assert.ok("erro" in w2.b, "a chamada viu o grupo cheio");
      assert.match((w2.b as { erro: string }).erro, /^409:|Esta vaga|Todas as vagas|tela/);
      assert.ok(!/deadlock/i.test(log.join("\n")), "nenhum deadlock");
    });

    await t.test("critério 3: quem não é da Gestão chama sem ver nem mandar valor; valor padrão na ordem decidida; histórico pelo valor padrão", async () => {
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1);
      const kim = await prestador("Kim Padrão Sintética", 16000), leo = await prestador("Leo Sem Valor Sintético");
      // Sem valor na vaga nem no cadastro de alguém: só a Gestão pode chamar, mandando o valor da função.
      await assert.rejects(chamar(p, v, [kim, leo], opA), erro(403, chm.MSG_PECA_GESTAO_VALOR));
      await assert.rejects(chamar(p, v, [kim, leo], opA, { valorCentavos: 15000 }), erro(403, eq.MSG_SO_GESTAO_VALOR));
      await assert.rejects(chamar(p, v, [leo]), erro(409, chm.MSG_INFORME_VALOR));
      // Operador chama quem tem valor no cadastro: valor gravado = o do profissional; evento APROVACAO_PELO_PADRAO.
      const r = await chamar(p, v, [kim], opA);
      const oKim = r.convites[0].ofertaId;
      const linha = await um(`SELECT o.valor_centavos::int AS oferta, r.valor_centavos::int AS reserva, r.compensacao_centavos AS comp, r.aprovada_por::text AS por
        FROM festa_vaga_ofertas o JOIN festa_vaga_reservas r ON r.id = o.reserva_id WHERE o.id = $1::uuid`, [oKim]);
      assert.deepEqual(linha, { oferta: 16000, reserva: 16000, comp: null, por: opA.u });
      const ev = await um("SELECT dados->>'origemValor' AS origem FROM festa_equipe_convite_eventos WHERE reserva_id = (SELECT reserva_id FROM festa_vaga_ofertas WHERE id = $1::uuid) AND tipo = 'APROVACAO_PELO_PADRAO'", [oKim]);
      assert.deepEqual(ev, { origem: "PROFISSIONAL" });
      // A leitura do operador não mostra valor nenhum (nem na chamada nem nos eventos); a da Gestão mostra.
      const doOp = await ler(p, opA);
      assert.ok(!/valorCentavos|"valor"/.test(JSON.stringify(doOp.chamadas)), "chamada sem valor para o operador");
      assert.ok(doOp.eventos.filter((e) => e.tipo === "APROVACAO_PELO_PADRAO").every((e) => !e.valores), "evento sem valor para o operador");
      assert.ok(doOp.eventos.some((e) => e.tipo === "APROVACAO_PELO_PADRAO"), "o histórico marca a aprovação pelo valor padrão");
      assert.equal((await chamadaLida(p, r.chamadaId)).convites[0].valorCentavos, 16000);
      // A Gestão manda o valor da função para quem não tem valor: evento de aprovação normal, origem GESTAO.
      const rl = await chamar(p, v, [leo], gA, { valorCentavos: 14000 });
      assert.equal((await um("SELECT valor_centavos::int AS v FROM festa_vaga_ofertas WHERE id = $1::uuid", [rl.convites[0].ofertaId])).v, 14000);
      assert.equal((await um("SELECT dados->>'origemValor' AS o FROM festa_equipe_convite_eventos WHERE prestador_id = $1::uuid AND tipo = 'RESERVA_APROVADA'", [leo])).o, "GESTAO");
      // Com valor na vaga, ele vence o do cadastro.
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 21000 });
      const rq = await chamar(q, w, [kim], opA);
      assert.equal((await um("SELECT valor_centavos::int AS v FROM festa_vaga_ofertas WHERE id = $1::uuid", [rq.convites[0].ofertaId])).v, 21000);
      assert.equal((await um("SELECT dados->>'origemValor' AS o FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid AND tipo = 'APROVACAO_PELO_PADRAO'", [w])).o, "VAGA");
    });

    await t.test("critério 4: empresa A não toca festa, vaga, oferta nem profissional da empresa B (404 igual a inexistente)", async () => {
      const pA = await festaFormal(A), pB = await festaFormal(B);
      const [vA] = await grupo(pA, 1, { valorCentavos: 15000 });
      const vB = await novaVaga(pB, { valorCentavos: 15000 }, gB);
      const mara = await prestador("Mara A Sintética"), nina = await prestador("Nina B Sintética", 15000, gB);
      // Festa da B pela Gestão da A, e a festa inexistente: mesma resposta.
      await assert.rejects(cmd(pB, { acao: "chamar_pessoas", vagaId: vB, revisao: await revisaoDa(vB), pessoas: [mara], confirmarAvisos: true }), erro(404, /Festa não encontrada/));
      await assert.rejects(naTela(c1, () => cv.comandarConvites(randomUUID(), { acao: "chamar_pessoas", chave: randomUUID(), versaoId: pA.versao, vagaId: vA, revisao: 1, pessoas: [mara] }, gA.ctx())), erro(404, /Festa não encontrada/));
      // Vaga da B na festa da A e profissional da B na chamada da A.
      await assert.rejects(cmd(pA, { acao: "chamar_pessoas", vagaId: vB, revisao: await revisaoDa(vB), pessoas: [mara], confirmarAvisos: true }), erro(404, /Vaga não encontrada/));
      await assert.rejects(cmd(pA, { acao: "chamar_pessoas", vagaId: randomUUID(), revisao: 1, pessoas: [mara], confirmarAvisos: true }), erro(404, /Vaga não encontrada/));
      await assert.rejects(chamar(pA, vA, [nina]), erro(404, /Profissional não encontrado/));
      // Oferta de chamada da B reaberta pela A, e leitura da festa da B.
      const rB = await naTela(c1, () => cv.comandarConvites(pB.festaId, { acao: "chamar_pessoas", chave: randomUUID(), versaoId: pB.versao, vagaId: vB, revisao: 1, pessoas: [nina], prazoMinutos: 120, confirmarAvisos: true }, gB.ctx())) as unknown as Chamada;
      segredos.push(rB.convites[0].segredo!);
      await assert.rejects(cmd(pA, { acao: "reabrir_espera", vagaId: vA, ofertaId: rB.convites[0].ofertaId, confirmarAvisos: true }), erro(404));
      await assert.rejects(ler(pB), erro(404, /Festa não encontrada/));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid", [vA])).n), 0, "nada gravado na A");
      assert.equal(await estado(rB.convites[0].ofertaId), "ABERTA", "nada mudou na B");
    });

    await t.test("desistência: abre a vaga, o painel mostra a primeira da espera (aviso neutro); reabrir manda convite novo e o aceite ocupa a vaga", async () => {
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1, { valorCentavos: 15000 });
      const olga = await prestador("Olga Desiste Sintética"), pedro = await prestador("Pedro Espera Sintético");
      const r = await chamar(p, v, [olga, pedro]);
      assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
      assert.equal((await aceitar(segredoDe(r, pedro))).situacao, "ESPERA");
      const oPedro = r.convites.find((x) => x.prestadorId === pedro)!.ofertaId;
      // Olga desiste (a Gestão tira a titular): a vaga abre e o painel avisa.
      await eqCmd(p, { acao: "remover_titular", vagaId: v, revisao: await revisaoDa(v), motivo: "Desistiu (sintético)" });
      assert.equal(await estado(oPedro), "ESPERA", "tirar a titular não mexe na espera");
      const lida = await chamadaLida(p, r.chamadaId);
      assert.equal(lida.livres, 1);
      assert.equal(lida.aviso, "Abriu uma vaga. Primeira da espera: Pedro", "aviso neutro, sem dizer quem desistiu (r3, P2 do Astra)");
      assert.deepEqual(lida.primeiraDaEspera, { ofertaId: oPedro, nome: "Pedro Espera Sintético" });
      assert.equal(lida.espera[0].podeReabrir, true);
      // Reabrir: a espera vira REVOGADA ("Convite reaberto") e nasce um convite novo, com link novo.
      const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: oPedro, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
      segredos.push(re.segredo);
      assert.match(re.segredo, /^[A-Za-z0-9_-]{43}$/);
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oPedro]), { estado: "REVOGADA", motivo_fim: chm.MOTIVO_REABERTO });
      assert.deepEqual((await publico({ acao: "ver", segredo: segredoDe(r, pedro) })), pub.CONVITE_ENCERRADO, "o link antigo não vale mais");
      const vista = await publico({ acao: "ver", segredo: re.segredo });
      assert.equal(vista.reaberto, true);
      assert.equal(vista.cheia, false);
      assert.deepEqual(await publico({ acao: "aceitar", segredo: re.segredo, termos: vista.termos }), { situacao: "ACEITA" });
      assert.equal(await titular(v), pedro);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid AND tipo = 'ESPERA_REABERTA'", [v])).n), 1);
      // Motivo que não fala em desistir: o aviso é só "Abriu uma vaga." (r2, P2 do Astra).
      const d = await festaFormal(A);
      const [dv] = await grupo(d, 1, { valorCentavos: 15000 });
      const dani = await prestador("Dani Troca Sintética"), edu = await prestador("Edu Espera Sintético");
      const rd = await chamar(d, dv, [dani, edu]);
      await aceitar(segredoDe(rd, dani));
      assert.equal((await aceitar(segredoDe(rd, edu))).situacao, "ESPERA");
      await eqCmd(d, { acao: "remover_titular", vagaId: dv, revisao: await revisaoDa(dv), motivo: "Troca de escala (sintético)" });
      assert.equal((await chamadaLida(d, rd.chamadaId)).aviso, "Abriu uma vaga. Primeira da espera: Edu");

      // Sair da lista de espera pelo link: RECUSADA, motivo próprio.
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const quel = await prestador("Quel Fica Sintética"), rui = await prestador("Rui Sai Sintético");
      const rq = await chamar(q, w, [quel, rui]);
      await aceitar(segredoDe(rq, quel));
      const espera = await aceitar(segredoDe(rq, rui));
      assert.equal(espera.situacao, "ESPERA");
      assert.deepEqual(await publico({ acao: "recusar", segredo: segredoDe(rq, rui), termos: espera.termos }), { situacao: "RECUSADA", saiuDaEspera: true });
      // Abrir o link de novo depois de sair: a página continua dizendo que saiu da lista (r4, P3 da Fable).
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rq, rui) }), { situacao: "RECUSADA", saiuDaEspera: true });
      assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE prestador_id = $1::uuid", [rui])).motivo_fim, "Saiu da lista de espera");
    });

    await t.test("critério 6: remarcação, cancelamento, inativação e prazo vencido encerram os convites, inclusive os em espera", async () => {
      // Cancelamento: a espera e o convite aberto saem juntos.
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1, { valorCentavos: 15000 });
      const sara = await prestador("Sara Cancela Sintética"), teo = await prestador("Teo Cancela Sintético"), uma = await prestador("Uma Cancela Sintética");
      const r = await chamar(p, v, [sara, teo, uma]);
      await aceitar(segredoDe(r, sara));
      assert.equal((await aceitar(segredoDe(r, teo))).situacao, "ESPERA");
      const revFesta = Number((await um("SELECT revisao FROM festas WHERE id = $1::uuid", [p.festaId])).revisao);
      await naTela(c1, () => festas.comandarFesta(p.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: revFesta, versaoId: p.versao, motivo: "Família desistiu (sintético)" }, gA.ctx()));
      for (const pr of [teo, uma]) assert.equal(await estado(r.convites.find((x) => x.prestadorId === pr)!.ofertaId), "REVOGADA", "cancelamento encerra espera e aberto");

      // Inativação do profissional que está na espera.
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const vera = await prestador("Vera Fica Sintética"), wes = await prestador("Wes Inativo Sintético");
      const rq = await chamar(q, w, [vera, wes]);
      await aceitar(segredoDe(rq, vera));
      assert.equal((await aceitar(segredoDe(rq, wes))).situacao, "ESPERA");
      const revWes = Number((await um("SELECT revisao FROM prestadores WHERE id = $1::uuid", [wes])).revisao);
      await naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: wes, revisao: revWes, tipo: "PESSOA", nome: "Wes Inativo Sintético", funcoes: [], ativo: false }, gA.ctx()));
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE prestador_id = $1::uuid", [wes]), { estado: "REVOGADA", motivo_fim: "O profissional foi inativado." });

      // Prazo: o convite aberto vence e a espera também (r2, P2 do Astra), com evento.
      const s = await festaFormal(A);
      const [z] = await grupo(s, 1, { valorCentavos: 15000 });
      const xavi = await prestador("Xavi Fica Sintético"), yara = await prestador("Yara Espera Sintética"), zeca = await prestador("Zeca Vence Sintético");
      const rs = await chamar(s, z, [xavi, yara, zeca]);
      await aceitar(segredoDe(rs, xavi));
      assert.equal((await aceitar(segredoDe(rs, yara))).situacao, "ESPERA");
      await c3.query(`UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second'
        WHERE chamada_id = $1::uuid AND prestador_id = ANY($2::uuid[])`, [rs.chamadaId, [yara, zeca]]);
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rs, zeca) }), pub.CONVITE_ENCERRADO);
      const lidaS = await chamadaLida(s, rs.chamadaId);
      assert.equal(lidaS.convites.find((x) => x.nome.startsWith("Zeca"))!.estado, "VENCIDA");
      assert.equal(lidaS.convites.find((x) => x.nome.startsWith("Yara"))!.estado, "VENCIDA", "a leitura já mostra a espera vencida");
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rs, yara) }), pub.CONVITE_ENCERRADO);
      const oYara = rs.convites.find((x) => x.prestadorId === yara)!.ofertaId;
      assert.equal(await estado(oYara), "VENCIDA");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oYara])).n), 1);

      // Remarcação: o gatilho da 168 (trocado pela 175) encerra o aberto e a espera na mesma transação; voltar à data antiga
      // não traz a espera de volta (r2, P2 do Astra).
      const m = await festaFormal(A);
      const [mv] = await grupo(m, 1, { valorCentavos: 15000 });
      const alice = await prestador("Alice Fica Sintética"), bruno = await prestador("Bruno Espera Sintético"), cris = await prestador("Cris Aberta Sintética");
      const rm = await chamar(m, mv, [alice, bruno, cris]);
      await aceitar(segredoDe(rm, alice));
      assert.equal((await aceitar(segredoDe(rm, bruno))).situacao, "ESPERA");
      await eqCmd(m, { acao: "remover_titular", vagaId: mv, revisao: await revisaoDa(mv), motivo: "Desistiu (sintético)" });
      const dataOriginal = m.data;
      await remarcar(m, dataUnica());
      const oBruno = rm.convites.find((x) => x.prestadorId === bruno)!.ofertaId, oCris = rm.convites.find((x) => x.prestadorId === cris)!.ofertaId;
      assert.notEqual(await estado(oCris), "ABERTA", "remarcação encerra o convite aberto");
      assert.equal(await estado(oBruno), "REVOGADA", "remarcação encerra a espera");
      await remarcar(m, dataOriginal);
      assert.equal(await estado(oBruno), "REVOGADA", "voltar à data antiga não traz a espera de volta");
      const lidaM = await chamadaLida(m, rm.chamadaId);
      assert.equal(lidaM.primeiraDaEspera, null, "espera de festa remarcada não é primeira da espera");
      assert.equal(lidaM.aviso, null);
      assert.deepEqual(lidaM.espera, [], "a espera encerrada pela remarcação sai da fila");
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rm, bruno) }), pub.CONVITE_ENCERRADO, "a página não mostra espera de festa remarcada");
      await assert.rejects(cmd(m, { acao: "reabrir_espera", vagaId: mv, ofertaId: oBruno, prazoMinutos: 120, confirmarAvisos: true }), erro(409, chm.MSG_FORA_DA_ESPERA));
      assert.equal(await estado(oBruno), "REVOGADA");
    });

    await t.test("fila do grupo: só a primeira elegível reabre; aprovação nova, reserva removida e convite individual tratam a espera", async () => {
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1, { valorCentavos: 15000 });
      const fabi = await prestador("Fabi Fica Sintética"), gil = await prestador("Gil Primeiro Sintético"), hana = await prestador("Hana Segunda Sintética");
      const revAntes = await revisaoDa(v);
      const r1 = await chamar(p, v, [fabi, gil]);
      assert.equal(await revisaoDa(v), revAntes, "chamar não muda a revisão da vaga");
      // Outra chamada do mesmo grupo antes de a vaga encher: a fila é do grupo, na ordem do aceite.
      const r2 = await chamar(p, v, [hana]);
      await aceitar(segredoDe(r1, fabi));
      assert.equal((await aceitar(segredoDe(r1, gil))).situacao, "ESPERA");
      assert.equal((await aceitar(segredoDe(r2, hana))).situacao, "ESPERA");
      await eqCmd(p, { acao: "remover_titular", vagaId: v, revisao: await revisaoDa(v), motivo: "Desistiu (sintético)" });
      const oGil = r1.convites.find((x) => x.prestadorId === gil)!.ofertaId, oHana = r2.convites[0].ofertaId;
      const l2 = await chamadaLida(p, r2.chamadaId);
      assert.equal(l2.espera[0].podeReabrir, false, "a segunda da fila não pode ser reaberta");
      assert.equal((await chamadaLida(p, r1.chamadaId)).espera[0].podeReabrir, true);
      await assert.rejects(cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: oHana, prazoMinutos: 120, confirmarAvisos: true }), erro(409, chm.MSG_NAO_E_A_PRIMEIRA));
      assert.equal(await estado(oHana), "ESPERA");
      // Na espera desta vaga: convite individual da F2 recusado, com o caminho certo.
      const reservaGil = (await um("SELECT reserva_id::text AS r, (SELECT aprovacao_id::text FROM festa_vaga_reservas WHERE id = o.reserva_id) AS a FROM festa_vaga_ofertas o WHERE id = $1::uuid", [oGil]));
      await assert.rejects(cmd(p, { acao: "criar_oferta", vagaId: v, revisao: await revisaoDa(v), reservaId: reservaGil.r, aprovacao: reservaGil.a, prazoMinutos: 120, confirmarAvisos: true }), erro(409, cv.MSG_ESTA_NA_ESPERA));
      // Aprovação nova com outros termos encerra a espera da reserva (não volta com os termos antigos).
      const lista = (await ler(p)).vagas.find((x) => x.vagaId === v)!.lista;
      await cmd(p, { acao: "aprovar_reserva", vagaId: v, lista, revisao: await revisaoDa(v), reservaId: reservaGil.r, valorCentavos: 19000, compensacaoCentavos: 0 });
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oGil]), { estado: "REVOGADA", motivo_fim: cv.MOTIVO_NOVA_APROVACAO });
      // Agora a Hana é a primeira: reabre, e o convite individual de outra pessoa na âncora segue valendo (a revisão não mudou).
      assert.equal((await chamadaLida(p, r2.chamadaId)).espera[0].podeReabrir, true);
      const revReabrir = await revisaoDa(v);
      const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: oHana, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string };
      segredos.push(re.segredo);
      assert.equal(await revisaoDa(v), revReabrir, "reabrir não muda a revisão da vaga");
      // Reserva removida: a espera dela sai junto, com evento.
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const ivo = await prestador("Ivo Fica Sintético"), jade = await prestador("Jade Sai Sintética");
      const rq = await chamar(q, w, [ivo, jade]);
      await aceitar(segredoDe(rq, ivo));
      assert.equal((await aceitar(segredoDe(rq, jade))).situacao, "ESPERA");
      const oJade = rq.convites.find((x) => x.prestadorId === jade)!.ofertaId;
      const resJade = (await um("SELECT reserva_id::text AS r FROM festa_vaga_ofertas WHERE id = $1::uuid", [oJade])).r;
      const listaQ = (await ler(q)).vagas.find((x) => x.vagaId === w)!.lista;
      await cmd(q, { acao: "remover_reserva", vagaId: w, lista: listaQ, revisao: await revisaoDa(w), reservaId: resJade });
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oJade]), { estado: "REVOGADA", motivo_fim: cv.MOTIVO_RESERVA_REMOVIDA });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [oJade])).n), 1);
    });

    /** Convite individual da F2 (reserva aprovada pela Gestão e oferta), pelos comandos reais. */
    async function ofertaIndividual(p: Festa, vagaId: string, prestadorId: string) {
      const lista = (await ler(p)).vagas.find((x) => x.vagaId === vagaId)!.lista;
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, lista, revisao: await revisaoDa(vagaId), prestadorId }) as { reservaId: string };
      const lista2 = (await ler(p)).vagas.find((x) => x.vagaId === vagaId)!.lista;
      await cmd(p, { acao: "aprovar_reserva", vagaId, lista: lista2, revisao: await revisaoDa(vagaId), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a;
      const o = await cmd(p, { acao: "criar_oferta", vagaId, revisao: await revisaoDa(vagaId), reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: true }) as { ofertaId: string; segredo: string };
      segredos.push(o.segredo);
      return { ...o, reservaId, aprovacao };
    }

    await t.test("r11: vaga guardada para a reaberta não impede recusar o convite individual", async () => {
      const p = await festaFormal(A);
      const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
      const ari = await prestador("Ari Fica R11 Sintética"), bru = await prestador("Bru Sai R11 Sintético"), cel = await prestador("Cel Espera R11 Sintética");
      const dora = await prestador("Dora Individual R11 Sintética");
      const r = await chamar(p, v, [ari, bru, cel]);
      assert.deepEqual(await aceitar(segredoDe(r, ari)), { situacao: "ACEITA" });
      assert.deepEqual(await aceitar(segredoDe(r, bru)), { situacao: "ACEITA" });
      assert.equal((await aceitar(segredoDe(r, cel))).situacao, "ESPERA");
      await eqCmd(p, { acao: "remover_titular", vagaId: v2, revisao: await revisaoDa(v2), motivo: "Desistiu (sintético)" });
      // Dora recebe e abre o convite individual na vaga livre; depois a espera é reaberta e a vaga fica guardada para a Cel.
      const ind = await ofertaIndividual(p, v2, dora);
      const vista = await publico({ acao: "ver", segredo: ind.segredo });
      assert.equal(vista.situacao, "ABERTA");
      const oCel = r.convites.find((x) => x.prestadorId === cel)!.ofertaId;
      const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: oCel, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string };
      segredos.push(re.segredo);
      // Aceitar continua barrado pela guarda; recusar vale e fica gravado com evento.
      assert.deepEqual(await publico({ acao: "aceitar", segredo: ind.segredo, termos: vista.termos }), pub.VAGA_PREENCHIDA);
      assert.equal(await estado(ind.ofertaId), "ABERTA");
      assert.deepEqual(await publico({ acao: "recusar", segredo: ind.segredo, termos: vista.termos }), { situacao: "RECUSADA" });
      assert.equal(await estado(ind.ofertaId), "RECUSADA");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_RECUSADA'", [ind.ofertaId])).n), 1);
      // A reabertura vence: o convite recusado não volta a valer.
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oCel]);
      assert.notEqual((await publico({ acao: "ver", segredo: ind.segredo })).situacao, "ABERTA");
      assert.equal(await estado(ind.ofertaId), "RECUSADA");
    });

    await t.test("r4: vaga ocupada pela chamada revoga o convite individual; reaberta não é reaberta de novo; prazo, fila e recibo", async () => {
      // Convite individual numa vaga do grupo e chamada no mesmo grupo: quem aceita a chamada e ocupa essa vaga revoga o individual.
      const p = await festaFormal(A);
      const [v1, v2] = await grupo(p, 2, { valorCentavos: 15000 });
      const xena = await prestador("Xena Individual Sintética"), ana = await prestador("Ana Chamada Sintética"), bia = await prestador("Bia Chamada Sintética");
      const ind = await ofertaIndividual(p, v2, xena);
      const r = await chamar(p, v1, [ana, bia]);
      assert.equal((await aceitar(segredoDe(r, ana))).situacao, "ACEITA");
      assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ACEITA");
      assert.deepEqual(new Set([await titular(v1), await titular(v2)]), new Set([ana, bia]));
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [ind.ofertaId]), { estado: "REVOGADA", motivo_fim: pub.MOTIVO_VAGA_OCUPADA_PELA_CHAMADA });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA' AND origem = 'SISTEMA'", [ind.ofertaId])).n), 1);
      assert.equal((await publico({ acao: "ver", segredo: ind.segredo })).situacao, "INDISPONIVEL", "o link individual não vale mais (a página diz que a vaga foi preenchida)");
      // Quem ocupou a vaga do individual sai: um convite individual novo para a mesma reserva funciona.
      await eqCmd(p, { acao: "remover_titular", vagaId: v2, revisao: await revisaoDa(v2), motivo: "Troca (sintético)" });
      const nova = await cmd(p, { acao: "criar_oferta", vagaId: v2, revisao: await revisaoDa(v2), reservaId: ind.reservaId, aprovacao: ind.aprovacao, prazoMinutos: 120, confirmarAvisos: true }) as { ofertaId: string; segredo: string };
      segredos.push(nova.segredo);
      assert.equal(await estado(nova.ofertaId), "ABERTA");

      // Painel: com um convite de chamada aberto na vaga, quem foi chamado conta como convidado e não há próxima a indicar.
      const pp = await festaFormal(A);
      const [pv] = await grupo(pp, 1, { valorCentavos: 15000 });
      const caio = await prestador("Caio Chamado Sintético");
      await chamar(pp, pv, [caio]);
      const vagaLida = (await ler(pp)).vagas.find((x) => x.vagaId === pv)! as unknown as R & { proxima: unknown; reservas?: Array<{ prestadorId: string; jaConvidado: boolean }> };
      assert.equal(vagaLida.proxima, null, "sem próxima enquanto o convite da chamada está aberto");
      for (const x of vagaLida.reservas ?? []) if (x.prestadorId === caio) assert.equal(x.jaConvidado, true);

      // Duas reaberturas seguidas para uma vaga só: a segunda espera a resposta da primeira.
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const olga = await prestador("Olga Fica Sintética"), pedro = await prestador("Pedro Reaberto Sintético"), quim = await prestador("Quim Aguarda Sintético");
      const rq = await chamar(q, w, [olga, pedro, quim]);
      await aceitar(segredoDe(rq, olga));
      assert.equal((await aceitar(segredoDe(rq, pedro))).situacao, "ESPERA");
      assert.equal((await aceitar(segredoDe(rq, quim))).situacao, "ESPERA");
      await eqCmd(q, { acao: "remover_titular", vagaId: w, revisao: await revisaoDa(w), motivo: "Desistiu (sintético)" });
      const oPedro = rq.convites.find((x) => x.prestadorId === pedro)!.ofertaId, oQuim = rq.convites.find((x) => x.prestadorId === quim)!.ofertaId;
      const re = await cmd(q, { acao: "reabrir_espera", vagaId: w, ofertaId: oPedro, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string };
      segredos.push(re.segredo);
      const lidaQ = await chamadaLida(q, rq.chamadaId);
      assert.equal(lidaQ.aguardandoResposta, 1);
      assert.equal(lidaQ.aviso, null, "sem aviso de vaga aberta enquanto a reaberta aguarda resposta");
      assert.equal(lidaQ.espera[0].podeReabrir, false);
      await assert.rejects(cmd(q, { acao: "reabrir_espera", vagaId: w, ofertaId: oQuim, prazoMinutos: 120, confirmarAvisos: true }), erro(409, chm.MSG_REABERTA_AGUARDANDO));
      assert.equal(await estado(oQuim), "ESPERA");

      // Reabrir como primeiro acesso depois do prazo: VENCIDA gravada, um só evento, sem link e sem erro.
      const s = await festaFormal(A);
      const [sv] = await grupo(s, 1, { valorCentavos: 15000 });
      const rita = await prestador("Rita Fica Sintética"), saulo = await prestador("Saulo Vence Sintético");
      const rs = await chamar(s, sv, [rita, saulo]);
      await aceitar(segredoDe(rs, rita));
      assert.equal((await aceitar(segredoDe(rs, saulo))).situacao, "ESPERA");
      await eqCmd(s, { acao: "remover_titular", vagaId: sv, revisao: await revisaoDa(sv), motivo: "Desistiu (sintético)" });
      const oSaulo = rs.convites.find((x) => x.prestadorId === saulo)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oSaulo]);
      const venc = await cmd(s, { acao: "reabrir_espera", vagaId: sv, ofertaId: oSaulo, prazoMinutos: 120, confirmarAvisos: true }) as R;
      assert.equal(venc.encerrada, true);
      assert.equal(venc.segredo, undefined);
      assert.equal(await estado(oSaulo), "VENCIDA");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oSaulo])).n), 1);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid AND tipo = 'ESPERA_REABERTA'", [sv])).n), 0);

      // Revogar uma espera já vencida registra VENCIDA, não REVOGADA.
      const u = await festaFormal(A);
      const [uv] = await grupo(u, 1, { valorCentavos: 15000 });
      const tais = await prestador("Tais Fica Sintética"), ugo = await prestador("Ugo Vencido Sintético");
      const ru = await chamar(u, uv, [tais, ugo]);
      await aceitar(segredoDe(ru, tais));
      assert.equal((await aceitar(segredoDe(ru, ugo))).situacao, "ESPERA");
      const oUgo = ru.convites.find((x) => x.prestadorId === ugo)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oUgo]);
      await cmd(u, { acao: "revogar_oferta", vagaId: uv, ofertaId: oUgo, motivo: "Tirar da espera (sintético)" });
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oUgo]), { estado: "VENCIDA", motivo_fim: "Prazo encerrado" });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [oUgo])).n), 0);

      // Fila pela ordem em microssegundos; empate pelo id.
      const a1 = "ffffffff-0000-4000-8000-000000000001", a2 = "00000000-0000-4000-8000-000000000002";
      assert.deepEqual(chm.ordemDaFila([{ id: a2, ordem_us: "1700000000000002" }, { id: a1, ordem_us: "1700000000000001" }]).map((x) => x.id), [a1, a2]);
      assert.deepEqual(chm.ordemDaFila([{ id: a1, ordem_us: "1700000000000001" }, { id: a2, ordem_us: "1700000000000001" }]).map((x) => x.id), [a2, a1]);

      // Recibo da chamada só com ids (cabe no limite); a repetição devolve os primeiros nomes, sem segredo.
      const k = await festaFormal(A);
      const [kv] = await grupo(k, 1, { valorCentavos: 15000 });
      const nomeLongo = "Valentina " + "Sobrenome ".repeat(10) + "Sintética";
      const pessoasK = [await prestador(nomeLongo), await prestador("Wagner Recibo Sintético")];
      const corpo = { chave: randomUUID(), versaoId: k.versao, acao: "chamar_pessoas", vagaId: kv, revisao: await revisaoDa(kv), pessoas: pessoasK, prazoMinutos: 120, confirmarAvisos: true };
      const primeira = await naTela(c1, () => cv.comandarConvites(k.festaId, corpo, gA.ctx())) as unknown as Chamada;
      for (const x of primeira.convites) segredos.push(x.segredo!);
      const recibo = (await um("SELECT dados FROM festa_equipe_convite_eventos WHERE festa_id = $1::uuid AND tipo = 'CHAMADA_CRIADA'", [k.festaId])).dados as { resultado: { convites: R[] } };
      assert.ok(recibo.resultado.convites.every((x) => !("nome" in x) && !("segredo" in x)), "recibo sem nomes nem segredos");
      const repetida = await naTela(c1, () => cv.comandarConvites(k.festaId, corpo, gA.ctx())) as unknown as Chamada;
      assert.equal(repetida.repetido, true);
      assert.deepEqual(repetida.convites.map((x) => x.nome).sort(), ["Valentina", "Wagner"]);
      assert.ok(repetida.convites.every((x) => !x.segredo));
    });

    await t.test("critério 7: exportação e mapa de dados classificam a coluna nova", async () => {
      const col = await um("SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'festa_vaga_ofertas' AND column_name = 'chamada_id'");
      // O mapa da guarda cobre texto, binário, JSON, enum e IP; uuid fica fora por regra (vínculo por id, sem texto pessoal).
      assert.deepEqual(col, { data_type: "uuid" });
      const tipos = (exigirCjs(resolve(raiz, "lib/guarda/mapa-dados.ts")) as { TIPOS_CONFERIDOS: { escalares: string[] } }).TIPOS_CONFERIDOS;
      assert.ok(!tipos.escalares.includes("uuid"));
      const retrato = JSON.parse(readFileSync(resolve(raiz, "lib/exportacao/colunas-esperadas-175.json"), "utf8")) as unknown;
      assert.ok(JSON.stringify(retrato).includes("\"chamada_id\""), "o retrato da exportação da 175 tem a coluna nova");
      // O estado novo cabe no CHECK da 175.
      assert.ok((await um("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'public.festa_vaga_ofertas'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%ESPERA%'"))?.d);
    });

    await t.test("r5: reabertura guarda a vaga; aceites cruzados entre festas sem deadlock; prazo no reabrir e na saída da espera; designação direta", async () => {
      // Com convite de chamada aberto e sem titular, o painel diz para acompanhar a chamada (r4, P2 do Astra).
      const pc = await festaFormal(A);
      const [vc] = await grupo(pc, 1, { valorCentavos: 15000 });
      await chamar(pc, vc, [await prestador("Cris Chamada Aberta Sintética")]);
      assert.equal((await ler(pc)).vagas.find((x) => x.vagaId === vc)!.oQueFazer, "Chamada em andamento: acompanhe as respostas na chamada desta função.");

      // Vaga guardada para a reaberta (regra aprovada por Felipe em 22/12/2026): link antigo da chamada vai para a espera, atrás dela,
      // e o convite individual em outra vaga do mesmo grupo vê "Esta vaga já foi preenchida".
      const p = await festaFormal(A);
      const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
      const olga = await prestador("Olga Fica Sintética"), pia = await prestador("Pia Sai Sintética"), bia = await prestador("Bia Reaberta Sintética"), caio = await prestador("Caio Link Antigo Sintético");
      const r = await chamar(p, v, [olga, pia, bia, caio]);
      assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
      assert.deepEqual(await aceitar(segredoDe(r, pia)), { situacao: "ACEITA" });
      assert.equal(await titular(v2), pia);
      assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
      const tCaio = await termosDe(segredoDe(r, caio));
      await eqCmd(p, { acao: "remover_titular", vagaId: v2, revisao: await revisaoDa(v2), motivo: "Desistiu (sintético)" });
      const oBia = r.convites.find((x) => x.prestadorId === bia)!.ofertaId;
      const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: oBia, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
      segredos.push(re.segredo);
      const aceiteCaio = await publico({ acao: "aceitar", segredo: segredoDe(r, caio), termos: tCaio });
      assert.equal(aceiteCaio.situacao, "ESPERA", "a vaga está guardada para a reaberta");
      assert.equal(await titular(v2), undefined);
      // Convite individual na vaga guardada (r6, P2 do Astra): recusado na criação, sem oferta nem segredo; o painel não indica
      // próxima reserva nessa vaga e diz para acompanhar a chamada; sem "Abriu uma vaga" nem botão de reabrir para o Caio.
      const xena = await prestador("Xena Individual R5 Sintética");
      const antesX = Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE prestador_id = $1::uuid", [xena])).n);
      await assert.rejects(ofertaIndividual(p, v2, xena), erro(409, chm.MSG_REABERTA_AGUARDANDO));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE prestador_id = $1::uuid", [xena])).n), antesX);
      const lidaG = await ler(p);
      const vg2 = lidaG.vagas.find((x) => x.vagaId === v2)!;
      assert.equal(vg2.proxima, null);
      assert.equal(vg2.oQueFazer, "Chamada em andamento: acompanhe as respostas na chamada desta função.");
      const chG = lidaG.chamadas!.find((x) => x.chamadaId === r.chamadaId)!;
      assert.equal(chG.aviso, null);
      assert.ok(chG.espera.every((x) => !x.podeReabrir));
      // Reabrir com oferta de outra vaga: 404; com uma oferta que já não está na espera (aceita): 409 claro.
      const outra = await festaFormal(A);
      const [ov] = await grupo(outra, 1, { valorCentavos: 15000 });
      const ro = await chamar(outra, ov, [await prestador("Lia Outra Vaga Sintética")]);
      await assert.rejects(cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: ro.convites[0].ofertaId, prazoMinutos: 120, confirmarAvisos: true }), erro(404));
      await assert.rejects(cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === olga)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }), erro(409, chm.MSG_FORA_DA_ESPERA));
      // A reaberta aceita e fica com a vaga; o Caio segue na espera.
      const vistaBia = await publico({ acao: "ver", segredo: re.segredo });
      assert.deepEqual(await publico({ acao: "aceitar", segredo: re.segredo, termos: vistaBia.termos }), { situacao: "ACEITA" });
      assert.equal(await titular(v2), bia);
      assert.equal(await estado(r.convites.find((x) => x.prestadorId === caio)!.ofertaId), "ESPERA");

      // Aceites cruzados em duas festas ao mesmo tempo (r4, P1 do Astra): as mesmas duas pessoas chamadas nas duas; sem deadlock.
      for (let n = 0; n < 3; n++) {
        const f1 = await festaFormal(A), f2 = await festaFormal(A);
        const [v1] = await grupo(f1, 1, { valorCentavos: 15000 }), [v2] = await grupo(f2, 1, { valorCentavos: 15000 });
        const x = await prestador(`Xis Cruzado ${n} Sintético`), y = await prestador(`Ypsilon Cruzado ${n} Sintético`);
        const r1 = await chamar(f1, v1, [x, y]), r2 = await chamar(f2, v2, [y, x]);
        const t1 = await termosDe(segredoDe(r1, x)), t2 = await termosDe(segredoDe(r2, y));
        const [a1, a2] = await Promise.all([
          publico({ acao: "aceitar", segredo: segredoDe(r1, x), termos: t1 }, c1),
          publico({ acao: "aceitar", segredo: segredoDe(r2, y), termos: t2 }, c2),
        ]);
        assert.deepEqual([a1, a2], [{ situacao: "ACEITA" }, { situacao: "ACEITA" }]);
        assert.equal(await titular(v1), x);
        assert.equal(await titular(v2), y);
      }

      // Reabrir vencida repetido com a mesma chave: um só evento e a mesma resposta (r4, P2 do Astra).
      const s = await festaFormal(A);
      const [sv] = await grupo(s, 1, { valorCentavos: 15000 });
      const rita = await prestador("Rita Fica R5 Sintética"), saulo = await prestador("Saulo Vence R5 Sintético");
      const rs = await chamar(s, sv, [rita, saulo]);
      await aceitar(segredoDe(rs, rita));
      assert.equal((await aceitar(segredoDe(rs, saulo))).situacao, "ESPERA");
      await eqCmd(s, { acao: "remover_titular", vagaId: sv, revisao: await revisaoDa(sv), motivo: "Desistiu (sintético)" });
      const oSaulo = rs.convites.find((x) => x.prestadorId === saulo)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oSaulo]);
      const corpoVenc = { chave: randomUUID(), versaoId: s.versao, acao: "reabrir_espera", vagaId: sv, ofertaId: oSaulo, prazoMinutos: 120, confirmarAvisos: true };
      const v1r = await naTela(c1, () => cv.comandarConvites(s.festaId, corpoVenc, gA.ctx()));
      const v2r = await naTela(c1, () => cv.comandarConvites(s.festaId, corpoVenc, gA.ctx()));
      assert.equal(v1r.encerrada, true);
      assert.equal(v2r.encerrada, true);
      assert.equal(v2r.ofertaId, v1r.ofertaId);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oSaulo])).n), 1);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA' AND chave_idempotencia IS NOT NULL", [oSaulo])).n), 1);

      // Sair da espera depois do prazo: VENCIDA, não "saiu da lista".
      const q = await festaFormal(A);
      const [w] = await grupo(q, 1, { valorCentavos: 15000 });
      const quel = await prestador("Quel Fica R5 Sintética"), rui = await prestador("Rui Atrasado R5 Sintético");
      const rq = await chamar(q, w, [quel, rui]);
      await aceitar(segredoDe(rq, quel));
      const espera = await aceitar(segredoDe(rq, rui));
      assert.equal(espera.situacao, "ESPERA");
      const oRui = rq.convites.find((x) => x.prestadorId === rui)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oRui]);
      assert.deepEqual(await publico({ acao: "recusar", segredo: segredoDe(rq, rui), termos: espera.termos }), pub.CONVITE_ENCERRADO);
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oRui]), { estado: "VENCIDA", motivo_fim: "Prazo encerrado" });

      // Designação direta pela Gestão numa vaga do grupo encerra o link da chamada dessa pessoa (r4, P2 do Astra).
      const d = await festaFormal(A);
      const [d1, d2] = await grupo(d, 2, { valorCentavos: 15000 });
      const ana = await prestador("Ana Direta Sintética");
      const rd = await chamar(d, d1, [ana]);
      await eqCmd(d, { acao: "designar", vagaId: d2, revisao: await revisaoDa(d2), prestadorId: ana, confirmarAvisos: true });
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rd, ana) }), pub.CONVITE_ENCERRADO);
      assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [rd.convites[0].ofertaId]), { estado: "REVOGADA", motivo_fim: pub.MOTIVO_JA_ESCALADA });
      assert.equal(await titular(d1), undefined, "o link não ocupou a outra vaga");

      // Na fila, quem já foi escalado direto no grupo não é a primeira.
      const e = await festaFormal(A);
      const [e1, e2] = await grupo(e, 2, { valorCentavos: 15000 });
      const o1 = await prestador("Oto Um Sintético"), o2 = await prestador("Oto Dois Sintético"), beto = await prestador("Beto Escalado Sintético"), dan = await prestador("Dan Próximo Sintético");
      const re2 = await chamar(e, e1, [o1, o2, beto, dan]);
      await aceitar(segredoDe(re2, o1));
      await aceitar(segredoDe(re2, o2));
      assert.equal((await aceitar(segredoDe(re2, beto))).situacao, "ESPERA");
      assert.equal((await aceitar(segredoDe(re2, dan))).situacao, "ESPERA");
      await eqCmd(e, { acao: "remover_titular", vagaId: e1, revisao: await revisaoDa(e1), motivo: "Troca (sintético)" });
      await eqCmd(e, { acao: "remover_titular", vagaId: e2, revisao: await revisaoDa(e2), motivo: "Troca (sintético)" });
      await eqCmd(e, { acao: "designar", vagaId: e1, revisao: await revisaoDa(e1), prestadorId: beto, confirmarAvisos: true });
      const lidaE = await chamadaLida(e, re2.chamadaId);
      assert.equal(lidaE.primeiraDaEspera?.ofertaId, re2.convites.find((x) => x.prestadorId === dan)!.ofertaId);

      // Repetição da chamada depois de trocar o nome no cadastro: devolve o primeiro nome da época (r4, P3 do Astra).
      const k = await festaFormal(A);
      const [kv] = await grupo(k, 1, { valorCentavos: 15000 });
      const vera = await prestador("Vera Antiga Sintética");
      const corpoK = { chave: randomUUID(), versaoId: k.versao, acao: "chamar_pessoas", vagaId: kv, revisao: await revisaoDa(kv), pessoas: [vera], prazoMinutos: 120, confirmarAvisos: true };
      const primeiraK = await naTela(c1, () => cv.comandarConvites(k.festaId, corpoK, gA.ctx())) as unknown as Chamada;
      for (const x of primeiraK.convites) segredos.push(x.segredo!);
      await c3.query("UPDATE prestadores SET nome = 'Wanda Nova Sintética' WHERE id = $1::uuid", [vera]);
      const repetidaK = await naTela(c1, () => cv.comandarConvites(k.festaId, corpoK, gA.ctx())) as unknown as Chamada;
      assert.deepEqual(repetidaK.convites.map((x) => x.nome), ["Vera"]);
    });

    await t.test("r6: uma reabertura por vez; conflito não vence ofertas alheias; designação direta tira da chamada; recusa conta como convidado; vaga ocupada só com escala vigente", async () => {
      // Uma reabertura viva por grupo (regra aprovada, r6, P1 do Astra), mesmo com duas vagas livres.
      const p = await festaFormal(A);
      const [v1, v2, v3] = await grupo(p, 3, { valorCentavos: 15000 });
      const olga = await prestador("Olga R6 Sintética"), pia = await prestador("Pia R6 Sintética"), quim = await prestador("Quim R6 Sintético");
      const bia = await prestador("Bia R6 Sintética"), caio = await prestador("Caio R6 Sintético");
      const r = await chamar(p, v1, [olga, pia, quim, bia, caio]);
      for (const x of [olga, pia, quim]) assert.deepEqual(await aceitar(segredoDe(r, x)), { situacao: "ACEITA" });
      for (const x of [bia, caio]) assert.equal((await aceitar(segredoDe(r, x))).situacao, "ESPERA");
      const vagaDe = async (x: string) => (await um("SELECT vaga_id::text AS v FROM festa_designacoes WHERE prestador_id = $1::uuid AND fim_vigencia IS NULL AND vaga_id = ANY($2::uuid[])", [x, [v1, v2, v3]])).v as string;
      const vOlga = await vagaDe(olga), vPia = await vagaDe(pia);
      await eqCmd(p, { acao: "remover_titular", vagaId: vOlga, revisao: await revisaoDa(vOlga), motivo: "Desistiu (sintético)" });
      await eqCmd(p, { acao: "remover_titular", vagaId: vPia, revisao: await revisaoDa(vPia), motivo: "Desistiu (sintético)" });
      const oBia = r.convites.find((x) => x.prestadorId === bia)!.ofertaId, oCaio = r.convites.find((x) => x.prestadorId === caio)!.ofertaId;
      const reBia = await cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: oBia, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string };
      segredos.push(reBia.segredo);
      await assert.rejects(cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: oCaio, prazoMinutos: 120, confirmarAvisos: true }), erro(409, chm.MSG_REABERTA_AGUARDANDO));
      let lida = await chamadaLida(p, r.chamadaId);
      assert.equal(lida.aguardandoResposta, 1);
      assert.equal(lida.aviso, null);

      // Vaga ocupada só enquanto a escala do aceite vale (r6, P2 do Astra): a Olga removida aparece com o aceite encerrado.
      const cOlga = lida.convites.find((x) => x.prestadorId === olga)!;
      assert.equal(cOlga.estado, "ACEITA");
      assert.equal(cOlga.vagaOcupada, null);
      assert.deepEqual(cOlga.aceiteEncerrado, { vagaId: vOlga, motivo: "Desistiu (sintético)" });
      assert.equal(lida.convites.find((x) => x.prestadorId === quim)!.vagaOcupada, await vagaDe(quim));

      // Designação direta da reaberta (r6, P2 do Astra): o convite dela deixa de guardar vaga na hora, sem esperar o link abrir;
      // a outra vaga livre volta a abrir para o Caio.
      await eqCmd(p, { acao: "designar", vagaId: vOlga, revisao: await revisaoDa(vOlga), prestadorId: bia, confirmarAvisos: true });
      lida = await chamadaLida(p, r.chamadaId);
      assert.equal(lida.aguardandoResposta, 0);
      assert.equal(lida.aviso, "Abriu uma vaga. Primeira da espera: Caio");
      const reCaio = await cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: oCaio, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string };
      segredos.push(reCaio.segredo);
      assert.deepEqual(await publico({ acao: "ver", segredo: reBia.segredo }), pub.CONVITE_ENCERRADO);

      // Na espera, designada direto e depois removida: não volta a ser a primeira (r6, P2 do Astra). Desde a r8 a designação
      // encerra o convite de espera dela na hora, então o reabrir responde que ela saiu da espera.
      const e = await festaFormal(A);
      const [e1] = await grupo(e, 1, { valorCentavos: 15000 });
      const ot = await prestador("Oto R6 Sintético"), eva = await prestador("Eva R6 Sintética"), dan = await prestador("Dan R6 Sintético");
      const re = await chamar(e, e1, [ot, eva, dan]);
      await aceitar(segredoDe(re, ot));
      assert.equal((await aceitar(segredoDe(re, eva))).situacao, "ESPERA");
      assert.equal((await aceitar(segredoDe(re, dan))).situacao, "ESPERA");
      await eqCmd(e, { acao: "remover_titular", vagaId: e1, revisao: await revisaoDa(e1), motivo: "Troca (sintético)" });
      await eqCmd(e, { acao: "designar", vagaId: e1, revisao: await revisaoDa(e1), prestadorId: eva, confirmarAvisos: true });
      await eqCmd(e, { acao: "remover_titular", vagaId: e1, revisao: await revisaoDa(e1), motivo: "Não pôde (sintético)" });
      const lidaE = await chamadaLida(e, re.chamadaId);
      assert.equal(lidaE.primeiraDaEspera?.ofertaId, re.convites.find((x) => x.prestadorId === dan)!.ofertaId);
      await assert.rejects(cmd(e, { acao: "reabrir_espera", vagaId: e1, ofertaId: re.convites.find((x) => x.prestadorId === eva)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }),
        erro(409, chm.MSG_FORA_DA_ESPERA));

      // Quem recusou a chamada conta como já convidado e não volta como próxima reserva (r6, P2 do Astra).
      const k = await festaFormal(A);
      const [kv] = await grupo(k, 1, { valorCentavos: 15000 });
      const rafa = await prestador("Rafa Recusa R6 Sintético");
      const rk = await chamar(k, kv, [rafa]);
      assert.deepEqual(await publico({ acao: "recusar", segredo: segredoDe(rk, rafa), termos: await termosDe(segredoDe(rk, rafa)) }), { situacao: "RECUSADA" });
      const vk = (await ler(k)).vagas.find((x) => x.vagaId === kv)! as unknown as R & { reservas: Array<{ prestadorId: string; jaConvidado: boolean }>; proxima: null | R };
      assert.equal(vk.reservas.find((x) => x.prestadorId === rafa)!.jaConvidado, true);
      assert.equal(vk.proxima, null);

      // Conflito novo no aceite não vence a oferta de outra pessoa (r6, P1 do Astra: deadlock entre festas): só a própria.
      const dia = "2028-06-15";
      const x = await festaFormal(A, dia), y = await festaFormal(A, dia);
      const [xv] = await grupo(x, 1, { valorCentavos: 15000 }), [yv] = await grupo(y, 1, { valorCentavos: 15000 });
      const uma = await prestador("Uma Conflito R6 Sintética"), tom = await prestador("Tom Vencido R6 Sintético");
      const ry = await chamar(y, yv, [uma, tom]);
      const tUma = await termosDe(segredoDe(ry, uma));
      await eqCmd(x, { acao: "designar", vagaId: xv, revisao: await revisaoDa(xv), prestadorId: uma, confirmarAvisos: true });
      const oTom = ry.convites.find((c) => c.prestadorId === tom)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oTom]);
      assert.deepEqual(await publico({ acao: "aceitar", segredo: segredoDe(ry, uma), termos: tUma }), pub.NAO_CONFIRMADO);
      assert.equal(await estado(oTom), "ABERTA", "a oferta vencida do Tom fica para a varredura do painel");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oTom])).n), 0);
      // Prazo anunciado da chamada = o do primeiro convite, o mais cedo (r6, P3 do Astra).
      const prazos = (await c3.query<{ prazo: Date }>("SELECT prazo FROM festa_vaga_ofertas WHERE chamada_id = $1::uuid ORDER BY prazo", [r.chamadaId])).rows;
      assert.equal(new Date(r.prazo).getTime(), prazos[0].prazo.getTime());
    });

    await t.test("r7: afastamento só no grupo; designada e removida volta a ser chamada; link não é reemitido para quem foi escalado; prazo vencendo durante o reabrir", async () => {
      // Escala em outro turno da mesma função não libera a vaga guardada (r7, P1 do Astra): o link antigo do Caio vai para a espera.
      const p = await festaFormal(A);
      const [m1, m2] = await grupo(p, 2, { valorCentavos: 15000 });
      const tarde = await novaVaga(p, { valorCentavos: 15000, horaInicio: "20:00", horaFim: "22:00" });
      const olga = await prestador("Olga R7 Sintética"), pia = await prestador("Pia R7 Sintética"), bia = await prestador("Bia R7 Sintética"), caio = await prestador("Caio R7 Sintético");
      const r = await chamar(p, m1, [olga, pia, bia, caio]);
      for (const x of [olga, pia]) assert.deepEqual(await aceitar(segredoDe(r, x)), { situacao: "ACEITA" });
      const tCaio = await termosDe(segredoDe(r, caio));
      assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
      const vOlga = (await titular(m1)) === olga ? m1 : m2;
      await eqCmd(p, { acao: "remover_titular", vagaId: vOlga, revisao: await revisaoDa(vOlga), motivo: "Desistiu (sintético)" });
      const reBia = await cmd(p, { acao: "reabrir_espera", vagaId: m1, ofertaId: r.convites.find((x) => x.prestadorId === bia)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo: string; ofertaId: string; prazo: string; nome: string };
      segredos.push(reBia.segredo);
      await eqCmd(p, { acao: "designar", vagaId: tarde, revisao: await revisaoDa(tarde), prestadorId: bia, confirmarAvisos: true });
      assert.equal((await chamadaLida(p, r.chamadaId)).aguardandoResposta, 1);
      // O link antigo do Caio, aceito agora, vai para a espera atrás da Bia; a vaga continua guardada.
      assert.equal((await publico({ acao: "aceitar", segredo: segredoDe(r, caio), termos: tCaio })).situacao, "ESPERA");
      assert.equal((await chamadaLida(p, r.chamadaId)).aguardandoResposta, 1);
      assert.equal(await titular(vOlga), undefined);
      // A Bia aceita a reabertura e ocupa a vaga da manhã.
      assert.deepEqual(await aceitar(reBia.segredo), { situacao: "ACEITA" });
      assert.equal(await titular(vOlga), bia);
      // Mensagem pronta do novo convite: a resposta do reabrir traz o que a tela precisa (nome, prazo, segredo), como criar_oferta e
      // gerar_link; a tela monta o link com o endereço dela e a mensagem (o servidor não conhece o endereço público nem envia nada).
      const vagaM = (await ler(p)).vagas.find((x) => x.vagaId === m1)! as unknown as R & { funcao: string; inicio: string; fim: string };
      const link = "https://exemplo.test/convite#" + reBia.segredo;
      const texto = msgm.mensagemPronta({ nome: reBia.nome, buffet: "Buffet Sintético", funcao: vagaM.funcao ?? "Monitor", inicio: vagaM.inicio ?? p.data + "T15:00", fim: vagaM.fim ?? p.data + "T19:00", prazo: reBia.prazo, link });
      assert.ok(texto.includes(link));
      assert.match(texto, /responda até \d{2}\/\d{2} às \d{2}:\d{2}/);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE dados::text LIKE $1", ["%" + reBia.segredo + "%"])).n), 0);

      // Designada direto: o convite de chamada dela é encerrado na própria designação, com evento (r8, P1 do Astra, decisão de
      // Felipe em 23/12); o do Oto, que não foi escalado, fica aberto. Removida, ela pode ser chamada de novo.
      const e = await festaFormal(A);
      const [e1] = await grupo(e, 1, { valorCentavos: 15000 });
      const ot = await prestador("Oto R7 Sintético"), eva = await prestador("Eva R7 Sintética");
      const re = await chamar(e, e1, [ot, eva]);
      const oEva = re.convites.find((x) => x.prestadorId === eva)!.ofertaId, oOto = re.convites.find((x) => x.prestadorId === ot)!.ofertaId;
      await eqCmd(e, { acao: "designar", vagaId: e1, revisao: await revisaoDa(e1), prestadorId: eva, confirmarAvisos: true });
      assert.equal(await estado(oEva), "REVOGADA");
      assert.equal((await um("SELECT motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oEva])).motivo_fim, pub.MOTIVO_JA_ESCALADA);
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [oEva])).n), 1);
      assert.equal(await estado(oOto), "ABERTA");
      await eqCmd(e, { acao: "remover_titular", vagaId: e1, revisao: await revisaoDa(e1), motivo: "Não pôde (sintético)" });
      const de = await chamar(e, e1, [eva]);
      assert.equal(de.convites.length, 1);
      segredos.push(segredoDe(de, eva));
      // O link antigo dela não volta a valer.
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(re, eva) }), pub.CONVITE_ENCERRADO);

      // Duas vagas iguais A e B: chamada pela A, escalada direto na B, removida e B encerrada: o link antigo não ocupa a A (r8, P1).
      const b = await festaFormal(A);
      const [bA, bB] = await grupo(b, 2, { valorCentavos: 15000 });
      const bel = await prestador("Bel R8 Sintética"), noa = await prestador("Noa R8 Sintética");
      const rb = await chamar(b, bA, [bel, noa]);
      const oBel = rb.convites.find((x) => x.prestadorId === bel)!.ofertaId;
      await eqCmd(b, { acao: "designar", vagaId: bB, revisao: await revisaoDa(bB), prestadorId: bel, confirmarAvisos: true });
      assert.equal(await estado(oBel), "REVOGADA");
      assert.equal(await estado(rb.convites.find((x) => x.prestadorId === noa)!.ofertaId), "ABERTA");
      await eqCmd(b, { acao: "remover_titular", vagaId: bB, revisao: await revisaoDa(bB), motivo: "Saiu (sintético)" });
      await eqCmd(b, { acao: "encerrar_vaga", vagaId: bB, revisao: await revisaoDa(bB), motivo: "Não precisa mais (sintético)" });
      assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rb, bel) }), pub.CONVITE_ENCERRADO);
      assert.equal(await titular(bA), undefined);
      // A Noa, que não foi escalada, ainda pode aceitar a vaga A.
      assert.deepEqual(await aceitar(segredoDe(rb, noa)), { situacao: "ACEITA" });
      assert.equal(await titular(bA), noa);

      // Convite individual para quem já foi chamado numa vaga igual (r9, P1 do Astra): recusado; para outra pessoa, sai.
      const m = await festaFormal(A);
      const [mA, mB] = await grupo(m, 2, { valorCentavos: 15000 });
      const mel = await prestador("Mel R9 Sintética"), rex = await prestador("Rex R9 Sintético");
      const rm = await chamar(m, mA, [mel]);
      await assert.rejects(ofertaIndividual(m, mB, mel), erro(409, "Mel R9 Sintética já foi chamada para esta função."));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_vaga_ofertas WHERE prestador_id = $1::uuid", [mel])).n), 1, "só o convite da chamada");
      // A ordem inversa já era recusada: com o individual do Rex na vaga B, a chamada pela A não o inclui.
      await ofertaIndividual(m, mB, rex);
      await assert.rejects(chamar(m, mA, [rex]), erro(409, "Rex R9 Sintético já foi chamada para esta função."));
      // Outra vaga igual sem convite: a chamada da Mel, vencida, não segura mais o individual dela.
      const [mC] = await grupo(m, 1, { valorCentavos: 15000 });
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [rm.convites[0].ofertaId]);
      const indMel = await ofertaIndividual(m, mC, mel);
      assert.match(indMel.segredo, /^[A-Za-z0-9_-]{43}$/);

      // Painel (r10, P2 do Astra): na vaga B, a Ivi tem reserva aprovada na frente, mas tem chamada viva pela vaga igual A; a
      // próxima indicada é o Gil, que vem atrás. Vencida a chamada da Ivi, ela volta a ser a próxima.
      const n = await festaFormal(A);
      const [nA, nB] = await grupo(n, 2, { valorCentavos: 15000 });
      const ivi = await prestador("Ivi R10 Sintética"), gil = await prestador("Gil R10 Sintético");
      const rn = await chamar(n, nA, [ivi]);
      for (const pessoa of [ivi, gil]) {
        const lista = (await ler(n)).vagas.find((x) => x.vagaId === nB)!.lista;
        const { reservaId } = await cmd(n, { acao: "adicionar_reserva", vagaId: nB, lista, revisao: await revisaoDa(nB), prestadorId: pessoa }) as { reservaId: string };
        const lista2 = (await ler(n)).vagas.find((x) => x.vagaId === nB)!.lista;
        await cmd(n, { acao: "aprovar_reserva", vagaId: nB, lista: lista2, revisao: await revisaoDa(nB), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
      }
      const proximaDeB = async () => ((await ler(n)).vagas.find((x) => x.vagaId === nB)! as unknown as { proxima: null | { nome: string } }).proxima?.nome ?? null;
      assert.equal(await proximaDeB(), "Gil R10 Sintético");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [rn.convites[0].ofertaId]);
      assert.equal(await proximaDeB(), "Ivi R10 Sintética");

      // gerar_link depois da designação: o convite já está encerrado, não sai segredo novo.
      const g = await festaFormal(A);
      const [g1] = await grupo(g, 1, { valorCentavos: 15000 });
      const ana = await prestador("Ana Link R7 Sintética"), leo = await prestador("Leo Link R7 Sintético");
      const rg = await chamar(g, g1, [ana, leo]);
      const oAna = rg.convites.find((x) => x.prestadorId === ana)!.ofertaId;
      await eqCmd(g, { acao: "designar", vagaId: g1, revisao: await revisaoDa(g1), prestadorId: ana, confirmarAvisos: true });
      await assert.rejects(cmd(g, { acao: "gerar_link", vagaId: g1, ofertaId: oAna }), erro(409, "Este convite não está mais aberto."));
      assert.equal(await estado(oAna), "REVOGADA");
      // O convite do Leo, que não foi escalado, continua reemitindo.
      const gLeo = await cmd(g, { acao: "gerar_link", vagaId: g1, ofertaId: rg.convites.find((x) => x.prestadorId === leo)!.ofertaId }) as R & { segredo: string };
      assert.match(gLeo.segredo, /^[A-Za-z0-9_-]{43}$/);
      segredos.push(gLeo.segredo);

      // Prazo do alvo vencendo durante a varredura com o grupo cheio (r7, P2 do Astra): vence com a chave, sem 409. Sincronizado
      // pelo banco (r8, P3 do Astra): o comando precisa estar parado na varredura antes de o prazo passar.
      const h = await festaFormal(A);
      const [h1] = await grupo(h, 1, { valorCentavos: 15000 });
      const ivo = await prestador("Ivo R7 Sintético"), jade = await prestador("Jade R7 Sintética"), kim = await prestador("Kim R7 Sintético");
      const rh = await chamar(h, h1, [ivo, jade, kim]);
      await aceitar(segredoDe(rh, ivo));
      assert.equal((await aceitar(segredoDe(rh, jade))).situacao, "ESPERA");
      const oJade = rh.convites.find((x) => x.prestadorId === jade)!.ofertaId, oKim = rh.convites.find((x) => x.prestadorId === kim)!.ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oKim]);
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '3 seconds' WHERE id = $1::uuid", [oJade]);
      const pid1 = await pid(c1), pid3 = await pid(c3);
      // Barreira: a oferta vencida do Kim fica travada noutra conexão; a varredura do reabrir espera por ela enquanto o prazo da Jade passa.
      await c3.query("BEGIN");
      await c3.query("SELECT 1 FROM festa_vaga_ofertas WHERE id = $1::uuid FOR UPDATE", [oKim]);
      const chave = randomUUID();
      const corpo = { acao: "reabrir_espera", chave, vagaId: h1, ofertaId: oJade, prazoMinutos: 120, confirmarAvisos: true };
      const emCurso = cmd(h, corpo);
      await esperarBloqueio(c2, pid1, pid3);
      await prazoPassou(oJade, true);
      await c3.query("COMMIT");
      const esperado = { vagaId: h1, ofertaId: oJade, encerrada: true, motivo: "Prazo encerrado" };
      assert.deepEqual(await emCurso, esperado);
      assert.equal(await estado(oJade), "VENCIDA");
      assert.deepEqual(await cmd(h, corpo), { ...esperado, repetido: true });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oJade])).n), 1);
      assert.equal(await estado(oKim), "VENCIDA");

      // Prazo do alvo vencendo antes dos avisos de agenda (r8, P2 do Astra): a Lia tem conflito em outra festa e o reabrir veio sem
      // confirmar; com o prazo passado, a resposta é o vencimento com a chave, não os avisos com rollback.
      const k = await festaFormal(A);
      const [k1] = await grupo(k, 1, { valorCentavos: 15000 });
      const rui = await prestador("Rui R8 Sintético"), lia = await prestador("Lia R8 Sintética");
      const rk = await chamar(k, k1, [rui, lia]);
      await aceitar(segredoDe(rk, rui));
      assert.equal((await aceitar(segredoDe(rk, lia))).situacao, "ESPERA");
      const oLia = rk.convites.find((x) => x.prestadorId === lia)!.ofertaId;
      const outra = await festaFormal(A, k.data);
      const vOutra = await novaVaga(outra, { valorCentavos: 15000 });
      await eqCmd(outra, { acao: "designar", vagaId: vOutra, revisao: await revisaoDa(vOutra), prestadorId: lia, confirmarAvisos: true });
      await eqCmd(k, { acao: "remover_titular", vagaId: k1, revisao: await revisaoDa(k1), motivo: "Desistiu (sintético)" });
      // Sem prazo passando, o reabrir sem confirmar devolve os avisos (o conflito da Lia).
      await assert.rejects(cmd(k, { acao: "reabrir_espera", vagaId: k1, ofertaId: oLia, prazoMinutos: 120, confirmarAvisos: false }), (x: unknown) => Array.isArray((x as { avisos?: unknown }).avisos));
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '3 seconds' WHERE id = $1::uuid", [oLia]);
      // Barreira: o cadastro da Lia fica travado noutra conexão; o reabrir para logo antes dos avisos enquanto o prazo passa.
      await c3.query("BEGIN");
      await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [lia]);
      const corpoK = { acao: "reabrir_espera", chave: randomUUID(), vagaId: k1, ofertaId: oLia, prazoMinutos: 120, confirmarAvisos: false };
      const emCursoK = cmd(k, corpoK);
      await esperarBloqueio(c2, pid1, pid3);
      await prazoPassou(oLia, true);
      await c3.query("COMMIT");
      const esperadoK = { vagaId: k1, ofertaId: oLia, encerrada: true, motivo: "Prazo encerrado" };
      assert.deepEqual(await emCursoK, esperadoK);
      assert.equal(await estado(oLia), "VENCIDA");
      assert.deepEqual(await cmd(k, corpoK), { ...esperadoK, repetido: true });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oLia])).n), 1);

      // Abrir pelo link um convite de chamada ABERTO com o prazo passado grava VENCIDA com um só evento (r8, P2 do Astra).
      const z = await festaFormal(A);
      const [z1] = await grupo(z, 1, { valorCentavos: 15000 });
      const ze = await prestador("Zeno R8 Sintético");
      const rz = await chamar(z, z1, [ze]);
      const oZe = rz.convites[0].ofertaId;
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oZe]);
      for (let n = 0; n < 2; n++) assert.deepEqual(await publico({ acao: "ver", segredo: segredoDe(rz, ze) }), pub.CONVITE_ENCERRADO);
      assert.equal(await estado(oZe), "VENCIDA");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oZe])).n), 1);
    });

    await t.test("equipe da última festa: nomes por função das escalas vigentes, sem valores nem telefones", async () => {
      // Empresa própria e datas relativas ao relógio do banco (r4, P3 do Astra): nenhuma festa de outro teste entra.
      const C = await emTx(async () => empresa(c3, "Buffet Última Festa sintético"));
      bases.set(C, await emTx(async () => comercial(c3, C)));
      const gC = await pessoa(C, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão C");
      donos.set(C, gC.u);
      assert.equal(await plano(C, "PROFISSIONAL", gC.u), "profissional");
      const hoje = String((await um("SELECT current_date::text AS d")).d);
      const dia = (n: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
      const pessoaC = (nome: string) => prestador(nome, undefined, gC);
      const escalar = async (f: Festa, funcao: string, nome: string) => {
        const vaga = await novaVaga(f, { funcao, tarefas: "Sintética", valorCentavos: 15000 }, gC);
        const id = await pessoaC(nome);
        await eqCmd(f, { acao: "designar", vagaId: vaga, revisao: await revisaoDa(vaga), prestadorId: id, confirmarAvisos: true }, gC);
        return id;
      };
      const horario = async (f: Festa, ini: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,horarioInicio}', to_jsonb($2::text)) WHERE id = $1::uuid", [f.versao, ini]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      const ultima = async (f: Festa) => (await ler(f, gC)).ultimaFesta;

      // Mesmo dia: vale o início do turno (r3, P2 do Astra). Manhã conta; noite do mesmo dia não.
      const manha = await festaFormal(C, dia(-80));
      await horario(manha, "09:00");
      const mara = await escalar(manha, "Garçom", "Mara Manhã Sintética");
      const noite = await festaFormal(C, dia(-80));
      await horario(noite, "20:00");
      await escalar(noite, "Copeira", "Nico Noite Sintético");
      const tarde = await festaFormal(C, dia(-80));
      const ut = await ultima(tarde);
      assert.equal(ut?.data, dia(-80));
      assert.ok(ut!.porFuncao.some((x) => x.funcao === "Garçom" && x.pessoas.some((y) => y.prestadorId === mara)), "a da manhã é a última antes da tarde");
      assert.ok(!ut!.porFuncao.some((x) => x.funcao === "Copeira"), "a da noite do mesmo dia não entra");

      // Uma festa mais recente que a consultada não é "a última antes desta" (r2, P2 do Astra).
      const antiga = await festaFormal(C, dia(-50));
      const dora = await escalar(antiga, "Garçom", "Dora Última Sintética");
      const meio = await festaFormal(C, dia(-30));
      await escalar(meio, "Copeira", "Eli Meio Sintética");
      const ue = await ultima(await festaFormal(C, dia(-40)));
      assert.equal(ue?.data, dia(-50), "para a festa do meio, a última é a anterior, não a seguinte");
      assert.ok(ue!.porFuncao.find((x) => x.funcao === "Garçom")?.pessoas.some((x) => x.prestadorId === dora && x.nome === "Dora Última Sintética"));
      assert.ok(!/telefone|valor/i.test(JSON.stringify(ue)));

      // Festa às 23:59 (r4, P1 do Astra): como candidata e como consultada, sem erro de turno.
      const tarde2359 = await festaFormal(C, dia(-20));
      await horario(tarde2359, "23:59");
      const ivo = await escalar(tarde2359, "Garçom", "Ivo Meia-Noite Sintético");
      const madrugada = await festaFormal(C, dia(-19));
      await horario(madrugada, "00:30");
      const um2359 = await ultima(madrugada);
      assert.equal(um2359?.data, dia(-20), "a festa das 23:59 do dia anterior é a última");
      assert.ok(um2359!.porFuncao.some((x) => x.pessoas.some((y) => y.prestadorId === ivo)));
      const cedo = await festaFormal(C, dia(-10));
      await horario(cedo, "20:00");
      const jade = await escalar(cedo, "Copeira", "Jade Vinte Horas Sintética");
      const consultada2359 = await festaFormal(C, dia(-10));
      await horario(consultada2359, "23:59");
      await escalar(consultada2359, "Garçom", "Kaio Consultada Sintético");
      const uc = await ultima(consultada2359);
      assert.equal(uc?.data, dia(-10));
      assert.ok(uc!.porFuncao.some((x) => x.funcao === "Copeira" && x.pessoas.some((y) => y.prestadorId === jade)), "às 23:59, a das 20:00 do mesmo dia é a última");
      // Uma festa futura vê a das 23:59 como a última.
      const futura = await ultima(await festaFormal(C, dia(30)));
      assert.equal(futura?.data, dia(-10));
      assert.ok(futura!.porFuncao.some((x) => x.funcao === "Garçom" && x.pessoas.some((y) => y.nome === "Kaio Consultada Sintético")));
      // A festa anterior sem ninguém escalado é a última (r8, P2 do Astra): a lista sai vazia, sem pular para uma mais antiga.
      await escalar(await festaFormal(C, dia(-6)), "Garçom", "Lia Antes da Vazia Sintética");
      await festaFormal(C, dia(-4));
      const depois = await ultima(await festaFormal(C, dia(-2)));
      assert.equal(depois?.data, dia(-4));
      assert.deepEqual(depois!.porFuncao, []);
    });

    // Prazo de 3 segundos e um pedido que espera o cadastro travado noutra conexão enquanto esse prazo passa.
    const prazoCurto = (ofertaId: string) => c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '3 seconds' WHERE id = $1::uuid", [ofertaId]);
    async function venceDurante<T>(prestadorId: string, ofertaQueVence: string, pedir: () => Promise<T>) {
      const pid1 = await pid(c1), pid3 = await pid(c3);
      await c3.query("BEGIN");
      let emCurso: Promise<T> | null = null;
      try {
        await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [prestadorId]);
        emCurso = pedir(); emCurso.catch(() => undefined);
        await esperarBloqueio(c2, pid1, pid3);
        await prazoPassou(ofertaQueVence, true);
        await c3.query("COMMIT");
      } catch (e) { await c3.query("ROLLBACK").catch(() => undefined); throw e; }
      return emCurso;
    }

    // Pedido feito com o cadastro de um terceiro travado noutra conexão: devolve a resposta e se ficou esperando esse cadastro (4 s).
    async function semEsperar<T>(prestadorId: string, pedir: () => Promise<T>) {
      await c3.query("BEGIN");
      let emCurso: Promise<T> | null = null;
      let esperou = false;
      try {
        await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [prestadorId]);
        emCurso = pedir(); emCurso.catch(() => undefined);
        const marca = Symbol("esperou");
        esperou = (await Promise.race([emCurso, new Promise((ok) => setTimeout(() => ok(marca), 4000))])) === marca;
      } finally { await c3.query("ROLLBACK"); }
      return { res: await emCurso!, esperou };
    }

    await t.test("B1b-2 itens 1 e 2: turno pelo minuto exato no grupo, no reabrir, no painel e na designação", async () => {
      const com182 = !!(await um("SELECT 1 AS ok FROM pg_constraint WHERE conname = 'kidmais182_vagas_minuto_check' AND conrelid = 'public.festa_vagas'::regclass"));
      const microssegundo = (vagaId: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [vagaId]);
      });
      const MSG_CHAMADA_NO_GRUPO = "Chamada em andamento: acompanhe as respostas na chamada desta função.";
      if (com182) {
        // Com a 182, horário fora do minuto cheio não chega ao banco: a classe de caso some.
        const p0 = await festaFormal(A);
        const [w0] = await grupo(p0, 1, { valorCentavos: 15000 });
        await assert.rejects(microssegundo(w0), (e: unknown) => (e as { code?: string }).code === "23514");
      } else {
        // Sem a 182 (ambiente antes do bloco de Felipe): 22:00:00 e 22:00:00.000001 são turnos diferentes em todos os pontos que agrupam
        // (r5 do Astra na B1b, P2 1 e 2), embora o hash dos termos, em milissegundos, seja o mesmo.
        const p = await festaFormal(A);
        const [v1, v2, v3] = await grupo(p, 3, { valorCentavos: 15000 });
        await microssegundo(v2); await microssegundo(v3);
        const ana = await prestador("Ana B1b2 Sintética"), bia = await prestador("Bia B1b2 Sintética"), caio = await prestador("Caio B1b2 Sintético"), dani = await prestador("Dani B1b2 Sintética");
        const r = await chamar(p, v1, [ana, bia, caio, dani]);
        assert.deepEqual((await chamadaLida(p, r.chamadaId)).vagas, [v1], "a vaga do microssegundo fica fora do grupo da chamada");
        assert.notEqual((await ler(p)).vagas.find((x) => x.vagaId === v2)!.oQueFazer, MSG_CHAMADA_NO_GRUPO, "o painel não junta a outra vaga à chamada");
        assert.deepEqual(await aceitar(segredoDe(r, ana)), { situacao: "ACEITA" });
        assert.equal(await titular(v1), ana);
        assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA", "a vaga do microssegundo não é ocupada pela chamada");
        assert.equal(await titular(v2), undefined);
        // Reabrir a espera não conta a outra vaga como livre.
        const oBia = r.convites.find((x) => x.prestadorId === bia)!.ofertaId;
        await assert.rejects(cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: oBia, prazoMinutos: 120, confirmarAvisos: true }), erro(409));
        assert.equal(await estado(oBia), "ESPERA");
        // Designar o Caio na vaga do microssegundo não revoga a chamada dele na das 22h em ponto.
        const oCaio = r.convites.find((x) => x.prestadorId === caio)!.ofertaId;
        await eqCmd(p, { acao: "designar", vagaId: v2, revisao: await revisaoDa(v2), prestadorId: caio, confirmarAvisos: true });
        assert.equal(await titular(v2), caio);
        assert.equal(await estado(oCaio), "ABERTA", "a chamada no outro turno segue aberta");
        // Reserva aprovada no turno do microssegundo de quem tem chamada viva na das 22h em ponto (r2 e r3, P3 do Astra): é indicada
        // como próxima e o convite individual sai.
        const v3Lida = async () => (await ler(p)).vagas.find((x) => x.vagaId === v3)!;
        const { reservaId: rDani } = await cmd(p, { acao: "adicionar_reserva", vagaId: v3, lista: (await v3Lida()).lista, revisao: await revisaoDa(v3), prestadorId: dani }) as { reservaId: string };
        await cmd(p, { acao: "aprovar_reserva", vagaId: v3, lista: (await v3Lida()).lista, revisao: await revisaoDa(v3), reservaId: rDani, valorCentavos: 18000, compensacaoCentavos: 0 });
        assert.equal(((await v3Lida()).proxima as { reservaId?: string } | null)?.reservaId, rDani, "a chamada noutro turno não tira a pessoa da próxima");
        const aprovDani = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [rDani])).a;
        const indDani = await cmd(p, { acao: "criar_oferta", vagaId: v3, revisao: await revisaoDa(v3), reservaId: rDani, aprovacao: aprovDani, prazoMinutos: 120, confirmarAvisos: true }) as { ofertaId: string; segredo: string };
        segredos.push(indDani.segredo);
        assert.equal(await estado(indDani.ofertaId), "ABERTA");
        assert.equal(await estado(r.convites.find((x) => x.prestadorId === dani)!.ofertaId), "ABERTA", "a chamada das 22h segue aberta");
        // Reabrir com a âncora de maior id livre e a vaga do microssegundo ocupada (r2 e r3, P3 do Astra): reabre e ocupa a âncora.
        {
          const p2 = await festaFormal(A);
          const ids = [...(await grupo(p2, 2, { valorCentavos: 15000 }))].sort();
          const [micro, ancora] = ids;
          await microssegundo(micro);
          const gui = await prestador("Gui B1b2 Sintético"), hugo = await prestador("Hugo B1b2 Sintético"), ivo = await prestador("Ivo B1b2 Sintético");
          const r2 = await chamar(p2, ancora, [gui, hugo]);
          assert.deepEqual((await chamadaLida(p2, r2.chamadaId)).vagas, [ancora]);
          assert.deepEqual(await aceitar(segredoDe(r2, gui)), { situacao: "ACEITA" });
          assert.equal((await aceitar(segredoDe(r2, hugo))).situacao, "ESPERA");
          await eqCmd(p2, { acao: "designar", vagaId: micro, revisao: await revisaoDa(micro), prestadorId: ivo, confirmarAvisos: true });
          await eqCmd(p2, { acao: "remover_titular", vagaId: ancora, revisao: await revisaoDa(ancora), motivo: "Desistiu (sintético)" });
          const re2 = await cmd(p2, { acao: "reabrir_espera", vagaId: ancora, ofertaId: r2.convites.find((x) => x.prestadorId === hugo)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
          segredos.push(re2.segredo);
          assert.deepEqual(await aceitar(re2.segredo), { situacao: "ACEITA" });
          assert.equal((await um("SELECT vaga_id::text AS v FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [re2.ofertaId])).v, ancora, "o aceite ocupa a âncora");
          assert.equal(await titular(micro), ivo);
        }
        // Duas vagas com o MESMO horário fracionário são o mesmo turno (B1b-2 r2, P2 do Astra). A cópia do mais_vagas sai do banco
        // com o microssegundo do modelo (r3, P2 do Astra): só o modelo é ajustado antes.
        const q = await festaFormal(A);
        const [w1] = await grupo(q, 1, { valorCentavos: 15000 });
        await microssegundo(w1);
        const copia = await eqCmd(q, { acao: "mais_vagas", vagaId: w1, revisao: await revisaoDa(w1), quantidade: 1, confirmarAvisos: true }) as { vagaIds: string[] };
        const w2 = copia.vagaIds[0];
        assert.equal(Number((await um("SELECT count(DISTINCT (inicio, fim)) AS n FROM festa_vagas WHERE id = ANY($1::uuid[])", [[w1, w2]])).n), 1, "a cópia tem o mesmo instante exato");
        const eva = await prestador("Eva B1b2 Sintética"), fia = await prestador("Fia B1b2 Sintética");
        const rq = await chamar(q, w1, [eva, fia]);
        assert.deepEqual([...(await chamadaLida(q, rq.chamadaId)).vagas].sort(), [w1, w2].sort(), "mesmo horário exato, mesmo grupo");
        assert.deepEqual(await aceitar(segredoDe(rq, eva)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(rq, fia)), { situacao: "ACEITA" }, "a segunda vaga igual é ocupada, sem espera");
        assert.deepEqual([await titular(w1), await titular(w2)].sort(), [eva, fia].sort());
      }


    });

    await t.test("B1b-2 item 3: a espera vence enquanto o link espera o cadastro", async () => {
      // Convite encerrado, VENCIDA e um só evento.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const olga = await prestador("Olga Item3 Sintética"), pia = await prestador("Pia Item3 Sintética");
        const r = await chamar(p, v, [olga, pia]);
        assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, pia))).situacao, "ESPERA");
        const oPia = r.convites.find((x) => x.prestadorId === pia)!.ofertaId;
        await prazoCurto(oPia);
        assert.deepEqual(await venceDurante(pia, oPia, () => publico({ acao: "ver", segredo: segredoDe(r, pia) })), pub.CONVITE_ENCERRADO);
        assert.equal(await estado(oPia), "VENCIDA");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oPia])).n), 1);
      }

    });

    await t.test("B1b-2 item 4: a reabertura vence enquanto o aceite espera o cadastro (chamada e individual)", async () => {
      // A reabertura que guardava a única vaga vence na espera; o aceite ocupa a vaga.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const olga = await prestador("Olga Item4 Sintética"), bia = await prestador("Bia Item4 Sintética"), caio = await prestador("Caio Item4 Sintético");
        const r = await chamar(p, v, [olga, bia, caio]);
        assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
        const tCaio = await termosDe(segredoDe(r, caio));
        await eqCmd(p, { acao: "remover_titular", vagaId: v, revisao: await revisaoDa(v), motivo: "Desistiu (sintético)" });
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === bia)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        await prazoCurto(re.ofertaId);
        assert.deepEqual(await venceDurante(caio, re.ofertaId, () => publico({ acao: "aceitar", segredo: segredoDe(r, caio), termos: tCaio })), { situacao: "ACEITA" },
          "a vaga já estava livre no instante da decisão");
        assert.equal(await titular(v), caio);
      }
      // Item 4 na oferta individual (F2): a guarda que venceu na espera não devolve VAGA_PREENCHIDA.
      {
        const p = await festaFormal(A);
        const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const ari = await prestador("Ari Item4 Sintética"), bru = await prestador("Bru Item4 Sintético"), cel = await prestador("Cel Item4 Sintética"), dora = await prestador("Dora Item4 Sintética");
        const r = await chamar(p, v, [ari, bru, cel]);
        assert.deepEqual(await aceitar(segredoDe(r, ari)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(r, bru)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, cel))).situacao, "ESPERA");
        const vLivre = (await titular(v)) === bru ? v : v2;
        await eqCmd(p, { acao: "remover_titular", vagaId: vLivre, revisao: await revisaoDa(vLivre), motivo: "Desistiu (sintético)" });
        const ind = await ofertaIndividual(p, vLivre, dora);
        const vista = await publico({ acao: "ver", segredo: ind.segredo });
        assert.equal(vista.situacao, "ABERTA");
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === cel)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        assert.deepEqual(await publico({ acao: "aceitar", segredo: ind.segredo, termos: vista.termos }), pub.VAGA_PREENCHIDA, "guardada enquanto a reabertura vale");
        await prazoCurto(re.ofertaId);
        assert.deepEqual(await venceDurante(dora, re.ofertaId, () => publico({ acao: "aceitar", segredo: ind.segredo, termos: vista.termos })), { situacao: "ACEITA" });
        assert.equal(await titular(vLivre), dora);
      }
      // O próprio convite individual vence na espera pelo cadastro e a reabertura continua guardando (B1b-2 r2, P2 do Astra):
      // VENCIDA com um só evento, não VAGA_PREENCHIDA.
      {
        const p = await festaFormal(A);
        const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const ari = await prestador("Ari Item4b Sintética"), bru = await prestador("Bru Item4b Sintético"), cel = await prestador("Cel Item4b Sintética"), edu = await prestador("Edu Item4b Sintético");
        const r = await chamar(p, v, [ari, bru, cel]);
        assert.deepEqual(await aceitar(segredoDe(r, ari)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(r, bru)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, cel))).situacao, "ESPERA");
        const vLivre = (await titular(v)) === bru ? v : v2;
        await eqCmd(p, { acao: "remover_titular", vagaId: vLivre, revisao: await revisaoDa(vLivre), motivo: "Desistiu (sintético)" });
        const ind = await ofertaIndividual(p, vLivre, edu);
        const vista = await publico({ acao: "ver", segredo: ind.segredo });
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === cel)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        await prazoCurto(ind.ofertaId);
        assert.deepEqual(await venceDurante(edu, ind.ofertaId, () => publico({ acao: "aceitar", segredo: ind.segredo, termos: vista.termos })), pub.CONVITE_ENCERRADO);
        assert.equal(await estado(ind.ofertaId), "VENCIDA");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [ind.ofertaId])).n), 1);
        assert.equal(await estado(re.ofertaId), "ABERTA", "a reabertura segue valendo");
      }
      // Com duas vagas livres, o aceite da chamada não espera o cadastro de quem tem convite individual na vaga que não vai ocupar
      // (B1b-2 r2, P2 do Astra): só a vaga candidata (a âncora livre) tem as ofertas e os cadastros travados.
      {
        const p = await festaFormal(A);
        const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const gil = await prestador("Gil Item4c Sintético"), hel = await prestador("Hel Item4c Sintética");
        const r = await chamar(p, v, [gil]);
        await ofertaIndividual(p, v2, hel);
        const termos = await termosDe(segredoDe(r, gil));
        const { res, esperou } = await semEsperar(hel, () => publico({ acao: "aceitar", segredo: segredoDe(r, gil), termos }));
        assert.equal(esperou, false, "não espera o cadastro de quem tem convite na outra vaga");
        assert.deepEqual(res, { situacao: "ACEITA" });
        assert.equal(await titular(v), gil);
      }
      // Recusar a chamada não espera o cadastro de quem tem convite individual na vaga candidata (r3, P2 do Astra): a recusa muda
      // só a própria oferta. A única vaga livre está guardada por uma reabertura.
      {
        const p = await festaFormal(A);
        const [v, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const ari = await prestador("Ari Item4d Sintética"), bru = await prestador("Bru Item4d Sintético"), cel = await prestador("Cel Item4d Sintética"),
          gil = await prestador("Gil Item4d Sintético"), jon = await prestador("Jon Item4d Sintético");
        const r = await chamar(p, v, [ari, bru, cel, gil]);
        assert.deepEqual(await aceitar(segredoDe(r, ari)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(r, bru)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, cel))).situacao, "ESPERA");
        const vLivre = (await titular(v)) === bru ? v : v2;
        await eqCmd(p, { acao: "remover_titular", vagaId: vLivre, revisao: await revisaoDa(vLivre), motivo: "Desistiu (sintético)" });
        await ofertaIndividual(p, vLivre, jon);
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === cel)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        const tGil = await termosDe(segredoDe(r, gil));
        const { res, esperou } = await semEsperar(jon, () => publico({ acao: "recusar", segredo: segredoDe(r, gil), termos: tGil }));
        assert.equal(esperou, false, "a recusa não espera o cadastro de terceiro");
        assert.deepEqual(res, { situacao: "RECUSADA" });
        assert.equal(await estado(r.convites.find((x) => x.prestadorId === gil)!.ofertaId), "RECUSADA");
      }

    });

    await t.test("B1b-2 item 5: a reabertura ABERTA vence enquanto o painel espera o cadastro da próxima", async () => {
      // Não conta mais como aguardando.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const olga = await prestador("Olga Item5 Sintética"), bia = await prestador("Bia Item5 Sintética"), caio = await prestador("Caio Item5 Sintético");
        const r = await chamar(p, v, [olga, bia, caio]);
        assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
        assert.equal((await aceitar(segredoDe(r, caio))).situacao, "ESPERA");
        await eqCmd(p, { acao: "remover_titular", vagaId: v, revisao: await revisaoDa(v), motivo: "Desistiu (sintético)" });
        // Reserva aprovada de outra pessoa, elegível como próxima quando a vaga não estiver guardada (B1b-2 r2, P2 do Astra).
        const duda = await prestador("Duda Item5 Sintética");
        const lista = (await ler(p)).vagas.find((x) => x.vagaId === v)!.lista;
        const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId: v, lista, revisao: await revisaoDa(v), prestadorId: duda }) as { reservaId: string };
        await cmd(p, { acao: "aprovar_reserva", vagaId: v, lista: (await ler(p)).vagas.find((x) => x.vagaId === v)!.lista, revisao: await revisaoDa(v), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v, ofertaId: r.convites.find((x) => x.prestadorId === bia)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        assert.equal((await chamadaLida(p, r.chamadaId)).aguardandoResposta, 1);
        assert.equal((await ler(p)).vagas.find((x) => x.vagaId === v)!.proxima, null, "guardada: sem próxima");
        await prazoCurto(re.ofertaId);
        const painel = await venceDurante(caio, re.ofertaId, () => ler(p));
        const lida = painel.chamadas!.find((x) => x.chamadaId === r.chamadaId)!;
        const vaga = painel.vagas.find((x) => x.vagaId === v)!;
        assert.equal((vaga.proxima as { nome?: string } | null)?.nome, "Duda Item5 Sintética", "na mesma resposta, a vaga já indica a próxima");
        assert.notEqual(vaga.oQueFazer, "Chamada em andamento: acompanhe as respostas na chamada desta função.");
        assert.equal(lida.aguardandoResposta, 0, "a reaberta vencida na espera não conta");
        assert.equal(lida.espera.find((x) => x.nome.startsWith("Caio"))?.podeReabrir, true, JSON.stringify(lida.espera));
        assert.notEqual(lida.aviso, null);
      }
      // O prazo da reabertura passa enquanto o painel monta a resposta (r3, P2 do Astra): chamadas, vagas e guardas retratam o mesmo
      // instante, lido uma vez depois das travas. A espera é forçada na primeira consulta de reservas depois de chamadasDaFesta (B1b-3,
      // P3 do Astra na r4 da B1b-2): a reabertura estava viva no instante capturado, e a resposta inteira a mostra viva.
      {
        const p = await festaFormal(A);
        // Âncora ocupada e reserva aprovada na segunda vaga (r2 da B1b-3, P3 do Astra): só a guarda segura a próxima ali.
        const [v1, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const olga = await prestador("Olga Item5b Sintética"), duo = await prestador("Duo Item5b Sintético");
        const bia = await prestador("Bia Item5b Sintética"), caio = await prestador("Caio Item5b Sintético");
        const r = await chamar(p, v1, [olga, duo, bia, caio]);
        assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(r, duo)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
        assert.equal((await aceitar(segredoDe(r, caio))).situacao, "ESPERA");
        await eqCmd(p, { acao: "remover_titular", vagaId: v2, revisao: await revisaoDa(v2), motivo: "Desistiu (sintético)" });
        assert.ok(await titular(v1), "a âncora segue ocupada");
        const duda = await prestador("Duda Item5b Sintética");
        const listaV2 = async () => (await ler(p)).vagas.find((x) => x.vagaId === v2)!.lista;
        const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId: v2, lista: await listaV2(), revisao: await revisaoDa(v2), prestadorId: duda }) as { reservaId: string };
        await cmd(p, { acao: "aprovar_reserva", vagaId: v2, lista: await listaV2(), revisao: await revisaoDa(v2), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: r.convites.find((x) => x.prestadorId === bia)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        await prazoCurto(re.ofertaId);
        const original = c1.query;
        let dormiu = false, relogios = 0;
        (c1 as unknown as { query: unknown }).query = async (...args: unknown[]) => {
          const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text;
          if (sql === "SELECT clock_timestamp()::text AS agora") relogios++;
          if (!dormiu && relogios >= 2 && sql?.includes("FROM festa_vaga_reservas r JOIN prestadores p")) { dormiu = true; await prazoPassou(re.ofertaId, true); }
          return (original as (...a: unknown[]) => unknown).apply(c1, args);
        };
        let painel: Awaited<ReturnType<typeof ler>>;
        try { painel = await ler(p); } finally { c1.query = original; }
        assert.ok(dormiu, "o painel passou pela espera depois das chamadas");
        const lida = painel.chamadas!.find((x) => x.chamadaId === r.chamadaId)!;
        assert.equal(lida.convites.find((x) => x.ofertaId === re.ofertaId)?.estado, "ABERTA", "no instante capturado a reaberta estava no prazo");
        assert.equal(lida.aguardandoResposta, 1);
        assert.equal(lida.espera.find((x) => x.nome.startsWith("Caio"))?.podeReabrir, false, JSON.stringify(lida.espera));
        assert.equal(painel.vagas.find((x) => x.vagaId === v2)!.proxima, null, "a vaga livre, no mesmo instante, segue guardada e sem próxima");
        // Leitura seguinte, sem mexer no prazo: a reaberta venceu e a vaga livre indica a reserva aprovada.
        const depois = (await ler(p)).vagas.find((x) => x.vagaId === v2)!;
        assert.equal((depois.proxima as { nome?: string } | null)?.nome, "Duda Item5b Sintética", JSON.stringify(depois));
      }
      // Relógio do painel controlado num instante conhecido T (B1b-3, P3 do Astra na r4 da B1b-2 e na r1 da B1b-3): a reaberta vence
      // um microssegundo depois de T, a espera de Caio um microssegundo antes, no mesmo milissegundo. A âncora fica ocupada e a
      // vaga guardada é a outra, com uma reserva aprovada: só a guarda (vagasGuardadas) segura a próxima ali.
      {
        const p = await festaFormal(A);
        const [v1, v2] = await grupo(p, 2, { valorCentavos: 15000 });
        const olga = await prestador("Olga Item5c Sintética"), duo = await prestador("Duo Item5c Sintético");
        const bia = await prestador("Bia Item5c Sintética"), caio = await prestador("Caio Item5c Sintético");
        const r = await chamar(p, v1, [olga, duo, bia, caio]);
        assert.deepEqual(await aceitar(segredoDe(r, olga)), { situacao: "ACEITA" });
        assert.deepEqual(await aceitar(segredoDe(r, duo)), { situacao: "ACEITA" });
        assert.equal((await aceitar(segredoDe(r, bia))).situacao, "ESPERA");
        assert.equal((await aceitar(segredoDe(r, caio))).situacao, "ESPERA");
        await eqCmd(p, { acao: "remover_titular", vagaId: v2, revisao: await revisaoDa(v2), motivo: "Desistiu (sintético)" });
        assert.ok(await titular(v1), "a âncora segue ocupada");
        const duda = await prestador("Duda Item5c Sintética");
        const listaV2 = async () => (await ler(p)).vagas.find((x) => x.vagaId === v2)!.lista;
        const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId: v2, lista: await listaV2(), revisao: await revisaoDa(v2), prestadorId: duda }) as { reservaId: string };
        await cmd(p, { acao: "aprovar_reserva", vagaId: v2, lista: await listaV2(), revisao: await revisaoDa(v2), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
        const oCaio = r.convites.find((x) => x.prestadorId === caio)!.ofertaId;
        const re = await cmd(p, { acao: "reabrir_espera", vagaId: v1, ofertaId: r.convites.find((x) => x.prestadorId === bia)!.ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        segredos.push(re.segredo);
        // T no futuro, para nenhum relógio de verdade vencer as duas ofertas durante o teste.
        const T = (await um("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC' + interval '1 hour', 'YYYY-MM-DD HH24:MI:SS') || '.123456+00' AS t")).t as string;
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = $2::timestamptz + interval '1 microsecond' WHERE id = $1::uuid", [re.ofertaId, T]);
          await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = $2::timestamptz - interval '1 microsecond' WHERE id = $1::uuid", [oCaio, T]);
        });
        // Convites individuais (sem chamada nem guarda) no mesmo relógio: a situação da vaga sai da comparação do painel.
        const q = await festaFormal(A);
        const [w1, w2] = await grupo(q, 2, { valorCentavos: 15000 });
        const i1 = await ofertaIndividual(q, w1, await prestador("Ana Item5c Sintética"));
        const i2 = await ofertaIndividual(q, w2, await prestador("Rui Item5c Sintético"));
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = $2::timestamptz + interval '1 microsecond' WHERE id = $1::uuid", [i1.ofertaId, T]);
          await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = $2::timestamptz - interval '1 microsecond' WHERE id = $1::uuid", [i2.ofertaId, T]);
        });
        const original = c1.query;
        let relogios = 0;
        (c1 as unknown as { query: unknown }).query = async (...args: unknown[]) => {
          const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text;
          const res = await (original as (...a: unknown[]) => Promise<{ rows: Array<{ agora?: string }> }>).apply(c1, args);
          if (sql === "SELECT clock_timestamp()::text AS agora") { relogios++; return { ...res, rows: [{ agora: T }] }; }
          return res;
        };
        let painel: Awaited<ReturnType<typeof ler>>, individual: Awaited<ReturnType<typeof ler>>;
        try { painel = await ler(p); individual = await ler(q); } finally { c1.query = original; }
        assert.equal(individual.vagas.find((x) => x.vagaId === w1)!.situacao, "AGUARDANDO", "individual um microssegundo depois de T: no prazo");
        assert.equal(individual.vagas.find((x) => x.vagaId === w2)!.situacao, "VENCIDA", "individual um microssegundo antes de T: vencida");
        assert.ok(relogios >= 2, "o painel leu o relógio controlado");
        const lida = painel.chamadas!.find((x) => x.chamadaId === r.chamadaId)!;
        assert.equal(lida.convites.find((x) => x.ofertaId === re.ofertaId)?.estado, "ABERTA", "prazo um microssegundo depois de T: no prazo");
        assert.equal(lida.convites.find((x) => x.ofertaId === oCaio)?.estado, "VENCIDA", "prazo um microssegundo antes de T: vencida");
        assert.equal(lida.aguardandoResposta, 1);
        assert.equal(lida.espera.length, 0, JSON.stringify(lida.espera));
        assert.equal(painel.vagas.find((x) => x.vagaId === v2)!.proxima, null, "a vaga livre segue guardada para a reaberta");
        // Vencida a reaberta de verdade, a leitura seguinte indica a reserva aprovada na vaga livre.
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [re.ofertaId]);
        });
        assert.equal(((painel = await ler(p)).vagas.find((x) => x.vagaId === v2)!.proxima as { nome?: string } | null)?.nome, "Duda Item5c Sintética", JSON.stringify(painel.vagas.find((x) => x.vagaId === v2)));
      }
    });

    await t.test("B1b-3 P2-1: a chamada anterior vence enquanto a nova chamada espera o cadastro", async () => {
      // Sem a correção, o conjunto das chamadas vivas era montado antes da espera e recusava com "já foi chamada para esta função".
      const p = await festaFormal(A);
      const [v] = await grupo(p, 1, { valorCentavos: 15000 });
      const lua = await prestador("Lua B1b3 Sintética");
      const r1 = await chamar(p, v, [lua]);
      const o1 = r1.convites[0].ofertaId;
      await prazoCurto(o1);
      const rev = await revisaoDa(v);
      const r2 = await venceDurante(lua, o1, () => cmd(p, { acao: "chamar_pessoas", vagaId: v, revisao: rev, pessoas: [lua], prazoMinutos: 120, confirmarAvisos: true })) as unknown as Chamada;
      for (const x of r2.convites) if (x.segredo) segredos.push(x.segredo);
      assert.equal(r2.convites.length, 1);
      assert.equal(await estado(o1), "VENCIDA", "a anterior vira VENCIDA na mesma transação");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [o1])).n), 1);
      assert.equal(await estado(r2.convites[0].ofertaId), "ABERTA");
    });

    await t.test("B1b-3 r1: a nova chamada não espera o cadastro de terceiro e decide a duplicidade num só instante", async () => {
      // Terceiro: a oferta de Bo vence enquanto a chamada de Lua espera o cadastro de Lua; com o cadastro de Bo travado noutra
      // conexão, a chamada termina sem esperar e a oferta de Bo fica para quem trava o cadastro dele.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const bo = await prestador("Bo Terceiro Sintético"), lua = await prestador("Lua Terceiro Sintética");
        const oBo = (await chamar(p, v, [bo])).convites[0].ofertaId;
        await prazoCurto(oBo);
        const rev = await revisaoDa(v);
        const pid1 = await pid(c1), pid3 = await pid(c3);
        let pendente: Promise<Chamada> | null = null, esperou = false;
        await c2.query("BEGIN");
        try {
          await c2.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [bo]);
          await c3.query("BEGIN");
          try {
            await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [lua]);
            pendente = cmd(p, { acao: "chamar_pessoas", vagaId: v, revisao: rev, pessoas: [lua], prazoMinutos: 120, confirmarAvisos: true }) as unknown as Promise<Chamada>;
            pendente.catch(() => undefined);
            await esperarBloqueio(c2, pid1, pid3);
            await prazoPassou(oBo, true);
          } finally { await c3.query("ROLLBACK"); }
          const marca = Symbol("esperou");
          esperou = (await Promise.race([pendente, new Promise((ok) => setTimeout(() => ok(marca), 4000))])) === marca;
        } finally { await c2.query("ROLLBACK"); }
        const r2 = await pendente!;
        for (const x of r2.convites) if (x.segredo) segredos.push(x.segredo);
        assert.equal(esperou, false, "a chamada de Lua não espera o cadastro de Bo");
        assert.equal(r2.convites.length, 1);
        assert.equal(await estado(oBo), "ABERTA", "a oferta de Bo fica para quem trava o cadastro dele");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oBo])).n), 0);
      }
      // Oferta de terceiro já vencida antes da chamada, com o cadastro dele travado noutra conexão: a chamada também não espera.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const bo = await prestador("Bo Vencido Sintético"), lua = await prestador("Lua Vencido Sintética");
        const oBo = (await chamar(p, v, [bo])).convites[0].ofertaId;
        await prazoCurto(oBo);
        await prazoPassou(oBo, true);
        const rev = await revisaoDa(v);
        const { res, esperou } = await semEsperar(bo, () => cmd(p, { acao: "chamar_pessoas", vagaId: v, revisao: rev, pessoas: [lua], prazoMinutos: 120, confirmarAvisos: true }) as unknown as Promise<Chamada>);
        for (const x of res.convites) if (x.segredo) segredos.push(x.segredo);
        assert.equal(esperou, false, "a chamada de Lua não espera o cadastro de Bo");
        assert.equal(await estado(oBo), "ABERTA");
      }
      // Afastada de terceiro (r2 da B1b-3, P2 do Astra): Bo tem convite da chamada, foi escalado direto numa vaga de outra tarefa, e
      // essa vaga foi editada para entrar no grupo. Com o cadastro de Bo travado noutra conexão, chamar só Lua não espera e não mexe
      // no convite de Bo, no prazo ou já vencido.
      for (const vencida of [false, true]) {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const x = await novaVaga(p, { valorCentavos: 15000, tarefas: "Outra tarefa" });
        const bo = await prestador(vencida ? "Bo Afastado Vencido Sintético" : "Bo Afastado Sintético");
        const lua = await prestador(vencida ? "Lua Afastada Vencida Sintética" : "Lua Afastada Sintética");
        const oBo = (await chamar(p, v, [bo])).convites[0].ofertaId;
        await eqCmd(p, { acao: "designar", vagaId: x, revisao: await revisaoDa(x), prestadorId: bo, confirmarAvisos: true });
        assert.equal(await estado(oBo), "ABERTA", "fora do grupo, a designação não encerra o convite");
        await eqCmd(p, { acao: "editar_vaga", vagaId: x, revisao: await revisaoDa(x), funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true });
        if (vencida) { await prazoCurto(oBo); await prazoPassou(oBo, true); }
        const rev = await revisaoDa(v);
        const { res, esperou } = await semEsperar(bo, () => cmd(p, { acao: "chamar_pessoas", vagaId: v, revisao: rev, pessoas: [lua], prazoMinutos: 120, confirmarAvisos: true }) as unknown as Promise<Chamada>);
        for (const c of res.convites) if (c.segredo) segredos.push(c.segredo);
        assert.equal(esperou, false, "a chamada de Lua não espera o cadastro de Bo");
        assert.equal(await estado(oBo), "ABERTA", "o convite de Bo fica para quem trava o cadastro dele");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo IN ('OFERTA_VENCIDA','OFERTA_REVOGADA')", [oBo])).n), 0);
      }
      // O próprio Bo chamado para outro grupo livre da mesma função (r3 da B1b-3, P3 do Astra): a afastada dele vence enquanto a
      // chamada espera o cadastro. A chamada segue, a afastada vira VENCIDA com um OFERTA_VENCIDA e nada é revogado.
      {
        const p = await festaFormal(A);
        const [v] = await grupo(p, 1, { valorCentavos: 15000 });
        const x = await novaVaga(p, { valorCentavos: 15000, tarefas: "Outra tarefa" });
        const livre = await novaVaga(p, { valorCentavos: 15000, horaInicio: "20:00", horaFim: "23:00" });
        const bo = await prestador("Bo Afastado Chamado Sintético");
        const oBo = (await chamar(p, v, [bo])).convites[0].ofertaId;
        await eqCmd(p, { acao: "designar", vagaId: x, revisao: await revisaoDa(x), prestadorId: bo, confirmarAvisos: true });
        await eqCmd(p, { acao: "editar_vaga", vagaId: x, revisao: await revisaoDa(x), funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true });
        assert.equal(await estado(oBo), "ABERTA");
        await prazoCurto(oBo);
        const rev = await revisaoDa(livre);
        const res = await venceDurante(bo, oBo, () => cmd(p, { acao: "chamar_pessoas", vagaId: livre, revisao: rev, pessoas: [bo], prazoMinutos: 120, confirmarAvisos: true }) as unknown as Promise<Chamada>);
        for (const c of res.convites) if (c.segredo) segredos.push(c.segredo);
        assert.equal(res.convites.length, 1, "a nova chamada de Bo foi feita");
        assert.equal(await estado(oBo), "VENCIDA");
        const tipos = (await c2.query("SELECT tipo FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo IN ('OFERTA_VENCIDA','OFERTA_REVOGADA')", [oBo])).rows.map((x) => x.tipo);
        assert.deepEqual(tipos, ["OFERTA_VENCIDA"]);
      }
      // Instante único: a oferta de Lua na segunda vaga do grupo vence logo depois do vencimento das ofertas do grupo. Ela estava
      // no prazo nesse instante, então a chamada recusa a duplicidade, sem vencimento a meio caminho e sem evento.
      {
        const p = await festaFormal(A);
        // A oferta de Lua fica na vaga de maior UUID (r2 da B1b-3, P3 do Astra): uma varredura vaga a vaga a veria depois da barreira.
        const [v1, v2] = (await grupo(p, 2, { valorCentavos: 15000 })).sort();
        const lua = await prestador("Lua Instante Sintética");
        const oLua = (await chamar(p, v2, [lua])).convites[0].ofertaId;
        const rev = await revisaoDa(v1);
        await prazoCurto(oLua);
        const original = c1.query;
        let travouPessoas = false, venceu = false;
        (c1 as unknown as { query: unknown }).query = async (...args: unknown[]) => {
          const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
          const res = await (original as (...a: unknown[]) => Promise<unknown>).apply(c1, args);
          if (sql.includes("FROM prestadores WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE")) travouPessoas = true;
          else if (travouPessoas && !venceu && sql.includes("SET estado='VENCIDA'")) {
            venceu = true;
            await prazoPassou(oLua, true);
          }
          return res;
        };
        try {
          await assert.rejects(cmd(p, { acao: "chamar_pessoas", vagaId: v1, revisao: rev, pessoas: [lua], prazoMinutos: 120, confirmarAvisos: true }), /já foi chamada para esta função/);
        } finally { c1.query = original; }
        assert.ok(venceu, "o prazo passou logo depois do vencimento do grupo");
        assert.equal(await estado(oLua), "ABERTA");
        assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oLua])).n), 0);
      }
    });

    await t.test("B1b-3 P2-3: escala que começa no último microssegundo do turno é conflito na emissão e no aceite", async () => {
      const com182 = !!(await um("SELECT 1 AS ok FROM pg_constraint WHERE conname = 'kidmais182_vagas_minuto_check' AND conrelid = 'public.festa_vagas'::regclass"));
      const microssegundo = (vagaId: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [vagaId]);
      });
      const turno = { valorCentavos: 15000, horaInicio: "18:00", horaFim: "22:00" };
      const depois = { funcao: "Garçom", valorCentavos: 15000, horaInicio: "22:00", horaFim: "23:00" };
      if (com182) {
        // Com a 182 o fim fracionário não chega ao banco.
        const p0 = await festaFormal(A);
        await assert.rejects(microssegundo(await novaVaga(p0, turno)), (e: unknown) => (e as { code?: string }).code === "23514");
        return;
      }
      const temConflito = (x: unknown) => Array.isArray((x as { avisos?: unknown }).avisos) && ((x as { avisos: Array<{ tipo?: string }> }).avisos).some((a) => a.tipo === "CONFLITO");
      const designar = async (p: Festa, vagaId: string, prestadorId: string) => eqCmd(p, { acao: "designar", vagaId, revisao: await revisaoDa(vagaId), prestadorId, confirmarAvisos: true });
      // Aceite da chamada: a escala das 22:00:00 entrou depois da emissão.
      {
        const p = await festaFormal(A);
        const w = await novaVaga(p, turno);
        await microssegundo(w);
        const x = await novaVaga(p, depois);
        const kai = await prestador("Kai P23 Sintético");
        const r = await chamar(p, w, [kai]);
        await designar(p, x, kai);
        assert.deepEqual(await aceitar(segredoDe(r, kai)), pub.NAO_CONFIRMADO, "conflito novo: não confirma");
        assert.equal(await estado(r.convites[0].ofertaId), "ABERTA");
        assert.equal(await titular(w), undefined);
      }
      // Aceite do convite individual.
      {
        const q = await festaFormal(A);
        const w = await novaVaga(q, turno);
        await microssegundo(w);
        const x = await novaVaga(q, depois);
        const leo = await prestador("Leo P23 Sintético");
        const ind = await ofertaIndividual(q, w, leo);
        await designar(q, x, leo);
        assert.deepEqual(await aceitar(ind.segredo), pub.NAO_CONFIRMADO, "conflito novo no individual: não confirma");
        assert.equal(await estado(ind.ofertaId), "ABERTA");
        assert.equal(await titular(w), undefined);
      }
      // Emissão (chamada e convite individual): a escala das 22:00:00 já existe e aparece como conflito.
      {
        const s = await festaFormal(A);
        const w = await novaVaga(s, turno);
        await microssegundo(w);
        const x = await novaVaga(s, depois), x2 = await novaVaga(s, depois);
        const mia = await prestador("Mia P23 Sintética"), nico = await prestador("Nico P23 Sintético");
        await designar(s, x, mia);
        await designar(s, x2, nico);
        await assert.rejects(cmd(s, { acao: "chamar_pessoas", vagaId: w, revisao: await revisaoDa(w), pessoas: [mia], prazoMinutos: 120, confirmarAvisos: false }), temConflito);
        const lista = (await ler(s)).vagas.find((y) => y.vagaId === w)!.lista;
        const { reservaId } = await cmd(s, { acao: "adicionar_reserva", vagaId: w, lista, revisao: await revisaoDa(w), prestadorId: nico }) as { reservaId: string };
        await cmd(s, { acao: "aprovar_reserva", vagaId: w, lista: (await ler(s)).vagas.find((y) => y.vagaId === w)!.lista, revisao: await revisaoDa(w), reservaId, valorCentavos: 18000, compensacaoCentavos: 0 });
        const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a;
        await assert.rejects(cmd(s, { acao: "criar_oferta", vagaId: w, revisao: await revisaoDa(w), reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: false }), temConflito);
      }
      // Token do conflito em microssegundos (B1b-3 r1, P2 do Astra): a escala confirmada começa às 22:00:00.000001; se ela muda um
      // microssegundo, mantendo a designação, o aceite não reconhece a confirmação. Sem mudança, o mesmo token confirma.
      for (const muda of [true, false]) {
        const u = await festaFormal(A);
        const w = await novaVaga(u, turno);
        const x = await novaVaga(u, depois);
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vagas SET fim = fim + interval '2 microseconds' WHERE id = $1::uuid", [w]);
          await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '1 microsecond' WHERE id = $1::uuid", [x]);
        });
        const zoe = await prestador(muda ? "Zoe P23 Sintética" : "Ivo P23 Sintético");
        await designar(u, x, zoe);
        const pedido = { acao: "chamar_pessoas", vagaId: w, revisao: await revisaoDa(w), pessoas: [zoe], prazoMinutos: 120 };
        let vistos: string[] = [];
        await assert.rejects(cmd(u, { ...pedido, confirmarAvisos: false }), (e: unknown) => {
          vistos = ((e as { avisos?: Array<{ conflitoVisto?: string }> }).avisos ?? []).flatMap((a) => a.conflitoVisto ? [a.conflitoVisto] : []);
          return vistos.length === 1;
        });
        assert.match(vistos[0].split("|")[1], /000001$/, "o token leva os microssegundos do início");
        const r = await cmd(u, { ...pedido, confirmarAvisos: true, conflitosVistos: vistos }) as unknown as Chamada;
        for (const c of r.convites) if (c.segredo) segredos.push(c.segredo);
        if (muda) await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vagas SET inicio = inicio - interval '1 microsecond' WHERE id = $1::uuid", [x]);
        });
        assert.deepEqual(await aceitar(segredoDe(r, zoe)), muda ? pub.NAO_CONFIRMADO : { situacao: "ACEITA" }, muda ? "intervalo mudou um microssegundo" : "o mesmo intervalo confirma");
      }
      // Token gravado pela versão anterior, em milissegundos (r2 da B1b-3, P2 do Astra): a escala confirmada começava às
      // 20:00:00.000001 e o token antigo guardou 20:00:00.000Z. Uma edição pela tela leva a escala às 20:00 em ponto mantendo a
      // designação: o aceite pede nova confirmação. Escala em minuto cheio, sem edição, segue confirmada pelo token antigo.
      // Salvar a vaga sem mudar o turno (mesmos dados ou só as tarefas) mantém o aceite legado (r3, P2 do Astra); evento antigo, sem
      // a marca turnoMudou, pede nova confirmação.
      const modos = [
        { nome: "Micro", us: true, salvar: "Bar" as string | null, limpa: false, aceita: false },
        { nome: "Intacta", us: false, salvar: null, limpa: false, aceita: true },
        { nome: "Igual", us: false, salvar: "Recreação", limpa: false, aceita: true },
        { nome: "Tarefas", us: false, salvar: "Bar", limpa: false, aceita: true },
        { nome: "Antigo", us: false, salvar: "Recreação", limpa: true, aceita: false },
      ];
      for (const m of modos) {
        const u = await festaFormal(A);
        const w = await novaVaga(u, turno);
        const x = await novaVaga(u, { funcao: "Garçom", valorCentavos: 15000, horaInicio: "20:00", horaFim: "23:00" });
        if (m.us) await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '1 microsecond' WHERE id = $1::uuid", [x]);
        });
        const kim = await prestador("Kim Legado " + m.nome + " Sintético");
        await designar(u, x, kim);
        const pedido = { acao: "chamar_pessoas", vagaId: w, revisao: await revisaoDa(w), pessoas: [kim], prazoMinutos: 120 };
        let vistos: string[] = [];
        await assert.rejects(cmd(u, { ...pedido, confirmarAvisos: false }), (e: unknown) => {
          vistos = ((e as { avisos?: Array<{ conflitoVisto?: string }> }).avisos ?? []).flatMap((a) => a.conflitoVisto ? [a.conflitoVisto] : []);
          return vistos.length === 1;
        });
        const r = await cmd(u, { ...pedido, confirmarAvisos: true, conflitosVistos: vistos }) as unknown as Chamada;
        for (const c of r.convites) if (c.segredo) segredos.push(c.segredo);
        const legado = vistos[0].split("|").map((s, i) => i === 0 ? s : new Date(Number(BigInt(s) / 1000n)).toISOString()).join("|");
        assert.match(legado, /\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET conflitos_autorizados = ARRAY[$2]::text[] WHERE id = $1::uuid", [r.convites[0].ofertaId, legado]);
        });
        if (m.salvar !== null) {
          await eqCmd(u, { acao: "editar_vaga", vagaId: x, revisao: await revisaoDa(x), funcao: "Garçom", tarefas: m.salvar, data: u.data, horaInicio: "20:00", horaFim: "23:00", confirmarAvisos: true });
          const ev = await um("SELECT dados->>'turnoMudou' AS t FROM festa_equipe_eventos WHERE vaga_id = $1::uuid AND tipo = 'VAGA_ATUALIZADA' ORDER BY criado_em DESC LIMIT 1", [x]);
          assert.equal(ev.t, m.us ? "true" : "false", m.nome + ": o evento diz se os extremos mudaram");
        }
        if (m.us) assert.equal(Number((await um("SELECT extract(microseconds FROM inicio)::int % 1000000 AS us FROM festa_vagas WHERE id = $1::uuid", [x])).us), 0, "a edição levou a escala às 20:00 em ponto");
        if (m.limpa) await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_equipe_eventos SET dados = dados - 'turnoMudou' WHERE vaga_id = $1::uuid AND tipo = 'VAGA_ATUALIZADA'", [x]);
        });
        assert.deepEqual(await aceitar(segredoDe(r, kim)), m.aceita ? { situacao: "ACEITA" } : pub.NAO_CONFIRMADO, m.nome);
      }
    });

    await t.test("B1b-3 r3: exatamente 50 conflitos confirmados cabem na oferta e o aceite confirma", async () => {
      const data = dataUnica();
      const u = await festaFormal(A, data);
      const w = await novaVaga(u, { valorCentavos: 15000, horaInicio: "18:00", horaFim: "22:00" });
      const kim = await prestador("Kim Cinquenta Sintético");
      for (let f = 0; f < 2; f++) {
        const o = await festaFormal(A, data);
        for (let k = 0; k < 25; k++) {
          const x = await novaVaga(o, { funcao: "Garçom", valorCentavos: 15000, horaInicio: "19:00", horaFim: "21:00" });
          await eqCmd(o, { acao: "designar", vagaId: x, revisao: await revisaoDa(x), prestadorId: kim, confirmarAvisos: true });
        }
      }
      const pedido = { acao: "chamar_pessoas", vagaId: w, revisao: await revisaoDa(w), pessoas: [kim], prazoMinutos: 120 };
      let vistos: string[] = [];
      await assert.rejects(cmd(u, { ...pedido, confirmarAvisos: false }), (e: unknown) => {
        vistos = ((e as { avisos?: Array<{ conflitoVisto?: string }> }).avisos ?? []).flatMap((a) => a.conflitoVisto ? [a.conflitoVisto] : []);
        return true;
      });
      assert.equal(vistos.length, 50);
      const r = await cmd(u, { ...pedido, confirmarAvisos: true, conflitosVistos: vistos }) as unknown as Chamada;
      for (const c of r.convites) if (c.segredo) segredos.push(c.segredo);
      const gravado = await um("SELECT cardinality(conflitos_autorizados) AS n, octet_length(array_to_string(conflitos_autorizados, ',')) AS b FROM festa_vaga_ofertas WHERE id = $1::uuid", [r.convites[0].ofertaId]);
      assert.equal(Number(gravado.n), 50);
      assert.ok(Number(gravado.b) <= 50 * 87, String(gravado.b));
      assert.deepEqual(await aceitar(segredoDe(r, kim)), { situacao: "ACEITA" });
    });

    await t.test("segredo do link nunca aparece em log nem em linha do banco (só o hash)", async () => {
      assert.ok(segredos.length >= 10, `segredos exercitados: ${segredos.length}`);
      const texto = log.join("\n");
      for (const s of segredos) assert.ok(!texto.includes(s), "segredo em log");
      const banco = (await um(`SELECT concat_ws('|', (SELECT string_agg(t::text, '|') FROM festa_vaga_ofertas t), (SELECT string_agg(t::text, '|') FROM festa_equipe_convite_eventos t),
        (SELECT string_agg(t::text, '|') FROM festa_vaga_aceites t), (SELECT string_agg(t::text, '|') FROM festa_vaga_reservas t)) AS x`)).x as string;
      for (const s of segredos) assert.ok(!banco.includes(s), "segredo gravado");
    });
  } finally {
    for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = originais[k];
    delete global.__kidmaisPgPool;
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c);
  }
});
