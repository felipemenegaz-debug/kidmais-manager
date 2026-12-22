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
import { cliente, cod, comercial, empresa, executor, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";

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
  regraInstalada(tx: unknown): Promise<boolean>;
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
    // M02-F1c.4 r2: a edição leva o id da regra que a tela leu; aqui ele sai do banco quando o caso não diz outro.
    const comRegraLida = <T extends { salvarRegra(raw: unknown, ctx: Ctx): Promise<{ pacoteId: string; revisao: number }> }>(m: T): T => ({ ...m, async salvarRegra(raw: unknown, ctx: Ctx) {
      const r = raw as { pacoteId: string; revisao: number; regraId?: string };
      if (!r.revisao || r.regraId) return m.salvarRegra(raw, ctx);
      const regraId = (await c3.query<{ id: string }>("SELECT id::text AS id FROM equipe_regras WHERE pacote_id = $1::uuid", [r.pacoteId])).rows[0]?.id;
      return m.salvarRegra({ ...r, ...(regraId ? { regraId } : {}) }, ctx);
    } });
    const sv = comRegraLida(exigirCjs(resolve(raiz, "lib/equipe/regra.service.ts")) as Servico);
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

    // M02-F1c.3: faixa sem teto ("51 em diante") grava o maior número que o banco aceita e volta igual. Só a última pode; o
    // banco recusa qualquer faixa que comece dentro dela, mesmo sem passar pelo serviço.
    const aberta = [{ de: 1, ate: 50, quantidades: [{ funcao: 0, quantidade: 1 }] }, { de: 51, ate: 32767, quantidades: [{ funcao: 0, quantidade: 3 }] }];
    const faixasDe = async (p: string) => (await c3.query("SELECT f.de, f.ate FROM equipe_regra_faixas f JOIN equipe_regras r ON r.id = f.regra_id WHERE r.pacote_id = $1::uuid ORDER BY f.de", [p])).rows.map((f) => [f.de, f.ate]);
    const pAberto = await emTx(async () => (await c3.query<{ id: string }>("INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, 'ABERTA', 'Pacote faixa sem teto', 9, true, true) RETURNING id::text AS id", [A])).rows[0].id);
    assert.equal((await naTela(c1, () => sv.salvarRegra(envio(pAberto, 0, { faixas: aberta }), gA.ctx()))).revisao, 1);
    assert.deepEqual(await faixasDe(pAberto), [[1, 50], [51, 32767]]);
    assert.deepEqual((await naTela(c1, () => sv.consultarRegra(pAberto, gA.ctx()))).regra!.faixas.map((f) => [f.de, f.ate, f.quantidades[0].quantidade]), [[1, 50, 1], [51, 32767, 3]]);
    const recusadas: Array<[unknown[], RegExp]> = [
      [[{ de: 1, ate: 32767, quantidades: [] }, { de: 51, ate: 80, quantidades: [] }], /Faixa de 1 a \?: preencha o Até\. Só a última faixa/],
      [[{ de: 1, ate: 32767, quantidades: [] }, { de: 51, ate: 32767, quantidades: [] }], /preencha o Até/],
      [[{ de: 1, ate: 60, quantidades: [] }, { de: 51, ate: 32767, quantidades: [] }], /de 1 a 60 e de 51 em diante se sobrepõem/],
    ];
    for (const [faixas, re] of recusadas) await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pAberto, 1, { faixas }), gA.ctx())), erro(400, re));
    await assert.rejects(c3.query("INSERT INTO equipe_regra_faixas (empresa_id, regra_id, de, ate) SELECT empresa_id, id, 200, 300 FROM equipe_regras WHERE pacote_id = $1::uuid", [pAberto]),
      (e) => (e as { code?: string; constraint?: string }).code === "23P01" && (e as { constraint?: string }).constraint === "kidmais169_faixas_sem_sobreposicao");
    assert.deepEqual(await faixasDe(pAberto), [[1, 50], [51, 32767]], "recusas não mudam nada");
    // O pacote de apoio sai com a própria regra, para as contagens da empresa A adiante continuarem as mesmas.
    await emTx(async () => {
      await c3.query("UPDATE pacotes SET arquivado_em = now(), ativo = false WHERE id = $1::uuid", [pAberto]);
      await (exigirCjs(resolve(raiz, "lib/comercial/pacotes-admin.ts")) as Pacotes).excluirPacoteArquivadoAdmin(executor(c3), pAberto, { empresaId: A, usuarioId: gA.u, requestId: randomUUID(), motivo: "Teste faixa sem teto" });
    });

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

    // r2, P3-3 do Astra: identificador malformado é 404 (igual a inexistente), sem erro de tipo do banco.
    for (const ruim of ["-".repeat(36), "nao-e-uuid", `${pA}x`, "g".repeat(8) + pA.slice(8)]) {
      await assert.rejects(naTela(c1, () => sv.consultarRegra(ruim, gA.ctx())), erro(404, new RegExp(sv.MSG_PACOTE_NAO_ENCONTRADO)), ruim);
    }

    // r2, P3-4 do Astra: rótulo com caractere nulo ou com chave longa depois de normalizar é 400 de campo, nada muda.
    const revAntes = (await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()))).regra!.revisao;
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, revAntes, { funcoes: [{ rotulo: "Moni\u0000tor", minutosAntes: 0, minutosDepois: 0 }] }), gA.ctx())), erro(400, /caractere inválido/));
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, revAntes, { funcoes: [{ rotulo: "\u0130".repeat(31), minutosAntes: 0, minutosDepois: 0 }] }), gA.ctx())), erro(400, /longo demais/));
    // r2, P2-1 do Astra: folga que nunca cabe num turno de menos de 24 h recusa no salvamento.
    await assert.rejects(naTela(c1, () => sv.salvarRegra(envio(pA, revAntes, { funcoes: [{ rotulo: "Limpeza", minutosAntes: 720, minutosDepois: 719 }], faixas: [] }), gA.ctx())), erro(400, /passam de 1438 min/));
    assert.equal((await naTela(c1, () => sv.consultarRegra(pA, gA.ctx()))).regra!.revisao, revAntes, "recusas não mudam a revisão");

    // r2, P3-7 do Astra: as leituras não travam o tenant. Outra conexão segura a linha da empresa A (a trava que a
    // gravação toma); as duas leituras concluem mesmo assim, sem nenhum FOR UPDATE no caminho.
    await c2.query("BEGIN");
    try {
      await c2.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [A]);
      capturado = [];
      const prazo = (ms: number) => new Promise((_r, rej) => setTimeout(() => rej(new Error("a leitura ficou esperando a trava do tenant")), ms));
      // Uma de cada vez (a mesma conexão não roda duas transações ao mesmo tempo), cada uma com prazo.
      const lidas = await Promise.race([naTela(c1, () => sv.consultarRegras(gA.ctx())), prazo(5000)]) as Awaited<ReturnType<Servico["consultarRegras"]>>;
      const lida = await Promise.race([naTela(c1, () => sv.consultarRegra(pA, gA.ctx())), prazo(5000)]) as Awaited<ReturnType<Servico["consultarRegra"]>>;
      const sqlLeitura = capturado; capturado = null;
      assert.equal(lidas.disponivel, true); assert.equal(lida.regra!.revisao, revAntes);
      assert.deepEqual(sqlLeitura.filter((s) => /FOR (UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)|pg_advisory/i.test(s)), [], "nenhuma trava nas leituras");
      assert.ok(sqlLeitura.some((s) => /READ ONLY/i.test(s)), "leitura em transação somente leitura");
    } finally { capturado = null; await c2.query("ROLLBACK"); }
    // A gravação continua travando: com a empresa segura por outra conexão, ela espera.
    await c2.query("BEGIN");
    try {
      await c2.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [A]);
      const grava = naTela(c1, () => sv.salvarRegra(envio(pA, revAntes), gA.ctx()));
      await esperarBloqueio(c3, pid1, pid2);
      await c2.query("ROLLBACK");
      assert.equal((await grava).revisao, revAntes + 1);
    } catch (e) { await c2.query("ROLLBACK").catch(() => {}); throw e; }

    // r2, P2-2 do Astra: sem teto de 200 pacotes. Empresa com 201 pacotes vigentes: o 201º aparece por último (ordem
    // estável por ordem de exibição, nome e id), abre e grava como qualquer outro.
    const { C } = await emTx(async () => {
      const C = await empresa(c3, "Buffet Regra C sintético 201 pacotes");
      await c3.query(`INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente)
        SELECT $1::uuid, 'P' || g, 'Pacote ' || lpad(g::text, 3, '0'), g, true, true FROM generate_series(1, 201) g`, [C]);
      return { C };
    });
    const gC = await pessoa(C, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão C");
    const listaC = await naTela(c1, () => sv.consultarRegras(gC.ctx()));
    assert.equal(listaC.pacotes.length, 201, "o 201º pacote vigente aparece");
    const nomes = (await c3.query<{ id: string; nome: string }>("SELECT id::text AS id, nome FROM pacotes WHERE empresa_id = $1::uuid ORDER BY ordem_exibicao, nome, id", [C])).rows;
    assert.deepEqual(listaC.pacotes.map((p) => p.id), nomes.map((p) => p.id), "ordem estável");
    const p201 = nomes[200].id;
    assert.equal(nomes[200].nome, "Pacote 201");
    assert.equal((await naTela(c1, () => sv.consultarRegra(p201, gC.ctx()))).regra, null);
    assert.equal((await naTela(c1, () => sv.salvarRegra(envio(p201, 0), gC.ctx()))).revisao, 1);
    const listaC2 = await naTela(c1, () => sv.consultarRegras(gC.ctx()));
    assert.deepEqual(listaC2.pacotes.at(-1), { ...listaC2.pacotes.at(-1)!, id: p201, temRegra: true, revisao: 1, faixas: 2 });

    // Prova inversa da exclusão (r2): pacote arquivado mas contratado (fechamento usa o pacote) com regra populada.
    // A exclusão recusa com 409 e preserva o pacote, o cabeçalho da regra e as filhas.
    const D = await emTx(async () => {
      const D = await empresa(c3, "Buffet Regra D sintético contratado");
      const base = await comercial(c3, D);
      const cli = await cliente(c3, D, "Família sintética D", null);
      // A entrada da agenda exige a trava compartilhada da configuração (KD114), como nas rotas reais.
      await c3.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [D]);
      await fechamento(c3, D, base, cli, { data: "2027-03-10", status: "CONTRATO_ASSINADO" });
      return { id: D, pacote: base.pacote };
    });
    const gD = await pessoa(D.id, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão D");
    await naTela(c1, () => sv.salvarRegra(envio(D.pacote, 0), gD.ctx()));
    const contar = async () => (await c3.query(`SELECT
        (SELECT count(*) FROM pacotes WHERE id = $1::uuid)::int AS pacote,
        (SELECT count(*) FROM equipe_regras WHERE pacote_id = $1::uuid)::int AS regra,
        (SELECT count(*) FROM equipe_regra_funcoes WHERE empresa_id = $2::uuid)::int AS funcoes,
        (SELECT count(*) FROM equipe_regra_faixas WHERE empresa_id = $2::uuid)::int AS faixas,
        (SELECT count(*) FROM equipe_regra_faixa_funcoes WHERE empresa_id = $2::uuid)::int AS quantidades`, [D.pacote, D.id])).rows[0];
    const antesD = await contar();
    assert.deepEqual(antesD, { pacote: 1, regra: 1, funcoes: 2, faixas: 2, quantidades: 4 });
    const pacotesSv = exigirCjs(resolve(raiz, "lib/comercial/pacotes-admin.ts")) as Pacotes;
    await c3.query("UPDATE pacotes SET arquivado_em = now(), ativo = false WHERE id = $1::uuid", [D.pacote]);
    await assert.rejects(emTx(() => pacotesSv.excluirPacoteArquivadoAdmin(executor(c3), D.pacote, { empresaId: D.id, usuarioId: gD.u, requestId: randomUUID(), motivo: "Teste regra contratado" })),
      (e) => (e as { httpStatus?: number; code?: string }).httpStatus === 409 && (e as { code?: string }).code === "EM_USO" && /já foi usado em uma festa ou contrato/.test((e as Error).message));
    assert.deepEqual(await contar(), antesD, "nada apagado");

    // Exclusão de pacote arquivado com regra: a regra sai junto (é configuração do próprio pacote), nada de outra empresa muda.
    const pacotes = exigirCjs(resolve(raiz, "lib/comercial/pacotes-admin.ts")) as Pacotes;
    await c3.query("UPDATE pacotes SET arquivado_em = now(), ativo = false WHERE id = $1::uuid", [pA]);
    // r3 (P3 do Astra): 169 divergente — as quatro tabelas e a FK do pacote presentes, sem o EXCLUDE
    // kidmais169_faixas_sem_sobreposicao. O serviço da regra diz indisponível e a exclusão, pela MESMA verificação,
    // responde 409 antes da auditoria e de qualquer DELETE. Tudo numa transação desfeita no fim.
    await c3.query("BEGIN");
    try {
      await c3.query("DELETE FROM precos_pacote WHERE pacote_id = $1::uuid", [pA]);
      await c3.query("ALTER TABLE equipe_regra_faixas DROP CONSTRAINT kidmais169_faixas_sem_sobreposicao");
      const sqlsExclusao: string[] = [];
      const rastreado = { query: (sql: string, v?: unknown[]) => { sqlsExclusao.push(sql); return executor(c3).query(sql, v); } };
      assert.equal((await rastreado.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conname = 'kidmais169_regras_pacote_fk'")).rows[0].n, 1, "a FK do pacote continua");
      assert.equal(await sv.regraInstalada(executor(c3)), false, "o serviço da regra vê a 169 incompleta");
      const auditoriaAntes = (await c3.query("SELECT count(*)::int AS n FROM auditoria")).rows[0].n;
      sqlsExclusao.length = 0;
      await assert.rejects(pacotes.excluirPacoteArquivadoAdmin(rastreado, pA, { empresaId: A, usuarioId: gA.u, requestId: randomUUID(), motivo: "Teste 169 sem EXCLUDE" }),
        (e) => (e as { httpStatus?: number }).httpStatus === 409 && (e as { code?: string }).code === "EM_USO" && /regra de equipe deste banco está incompleta/.test((e as Error).message));
      assert.deepEqual(sqlsExclusao.filter((s) => /^\s*(DELETE|INSERT|UPDATE)\b/i.test(s)), [], "nem auditoria nem DELETE");
      assert.ok(sqlsExclusao.some((s) => /kidmais169_faixas_sem_sobreposicao/.test(s)), "a exclusão conferiu a proteção");
      assert.equal((await c3.query("SELECT count(*)::int AS n FROM auditoria")).rows[0].n, auditoriaAntes);
      assert.equal((await c3.query("SELECT count(*)::int AS n FROM equipe_regras WHERE pacote_id = $1::uuid", [pA])).rows[0].n, 1, "a regra fica");
      assert.equal((await c3.query("SELECT count(*)::int AS n FROM pacotes WHERE id = $1::uuid", [pA])).rows[0].n, 1, "o pacote fica");
    } finally { await c3.query("ROLLBACK"); }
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

type Calculo = { calcularEquipe(e: unknown): { ok: true; vagas: Array<{ inicio: string; fim: string; entrada: { data: string; horaInicio: string; horaFim: string } }>; ajustes: unknown[] } | { ok: false } };
type Dominio = { instanteSaoPaulo(local: string): Date; intervaloLocal(data: string, hi: string, hf: string): { inicio: Date; fim: Date } };
type Comando = { turnoReal(tx: unknown, data: string, hi: string, hf: string): Promise<{ inicio: Date; fim: Date }> };
type Casos = { CASOS_FUSO: Array<{ nome: string; data: string; horaInicio: string; horaFim: string; inicio: string; fim: string }> };

test("M02-F1c.1 r3 (P2 do Astra): a prévia converte horário repetido e inexistente igual ao comando de vaga da F1 (AT TIME ZONE)", { skip: !opt(), timeout: 300_000 }, async () => {
  const c = await conectarDescartavel({ travar: false });
  try {
    const calc = exigirCjs(resolve(raiz, "lib/equipe/regra-calculo.ts")) as Calculo;
    const dom = exigirCjs(resolve(raiz, "lib/equipe/domain.ts")) as Dominio;
    const f1 = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Comando;
    const { CASOS_FUSO } = exigirCjs(resolve(raiz, "lib/equipe/fuso-casos.fixture.ts")) as Casos;
    const tx = executor(c);
    const iso = (t: { inicio: Date; fim: Date }) => [new Date(t.inicio).toISOString(), new Date(t.fim).toISOString()];
    const semFolga = { pacoteId: "p1", funcoes: [{ chave: "monitor", rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: null }],
      faixas: [{ de: 1, ate: 100, quantidades: [{ chave: "monitor", quantidade: 1 }] }] };
    for (const caso of CASOS_FUSO) {
      // Expressão SQL da F1 (turnoReal: timestamp AT TIME ZONE 'America/Sao_Paulo') para o horário da festa.
      const festaF1 = iso(await f1.turnoReal(tx, caso.data, caso.horaInicio, caso.horaFim));
      assert.deepEqual(festaF1, [caso.inicio, caso.fim], `${caso.nome}: o banco dá os instantes do caso`);
      assert.deepEqual(iso(dom.intervaloLocal(caso.data, caso.horaInicio, caso.horaFim)), festaF1, `${caso.nome}: festa da prévia = F1`);
      const r = calc.calcularEquipe({ pacoteId: "p1", convidados: 10, data: caso.data, horaInicio: caso.horaInicio, horaFim: caso.horaFim, regra: semFolga });
      assert.ok(r.ok && r.ajustes.length === 0 && r.vagas.length === 1, caso.nome);
      const v = r.vagas[0];
      assert.deepEqual([v.inicio, v.fim], festaF1, `${caso.nome}: os dois instantes da vaga da prévia = F1`);
      // A entrada que a prévia entregaria ao comando, convertida pelo banco, dá os mesmos dois instantes.
      assert.deepEqual(iso(await f1.turnoReal(tx, v.entrada.data, v.entrada.horaInicio, v.entrada.horaFim)), [v.inicio, v.fim], `${caso.nome}: entrada pelo comando`);
    }
    // Varredura: de 15 em 15 minutos, dois dias em volta de cada mudança de horário de verão de 2008 a 2019, o conversor
    // puro e o AT TIME ZONE do banco dão o mesmo instante (inclusive nos horários repetidos e inexistentes).
    const mudancas = ["2008-10-19", "2009-02-15", "2014-10-19", "2015-02-22", "2017-10-15", "2018-02-18", "2018-11-04", "2019-02-17"];
    const linhas = (await c.query<{ local: string; instante: Date }>(`SELECT to_char(l, 'YYYY-MM-DD"T"HH24:MI:SS') AS local, (l AT TIME ZONE 'America/Sao_Paulo') AS instante
        FROM unnest($1::date[]) d, generate_series(d::timestamp - interval '1 day', d::timestamp + interval '1 day', interval '15 minutes') l`, [mudancas])).rows;
    assert.equal(linhas.length, mudancas.length * 193);
    const divergentes = linhas.filter((l) => dom.instanteSaoPaulo(l.local).getTime() !== new Date(l.instante).getTime()).map((l) => l.local);
    assert.deepEqual(divergentes, [], "conversor puro igual ao banco em todos os horários");
    // A varredura passa pelos dois tipos de horário especial (senão ela não provaria nada).
    const locais = new Set(linhas.map((l) => l.local));
    assert.ok(locais.has("2019-02-16T23:30:00") && locais.has("2018-11-04T00:30:00"));
  } finally { await encerrarDescartavel(c); }
});
