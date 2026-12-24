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
 * Retomada da equipe (M02-F1, C1) com concorrência real, no PostgreSQL DESCARTÁVEL (modelo 167). Testes do QA da rodada 2
 * trazidos para o repositório (K1, K2, K2n, K3, K4, K5, K9, K10) e a retomada × retomada (duas exportações em instâncias
 * diferentes). Mesmo harness de equipe.postgres.test.ts: c1 e c2 são duas conexões da aplicação (pool roteado por
 * AsyncLocalStorage), c3 grava fixtures e observa, obs só olha pg_blocking_pids. Fixtures 100% sintéticas; contrato
 * formalizado gravado com session_replication_role = replica (as guardas da formalização não são o objeto aqui).
 *
 * "Pausa": A tem X (contratação cancelada com a chave desligada), Z (festa removida na pausa) e Y (vigente, mesma data);
 * B tem W (cancelada na pausa). Ao religar, a leitura da equipe de uma festa reconcilia só aquela festa (D6 da revisão r2:
 * ler X encerra X e não Z; ler Y não encerra nada) e a exportação de A encerra X e Z (um evento por festa); nada toca Y
 * nem W. O evento da retomada é marcado como reconciliação automática (D4: origem, quem provocou, hora do fato) e a
 * designação fica sem encerrada_por. Onde a barreira para a retomada da leitura, a leitura é a de X (a de Y não chega ao
 * UPDATE das designações).
 *
 * P2-1 do QA r2: a exportação reconciliava em transação própria travando as vagas e só depois a empresa (FK do evento),
 * enquanto a leitura trava a empresa (provarTenant) e depois as vagas: 40P01. A barreira para a primeira transação logo
 * antes do UPDATE das designações (vagas já travadas) e a segunda entra; sem a correção, K2 "exportacao-primeiro" e K4
 * falham com deadlock.
 *
 * N1 do QA r3: a correção da r2 travava só a empresa e depois pedia KEY SHARE no usuário (FK de encerrada_por e do
 * evento), enquanto toda requisição do MESMO usuário trava o usuário e depois a empresa: 40P01 com a exportação primeiro.
 * R1, R1n, R2, R3, R4 e R6 (mesmo usuário, inclusive com duas empresas) falham no commit 929743b8 e passam com a retomada
 * da exportação refazendo a prova do tenant (usuário → empresas → memberships) antes das vagas. N2: a trava das vagas
 * segura a retomada quando outra transação encerra a vaga sem passar pela empresa.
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
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${"x".repeat(24)}`;

type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const status = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return `${(e as { status?: number; code?: string }).status ?? (e as { code?: string }).code}:${(e as Error).message}`; } };
const adiado = () => { let liberar!: () => void; const p = new Promise<void>((r) => { liberar = r; }); return { p, liberar }; };
const pid = async (c: Client) => Number((await c.query("SELECT pg_backend_pid() AS p")).rows[0].p);
async function esperarBloqueio(obs: Client, alvo: number, bloqueador: number) {
  for (let i = 0; i < 500; i++) {
    await obs.query("SELECT pg_stat_clear_snapshot()");
    if ((await obs.query("SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS b", [alvo, bloqueador])).rows[0]?.b) return;
    await new Promise((fim) => setTimeout(fim, 10));
  }
  throw new Error(`backend ${alvo} não ficou bloqueado por ${bloqueador}`);
}

test("M02-F1: retomada da equipe em concorrência real (QA r2: K1-K5, K9-K11; QA r3: R1-R4, R6, N2)", { skip: !opt(), timeout: 900_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c2 = await conectarDescartavel({ travar: false });
  const c3 = await conectarDescartavel({ travar: false });
  const obs = await conectarDescartavel({ travar: false });
  const tem167 = (await c3.query("SELECT to_regclass('public.festa_vagas') IS NOT NULL AS t")).rows[0].t === true;
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  /** Barreira ANTES de executar o SQL que casa com o trecho, na conexão indicada (uma vez). */
  let barreira: { conexao: Client; trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (c: Client) => ({ async query(sql: string, v?: unknown[]) {
    if (barreira && barreira.conexao === c && barreira.trecho.test(sql)) { const b = barreira; barreira = null; b.chegou.liberar(); await b.seguir.p; }
    return c.query(sql, v);
  }, release() {} });
  /** Espera a barreira com prazo: se o caminho mudar e nunca chegar ao SQL esperado, o teste falha (e desarma a barreira) em vez de ficar parado. */
  const chegada = async (b: NonNullable<typeof barreira>) => {
    let relogio: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([b.chegou.p, new Promise<never>((_, falhar) => { relogio = setTimeout(() => falhar(new Error("a barreira não foi alcançada em 15 s")), 15_000); })]);
    } catch (e) { if (barreira === b) barreira = null; b.seguir.liberar(); throw e; } finally { clearTimeout(relogio); }
  };
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v), connect: async () => conexaoDa(tela.getStore() ?? c1) };
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  const comChave = async <T>(valor: string | undefined, f: () => Promise<T>) => {
    const antes = process.env.EQUIPE_ENABLED;
    if (valor === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = valor;
    try { return await f(); } finally { if (antes === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = antes; }
  };
  const antesDaChave = process.env.EQUIPE_ENABLED;
  process.env.EQUIPE_ENABLED = "true";
  try {
    if (!tem167) { t.skip("sem a 167 no banco: a retomada não tem o que reconciliar"); return; }
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts"));
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts"));
    const exp = exigirCjs(resolve(raiz, "lib/exportacao/servico.ts"));
    const { lerZip } = exigirCjs(resolve(raiz, "lib/exportacao/zip.ts"));
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const identidade = async (nome: string) => (await c3.query(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@retomada.test`, nome, SENHA_FALSA])).rows[0].id as string;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture retomada')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, token, membership, papel, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Retomada A sintético"), B = await empresa(c3, "Buffet Retomada B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gA2 = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A segunda tela");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    type P = Awaited<ReturnType<typeof pessoa>>;
    let dia = 0, tel = 0;
    const bases = new Map([[A, baseA], [B, baseB]]), donos = new Map([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.UTC(2029, 0, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, ini = "15:00", fim = "19:00", data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Retomada Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@retomada.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query(sql, v)).rows[0].id as string;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, ini, fim);
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% retomada ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("retomada").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data, empresa: e };
      });
    }
    type F = Awaited<ReturnType<typeof festaFormal>>;
    const ler = (festaId: string, p: P = gA, c: Client = c1) => naTela(c, () => eq.consultarEquipeDaFesta(festaId, p.ctx())) as Promise<R>;
    const cmd = (festaId: string, corpo: R, p: P = gA, c: Client = c1) => naTela(c, () => eq.comandarEquipe(festaId, { chave: randomUUID(), ...corpo }, p.ctx())) as Promise<R>;
    const novoPrestador = (corpo: R, p: P = gA) => naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], ...corpo }, p.ctx())) as Promise<R>;
    const aguardandoAssinatura = (contrato: string) => emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [contrato]);
      await c3.query("SET LOCAL session_replication_role = origin");
    });
    const donoDe = (p: F) => (p.empresa === A ? gA : gB);
    const cancelar = (p: F, c: Client = c1, quem: P = donoDe(p)) => naTela(c, () => festas.comandarFesta(p.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: 1, versaoId: p.versao, motivo: "Desistência sintética" }, quem.ctx()));
    const invalidar = (p: F, c: Client = c1, quem: P = donoDe(p)) => naTela(c, () => festas.comandarFesta(p.festaId, { acao: "invalidar", chave: randomUUID(), revisao: 1, versaoId: p.versao, motivo: "Festa criada por engano (sintético)" }, quem.ctx()));
    /** deps.transacao da exportação numa conexão (com a barreira, quando armada para ela). */
    const transacaoNa = (c: Client) => async <T>(work: (tx: unknown) => Promise<T>) => {
      const cx = c === c3 ? executor(c3) : conexaoDa(c);
      await cx.query("BEGIN");
      try { const r = await work(cx); await cx.query("COMMIT"); return r; } catch (e) { await cx.query("ROLLBACK"); throw e; }
    };
    async function exportar(p: P, empresaId: string, c: Client = c3) {
      const r = await exp.exportarPacoteCompleto({ usuario_id: p.u, papel: p.papel }, empresaId, { requestId: randomUUID() }, { transacao: transacaoNa(c), uso: { porEmpresaHora: 1000, porPessoaHora: 1000 } });
      let zip: Map<string, Buffer>;
      try { zip = lerZip(readFileSync(r.zipCaminho)); } finally { await r.limpar(); }
      return { csv: (a: string) => zip.get(`dados/${a}.csv`)?.toString("utf8") ?? null };
    }
    const linhaCom = (csv: string, id: string) => csv.split(/\r?\n/).find((x) => x.includes(id)) ?? "";
    const eventos = async (festaId: string, tipo: string) => Number((await um("SELECT count(*)::int n FROM festa_equipe_eventos WHERE festa_id=$1::uuid AND tipo=$2", [festaId, tipo])).n);
    const abertas = async (festaId: string) => Number((await um("SELECT count(*)::int n FROM festa_vagas WHERE festa_id=$1::uuid AND encerrada_em IS NULL", [festaId])).n);
    const desigAbertas = async (festaId: string) => Number((await um("SELECT count(*)::int n FROM festa_designacoes d JOIN festa_vagas v ON v.id=d.vaga_id WHERE v.festa_id=$1::uuid AND d.fim_vigencia IS NULL", [festaId])).n);
    const DESIGNACOES = /UPDATE festa_designacoes SET fim_vigencia/;

    async function pausa() {
      // Barreira que sobrou de um teste que falhou antes de alcançá-la: desarma, para o teste seguinte não parar nela.
      if (barreira) { barreira.seguir.liberar(); barreira = null; }
      // Cada teste fecha o que a sua pausa deixou (a leitura só reconcilia a festa lida): as contagens exatas da retomada
      // da exportação (K11) não podem herdar sobra de outro teste.
      assert.equal(Number((await um(`SELECT count(*)::int n FROM festa_vagas v JOIN festas f ON f.id=v.festa_id JOIN contratos co ON co.id=f.contrato_id
        WHERE v.empresa_id=ANY($1::uuid[]) AND v.encerrada_em IS NULL AND (f.invalidada_em IS NOT NULL OR co.status='CANCELADO')`, [[A]])).n), 0, "sobra de pausa anterior em A (W, de B, fica aberta de propósito)");
      const data = dataUnica();
      const pX = await festaFormal(A, "15:00", "19:00", data), pZ = await festaFormal(A, "15:00", "19:00", data), pY = await festaFormal(A, "15:00", "19:00", data);
      const pW = await festaFormal(B, "15:00", "19:00", data);
      await aguardandoAssinatura(pZ.contrato);
      const h = await novoPrestador({ nome: `Retomada h ${cod("n")}`, valorPadraoCentavos: 18000 });
      const hb = await novoPrestador({ nome: `Retomada hb ${cod("n")}`, valorPadraoCentavos: 22200 }, gB);
      const vaga = async (p: F, quem: P, prest: string | null) => {
        const v = (await cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data, horaInicio: "15:00", horaFim: "19:00" }, quem)).vagaId as string;
        if (prest) await cmd(p.festaId, { acao: "designar", versaoId: p.versao, vagaId: v, revisao: 1, prestadorId: prest, confirmarAvisos: true }, quem);
        return v;
      };
      const vX = await vaga(pX, gA, h.prestadorId), vZ = await vaga(pZ, gA, null), vY = await vaga(pY, gA, null);
      const vW = await vaga(pW, gB, hb.prestadorId);
      await comChave(undefined, async () => { await cancelar(pX); await invalidar(pZ); await cancelar(pW); });
      return { data, pX, pZ, pY, pW, vX, vZ, vY, vW, h, hb };
    }
    type S = Awaited<ReturnType<typeof pausa>>;
    /** Depois de uma leitura de X (sem exportação): só X reconciliada; Z continua aberta e sem evento. */
    async function soX(s: S, rotulo: string) {
      assert.equal(await eventos(s.pX.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), 1, `${rotulo}: X um evento`);
      assert.equal(await abertas(s.pX.festaId), 0, `${rotulo}: X encerrada`);
      assert.equal(await eventos(s.pZ.festaId, "EQUIPE_ENCERRADA_FESTA_REMOVIDA"), 0, `${rotulo}: a leitura de X não grava evento de Z`);
      assert.equal(await abertas(s.pZ.festaId), 1, `${rotulo}: a leitura de X não encerra Z`);
    }
    const origemDe = async (festaId: string) => (await um("SELECT usuario_id::text u, dados FROM festa_equipe_eventos WHERE festa_id=$1 AND tipo LIKE 'EQUIPE_ENCERRADA%'", [festaId]));
    async function umEventoPorFesta(s: S, rotulo: string) {
      assert.equal(await eventos(s.pX.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), 1, `${rotulo}: X um evento`);
      assert.equal(await eventos(s.pZ.festaId, "EQUIPE_ENCERRADA_FESTA_REMOVIDA"), 1, `${rotulo}: Z um evento`);
      assert.equal(await abertas(s.pX.festaId) + await abertas(s.pZ.festaId), 0, `${rotulo}: X e Z encerradas`);
    }

    await t.test("K1 duas leituras simultâneas de X ao religar (barreira): a segunda espera e não grava nada; a leitura reconcilia só a festa lida (D6); Y vigente e B (outra empresa) intocadas", async () => {
      const s = await pausa();
      assert.equal(await abertas(s.pX.festaId), 1);
      const eY = await ler(s.pY.festaId, gA, c1);
      assert.equal(eY.vagas[0].encerrada, false, "Y vigente intocada");
      assert.equal(await abertas(s.pX.festaId) + await abertas(s.pZ.festaId), 2, "D6: a leitura de Y não encerra a escala de X nem de Z");
      const [p1, p2] = [await pid(c1), await pid(c2)];
      const b = { conexao: c1, trecho: DESIGNACOES, chegou: adiado(), seguir: adiado() };
      barreira = b;
      const l1 = ler(s.pX.festaId, gA, c1);
      await chegada(b);
      const l2 = ler(s.pX.festaId, gA2, c2);
      await esperarBloqueio(obs, p2, p1);
      b.seguir.liberar();
      const [e1, e2] = await Promise.all([l1, l2]);
      await soX(s, "K1");
      const ev = await origemDe(s.pX.festaId);
      assert.equal(ev.u, gA.u, "o evento leva quem estava na tela que provocou a reconciliação (a primeira leitura)");
      assert.equal(ev.dados.retomada, true);
      assert.deepEqual([ev.dados.origem, ev.dados.provocadaPor], ["RECONCILIACAO_AUTOMATICA", "LEITURA_DA_FESTA"], "D4: origem automática");
      assert.ok(typeof ev.dados.fatoEm === "string" && ev.dados.fatoEm.length > 0, "D4: hora do fato");
      assert.equal((await um("SELECT count(*)::int n FROM festa_designacoes WHERE vaga_id=$1 AND encerrada_por IS NOT NULL", [s.vX])).n, 0, "D4: a designação fica sem autor");
      assert.equal(e1.vagas[0].encerrada, true, "a primeira leitura vê X encerrada");
      assert.equal(e2.vagas[0].encerrada, true, "a segunda leitura já vê X encerrada");
      assert.equal(e2.vagas[0].titular, null);
      assert.equal(await abertas(s.pY.festaId), 1);
      await ler(s.pZ.festaId, gA, c1);
      await umEventoPorFesta(s, "K1 depois de ler Z");
      assert.equal(await abertas(s.pW.festaId), 1, "W (empresa B) não é reconciliada pela leitura de A");
      assert.equal(await desigAbertas(s.pW.festaId), 1);
      await ler(s.pW.festaId, gB, c2);
      assert.equal(await abertas(s.pW.festaId), 0, "B reconcilia a própria W");
      assert.equal(await eventos(s.pW.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), 1);
      assert.equal(Number((await um("SELECT count(*)::int n FROM festa_equipe_eventos WHERE empresa_id=$1 AND festa_id=ANY($2::uuid[]) AND tipo LIKE 'EQUIPE_ENCERRADA%'", [A, [s.pX.festaId, s.pZ.festaId, s.pY.festaId]])).n), 2, "a leitura de B não toca A");
    });

    for (const ordem of ["leitura-primeiro", "exportacao-primeiro"]) {
      await t.test(`K2 leitura × exportação simultâneas (barreira, ${ordem}): sem 40P01, um evento por festa, pacote sem vaga aberta de cancelada/removida`, async () => {
        const s = await pausa();
        const [p1, p2] = [await pid(c1), await pid(c2)];
        const b = { conexao: c1, trecho: DESIGNACOES, chegou: adiado(), seguir: adiado() };
        barreira = b;
        let pac: Promise<{ csv(a: string): string | null }>, l: Promise<R>;
        if (ordem === "leitura-primeiro") { l = ler(s.pX.festaId, gA, c1); await chegada(b); pac = exportar(gA2, A, c2); }
        else { pac = exportar(gA2, A, c1); await chegada(b); l = ler(s.pX.festaId, gA, c2); }
        await esperarBloqueio(obs, p2, p1);
        b.seguir.liberar();
        const rs = await Promise.allSettled([pac, l]);
        const desc = rs.map((x) => x.status === "fulfilled" ? "ok" : `${(x.reason as { code?: string }).code}:${(x.reason as Error).message}`);
        assert.deepEqual(desc, ["ok", "ok"], `${ordem}: exportação e leitura`);
        await umEventoPorFesta(s, ordem);
        const vagasCsv = (rs[0] as PromiseFulfilledResult<{ csv(a: string): string | null }>).value.csv("festas/equipe_vagas")!;
        assert.match(linhaCom(vagasCsv, s.vX), /Contratação cancelada/, `${ordem}: X encerrada no pacote`);
        assert.match(linhaCom(vagasCsv, s.vZ), /Festa removida/, `${ordem}: Z encerrada no pacote`);
        assert.doesNotMatch(linhaCom(vagasCsv, s.vY), /cancelada|removida/i, `${ordem}: Y vigente`);
        assert.ok(!vagasCsv.includes(s.vW), `${ordem}: nada de B no pacote de A`);
        assert.equal(await abertas(s.pW.festaId), 1, `${ordem}: B intocada`);
      });
    }

    await t.test("K9 exportação SOZINHA logo depois de religar (nenhuma leitura antes): a própria exportação reconcilia e o pacote sai encerrado", async () => {
      const s = await pausa();
      assert.equal(await abertas(s.pX.festaId) + await abertas(s.pZ.festaId), 2, "controle: nada reconciliado antes");
      const pk = await exportar(gA2, A, c2);
      const vagasCsv = pk.csv("festas/equipe_vagas")!;
      assert.match(linhaCom(vagasCsv, s.vX), /Contratação cancelada/, "X encerrada no pacote");
      assert.match(linhaCom(vagasCsv, s.vZ), /Festa removida/, "Z encerrada no pacote");
      assert.match(linhaCom(pk.csv("festas/equipe_designacoes")!, s.vX), /Contratação cancelada/, "designação de X sai com fim");
      await umEventoPorFesta(s, "K9");
      const ev = await um("SELECT usuario_id::text u, dados FROM festa_equipe_eventos WHERE festa_id=$1 AND tipo='EQUIPE_ENCERRADA_FESTA_REMOVIDA'", [s.pZ.festaId]);
      assert.equal(ev.u, gA2.u, "o evento leva quem exportou (provocou a reconciliação)");
      assert.equal(ev.dados.retomada, true);
      assert.deepEqual([ev.dados.origem, ev.dados.provocadaPor], ["RECONCILIACAO_AUTOMATICA", "EXPORTACAO"], "D4: origem automática pela exportação");
      assert.equal(ev.dados.fatoEm, (await um("SELECT to_char(invalidada_em AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') t FROM festas WHERE id=$1", [s.pZ.festaId])).t, "D4: fatoEm = hora da remoção");
      assert.equal(await abertas(s.pY.festaId), 1, "Y vigente intocada");
      assert.equal(await abertas(s.pW.festaId), 1, "B intocada");
    });

    await t.test("K2n leitura × exportação SEM barreira, 30 rodadas: nenhum 40P01, um evento por festa", async () => {
      const falhas: string[] = [];
      for (let i = 0; i < 30; i++) {
        const s = await pausa();
        const r = await Promise.all([status(exportar(gA2, A, c2)), status(ler(s.pX.festaId, gA, c1))]);
        if (r.some((x) => x !== "ok")) falhas.push(`rodada ${i}: ${JSON.stringify(r)}`);
        await umEventoPorFesta(s, `K2n rodada ${i}`);
      }
      assert.deepEqual(falhas, []);
    });

    await t.test("K3 retomada de Z × comando da equipe (designar h em Y no horário de X cancelada, ainda aberta) nas duas ordens: sem deadlock, sem conflito falso, Y continua vigente, X fica para a leitura dela", async () => {
      for (const ordem of ["retomada-primeiro", "comando-primeiro"]) {
        const s = await pausa();
        const designarY = (p: P, c: Client) => status(cmd(s.pY.festaId, { acao: "designar", versaoId: s.pY.versao, vagaId: s.vY, revisao: 1, prestadorId: s.h.prestadorId }, p, c));
        const esperando = <T>(pr: Promise<T>) => Promise.race([pr, new Promise<string>((r) => setTimeout(() => r("esperando"), 1500))]);
        if (ordem === "retomada-primeiro") {
          const b = { conexao: c1, trecho: DESIGNACOES, chegou: adiado(), seguir: adiado() };
          barreira = b;
          const l = ler(s.pZ.festaId, gA, c1); await chegada(b);
          const k = designarY(gA2, c2);
          const rk = await esperando(k);
          b.seguir.liberar();
          await l;
          assert.equal(rk === "esperando" ? await k : rk, "ok", `${ordem}: designar em Y sem conflito falso`);
        } else {
          const b = { conexao: c1, trecho: /INSERT INTO festa_designacoes/, chegou: adiado(), seguir: adiado() };
          barreira = b;
          const k = designarY(gA, c1); await chegada(b);
          const l = status(ler(s.pZ.festaId, gA2, c2));
          const rl = await esperando(l);
          b.seguir.liberar();
          assert.equal(await k, "ok", `${ordem}: comando`);
          assert.equal(rl === "esperando" ? await l : rl, "ok", `${ordem}: leitura`);
        }
        assert.equal(await eventos(s.pZ.festaId, "EQUIPE_ENCERRADA_FESTA_REMOVIDA"), 1, `${ordem}: Z um evento`);
        assert.equal(await abertas(s.pZ.festaId), 0, `${ordem}: Z encerrada`);
        assert.deepEqual([await eventos(s.pX.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), await abertas(s.pX.festaId)], [0, 1], `${ordem}: D6, a leitura de Z não encerra X (cancelada não ocupa h mesmo assim)`);
        assert.equal(await desigAbertas(s.pY.festaId), 1, `${ordem}: Y com titular (a retomada não encerra festa vigente)`);
        assert.equal(await abertas(s.pY.festaId), 1, `${ordem}: Y aberta`);
        assert.equal(await abertas(s.pW.festaId), 1, `${ordem}: B intocada`);
        await ler(s.pX.festaId);
        await umEventoPorFesta(s, `${ordem}: X reconciliada pela leitura dela`);
      }
    });

    await t.test("K4 rajada: 8 rodadas de leitura + leitura do operador + exportação em paralelo; nenhum 40P01/40001/500, um evento por festa", async () => {
      for (let i = 0; i < 8; i++) {
        const s = await pausa();
        const r = await Promise.all([status(ler(s.pY.festaId, gA, c1)), status(ler(s.pX.festaId, opA, c2)), status(exportar(gA2, A, c3))]);
        assert.deepEqual(r, ["ok", "ok", "ok"], `rodada ${i}`);
        await umEventoPorFesta(s, `K4 rodada ${i}`);
      }
    });

    await t.test("K5 retomada × cancelamento real com a chave ligada (outra festa) nas duas ordens: sem deadlock; cada festa com o seu evento", async () => {
      for (const ordem of ["retomada-primeiro", "cancelamento-primeiro"]) {
        const s = await pausa();
        const pQ = await festaFormal(A, "15:00", "19:00", s.data);
        const k = await novoPrestador({ nome: `Retomada k ${cod("n")}` });
        const vQ = (await cmd(pQ.festaId, { acao: "criar_vaga", versaoId: pQ.versao, funcao: "Garçom", data: s.data, horaInicio: "15:00", horaFim: "19:00" })).vagaId;
        await cmd(pQ.festaId, { acao: "designar", versaoId: pQ.versao, vagaId: vQ, revisao: 1, prestadorId: k.prestadorId });
        const [p1, p2] = [await pid(c1), await pid(c2)];
        const b = { conexao: c1, trecho: DESIGNACOES, chegou: adiado(), seguir: adiado() };
        barreira = b;
        let x: Promise<string>, y: Promise<string>;
        if (ordem === "retomada-primeiro") { x = status(ler(s.pX.festaId, gA, c1)); await chegada(b); y = status(cancelar(pQ, c2, gA2)); }
        else { x = status(cancelar(pQ, c1, gA)); await chegada(b); y = status(ler(s.pX.festaId, gA2, c2)); }
        await esperarBloqueio(obs, p2, p1);
        b.seguir.liberar();
        assert.deepEqual([await x, await y], ["ok", "ok"], ordem);
        assert.equal(await eventos(pQ.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), 1, `${ordem}: Q um evento`);
        const evQ = await um("SELECT dados FROM festa_equipe_eventos WHERE festa_id=$1 AND tipo='EQUIPE_ENCERRADA_CANCELAMENTO'", [pQ.festaId]);
        assert.equal(evQ.dados.retomada, undefined, `${ordem}: Q encerrada pelo cancelamento, não pela retomada`);
        assert.equal(await abertas(pQ.festaId), 0);
        await soX(s, ordem);
        await ler(s.pZ.festaId);
        await umEventoPorFesta(s, `${ordem}: Z reconciliada pela leitura dela`);
      }
    });

    await t.test("K11 retomada × retomada (exportações em duas instâncias, usuários diferentes e o mesmo): a segunda espera e não acha nada; um evento por festa", async () => {
      // O limite de uma exportação por processo impede duas exportações aqui: as duas instâncias são a transação da
      // retomada da exportação (retomarEquipeNaExportacao, com a prova do tenant) em duas conexões.
      const retomar = (p: P) => (tx: unknown) => exp.retomarEquipeNaExportacao(tx, { usuario_id: p.u, papel: p.papel }, A, {},
        { empresaComprovada: A, membershipId: p.membership, usuarioId: p.u, suspensa: false });
      for (const [primeiro, segundo, rot] of [[gA, gA2, "usuários diferentes"], [gA, gA, "mesmo usuário"]] as const) {
        const s = await pausa();
        const [p1, p2] = [await pid(c1), await pid(c2)];
        const b = { conexao: c1, trecho: DESIGNACOES, chegou: adiado(), seguir: adiado() };
        barreira = b;
        const r1 = transacaoNa(c1)(retomar(primeiro));
        await chegada(b);
        const r2 = transacaoNa(c2)(retomar(segundo));
        await esperarBloqueio(obs, p2, p1);
        b.seguir.liberar();
        const [a, z] = await Promise.all([r1, r2]) as Array<{ vagas: number }>;
        assert.deepEqual([a.vagas, z.vagas], [2, 0], `${rot}: a primeira encerra X e Z; a segunda não acha nada`);
        await umEventoPorFesta(s, `K11 ${rot}`);
        assert.equal(await abertas(s.pY.festaId), 1, `${rot}: Y vigente intocada`);
        assert.equal(await abertas(s.pW.festaId), 1, `${rot}: B intocada`);
      }
    });

    await t.test("N2 trava das vagas: outra transação encerra a vaga X sem passar pela empresa; a retomada (da exportação, que cobre X e Z) espera, reavalia e não grava evento de X", async () => {
      const s = await pausa();
      const [p1, p2] = [await pid(c1), await pid(c2)];
      await c2.query("BEGIN");
      try {
        await c2.query("UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(), motivo_fim='Encerrada por fora (sintético)' WHERE vaga_id=$1::uuid AND fim_vigencia IS NULL", [s.vX]);
        await c2.query("UPDATE festa_vagas SET encerrada_em=clock_timestamp(), encerrada_motivo='Encerrada por fora (sintético)', revisao=revisao+1 WHERE id=$1::uuid", [s.vX]);
        const l = exportar(gA, A, c1);
        l.catch(() => undefined);
        await esperarBloqueio(obs, p1, p2);
        await c2.query("COMMIT");
        await l;
      } catch (e) { await c2.query("ROLLBACK").catch(() => undefined); throw e; }
      assert.equal(await eventos(s.pX.festaId, "EQUIPE_ENCERRADA_CANCELAMENTO"), 0, "X foi encerrada pela outra transação: a retomada não grava evento dela");
      assert.match((await um("SELECT encerrada_motivo m FROM festa_vagas WHERE id=$1", [s.vX])).m, /por fora/, "X fica com o encerramento da outra transação");
      assert.equal(await eventos(s.pZ.festaId, "EQUIPE_ENCERRADA_FESTA_REMOVIDA"), 1, "Z continua reconciliada pela retomada");
      assert.equal(await abertas(s.pX.festaId) + await abertas(s.pZ.festaId), 0);
    });

    // ================= N1 do QA r3: exportação e outra requisição do MESMO usuário =================
    const desc = (rs: PromiseSettledResult<unknown>[]) => rs.map((x) => x.status === "fulfilled" ? "ok" : `${(x.reason as { code?: string }).code ?? (x.reason as { status?: number }).status}:${(x.reason as Error).message}`.slice(0, 90));
    const prestadorEm = (c: Client, p: P = gA) => naTela(c, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome: `Retomada r3 ${cod("n")}`, valorPadraoCentavos: 15000 }, p.ctx())) as Promise<R>;
    /** A primeira operação (c1) para logo antes do trecho, com as travas já pegas; a segunda entra em c2; espera o bloqueio, se houver, e libera. */
    async function duas(nome: string, primeira: () => Promise<unknown>, trecho: RegExp, segunda: () => Promise<unknown>) {
      const [p1, p2] = [await pid(c1), await pid(c2)];
      const b = { conexao: c1, trecho, chegou: adiado(), seguir: adiado() };
      barreira = b;
      const a = primeira();
      a.catch(() => undefined);
      await chegada(b);
      const z = segunda();
      z.catch(() => undefined);
      let bloqueou = "bloqueou";
      try { await esperarBloqueio(obs, p2, p1); } catch { bloqueou = "nao-bloqueou"; }
      b.seguir.liberar();
      const r = desc(await Promise.allSettled([a, z]));
      return r.join() === "ok,ok" ? null : `${nome} (${bloqueou}): ${JSON.stringify(r)}`;
    }
    const sem = (falhas: Array<string | null>) => assert.deepEqual(falhas.filter(Boolean), []);
    const vagaEmY = (s: S, quem: P, c: Client) => cmd(s.pY.festaId, { acao: "criar_vaga", versaoId: s.pY.versao, funcao: "Garçom", data: s.data, horaInicio: "15:00", horaFim: "19:00" }, quem, c);

    await t.test("R1 MESMO usuário: exportação × leitura nas duas ordens (barreira): sem 40P01, um evento por festa", async () => {
      let s = await pausa();
      const f1 = await duas("exportacao-primeiro", () => exportar(gA, A, c1), DESIGNACOES, () => ler(s.pY.festaId, gA, c2));
      await umEventoPorFesta(s, "R1 exportacao-primeiro");
      s = await pausa();
      const f2 = await duas("leitura-primeiro", () => ler(s.pX.festaId, gA, c1), DESIGNACOES, () => exportar(gA, A, c2));
      await umEventoPorFesta(s, "R1 leitura-primeiro");
      sem([f1, f2]);
    });

    await t.test("R1n MESMO usuário: exportação × leitura SEM barreira, 40 rodadas: nenhum 40P01", async () => {
      const falhas: string[] = [];
      for (let i = 0; i < 40; i++) {
        const s = await pausa();
        const r = await Promise.all([status(exportar(gA, A, c2)), status(ler(s.pX.festaId, gA, c1))]);
        if (r.some((x) => x !== "ok")) falhas.push(`rodada ${i}: ${JSON.stringify(r)}`);
        await umEventoPorFesta(s, `R1n rodada ${i}`);
      }
      assert.deepEqual(falhas, []);
    });

    await t.test("R2 exportação × cancelamento real (outra festa de A), duas ordens, usuários diferentes e o mesmo", async () => {
      const falhas: Array<string | null> = [];
      for (const [quemExp, rot] of [[gA2, "outro"], [gA, "mesmo"]] as const) {
        let s = await pausa(); let q = await festaFormal(A, "15:00", "19:00", s.data);
        await cmd(q.festaId, { acao: "criar_vaga", versaoId: q.versao, funcao: "Monitor", data: s.data, horaInicio: "15:00", horaFim: "19:00" });
        falhas.push(await duas(`${rot} exportacao-primeiro`, () => exportar(quemExp, A, c1), DESIGNACOES, () => cancelar(q, c2, gA)));
        assert.equal(await abertas(q.festaId), 0, `${rot} exportacao-primeiro: Q encerrada pelo cancelamento`);
        s = await pausa(); q = await festaFormal(A, "15:00", "19:00", s.data);
        const v = (await cmd(q.festaId, { acao: "criar_vaga", versaoId: q.versao, funcao: "Monitor", data: s.data, horaInicio: "15:00", horaFim: "19:00" })).vagaId;
        await cmd(q.festaId, { acao: "designar", versaoId: q.versao, vagaId: v, revisao: 1, prestadorId: s.h.prestadorId, confirmarAvisos: true });
        falhas.push(await duas(`${rot} cancelamento-primeiro`, () => cancelar(q, c1, gA), DESIGNACOES, () => exportar(quemExp, A, c2)));
        await umEventoPorFesta(s, `R2 ${rot}`);
      }
      sem(falhas);
    });

    await t.test("R3 exportação × comando da equipe (criar_vaga em Y), duas ordens, usuários diferentes e o mesmo", async () => {
      const falhas: Array<string | null> = [];
      for (const [quem, rot] of [[gA2, "outro"], [gA, "mesmo"]] as const) {
        let s = await pausa();
        const s1 = s;
        falhas.push(await duas(`${rot} exportacao-primeiro`, () => exportar(gA, A, c1), DESIGNACOES, () => vagaEmY(s1, quem, c2)));
        s = await pausa();
        const s2 = s;
        falhas.push(await duas(`${rot} comando-primeiro`, () => vagaEmY(s2, quem, c1), /INSERT INTO festa_vagas/, () => exportar(gA, A, c2)));
        await umEventoPorFesta(s, `R3 ${rot}`);
      }
      sem(falhas);
    });

    await t.test("R4 exportação × comando de prestador (criar), duas ordens, usuários diferentes e o mesmo", async () => {
      const falhas: Array<string | null> = [];
      for (const [quem, rot] of [[gA2, "outro"], [gA, "mesmo"]] as const) {
        await pausa();
        falhas.push(await duas(`${rot} exportacao-primeiro`, () => exportar(gA, A, c1), DESIGNACOES, () => prestadorEm(c2, quem)));
        const s = await pausa();
        falhas.push(await duas(`${rot} prestador-primeiro`, () => prestadorEm(c1, quem), /INSERT INTO prestadores/, () => exportar(gA, A, c2)));
        await umEventoPorFesta(s, `R4 ${rot}`);
      }
      sem(falhas);
    });

    await t.test("R6 usuário com duas empresas: lê A enquanto ele mesmo (e outro) exporta B, nas duas ordens", async () => {
      const M = await emTx(async () => {
        const u = await identidade("Retomada duas empresas");
        const mA = await vincular(c3, A, u, "REPRESENTANTE_AUTORIZADO", "M");
        const mB = await vincular(c3, B, u, "REPRESENTANTE_AUTORIZADO", "M");
        for (const [e, m] of [[A, mA.membership], [B, mB.membership]]) for (const cap of TODAS) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture retomada')`, [e, m, cap, u]);
        const sessao = async (e: string) => {
          const token = randomBytes(32).toString("base64url");
          await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
            VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours', $4::uuid)`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url")), e]);
          return token;
        };
        return { u, mA: mA.membership, mB: mB.membership, tA: await sessao(A), tB: await sessao(B) };
      });
      const naEmpresa = (token: string, membership: string): P => ({ u: M.u, token, membership, papel: "REPRESENTANTE_AUTORIZADO", ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) });
      const mA = naEmpresa(M.tA, M.mA), mB = naEmpresa(M.tB, M.mB);
      const falhas: Array<string | null> = [];
      let s = await pausa();
      const sA = s;
      falhas.push(await duas("M exporta B, depois M lê X de A", () => exportar(mB, B, c1), DESIGNACOES, () => ler(sA.pX.festaId, mA, c2)));
      assert.equal(await abertas(s.pW.festaId), 0, "a exportação de B reconcilia W");
      await soX(s, "R6 M exporta B, lê X");
      await ler(s.pZ.festaId);
      await umEventoPorFesta(s, "R6 M exporta B, lê X, depois lê Z");
      s = await pausa();
      const sB = s;
      falhas.push(await duas("gB exporta B, depois M lê X de A", () => exportar(gB, B, c1), DESIGNACOES, () => ler(sB.pX.festaId, mA, c2)));
      await soX(s, "R6 gB exporta B, M lê X");
      await ler(s.pZ.festaId);
      await umEventoPorFesta(s, "R6 gB exporta B, M lê X, depois lê Z");
      s = await pausa();
      const sC = s;
      falhas.push(await duas("M lê X de A, depois M exporta B", () => ler(sC.pX.festaId, mA, c1), DESIGNACOES, () => exportar(mB, B, c2)));
      assert.equal(await abertas(s.pW.festaId), 0, "W reconciliada pela exportação de B");
      await soX(s, "R6 M lê X, M exporta B");
      await ler(s.pZ.festaId);
      await umEventoPorFesta(s, "R6 M lê X, M exporta B, depois lê Z");
      sem(falhas);
    });

    await t.test("K10 C6: festa só com vaga ENCERRADA também não pode ser removida", async () => {
      const p = await festaFormal(A);
      await aguardandoAssinatura(p.contrato);
      assert.equal(await status(cmd(p.festaId, { acao: "criar_vaga", versaoId: p.versao, funcao: "Monitor", data: p.data, horaInicio: "15:00", horaFim: "19:00" }, gA, c1)), "ok");
      const v = await um("SELECT id::text id, revisao FROM festa_vagas WHERE festa_id=$1", [p.festaId]);
      assert.equal(await status(cmd(p.festaId, { acao: "encerrar_vaga", versaoId: p.versao, vagaId: v.id, revisao: v.revisao, motivo: "Não precisa mais" }, gA, c1)), "ok");
      assert.equal(await abertas(p.festaId), 0, "controle: nenhuma vaga aberta");
      assert.match(await status(invalidar(p, c2, gA2)), /^409:.*atividades registradas/);
      assert.equal((await um("SELECT invalidada_em FROM festas WHERE id=$1", [p.festaId])).invalidada_em, null, "a festa continua");
    });
  } finally {
    barreira = null;
    delete global.__kidmaisPgPool;
    if (antesDaChave === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = antesDaChave;
    for (const c of [c1, c2, c3, obs]) await encerrarDescartavel(c, c === c1);
  }
});
