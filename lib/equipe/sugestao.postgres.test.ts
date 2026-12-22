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
 * M02-F1c.2 — equipe sugerida na festa pelo SERVIÇO REAL, no PostgreSQL DESCARTÁVEL. Fixtures 100% sintéticas; contrato
 * formalizado gravado com session_replication_role = replica (mesmo atalho de equipe-lista-festas.postgres.test.ts).
 * - 170: sugerir → confirmar → vagas uma vez (repetição devolve o mesmo resultado, também depois de a regra mudar), duas telas,
 *   concorrência com a criação manual (a segunda espera a trava do fluxo, observada por pg_blocking_pids), prévia velha (regra
 *   mudou), remarcação, cancelamento, seleção parcial, zero vagas, funções em ajuste, pacote não identificado, isolamento,
 *   capacidade, nenhum valor (vagas nascem sem valor também para a Gestão), convite aberto da F2 intacto, lista com a situação
 *   nova antes do filtro e a prova das 301 festas.
 * - 169 (sem a 170), r2 (P2-3 do Astra): detalhe sem sugestão, lista como na F1b e comando 503 antes das travas da festa, sem SQL na regra.
 * - r2: função só nas vagas (P2-2), faltantes que dependem de ajuste na lista (P2-4), recibo do lote máximo dentro do CHECK da 167
 *   (P2-1), trava do fluxo segurada isoladamente (P3-2) e a 170 reconhecida só pela definição exata do CHECK (P3-3).
 * - 168 (sem a 169): a sugestão some (null) sem SQL nas tabelas da regra; o comando responde 503; a lista segue igual.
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
type Fn = { chave: string; rotulo: string; exigidas: number; abertas: number; faltam: number; sobram: number; titularesFaltando: number; foraDoHorario: boolean;
  inicioLocal: string; fimLocal: string; ajuste: null | { motivo: string; mensagem: string }; soNaFesta?: boolean };
type Sug = null | ({ aplicavel: boolean; podeEditarRegra: boolean; regraId: string | null; regraRevisao: number | null; convidados: number | null } & (
  { ok: true; faixa: { de: number; ate: number }; funcoes: Fn[]; faltam: number; sobram: number; titularesFaltando: number; ajustes: number } | { ok: false; motivo: string; mensagem: string }));
type Leitura = { podeOperar: boolean; sugestao: Sug; vagas: Array<{ id: string; funcao: string; encerrada: boolean; inicio: string; fim: string; titular: unknown }>;
  eventos: Array<{ tipo: string; vagaId: string | null; dados: R }> };
type Eq = {
  consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<Leitura>;
  comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>;
  comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }>;
};
type Regra = { salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }> };
type FestaL = { festaId: string; situacao: string; pendente: boolean; sugestao: null | { sugeridas: number; faltam: number; ajustar: number } };
type Lis = { consultarFestasDaEquipe(ctx: Ctx, f?: { de?: string | null; ate?: string | null; soIncompletas?: boolean }): Promise<{ limitada: boolean; festas: FestaL[] }> };
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };
type Conv = { comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ vagaId: string; revisao: number; lista: string }> }> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };
type Festa = { f: string; contrato: string; versao: string; festaId: string; data: string };

const MSG_MUDOU = /A equipe sugerida mudou desde que a tela foi aberta/;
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
/** Regra do pacote: Monitor (60/60, com valor padrão só da Gestão) e Garçom (30/90); 1–50: 2 Monitores e 1 Garçom; 51–80: 3 e 2. */
const envio = (pacoteId: string, revisao: number, faixas?: unknown[]) => ({
  pacoteId, revisao,
  funcoes: [
    { rotulo: "Monitor", minutosAntes: 60, minutosDepois: 60, valorCentavos: 15000 },
    { rotulo: "Garçom", minutosAntes: 30, minutosDepois: 90, valorCentavos: 9900 },
  ],
  faixas: faixas ?? [
    { de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 2 }, { funcao: 1, quantidade: 1 }] },
    { de: 51, ate: 80, quantidades: [{ funcao: 0, quantidade: 3 }, { funcao: 1, quantidade: 2 }] },
  ],
});

