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
import { cliente, cod, comercial, empresa, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * Página Equipes (M02-F1b): lista das próximas festas pelo SERVIÇO REAL no PostgreSQL DESCARTÁVEL. Roda no modelo 167
 * e também no 165 (sem a 167: o mesmo 503 da F1). Fixtures 100% sintéticas; contrato formalizado gravado com
 * session_replication_role = replica (mesmo atalho de lib/equipe/equipe.postgres.test.ts). Cancelamento e remoção
 * são os reais (comandarFesta). Prova: isolamento entre empresas, contagem (vaga encerrada, designação encerrada,
 * troca conta uma vez, titular sem valor conta), período, exclusões antes da agregação, "a rever" (A9), filtro de
 * incompletas, capacidade, nenhum valor na resposta e nenhuma escrita nem retomada ao abrir a lista.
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
type Festa = { festaId: string; data: string | null; horaInicio: string | null; nome: string; situacao: string; rotulo: string; vagas: number; preenchidas: number;
  faltam: number; aRever: boolean; cobertura: string | null; pendente: boolean } & R;
type Lista = { periodo: { de: string; ate: string; ajustado: boolean }; limitada: boolean; festas: Festa[]; depois: { festas: number; proxima: string } | null };
type Lis = { SQL_FESTAS_DEPOIS: string; consultarFestasDaEquipe(ctx: Ctx, f?: { de?: string | null; ate?: string | null; soIncompletas?: boolean }): Promise<Lista> };
type Eq = { comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }> };
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };

const status = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return `${(e as { status?: number }).status}:${(e as Error).message}`; } };

