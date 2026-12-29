import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import ts from "typescript";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";
import { cliente, cod, comercial, empresa, executor, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";
import { travaAgendaFixture } from "../satisfacao/harness-postgres.ts";

/**
 * M02-F1c.4 — a regra de equipe é do pacote e vale para todas as revisões dele, pelo SERVIÇO REAL no PostgreSQL DESCARTÁVEL.
 * A revisão nasce pelos dois passos do serviço de pacotes (inserir e promover), os mesmos da edição pela tela de um pacote já
 * contratado; só a cópia de preço, que não interessa aqui, fica de fora.
 * Fixtures 100% sintéticas; contrato formalizado com session_replication_role = replica (atalho de sugestao.postgres.test.ts).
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
type Sug = null | ({ regraId?: string | null; regraRevisao: number | null } & ({ ok: true; funcoes: Array<{ chave: string; faltam: number }>; faltam: number } | { ok: false; motivo: string }));
type Eq = { hash(v: unknown): string; consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<{ sugestao: Sug; vagas: Array<{ inicio: string }>; eventos: Array<{ tipo: string; dados: R }> }>; comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<{ criadas: number; vagaIds: string[] }> };
type PacoteL = { id: string; temRegra: boolean; revisao: number; faixas: number };
type Regra = {
  salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }>;
  consultarRegras(ctx: Ctx): Promise<{ pacotes: PacoteL[] }>;
  consultarRegra(pacoteId: string, ctx: Ctx): Promise<{ regra: null | { regraId?: string; revisao: number; faixas: Array<{ quantidades: Array<{ quantidade: number }> }> } }>;
};
type Lis = { consultarFestasDaEquipe(ctx: Ctx, f: { de: string; ate: string; soIncompletas?: boolean }): Promise<{ festas: Array<{ festaId: string; sugestao: null | { faltam: number } }> }> };
type CtxPacote = { empresaId: string; usuarioId: string; requestId: string; motivo: string };
type Pacotes = {
  inserirRevisaoPacoteAdmin(tx: unknown, id: string, input: R, ctx: CtxPacote): Promise<{ novaId: string }>;
  promoverRevisaoPacoteAdmin(tx: unknown, id: string, novaId: string, input: R, ctx: CtxPacote): Promise<{ id: string; revisaoAnteriorId: string | null }>;
  duplicarPacoteAdmin(tx: unknown, id: string, codigo: string | undefined, ctx: CtxPacote): Promise<{ id: string }>;
  alterarSituacaoPacoteAdmin(tx: unknown, id: string, situacao: "arquivar", ctx: CtxPacote): Promise<unknown>;
  excluirPacoteArquivadoAdmin(tx: unknown, id: string, ctx: CtxPacote): Promise<unknown>;
};

/** Uma função (Monitor) e uma faixa só; `monitores` diz qual regra está valendo. `regraId`: a regra lida, só na edição. */
const envio = (pacoteId: string, revisao: number, monitores: number, regraId?: string) => ({
  pacoteId, ...(regraId ? { regraId } : {}), revisao, funcoes: [{ rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: 15000 }],
  faixas: [{ de: 1, ate: 32767, quantidades: [{ funcao: 0, quantidade: monitores }] }],
});
const status = (n: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === n && (!re || re.test((e as Error).message));
const MUDOU = /A equipe sugerida mudou desde que a tela foi aberta/, ALTERADA = /A regra deste pacote foi alterada por outra operação/;
const pid = async (c: Client) => Number((await c.query("SELECT pg_backend_pid() AS p")).rows[0].p);
const adiado = () => { let liberar!: () => void; const p = new Promise<void>((r) => { liberar = r; }); return { p, liberar }; };
async function esperarBloqueio(obs: Client, alvo: number, bloqueador: number) {
  for (let i = 0; i < 500; i++) {
    if ((await obs.query("SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS b", [alvo, bloqueador])).rows[0]?.b) return;
    await new Promise((fim) => setTimeout(fim, 10));
  }
  throw new Error("a segunda conexão não esperou a primeira");
}

test("M02-F1c.4: a regra de equipe vale para todas as revisões do pacote (170)", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c = await conectarDescartavel();
  // r2 (P3-3 do Astra): duas conexões de verdade para as telas (c e c2) e uma terceira só para observar as travas.
  const c2 = await conectarDescartavel({ travar: false }), obs = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  let barreira: { trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (x: Client) => ({ async query(sql: string, v?: unknown[]) {
    const r = await x.query(sql, v);
    if (barreira && x === c && barreira.trecho.test(sql)) { const b = barreira; barreira = null; b.chegou.liberar(); await b.seguir.p; }
    return r;
  }, release() {} });
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c).query(sql, v), connect: async () => conexaoDa(tela.getStore() ?? c) };
  const naSegunda = <T>(f: () => Promise<T>) => tela.run(c2, f);
  /** Roda `primeira` na conexão c até o trecho, prova que `segunda` (c2) espera por ela e só então deixa seguir. */
  async function emCorrida<T>(trecho: RegExp, primeira: () => Promise<T>, segunda: () => Promise<T>) {
    const chegou = adiado(), seguir = adiado();
    const pids = [await pid(c), await pid(c2)];
    barreira = { trecho, chegou, seguir };
    const um = primeira();
    await Promise.race([chegou.p, um.then(() => { throw new Error("a primeira terminou sem passar pelo trecho"); })]);
    const dois = naSegunda(segunda);
    try { await esperarBloqueio(obs, pids[1], pids[0]); } finally { seguir.liberar(); }
    return Promise.allSettled([um, dois]);
  }
  try {
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    const rg = exigirCjs(resolve(raiz, "lib/equipe/regra.service.ts")) as Regra;
    const lis = exigirCjs(resolve(raiz, "lib/equipe/lista-festas.service.ts")) as Lis;
    const pac = exigirCjs(resolve(raiz, "lib/comercial/pacotes-admin.ts")) as Pacotes;
    const emTx = porTransacao(c);
    const id = async (sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id;

    /** Empresa nova com um pacote contratável e a Gestão: cada caso começa sem regra nenhuma. */
    let tel = 0;
    async function buffet(nome: string) {
      const b = await emTx(async () => {
        const e = await empresa(c, nome);
        const base = await comercial(c, e);
        const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão Revisões', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`,
          [`${cod("u")}@revisoes.test`, SENHA_FALSA]);
        const { membership } = await vincular(c, e, u, "REPRESENTANTE_AUTORIZADO", "Gestão Revisões");
        for (const cap of ["FESTA_CONSULTAR", "FESTA_OPERAR"]) await c.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo)
          VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture revisões')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { e, base, u, token };
      });
      const ctx = (): Ctx => ({ token: b.token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null });
      const ctxP = (): CtxPacote => ({ empresaId: b.e, usuarioId: b.u, requestId: randomUUID(), motivo: "Edição sintética do pacote" });
      return { ...b, ctx, ctxP };
    }
    type B = Awaited<ReturnType<typeof buffet>>;
    /** Festa formalizada cujo contrato vigente guarda `pacote` (a revisão contratada) no snapshot. */
    async function festa(b: B, pacote: string, data: string) {
      const f = await emTx(async () => {
        await travaAgendaFixture(c, b.e);
        const cl = await cliente(c, b.e, "Família Revisões Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@revisoes.test`);
        return fechamento(c, b.e, b.base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c.query("SET LOCAL session_replication_role = replica");
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = { comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: "15:00", horarioFim: "19:00", convidados: 60, pacote: { id: pacote, codigo: "COMPLETA", nome: "Completa sintética" } },
          aniversariante: { nome: "Lia Sintética" }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } };
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hashSnapshotContrato(snapshot), "d".repeat(64)]);
        await c.query("INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)", [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("revisoes").digest("hex"), b.u]);
        await c.query("SET LOCAL session_replication_role = origin");
        return { festaId, versao, data };
      });
    }
    const revisar = (b: B, pacote: string, nome = "Completa revisada") =>
      emTx(async () => {
        const dados = { nome, descricao: null, duracaoMinutos: 240 };
        const { novaId } = await pac.inserirRevisaoPacoteAdmin(executor(c), pacote, dados, b.ctxP());
        return pac.promoverRevisaoPacoteAdmin(executor(c), pacote, novaId, dados, b.ctxP());
      });
    const sugestao = async (b: B, f: { festaId: string }) => (await eq.consultarEquipeDaFesta(f.festaId, b.ctx())).sugestao;
    const faltam = (s: Sug) => (s && s.ok ? s.faltam : s && !s.ok ? s.motivo : null);
    const naLista = async (b: B, f: { festaId: string; data: string }) =>
      (await lis.consultarFestasDaEquipe(b.ctx(), { de: f.data, ate: f.data })).festas.find((x) => x.festaId === f.festaId)?.sugestao?.faltam ?? null;
    /** O corpo da tela: devolve a regra (id, quando a leitura traz) e a revisão que viu. */
    const corpoDe = (f: { versao: string }, s: Sug, chave: string) => {
      assert.ok(s && s.ok);
      const itens = s.funcoes.map((x) => ({ chave: x.chave, faltam: x.faltam }));
      return { acao: "aplicar_sugestao", chave, versaoId: f.versao, ...(s.regraId ? { regraId: s.regraId } : {}), regraRevisao: s.regraRevisao,
        previa: itens, selecao: itens.map((x) => ({ chave: x.chave, quantidade: x.faltam })), confirmarAvisos: true };
    };
    const aplicar = (b: B, f: { festaId: string; versao: string }, s: Sug, chave = randomUUID()) => eq.comandarEquipe(f.festaId, corpoDe(f, s, chave), b.ctx());
    const gravado = async (f: { festaId: string }) => (await c.query(`SELECT (SELECT count(*)::int FROM festa_vagas WHERE festa_id = $1::uuid) AS vagas,
      (SELECT count(*)::int FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'SUGESTAO_APLICADA') AS recibos`, [f.festaId])).rows[0] as { vagas: number; recibos: number };
    /** Regra própria numa revisão que já tem família com regra: estado que o código anterior à F1c.4 permitia. Nasce na revisão 1. */
    const regraLegada = (b: B, pacote: string, monitores: number, antes = 0) => emTx(async () => {
      const nova = await id("INSERT INTO equipe_regras (empresa_id, pacote_id, criado_por, atualizado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid) RETURNING id::text AS id", [b.e, pacote, b.u]);
      const fn = await id("INSERT INTO equipe_regra_funcoes (empresa_id, regra_id, chave, rotulo, ordem, minutos_antes, minutos_depois, valor_centavos) VALUES ($1::uuid, $2::uuid, 'monitor', 'Monitor', 0, $3, 0, 12345) RETURNING id::text AS id", [b.e, nova, antes]);
      const fx = await id("INSERT INTO equipe_regra_faixas (empresa_id, regra_id, de, ate) VALUES ($1::uuid, $2::uuid, 1, 100) RETURNING id::text AS id", [b.e, nova]);
      await c.query("INSERT INTO equipe_regra_faixa_funcoes (empresa_id, regra_id, faixa_id, funcao_id, quantidade) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5)", [b.e, nova, fx, fn, monitores]);
      return nova;
    });
    /** A regra em vigor passa a ser a de outra revisão (o que a exclusão anterior à r2 causava), sem mudar contrato nem regra. */
    const trocarVigente = (b: B, sai: string, entra: string) => emTx(async () => {
      for (const [p, v] of [[sai, false], [entra, true]] as const) await c.query("UPDATE pacotes SET vigente = $3 WHERE empresa_id = $1::uuid AND id = $2::uuid", [b.e, p, v]);
    });
    const conteudo = async (regraId: string) => (await c.query(`SELECT r.revisao, r.pacote_id, f.id AS funcao, f.rotulo, f.minutos_antes, f.valor_centavos, x.id AS faixa, x.de, x.ate, q.quantidade
      FROM equipe_regras r JOIN equipe_regra_funcoes f ON f.regra_id = r.id JOIN equipe_regra_faixas x ON x.regra_id = r.id
      JOIN equipe_regra_faixa_funcoes q ON q.faixa_id = x.id AND q.funcao_id = f.id WHERE r.id = $1::uuid ORDER BY f.id, x.id`, [regraId])).rows;
    const arquivar = (b: B, p: string) => emTx(() => pac.alterarSituacaoPacoteAdmin(executor(c), p, "arquivar", b.ctxP()));
    const apagar = (b: B, p: string) => emTx(() => pac.excluirPacoteArquivadoAdmin(executor(c), p, b.ctxP()));
    const idDaRegra = async (b: B, p: string) => (await rg.consultarRegra(p, b.ctx())).regra?.regraId;
    /** A fixture prende o fechamento à revisão 1; aqui a revisão pedida passa a estar em uso, para o serviço aceitar outra depois dela. */
    const porEmUso = (f: { festaId: string }, p: string) => emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
      await c.query("UPDATE fechamentos SET pacote_id = $1::uuid WHERE id = (SELECT co.fechamento_id FROM festas f JOIN contratos co ON co.id = f.contrato_id WHERE f.id = $2::uuid)", [p, f.festaId]); });
    const regras = async (b: B) => (await c.query<{ p: string }>("SELECT pacote_id::text AS p FROM equipe_regras WHERE empresa_id = $1::uuid ORDER BY criado_em, id", [b.e])).rows.map((x) => x.p);

    await t.test("festa na revisão antiga recebe a regra gravada na revisão atual: detalhe, lista e aplicação", async () => {
      const b = await buffet("Buffet Revisões 1 sintético");
      const f = await festa(b, b.base.pacote, "2028-08-01");
      const nova = await revisar(b, b.base.pacote);
      assert.equal(nova.revisaoAnteriorId, b.base.pacote);
      assert.equal((await rg.salvarRegra(envio(nova.id, 0, 2), b.ctx())).revisao, 1);
      const s = await sugestao(b, f);
      assert.equal(faltam(s), 2);
      assert.equal(await naLista(b, f), 2, "a lista mostra a sugestão a aplicar");
      assert.equal((await aplicar(b, f, s)).criadas, 2);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM festa_vagas WHERE festa_id = $1::uuid AND encerrada_em IS NULL", [f.festaId])).rows[0].n, 2);
      assert.equal(faltam(await sugestao(b, f)), 0);
      assert.equal(await naLista(b, f) ?? 0, 0);
    });

    await t.test("regra gravada na revisão antiga vale para a festa da revisão atual e continua na tela da regra", async () => {
      const b = await buffet("Buffet Revisões 2 sintético");
      await festa(b, b.base.pacote, "2028-08-02");
      assert.equal((await rg.salvarRegra(envio(b.base.pacote, 0, 3), b.ctx())).revisao, 1);
      const nova = await revisar(b, b.base.pacote);
      const f = await festa(b, nova.id, "2028-08-03");
      assert.equal(faltam(await sugestao(b, f)), 3);
      assert.equal(await naLista(b, f), 3);
      const lista = (await rg.consultarRegras(b.ctx())).pacotes;
      assert.deepEqual(lista.map((p) => [p.id, p.temRegra, p.revisao, p.faixas]), [[nova.id, true, 1, 1]], "um item por pacote, com a regra");
      assert.equal((await rg.consultarRegra(nova.id, b.ctx())).regra?.revisao, 1);
    });

    await t.test("três revisões: todas as festas veem a mesma regra; gravar pela tela altera essa regra, sem criar outra", async () => {
      const b = await buffet("Buffet Revisões 3 sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-04");
      const r2 = (await revisar(b, r1)).id;
      assert.equal((await rg.salvarRegra(envio(r2, 0, 2), b.ctx())).revisao, 1, "gravada na revisão do meio");
      const f2 = await festa(b, r2, "2028-08-05");
      await porEmUso(f2, r2);
      const r3 = (await revisar(b, r2, "Completa terceira")).id;
      const f3 = await festa(b, r3, "2028-08-06");
      for (const f of [f1, f2, f3]) assert.deepEqual([faltam(await sugestao(b, f)), await naLista(b, f)], [2, 2]);
      await assert.rejects(rg.salvarRegra(envio(r3, 0, 9), b.ctx()), status(409), "a tela que não viu a regra não cria outra");
      assert.deepEqual(await rg.salvarRegra(envio(r3, 1, 4, await idDaRegra(b, r3)), b.ctx()), { pacoteId: r3, revisao: 2 });
      assert.deepEqual(await regras(b), [r2], "a mesma regra, onde nasceu");
      for (const f of [f1, f2, f3]) assert.equal(faltam(await sugestao(b, f)), 4);
      // Pacote arquivado sai da tela, mas as festas já contratadas continuam com a sugestão.
      await emTx(() => pac.alterarSituacaoPacoteAdmin(executor(c), r3, "arquivar", b.ctxP()));
      assert.deepEqual((await rg.consultarRegras(b.ctx())).pacotes, []);
      assert.deepEqual([faltam(await sugestao(b, f1)), await naLista(b, f1)], [4, 4]);
    });

    await t.test("duas revisões já com regras diferentes: vale a da revisão atual para todas; a antiga fica guardada", async () => {
      const b = await buffet("Buffet Revisões 4 sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-07");
      await rg.salvarRegra(envio(r1, 0, 3), b.ctx());
      const r2 = (await revisar(b, r1)).id;
      await regraLegada(b, r2, 5);
      const f2 = await festa(b, r2, "2028-08-08");
      assert.deepEqual([faltam(await sugestao(b, f1)), faltam(await sugestao(b, f2)), await naLista(b, f1)], [5, 5, 5]);
      const daTela = async (p: string) => (await rg.consultarRegra(p, b.ctx())).regra?.faixas[0].quantidades[0].quantidade;
      assert.deepEqual([await daTela(r1), await daTela(r2)], [5, 5], "a tela mostra a mesma regra que as festas usam");
      assert.equal((await rg.salvarRegra(envio(r2, 1, 6, await idDaRegra(b, r2)), b.ctx())).revisao, 2);
      assert.deepEqual([faltam(await sugestao(b, f1)), faltam(await sugestao(b, f2))], [6, 6]);
      assert.deepEqual((await regras(b)).sort(), [r1, r2].sort(), "nada é apagado");
      // r2 (P2-3 do Astra): apagar a revisão atual (arquivada, sem uso) desfaria a edição da Gestão (6 voltaria a 3). Recusa antes de remover.
      await arquivar(b, r2);
      const antes = await conteudo((await idDaRegra(b, r2)) ?? "00000000-0000-4000-8000-000000000000");
      const auditoria = async () => (await c.query("SELECT count(*)::int AS n FROM auditoria")).rows[0].n;
      const n = await auditoria();
      await assert.rejects(apagar(b, r2), (e) => (e as { httpStatus?: number }).httpStatus === 409 && (e as { code?: string }).code === "EM_USO"
        && /regra de equipe em uso está neste pacote/.test((e as Error).message));
      assert.equal(await auditoria(), n);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM pacotes WHERE id = $1::uuid", [r2])).rows[0].n, 1);
      assert.deepEqual((await regras(b)).sort(), [r1, r2].sort());
      assert.equal(antes.length, 1);
      assert.deepEqual(await conteudo((await idDaRegra(b, r2))!), antes, "a regra editada pela Gestão fica inteira");
      assert.equal(faltam(await sugestao(b, f1)), 6);
      // Com a regra da anterior em vigor, a desta já não vale: apagar não muda a sugestão de ninguém e segue permitido.
      await trocarVigente(b, r2, r1);
      assert.equal(faltam(await sugestao(b, f1)), 3);
      await apagar(b, r2);
      assert.deepEqual(await regras(b), [r1]);
      assert.equal(faltam(await sugestao(b, f1)), 3);
    });

    await t.test("r2 P2-3: a anterior está livre e uma mais antiga tem regra guardada — a regra em vigor passa para a anterior e continua valendo", async () => {
      const b = await buffet("Buffet Revisões 8 sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-13");
      await regraLegada(b, r1, 3);
      const r2 = (await revisar(b, r1)).id;
      await porEmUso(await festa(b, r2, "2028-08-14"), r2);
      const r3 = (await revisar(b, r2, "Completa terceira")).id;
      const emVigor = await regraLegada(b, r3, 7);
      await arquivar(b, r3);
      await apagar(b, r3);
      assert.deepEqual((await regras(b)).sort(), [r1, r2].sort());
      assert.deepEqual((await conteudo(emVigor)).map((x) => [x.pacote_id, x.revisao, x.quantidade]), [[r2, 1, 7]]);
      assert.equal(faltam(await sugestao(b, f1)), 7);
    });

    await t.test("r2 P2-1: prévia de uma regra não cria vagas por outra com a mesma revisão; o pedido já concluído devolve o resultado", async () => {
      const b = await buffet("Buffet Revisões 9 sintético");
      const r1 = b.base.pacote;
      const [feita, nova] = [await festa(b, r1, "2028-08-15"), await festa(b, r1, "2028-08-16")];
      const antiga = await regraLegada(b, r1, 2, 30);
      const r2 = (await revisar(b, r1)).id;
      const vista = await regraLegada(b, r2, 2, 60);
      const [sFeita, sNova] = [await sugestao(b, feita), await sugestao(b, nova)];
      const chave = randomUUID();
      const r = await aplicar(b, feita, sFeita, chave);
      assert.equal(r.criadas, 2);
      await trocarVigente(b, r2, r1);
      const depois = await sugestao(b, nova);
      assert.deepEqual([depois?.regraRevisao, faltam(depois)], [sNova?.regraRevisao, faltam(sNova)], "revisão e déficit iguais: só o id distingue");
      // As duas telas ao mesmo tempo, em conexões diferentes: a repetição da chave original e o primeiro envio da prévia antiga.
      const [repetida, primeira] = await Promise.allSettled([aplicar(b, feita, sFeita, chave), naSegunda(() => aplicar(b, nova, sNova))]);
      assert.deepEqual(repetida, { status: "fulfilled", value: r }, "os mesmos vagaIds");
      assert.deepEqual(await gravado(feita), { vagas: 2, recibos: 1 });
      assert.deepEqual(await gravado(nova), { vagas: 0, recibos: 0 }, "nenhuma vaga com a folga que a tela não mostrou");
      assert.ok(primeira.status === "rejected" && status(409, MUDOU)(primeira.reason));
      const recibo = async (f: { festaId: string }) => (await eq.consultarEquipeDaFesta(f.festaId, b.ctx())).eventos.find((e) => e.tipo === "SUGESTAO_APLICADA")?.dados;
      assert.deepEqual([(await recibo(feita))?.regraId, (await recibo(feita))?.regraRevisao], [vista, 1], "o recibo diz qual regra gerou o lote");
      // Relida, a tela mostra a regra de agora e cria com a folga dela.
      assert.equal((await aplicar(b, nova, depois)).criadas, 2);
      assert.equal((await recibo(nova))?.regraId, antiga);
      assert.deepEqual((await eq.consultarEquipeDaFesta(nova.festaId, b.ctx())).vagas.map((v) => v.inicio.slice(11)), ["14:30", "14:30"]);

      // Pedido e recibo de antes do campo: sem regraId no corpo, no hash e no recibo. Concluído: devolve o resultado e o histórico abre. Novo: 409.
      const semId = (f: { versao: string }, x: Sug, k: string) => { const { regraId: _i, ...corpo } = corpoDe(f, x, k) as R; void _i; return corpo; };
      await emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
        await c.query("UPDATE festa_equipe_eventos SET dados = dados - 'regraId', payload_hash = $2 WHERE festa_id = $1::uuid AND tipo = 'SUGESTAO_APLICADA'",
          [feita.festaId, eq.hash({ festaId: feita.festaId, ...semId(feita, sFeita, chave) })]); });
      assert.deepEqual(await eq.comandarEquipe(feita.festaId, semId(feita, sFeita, chave), b.ctx()), r);
      assert.deepEqual([(await recibo(feita))?.regraId, (await recibo(feita))?.regraRevisao], [undefined, 1]);
      const outra = await festa(b, r1, "2028-08-17");
      await assert.rejects(eq.comandarEquipe(outra.festaId, semId(outra, await sugestao(b, outra), randomUUID()), b.ctx()), status(409, MUDOU));
      assert.deepEqual([await gravado(feita), await gravado(outra)], [{ vagas: 2, recibos: 1 }, { vagas: 0, recibos: 0 }]);
    });

    await t.test("r2 P2-2: edição aberta sobre uma regra não sobrescreve outra com a mesma revisão", async () => {
      const b = await buffet("Buffet Revisões 10 sintético");
      const r1 = b.base.pacote;
      await festa(b, r1, "2028-08-18");
      const deR1 = await regraLegada(b, r1, 3, 30);
      const r2 = (await revisar(b, r1)).id;
      const deR2 = await regraLegada(b, r2, 5, 60);
      const lida = (await rg.consultarRegra(r1, b.ctx())).regra!;
      assert.deepEqual([lida.revisao, lida.faixas[0].quantidades[0].quantidade], [1, 5], "aberta pela R1, a tela mostra a regra em vigor, da R2");
      await trocarVigente(b, r2, r1);
      const antes = [await conteudo(deR1), await conteudo(deR2)];
      await assert.rejects(rg.salvarRegra(envio(r1, lida.revisao, 9, lida.regraId), b.ctx()), status(409, ALTERADA));
      assert.deepEqual([await conteudo(deR1), await conteudo(deR2)], antes, "funções, faixas e valores das duas intactos");
      assert.equal(lida.regraId, deR2);
      await assert.rejects(rg.salvarRegra(envio(r1, 1, 9), b.ctx()), status(409, ALTERADA), "edição sem o id");
      await assert.rejects(rg.salvarRegra(envio(r1, 0, 9), b.ctx()), status(409, ALTERADA), "criação sobre regra existente");
      assert.equal((await rg.salvarRegra(envio(r1, 1, 9, await idDaRegra(b, r1)), b.ctx())).revisao, 2);
      // Sem regra em nenhuma revisão, só vale "sem id e revisão zero".
      const vazio = await buffet("Buffet Revisões 11 sintético");
      for (const [rev, regra] of [[0, deR1], [1, undefined]] as const) await assert.rejects(rg.salvarRegra(envio(vazio.base.pacote, rev, 1, regra), vazio.ctx()), status(409, ALTERADA));
      assert.deepEqual(await regras(vazio), []);
    });

    await t.test("r2 P3-3: duas telas gravam ao mesmo tempo por revisões diferentes do pacote — uma regra só, a segunda recebe 409", async () => {
      const b = await buffet("Buffet Revisões 12 sintético");
      const r1 = b.base.pacote;
      await festa(b, r1, "2028-08-19");
      const r2 = (await revisar(b, r1)).id;
      const [cria1, cria2] = await emCorrida(/INSERT INTO equipe_regras/, () => rg.salvarRegra(envio(r1, 0, 2), b.ctx()), () => rg.salvarRegra(envio(r2, 0, 4), b.ctx()));
      assert.deepEqual(cria1, { status: "fulfilled", value: { pacoteId: r1, revisao: 1 } });
      assert.ok(cria2.status === "rejected" && status(409, ALTERADA)(cria2.reason));
      assert.deepEqual(await regras(b), [r1]);
      const lida = await idDaRegra(b, r2);
      const [ed1, ed2] = await emCorrida(/FROM equipe_regras WHERE .* FOR UPDATE/, () => rg.salvarRegra(envio(r2, 1, 6, lida), b.ctx()), () => rg.salvarRegra(envio(r1, 1, 8, lida), b.ctx()));
      assert.deepEqual(ed1, { status: "fulfilled", value: { pacoteId: r2, revisao: 2 } });
      assert.ok(ed2.status === "rejected" && status(409, ALTERADA)(ed2.reason));
      assert.deepEqual([await regras(b), (await rg.consultarRegra(r1, b.ctx())).regra?.faixas[0].quantidades[0].quantidade], [[r1], 6]);
    });

    await t.test("r2 P3-1: 301 revisões da mesma família resolvem uma vez, em cinco consultas, com o corpo da regra reaproveitado; ciclo no vínculo termina", async () => {
      const b = await buffet("Buffet Revisões 13 sintético");
      const ids = [b.base.pacote, ...Array.from({ length: 300 }, () => randomUUID())];
      await emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
        await c.query(`INSERT INTO pacotes (id, empresa_id, codigo, nome, ordem_exibicao, ativo, vigente, revisao_anterior_id, criado_em)
          SELECT x.id, $1::uuid, 'CADEIA', 'Cadeia sintética', 1, false, false, x.anterior, now() + x.n * interval '1 second'
            FROM unnest($2::uuid[], $3::uuid[]) WITH ORDINALITY AS x(id, anterior, n)`, [b.e, ids.slice(1), ids.slice(0, -1)]); });
      await regraLegada(b, ids[150], 4);
      const sg = exigirCjs(resolve(raiz, "lib/equipe/sugestao.service.ts")) as { regrasDosPacotes(tx: unknown, e: string, p: string[]): Promise<Map<string, { pacoteId: string; funcoes: unknown }>> };
      let consultas = 0;
      const contada = { query: (sql: string, v?: unknown[]) => { consultas++; return c.query(sql, v); } };
      const mapa = await sg.regrasDosPacotes(contada, b.e, ids);
      assert.deepEqual([mapa.size, consultas], [301, 5]);
      assert.ok(ids.every((x) => mapa.get(x)?.pacoteId === x));
      assert.equal(new Set([...mapa.values()].map((x) => x.funcoes)).size, 1);
      await emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
        await c.query("UPDATE pacotes SET revisao_anterior_id = $2::uuid WHERE id = $1::uuid", [ids[0], ids[300]]); });
      assert.equal((await sg.regrasDosPacotes(executor(c), b.e, ids)).size, 301);
    });

    await t.test("apagar a última revisão sem uso não leva a regra das festas da revisão anterior", async () => {
      const b = await buffet("Buffet Revisões 5 sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-09");
      const r2 = (await revisar(b, r1)).id;
      await rg.salvarRegra(envio(r2, 0, 2), b.ctx());
      const vista = await sugestao(b, f1);
      await arquivar(b, r2);
      await apagar(b, r2);
      assert.deepEqual(await regras(b), [r1]);
      assert.equal(faltam(await sugestao(b, f1)), 2);
      assert.equal((await aplicar(b, f1, vista)).criadas, 2, "a mesma regra noutra revisão do pacote: a prévia aberta antes continua valendo");
    });

    await t.test("D-EX-1: excluir a última revisão com preço publicado não muda a regra das festas, e a aba antiga da regra recebe 404", async () => {
      const b = await buffet("Buffet Revisões excluída sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-19");
      const r2 = (await revisar(b, r1)).id;
      await rg.salvarRegra(envio(r2, 0, 2), b.ctx());
      await emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
        await c.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, ativo)
          SELECT tabela_preco_id, $2::uuid, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, ativo FROM precos_pacote WHERE pacote_id = $1::uuid`, [r1, r2]);
        await c.query("UPDATE tabelas_preco SET publicada_em = COALESCE(publicada_em, now()) WHERE id IN (SELECT tabela_preco_id FROM precos_pacote WHERE pacote_id = $1::uuid)", [r2]); });
      const vista = await sugestao(b, f1);
      await arquivar(b, r2);
      await apagar(b, r2);
      assert.equal((await c.query("SELECT 1 FROM pacotes WHERE id = $1::uuid AND NOT vigente AND arquivado_em IS NULL", [r2])).rowCount, 1, "a linha fica guardada fora de vista");
      const regraGuardada = (await c.query("SELECT id, revisao, pacote_id FROM equipe_regras WHERE empresa_id = $1::uuid", [b.e])).rows;
      const inexistente = (e: unknown) => (e as { status?: number }).status === 404;
      await assert.rejects(rg.consultarRegra(r2, b.ctx()), inexistente);
      await assert.rejects(rg.salvarRegra(envio(r2, 1, 5), b.ctx()), inexistente);
      assert.deepEqual((await c.query("SELECT id, revisao, pacote_id FROM equipe_regras WHERE empresa_id = $1::uuid", [b.e])).rows, regraGuardada);
      assert.deepEqual(await sugestao(b, f1), vista, "a festa da revisão anterior vê a mesma sugestão");
    });

    await t.test("só o vínculo de revisão conta: cópia, mesmo código sem vínculo e outra empresa ficam sem a regra", async () => {
      const b = await buffet("Buffet Revisões 6 sintético"), outro = await buffet("Buffet Revisões 7 sintético");
      const r1 = b.base.pacote;
      await rg.salvarRegra(envio(r1, 0, 2), b.ctx());
      const copia = await emTx(() => pac.duplicarPacoteAdmin(executor(c), r1, undefined, b.ctxP()));
      await emTx(() => pac.alterarSituacaoPacoteAdmin(executor(c), r1, "arquivar", b.ctxP()));
      const mesmoCodigo = await id("INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, 'COMPLETA', 'Completa sintética', 7, true, true) RETURNING id::text AS id", [b.e]);
      for (const [p, dia] of [[copia.id, "2028-08-10"], [mesmoCodigo, "2028-08-11"]]) assert.equal(faltam(await sugestao(b, await festa(b, p, dia))), "SEM_REGRA");
      assert.deepEqual((await rg.consultarRegras(b.ctx())).pacotes.map((p) => p.temRegra), [false, false]);
      const f = await festa(outro, r1, "2028-08-12");
      assert.deepEqual([faltam(await sugestao(outro, f)), await naLista(outro, f)], ["SEM_REGRA", null], "contrato de outra empresa citando o pacote não alcança a regra");
      await assert.rejects(rg.consultarRegra(r1, outro.ctx()), status(404));
      await assert.rejects(rg.salvarRegra(envio(r1, 1, 1), outro.ctx()), status(404));
    });
  } finally {
    delete global.__kidmaisPgPool;
    await encerrarDescartavel(c2, false);
    await encerrarDescartavel(obs, false);
    await encerrarDescartavel(c);
  }
});