test("M02-F1c.2: equipe sugerida e criação em lote pelo serviço real (170; 169 sem o botão; 168 sem a sugestão)", { skip: !opt(), timeout: 900_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c2 = await conectarDescartavel({ travar: false });
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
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
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    // M02-F1c.4 r2: a edição leva o id da regra que a tela leu; aqui ele sai do banco quando o caso não diz outro.
    const comRegraLida = <T extends { salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }> }>(m: T): T => ({ ...m, async salvarRegra(raw: unknown, ctx: Ctx) {
      const r = raw as { pacoteId: string; revisao: number; regraId?: string };
      if (!r.revisao || r.regraId) return m.salvarRegra(raw, ctx);
      const regraId = (await c3.query<{ id: string }>("SELECT id::text AS id FROM equipe_regras WHERE pacote_id = $1::uuid", [r.pacoteId])).rows[0]?.id;
      return m.salvarRegra({ ...r, ...(regraId ? { regraId } : {}) }, ctx);
    } });
    const rg = comRegraLida(exigirCjs(resolve(raiz, "lib/equipe/regra.service.ts")) as Regra);
    const lis = exigirCjs(resolve(raiz, "lib/equipe/lista-festas.service.ts")) as Lis;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const tem = async (t: string) => (await um("SELECT to_regclass($1) IS NOT NULL AS t", [`public.${t}`])).t as boolean;
    const com169 = await tem("equipe_regras");
    const com170 = (await um(`SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_eventos_tipo_check' AND pg_get_constraintdef(oid) LIKE '%SUGESTAO_APLICADA%') AS t`)).t as boolean;

    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@sugestao.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture sugestão')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    type P = Awaited<ReturnType<typeof pessoa>>;
    const { A, B, C, baseA, baseB, baseC } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Sugestão A sintético"), B = await empresa(c3, "Buffet Sugestão B sintético"), C = await empresa(c3, "Buffet Sugestão C sintético");
      return { A, B, C, baseA: await comercial(c3, A), baseB: await comercial(c3, B), baseC: await comercial(c3, C) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Sugestão A");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operação Sugestão A");
    const leA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta Sugestão A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Sugestão B");
    const gC = await pessoa(C, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Sugestão C");
    const bases = new Map([[A, baseA], [B, baseB], [C, baseC]]), donos = new Map([[A, gA.u], [B, gB.u], [C, gC.u]]);

    let tel = 0;
    const snapshotDe = (f: string, data: string, ini: string, fim: string, pacote: R, convidados: unknown) => ({ comercial: { valorFinalContrato: 4500 },
      evento: { data, horarioInicio: ini, horarioFim: fim, convidados, convidadosFaturados: 999, pacote },
      aniversariante: { nome: "Lia Sintética", idadeNoEvento: 6, dataNascimento: "2021-05-04" }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    type Op = { ini?: string; fim?: string; convidados?: unknown; pacote?: R | null };
    async function festaFormal(e: string, data: string, op: Op = {}): Promise<Festa> {
      const { ini = "15:00", fim = "19:00", convidados = 40 } = op;
      const base = bases.get(e)!, dono = donos.get(e)!;
      const pacote = op.pacote === undefined ? { id: base.pacote, codigo: "COMPLETA", nome: "Completa sintética" } : op.pacote;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Sugestão Sintética", `55119666${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@sugestao.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, ini, fim, pacote as R, convidados);
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% sugestao ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_SUGESTAO', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("sugestao").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data };
      });
    }
    async function remarcar(p: Festa, data: string, ini: string, fim: string, convidados: unknown = 40) {
      const pacote = { id: bases.get(A)!.pacote, codigo: "COMPLETA", nome: "Completa sintética" };
      p.versao = await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const n = Number((await um("SELECT max(numero_versao) AS n FROM contrato_versoes WHERE contrato_id = $1::uuid", [p.contrato])).n) + 1;
        const snapshot = snapshotDe(p.f, data, ini, fim, pacote, convidados);
        await c3.query("UPDATE contrato_versoes SET status = 'SUBSTITUIDA', substituido_em = now() WHERE contrato_id = $1::uuid AND status = 'ASSINADA'", [p.contrato]);
        const v = (await c3.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, $2, 'ASSINADA', $3::jsonb, $4, now(), 1, $5, 'OTP') RETURNING id::text AS id`, [p.contrato, n, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)])).rows[0].id;
        await c3.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [p.contrato, v]);
        await c3.query("UPDATE contratos SET versao_atual = $2 WHERE id = $1::uuid", [p.contrato, n]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return v;
      });
      p.data = data;
    }

    const ler = (p: Festa, g: P = gA, c = c1) => naTela(c, () => eq.consultarEquipeDaFesta(p.festaId, g.ctx()));
    const sug = async (p: Festa, g: P = gA) => (await ler(p, g)).sugestao;
    const cmd = (p: Festa, corpo: R, g: P = gA, c = c1) => naTela(c, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const prestador = async (nome: string, g: P = gA) => (await naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome }, g.ctx()))).prestadorId;
    const vagaNova = async (p: Festa, funcao: string, g: P = gA, ini = "15:00", fim = "19:00") =>
      (await cmd(p, { acao: "criar_vaga", funcao, data: p.data, horaInicio: ini, horaFim: fim, confirmarAvisos: true }, g)).vagaId as string;
    const designar = (p: Festa, vagaId: string, prestadorId: string, g: P = gA) => cmd(p, { acao: "designar", vagaId, revisao: 1, prestadorId, confirmarAvisos: true }, g);
    /** O corpo que a tela monta a partir da leitura: a prévia (o que falta por função) e a seleção (por padrão, tudo o que falta). */
    function corpoDe(s: Sug, selecao?: Record<string, number>) {
      assert.ok(s && s.ok, "sugestão disponível");
      const criaveis = s.funcoes.filter((f) => !f.ajuste && !f.soNaFesta);
      return { acao: "aplicar_sugestao", regraId: s.regraId, regraRevisao: s.regraRevisao, previa: criaveis.map((f) => ({ chave: f.chave, faltam: f.faltam })),
        selecao: criaveis.map((f) => ({ chave: f.chave, quantidade: selecao ? (selecao[f.rotulo] ?? 0) : f.faltam })) };
    }
    const aplicar = (p: Festa, corpo: R, g: P = gA, c = c1, chave = randomUUID()) =>
      naTela(c, () => eq.comandarEquipe(p.festaId, { chave, versaoId: p.versao, confirmarAvisos: true, ...corpo }, g.ctx())) as Promise<{ vagaIds: string[]; criadas: number }>;
    const contar = async (p: Festa) => {
      const r = await um(`SELECT (SELECT count(*) FROM festa_vagas WHERE festa_id = $1::uuid)::int AS vagas,
        (SELECT count(*) FROM festa_equipe_eventos WHERE festa_id = $1::uuid)::int AS eventos`, [p.festaId]);
      return { vagas: r.vagas as number, eventos: r.eventos as number };
    };
    const porFuncao = (s: Sug) => { assert.ok(s && s.ok); return Object.fromEntries(s.funcoes.map((f) => [f.rotulo, [f.exigidas, f.abertas, f.faltam, f.sobram, f.titularesFaltando]])); };

    // -------------------------------------------------------------------------------- sem a 169 (estado 168)
    if (!com169) {
      const p = await festaFormal(A, "2028-07-03");
      await t.test("168: sem a regra, a sugestão some sem SQL nas tabelas da regra; criar responde 503; a lista segue", async () => {
        capturado = [];
        const l = await ler(p);
        const sqls = capturado; capturado = null;
        assert.equal(l.sugestao, null);
        assert.ok(sqls.some((s) => /pg_class|to_regclass|pg_catalog|information_schema/i.test(s)), "o catálogo foi conferido");
        assert.ok(!sqls.some((s) => /\b(FROM|JOIN)\s+(public\.)?equipe_regra/i.test(s)), "nenhum SQL nas tabelas da 169");
        await assert.rejects(aplicar(p, { acao: "aplicar_sugestao", regraRevisao: 1, previa: [], selecao: [] }), erro(503, /Criar as vagas sugeridas ainda não está disponível/));
        const lista = await naTela(c1, () => lis.consultarFestasDaEquipe(gA.ctx(), { de: "2028-07-01", ate: "2028-07-31" }));
        assert.deepEqual(lista.festas.map((f) => [f.festaId, f.situacao, f.sugestao]), [[p.festaId, "SEM_EQUIPE", null]]);
        assert.equal((await contar(p)).vagas, 0);
      });
      return;
    }

    const rev1 = (await naTela(c1, () => rg.salvarRegra(envio(baseA.pacote, 0), gA.ctx()))).revisao;

    // -------------------------------------------------------------------------------- com a 169 sem a 170
    if (!com170) {
      // r2 (P2-3 do Astra): sem a 170 o detalhe e a lista ficam como na F1b (sem sugestão, sem selo, fora do filtro por sugestão) e o
      // comando responde 503; a 169 e a 170 são conferidas uma vez por operação, antes de qualquer SQL nas tabelas da regra.
      const p = await festaFormal(A, "2028-07-03");
      const comTitular = await festaFormal(A, "2028-07-04");
      const m = await vagaNova(comTitular, "Monitor");
      await designar(comTitular, m, await prestador("Ana Sem 170 Sintética"));
      await t.test("169 sem a 170: detalhe sem sugestão, lista como na F1b, criar responde 503 antes de travar o fluxo; nenhum SQL na regra", async () => {
        const semRegra = (sqls: string[]) => !sqls.some((x) => /\b(FROM|JOIN)\s+(public\.)?equipe_regra/i.test(x));
        capturado = [];
        const l = await ler(p);
        let sqls = capturado; capturado = null;
        assert.equal(l.sugestao, null, "detalhe sem sugestão");
        assert.ok(semRegra(sqls), "detalhe: nenhum SQL nas tabelas da 169");
        assert.equal((await ler(comTitular)).sugestao, null);
        capturado = [];
        const lista = await naTela(c1, () => lis.consultarFestasDaEquipe(gA.ctx(), { de: "2028-07-01", ate: "2028-07-31" }));
        const so = await naTela(c1, () => lis.consultarFestasDaEquipe(gA.ctx(), { de: "2028-07-01", ate: "2028-07-31", soIncompletas: true }));
        sqls = capturado; capturado = null;
        assert.ok(semRegra(sqls), "lista: nenhum SQL nas tabelas da 169");
        assert.deepEqual(lista.festas.map((f) => [f.festaId, f.situacao, f.pendente, f.sugestao]).sort(),
          [[p.festaId, "SEM_EQUIPE", true, null], [comTitular.festaId, "COMPLETA", false, null]].sort(), "sem selo; a completa não vira pendente pela regra");
        assert.deepEqual(so.festas.map((f) => f.festaId), [p.festaId], "a completa (regra pede 2 Monitores) fica fora do filtro");
        const antes = await contar(p);
        capturado = [];
        await assert.rejects(aplicar(p, { acao: "aplicar_sugestao", regraRevisao: rev1, previa: [], selecao: [] }), erro(503, /Criar as vagas sugeridas ainda não está disponível/));
        sqls = capturado; capturado = null;
        assert.ok(semRegra(sqls), "comando: nenhum SQL nas tabelas da 169");
        assert.ok(!sqls.some((x) => /FOR UPDATE/i.test(x) && /contrato_fluxos|fechamentos|contratos/i.test(x)), "503 antes da trava do fluxo");
        assert.ok(!sqls.some((x) => /^\s*INSERT/i.test(x) && /festa_/i.test(x)), "nada gravado");
        assert.deepEqual(await contar(p), antes);
      });
      return;
    }

    // -------------------------------------------------------------------------------- 170
    const ana = await prestador("Ana Sugestão Sintética"), bia = await prestador("Bia Sugestão Sintética");

    await t.test("leitura: regra × todas as vagas abertas por função normalizada; dois monitores com duas vagas e um titular = nada a criar e um titular faltando", async () => {
      const p = await festaFormal(A, "2028-07-03");
      const s0 = await sug(p);
      assert.ok(s0 && s0.ok);
      assert.deepEqual([s0.aplicavel, s0.regraRevisao, s0.convidados, s0.faixa, s0.faltam], [true, rev1, 40, { de: 1, ate: 50 }, 3], "usa convidados, não convidadosFaturados");
      const v1 = await vagaNova(p, "  monitor ");
      await vagaNova(p, "MONITOR");
      await designar(p, v1, ana);
      const s = await sug(p);
      assert.deepEqual(porFuncao(s), { Monitor: [2, 2, 0, 0, 1], "Garçom": [1, 0, 1, 0, 0] });
      assert.ok(s && s.ok && s.faltam === 1 && s.titularesFaltando === 1);
      const g = s.funcoes.find((f) => f.rotulo === "Garçom")!;
      assert.deepEqual([g.inicioLocal, g.fimLocal, g.foraDoHorario], ["2028-07-03T14:30", "2028-07-03T20:30", true]);
      // Vaga a mais só avisa (sobram); nada é encerrado.
      await vagaNova(p, "Monitor");
      assert.deepEqual(porFuncao(await sug(p)).Monitor, [2, 3, 0, 1, 1]);
    });

    await t.test("sem valores: a leitura de quem opera e de quem consulta não traz centavos; corpo com valor é recusado; vagas nascem sem valor também para a Gestão", async () => {
      const p = await festaFormal(A, "2028-07-04");
      for (const g of [opA, leA, gA]) assert.doesNotMatch(JSON.stringify((await ler(p, g)).sugestao), /valor|centavos|15000|9900/i);
      const s = await sug(p, opA);
      await assert.rejects(aplicar(p, { ...corpoDe(s), valorCentavos: 15000 }, opA), { name: "ZodError" });
      await assert.rejects(aplicar(p, { ...corpoDe(s), selecao: [{ chave: "monitor", quantidade: 1, valorCentavos: 100 }] }, opA), { name: "ZodError" });
      const r = await aplicar(p, corpoDe(await sug(p, gA)), gA);
      assert.equal(r.criadas, 3);
      const valores = (await c3.query("SELECT valor_centavos FROM festa_vagas WHERE id = ANY($1::uuid[])", [r.vagaIds])).rows.map((x) => x.valor_centavos);
      assert.deepEqual(valores, [null, null, null], "valor nulo para todos (decisão conservadora)");
      const ev = (await c3.query("SELECT valores FROM festa_equipe_eventos WHERE festa_id = $1::uuid", [p.festaId])).rows;
      assert.ok(ev.every((x) => x.valores === null), "nenhum evento com valores");
    });

    await t.test("confirmar: aviso de horário uma vez para o lote; vagas uma vez; recibo único com a chave; repetição devolve o mesmo, também depois de a regra mudar", async () => {
      const p = await festaFormal(A, "2028-07-05");
      const s = await sug(p, opA);
      const corpo = corpoDe(s);
      const antes = await contar(p);
      await assert.rejects(naTela(c1, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, opA.ctx())), (e: unknown) => {
        const x = e as { status?: number; avisos?: Array<{ tipo: string; mensagem: string }> };
        return x.status === 409 && x.avisos?.length === 1 && x.avisos[0].tipo === "FORA_DO_HORARIO"
          && /Monitor: 14:00–20:00/.test(x.avisos[0].mensagem) && /Garçom: 14:30–20:30/.test(x.avisos[0].mensagem);
      }, "um aviso para o lote, com os horários de cada função");
      assert.deepEqual(await contar(p), antes, "aviso não grava");
      const chave = randomUUID();
      const r = await aplicar(p, corpo, opA, c1, chave);
      assert.equal(r.criadas, 3); assert.equal(r.vagaIds.length, 3);
      const l = await ler(p, opA);
      assert.deepEqual(l.vagas.map((v) => [v.funcao, v.inicio.slice(11), v.fim.slice(11)]).sort(), [["Garçom", "14:30", "20:30"], ["Monitor", "14:00", "20:00"], ["Monitor", "14:00", "20:00"]]);
      const ev = (await c3.query(`SELECT tipo, vaga_id, chave_idempotencia::text AS chave, dados FROM festa_equipe_eventos WHERE festa_id = $1::uuid ORDER BY criado_em, id`, [p.festaId])).rows;
      assert.deepEqual(ev.map((e) => e.tipo), ["VAGA_CRIADA", "VAGA_CRIADA", "VAGA_CRIADA", "SUGESTAO_APLICADA"]);
      assert.ok(ev.slice(0, 3).every((e) => e.chave === null && e.dados.origem === "SUGESTAO"), "evento por vaga sem a chave do lote");
      assert.equal(ev[3].chave, chave); assert.equal(ev[3].vaga_id, null);
      assert.deepEqual([ev[3].dados.regraId, ev[3].dados.regraRevisao, ev[3].dados.convidados, ev[3].dados.resultado], [s!.regraId, rev1, 40, r]);
      assert.equal((await sug(p, opA))?.ok && (await sug(p, opA) as { faltam: number }).faltam, 0, "nada mais a criar");
      // Repetição (timeout da tela): mesma chave e mesmo corpo devolvem o resultado original, sem gravar de novo.
      const depois = await contar(p);
      assert.deepEqual(await aplicar(p, corpo, opA, c1, chave), r);
      assert.deepEqual(await contar(p), depois);
      // A regra muda (revisão nova): a repetição ainda devolve o original, consultada antes da prévia velha.
      const rev2 = (await naTela(c1, () => rg.salvarRegra(envio(baseA.pacote, rev1, [{ de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 4 }, { funcao: 1, quantidade: 1 }] },
        { de: 51, ate: 80, quantidades: [{ funcao: 0, quantidade: 3 }, { funcao: 1, quantidade: 2 }] }]), gA.ctx()))).revisao;
      assert.equal(rev2, rev1 + 1);
      assert.deepEqual(await aplicar(p, corpo, opA, c1, chave), r, "repetição depois da regra mudar");
      assert.deepEqual(await contar(p), depois);
      // Pedido novo com a prévia velha (revisão antiga) recusa sem criar; com a leitura nova, cria só o que a regra nova pede.
      await assert.rejects(aplicar(p, corpo, opA), erro(409, MSG_MUDOU));
      await assert.rejects(aplicar(p, { ...corpo, regraRevisao: rev2 }, opA), erro(409, MSG_MUDOU), "revisão nova com a prévia velha");
      assert.deepEqual(await contar(p), depois);
      const s2 = await sug(p, opA);
      assert.deepEqual(porFuncao(s2).Monitor, [4, 2, 2, 0, 2]);
      assert.equal((await aplicar(p, corpoDe(s2), opA)).criadas, 2);
      // Mesma chave com outro corpo: recusa (chave de outro pedido), nada gravado.
      await assert.rejects(aplicar(p, { ...corpo, selecao: [] }, opA, c1, chave), (e: unknown) => [409, 422, 400].includes(Number((e as { status?: number }).status)));
      // Volta a regra da base para os outros cenários.
      const rev3 = (await naTela(c1, () => rg.salvarRegra(envio(baseA.pacote, rev2), gA.ctx()))).revisao;
      // Revisão nova que não muda o que falta (só a folga de um Monitor): a prévia continua igual, mas o pedido com a
      // revisão antiga recusa sem criar, porque o turno das vagas mudaria.
      const pr = await festaFormal(A, "2028-07-05", { ini: "20:00", fim: "23:00" });
      const sr = await sug(pr, opA);
      const folga = envio(baseA.pacote, rev3) as { funcoes: Array<{ minutosAntes: number }> };
      folga.funcoes[0].minutosAntes = 45;
      const rev4 = (await naTela(c1, () => rg.salvarRegra(folga, gA.ctx()))).revisao;
      assert.deepEqual(corpoDe(await sug(pr, opA)).previa, corpoDe(sr).previa, "o que falta não mudou");
      await assert.rejects(aplicar(pr, corpoDe(sr), opA), erro(409, MSG_MUDOU), "revisão antiga recusa mesmo com a prévia igual");
      assert.equal((await contar(pr)).vagas, 0);
      await naTela(c1, () => rg.salvarRegra(envio(baseA.pacote, rev4), gA.ctx()));
    });
    const idAtual = async () => (await um("SELECT id::text AS id FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid", [A, baseA.pacote])).id as string;
    const revAtual = async () => Number((await um("SELECT revisao FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid", [A, baseA.pacote])).revisao);

    await t.test("seleção parcial, seleção acima do que falta, zero vagas e funções que pedem ajuste", async () => {
      const p = await festaFormal(A, "2028-07-06");
      const s = await sug(p, opA);
      const r = await aplicar(p, corpoDe(s, { Monitor: 1 }), opA);
      assert.equal(r.criadas, 1);
      assert.deepEqual(porFuncao(await sug(p, opA)), { Monitor: [2, 1, 1, 0, 1], "Garçom": [1, 0, 1, 0, 0] }, "só um Monitor criado; o Garçom continua faltando");
      const s2 = await sug(p, opA);
      await assert.rejects(aplicar(p, corpoDe(s2, { Monitor: 2 }), opA), erro(400, /no máximo o que falta/));
      const antes = await contar(p);
      const zero = await aplicar(p, corpoDe(s2, {}), opA);
      assert.deepEqual(zero, { vagaIds: [], criadas: 0 });
      const depois = await contar(p);
      assert.deepEqual([depois.vagas, depois.eventos], [antes.vagas, antes.eventos + 1], "zero vagas: só o recibo");
      // Festa de 22h30: com a folga, as duas funções passam de 24 h e ficam em ajuste, com o motivo; nada é criável.
      const longa = await festaFormal(A, "2028-07-07", { ini: "01:00", fim: "23:30" });
      const sl = await sug(longa, opA);
      assert.ok(sl && sl.ok);
      assert.deepEqual([sl.ajustes, sl.faltam, sl.funcoes.map((f) => f.ajuste?.motivo)], [2, 0, ["TURNO_LONGO", "TURNO_LONGO"]]);
      assert.match(sl.funcoes[0].ajuste!.mensagem, /menos de 24 horas/);
      assert.deepEqual((await aplicar(longa, corpoDe(sl), opA)).criadas, 0, "função em ajuste nunca é criada");
      await assert.rejects(aplicar(longa, { ...corpoDe(sl), selecao: [{ chave: sl.funcoes[0].chave, quantidade: 1 }] }, opA), erro(400));
      assert.equal((await contar(longa)).vagas, 0);
    });

    await t.test("motivos sem sugestão: pacote não identificado, convidados não informados ou fora das faixas; o comando recusa sem criar", async () => {
      const legado = await festaFormal(A, "2028-07-08", { pacote: { codigo: "COMPLETA", nome: "Legado sem id" } });
      const sem = await festaFormal(A, "2028-07-08", { ini: "20:00", fim: "23:00", convidados: "muitos" });
      const fora = await festaFormal(A, "2028-07-09", { convidados: 120 });
      const outro = await festaFormal(A, "2028-07-09", { ini: "20:00", fim: "23:00", pacote: { id: baseB.pacote, codigo: "X", nome: "Pacote de outra empresa" } });
      const motivos = [];
      for (const p of [legado, sem, fora, outro]) {
        const s = await sug(p, opA);
        assert.ok(s && !s.ok);
        assert.equal(s.aplicavel, false);
        motivos.push(s.motivo);
        await assert.rejects(aplicar(p, { acao: "aplicar_sugestao", regraId: await idAtual(), regraRevisao: await revAtual(), previa: [], selecao: [] }, opA), erro(409, MSG_MUDOU));
        assert.equal((await contar(p)).vagas, 0);
      }
      assert.deepEqual(motivos, ["PACOTE_NAO_IDENTIFICADO", "CONVIDADOS_NAO_INFORMADOS", "FORA_DAS_FAIXAS", "SEM_REGRA"], "regra de outra empresa não vale");
    });

    await t.test("capacidade e isolamento: quem só consulta vê sem o botão e não cria; outra empresa não vê nem cria", async () => {
      const p = await festaFormal(A, "2028-07-10");
      const s = await sug(p, leA);
      assert.ok(s && s.ok); assert.equal(s.aplicavel, false);
      // M02-F1c.3: quem pode editar a regra vem dito pelo servidor (só a Gestão), com ou sem sugestão calculada.
      const legada = await festaFormal(A, "2028-07-10", { ini: "20:00", fim: "23:00", pacote: null });
      for (const [g, edita] of [[gA, true], [opA, false], [leA, false]] as const) {
        assert.equal((await sug(p, g))!.podeEditarRegra, edita);
        assert.equal((await sug(legada, g))!.podeEditarRegra, edita);
      }
      await assert.rejects(aplicar(p, corpoDe(s), leA), erro(403, /FESTA_OPERAR/));
      await assert.rejects(ler(p, gB), erro(404));
      await assert.rejects(aplicar(p, corpoDe(s), gB), erro(404));
      assert.equal((await contar(p)).vagas, 0);
    });

    await t.test("duas telas: a segunda confirmação com a mesma prévia recebe 409 e não cria nada parcial", async () => {
      const p = await festaFormal(A, "2028-07-11");
      const s1 = await sug(p, opA), s2 = await sug(p, gA);
      assert.equal((await aplicar(p, corpoDe(s1), opA)).criadas, 3);
      const antes = await contar(p);
      await assert.rejects(aplicar(p, corpoDe(s2), gA), erro(409, MSG_MUDOU));
      await assert.rejects(aplicar(p, corpoDe(s2, { Garçom: 1 }), gA), erro(409, MSG_MUDOU), "nem a parte que ainda caberia");
      assert.deepEqual(await contar(p), antes);
    });

    await t.test("concorrência com a criação manual: o lote espera a trava do fluxo (pg_blocking_pids), relê as vagas e recusa a prévia que ficou velha", async () => {
      const p = await festaFormal(A, "2028-07-12");
      const s = await sug(p, opA);
      const pid1 = await pid(c1), pid2 = await pid(c2);
      const chegou = adiado(), seguir = adiado();
      barreira = { conexao: c2, trecho: /INSERT INTO festa_vagas/, chegou, seguir };
      const manual = naTela(c2, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, acao: "criar_vaga", funcao: "Monitor", data: p.data,
        horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }, gA.ctx()));
      await chegou.p;
      const lote = aplicar(p, corpoDe(s), opA, c1).then(() => null, (e: unknown) => e as Error & { status?: number });
      try { await esperarBloqueio(c3, pid1, pid2); } finally { seguir.liberar(); }
      await manual;
      const r = await lote;
      assert.ok(r !== null && r.status === 409 && MSG_MUDOU.test(r.message), `lote recusado depois da manual: ${String(r)}`);
      assert.deepEqual(porFuncao(await sug(p, opA)).Monitor, [2, 1, 1, 0, 1]);
      assert.equal((await contar(p)).vagas, 1, "só a vaga manual");
      // E ao contrário: o lote segura a trava e a manual espera; depois as duas valem e nada se duplica.
      const s2 = await sug(p, opA);
      const chegou2 = adiado(), seguir2 = adiado();
      barreira = { conexao: c1, trecho: /INSERT INTO festa_vagas/, chegou: chegou2, seguir: seguir2 };
      const lote2 = aplicar(p, corpoDe(s2), opA, c1);
      await chegou2.p;
      const manual2 = naTela(c2, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, acao: "criar_vaga", funcao: "Garçom", data: p.data,
        horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }, gA.ctx()));
      try { await esperarBloqueio(c3, pid2, pid1); } finally { seguir2.liberar(); }
      assert.equal((await lote2).criadas, 2);
      await manual2;
      assert.deepEqual(porFuncao(await sug(p, opA)), { Monitor: [2, 2, 0, 0, 2], "Garçom": [1, 2, 0, 1, 1] });
    });

    await t.test("r2 P2-2: função que existe só nas vagas da festa aparece como sobra (rótulo da vaga, exigência zero) e nunca entra no lote", async () => {
      const p = await festaFormal(A, "2028-07-16");
      await vagaNova(p, "  Recepcionista ");
      await vagaNova(p, "RECEPCIONISTA");
      const s = await sug(p, opA);
      assert.ok(s && s.ok);
      const r = s.funcoes.find((f) => f.soNaFesta)!;
      assert.deepEqual([r.rotulo, r.exigidas, r.abertas, r.faltam, r.sobram, r.ajuste], ["Recepcionista", 0, 2, 0, 2, null], "rótulo da vaga, sem espaços nas pontas");
      assert.deepEqual([s.faltam, s.sobram], [3, 2]);
      assert.equal(s.funcoes.filter((f) => f.soNaFesta).length, 1, "as duas grafias são a mesma função");
      await assert.rejects(aplicar(p, { ...corpoDe(s), selecao: [...corpoDe(s).selecao, { chave: r.chave, quantidade: 1 }] }, opA), erro(400));
      await assert.rejects(aplicar(p, { ...corpoDe(s), previa: [...corpoDe(s).previa, { chave: r.chave, faltam: 0 }] }, opA), erro(409, MSG_MUDOU), "a sobra não faz parte da prévia");
      const ok = await aplicar(p, corpoDe(s), opA);
      assert.equal(ok.criadas, 3);
      const recibo = (await um("SELECT dados FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'SUGESTAO_APLICADA'", [p.festaId])).dados as { funcoes: Array<{ funcao: string }> };
      assert.deepEqual(recibo.funcoes.map((x) => x.funcao).sort(), ["Garçom", "Monitor"], "a sobra fica fora do recibo");
      assert.deepEqual(porFuncao(await sug(p, opA)).Recepcionista, [0, 2, 0, 2, 0]);
    });

    await t.test("r2 P2-4: faltantes que dependem de ajuste da folga entram na lista (ajustar) e nas pendências; o lote cria só as criáveis", async () => {
      // Empresa B: Monitor sem folga (1) e Vigia com 600/600 min (2): numa festa de 4 h o turno do Vigia chega a 24 h e pede ajuste.
      await naTela(c1, () => rg.salvarRegra({ pacoteId: baseB.pacote, revisao: 0, funcoes: [{ rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: null },
        { rotulo: "Vigia", minutosAntes: 600, minutosDepois: 600, valorCentavos: null }], faixas: [{ de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 1 }, { funcao: 1, quantidade: 2 }] }] }, gB.ctx()));
      const MES = { de: "2028-10-01", ate: "2028-10-31" };
      const p = await festaFormal(B, "2028-10-02");
      const s = await sug(p, gB);
      assert.ok(s && s.ok);
      assert.deepEqual([s.faltam, s.ajustes, (s as unknown as { faltamAjuste: number }).faltamAjuste], [1, 1, 2]);
      const da = async (g = gB, so = false) => (await naTela(c1, () => lis.consultarFestasDaEquipe(g.ctx(), { ...MES, soIncompletas: so }))).festas.find((f) => f.festaId === p.festaId);
      assert.deepEqual((await da())?.sugestao, { sugeridas: 3, faltam: 1, ajustar: 2 });
      const r = await aplicar(p, corpoDe(s), gB);
      assert.equal(r.criadas, 1, "só o Monitor");
      await assert.rejects(aplicar(p, { ...corpoDe(await sug(p, gB)), selecao: [{ chave: s.funcoes.find((f) => f.ajuste)!.chave, quantidade: 1 }] }, gB), erro(400), "a função em ajuste nunca é criada");
      await designar(p, r.vagaIds[0], await prestador("Bruno Vigia Sintético", gB), gB);
      const l = await da();
      assert.deepEqual([l?.situacao, l?.pendente, l?.sugestao], ["COMPLETA", true, { sugeridas: 3, faltam: 0, ajustar: 2 }], "o Monitor preenchido não tira a festa das pendências");
      assert.ok(await da(gB, true), "entra em Só incompletas");
    });

    await t.test("r2 P3-3: a 170 é reconhecida só pela definição exata do CHECK, validado; uma restrição que só menciona SUGESTAO_APLICADA não habilita o lote", async () => {
      const ss = exigirCjs(resolve(raiz, "lib/equipe/sugestao.service.ts")) as { aplicacaoInstalada(tx: unknown): Promise<boolean>; sugestaoInstalada(tx: unknown): Promise<boolean> };
      // Esta base já tem recibos gravados; o CHECK que recusa o tipo fica na prova do rollback (migration-170.postgres.test.ts).
      const x = executor(c3);
      assert.deepEqual([await ss.aplicacaoInstalada(x), await ss.sugestaoInstalada(x)], [true, true]);
      const DOZE = "'PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA', 'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA'";
      for (const [def, valida] of [[`tipo IN (${DOZE}, 'SUGESTAO_APLICADA') AND length(tipo) > 0`, true], [`tipo IN (${DOZE}, 'SUGESTAO_APLICADA', 'OUTRO')`, true], [`tipo IN (${DOZE}, 'SUGESTAO_APLICADA')`, false]] as const) {
        await c3.query("BEGIN");
        try {
          await c3.query("ALTER TABLE public.festa_equipe_eventos DROP CONSTRAINT kidmais167_eventos_tipo_check");
          await c3.query(`ALTER TABLE public.festa_equipe_eventos ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (${def})${valida ? "" : " NOT VALID"}`);
          assert.deepEqual([await ss.aplicacaoInstalada(x), await ss.sugestaoInstalada(x)], [false, false], def);
        } finally { await c3.query("ROLLBACK"); }
      }
      assert.equal(await ss.sugestaoInstalada(x), true, "a 170 de volta");
    });

    await t.test("r2 P3-2: com só a linha do fluxo travada por outra conexão, o lote espera nela (pg_blocking_pids) e segue quando ela solta", async () => {
      const p = await festaFormal(A, "2028-07-17");
      const s = await sug(p, opA);
      const pid1 = await pid(c1), pid2 = await pid(c2);
      let lote: Promise<unknown> | null = null;
      await c2.query("BEGIN");
      try {
        await c2.query("SELECT contrato_id FROM contrato_fluxos WHERE contrato_id = $1::uuid FOR UPDATE", [p.contrato]);
        const travas = (await c3.query<{ t: string }>(`SELECT DISTINCT c.relname AS t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = $1 AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace ORDER BY 1`, [pid2])).rows.map((r) => r.t);
        assert.deepEqual(travas, ["contrato_fluxos"], "a outra conexão segura só o fluxo");
        lote = aplicar(p, corpoDe(s), opA, c1).then((r) => r, (e: unknown) => e);
        await esperarBloqueio(c3, pid1, pid2);
        assert.equal((await contar(p)).vagas, 0, "nada criado enquanto espera");
      } finally { await c2.query("ROLLBACK"); }
      const r = await lote as { criadas?: number };
      assert.equal(r.criadas, 3, `o lote segue depois que o fluxo é solto: ${String(r)}`);
    });

    await t.test("remarcação e cancelamento: versão velha recusa; depois da remarcação vale o horário novo; festa cancelada não cria", async () => {
      const p = await festaFormal(A, "2028-07-13");
      const s = await sug(p, opA);
      const velha = p.versao;
      await remarcar(p, "2028-07-20", "16:00", "20:00");
      await assert.rejects(naTela(c1, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: velha, confirmarAvisos: true, ...corpoDe(s) }, opA.ctx())), erro(409));
      assert.equal((await contar(p)).vagas, 0);
      const s2 = await sug(p, opA);
      assert.ok(s2 && s2.ok);
      assert.equal(s2.funcoes[0].inicioLocal, "2028-07-20T15:00");
      assert.equal((await aplicar(p, corpoDe(s2), opA)).criadas, 3);
      // Repetição depois da remarcação: a mesma chave com o corpo original (versão velha) devolve o resultado original,
      // porque a repetição é consultada antes de conferir a versão do contrato.
      const pk = await festaFormal(A, "2028-07-15");
      const sk = await sug(pk, opA), chave = randomUUID(), versaoK = pk.versao;
      const rk = await aplicar(pk, corpoDe(sk), opA, c1, chave);
      await remarcar(pk, "2028-07-22", "16:00", "20:00");
      const repetido = await naTela(c1, () => eq.comandarEquipe(pk.festaId, { chave, versaoId: versaoK, confirmarAvisos: true, ...corpoDe(sk) }, opA.ctx()));
      assert.deepEqual(repetido, rk, "repetição depois da remarcação devolve o original");
      assert.equal((await contar(pk)).vagas, 3);
      const q = await festaFormal(A, "2028-07-14");
      const sq = await sug(q, opA);
      await naTela(c1, () => festas.comandarFesta(q.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: 1, versaoId: q.versao, motivo: "Família desistiu (sintético)" }, gA.ctx()));
      const lida = await ler(q, opA);
      assert.equal(lida.sugestao?.aplicavel, false, "cancelada: sem botão");
      await assert.rejects(aplicar(q, corpoDe(sq), opA), (e: unknown) => [409, 404].includes(Number((e as { status?: number }).status)));
      assert.equal((await contar(q)).vagas, 0);
    });

    await t.test("com a F2: festa com convite aberto numa vaga cria só o que falta; convite, reserva e aprovação intactos", async () => {
      const cv = exigirCjs(resolve(raiz, "lib/equipe/convites.ts")) as Conv;
      const planos = exigirCjs(resolve(raiz, "lib/assinatura/limites-usuarios.ts")) as Planos;
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), 'PROFISSIONAL', 'MENSAL', 'teste-170', 9700, 9700, $2) RETURNING id::text AS id`, [A, gA.u])).rows[0].id;
        await c3.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $2 WHERE id = $1`, [k, cod("pay_")]);
        await c3.query(`INSERT INTO empresa_assinaturas (empresa_id, plano, situacao, ciclo, periodo_atual_fim, teste_inicio, teste_fim, contratacao_atual_id)
          VALUES ($1, 'PROFISSIONAL', 'ATIVA', 'MENSAL', now() + interval '30 days', now() - interval '40 days', now() - interval '10 days', $2)
          ON CONFLICT (empresa_id) DO UPDATE SET plano = EXCLUDED.plano, contratacao_atual_id = EXCLUDED.contratacao_atual_id`, [A, k]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      assert.equal(await planos.planoConfirmado(executor(c3), A), "profissional");
      const p = await festaFormal(A, "2028-07-15");
      const vaga = await vagaNova(p, "Monitor");
      const conv = (corpo: R) => naTela(c1, () => cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, gA.ctx()));
      const vc = async () => (await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, gA.ctx()))).vagas.find((v) => v.vagaId === vaga)!;
      let v = await vc();
      const { reservaId } = await conv({ acao: "adicionar_reserva", vagaId: vaga, prestadorId: bia, lista: v.lista, revisao: v.revisao }) as { reservaId: string };
      v = await vc();
      await conv({ acao: "aprovar_reserva", vagaId: vaga, reservaId, valorCentavos: 18000, compensacaoCentavos: 0, lista: v.lista, revisao: v.revisao });
      v = await vc();
      const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a;
      const of = await conv({ acao: "criar_oferta", vagaId: vaga, revisao: v.revisao, reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: true, conflitosVistos: [] }) as { ofertaId: string };
      const retrato = async () => (await um(`SELECT md5(coalesce(string_agg(t, '|' ORDER BY t), '')) AS h FROM (
        SELECT o::text AS t FROM festa_vaga_ofertas o WHERE vaga_id = $1::uuid UNION ALL SELECT r::text FROM festa_vaga_reservas r WHERE vaga_id = $1::uuid
        UNION ALL SELECT v::text FROM festa_vagas v WHERE id = $1::uuid) x`, [vaga])).h;
      const antes = await retrato();
      const s = await sug(p, opA);
      assert.deepEqual(porFuncao(s).Monitor, [2, 1, 1, 0, 1], "a vaga com convite conta uma vez");
      const r = await aplicar(p, corpoDe(s), opA);
      assert.equal(r.criadas, 2, "um Monitor e um Garçom");
      assert.equal(await retrato(), antes, "convite, reserva, aprovação e vaga do convite intactos");
      assert.equal((await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [of.ofertaId])).estado, "ABERTA");
    });

    await t.test("lista: 'Sugestão a aplicar' calculada antes do filtro; sem equipe com regra diz que há sugestão; nada gravado ao listar", async () => {
      const AGOSTO = { de: "2028-08-01", ate: "2028-08-31" };
      const semEquipe = await festaFormal(A, "2028-08-02");
      const completaComFalta = await festaFormal(A, "2028-08-03");
      const m1 = await vagaNova(completaComFalta, "Monitor"); await designar(completaComFalta, m1, ana);
      const completa = await festaFormal(A, "2028-08-04", { pacote: { id: baseA.pacote, codigo: "C", nome: "C" }, convidados: 60 });
      const ids: string[] = [];
      for (const fn of ["Monitor", "Monitor", "Monitor", "Garçom", "Garçom"]) ids.push(await vagaNova(completa, fn));
      for (const [i, vagaId] of ids.entries()) await designar(completa, vagaId, await prestador(`Pessoa ${i} Lista Sintética`));
      const sql: string[] = [];
      capturado = sql;
      const l = await naTela(c1, () => lis.consultarFestasDaEquipe(gA.ctx(), AGOSTO));
      const so = await naTela(c1, () => lis.consultarFestasDaEquipe(leA.ctx(), { ...AGOSTO, soIncompletas: true }));
      capturado = null;
      const da = (id: string) => l.festas.find((f) => f.festaId === id)!;
      assert.deepEqual([da(semEquipe.festaId).situacao, da(semEquipe.festaId).sugestao], ["SEM_EQUIPE", { sugeridas: 3, faltam: 3, ajustar: 0 }]);
      assert.deepEqual([da(completaComFalta.festaId).situacao, da(completaComFalta.festaId).pendente, da(completaComFalta.festaId).sugestao], ["COMPLETA", true, { sugeridas: 3, faltam: 2, ajustar: 0 }]);
      assert.deepEqual([da(completa.festaId).situacao, da(completa.festaId).pendente, da(completa.festaId).sugestao], ["COMPLETA", false, { sugeridas: 5, faltam: 0, ajustar: 0 }]);
      assert.deepEqual(so.festas.map((f) => f.festaId), [semEquipe.festaId, completaComFalta.festaId], "a completa com sugestão a aplicar entra nas pendências");
      assert.deepEqual(sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(s)), [], "nenhuma escrita ao listar");
      assert.doesNotMatch(JSON.stringify(l), /valor|centavos|15000|9900/i);
    });

    await t.test("r2 P3-4: convidados gravados como número 40.0 e como texto \"40.0\" no snapshot: detalhe e lista leem igual", async () => {
      const NOV = { de: "2028-11-01", ate: "2028-11-30" };
      const numero = await festaFormal(A, "2028-11-02"), texto = await festaFormal(A, "2028-11-03");
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,convidados}', '40.0'::jsonb) WHERE id = $1::uuid", [numero.versao]);
        await c3.query("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,convidados}', '\"40.0\"'::jsonb) WHERE id = $1::uuid", [texto.versao]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      assert.equal((await um("SELECT snapshot#>>'{evento,convidados}' AS c FROM contrato_versoes WHERE id = $1::uuid", [numero.versao])).c, "40.0", "o número ficou grafado 40.0");
      const sn = await sug(numero), st = await sug(texto);
      assert.ok(sn && sn.ok && sn.convidados === 40, "detalhe: o número 40.0 vale 40");
      assert.ok(st && !st.ok && st.motivo === "CONVIDADOS_NAO_INFORMADOS", "detalhe: o texto 40.0 não é um inteiro");
      const l = await naTela(c1, () => lis.consultarFestasDaEquipe(gA.ctx(), NOV));
      const da = (id: string) => l.festas.find((x) => x.festaId === id)!;
      assert.deepEqual(da(numero.festaId).sugestao, { sugeridas: 3, faltam: 3, ajustar: 0 }, "lista: o número 40.0 vale 40, como no detalhe");
      assert.equal(da(texto.festaId).sugestao, null, "lista: o texto 40.0 fica sem sugestão, como no detalhe");
    });

    await t.test("prova das 301: 300 festas completas sem falta seguidas de uma que a regra pede mais uma vaga: aparece sozinha e a lista não está limitada", async () => {
      // Empresa C: regra 1–50 = 1 Monitor; 51–80 = 2 Monitores. As 300 primeiras (40 convidados) têm o Monitor preenchido; a
      // última (60 convidados, mesmo dia, mais tarde) também tem um Monitor preenchido: situação COMPLETA, mas a regra pede mais um.
      await naTela(c1, () => rg.salvarRegra({ pacoteId: baseC.pacote, revisao: 0, funcoes: [{ rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: null }],
        faixas: [{ de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 1 }] }, { de: 51, ate: 80, quantidades: [{ funcao: 0, quantidade: 2 }] }] }, gC.ctx()));
      const DIA = { de: "2028-09-10", ate: "2028-09-10" };
      const carla = await prestador("Carla Sugestão Sintética", gC);
      const modelo = await festaFormal(C, DIA.de);
      const vm = await vagaNova(modelo, "Monitor", gC);
      await designar(modelo, vm, carla, gC);
      async function clonar(tabela: string, id: string, mudar: R): Promise<string> {
        const novo = randomUUID();
        const linha = (await c3.query(`SELECT to_jsonb(t) AS j FROM ${tabela} t WHERE id = $1::uuid`, [id])).rows[0].j as R;
        await c3.query(`INSERT INTO ${tabela} SELECT * FROM jsonb_populate_record(NULL::${tabela}, $1::jsonb)`, [JSON.stringify({ ...linha, ...mudar, id: novo })]);
        return novo;
      }
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const d = (await c3.query<{ id: string }>("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [vm])).rows[0].id;
        for (let i = 0; i < 299; i++) {
          const f = await clonar("fechamentos", modelo.f, {});
          const contrato = await clonar("contratos", modelo.contrato, { fechamento_id: f });
          const versao = await clonar("contrato_versoes", modelo.versao, { contrato_id: contrato });
          await c3.query("INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)", [contrato, versao]);
          const festa = await clonar("festas", modelo.festaId, { contrato_id: contrato, versao_contratual_criacao_id: versao, chave_criacao: randomUUID() });
          const vaga = await clonar("festa_vagas", vm, { festa_id: festa, ref_versao_id: versao });
          await clonar("festa_designacoes", d, { vaga_id: vaga });
        }
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      const ultima = await festaFormal(C, DIA.de, { ini: "20:00", fim: "23:00", convidados: 60 });
      const vu = await vagaNova(ultima, "Monitor", gC, "20:00", "23:00");
      await designar(ultima, vu, carla, gC);
      const todas = await naTela(c1, () => lis.consultarFestasDaEquipe(gC.ctx(), DIA));
      assert.deepEqual([todas.festas.length, todas.limitada], [300, true], "controle: sem filtro o teto corta");
      assert.ok(todas.festas.every((f) => f.situacao === "COMPLETA" && !f.pendente && f.sugestao?.faltam === 0), "controle: 300 completas sem falta");
      assert.equal(todas.festas.some((f) => f.festaId === ultima.festaId), false, "controle: a última fica depois do teto");
      const so = await naTela(c1, () => lis.consultarFestasDaEquipe(gC.ctx(), { ...DIA, soIncompletas: true }));
      assert.deepEqual([so.festas.map((f) => f.festaId), so.limitada], [[ultima.festaId], false], "a única com sugestão a aplicar aparece sozinha");
      assert.deepEqual([so.festas[0].situacao, so.festas[0].sugestao], ["COMPLETA", { sugeridas: 2, faltam: 1, ajustar: 0 }]);
    });
    await t.test("r2 P2-1: lote máximo (60 vagas, 20 funções de 60 letras multibyte) cabe no CHECK de 8000 bytes; confirmar e repetir", async () => {
      const sg = exigirCjs(resolve(raiz, "lib/equipe/sugestao.ts")) as { tamanhoJsonbTexto(v: unknown): number; LIMITE_RECIBO_BYTES: number };
      const rot = (i: number) => String(i).padStart(2, "0") + (i % 2 ? "🎉".repeat(58) : "\u0001".repeat(58));
      const revC = Number((await um("SELECT revisao FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid", [C, baseC.pacote])).revisao);
      await naTela(c1, () => rg.salvarRegra({ pacoteId: baseC.pacote, revisao: revC,
        funcoes: Array.from({ length: 20 }, (_, i) => ({ rotulo: rot(i), minutosAntes: 0, minutosDepois: 0, valorCentavos: null })),
        faixas: [{ de: 1, ate: 80, quantidades: Array.from({ length: 20 }, (_, i) => ({ funcao: i, quantidade: 3 })) }] }, gC.ctx()));
      const p = await festaFormal(C, "2028-09-20");
      const s = await sug(p, gC);
      assert.ok(s && s.ok);
      assert.deepEqual([s.funcoes.length, s.faltam], [20, 60]);
      const chave = randomUUID();
      const r = await aplicar(p, corpoDe(s), gC, c1, chave);
      assert.deepEqual([r.criadas, r.vagaIds.length], [60, 60]);
      const ev = (await c3.query<{ dados: { funcoes: Array<{ funcao: string; faltavam: number; pedidas: number }>; resultado: unknown }; b: number }>(
        "SELECT dados, octet_length(dados::text) AS b FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'SUGESTAO_APLICADA'", [p.festaId])).rows;
      assert.equal(ev.length, 1);
      const b = Number(ev[0].b);
      assert.ok(b <= sg.LIMITE_RECIBO_BYTES, `recibo com ${b} bytes`);
      assert.equal(sg.tamanhoJsonbTexto(ev[0].dados), b, "a conta do serviço é a do PostgreSQL");
      assert.deepEqual(ev[0].dados.resultado, r, "resultado com as 60 vagas preservado");
      assert.equal(ev[0].dados.funcoes.length, 20, "cada função uma vez");
      assert.ok(ev[0].dados.funcoes.every((f, i) => f.faltavam === 3 && f.pedidas === 3 && f.funcao.startsWith(String(i).padStart(2, "0"))), "as duas quantidades e o começo do rótulo");
      const depois = await contar(p);
      assert.deepEqual(await aplicar(p, corpoDe(s), gC, c1, chave), r, "repetição devolve o mesmo");
      assert.deepEqual(await contar(p), depois);
    });

    await t.test("M02-F1c.3: festa na faixa sem teto (51 em diante) recebe a sugestão; rótulos que só diferem no fim ficam distintos no recibo gravado", async () => {
      const revC = Number((await um("SELECT revisao FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid", [C, baseC.pacote])).revisao);
      const nn = (i: number) => String(i).padStart(2, "0");
      await naTela(c1, () => rg.salvarRegra({ pacoteId: baseC.pacote, revisao: revC,
        funcoes: Array.from({ length: 20 }, (_, i) => ({ rotulo: "\u0001".repeat(58) + nn(i), minutosAntes: 0, minutosDepois: 0, valorCentavos: null })),
        faixas: [{ de: 1, ate: 50, quantidades: [] }, { de: 51, ate: 32767, quantidades: Array.from({ length: 20 }, (_, i) => ({ funcao: i, quantidade: 3 })) }] }, gC.ctx()));
      const p = await festaFormal(C, "2028-09-21", { convidados: 80 });
      const s = await sug(p, gC);
      assert.ok(s && s.ok);
      assert.deepEqual([s.faixa, s.faltam], [{ de: 51, ate: 32767 }, 60]);
      assert.equal((await aplicar(p, corpoDe(s), gC)).criadas, 60);
      const ev = (await c3.query<{ dados: { funcoes: Array<{ funcao: string }> }; b: number }>(
        "SELECT dados, octet_length(dados::text) AS b FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'SUGESTAO_APLICADA'", [p.festaId])).rows[0];
      assert.ok(Number(ev.b) <= 8000, `recibo com ${ev.b} bytes`);
      assert.equal(new Set(ev.dados.funcoes.map((f) => f.funcao)).size, 20, "vinte nomes distintos no histórico");
      assert.ok(ev.dados.funcoes.every((f, i) => f.funcao.includes("…") && f.funcao.endsWith(nn(i))));
    });
  } finally {
    barreira = null;
    delete global.__kidmaisPgPool;
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c, c === c1);
  }
});
