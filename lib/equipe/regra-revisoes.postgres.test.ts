import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
type Sug = null | ({ regraRevisao: number | null } & ({ ok: true; funcoes: Array<{ chave: string; faltam: number }>; faltam: number } | { ok: false; motivo: string }));
type Eq = { consultarEquipeDaFesta(festaId: string, ctx: Ctx): Promise<{ sugestao: Sug }>; comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<{ criadas: number; vagaIds: string[] }> };
type PacoteL = { id: string; temRegra: boolean; revisao: number; faixas: number };
type Regra = {
  salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }>;
  consultarRegras(ctx: Ctx): Promise<{ pacotes: PacoteL[] }>;
  consultarRegra(pacoteId: string, ctx: Ctx): Promise<{ regra: null | { revisao: number; faixas: Array<{ quantidades: Array<{ quantidade: number }> }> } }>;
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

/** Uma função (Monitor) e uma faixa só; `monitores` diz qual regra está valendo. */
const envio = (pacoteId: string, revisao: number, monitores: number) => ({
  pacoteId, revisao, funcoes: [{ rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: 15000 }],
  faixas: [{ de: 1, ate: 32767, quantidades: [{ funcao: 0, quantidade: monitores }] }],
});
const status = (n: number) => (e: unknown) => (e as { status?: number }).status === n;

test("M02-F1c.4: a regra de equipe vale para todas as revisões do pacote (170)", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c = await conectarDescartavel();
  const global = globalThis as { __kidmaisPgPool?: unknown };
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => c.query(sql, v), connect: async () => ({ query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }) };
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
    const aplicar = (b: B, f: { festaId: string; versao: string }, s: Sug) => {
      assert.ok(s && s.ok);
      const itens = s.funcoes.map((x) => ({ chave: x.chave, faltam: x.faltam }));
      return eq.comandarEquipe(f.festaId, { acao: "aplicar_sugestao", chave: randomUUID(), versaoId: f.versao, confirmarAvisos: true, regraRevisao: s.regraRevisao,
        previa: itens, selecao: itens.map((x) => ({ chave: x.chave, quantidade: x.faltam })) }, b.ctx());
    };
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
      // A fixture prende o fechamento à revisão 1; aqui a 2 também precisa estar em uso para o serviço aceitar outra revisão.
      await emTx(async () => { await c.query("SET LOCAL session_replication_role = replica");
        await c.query("UPDATE fechamentos SET pacote_id = $1::uuid WHERE id = (SELECT co.fechamento_id FROM festas f JOIN contratos co ON co.id = f.contrato_id WHERE f.id = $2::uuid)", [r2, f2.festaId]); });
      const r3 = (await revisar(b, r2, "Completa terceira")).id;
      const f3 = await festa(b, r3, "2028-08-06");
      for (const f of [f1, f2, f3]) assert.deepEqual([faltam(await sugestao(b, f)), await naLista(b, f)], [2, 2]);
      await assert.rejects(rg.salvarRegra(envio(r3, 0, 9), b.ctx()), status(409), "a tela que não viu a regra não cria outra");
      assert.deepEqual(await rg.salvarRegra(envio(r3, 1, 4), b.ctx()), { pacoteId: r3, revisao: 2 });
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
      // Estado que o código anterior permitia: a revisão nova com regra própria.
      await emTx(async () => {
        const nova = await id("INSERT INTO equipe_regras (empresa_id, pacote_id, criado_por, atualizado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid) RETURNING id::text AS id", [b.e, r2, b.u]);
        const fn = await id("INSERT INTO equipe_regra_funcoes (empresa_id, regra_id, chave, rotulo, ordem) VALUES ($1::uuid, $2::uuid, 'monitor', 'Monitor', 0) RETURNING id::text AS id", [b.e, nova]);
        const fx = await id("INSERT INTO equipe_regra_faixas (empresa_id, regra_id, de, ate) VALUES ($1::uuid, $2::uuid, 1, 100) RETURNING id::text AS id", [b.e, nova]);
        await c.query("INSERT INTO equipe_regra_faixa_funcoes (empresa_id, regra_id, faixa_id, funcao_id, quantidade) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 5)", [b.e, nova, fx, fn]);
      });
      const f2 = await festa(b, r2, "2028-08-08");
      assert.deepEqual([faltam(await sugestao(b, f1)), faltam(await sugestao(b, f2)), await naLista(b, f1)], [5, 5, 5]);
      const daTela = async (p: string) => (await rg.consultarRegra(p, b.ctx())).regra?.faixas[0].quantidades[0].quantidade;
      assert.deepEqual([await daTela(r1), await daTela(r2)], [5, 5], "a tela mostra a mesma regra que as festas usam");
      assert.equal((await rg.salvarRegra(envio(r2, 1, 6), b.ctx())).revisao, 2);
      assert.deepEqual([faltam(await sugestao(b, f1)), faltam(await sugestao(b, f2))], [6, 6]);
      assert.deepEqual((await regras(b)).sort(), [r1, r2].sort(), "nada é apagado");
      // Apagar a revisão atual (arquivada, sem uso): a anterior tem regra própria, então fica a dela.
      await emTx(async () => { await pac.alterarSituacaoPacoteAdmin(executor(c), r2, "arquivar", b.ctxP()); await pac.excluirPacoteArquivadoAdmin(executor(c), r2, b.ctxP()); });
      assert.deepEqual(await regras(b), [r1]);
      assert.equal(faltam(await sugestao(b, f1)), 3);
    });

    await t.test("apagar a última revisão sem uso não leva a regra das festas da revisão anterior", async () => {
      const b = await buffet("Buffet Revisões 5 sintético");
      const r1 = b.base.pacote;
      const f1 = await festa(b, r1, "2028-08-09");
      const r2 = (await revisar(b, r1)).id;
      await rg.salvarRegra(envio(r2, 0, 2), b.ctx());
      await emTx(async () => { await pac.alterarSituacaoPacoteAdmin(executor(c), r2, "arquivar", b.ctxP()); await pac.excluirPacoteArquivadoAdmin(executor(c), r2, b.ctxP()); });
      assert.deepEqual(await regras(b), [r1]);
      assert.equal(faltam(await sugestao(b, f1)), 2);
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
    await encerrarDescartavel(c);
  }
});
