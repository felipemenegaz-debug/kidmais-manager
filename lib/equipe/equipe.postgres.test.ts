import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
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
import { cliente, cod, comercial, empresa, executor, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * Equipe da festa (M02-F1, 167) pelo SERVIÇO REAL no PostgreSQL DESCARTÁVEL (modelo 167), com dados COMMITADOS e três
 * conexões: c1 e c2 são as "duas telas" (pool da aplicação roteado por AsyncLocalStorage), c3 grava fixtures e observa.
 * Fixtures 100% sintéticas. Contrato formalizado (versão, documento, edição, fluxo e Festa) e plano da assinatura gravados
 * com session_replication_role = replica numa transação própria (precedente: satisfacao-cancelamento.postgres.test.ts):
 * as guardas da formalização e da assinatura não são o objeto aqui. O cancelamento é o real (comandarFesta).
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
// A equipe só age com a chave ligada (C1: desligada, nenhum caminho consulta tabela da equipe).
process.env.EQUIPE_ENABLED = "true";
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${"x".repeat(24)}`;

type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type R = Record<string, unknown>;
type Vaga = { id: string; revisao: number; funcao: string; encerrada: boolean; foraDoHorario: boolean; valorCentavos?: number | null;
  revisar: null | { antes: R; depois: R }; titular: null | { prestadorId: string; nome: string; valorCentavos?: number | null; aConfirmar?: boolean; conflitos: R[] };
  historico: Array<{ prestadorId: string; nome: string; fim: string | null; motivoFim: string | null; valorCentavos?: number | null; aConfirmar?: boolean }> };
type Equipe = { versaoId: string; veValores: boolean; podeOperar: boolean; vagas: Vaga[]; pendentes: R; previsto: R & { texto?: string; vagasDescobertas: number };
  eventos: Array<{ tipo: string; dados: R; valores?: R | null }> };
type Servico = {
  consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<Equipe>;
  comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  consultarPrestadores(ctx: Ctx, f?: { busca?: string | null; incluirInativos?: boolean }): Promise<{ total: number; prestadores: Array<R & { id: string; revisao: number }> }>;
  comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string; revisao: number }>;
  MSG_TELA_ANTIGA_FESTA: string; MSG_TELA_ANTIGA_VAGA: string; MSG_SO_GESTAO_VALOR: string;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };
type Financeiro = { financeiroDaFesta(tx: unknown, empresaId: string, festaId: string, hoje: string, incluidas?: boolean): Promise<R> };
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

test("M02-F1: equipe da festa pelo serviço real (aceite e casos negativos)", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c2 = await conectarDescartavel({ travar: false });
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  /** SQL capturado (prova 1): toda consulta das duas telas e do pool da aplicação enquanto não for null. */
  let capturado: string[] | null = null;
  let barreira: { conexao: Client; trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (c: Client) => ({ async query(sql: string, v?: unknown[]) {
    capturado?.push(sql);
    const r = await c.query(sql, v);
    if (barreira && barreira.conexao === c && barreira.trecho.test(sql)) { const b = barreira; barreira = null; b.chegou.liberar(); await b.seguir.p; }
    return r;
  }, release() {} });
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => { capturado?.push(sql); return (tela.getStore() ?? c1).query(sql, v); }, connect: async () => conexaoDa(tela.getStore() ?? c1) };
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  try {
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Servico;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const fin = exigirCjs(resolve(raiz, "lib/financeiro/servico.ts")) as Financeiro;
    const planos = exigirCjs(resolve(raiz, "lib/assinatura/limites-usuarios.ts")) as Planos;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];

    // ---------------------------------------------------------------- fixtures
    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@equipe.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture equipe')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, token, membership, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Equipe A sintético"), B = await empresa(c3, "Buffet Equipe B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gA2 = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A segunda tela");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const leA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta A");
    const semA = await pessoa(A, "ADMINISTRATIVO", [], "Sem capacidade A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");

    let dia = 0, tel = 0;
    const bases = new Map<string, Awaited<ReturnType<typeof comercial>>>([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.UTC(2027, 0, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, ini = "15:00", fim = "19:00", data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Equipe Sintética", `55119888${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@equipe.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, ini, fim);
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% equipe ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("equipe").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data };
      });
    }
    /** Remarcação: nova versão vigente com outra data/horário (atalho de FIXTURE; a formalização real não é o objeto aqui). */
    async function remarcar(p: { contrato: string; f: string }, data: string, ini: string, fim: string) {
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const n = Number((await um("SELECT max(numero_versao) AS n FROM contrato_versoes WHERE contrato_id = $1::uuid", [p.contrato])).n) + 1;
        const snapshot = snapshotDe(p.f, data, ini, fim);
        await c3.query("UPDATE contrato_versoes SET status = 'SUBSTITUIDA', substituido_em = now() WHERE contrato_id = $1::uuid AND status = 'ASSINADA'", [p.contrato]);
        const v = (await c3.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, $2, 'ASSINADA', $3::jsonb, $4, now(), 1, $5, 'OTP') RETURNING id::text AS id`, [p.contrato, n, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)])).rows[0].id;
        await c3.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [p.contrato, v]);
        await c3.query("UPDATE contratos SET versao_atual = $2 WHERE id = $1::uuid", [p.contrato, n]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return v;
      });
    }
    async function plano(e: string, nome: "ESSENCIAL" | "PROFISSIONAL" | "PREMIUM") {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), $2, 'MENSAL', 'teste-167', 9700, 9700, $3) RETURNING id::text AS id`, [e, nome, gA.u])).rows[0].id;
        await c3.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $2 WHERE id = $1`, [k, cod("pay_")]);
        await c3.query(`INSERT INTO empresa_assinaturas (empresa_id, plano, situacao, ciclo, periodo_atual_fim, teste_inicio, teste_fim, contratacao_atual_id)
          VALUES ($1, $2, 'ATIVA', 'MENSAL', now() + interval '30 days', now() - interval '40 days', now() - interval '10 days', $3)
          ON CONFLICT (empresa_id) DO UPDATE SET plano = EXCLUDED.plano, contratacao_atual_id = EXCLUDED.contratacao_atual_id`, [e, nome, k]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      return planos.planoConfirmado(executor(c3), e);
    }
    const financeiro = async (e: string, festaId: string) => {
      const r = await fin.financeiroDaFesta(executor(c3), e, festaId, "2027-01-01", true);
      return JSON.stringify(r);
    };
    const tabelasFinanceiras = async () => {
      const r: R = {};
      for (const tb of ["financeiro_contas_pagar", "financeiro_saidas", "financeiro_saidas_reversoes", "financeiro_entradas_manuais", "financeiro_auditoria"]) {
        r[tb] = (await um(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${tb} t`)).h;
      }
      return r;
    };
    const ler = (festaId: string, p = gA) => naTela(c1, () => eq.consultarEquipeDaFesta(festaId, p.ctx()));
    const cmd = (festaId: string, corpo: R, p = gA, c = c1) => naTela(c, () => eq.comandarEquipe(festaId, { chave: randomUUID(), ...corpo }, p.ctx()));
    const novoPrestador = (corpo: R, p = gA) => naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], ...corpo }, p.ctx()));
    const vaga = (e: Equipe, id: string) => e.vagas.find((v) => v.id === id)!;
    const eventosDa = async (festaId: string) => Number((await um("SELECT count(*) AS n FROM festa_equipe_eventos WHERE festa_id = $1::uuid", [festaId])).n);

    // ---------------------------------------------------------------- Previsto: troca 180 → 220, histórico, financeiro intacto
    await t.test("previsto pela designação vigente; padrão depois não altera; contas a pagar e margem inalteradas", async () => {
      const p = await festaFormal(A);
      const ana = await novoPrestador({ nome: "Ana Monitora Sintética", telefone: "(61) 90000-1671", funcoes: ["Monitor"], valorPadraoCentavos: 18000 });
      const bia = await novoPrestador({ nome: "Bia Monitora Sintética", funcoes: ["Monitor"], valorPadraoCentavos: 22000 });
      const finAntes = await financeiro(A, p.festaId), tabAntes = await tabelasFinanceiras();
      const { vagaId } = await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "14:00", horaFim: "20:00", confirmarAvisos: true }) as { vagaId: string };
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: 1, prestadorId: ana.prestadorId, confirmarAvisos: true });
      let e = await ler(p.festaId);
      assert.equal(vaga(e, vagaId).titular?.valorCentavos, 18000, "Gestão: cópia do padrão de Ana");
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: vaga(e, vagaId).revisao, prestadorId: bia.prestadorId, motivo: "Ana ficou doente", confirmarAvisos: true });
      e = await ler(p.festaId);
      assert.equal(e.previsto.conhecidoCentavos, 22000);
      assert.equal(e.previsto.texto, "R$ 220 conhecidos");
      const h = vaga(e, vagaId).historico;
      assert.equal(h.length, 2, "dois registros no histórico");
      assert.deepEqual(h.map((x) => [x.prestadorId, x.valorCentavos, x.motivoFim]), [[ana.prestadorId, 18000, "Ana ficou doente"], [bia.prestadorId, 22000, null]]);
      // Mudar o padrão de Bia depois não altera a designação feita.
      const lista = await naTela(c1, () => eq.consultarPrestadores(gA.ctx(), { busca: "Bia" }));
      const rev = lista.prestadores.find((x) => x.id === bia.prestadorId)!.revisao;
      await naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: bia.prestadorId, revisao: rev, tipo: "PESSOA", nome: "Bia Monitora Sintética", funcoes: ["Monitor"], valorPadraoCentavos: 30000, ativo: true }, gA.ctx()));
      e = await ler(p.festaId);
      assert.equal(e.previsto.conhecidoCentavos, 22000, "padrão novo não altera designação feita");
      assert.deepEqual(await financeiro(A, p.festaId), finAntes, "custos e margem da festa inalterados");
      assert.deepEqual(await tabelasFinanceiras(), tabAntes, "nenhuma conta a pagar, saída ou auditoria financeira criada ou alterada");
    });

    // ---------------------------------------------------------------- Total honesto
    await t.test("total honesto: R$ 400 conhecidos · 1 vaga sem valor · 1 vaga descoberta; zero distinto", async () => {
      const p = await festaFormal(A);
      const x = await novoPrestador({ nome: "Caio Garçom Sintético", valorPadraoCentavos: 20000 });
      const y = await novoPrestador({ nome: "Duda Garçom Sintética", valorPadraoCentavos: 20000 });
      const z = await novoPrestador({ nome: "Edu Sem Valor Sintético" });
      const vagas: string[] = [];
      for (let i = 0; i < 4; i++) vagas.push(((await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: `Garçom ${i + 1}`, data: p.data, horaInicio: "15:00", horaFim: "19:00" })) as { vagaId: string }).vagaId);
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: vagas[0], revisao: 1, prestadorId: x.prestadorId });
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: vagas[1], revisao: 1, prestadorId: y.prestadorId });
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: vagas[2], revisao: 1, prestadorId: z.prestadorId });
      let e = await ler(p.festaId);
      assert.equal(e.previsto.texto, "R$ 400 conhecidos · 1 vaga sem valor · 1 vaga descoberta");
      assert.equal(vaga(e, vagas[2]).titular?.valorCentavos, null, "desconhecido continua nulo, nunca zero");
      // Zero informado pela Gestão é distinto de desconhecido.
      await cmd(p.festaId, { acao: "confirmar_valor", versaoId: p.versao, vagaId: vagas[2], revisao: vaga(e, vagas[2]).revisao, valorCentavos: 0 });
      e = await ler(p.festaId);
      assert.equal(e.previsto.texto, "R$ 400 conhecidos · 1 vaga a R$ 0 · 1 vaga descoberta");
      assert.deepEqual([e.previsto.vagasZero, e.previsto.vagasSemValor, e.previsto.vagasDescobertas], [1, 0, 1]);
    });

    // ---------------------------------------------------------------- Valores só para a Gestão
    await t.test("operador não recebe valor, troca o titular sem copiar nem apagar o valor oculto; consulta sem FESTA_OPERAR não edita", async () => {
      const p = await festaFormal(A);
      const ana = await novoPrestador({ nome: "Fabi Recepção Sintética", valorPadraoCentavos: 15000 });
      const bia = await novoPrestador({ nome: "Gabi Recepção Sintética", valorPadraoCentavos: 25000 });
      const { vagaId } = await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Recepção", data: p.data, horaInicio: "15:00", horaFim: "19:00", valorCentavos: 16000 }) as { vagaId: string };
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: 1, prestadorId: ana.prestadorId });
      let eo = await ler(p.festaId, opA);
      const texto = JSON.stringify(eo);
      assert.equal(eo.veValores, false);
      assert.ok(!/valorCentavos|valorPadrao|"valores"|conhecidoCentavos|vagasSemValor|"texto"/.test(texto), `operador recebeu valor: ${texto.slice(0, 300)}`);
      assert.ok(!("aConfirmar" in vaga(eo, vagaId).titular!) && !("aConfirmar" in eo.pendentes));
      assert.deepEqual(eo.previsto, { vagasDescobertas: 0 });
      const presOp = await naTela(c1, () => eq.consultarPrestadores(opA.ctx()));
      assert.ok(!/valorPadrao/.test(JSON.stringify(presOp)) && presOp.prestadores.length > 0, "lista de profissionais sem valor para o operador");
      // Operador tenta enviar valor: recusado sem efeito.
      await assert.rejects(cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: vaga(eo, vagaId).revisao, prestadorId: bia.prestadorId, motivo: "Troca", valorCentavos: 1 }, opA), erro(403, /Somente a Gestão/));
      await assert.rejects(novoPrestador({ nome: "Com valor", valorPadraoCentavos: 1 }, opA), erro(403, /Somente a Gestão/));
      // Operador troca o titular: a nova designação fica "a confirmar" (desconhecido); o valor anterior fica no histórico restrito.
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: vaga(eo, vagaId).revisao, prestadorId: bia.prestadorId, motivo: "Fabi faltou" }, opA);
      eo = await ler(p.festaId, opA);
      assert.equal(vaga(eo, vagaId).titular?.nome, "Gabi Recepção Sintética");
      const eg = await ler(p.festaId);
      const v = vaga(eg, vagaId);
      assert.deepEqual([v.titular?.valorCentavos, v.titular?.aConfirmar], [null, true], "novo titular com valor desconhecido (não copia 16000 nem 25000)");
      assert.deepEqual(v.historico.map((x) => x.valorCentavos), [16000, null], "valor anterior preservado no histórico restrito");
      assert.equal(eg.previsto.texto, "R$ 0 conhecidos · 1 vaga sem valor");
      assert.equal(eg.pendentes.aConfirmar, 1);
      const troca = eg.eventos.find((x) => x.tipo === "TITULAR_TROCADO")!;
      assert.deepEqual(troca.valores, { anterior: 16000, novo: null });
      assert.ok(!("valor" in troca.dados) && !JSON.stringify(troca.dados).includes("16000"), "dados do evento nunca levam valor");
      // Gestão confirma o valor.
      await cmd(p.festaId, { acao: "confirmar_valor", versaoId: p.versao, vagaId, revisao: v.revisao, valorCentavos: 17000 });
      assert.equal((await ler(p.festaId)).previsto.conhecidoCentavos, 17000);
      await assert.rejects(cmd(p.festaId, { acao: "confirmar_valor", versaoId: p.versao, vagaId, revisao: v.revisao + 1, valorCentavos: 1 }, opA), erro(403, /Somente a Gestão/));
      // Sem FESTA_OPERAR: lê, mas não edita nem cadastra.
      const el = await ler(p.festaId, leA);
      assert.equal(el.podeOperar, false);
      await assert.rejects(cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }, leA), erro(403, /FESTA_OPERAR/));
      await assert.rejects(novoPrestador({ nome: "Sem permissão" }, leA), erro(403, /FESTA_OPERAR/));
      // Sem FESTA_CONSULTAR: nem lê a equipe nem a lista de profissionais.
      await assert.rejects(ler(p.festaId, semA), erro(403, /FESTA_CONSULTAR/));
      await assert.rejects(naTela(c1, () => eq.consultarPrestadores(semA.ctx())), erro(403, /FESTA_CONSULTAR/));
    });

    // ---------------------------------------------------------------- Conflito
    await t.test("conflito 22h–02h × 01h–03h do dia seguinte em outra festa/unidade; encostados não conflitam; avisa e deixa decidir", async () => {
      const p1 = await festaFormal(A, "20:00", "23:59");
      const p2 = await festaFormal(A, "00:30", "04:00"); // dia seguinte ao de p1 (dataUnica é sequencial)
      assert.equal(p2.data, new Date(Date.parse(p1.data + "T12:00:00Z") + 86_400_000).toISOString().slice(0, 10));
      const h = await novoPrestador({ nome: "Heitor Segurança Sintético", valorPadraoCentavos: 30000 });
      const v1 = (await cmd(p1.festaId, { acao: "criar_vaga", versaoId: p1.versao, funcao: "Segurança", data: p1.data, horaInicio: "22:00", horaFim: "02:00", confirmarAvisos: true }) as { vagaId: string }).vagaId;
      await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1, revisao: 1, prestadorId: h.prestadorId, confirmarAvisos: true });
      const v2 = (await cmd(p2.festaId, { acao: "criar_vaga", versaoId: p2.versao, funcao: "Segurança", data: p2.data, horaInicio: "01:00", horaFim: "03:00" }) as { vagaId: string }).vagaId;
      const antes = await eventosDa(p2.festaId);
      await assert.rejects(cmd(p2.festaId, { acao: "designar", versaoId: p2.versao, vagaId: v2, revisao: 1, prestadorId: h.prestadorId }),
        (e) => erro(409)(e) && (e as { avisos: Array<{ tipo: string }> }).avisos.some((a) => a.tipo === "CONFLITO"));
      assert.equal(await eventosDa(p2.festaId), antes, "aviso não grava nada");
      await cmd(p2.festaId, { acao: "designar", versaoId: p2.versao, vagaId: v2, revisao: 1, prestadorId: h.prestadorId, confirmarAvisos: true });
      const e2 = await ler(p2.festaId);
      assert.equal(vaga(e2, v2).titular?.conflitos.length, 1, "conflito continua visível depois de decidir");
      assert.equal(e2.pendentes.conflitos, 1);
      // Encostados não conflitam: 03:00–04:00 começa quando 01–03 termina (e 22–02 já acabou).
      const v3 = (await cmd(p2.festaId, { acao: "criar_vaga", versaoId: p2.versao, funcao: "Portaria", data: p2.data, horaInicio: "03:00", horaFim: "04:00" }) as { vagaId: string }).vagaId;
      await cmd(p2.festaId, { acao: "designar", versaoId: p2.versao, vagaId: v3, revisao: 1, prestadorId: h.prestadorId });
      assert.equal(vaga(await ler(p2.festaId), v3).titular?.conflitos.length, 0, "03:00 encosta no fim 03:00: sem conflito");
      // Turno fora do horário da festa avisa e deixa decidir.
      await assert.rejects(cmd(p2.festaId, { acao: "criar_vaga", versaoId: p2.versao, funcao: "Limpeza", data: p2.data, horaInicio: "08:00", horaFim: "10:00" }),
        (e) => erro(409)(e) && (e as { avisos: Array<{ tipo: string }> }).avisos.some((a) => a.tipo === "FORA_DO_HORARIO"));
      const fora = (await cmd(p2.festaId, { acao: "criar_vaga", versaoId: p2.versao, funcao: "Limpeza", data: p2.data, horaInicio: "08:00", horaFim: "10:00", confirmarAvisos: true }) as { vagaId: string }).vagaId;
      assert.equal(vaga(await ler(p2.festaId), fora).foraDoHorario, true);
    });

    // ---------------------------------------------------------------- Isolamento
    await t.test("isolamento: mesmo telefone em dois buffets com turnos simultâneos; id alheio responde como inexistente", async () => {
      const pa = await festaFormal(A), pb = await festaFormal(B, "15:00", "19:00", pa.data);
      const tel = "61988887777";
      const xa = await novoPrestador({ nome: "Iara Sintética", telefone: tel, valorPadraoCentavos: 10000 });
      const xb = await novoPrestador({ nome: "Iara Sintética", telefone: tel, valorPadraoCentavos: 12000 }, gB);
      assert.notEqual(xa.prestadorId, xb.prestadorId, "profissional tem id próprio, nunca o telefone");
      const va = (await cmd(pa.festaId, { acao: "criar_vaga", versaoId: pa.versao, funcao: "Monitor", data: pa.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const vb = (await cmd(pb.festaId, { acao: "criar_vaga", versaoId: pb.versao, funcao: "Monitor", data: pb.data, horaInicio: "15:00", horaFim: "19:00" }, gB) as { vagaId: string }).vagaId;
      await cmd(pa.festaId, { acao: "designar", versaoId: pa.versao, vagaId: va, revisao: 1, prestadorId: xa.prestadorId });
      await cmd(pb.festaId, { acao: "designar", versaoId: pb.versao, vagaId: vb, revisao: 1, prestadorId: xb.prestadorId }, gB);
      const ea = await ler(pa.festaId), eb = await ler(pb.festaId, gB);
      assert.equal(vaga(ea, va).titular?.conflitos.length, 0, "conflito só dentro da empresa");
      assert.equal(vaga(eb, vb).titular?.conflitos.length, 0);
      const inexistente = randomUUID();
      const igual = async (f: (id: string) => Promise<unknown>, alheio: string) => {
        const msg = async (id: string) => { try { await f(id); return "ok"; } catch (e) { return `${(e as { status?: number }).status}:${(e as Error).message}`; } };
        assert.equal(await msg(alheio), await msg(inexistente), "id alheio responde igual a inexistente");
        assert.notEqual(await msg(alheio), "ok");
      };
      await igual((id) => ler(id), pb.festaId);
      await igual((id) => cmd(id, { acao: "criar_vaga", versaoId: pb.versao, funcao: "X", data: pb.data, horaInicio: "15:00", horaFim: "19:00" }), pb.festaId);
      await igual((id) => cmd(pa.festaId, { acao: "designar", versaoId: pa.versao, vagaId: va, revisao: vaga(ea, va).revisao, prestadorId: id, motivo: "forjado", confirmarAvisos: true }), xb.prestadorId);
      await igual((id) => cmd(pa.festaId, { acao: "remover_titular", versaoId: pa.versao, vagaId: id, revisao: 2, motivo: "forjado" }), vb);
      await igual((id) => naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id, revisao: 1, tipo: "PESSOA", nome: "Forjado", funcoes: [], ativo: true }, gA.ctx())), xb.prestadorId);
      // Busca, contagem e histórico de A nunca revelam B.
      const busca = await naTela(c1, () => eq.consultarPrestadores(gA.ctx(), { busca: tel, incluirInativos: true }));
      assert.deepEqual(busca.prestadores.map((x) => x.id), [xa.prestadorId]);
      assert.equal(busca.total, 1);
      assert.ok(!JSON.stringify(ea).includes(xb.prestadorId) && !JSON.stringify(ea).includes(vb) && !JSON.stringify(ea).includes(pb.festaId));
      assert.equal((await um("SELECT count(*)::int AS n FROM festa_equipe_eventos WHERE empresa_id = $1::uuid AND (prestador_id = $2::uuid OR vaga_id = $3::uuid)", [A, xb.prestadorId, vb])).n, 0);
    });

    // ---------------------------------------------------------------- Concorrência e repetição
    await t.test("duas telas: uma vence, a outra recebe recarregar (nas duas ordens); repetição devolve o mesmo resultado com um evento", async () => {
      for (const ordem of ["c1 primeiro", "c2 primeiro"]) {
        const p = await festaFormal(A);
        const j = await novoPrestador({ nome: `João ${ordem} Sintético`, valorPadraoCentavos: 11000 });
        const k = await novoPrestador({ nome: `Kátia ${ordem} Sintética`, valorPadraoCentavos: 13000 });
        const vagaId = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
        const eventos0 = await eventosDa(p.festaId);
        const [primeira, segunda] = ordem === "c1 primeiro" ? [c1, c2] : [c2, c1];
        const [pp, ps] = ordem === "c1 primeiro" ? [gA, gA2] : [gA2, gA];
        barreira = { conexao: primeira, trecho: /INSERT INTO festa_equipe_eventos/, chegou: adiado(), seguir: adiado() };
        const b = barreira;
        const vence = cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: 1, prestadorId: j.prestadorId }, pp, primeira);
        await b.chegou.p;
        const perde = cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId, revisao: 1, prestadorId: k.prestadorId }, ps, segunda)
          .then(() => "gravou", (e: unknown) => `${(e as { status?: number }).status}:${(e as Error).message}`);
        await esperarBloqueio(c3, await pid(segunda), await pid(primeira));
        b.seguir.liberar();
        await vence;
        assert.equal(await perde, `409:${eq.MSG_TELA_ANTIGA_VAGA}`, ordem);
        const e = await ler(p.festaId);
        assert.equal(vaga(e, vagaId).titular?.prestadorId, j.prestadorId, ordem);
        assert.equal(e.previsto.conhecidoCentavos, 11000, ordem);
        assert.equal(await eventosDa(p.festaId), eventos0 + 1, `${ordem}: um evento só`);
      }
      // Repetição: mesma chave devolve o mesmo resultado e um evento só; chave reaproveitada com outro comando é recusada.
      const p = await festaFormal(A);
      const chave = randomUUID();
      const corpo = { acao: "criar_vaga", chave, versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" };
      const r1 = await naTela(c1, () => eq.comandarEquipe(p.festaId, corpo, gA.ctx()));
      const r2 = await naTela(c1, () => eq.comandarEquipe(p.festaId, corpo, gA.ctx()));
      assert.deepEqual(r2, r1);
      assert.equal(await eventosDa(p.festaId), 1);
      assert.equal((await ler(p.festaId)).vagas.length, 1);
      await assert.rejects(naTela(c1, () => eq.comandarEquipe(p.festaId, { ...corpo, funcao: "Outra" }, gA.ctx())), erro(409, /Chave já utilizada/));
      await assert.rejects(naTela(c1, () => eq.comandarEquipe(p.festaId, corpo, gA2.ctx())), erro(409, /Chave já utilizada/), "outra pessoa não reaproveita a chave");
      // Repetição simultânea do mesmo comando em duas conexões: um evento, mesmo resultado.
      const chave2 = randomUUID();
      const corpo2 = { ...corpo, chave: chave2, funcao: "Garçom" };
      const [x, y] = await Promise.all([naTela(c1, () => eq.comandarEquipe(p.festaId, corpo2, gA.ctx())), naTela(c2, () => eq.comandarEquipe(p.festaId, corpo2, gA.ctx()))]);
      assert.deepEqual(x, y);
      assert.equal(await eventosDa(p.festaId), 2);
    });

    // ---------------------------------------------------------------- Remarcação e cancelamento
    await t.test("remarcação marca os turnos (inclusive ajustados à mão) com antes e depois; tela antiga é recusada", async () => {
      const p = await festaFormal(A, "15:00", "19:00");
      const l = await novoPrestador({ nome: "Lia Sintética", valorPadraoCentavos: 10000 });
      const va = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const vb = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Cozinha", data: p.data, horaInicio: "13:00", horaFim: "20:30", confirmarAvisos: true }) as { vagaId: string }).vagaId;
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: va, revisao: 1, prestadorId: l.prestadorId });
      // Ajuste manual do turno da cozinha antes da remarcação.
      await cmd(p.festaId, { acao: "editar_vaga", versaoId: p.versao, vagaId: vb, revisao: 1, funcao: "Cozinha", data: p.data, horaInicio: "12:00", horaFim: "20:30", confirmarAvisos: true });
      const nova = dataUnica();
      const v2 = await remarcar(p, nova, "16:00", "20:00");
      const e = await ler(p.festaId);
      assert.equal(e.versaoId, v2);
      for (const id of [va, vb]) {
        const r = vaga(e, id).revisar;
        assert.ok(r, `vaga ${id} marcada para revisão`);
        assert.deepEqual([r!.antes.data, r!.antes.inicio, r!.depois.data, r!.depois.inicio], [p.data, "15:00", nova, "16:00"]);
      }
      assert.equal(vaga(e, vb).revisar!.antes.turnoInicio, `${p.data}T12:00`, "turno ajustado à mão aparece no antes");
      assert.equal(vaga(e, vb).revisar!.depois.turnoInicio, `${nova}T13:00`, "sugestão desloca pela diferença");
      assert.equal(e.pendentes.aRevisar, 2);
      // Tela antiga (versão anterior) é recusada; designar e editar antes de revisar também.
      await assert.rejects(cmd(p.festaId, { acao: "remover_titular", versaoId: p.versao, vagaId: va, revisao: vaga(e, va).revisao, motivo: "tela antiga" }), erro(409, /Atualize a tela/));
      await assert.rejects(cmd(p.festaId, { acao: "editar_vaga", versaoId: v2, vagaId: vb, revisao: vaga(e, vb).revisao, funcao: "Cozinha", data: nova, horaInicio: "12:00", horaFim: "20:30" }), /revise o turno/);
      await cmd(p.festaId, { acao: "revisar_turno", versaoId: v2, vagaId: va, revisao: vaga(e, va).revisao, data: nova, horaInicio: "16:00", horaFim: "20:00" });
      const depois = await ler(p.festaId);
      assert.equal(vaga(depois, va).revisar, null);
      assert.equal(depois.pendentes.aRevisar, 1);
      const ev = depois.eventos.find((x) => x.tipo === "TURNO_REVISADO")!;
      assert.deepEqual([(ev.dados.antes as R & { festa: R }).festa.data, (ev.dados.depois as R & { festa: R }).festa.data], [p.data, nova]);
    });

    const cancelar = (p: { festaId: string }, versaoId: string) =>
      naTela(c1, () => festas.comandarFesta(p.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: 1, versaoId, motivo: "Família desistiu (sintético)" }, gA.ctx()));

    await t.test("cancelamento encerra as designações e preserva o histórico; edição antiga depois é recusada (remarcar → cancelar)", async () => {
      const p = await festaFormal(A);
      const m = await novoPrestador({ nome: "Mia Sintética", valorPadraoCentavos: 9000 });
      const va = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const vb = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Garçom", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: va, revisao: 1, prestadorId: m.prestadorId });
      const v2 = await remarcar(p, dataUnica(), "16:00", "20:00");
      const antes = await ler(p.festaId);
      await cancelar(p, v2);
      const e = await ler(p.festaId);
      assert.ok(e.vagas.every((v) => v.encerrada && v.titular === null && v.revisar === null), "vagas encerradas, sem titular e sem revisão pendente");
      assert.equal(vaga(e, va).historico.length, 1, "histórico preservado");
      assert.match(vaga(e, va).historico[0].motivoFim ?? "", /^Contratação cancelada: /);
      assert.equal(vaga(e, va).historico[0].valorCentavos, 9000, "valor preservado no histórico restrito");
      assert.equal(e.eventos.filter((x) => x.tipo === "EQUIPE_ENCERRADA_CANCELAMENTO").length, 1);
      assert.equal(e.podeOperar, false);
      assert.deepEqual([e.previsto.conhecidoCentavos, e.previsto.vagasDescobertas], [0, 0]);
      assert.equal(e.eventos.length, antes.eventos.length + 1);
      await assert.rejects(cmd(p.festaId, { acao: "designar", versaoId: v2, vagaId: vb, revisao: vaga(antes, vb).revisao, prestadorId: m.prestadorId }), /Contratação cancelada|Atualize a tela/);
      await assert.rejects(cmd(p.festaId, { acao: "criar_vaga", versaoId: v2, funcao: "X", data: p.data, horaInicio: "15:00", horaFim: "19:00" }), erro(409, /Contratação cancelada|Atualize a tela/));
      // O cancelamento real criou/estornou o que o financeiro dele cria; a equipe não acrescenta nada além disso.
      assert.equal((await um("SELECT count(*)::int AS n FROM financeiro_contas_pagar t WHERE t::text LIKE '%' || $1 || '%'", [m.prestadorId])).n, 0);
    });

    await t.test("cancelar → remarcar: equipe continua encerrada, sem revisão pendente, e comandos recusados", async () => {
      const p = await festaFormal(A);
      const n = await novoPrestador({ nome: "Nina Sintética" });
      const va = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: va, revisao: 1, prestadorId: n.prestadorId });
      await cancelar(p, p.versao);
      const v2 = await remarcar(p, dataUnica(), "10:00", "12:00");
      const e = await ler(p.festaId);
      assert.equal(vaga(e, va).encerrada, true);
      assert.equal(vaga(e, va).revisar, null);
      assert.equal(e.pendentes.aRevisar, 0);
      await assert.rejects(cmd(p.festaId, { acao: "revisar_turno", versaoId: v2, vagaId: va, revisao: vaga(e, va).revisao, data: "2027-12-01", horaInicio: "10:00", horaFim: "12:00" }), erro(409, /Contratação cancelada/));
      await assert.rejects(cmd(p.festaId, { acao: "revisar_turno", versaoId: p.versao, vagaId: va, revisao: vaga(e, va).revisao, data: "2027-12-01", horaInicio: "10:00", horaFim: "12:00" }), erro(409));
    });

    // ================================================================ Rodada 1 (C1, C6–C11, provas 1 e 4)
    const exp = exigirCjs(resolve(raiz, "lib/exportacao/servico.ts")) as { exportarPacoteCompleto(s: unknown, e: string | null, ctx: { requestId?: string }, deps: unknown): Promise<{ zipCaminho: string; dir: string; limpar(): Promise<void> }> };
    const { lerZip } = exigirCjs(resolve(raiz, "lib/exportacao/zip.ts")) as { lerZip(b: Buffer): Map<string, Buffer> };
    const transacaoC3 = async <T>(work: (tx: unknown) => Promise<T>) => {
      await c3.query("BEGIN");
      try { const r = await work(executor(c3)); await c3.query("COMMIT"); return r; } catch (e) { await c3.query("ROLLBACK"); throw e; }
    };
    const ARQ_EQUIPE = ["festas/profissionais", "festas/equipe_vagas", "festas/equipe_designacoes", "festas/equipe_eventos"];
    /** Exportação completa pelo serviço real (a mesma da rota), consumida como a rota faz; devolve os CSVs e o manifesto. */
    async function exportar(usuario: string, papel: string, empresaId: string) {
      const r = await exp.exportarPacoteCompleto({ usuario_id: usuario, papel }, empresaId, { requestId: randomUUID() }, { transacao: transacaoC3, uso: { porEmpresaHora: 1000, porPessoaHora: 1000 } });
      let zip: Map<string, Buffer>;
      try { zip = lerZip(readFileSync(r.zipCaminho)); } finally { await r.limpar(); }
      const manifesto = JSON.parse(zip.get("MANIFESTO.json")!.toString("utf8")) as { entidadesAusentes: Array<{ tabela: string }> };
      return { zip, manifesto, csv: (a: string) => zip.get(`dados/${a}.csv`)?.toString("utf8") ?? null };
    }
    /** Números do CSV do pacote (separador ponto e vírgula, RFC 4180): células numéricas inteiras e números dentro de células JSON (aspas dobradas do CSV tratadas). */
    const valoresDoCsv = (csv: string) => {
      const celulas: string[] = [];
      let cel = "", aspas = false;
      for (let i = 0; i < csv.length; i++) {
        const ch = csv[i];
        if (aspas) { if (ch === '"' && csv[i + 1] === '"') { cel += '"'; i++; } else if (ch === '"') aspas = false; else cel += ch; }
        else if (ch === '"') aspas = true;
        else if (ch === ";" || ch === "\n" || ch === "\r") { celulas.push(cel); cel = ""; }
        else cel += ch;
      }
      celulas.push(cel);
      const nums: number[] = [];
      const andar = (v: unknown): void => { if (typeof v === "number") nums.push(v); else if (v && typeof v === "object") Object.values(v).forEach(andar); };
      for (const c of celulas) {
        const t = c.trim();
        if (/^-?\d+$/.test(t)) nums.push(Number(t));
        else if (/^[[{]/.test(t)) { try { andar(JSON.parse(t)); } catch { /* texto comum */ } }
      }
      return nums;
    };
    const linhaCom = (csv: string, id: string) => csv.split(/\r?\n/).find((l) => l.includes(id)) ?? "";
    const SQL_DA_EQUIPE = /festa_vagas|festa_designacoes|festa_equipe_eventos|\bprestadores\b|kidmais167|to_regclass\('public\.(festa_vagas|festa_designacoes|festa_equipe_eventos|prestadores)/i;
    const comChave = async <T>(valor: string | undefined, f: () => Promise<T>) => {
      const antes = process.env.EQUIPE_ENABLED;
      if (valor === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = valor;
      try { return await f(); } finally { process.env.EQUIPE_ENABLED = antes; }
    };
    const aguardandoAssinatura = (contrato: string) => emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [contrato]);
      await c3.query("SET LOCAL session_replication_role = origin");
    });
    const invalidar = (p: { festaId: string; versao: string }, revisao = 1) =>
      naTela(c1, () => festas.comandarFesta(p.festaId, { acao: "invalidar", chave: randomUUID(), revisao, versaoId: p.versao, motivo: "Festa criada por engano (sintético)" }, gA.ctx()));
    const status = async (pr: Promise<unknown>) => { try { await pr; return "ok"; } catch (e) { return `${(e as { status?: number }).status}:${(e as Error).message}`; } };

    await t.test("C1/prova 1: chave desligada no cancelamento e na remoção reais não consulta nem grava a equipe; ao religar nada volta a parecer vigente (tela, previsto, conflitos, exportação)", async () => {
      const data = dataUnica();
      const pX = await festaFormal(A, "15:00", "19:00", data);      // contratação cancelada na pausa
      const pZ = await festaFormal(A, "15:00", "19:00", data);      // festa removida na pausa
      const pY = await festaFormal(A, "15:00", "19:00", data);      // outra festa no mesmo horário (conflito)
      await aguardandoAssinatura(pZ.contrato);
      const h = await novoPrestador({ nome: "Pausa Sintética", valorPadraoCentavos: 18000 });
      const k = await novoPrestador({ nome: "Pausa Dois Sintético", valorPadraoCentavos: 12000 });
      const vX = (await cmd(pX.festaId, { acao: "criar_vaga", versaoId: pX.versao, funcao: "Monitor", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(pX.festaId, { acao: "designar", versaoId: pX.versao, vagaId: vX, revisao: 1, prestadorId: h.prestadorId });
      const vZ = (await cmd(pZ.festaId, { acao: "criar_vaga", versaoId: pZ.versao, funcao: "Garçom", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(pZ.festaId, { acao: "designar", versaoId: pZ.versao, vagaId: vZ, revisao: 1, prestadorId: k.prestadorId });
      const vY = (await cmd(pY.festaId, { acao: "criar_vaga", versaoId: pY.versao, funcao: "Monitor", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const vY2 = (await cmd(pY.festaId, { acao: "criar_vaga", versaoId: pY.versao, funcao: "Garçom", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      // Controle com a chave ligada: h e k ocupados no mesmo horário em pX e pZ.
      assert.match(await status(cmd(pY.festaId, { acao: "designar", versaoId: pY.versao, vagaId: vY, revisao: 1, prestadorId: h.prestadorId })), /^409:/, "controle: conflito antes da pausa");
      const equipeAntes = (await um(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM (
        SELECT v::text AS t FROM festa_vagas v WHERE empresa_id = $1::uuid UNION ALL SELECT d::text FROM festa_designacoes d WHERE empresa_id = $1::uuid
        UNION ALL SELECT e::text FROM festa_equipe_eventos e WHERE empresa_id = $1::uuid UNION ALL SELECT p::text FROM prestadores p WHERE empresa_id = $1::uuid) x`, [A])).h;
      const finAntes = await tabelasFinanceiras();

      // Pausa: chave desligada. Cancelamento e remoção pelos serviços reais, com o SQL capturado.
      let pacotePausa: Awaited<ReturnType<typeof exportar>> | null = null;
      await comChave("false", async () => {
        capturado = [];
        await cancelar(pX, pX.versao);
        await invalidar(pZ);
        const sqlPausa = capturado; capturado = null;
        assert.ok(sqlPausa.length > 10, "o SQL foi capturado");
        const daEquipe = sqlPausa.filter((s) => SQL_DA_EQUIPE.test(s));
        assert.deepEqual(daEquipe, [], "nenhuma consulta nem escrita da equipe (nem catálogo) com a chave desligada");
        // Definição de "desligada" com a 167: as 4 entidades entram no pacote (tabela crua; sem retomada na pausa).
        pacotePausa = await exportar(gA.u, "REPRESENTANTE_AUTORIZADO", A);
      });
      const equipeDepois = (await um(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM (
        SELECT v::text AS t FROM festa_vagas v WHERE empresa_id = $1::uuid UNION ALL SELECT d::text FROM festa_designacoes d WHERE empresa_id = $1::uuid
        UNION ALL SELECT e::text FROM festa_equipe_eventos e WHERE empresa_id = $1::uuid UNION ALL SELECT p::text FROM prestadores p WHERE empresa_id = $1::uuid) x`, [A])).h;
      assert.equal(equipeDepois, equipeAntes, "tabelas da equipe intactas durante a pausa");
      const fin = await tabelasFinanceiras();
      assert.equal(fin.financeiro_contas_pagar, finAntes.financeiro_contas_pagar, "nenhuma conta a pagar criada ou alterada");
      assert.equal((await um("SELECT count(*)::int AS n FROM financeiro_contas_pagar t WHERE t::text LIKE '%' || $1 || '%' OR t::text LIKE '%' || $2 || '%'", [h.prestadorId, k.prestadorId])).n, 0);
      assert.equal((await um("SELECT status FROM contratos WHERE id = $1::uuid", [pX.contrato])).status, "CANCELADO", "o cancelamento real concluiu");
      assert.ok((await um("SELECT invalidada_em FROM festas WHERE id = $1::uuid", [pZ.festaId])).invalidada_em, "a remoção real concluiu (sem consultar a equipe)");
      const pp = pacotePausa!;
      for (const a of ARQ_EQUIPE) assert.ok(pp.csv(a) !== null, `${a}.csv no pacote com a chave desligada e a 167`);
      assert.ok(!pp.manifesto.entidadesAusentes.some((x) => ["prestadores", "festa_vagas", "festa_designacoes", "festa_equipe_eventos"].includes(x.tabela)), "com a 167, nenhuma das 4 é ausente");

      // Religar.
      // Conflitos: festa de contratação cancelada e festa removida não ocupam ninguém, mesmo antes da retomada gravar.
      assert.equal(await status(cmd(pY.festaId, { acao: "designar", versaoId: pY.versao, vagaId: vY, revisao: 1, prestadorId: h.prestadorId })), "ok", "cancelada na pausa não conflita");
      assert.equal(await status(cmd(pY.festaId, { acao: "designar", versaoId: pY.versao, vagaId: vY2, revisao: 1, prestadorId: k.prestadorId })), "ok", "removida na pausa não conflita");
      // Tela de pX: a leitura reconcilia (evento próprio, retomada) e nada parece vigente.
      const eX = await ler(pX.festaId);
      assert.ok(eX.vagas.every((v) => v.encerrada && v.titular === null && v.revisar === null), "pX: vagas encerradas, sem titular");
      assert.deepEqual([eX.previsto.conhecidoCentavos, eX.previsto.vagasDescobertas, eX.pendentes.conflitos], [0, 0, 0], "previsto e pendências zerados");
      const evX = eX.eventos.filter((x) => x.tipo === "EQUIPE_ENCERRADA_CANCELAMENTO");
      assert.equal(evX.length, 1);
      assert.equal(evX[0].dados.retomada, true, "evento marca a retomada");
      // D4: origem automática, o que provocou, e a hora do fato (cancelamento) separada da hora da reconciliação.
      assert.equal(evX[0].dados.origem, "RECONCILIACAO_AUTOMATICA");
      assert.equal(evX[0].dados.provocadaPor, "LEITURA_DA_FESTA");
      const fatoX = (await um("SELECT to_char(cancelado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS t FROM contratos WHERE id = $1::uuid", [pX.contrato])).t;
      assert.ok(fatoX, "o cancelamento real gravou cancelado_em");
      assert.equal(evX[0].dados.fatoEm, fatoX, "fatoEm = hora do cancelamento");
      assert.equal((await um(`SELECT bool_and(e.criado_em > c.cancelado_em) AS ok FROM festa_equipe_eventos e JOIN contratos c ON c.id = $2::uuid
        WHERE e.festa_id = $1::uuid AND e.tipo = 'EQUIPE_ENCERRADA_CANCELAMENTO'`, [pX.festaId, pX.contrato])).ok, true, "a hora da reconciliação (criado_em) é depois do fato");
      assert.deepEqual((await um("SELECT array_agg(DISTINCT coalesce(encerrada_por::text, 'NULL')) AS a FROM festa_designacoes WHERE vaga_id = $1::uuid", [vX])).a, ["NULL"], "ninguém é autor do encerramento automático");
      assert.equal(vaga(eX, vX).historico[0].valorCentavos, 18000, "histórico e valor preservados");
      await ler(pX.festaId);
      assert.equal((await ler(pX.festaId)).eventos.filter((x) => x.tipo === "EQUIPE_ENCERRADA_CANCELAMENTO").length, 1, "retomada idempotente");
      // D6: a leitura de pX reconcilia só pX; pZ continua aberta no banco (sem evento) e mesmo assim não ocupa ninguém.
      assert.equal((await um("SELECT count(*)::int AS n FROM festa_vagas WHERE id = $1::uuid AND encerrada_em IS NULL", [vZ])).n, 1, "a leitura de pX não encerra a escala de pZ");
      assert.equal((await um("SELECT count(*)::int AS n FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo LIKE 'EQUIPE_ENCERRADA%'", [pZ.festaId])).n, 0);
      // Exportação com a chave ligada: reconcilia a empresa inteira antes da fotografia (pZ incluída) e o pacote sai encerrado.
      const pl = await exportar(gA.u, "REPRESENTANTE_AUTORIZADO", A);
      const vagasCsv = pl.csv("festas/equipe_vagas")!, desigCsv = pl.csv("festas/equipe_designacoes")!, evCsv = pl.csv("festas/equipe_eventos")!;
      assert.match(linhaCom(vagasCsv, vZ), /Festa removida/, "vaga da festa removida sai encerrada no pacote");
      assert.match(linhaCom(vagasCsv, vX), /Contratação cancelada/, "vaga da contratação cancelada sai encerrada no pacote");
      assert.match(linhaCom(desigCsv, vZ), /Festa removida/, "designação da festa removida sai com fim");
      assert.ok(evCsv.includes("EQUIPE_ENCERRADA_FESTA_REMOVIDA") && evCsv.includes("EQUIPE_ENCERRADA_CANCELAMENTO"));
      const eZ = await ler(pZ.festaId);
      assert.ok(eZ.vagas.every((v) => v.encerrada && v.titular === null), "pZ: encerrada na tela");
      const evZ = eZ.eventos.filter((x) => x.tipo === "EQUIPE_ENCERRADA_FESTA_REMOVIDA");
      assert.equal(evZ.length, 1, "um evento só (a exportação reconciliou; esta leitura não repete)");
      assert.deepEqual([evZ[0].dados.origem, evZ[0].dados.provocadaPor], ["RECONCILIACAO_AUTOMATICA", "EXPORTACAO"], "D4: quem provocou foi a exportação");
      const fatoZ = (await um("SELECT to_char(invalidada_em AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS t FROM festas WHERE id = $1::uuid", [pZ.festaId])).t;
      assert.equal(evZ[0].dados.fatoEm, fatoZ, "fatoEm = hora da remoção");
      // Operador não exporta.
      await assert.rejects(exportar(opA.u, "ADMINISTRATIVO", A), /PAPEL_NAO_AUTORIZADO|Gestão/);
    });

    await t.test("C6: vaga ou designação é atividade registrada; remover a festa é recusado; sem escala a remoção segue", async () => {
      const p = await festaFormal(A);
      await aguardandoAssinatura(p.contrato);
      await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" });
      await assert.rejects(invalidar(p), /já possui atividades registradas/);
      assert.equal((await um("SELECT invalidada_em FROM festas WHERE id = $1::uuid", [p.festaId])).invalidada_em, null);
      const livre = await festaFormal(A);
      await aguardandoAssinatura(livre.contrato);
      await invalidar(livre);
      assert.ok((await um("SELECT invalidada_em FROM festas WHERE id = $1::uuid", [livre.festaId])).invalidada_em, "controle: sem escala a remoção segue");
    });

    await t.test("C10: turno com início igual ao fim é recusado no serviço (criar, editar e revisar)", async () => {
      const p = await festaFormal(A);
      await assert.rejects(cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "15:00" }), erro(400, /fim do turno precisa ser diferente do início/));
      const v = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await assert.rejects(cmd(p.festaId, { acao: "editar_vaga", versaoId: p.versao, vagaId: v, revisao: 1, funcao: "Monitor", data: p.data, horaInicio: "18:00", horaFim: "18:00" }), erro(400, /fim do turno precisa ser diferente do início/));
      assert.equal((await ler(p.festaId)).vagas.length, 1);
    });

    await t.test("C8: qualquer extremidade fora da janela avisa (15h–19h com 18h55–23h); dentro não avisa; sem horário diz e não compara", async () => {
      const p = await festaFormal(A, "15:00", "19:00");
      const r = await status(cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "18:55", horaFim: "23:00" }));
      assert.match(r, /^409:/, "18h55–23h passa do fim da festa");
      await assert.rejects(cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "18:55", horaFim: "23:00" }),
        (e) => (e as { avisos?: Array<{ tipo: string; mensagem: string }> }).avisos?.some((a) => a.tipo === "FORA_DO_HORARIO" && /15:00.*19:00/.test(a.mensagem)) === true);
      await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" });
      const conf = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Limpeza", data: p.data, horaInicio: "18:55", horaFim: "23:00", confirmarAvisos: true }) as { vagaId: string }).vagaId;
      const e = await ler(p.festaId);
      assert.equal(vaga(e, conf).foraDoHorario, true);
      assert.equal((e as unknown as { horarioInformado: boolean }).horarioInformado, true);
      // Sem horário conhecido: diz "horário da festa não informado" e não compara (nenhum aviso de horário).
      const s = await festaFormal(A, "", "");
      const es = await ler(s.festaId);
      assert.equal((es as unknown as { horarioInformado: boolean }).horarioInformado, false);
      const semAviso = (await cmd(s.festaId, { acao: "criar_vaga", versaoId: s.versao, funcao: "Limpeza", data: s.data, horaInicio: "08:00", horaFim: "10:00" }) as { vagaId: string }).vagaId;
      assert.equal(vaga(await ler(s.festaId), semAviso).foraDoHorario, false);
    });

    await t.test("C7: transferência de unidade e só a hora final pedem revisão e mostram o que mudou (inclusive o fim)", async () => {
      const p = await festaFormal(A, "15:00", "19:00");
      const v = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      // Só a hora final muda (fixture da remarcação).
      const v2 = await remarcar(p, p.data, "15:00", "20:00");
      let e = await ler(p.festaId);
      const r = vaga(e, v).revisar as unknown as { mudou: string[]; antes: R; depois: R };
      assert.ok(r, "só o fim mudou: pede revisão");
      assert.deepEqual(r.mudou, ["fim"]);
      assert.deepEqual([r.antes.fim, r.depois.fim], ["19:00", "20:00"]);
      await cmd(p.festaId, { acao: "revisar_turno", versaoId: v2, vagaId: v, revisao: vaga(e, v).revisao, data: p.data, horaInicio: "15:00", horaFim: "20:00" });
      // Transferência entre duas unidades (estabelecimentos da empresa), sem mudar data nem horário.
      const [u1, u2] = await emTx(async () => {
        const novo = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO') RETURNING id::text AS id`, [A, `u-${cod("e")}`, nome])).rows[0].id;
        return [await novo("Unidade Norte sintética"), await novo("Unidade Sul sintética")];
      });
      const mover = (u: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [p.f, u]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      await mover(u1);
      e = await ler(p.festaId);
      const r1 = vaga(e, v).revisar as unknown as { mudou: string[]; antes: R; depois: R };
      assert.ok(r1, "unidade definida depois: pede revisão");
      await cmd(p.festaId, { acao: "revisar_turno", versaoId: v2, vagaId: v, revisao: vaga(e, v).revisao, data: p.data, horaInicio: "15:00", horaFim: "20:00" });
      assert.equal(vaga(await ler(p.festaId), v).revisar, null);
      await mover(u2);
      e = await ler(p.festaId);
      const r2 = vaga(e, v).revisar as unknown as { mudou: string[]; antes: R; depois: R };
      assert.ok(r2, "transferência de unidade pede revisão");
      assert.deepEqual(r2.mudou, ["estabelecimento"]);
      assert.deepEqual([r2.antes.estabelecimento, r2.depois.estabelecimento], ["Unidade Norte sintética", "Unidade Sul sintética"]);
      assert.deepEqual([r2.antes.data, r2.antes.inicio, r2.antes.fim, r2.depois.fim], [p.data, "15:00", "20:00", "20:00"], "mostra data, início e fim");
      assert.equal(e.pendentes.aRevisar, 1);
    });

    await t.test("prova 4: histórico 180 → titular de valor desconhecido (operador) → Gestão confirma 220", async () => {
      const p = await festaFormal(A);
      const ana = await novoPrestador({ nome: "Ana Histórico Sintética", valorPadraoCentavos: 18000 });
      const bia = await novoPrestador({ nome: "Bia Histórico Sintética", valorPadraoCentavos: 30000 });
      const v = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: v, revisao: 1, prestadorId: ana.prestadorId });
      let e = await ler(p.festaId);
      await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: v, revisao: vaga(e, v).revisao, prestadorId: bia.prestadorId, motivo: "Ana não pôde" }, opA);
      e = await ler(p.festaId);
      assert.deepEqual([vaga(e, v).titular?.valorCentavos, vaga(e, v).titular?.aConfirmar], [null, true], "titular novo com valor desconhecido");
      assert.equal(e.previsto.texto, "R$ 0 conhecidos · 1 vaga sem valor");
      await cmd(p.festaId, { acao: "confirmar_valor", versaoId: p.versao, vagaId: v, revisao: vaga(e, v).revisao, valorCentavos: 22000 });
      e = await ler(p.festaId);
      assert.deepEqual(vaga(e, v).historico.map((x) => [x.prestadorId, x.valorCentavos, x.aConfirmar]), [[ana.prestadorId, 18000, false], [bia.prestadorId, 22000, false]]);
      assert.equal(e.previsto.texto, "R$ 220 conhecidos");
      assert.deepEqual(e.eventos.filter((x) => x.tipo === "TITULAR_TROCADO").map((x) => x.valores), [{ anterior: 18000, novo: null }]);
      assert.equal(e.eventos.filter((x) => x.tipo === "VALOR_CONFIRMADO").length, 1);
    });

    // ---------------------------------------------------------------- C11: casos do QA trazidos para a suíte
    await t.test("C11/Q11 profissional editado por tela antiga (revisão velha) é recusado e nada muda", async () => {
      const h = await novoPrestador({ nome: "QA Revisão" });
      const rev = Number((await um("SELECT revisao FROM prestadores WHERE id=$1", [h.prestadorId])).revisao);
      const editar = (nome: string) => naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: h.prestadorId, revisao: rev, tipo: "PESSOA", nome, funcoes: [], ativo: true }, gA.ctx()));
      await editar("QA Revisão 2");
      const r = await status(editar("QA Revisão 3"));
      assert.match(r, /^409:/, r);
      assert.equal((await um("SELECT nome FROM prestadores WHERE id=$1", [h.prestadorId])).nome, "QA Revisão 2");
    });
    const ocupar = async (rot: string, removivel = false) => {
      const data = dataUnica();
      const p1 = await festaFormal(A, "15:00", "19:00", data), p2 = await festaFormal(A, "15:00", "19:00", data);
      if (removivel) await aguardandoAssinatura(p1.contrato);
      const h = await novoPrestador({ nome: `QA ${rot}` });
      const v1 = (await cmd(p1.festaId, { acao: "criar_vaga", versaoId: p1.versao, funcao: "Monitor", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1, revisao: 1, prestadorId: h.prestadorId });
      const v2 = (await cmd(p2.festaId, { acao: "criar_vaga", versaoId: p2.versao, funcao: "Monitor", data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const tentar = () => status(cmd(p2.festaId, { acao: "designar", versaoId: p2.versao, vagaId: v2, revisao: 1, prestadorId: h.prestadorId }));
      return { p1, v1, tentar };
    };
    await t.test("C11/Q13 titular removido da outra festa não conflita mais (controle: ainda escalado conflita)", async () => {
      assert.match(await (await ocupar("Controle")).tentar(), /^409:/);
      const o = await ocupar("Removido");
      await cmd(o.p1.festaId, { acao: "remover_titular", versaoId: o.p1.versao, vagaId: o.v1, revisao: 2, motivo: "saiu da escala" });
      assert.equal(await o.tentar(), "ok");
    });
    await t.test("C11/Q15 festa removida (pela remoção real, na pausa da chave) não ocupa o profissional", async () => {
      const o = await ocupar("Festa removida", true);
      await assert.rejects(invalidar(o.p1), /já possui atividades registradas/, "com a chave ligada a remoção com escala é recusada (C6)");
      await comChave(undefined, () => invalidar(o.p1));
      assert.equal(await o.tentar(), "ok");
    });
    await t.test("C11/Q16 designar em vaga com turno a revisar (festa remarcada) é recusado", async () => {
      const p = await festaFormal(A);
      const h = await novoPrestador({ nome: "QA Revisar" });
      const v = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const nova = await remarcar(p, dataUnica(), "16:00", "20:00");
      assert.ok(vaga(await ler(p.festaId), v).revisar, "vaga marcada para revisar");
      const r = await status(cmd(p.festaId, { acao: "designar", versaoId: nova, vagaId: v, revisao: 1, prestadorId: h.prestadorId, confirmarAvisos: true }));
      assert.match(r, /^409:/, r);
      assert.equal(vaga(await ler(p.festaId), v).titular, null);
    });
    await t.test("C11/Q7 + prova 4: exportação da Gestão leva as 4 tabelas só com dados da própria empresa (mesmo telefone em A e B); operador é recusado", async () => {
      const tel = "61977776666";
      const pa = await festaFormal(A), pb = await festaFormal(B, "15:00", "19:00", pa.data);
      const xa = await novoPrestador({ nome: "Telefone Igual A", telefone: tel, valorPadraoCentavos: 12345 });
      const xb = await novoPrestador({ nome: "Telefone Igual B", telefone: tel, valorPadraoCentavos: 54321 }, gB);
      const va = (await cmd(pa.festaId, { acao: "criar_vaga", versaoId: pa.versao, funcao: "Monitor", data: pa.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const vb = (await cmd(pb.festaId, { acao: "criar_vaga", versaoId: pb.versao, funcao: "Monitor", data: pb.data, horaInicio: "15:00", horaFim: "19:00" }, gB) as { vagaId: string }).vagaId;
      await cmd(pa.festaId, { acao: "designar", versaoId: pa.versao, vagaId: va, revisao: 1, prestadorId: xa.prestadorId });
      await cmd(pb.festaId, { acao: "designar", versaoId: pb.versao, vagaId: vb, revisao: 1, prestadorId: xb.prestadorId }, gB);
      for (const [eu, g, outro, meus, deles] of [[A, gA, B, [xa.prestadorId, va], [xb.prestadorId, vb]], [B, gB, A, [xb.prestadorId, vb], [xa.prestadorId, va]]] as const) {
        const pk = await exportar(g.u, "REPRESENTANTE_AUTORIZADO", eu);
        const tudo = ARQ_EQUIPE.map((a) => { const c = pk.csv(a); assert.ok(c !== null, `${a}.csv`); return c!; }).join("\n");
        for (const id of meus) assert.ok(tudo.includes(id), `id próprio ${id} no pacote`);
        for (const id of [...deles, outro]) assert.ok(!tudo.includes(id), `id da outra empresa ${id} fora do pacote`);
        // r4: valor conferido célula a célula (colunas de valor e números dentro do JSON), não como trecho do pacote inteiro:
        // um id ou hash aleatório com "54321" no meio não é vazamento (o teste falhava ao acaso por isso).
        const [meu, deleV] = eu === A ? [12345, 54321] : [54321, 12345];
        const valores = ARQ_EQUIPE.flatMap((a) => valoresDoCsv(pk.csv(a)!));
        assert.ok(valores.includes(meu), "o valor próprio aparece como valor (o conferidor enxerga)");
        assert.ok(!valores.includes(deleV), "valor da outra empresa fora do pacote");
      }
      await assert.rejects(exportar(opA.u, "ADMINISTRATIVO", A), /PAPEL_NAO_AUTORIZADO|Gestão/);
    });

    // ---------------------------------------------------------------- Remoção dos dados a pedido (D-EF-8)
    await t.test("remoção a pedido: quem nunca trabalhou perde tudo; quem trabalhou mantém só o nome do pagamento; histórico sem nome nem motivo escrito", async () => {
      const rem = exigirCjs(resolve(raiz, "lib/equipe/remocao-dados.ts")) as { consultarRemocao(id: string, ctx: Ctx): Promise<{ revisao: number; nomeFicaAte: string | null; impede: string | null }>; removerDados(id: string, raw: unknown, ctx: Ctx): Promise<R> };
      const previa = (id: string, g = gA) => naTela(c1, () => rem.consultarRemocao(id, g.ctx()));
      const remover = (id: string, corpo: R, g = gA, c = c1) => naTela(c, () => rem.removerDados(id, { chave: randomUUID(), ...corpo }, g.ctx()));
      const visto = async (id: string) => { const { impede: _i, ...x } = await previa(id); void _i; return x; };
      const cadastro = (id: string) => um("SELECT nome,telefone,funcoes,valor_padrao_centavos AS valor,ativo FROM prestadores WHERE id=$1::uuid", [id]);
      const rastro = async (nome: string) => Number((await um(`SELECT (SELECT count(*) FROM festa_equipe_eventos WHERE dados::text LIKE '%'||$1||'%') + (SELECT count(*) FROM festa_designacoes WHERE motivo_fim LIKE '%'||$1||'%')
        + (SELECT count(*) FROM festa_vagas WHERE encerrada_motivo LIKE '%'||$1||'%') AS n`, [nome])).n);
      const p = await festaFormal(A), completo = { telefone: "(61) 90000-7001", funcoes: ["Monitor"], valorPadraoCentavos: 17000 };
      const zeca = (await novoPrestador({ nome: "Zeca Removível Sintético", ...completo })).prestadorId, rui = (await novoPrestador({ nome: "Rui Removível Sintético", ...completo })).prestadorId, lia = (await novoPrestador({ nome: "Lia Fica Sintética", ...completo })).prestadorId;
      const nova = async () => (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const rev = async (id: string) => vaga(await ler(p.festaId), id).revisao;
      const designar = async (id: string, quem: string, motivo = "") => cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: id, revisao: await rev(id), prestadorId: quem, motivo, confirmarAvisos: true });
      const v1 = await nova(), v2 = await nova();
      await designar(v1, zeca);
      assert.match((await previa(zeca)).impede!, /ainda está escalada/);
      await assert.rejects(remover(zeca, await visto(zeca)), erro(409, /ainda está escalada/));
      // Saiu antes da festa, com motivo escrito à mão: nunca trabalhou. A vaga 2 foi encerrada com outro motivo sobre ele.
      await designar(v1, lia, "Zeca Removível Sintético ficou doente");
      await designar(v2, zeca);
      await cmd(p.festaId, { acao: "encerrar_vaga", versaoId: p.versao, vagaId: v2, revisao: await rev(v2), motivo: "Zeca Removível Sintético desistiu" });
      assert.ok(await rastro("Zeca Removível") >= 5, "o conferidor enxerga o nome antes");

      // Só a Gestão desta empresa; tela antiga e situação diferente recusam sem mudar nada.
      await assert.rejects(previa(zeca, opA), erro(403, /Somente a Gestão/));
      await assert.rejects(remover(zeca, await visto(zeca), opA), erro(403, /Somente a Gestão/));
      await assert.rejects(remover(zeca, await visto(zeca), gB), erro(404));
      await assert.rejects(remover(zeca, { revisao: 99, nomeFicaAte: null }), erro(409, /alterado por outra operação/));
      await assert.rejects(remover(zeca, { revisao: 1, nomeFicaAte: "2031-01-01" }), erro(409, /situação desta pessoa mudou/));
      assert.equal((await cadastro(zeca)).nome, "Zeca Removível Sintético");

      const corpo = { ...await visto(zeca), chave: randomUUID() };
      assert.equal(corpo.nomeFicaAte, null);
      const feito = await remover(zeca, corpo);
      assert.deepEqual(await remover(zeca, corpo), feito, "a repetição devolve o mesmo resultado");
      assert.deepEqual(await cadastro(zeca), { nome: "Profissional removido", telefone: null, funcoes: [], valor: null, ativo: false });
      assert.equal(await rastro("Zeca Removível"), 0, "nenhum nome nos eventos nem nos motivos");
      const e = await ler(p.festaId);
      assert.equal(vaga(e, v1).titular?.nome, "Lia Fica Sintética");
      assert.deepEqual(vaga(e, v1).historico.map((h) => h.motivoFim), ["Texto removido com os dados do profissional.", null]);
      assert.ok(JSON.stringify(e.eventos).includes("Lia Fica Sintética"), "o nome da outra pessoa continua");
      // O cadastro não volta: editar e remover de novo recusam; a lista marca.
      await assert.rejects(naTela(c1, () => eq.comandarPrestador({ acao: "editar", chave: randomUUID(), id: zeca, revisao: 2, tipo: "PESSOA", nome: "Zeca", funcoes: [], ativo: true }, gA.ctx())), erro(409, /já foram removidos/));
      await assert.rejects(remover(zeca, { revisao: 2, nomeFicaAte: null }), erro(409, /já foram removidos/));
      const lista = (await naTela(c1, () => eq.consultarPrestadores(gA.ctx(), { incluirInativos: true }))).prestadores;
      assert.deepEqual([zeca, lia].map((id) => lista.find((x) => x.id === id)?.dadosRemovidos), [true, undefined]);

      // O valor padrão também sai dos eventos do cadastro.
      const padrao = (id: string) => um("SELECT count(*)::int AS n FROM festa_equipe_eventos WHERE prestador_id=$1::uuid AND valores::text LIKE '%padrao%'", [id]);
      assert.deepEqual([(await padrao(zeca)).n, (await padrao(rui)).n], [0, 1]);

      // Quem ENTROU na troca pede a remoção: a frase que fala dela sai do evento e da escala de quem saiu; o nome de quem saiu fica.
      const bea = (await novoPrestador({ nome: "Bea Entrou Sintética" })).prestadorId, v6 = await nova();
      await designar(v6, lia); await designar(v6, bea, "Bea Entrou Sintética cobriu o turno"); await designar(v6, lia, "Voltou para a escala");
      await remover(bea, await visto(bea));
      assert.equal(await rastro("Bea Entrou"), 0);
      assert.deepEqual(vaga(await ler(p.festaId), v6).historico.map((h) => h.motivoFim).sort(), ["Texto removido com os dados do profissional.", "Texto removido com os dados do profissional.", null].sort());

      // Turno dela já terminou, mas a festa não: ainda está escalada.
      const passado = async (id: string, quem: string, antes: string) => {
        await c3.query("UPDATE festa_vagas SET inicio=date_trunc('minute',clock_timestamp()-$2::interval),fim=date_trunc('minute',clock_timestamp()-$2::interval)+interval '4 hours' WHERE id=$1::uuid", [id, antes]);
        await c3.query("UPDATE festa_designacoes SET inicio_vigencia=clock_timestamp()-$3::interval-interval '3 days' WHERE vaga_id=$1::uuid AND prestador_id=$2::uuid", [id, quem, antes]);
      };
      const v7 = await nova(); const tom = (await novoPrestador({ nome: "Tom Turno Curto Sintético" })).prestadorId; await designar(v7, tom); await passado(v7, tom, "10 days");
      assert.match((await previa(tom)).impede!, /ainda está escalada/);
      await cmd(p.festaId, { acao: "encerrar_vaga", versaoId: p.versao, vagaId: v7, revisao: await rev(v7), motivo: "Fim do turno" });

      // Rui trabalhou numa festa de 10 dias atrás e continua titular: sai tudo menos o nome no cadastro, a escala e o valor combinado.
      const ontem = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10), q = await festaFormal(A, "15:00", "19:00", ontem);
      const criada = await cmd(q.festaId, { acao: "criar_vaga", versaoId: q.versao, funcao: "Monitor", data: ontem, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }) as { vagaId: string }, vq = criada.vagaId;
      const naQ = async (corpo: R) => cmd(q.festaId, { versaoId: q.versao, vagaId: vq, revisao: vaga(await ler(q.festaId), vq).revisao, ...corpo });
      await naQ({ acao: "designar", prestadorId: rui, confirmarAvisos: true });
      await c3.query("UPDATE festa_designacoes SET inicio_vigencia=clock_timestamp()-interval '20 days' WHERE vaga_id=$1::uuid", [vq]);
      const ate = `${Number(ontem.slice(0, 4)) + 5}${ontem.slice(4)}`;
      assert.deepEqual(await visto(rui), { revisao: 1, nomeFicaAte: ate });
      await remover(rui, await visto(rui));
      assert.deepEqual(await cadastro(rui), { nome: "Rui Removível Sintético", telefone: null, funcoes: [], valor: null, ativo: false });
      assert.equal(await rastro("Rui Removível"), 0, "o nome fica só no cadastro"); assert.equal((await padrao(rui)).n, 0);
      const t3 = vaga(await ler(q.festaId), vq).titular!;
      assert.deepEqual([t3.nome, t3.valorCentavos], ["Rui Removível Sintético", 17000], "o registro do pagamento continua");
      // O que é gravado depois também sai sem o nome, e a vaga dele não volta para o futuro.
      await naQ({ acao: "confirmar_valor", valorCentavos: 18500 });
      assert.equal(vaga(await ler(q.festaId), vq).titular!.valorCentavos, 18500); assert.equal(await rastro("Rui Removível"), 0);
      assert.match(JSON.stringify((await um("SELECT dados FROM festa_equipe_eventos WHERE vaga_id=$1::uuid AND tipo='VALOR_CONFIRMADO'", [vq])).dados), /Profissional removido/);
      const editar = (data: string, horaInicio: string) => naQ({ acao: "editar_vaga", funcao: "Monitor", tarefas: "", data, horaInicio, horaFim: "19:00", confirmarAvisos: true });
      await assert.rejects(editar(p.data, "15:00"), erro(409, /titular desta vaga foram removidos/));
      await editar(ontem, "14:00");

      // Quem só opera não vê o nome guardado para o pagamento, nem na festa nem na lista; a Gestão vê.
      const doOperador = vaga(await ler(q.festaId, opA), vq);
      assert.deepEqual([doOperador.titular!.nome, doOperador.historico[0].nome], ["Profissional removido", "Profissional removido"]);
      const nomeNaLista = async (g: typeof gA) => (await naTela(c1, () => eq.consultarPrestadores(g.ctx(), { incluirInativos: true }))).prestadores.find((x) => x.id === rui)!.nome;
      assert.deepEqual([await nomeNaLista(opA), await nomeNaLista(gA)], ["Profissional removido", "Rui Removível Sintético"]);
      const achaPeloNome = async (g: typeof gA) => (await naTela(c1, () => eq.consultarPrestadores(g.ctx(), { incluirInativos: true, busca: "Rui Removível" }))).prestadores.length;
      assert.deepEqual([await achaPeloNome(opA), await achaPeloNome(gA)], [0, 1], "a busca também não revela o nome a quem só opera");
      // Texto livre escrito depois da remoção não traz o nome de volta.
      await naQ({ acao: "remover_titular", motivo: "Rui Removível Sintético recebeu o pagamento" });
      assert.equal(await rastro("Rui Removível"), 0);
      assert.deepEqual(vaga(await ler(q.festaId), vq).historico.map((h) => [h.nome, h.motivoFim]), [["Rui Removível Sintético", "Texto removido com os dados do profissional."]]);

      // Duas trocas na mesma vaga com o mesmo texto: só muda a da pessoa removida.
      const v9 = await nova(), nomes9 = ["Ada Um Sintética", "Cid Dois Sintético", "Dea Três Sintética", "Edu Quatro Sintético"], ids9: string[] = [];
      for (const nome of nomes9) ids9.push((await novoPrestador({ nome })).prestadorId);
      for (const [n, motivo] of ["", "Cobertura de turno", "Outra saída", "Cobertura de turno"].entries()) await designar(v9, ids9[n], motivo);
      await remover(ids9[1], await visto(ids9[1]));
      const h9 = new Map(vaga(await ler(p.festaId), v9).historico.map((h) => [h.prestadorId, h.motivoFim]));
      assert.deepEqual(ids9.map((id) => h9.get(id)), ["Texto removido com os dados do profissional.", "Texto removido com os dados do profissional.", "Cobertura de turno", null]);

      // Contratação cancelada com texto sobre ela: o motivo sai da escala, da vaga e do evento, que não traz o id dela.
      const zoe = (await novoPrestador({ nome: "Zoe Cancelada Sintética" })).prestadorId, k = await festaFormal(A);
      const vk = (await cmd(k.festaId, { acao: "criar_vaga", versaoId: k.versao, funcao: "Monitor", data: k.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(k.festaId, { acao: "designar", versaoId: k.versao, vagaId: vk, revisao: vaga(await ler(k.festaId), vk).revisao, prestadorId: zoe, confirmarAvisos: true });
      const cancelamento = exigirCjs(resolve(raiz, "lib/contratos/services/equipe-cancelamento.service.ts")) as { encerrarEquipeDoContrato(tx: unknown, empresaId: string, contratoId: string, usuarioId: string, motivo: string): Promise<unknown> };
      const cancelarCom = (contrato: string, motivo: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE contratos SET status='CANCELADO',cancelado_em=clock_timestamp() WHERE id=$1::uuid", [contrato]);
        await c3.query("SET LOCAL session_replication_role = origin");
        await cancelamento.encerrarEquipeDoContrato(c3, A, contrato, gA.u, motivo);
      });
      // Outra pessoa retirada à mão antes, com o texto igual ao do cancelamento: o histórico dela não muda.
      const lui = (await novoPrestador({ nome: "Lui Outro Sintético" })).prestadorId, texto = "Contratação cancelada: Zoe Cancelada Sintética ficou doente";
      const vl = (await cmd(k.festaId, { acao: "criar_vaga", versaoId: k.versao, funcao: "Garçom", data: k.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      const noL = async (corpo: R) => cmd(k.festaId, { versaoId: k.versao, vagaId: vl, revisao: vaga(await ler(k.festaId), vl).revisao, ...corpo });
      await noL({ acao: "designar", prestadorId: lui, confirmarAvisos: true }); await noL({ acao: "remover_titular", motivo: texto });
      await cancelarCom(k.contrato, "Zoe Cancelada Sintética ficou doente");
      assert.equal(await rastro("Zoe Cancelada") >= 3, true);
      await remover(zoe, await visto(zoe));
      const FIXO = "Contratação cancelada. Texto removido com os dados do profissional.";
      assert.equal(vaga(await ler(k.festaId), vk).historico[0].motivoFim, FIXO);
      assert.equal(vaga(await ler(k.festaId), vl).historico[0].motivoFim, texto, "a escala de outra pessoa, encerrada à mão, não muda");
      assert.equal((await um("SELECT encerrada_motivo AS m FROM festa_vagas WHERE id=$1::uuid", [vl])).m, FIXO, "a vaga foi encerrada pelo cancelamento");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_eventos WHERE festa_id=$1::uuid AND tipo='EQUIPE_ENCERRADA_CANCELAMENTO' AND dados->>'motivo'=$2", [k.festaId, FIXO])).n), 1);

      // Remoção primeiro, cancelamento depois: a festa passou, a pessoa seguia titular, e o motivo novo não volta para a equipe.
      const teo = (await novoPrestador({ nome: "Teo Depois Sintético" })).prestadorId, k2 = await festaFormal(A, "15:00", "19:00", "2026-01-10");
      const vt = (await cmd(k2.festaId, { acao: "criar_vaga", versaoId: k2.versao, funcao: "Monitor", data: k2.data, horaInicio: "15:00", horaFim: "19:00" }) as { vagaId: string }).vagaId;
      await cmd(k2.festaId, { acao: "designar", versaoId: k2.versao, vagaId: vt, revisao: vaga(await ler(k2.festaId), vt).revisao, prestadorId: teo, valorCentavos: 100, confirmarAvisos: true });
      await remover(teo, await visto(teo));
      await cancelarCom(k2.contrato, "Teo Depois Sintético ficou doente");
      assert.equal(await rastro("Teo Depois"), 0);
      assert.equal(vaga(await ler(k2.festaId), vt).historico[0].motivoFim, FIXO);

      // Festa sem horário no contrato que ainda não terminou, com o turno dela já terminado. É de amanhã para o teste não depender da hora.
      const hoje = (await um("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo'+interval '1 day','YYYY-MM-DD') AS d")).d, sem = await festaFormal(A, "", "", hoje);
      const vs = (await cmd(sem.festaId, { acao: "criar_vaga", versaoId: sem.versao, funcao: "Monitor", data: hoje, horaInicio: "08:00", horaFim: "10:00", confirmarAvisos: true }) as { vagaId: string }).vagaId;
      const gui = (await novoPrestador({ nome: "Gui Sem Horário Sintético" })).prestadorId;
      await cmd(sem.festaId, { acao: "designar", versaoId: sem.versao, vagaId: vs, revisao: vaga(await ler(sem.festaId), vs).revisao, prestadorId: gui, confirmarAvisos: true });
      await c3.query("UPDATE festa_vagas SET inicio=date_trunc('minute',clock_timestamp()-interval '2 hours'),fim=date_trunc('minute',clock_timestamp()-interval '1 minute') WHERE id=$1::uuid", [vs]);
      assert.match((await previa(gui)).impede!, /ainda está escalada/);

      // Trabalhou, saiu da escala e a vaga foi para o futuro: o prazo é o do turno em que trabalhou.
      const nei = (await novoPrestador({ nome: "Nei Remarcado Sintético" })).prestadorId, v8 = await nova(); await designar(v8, nei); await passado(v8, nei, "30 days");
      const fimV8 = (await um("SELECT to_char(fim AT TIME ZONE 'America/Sao_Paulo'+interval '5 years','YYYY-MM-DD') AS d FROM festa_vagas WHERE id=$1::uuid", [v8])).d;
      await cmd(p.festaId, { acao: "remover_titular", versaoId: p.versao, vagaId: v8, revisao: await rev(v8), motivo: "Trabalho encerrado" });
      await cmd(p.festaId, { acao: "editar_vaga", versaoId: p.versao, vagaId: v8, revisao: await rev(v8), funcao: "Monitor", tarefas: "", data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true });
      assert.equal((await previa(nei)).nomeFicaAte, fimV8);
      // Trabalhou há mais de 5 anos: nada a comprovar, o nome sai.
      const eva = (await novoPrestador({ nome: "Eva Antiga Sintética" })).prestadorId, v4 = await nova(); await designar(v4, eva); await passado(v4, eva, "6 years");
      assert.equal((await previa(eva)).nomeFicaAte, null);

      // Escalar e remover ao mesmo tempo: quem chega primeiro vale e o outro recusa; nunca escalada com dados removidos.
      const ivo = (await novoPrestador({ nome: "Ivo Corrida Sintético" })).prestadorId, v5 = await nova(), r5 = await rev(v5), vi = await visto(ivo);
      const [p1, p2, p3] = [await pid(c1), await pid(c2), await pid(c3)];
      await c3.query("BEGIN"); await c3.query("SELECT 1 FROM prestadores WHERE id=$1::uuid FOR UPDATE", [ivo]);
      const escala = cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: v5, revisao: r5, prestadorId: ivo, confirmarAvisos: true }); escala.catch(() => undefined);
      await esperarBloqueio(c3, p1, p3);
      const remocao = remover(ivo, vi, gA2, c2); remocao.catch(() => undefined);
      await esperarBloqueio(c3, p2, p1);
      await c3.query("COMMIT");
      await escala;
      await assert.rejects(remocao, erro(409, /ainda está escalada/));
      assert.deepEqual(await cadastro(ivo).then((x) => [x.nome, x.ativo]), ["Ivo Corrida Sintético", true]);
    });

    // ---------------------------------------------------------------- Planos
    await t.test("planos: Essencial cadastra e escala; histórico visível após mudar de plano; nenhum erro genérico", async () => {
      const E = await emTx(() => empresa(c3, "Buffet Equipe Essencial sintético"));
      const baseE = await emTx(() => comercial(c3, E));
      const gE = await pessoa(E, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Essencial");
      assert.equal(await plano(E, "ESSENCIAL"), "essencial", "fixture: plano Essencial confirmado");
      bases.set(E, baseE); donos.set(E, gE.u);
      const formal = await festaFormal(E);
      const o = await naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "FORNECEDOR", nome: "Olga Doces Sintética", funcoes: ["Doces"], valorPadraoCentavos: 50000 }, gE.ctx()));
      const vagaId = (await naTela(c1, () => eq.comandarEquipe(formal.festaId, { acao: "criar_vaga", chave: randomUUID(), versaoId: formal.versao, funcao: "Doces", data: formal.data, horaInicio: "15:00", horaFim: "19:00" }, gE.ctx())) as { vagaId: string }).vagaId;
      await naTela(c1, () => eq.comandarEquipe(formal.festaId, { acao: "designar", chave: randomUUID(), versaoId: formal.versao, vagaId, revisao: 1, prestadorId: o.prestadorId }, gE.ctx()));
      assert.equal(await plano(E, "PREMIUM"), "premium", "fixture: troca de plano");
      const e = await naTela(c1, () => eq.consultarEquipeDaFesta(formal.festaId, gE.ctx()));
      assert.equal(e.vagas[0].historico.length, 1, "histórico visível depois da troca de plano");
      assert.equal(e.previsto.texto, "R$ 500 conhecidos");
      assert.equal(await plano(E, "PROFISSIONAL"), "profissional");
      await naTela(c1, () => eq.consultarPrestadores(gE.ctx()));
    });
  } finally {
    delete global.__kidmaisPgPool;
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c);
  }
});