test("M02-F1b: lista das próximas festas pelo serviço real (167; no 165, o mesmo 503 da F1)", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  let capturado: string[] | null = null;
  const conexaoDa = (c: Client) => ({ async query(sql: string, v?: unknown[]) { capturado?.push(sql); return c.query(sql, v); }, release() {} });
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => { capturado?.push(sql); return (tela.getStore() ?? c1).query(sql, v); }, connect: async () => conexaoDa(tela.getStore() ?? c1) };
  const naTela = <T>(f: () => Promise<T>) => tela.run(c1, f);
  try {
    const lis = exigirCjs(resolve(raiz, "lib/equipe/lista-festas.service.ts")) as Lis;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const tem167 = (await um("SELECT to_regclass('public.festa_vagas') IS NOT NULL AS t")).t === true;

    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@lista-equipe.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture lista')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Lista A sintético"), B = await empresa(c3, "Buffet Lista B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Lista A");
    const leA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta Lista A");
    const semA = await pessoa(A, "ADMINISTRATIVO", [], "Sem capacidade Lista A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Lista B");
    const listar = (p: { ctx(): Ctx }, f: { de?: string | null; ate?: string | null; soIncompletas?: boolean } = {}) => naTela(() => lis.consultarFestasDaEquipe(p.ctx(), f));

    if (!tem167) {
      await t.test("165: chave ligada sem a 167 responde o mesmo 503 da F1, sem consultar tabela da equipe", async () => {
        assert.equal(await status(listar(gA, { de: "2028-03-01", ate: "2028-03-31" })), "503:A equipe da festa ainda não está disponível.");
      });
      return;
    }

    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const bases = new Map([[A, baseA], [B, baseB]]), donos = new Map([[A, gA.u], [B, gB.u]]);
    let tel = 0;
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, aniversariante: { nome: "Lia Sintética", idadeNoEvento: 6, dataNascimento: "2021-05-04" },
      contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data: string, ini = "15:00", fim = "19:00", dataSnapshot = data) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Lista Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@lista-equipe.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, dataSnapshot, ini, fim);
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% lista ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_LISTA', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("lista").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data };
      });
    }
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
    const aguardandoAssinatura = (contrato: string) => emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [contrato]);
      await c3.query("SET LOCAL session_replication_role = origin");
    });
    const comChave = async <T>(valor: string | undefined, f: () => Promise<T>) => {
      const antes = process.env.EQUIPE_ENABLED;
      if (valor === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = valor;
      try { return await f(); } finally { process.env.EQUIPE_ENABLED = antes; }
    };
    const cmd = (festaId: string, corpo: R, p = gA) => naTela(() => eq.comandarEquipe(festaId, { chave: randomUUID(), ...corpo }, p.ctx()));
    const novoPrestador = (corpo: R, p = gA) => naTela(() => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], ...corpo }, p.ctx()));
    const vagaNova = async (p: { festaId: string; versao: string; data: string }, funcao: string) =>
      (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao, data: p.data, horaInicio: "15:00", horaFim: "19:00", confirmarAvisos: true }) as { vagaId: string }).vagaId;
    const cancelar = (p: { festaId: string; versao: string }, versaoId = p.versao) =>
      naTela(() => festas.comandarFesta(p.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: 1, versaoId, motivo: "Família desistiu (sintético)" }, gA.ctx()));
    const invalidar = (p: { festaId: string; versao: string }) =>
      naTela(() => festas.comandarFesta(p.festaId, { acao: "invalidar", chave: randomUUID(), revisao: 1, versaoId: p.versao, motivo: "Festa criada por engano (sintético)" }, gA.ctx()));

    // ---------------------------------------------------------------- cenário (março de 2028, só sintético)
    const JANELA = { de: "2028-03-01", ate: "2028-03-31" };
    const ana = await novoPrestador({ nome: "Ana Lista Sintética", funcoes: ["Monitor"] });                     // sem valor padrão: titular sem valor
    const bia = await novoPrestador({ nome: "Bia Lista Sintética", funcoes: ["Monitor"], valorPadraoCentavos: 22000 });
    const caio = await novoPrestador({ nome: "Caio Lista Sintético", funcoes: ["Garçom"], valorPadraoCentavos: 15000 });

    // p1: 3 vagas abertas (Ana sem valor; troca Ana→Bia conta uma vez; titular removido = vaga vazia) + 1 vaga encerrada.
    const p1 = await festaFormal(A, "2028-03-05", "14:00", "18:00");
    const v1a = await vagaNova(p1, "Monitor"), v1b = await vagaNova(p1, "Monitor"), v1c = await vagaNova(p1, "Garçom"), v1d = await vagaNova(p1, "Cozinha");
    await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1a, revisao: 1, prestadorId: ana.prestadorId, confirmarAvisos: true });
    await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1b, revisao: 1, prestadorId: caio.prestadorId, confirmarAvisos: true });
    await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1b, revisao: 2, prestadorId: bia.prestadorId, motivo: "troca sintética", confirmarAvisos: true });
    await cmd(p1.festaId, { acao: "designar", versaoId: p1.versao, vagaId: v1c, revisao: 1, prestadorId: caio.prestadorId, confirmarAvisos: true });
    await cmd(p1.festaId, { acao: "remover_titular", versaoId: p1.versao, vagaId: v1c, revisao: 2, motivo: "saiu da escala" });
    await cmd(p1.festaId, { acao: "encerrar_vaga", versaoId: p1.versao, vagaId: v1d, revisao: 1, motivo: "não precisa mais" });
    // p2: sem vagas. p3: completa e depois remarcada (A9). p8: completa sem mudança.
    const p2 = await festaFormal(A, "2028-03-06");
    const p3 = await festaFormal(A, "2028-03-07");
    const v3 = await vagaNova(p3, "Monitor");
    await cmd(p3.festaId, { acao: "designar", versaoId: p3.versao, vagaId: v3, revisao: 1, prestadorId: bia.prestadorId, confirmarAvisos: true });
    await remarcar(p3, "2028-03-21", "15:00", "19:00");
    const p8 = await festaFormal(A, "2028-03-08");
    const v8 = await vagaNova(p8, "Monitor");
    await cmd(p8.festaId, { acao: "designar", versaoId: p8.versao, vagaId: v8, revisao: 1, prestadorId: ana.prestadorId, confirmarAvisos: true });
    // Fora do período, cancelada, removida, outra empresa.
    const p4 = await festaFormal(A, "2028-04-02");
    const p5 = await festaFormal(A, "2028-03-09");
    const v5 = await vagaNova(p5, "Monitor");
    await cmd(p5.festaId, { acao: "designar", versaoId: p5.versao, vagaId: v5, revisao: 1, prestadorId: caio.prestadorId, confirmarAvisos: true });
    await cancelar(p5);
    const p6 = await festaFormal(A, "2028-03-10");
    await aguardandoAssinatura(p6.contrato);
    await invalidar(p6);
    const pB = await festaFormal(B, "2028-03-05");
    // p7: contratação cancelada COM A CHAVE DESLIGADA: a equipe fica aberta no banco até a retomada.
    const p7 = await festaFormal(A, "2028-03-11");
    const v7 = await vagaNova(p7, "Monitor");
    await cmd(p7.festaId, { acao: "designar", versaoId: p7.versao, vagaId: v7, revisao: 1, prestadorId: bia.prestadorId, confirmarAvisos: true });
    await comChave("false", () => cancelar(p7));

    const ids = (l: Lista) => l.festas.map((f) => f.festaId);
    const da = (l: Lista, id: string) => l.festas.find((f) => f.festaId === id)!;

    await t.test("contagem: vagas vigentes, titular vigente (troca conta uma vez, sem valor conta), vaga e designação encerradas fora", async () => {
      const l = await listar(gA, JANELA);
      const f1 = da(l, p1.festaId);
      assert.deepEqual([f1.vagas, f1.preenchidas, f1.faltam, f1.situacao, f1.rotulo, f1.cobertura, f1.aRever], [3, 2, 1, "FALTAM", "Falta 1 pessoa", "2 de 3 preenchidas", false]);
      assert.deepEqual([f1.data, f1.horaInicio, f1.nome], ["2028-03-05", "14:00", "Lia Sintética — 6 anos"]);
      assert.deepEqual([da(l, p2.festaId).situacao, da(l, p2.festaId).vagas], ["SEM_EQUIPE", 0]);
      assert.deepEqual([da(l, p8.festaId).situacao, da(l, p8.festaId).aRever, da(l, p8.festaId).pendente], ["COMPLETA", false, false]);
    });

    await t.test("A9: festa remarcada com todas as vagas preenchidas aparece completa e a rever, na data nova", async () => {
      const f3 = da(await listar(gA, JANELA), p3.festaId);
      assert.deepEqual([f3.situacao, f3.aRever, f3.pendente, f3.data, f3.cobertura], ["COMPLETA", true, true, "2028-03-21", "1 de 1 preenchida"]);
    });

    await t.test("período, ordem, exclusões antes da agregação e isolamento entre empresas", async () => {
      const l = await listar(gA, JANELA);
      assert.deepEqual(ids(l), [p1.festaId, p2.festaId, p8.festaId, p3.festaId], "por data; fora do período, cancelada, removida, cancelada na pausa e da outra empresa ficam fora");
      assert.deepEqual(l.periodo, { ...JANELA, ajustado: false });
      assert.ok(ids(await listar(gA, { de: "2028-04-01", ate: "2028-04-30" })).includes(p4.festaId));
      assert.deepEqual(ids(await listar(gB, JANELA)), [pB.festaId], "B só vê a própria festa");
      assert.deepEqual(ids(await listar(leA, JANELA)), ids(l), "quem só consulta vê a mesma lista");
      assert.equal((await listar(gA, { de: "2028-03-01", ate: "2029-03-01" })).periodo.ajustado, true, "teto de 180 dias");
    });

    await t.test("M02-F1c.5: festas depois do período, com os critérios da lista (cancelada, removida e de outra empresa não contam)", async () => {
      // Depois de 08/03: p5 (cancelada, 09), p6 (removida, 10), p7 (cancelada na pausa, 11), p3 (remarcada para 21) e p4 (02/04).
      const ATE8 = { de: "2028-03-01", ate: "2028-03-08" };
      assert.deepEqual((await listar(gA, ATE8)).depois, { festas: 2, proxima: "2028-03-21" }, "só p3 (pela data nova) e p4");
      assert.deepEqual((await listar(gA, { ...ATE8, soIncompletas: true })).depois, { festas: 2, proxima: "2028-03-21" }, "o filtro não muda a conta");
      assert.deepEqual((await listar(leA, ATE8)).depois, { festas: 2, proxima: "2028-03-21" }, "quem só consulta recebe o mesmo");
      assert.deepEqual((await listar(gA, JANELA)).depois, { festas: 1, proxima: "2028-04-02" });
      assert.equal((await listar(gA, { de: "2028-03-01", ate: "2028-04-02" })).depois, null, "a festa do último dia está na lista, não depois");
      assert.deepEqual((await listar(gB, { de: "2028-03-01", ate: "2028-03-04" })).depois, { festas: 1, proxima: "2028-03-05" }, "B só conta a própria festa");
      assert.equal((await listar(gB, ATE8)).depois, null, "as festas de A não contam para B");
      // Teto de 180 dias: conta a partir do fim efetivo (28/02), não do pedido (31/03).
      const cortada = await listar(gA, { de: "2027-09-01", ate: "2028-03-31" });
      assert.deepEqual([cortada.periodo, cortada.festas.length, cortada.depois], [{ de: "2027-09-01", ate: "2028-02-28", ajustado: true }, 0, { festas: 5, proxima: "2028-03-05" }]);
    });

    await t.test("r15 do Astra (P2-1): dia impossível ou texto malformado no snapshot não entra na lista nem na conta, sem abortar a consulta", async () => {
      const { C, baseC } = await emTx(async () => { const C = await empresa(c3, "Buffet Lista C sintético"); return { C, baseC: await comercial(c3, C) }; });
      const gC = await pessoa(C, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão Lista C");
      bases.set(C, baseC); donos.set(C, gC.u);
      for (const ruim of ["2028-02-30", "2028-03-2x", "2028-13-01", "2028-03-00", "20280310", "amanhã", ""]) await festaFormal(C, "2028-03-10", "15:00", "19:00", ruim);
      const valida = await festaFormal(C, "2028-03-05");
      const FEV = { de: "2028-02-01", ate: "2028-02-28" };
      const antes = await listar(gC, FEV);
      assert.deepEqual([ids(antes), antes.depois], [[], { festas: 1, proxima: "2028-03-05" }]);
      const ate = await listar(gC, { de: FEV.de, ate: antes.depois!.proxima });
      assert.deepEqual([ids(ate), ate.depois], [[valida.festaId], null], "a data anunciada serve no campo Até");
      assert.deepEqual(ids(await listar(gC, JANELA)), [valida.festaId], "2028-03-2x e 2028-03-00 fora da lista de março");
      assert.deepEqual(ids(await listar(gC, { de: "2028-02-29", ate: "2028-03-04" })), [], "2028-02-30 fora da lista");
      // Timestamp cujo prefixo é um dia válido continua na lista e na conta; 29/02 de ano bissexto existe.
      const comHora = await festaFormal(C, "2028-03-04", "15:00", "19:00", "2028-03-04T15:00:00-03:00");
      const bissexto = await festaFormal(C, "2028-02-29");
      assert.deepEqual((await listar(gC, FEV)).depois, { festas: 3, proxima: "2028-02-29" });
      const l = await listar(gC, { de: FEV.de, ate: "2028-03-31" });
      assert.deepEqual([ids(l), da(l, comHora.festaId).data], [[bissexto.festaId, comHora.festaId, valida.festaId], "2028-03-04"]);
    });

    await t.test("só incompletas: sem equipe, faltando gente ou a rever; completa sem mudança fica fora", async () => {
      assert.deepEqual(ids(await listar(gA, { ...JANELA, soIncompletas: true })), [p1.festaId, p2.festaId, p3.festaId]);
    });

    await t.test("abrir a lista não grava nada, não roda a retomada e não muda a equipe da festa cancelada na pausa", async () => {
      const estado = async () => (await um(`SELECT md5(coalesce(string_agg(t, '|' ORDER BY t), '')) AS h FROM (
        SELECT v::text AS t FROM festa_vagas v WHERE empresa_id = $1::uuid UNION ALL SELECT d::text FROM festa_designacoes d WHERE empresa_id = $1::uuid
        UNION ALL SELECT e::text FROM festa_equipe_eventos e WHERE empresa_id = $1::uuid) x`, [A])).h;
      const antes = await estado();
      const vagaAberta = async () => (await um("SELECT encerrada_em IS NULL AS aberta FROM festa_vagas WHERE id = $1::uuid", [v7])).aberta;
      assert.equal(await vagaAberta(), true, "controle: a pausa deixou a vaga aberta");
      capturado = [];
      await listar(gA, JANELA); await listar(gA, { ...JANELA, soIncompletas: true }); await listar(leA, JANELA);
      const sql = capturado; capturado = null;
      assert.ok(sql.some((s) => /festa_vagas/.test(s)), "o SQL foi capturado");
      assert.equal(sql.filter((s) => /count\(\*\)::int AS festas/.test(s)).length, 3, "uma única agregação das festas depois por abertura");
      assert.deepEqual(sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(s) && /festa_|prestador|contrat|fechament/i.test(s)), [], "nenhuma escrita em festa, equipe ou contrato");
      assert.deepEqual(sql.filter((s) => /FOR UPDATE|pg_advisory_xact_lock/i.test(s) && /festa/i.test(s)), [], "nenhuma trava de festa (a retomada trava)");
      assert.equal(await estado(), antes, "vagas, designações e eventos da empresa intactos");
      assert.equal(await vagaAberta(), true, "a lista não encerrou a equipe da festa cancelada na pausa");
    });

    await t.test("resposta sem valores: nenhum campo de dinheiro, Pix, documento ou data de nascimento", async () => {
      // Sem os ids: um UUID aleatório pode conter 4500 ou outro dos números procurados.
      const texto = JSON.stringify(await listar(gA, JANELA)).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "id");
      assert.doesNotMatch(texto, /valor|centavos|pix|cpf|documento|telefone|email|nascimento|4500|22000|15000|2021-05-04/i);
    });

    await t.test("capacidade e período: sem FESTA_CONSULTAR 403; data inválida 400; sessão inválida recusada; nenhuma recusa conta as festas depois", async () => {
      capturado = [];
      assert.equal(await status(listar(semA, JANELA)), "403:Capacidade necessária: FESTA_CONSULTAR.");
      assert.equal(await status(listar(gA, { de: "2028-02-30" })), "400:Período inválido. Confira as datas.");
      assert.equal(await status(listar(gA, { de: "2028-03-10", ate: "2028-03-01" })), "400:Período inválido. Confira as datas.");
      assert.match(await status(naTela(() => lis.consultarFestasDaEquipe({ token: "token-inexistente", requestId: randomUUID(), userAgent: null, empresaSolicitada: null }, JANELA))), /Autenticação administrativa necessária/);
      const recusados = capturado; capturado = [];
      await listar(gA, JANELA);
      const aceito = capturado; capturado = null;
      const contagens = (sql: string[]) => sql.filter((s) => s === lis.SQL_FESTAS_DEPOIS).length;
      assert.ok(recusados.some((s) => /festa_membership_capacidades/.test(s)), "o SQL das recusas foi capturado");
      assert.equal(contagens(recusados), 0, "400, 403 e sessão inválida: nenhuma agregação");
      assert.equal(contagens(aceito), 1, "controle: o pedido aceito agrega uma vez");
    });

    // r7 do Astra (P2): o teto de 300 vale para as festas que passam no filtro. Cópias em massa da cadeia de uma festa
    // sintética (fechamento → contrato → versão → fluxo → festa → vagas → designações), gravadas com
    // session_replication_role = replica como o resto das fixtures formais, em maio e junho de 2028 (fora das janelas acima).
    async function clonar(tabela: string, id: string, mudar: R): Promise<string> {
      const novo = randomUUID();
      const linha = (await c3.query(`SELECT to_jsonb(t) AS j FROM ${tabela} t WHERE id = $1::uuid`, [id])).rows[0].j as R;
      await c3.query(`INSERT INTO ${tabela} SELECT * FROM jsonb_populate_record(NULL::${tabela}, $1::jsonb)`, [JSON.stringify({ ...linha, ...mudar, id: novo })]);
      return novo;
    }
    async function copias(modelo: { f: string; contrato: string; versao: string; festaId: string }, n: number) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const vagas = (await c3.query<{ id: string }>("SELECT id::text AS id FROM festa_vagas WHERE festa_id = $1::uuid AND encerrada_em IS NULL", [modelo.festaId])).rows;
        for (let i = 0; i < n; i++) {
          const f = await clonar("fechamentos", modelo.f, {});
          const contrato = await clonar("contratos", modelo.contrato, { fechamento_id: f });
          const versao = await clonar("contrato_versoes", modelo.versao, { contrato_id: contrato });
          await c3.query("INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)", [contrato, versao]);
          const festa = await clonar("festas", modelo.festaId, { contrato_id: contrato, versao_contratual_criacao_id: versao, chave_criacao: randomUUID() });
          for (const v of vagas) {
            const vaga = await clonar("festa_vagas", v.id, { festa_id: festa, ref_versao_id: versao });
            const d = (await c3.query<{ id: string }>("SELECT id::text AS id FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [v.id])).rows[0];
            if (d) await clonar("festa_designacoes", d.id, { vaga_id: vaga });
          }
        }
        await c3.query("SET LOCAL session_replication_role = origin");
      });
    }

    await t.test("teto depois do filtro: 300 completas seguidas de uma pendente devolvem a pendente; 301 pendentes devolvem 300", async () => {
      const MAIO = { de: "2028-05-10", ate: "2028-05-10" };
      const completa = await festaFormal(A, MAIO.de, "15:00", "19:00");
      const vc = await vagaNova(completa, "Monitor");
      await cmd(completa.festaId, { acao: "designar", versaoId: completa.versao, vagaId: vc, revisao: 1, prestadorId: ana.prestadorId, confirmarAvisos: true });
      await copias(completa, 299);
      const pendente = await festaFormal(A, MAIO.de, "20:00", "23:00");          // mesmo dia, depois das 300 completas: sem equipe
      const todas = await listar(gA, MAIO);
      assert.equal(todas.festas.length, 300, "controle: sem filtro, o teto corta");
      assert.equal(todas.limitada, true);
      assert.equal(todas.festas.every((f) => f.situacao === "COMPLETA"), true, "controle: as 300 primeiras são completas");
      assert.equal(ids(todas).includes(pendente.festaId), false, "controle: sem filtro a pendente fica depois do teto");
      const so = await listar(gA, { ...MAIO, soIncompletas: true });
      assert.deepEqual([ids(so), so.limitada], [[pendente.festaId], false], "a única pendente aparece e a lista não está limitada");

      const JUNHO = { de: "2028-06-10", ate: "2028-06-10" };
      const semEquipe = await festaFormal(A, JUNHO.de, "15:00", "19:00");
      await copias(semEquipe, 300);
      const pendentes = await listar(gA, { ...JUNHO, soIncompletas: true });
      assert.deepEqual([pendentes.festas.length, pendentes.limitada], [300, true], "301 pendentes: 300 e limitada");
      assert.equal(pendentes.festas.every((f) => f.situacao === "SEM_EQUIPE"), true);

      // A pendente depois do primeiro lote (302ª do período): a leitura segue para o lote seguinte.
      const DIA = { de: "2028-05-11", ate: "2028-05-11" };
      const outra = await festaFormal(A, DIA.de, "15:00", "19:00");
      const vo = await vagaNova(outra, "Monitor");
      await cmd(outra.festaId, { acao: "designar", versaoId: outra.versao, vagaId: vo, revisao: 1, prestadorId: ana.prestadorId, confirmarAvisos: true });
      await copias(outra, 300);
      const depois = await festaFormal(A, DIA.de, "20:00", "23:00");
      const segundo = await listar(gA, { ...DIA, soIncompletas: true });
      assert.deepEqual([ids(segundo), segundo.limitada], [[depois.festaId], false], "301 completas e depois a pendente");
    });
  } finally {
    delete global.__kidmaisPgPool;
    for (const c of [c1, c3]) await encerrarDescartavel(c, c === c1);
  }
});
