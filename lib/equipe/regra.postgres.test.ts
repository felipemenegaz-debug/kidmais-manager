import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Client } from "pg";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cod, comercial, empresa, executor, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";

/**
 * M02-F1c.1 — regra de equipe por pacote pelo serviço real, no PostgreSQL DESCARTÁVEL:
 * - 169 aplicada: isolamento por empresa, valores só para a Gestão, gravação só pela Gestão, revisão concorrente (duas telas
 *   reais, uma esperando a trava da outra), sobreposição recusada (envio e banco), exclusão de pacote arquivado com regra.
 * - Sem a 169 (estado 168): leitura "indisponível" sem tocar tabela nova e gravação 503; sem a 167 (estado 165): o 503 da
 *   equipe continua o mesmo de antes.
 * Fixtures 100% sintéticas.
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
type Funcao = { chave: string; rotulo: string; minutosAntes: number; minutosDepois: number; valorCentavos: number | null };
type RegraLida = { revisao: number; funcoes: Funcao[]; faixas: Array<{ de: number; ate: number; quantidades: Array<{ chave: string; quantidade: number }> }> };
type Servico = {
  consultarRegras(ctx: Ctx): Promise<{ disponivel: boolean; podeEditar: boolean; veValores: boolean; pacotes: Array<{ id: string; temRegra: boolean; revisao: number; faixas: number }> }>;
  consultarRegra(pacoteId: string, ctx: Ctx): Promise<{ disponivel: boolean; podeEditar: boolean; veValores: boolean; regra: RegraLida | null }>;
  salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }>;
  MSG_REGRA_ALTERADA: string; MSG_SO_GESTAO_REGRA: string; MSG_PACOTE_NAO_ENCONTRADO: string; MSG_REGRA_INDISPONIVEL: string;
};
type Pacotes = { excluirPacoteArquivadoAdmin(tx: unknown, id: string, ctx: { empresaId: string; usuarioId: string; requestId: string; motivo?: string }): Promise<R> };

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

const envio = (pacoteId: string, revisao: number, extra: Partial<{ funcoes: unknown[]; faixas: unknown[] }> = {}) => ({
  pacoteId, revisao,
  funcoes: [
    { rotulo: "Monitor", minutosAntes: 60, minutosDepois: 60, valorCentavos: 15000 },
    { rotulo: "Garçom", minutosAntes: 30, minutosDepois: 90, valorCentavos: null },
  ],
  faixas: [
    { de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 1 }, { funcao: 1, quantidade: 2 }] },
    { de: 51, ate: 80, quantidades: [{ funcao: 0, quantidade: 2 }, { funcao: 1, quantidade: 3 }] },
  ],
  ...extra,
});

test("M02-F1c.1: regra de equipe pelo serviço real (isolamento, valores, revisão, sobreposição, catálogo)", { skip: !opt(), timeout: 600_000 }, async () => {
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
    const sv = exigirCjs(resolve(raiz, "lib/equipe/regra.service.ts")) as Servico;
    const emTx = porTransacao(c3);
    const tem = async (t: string) => (await c3.query("SELECT to_regclass($1) IS NOT NULL AS t", [`public.${t}`])).rows[0].t as boolean;
    const com167 = await tem("festa_equipe_eventos"), com169 = await tem("equipe_regras");

    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@regra.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture regra')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, pA, pB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Regra A sintético"), B = await empresa(c3, "Buffet Regra B sintético");
      return { A, B, pA: (await comercial(c3, A)).pacote, pB: (await comercial(c3, B)).pacote };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gA2 = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A segunda tela");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const semA = await pessoa(A, "ADMINISTRATIVO", [], "Sem capacidade A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");

    if (!com167) {
      // Estado 165: o 503 da equipe continua o de antes, antes de qualquer consulta da 169.
      const chamadas: Array<() => Promise<unknown>> = [() => sv.consultarRegras(gA.ctx()), () => sv.consultarRegra(pA, gA.ctx()), () => sv.salvarRegra(envio(pA, 0), gA.ctx())];
      for (const f of chamadas) {
        await assert.rejects(naTela(c1, f), erro(503, /A equipe da festa ainda não está disponível/));
      }
      return;
    }
    if (!com169) {
      // Estado 168: a leitura diz "indisponível" sem tocar nenhuma tabela nova; gravar recusa com 503.
      capturado = [];
      const lista = await naTela(c1, () => sv.consultarRegras(gA.ctx()));
      const uma = await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()));
      const sqls = capturado; capturado = null;
      assert.equal(lista.disponivel, false); assert.deepEqual(lista.pacotes, []);
      assert.equal(uma.disponivel, false); assert.equal(uma.regra, null);
      assert.ok(!sqls.some((s) => /\b(FROM|INTO|UPDATE|JOIN)\s+equipe_regra/i.test(s)), "nenhum SQL nas tabelas da 169");
      await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 0), gA.ctx())), erro(503, new RegExp(sv.MSG_REGRA_INDISPONIVEL)));
      return;
    }

    // ---------------------------------------------------------------- 169 aplicada
    // Catálogo conferido antes de qualquer SQL nas tabelas novas.
    capturado = [];
    const vazio = await naTela(c1, () => sv.consultarRegras(gA.ctx()));
    const ordem = capturado; capturado = null;
    const iCatalogo = ordem.findIndex((s) => /kidmais169_faixas_sem_sobreposicao/.test(s));
    const iTabela = ordem.findIndex((s) => /\b(FROM|JOIN)\s+equipe_regra/i.test(s));
    assert.ok(iCatalogo >= 0 && iTabela > iCatalogo, "catálogo antes das tabelas");
    assert.equal(ordem.filter((s) => /kidmais169_faixas_sem_sobreposicao/.test(s)).length, 1, "catálogo conferido uma vez");
    assert.equal(vazio.disponivel, true);
    assert.deepEqual(vazio.pacotes.map((p) => [p.id, p.temRegra, p.revisao]), [[pA, false, 0]], "só o pacote da própria empresa");

    // Permissões: sem capacidade não lê; operador lê sem valores e não grava; Gestão grava.
    await assert.rejects(naTela(c1, () => sv.consultarRegras(semA.ctx())), erro(403));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 0), opA.ctx())), erro(403, new RegExp(sv.MSG_SO_GESTAO_REGRA)));
    const r1 = await naTela(c1, () => sv.salvarRegra(envio(pA, 0), gA.ctx()));
    assert.deepEqual(r1, { pacoteId: pA, revisao: 1 });
    const daGestao = await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()));
    assert.equal(daGestao.veValores, true);
    assert.deepEqual(daGestao.regra!.funcoes.map((f) => [f.chave, f.rotulo, f.minutosAntes, f.minutosDepois, f.valorCentavos]),
      [["monitor", "Monitor", 60, 60, 15000], ["garçom", "Garçom", 30, 90, null]]);
    assert.deepEqual(daGestao.regra!.faixas.map((f) => [f.de, f.ate, f.quantidades.map((q) => `${q.chave}:${q.quantidade}`).join(",")]),
      [[1, 50, "monitor:1,garçom:2"], [51, 80, "monitor:2,garçom:3"]]);
    const doOperador = await naTela(c1, () => sv.consultarRegra(pA, opA.ctx()));
    assert.equal(doOperador.veValores, false); assert.equal(doOperador.podeEditar, false);
    assert.ok(doOperador.regra!.funcoes.every((f) => f.valorCentavos === null), "operador nunca recebe valor");
    assert.ok(!JSON.stringify(doOperador).includes("15000"), "o número do valor não sai do servidor");

    // Isolamento: B não vê nem grava o pacote de A (404 igual a inexistente); A não vê o de B.
    await assert.rejects(naTela(c1, () => sv.consultarRegra(pA, gB.ctx())), erro(404, new RegExp(sv.MSG_PACOTE_NAO_ENCONTRADO)));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 1), gB.ctx())), erro(404, new RegExp(sv.MSG_PACOTE_NAO_ENCONTRADO)));
    await assert.rejects(naTela(c1, () => sv.consultarRegra(pB, gA.ctx())), erro(404));
    await assert.rejects(naTela(c1, () => sv.consultarRegra(randomUUID(), gA.ctx())), erro(404));
    assert.deepEqual((await naTela(c1, () => sv.consultarRegras(gB.ctx()))).pacotes.map((p) => [p.id, p.temRegra]), [[pB, false]]);

    // Revisão: tela antiga e criação repetida recusam; nada muda.
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 0), gA.ctx())), erro(409, new RegExp(sv.MSG_REGRA_ALTERADA)));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 7), gA.ctx())), erro(409, new RegExp(sv.MSG_REGRA_ALTERADA)));

    // Sobreposição e bordas pelo envio: 1–50 com 50–80 recusa; 1–50 com 51–80 passa; buraco passa.
    const sobre = envio(pA, 1, { faixas: [{ de: 1, ate: 50, quantidades: [] }, { de: 50, ate: 80, quantidades: [] }] });
    await assert.rejects(naTela(c1, () => sv.salvarRegra(sobre, gA.ctx())), erro(400, /se sobrepõem/));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 1, { faixas: [{ de: 10, ate: 5, quantidades: [] }] }), gA.ctx())), erro(400, /maior ou igual/));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 1, { funcoes: [{ rotulo: "Monitor" }, { rotulo: " monitor " }] }), gA.ctx())), erro(400, /duas vezes/));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, 1, { faixas: [{ de: 1, ate: 9, quantidades: [{ funcao: 0, quantidade: 40 }, { funcao: 1, quantidade: 21 }] }] }), gA.ctx())), erro(400, /no máximo 60 vagas/));
    await assert.rejects(naTela(c1, () => sv.salvarRegra({ ...envio(pA, 1), empresaId: B }, gA.ctx())), (e) => (e as Error).name === "ZodError", "campo a mais recusa");
    assert.equal((await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()))).regra!.revisao, 1, "recusas não mudam a revisão");
    const buraco = envio(pA, 1, { faixas: [{ de: 0, ate: 50, quantidades: [{ funcao: 0, quantidade: 1 }] }, { de: 100, ate: 120, quantidades: [] }] });
    assert.equal((await naTela(c1, () => sv.salvarRegra(buraco, gA.ctx()))).revisao, 2);
    assert.deepEqual((await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()))).regra!.faixas.map((f) => [f.de, f.ate]), [[0, 50], [100, 120]]);

    // Revisão concorrente: duas telas da Gestão com a revisão 2; a segunda espera a trava da primeira e recebe 409.
    const pid1 = await pid(c1), pid2 = await pid(c2);
    const chegou = adiado(), seguir = adiado();
    barreira = { conexao: c1, trecho: /FROM equipe_regras WHERE empresa_id = \$1::uuid AND pacote_id = \$2::uuid FOR UPDATE/, chegou, seguir };
    const primeira = naTela(c1, () => sv.salvarRegra(envio(pA, 2), gA.ctx()));
    await chegou.p;
    const segunda = naTela(c2, () => sv.salvarRegra(envio(pA, 2, { faixas: [{ de: 1, ate: 10, quantidades: [] }] }), gA2.ctx()));
    await esperarBloqueio(c3, pid2, pid1);
    seguir.liberar();
    assert.equal((await primeira).revisao, 3);
    await assert.rejects(segunda, erro(409, new RegExp(sv.MSG_REGRA_ALTERADA)));
    const final = (await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()))).regra!;
    assert.equal(final.revisao, 3);
    assert.deepEqual(final.faixas.map((f) => [f.de, f.ate]), [[1, 50], [51, 80]], "vale a gravação da primeira tela, inteira");

    // Criação concorrente no pacote de B: a segunda recebe 409 (ON CONFLICT espera a primeira).
    const gB2 = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B segunda tela");
    const c2a = adiado(), c2s = adiado();
    barreira = { conexao: c1, trecho: /INSERT INTO equipe_regras/, chegou: c2a, seguir: c2s };
    const criaUm = naTela(c1, () => sv.salvarRegra(envio(pB, 0), gB.ctx()));
    await c2a.p;
    const criaDois = naTela(c2, () => sv.salvarRegra(envio(pB, 0), gB2.ctx()));
    await esperarBloqueio(c3, pid2, pid1);
    c2s.liberar();
    assert.equal((await criaUm).revisao, 1);
    await assert.rejects(criaDois, erro(409, new RegExp(sv.MSG_REGRA_ALTERADA)));
    // Isolamento no banco: a regra de B guarda a empresa B, as de A a empresa A.
    assert.deepEqual((await c3.query("SELECT pacote_id::text AS p, empresa_id::text AS e FROM equipe_regras WHERE empresa_id = ANY($1::uuid[]) ORDER BY empresa_id = $2::uuid DESC", [[A, B], A])).rows,
      [{ p: pA, e: A }, { p: pB, e: B }]);

    // Exclusão de pacote arquivado com regra: a regra sai junto (é configuração do próprio pacote), nada de outra empresa muda.
    const pacotes = exigirCjs(resolve(raiz, "lib/comercial/pacotes-admin.ts")) as Pacotes;
    await c3.query("UPDATE pacotes SET arquivado_em = now(), ativo = false WHERE id = $1::uuid", [pA]);
    await emTx(async () => {
      await c3.query("DELETE FROM precos_pacote WHERE pacote_id = $1::uuid", [pA]);
      await pacotes.excluirPacoteArquivadoAdmin(executor(c3), pA, { empresaId: A, usuarioId: gA.u, requestId: randomUUID(), motivo: "Teste regra" });
    });
    assert.equal((await c3.query("SELECT count(*)::int AS n FROM equipe_regras WHERE empresa_id = $1::uuid", [A])).rows[0].n, 0);
    assert.equal((await c3.query("SELECT count(*)::int AS n FROM equipe_regra_faixas WHERE empresa_id = $1::uuid", [A])).rows[0].n, 0);
    assert.equal((await c3.query("SELECT count(*)::int AS n FROM equipe_regras WHERE empresa_id = $1::uuid", [B])).rows[0].n, 1, "a regra de B fica");
  } finally {
    barreira = null;
    delete global.__kidmaisPgPool;
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c);
  }
});
