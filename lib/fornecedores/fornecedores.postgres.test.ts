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
 * Fornecedores da festa (M02-F6, 172) pelo SERVIÇO REAL no PostgreSQL DESCARTÁVEL. Roda no modelo 172 (aceite e casos
 * negativos) e no 170 (sem a 172: 503 "ainda não disponível" e nenhum SQL nas tabelas novas). Fixtures 100% sintéticas;
 * contrato formalizado gravado com session_replication_role = replica (mesmo atalho de lib/equipe/equipe.postgres.test.ts).
 * O cancelamento é o real (comandarFesta).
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
type Item = { id: string; revisao: number; item: string; situacao: string; observacao: string; valorCentavos?: number | null; fornecedor: R & { id: string } };
type DaFesta = { podeOperar: boolean; veValores: boolean; cancelada: boolean; removida: boolean; itens: Item[]; disponiveis: Array<R & { id: string }>;
  combinado?: { totalCentavos: number; semValor: number }; eventos: Array<{ tipo: string; usuario: string | null; dados: R; valores?: R | null }> };
type Servico = {
  consultarFornecedores(ctx: Ctx, f?: { busca?: string | null; incluirInativos?: boolean }): Promise<{ total: number; podeOperar: boolean; fornecedores: Array<R & { id: string; revisao: number; ativo: boolean }> }>;
  comandarFornecedor(raw: unknown, ctx: Ctx): Promise<R & { fornecedorId: string; revisao: number }>;
  consultarFornecedoresDaFesta(festaId: string, ctx: Ctx): Promise<DaFesta>;
  comandarFornecimentoDaFesta(festaId: string, raw: unknown, ctx: Ctx): Promise<R & { itemId: string; revisao: number }>;
  combinado(itens: Array<{ situacao: string; valorCentavos: number | null }>): { totalCentavos: number; semValor: number };
  MSG_NAO_DISPONIVEL: string; MSG_TELA_ANTIGA_FORNECEDOR: string; MSG_TELA_ANTIGA_FORNECIMENTO: string; MSG_FORNECEDOR_INATIVO: string;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };

const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
const TABELAS_172 = /\b(fornecedores|festa_fornecimentos|fornecedor_eventos)\b/;
/** Todos os números de uma estrutura (sigilo do valor sem procurar texto dentro de identificadores). */
const numeros = (x: unknown): number[] => typeof x === "number" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(numeros) : [];

test("M02-F6: fornecedores da festa pelo serviço real", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  let capturado: string[] | null = null;
  const conexaoDa = (c: Client) => ({ async query(sql: string, v?: unknown[]) { capturado?.push(sql); return c.query(sql, v); }, release() {} });
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => { capturado?.push(sql); return (tela.getStore() ?? c1).query(sql, v); }, connect: async () => conexaoDa(tela.getStore() ?? c1) };
  const naTela = <T>(f: () => Promise<T>) => tela.run(c1, f);
  try {
    const sv = exigirCjs(resolve(raiz, "lib/fornecedores/service.ts")) as Servico;
    const festas = exigirCjs(resolve(raiz, "lib/festas/service.ts")) as Festas;
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const tabelas172 = (await um(`SELECT count(*)::int AS n FROM unnest(ARRAY['public.fornecedores','public.festa_fornecimentos','public.fornecedor_eventos']) t WHERE to_regclass(t) IS NOT NULL`)).n;
    const com172 = tabelas172 === 3;
    assert.ok(tabelas172 === 0 || tabelas172 === 3, `banco pela metade: ${tabelas172} de 3 tabelas da 172`);
    // O runner declara o modelo: banco 170 numa execução declarada 172 (ou o contrário) falha, em vez de pular os casos.
    const declarado = process.env.KIDMAIS_POSTGRES_MODELO ?? "";
    if (/^17[02]$/.test(declarado)) assert.equal(com172, declarado === "172", `modelo declarado ${declarado} não confere com o banco`);

    // ---------------------------------------------------------------- fixtures
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
          VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@fornecedores.test`, nome, SENHA_FALSA])).rows[0].id;
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture fornecedores')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Fornecedores A sintético"), B = await empresa(c3, "Buffet Fornecedores B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const leA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta A");
    const semA = await pessoa(A, "ADMINISTRATIVO", [], "Sem capacidade A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    let dia = 0, tel = 0;
    const bases = new Map([[A, baseA], [B, baseB]]), donos = new Map([[A, gA.u], [B, gB.u]]);
    async function festaFormal(e: string) {
      const data = new Date(Date.UTC(2027, 2, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Fornecedores Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@fornecedores.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = { comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: "15:00", horarioFim: "19:00", convidados: 50,
          pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } };
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% fornecedores ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_FORNECEDORES', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("fornecedores").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { contrato, versao, festaId };
      });
    }
    const pA = await festaFormal(A), pB = await festaFormal(B);

    if (!com172) {
      // ---------------------------------------------------------------- sem a 172 (modelo 170)
      await t.test("sem a 172: 503 em toda leitura e todo comando, sem SQL nas tabelas novas", async () => {
        capturado = [];
        const chamadas: Array<() => Promise<unknown>> = [
          () => sv.consultarFornecedores(gA.ctx()),
          () => sv.comandarFornecedor({ acao: "criar", chave: randomUUID(), nome: "Doces Sintéticos", telefone: "61999990000" }, gA.ctx()),
          () => sv.consultarFornecedoresDaFesta(pA.festaId, gA.ctx()),
          () => sv.comandarFornecimentoDaFesta(pA.festaId, { acao: "vincular", chave: randomUUID(), fornecedorId: randomUUID(), item: "Bolo" }, gA.ctx()),
        ];
        for (const f of chamadas) await assert.rejects(naTela(f), erro(503, /ainda não estão disponíveis/));
        const sql = capturado; capturado = null;
        assert.ok(sql.length > 4, "o SQL foi capturado");
        assert.deepEqual(sql.filter((s) => TABELAS_172.test(s) && !/to_regclass/.test(s)), [], "só o catálogo cita as tabelas novas");
      });
      return;
    }

    // ---------------------------------------------------------------- com a 172
    const novo = (corpo: R, p = gA) => naTela(() => sv.comandarFornecedor({ acao: "criar", chave: randomUUID(), telefone: "(61) 99999-0001", ...corpo }, p.ctx()));
    const vincular_ = (festaId: string, corpo: R, p = gA) => naTela(() => sv.comandarFornecimentoDaFesta(festaId, { acao: "vincular", chave: randomUUID(), ...corpo }, p.ctx()));
    const editarItem = (festaId: string, corpo: R, p = gA) => naTela(() => sv.comandarFornecimentoDaFesta(festaId, { acao: "editar", chave: randomUUID(), ...corpo }, p.ctx()));
    const ler = (festaId: string, p = gA) => naTela(() => sv.consultarFornecedoresDaFesta(festaId, p.ctx()));
    const contasAntes = (await um("SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM financeiro_contas_pagar t")).h;

    await t.test("cadastro: cria, busca por nome, serviço e telefone, edita com revisão, inativa e reativa", async () => {
      const d = await novo({ nome: "Doces da Vó Sintética", servicos: ["Doces", "Bolo", "Doces"], email: " Vo@Doces.Test ", observacoes: "Entrega até 14h" });
      assert.equal(d.revisao, 1);
      const linha = await um("SELECT servicos, telefone, email FROM fornecedores WHERE id = $1::uuid", [d.fornecedorId]);
      assert.deepEqual(linha, { servicos: ["Doces", "Bolo"], telefone: "61999990001", email: "vo@doces.test" });
      for (const busca of ["vó", "bolo", "9999-0001", "+55 (61) 99999-0001"]) {
        const r = await naTela(() => sv.consultarFornecedores(gA.ctx(), { busca }));
        assert.ok(r.fornecedores.some((f) => f.id === d.fornecedorId), `busca "${busca}"`);
      }
      const e = await naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id: d.fornecedorId, revisao: 1, nome: "Doces da Vó", servicos: ["Doces"], telefone: "61999990001", ativo: false }, gA.ctx()));
      assert.equal(e.revisao, 2);
      await assert.rejects(naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id: d.fornecedorId, revisao: 1, nome: "Tela velha", telefone: "61999990001", ativo: true }, gA.ctx())),
        (x: Error) => x.message === sv.MSG_TELA_ANTIGA_FORNECEDOR);
      assert.ok(!(await naTela(() => sv.consultarFornecedores(gA.ctx()))).fornecedores.some((f) => f.id === d.fornecedorId), "inativo some da lista padrão");
      assert.ok((await naTela(() => sv.consultarFornecedores(gA.ctx(), { incluirInativos: true }))).fornecedores.some((f) => f.id === d.fornecedorId && !f.ativo));
      const ev = (await c3.query("SELECT tipo, dados FROM fornecedor_eventos WHERE fornecedor_id = $1::uuid ORDER BY criado_em", [d.fornecedorId])).rows;
      assert.deepEqual(ev.map((x) => x.tipo), ["FORNECEDOR_CRIADO", "FORNECEDOR_ATUALIZADO"]);
      assert.equal(ev[1].dados.antes.ativo, true); assert.equal(ev[1].dados.depois.ativo, false);
      // Reativa com a revisão atual: volta à lista padrão e registra o evento.
      const r = await naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id: d.fornecedorId, revisao: 2, nome: "Doces da Vó", servicos: ["Doces"], telefone: "61999990001", ativo: true }, gA.ctx()));
      assert.equal(r.revisao, 3);
      assert.ok((await naTela(() => sv.consultarFornecedores(gA.ctx()))).fornecedores.some((f) => f.id === d.fornecedorId && f.ativo), "reativado volta à lista padrão");
      const ev3 = (await c3.query("SELECT dados FROM fornecedor_eventos WHERE fornecedor_id = $1::uuid ORDER BY criado_em DESC LIMIT 1", [d.fornecedorId])).rows[0];
      assert.equal(ev3.dados.antes.ativo, false); assert.equal(ev3.dados.depois.ativo, true);
    });

    await t.test("entrada inválida e campo a mais recusados (sem CPF, CNPJ nem Pix)", async () => {
      await assert.rejects(novo({ nome: "Sem telefone", telefone: "123" }), /Telefone inválido/);
      await assert.rejects(novo({ nome: "E-mail ruim", email: "sem-arroba" }), /E-mail inválido/);
      await assert.rejects(novo({ nome: "Com CPF", cpf: "00000000000" }));
      await assert.rejects(novo({ nome: "" }));
    });

    await t.test("vínculo com a festa: valor só da Gestão, histórico com quem e quando, total combinado", async () => {
      const f = await novo({ nome: "Balões Sintéticos", servicos: ["Decoração"] });
      const x = await vincular_(pA.festaId, { fornecedorId: f.fornecedorId, item: "Arco de balões", valorCentavos: 35000, observacao: "Cores azul e branco" });
      const y = await vincular_(pA.festaId, { fornecedorId: f.fornecedorId, item: "Painel" }, opA);
      await assert.rejects(vincular_(pA.festaId, { fornecedorId: f.fornecedorId, item: "Com valor", valorCentavos: 100 }, opA), erro(403, /Somente a Gestão/));
      let g = await ler(pA.festaId);
      assert.equal(g.veValores, true);
      assert.deepEqual(g.itens.map((i) => [i.item, i.valorCentavos, i.situacao]), [["Arco de balões", 35000, "COMBINADO"], ["Painel", null, "COMBINADO"]]);
      assert.deepEqual(g.combinado, { totalCentavos: 35000, semValor: 1 });
      assert.ok(g.disponiveis.some((d) => d.id === f.fornecedorId));
      const o = await ler(pA.festaId, opA);
      assert.equal(o.veValores, false);
      assert.ok(o.itens.every((i) => !("valorCentavos" in i)), "operador não recebe valor");
      assert.ok(!("combinado" in o));
      assert.ok(o.eventos.every((e) => !("valores" in e)), "operador não recebe os valores do histórico");
      assert.ok(!numeros(o).includes(35000), "nenhum valor em lugar nenhum da resposta do operador");
      // Operador edita sem enviar valor: o valor fica.
      await editarItem(pA.festaId, { id: x.itemId, revisao: 1, item: "Arco de balões", situacao: "CONFIRMADO", observacao: "Cores azul e branco" }, opA);
      assert.equal((await um("SELECT valor_centavos::int AS v FROM festa_fornecimentos WHERE id = $1::uuid", [x.itemId])).v, 35000);
      await assert.rejects(editarItem(pA.festaId, { id: x.itemId, revisao: 2, item: "Arco", situacao: "CONFIRMADO", valorCentavos: 0 }, opA), erro(403));
      await assert.rejects(editarItem(pA.festaId, { id: x.itemId, revisao: 1, item: "Tela velha", situacao: "ENTREGUE" }), (e: Error) => e.message === sv.MSG_TELA_ANTIGA_FORNECIMENTO);
      await editarItem(pA.festaId, { id: x.itemId, revisao: 2, item: "Arco de balões", situacao: "ENTREGUE", valorCentavos: 38000 });
      await editarItem(pA.festaId, { id: y.itemId, revisao: 1, item: "Painel", situacao: "CANCELADO", observacao: "Família desistiu" });
      g = await ler(pA.festaId);
      assert.deepEqual(g.combinado, { totalCentavos: 38000, semValor: 0 }, "cancelado não conta");
      const tipos = g.eventos.map((e) => [e.tipo, e.usuario]);
      assert.deepEqual(tipos, [["FORNECIMENTO_CRIADO", "Gestão A"], ["FORNECIMENTO_CRIADO", "Operador A"], ["FORNECIMENTO_ATUALIZADO", "Operador A"],
        ["FORNECIMENTO_ATUALIZADO", "Gestão A"], ["FORNECIMENTO_ATUALIZADO", "Gestão A"]]);
      assert.deepEqual(g.eventos[3].valores, { antes: 35000, depois: 38000 });
      assert.equal(g.eventos[2].valores, null, "edição do operador não toca valor");
      const dados = (await c3.query("SELECT dados FROM fornecedor_eventos WHERE festa_id = $1::uuid", [pA.festaId])).rows.flatMap((r) => numeros(r.dados));
      assert.ok(!dados.includes(35000) && !dados.includes(38000), "valor nunca vai para dados");
    });

    await t.test("fornecedor inativo não entra em vínculo novo; o vínculo antigo continua visível", async () => {
      const f = await novo({ nome: "Som Sintético" });
      const x = await vincular_(pA.festaId, { fornecedorId: f.fornecedorId, item: "DJ" });
      await naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id: f.fornecedorId, revisao: 1, nome: "Som Sintético", telefone: "61999990001", ativo: false }, gA.ctx()));
      await assert.rejects(vincular_(pA.festaId, { fornecedorId: f.fornecedorId, item: "Som" }), (e: Error) => e.message === sv.MSG_FORNECEDOR_INATIVO);
      const g = await ler(pA.festaId);
      assert.equal(g.itens.find((i) => i.id === x.itemId)?.fornecedor.ativo, false);
      assert.ok(!g.disponiveis.some((d) => d.id === f.fornecedorId));
    });

    await t.test("isolamento: id de outra empresa responde igual a inexistente; banco recusa festa de outra empresa", async () => {
      const fB = await novo({ nome: "Fornecedor B" }, gB);
      const fA = await novo({ nome: "Fornecedor A" });
      const xA = await vincular_(pA.festaId, { fornecedorId: fA.fornecedorId, item: "Item A" });
      const inexistente = randomUUID();
      for (const id of [fB.fornecedorId, inexistente]) {
        await assert.rejects(vincular_(pA.festaId, { fornecedorId: id, item: "X" }), erro(404, /^Fornecedor não encontrado\.$/));
        await assert.rejects(naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id, revisao: 1, nome: "X", telefone: "61999990001", ativo: true }, gA.ctx())), erro(404, /^Fornecedor não encontrado\.$/));
      }
      for (const id of [pB.festaId, inexistente]) {
        await assert.rejects(ler(id), erro(404, /^Festa não encontrada\.$/));
        await assert.rejects(vincular_(id, { fornecedorId: fA.fornecedorId, item: "X" }), erro(404, /^Festa não encontrada\.$/));
      }
      await assert.rejects(editarItem(pB.festaId, { id: xA.itemId, revisao: 1, item: "X", situacao: "ENTREGUE" }, gB), erro(404));
      await assert.rejects(editarItem(pA.festaId, { id: xA.itemId, revisao: 1, item: "X", situacao: "ENTREGUE" }, gB), erro(404, /^Festa não encontrada\.$/));
      assert.ok(!(await naTela(() => sv.consultarFornecedores(gB.ctx()))).fornecedores.some((f) => f.id === fA.fornecedorId));
      // Banco: festa de B com fornecedor de A (FK composta) e festa de B na linha de A (gatilho) recusam com 23503.
      await assert.rejects(c3.query(`INSERT INTO festa_fornecimentos (empresa_id, festa_id, fornecedor_id, item, criado_por) VALUES ($1, $2, $3, 'X', $4)`, [A, pB.festaId, fA.fornecedorId, gA.u]),
        (e: { code?: string }) => e.code === "23503");
      await assert.rejects(c3.query(`INSERT INTO festa_fornecimentos (empresa_id, festa_id, fornecedor_id, item, criado_por) VALUES ($1, $2, $3, 'X', $4)`, [B, pB.festaId, fA.fornecedorId, gB.u]),
        (e: { code?: string }) => e.code === "23503");
    });

    await t.test("capacidades: consulta lê sem operar; sem capacidade recusa", async () => {
      const l = await ler(pA.festaId, leA);
      assert.equal(l.podeOperar, false);
      assert.deepEqual(l.disponiveis, [], "quem só consulta não recebe a lista para vincular");
      await assert.rejects(novo({ nome: "Consulta tenta" }, leA), erro(403, /FESTA_OPERAR/));
      await assert.rejects(ler(pA.festaId, semA), erro(403, /FESTA_CONSULTAR/));
      await assert.rejects(naTela(() => sv.consultarFornecedores(semA.ctx())), erro(403));
    });

    await t.test("repetição: mesma chave devolve o mesmo resultado sem duplicar; outro comando com a chave recusa", async () => {
      const f = await novo({ nome: "Fotos Sintéticas" });
      const chave = randomUUID();
      const corpo = { acao: "vincular", chave, fornecedorId: f.fornecedorId, item: "Fotos" };
      const r1 = await naTela(() => sv.comandarFornecimentoDaFesta(pA.festaId, corpo, gA.ctx()));
      const r2 = await naTela(() => sv.comandarFornecimentoDaFesta(pA.festaId, corpo, gA.ctx()));
      assert.deepEqual(r2, r1);
      assert.equal((await um("SELECT count(*)::int AS n FROM festa_fornecimentos WHERE fornecedor_id = $1::uuid", [f.fornecedorId])).n, 1);
      await assert.rejects(naTela(() => sv.comandarFornecimentoDaFesta(pA.festaId, { ...corpo, item: "Outro" }, gA.ctx())), /Chave já utilizada/);
      await assert.rejects(naTela(() => sv.comandarFornecimentoDaFesta(pA.festaId, corpo, opA.ctx())), /Chave já utilizada/, "outro usuário");
      const cadastro = { acao: "criar", chave: randomUUID(), nome: "Repetido Sintético", telefone: "61999990002" };
      const a1 = await naTela(() => sv.comandarFornecedor(cadastro, gA.ctx()));
      assert.deepEqual(await naTela(() => sv.comandarFornecedor(cadastro, gA.ctx())), a1);
      assert.equal((await um("SELECT count(*)::int AS n FROM fornecedores WHERE empresa_id = $1::uuid AND nome = 'Repetido Sintético'", [A])).n, 1);
    });

    await t.test("festa removida ou contratação cancelada: só consulta", async () => {
      const f = await novo({ nome: "Bolo Sintético" });
      const pC = await festaFormal(A), pR = await festaFormal(A);
      const x = await vincular_(pC.festaId, { fornecedorId: f.fornecedorId, item: "Bolo", valorCentavos: 20000 });
      await naTela(() => festas.comandarFesta(pC.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: 1, versaoId: pC.versao, motivo: "Família desistiu (sintético)" }, gA.ctx()));
      const c = await ler(pC.festaId);
      assert.deepEqual([c.cancelada, c.podeOperar, c.itens.length, c.disponiveis.length], [true, false, 1, 0]);
      await assert.rejects(editarItem(pC.festaId, { id: x.itemId, revisao: 1, item: "Bolo", situacao: "CANCELADO" }), /somente para consulta/);
      await assert.rejects(vincular_(pC.festaId, { fornecedorId: f.fornecedorId, item: "Outro" }), /somente para consulta/);
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE festas SET invalidada_em = now(), invalidada_por = $2::uuid, motivo_invalidacao = 'Removida (sintético)' WHERE id = $1::uuid", [pR.festaId, gA.u]);
      });
      const r = await ler(pR.festaId);
      assert.deepEqual([r.removida, r.podeOperar], [true, false]);
      await assert.rejects(vincular_(pR.festaId, { fornecedorId: f.fornecedorId, item: "Bolo" }), /removida/);
    });

    await t.test("cadastro no máximo do schema com texto multibyte: cria e depois inativa (histórico cabe)", async () => {
      const servicos = Array.from({ length: 12 }, (_, i) => String.fromCharCode(0x4e00 + i) + "語".repeat(59));
      const corpo = { nome: "語".repeat(120), servicos, telefone: "61999990002", email: "grande@fornecedores.test", observacoes: "語".repeat(500) };
      const f = await novo(corpo, gB);
      const e = await naTela(() => sv.comandarFornecedor({ acao: "editar", chave: randomUUID(), id: f.fornecedorId, revisao: 1, ...corpo, ativo: false }, gB.ctx()));
      assert.equal(e.revisao, 2);
      const t2 = (await um("SELECT octet_length(dados::text) AS n FROM fornecedor_eventos WHERE fornecedor_id = $1::uuid AND tipo = 'FORNECEDOR_ATUALIZADO'", [f.fornecedorId])).n;
      assert.ok(t2 > 8000 && t2 <= 32000, `evento de ${t2} bytes cabe no limite`);
    });

    await t.test("busca literal: A_B não acha AXB; \"Bolo 2\" não procura no telefone", async () => {
      const ab = await novo({ nome: "A_B Sintético", telefone: "61922220000" }, gB), axb = await novo({ nome: "AXB Sintético", telefone: "61922220001" }, gB);
      const r = await naTela(() => sv.consultarFornecedores(gB.ctx(), { busca: "A_B" }));
      assert.ok(r.fornecedores.some((f) => f.id === ab.fornecedorId) && !r.fornecedores.some((f) => f.id === axb.fornecedorId));
      const b2 = await naTela(() => sv.consultarFornecedores(gB.ctx(), { busca: "Bolo 2" }));
      assert.ok(!b2.fornecedores.some((f) => f.id === ab.fornecedorId || f.id === axb.fornecedorId), "telefone com 2 não entra");
    });

    await t.test("muitos ativos: a festa avisa que há mais e a busca acha e vincula o que ficou fora da lista", async () => {
      await c3.query(`INSERT INTO fornecedores (empresa_id, nome, telefone, criado_por) SELECT $1::uuid, 'Lote ' || lpad(g::text, 4, '0'), '61988880000', $2::uuid
        FROM generate_series(1, 501) g`, [B, gB.u]);
      const ultimo = await novo({ nome: "Zz Último Sintético", telefone: "61933330000" }, gB);
      const g = await ler(pB.festaId, gB) as DaFesta & { disponiveisMais?: boolean };
      assert.equal(g.disponiveis.length, 500);
      assert.equal(g.disponiveisMais, true);
      assert.ok(!g.disponiveis.some((d) => d.id === ultimo.fornecedorId), "ficou fora da lista da festa");
      const lista = await naTela(() => sv.consultarFornecedores(gB.ctx())) as { total: number; mais?: boolean };
      assert.equal(lista.total, 200); assert.equal(lista.mais, true);
      const achou = await naTela(() => sv.consultarFornecedores(gB.ctx(), { busca: "Zz Último" }));
      assert.deepEqual(achou.fornecedores.map((f) => f.id), [ultimo.fornecedorId]);
      const x = await vincular_(pB.festaId, { fornecedorId: ultimo.fornecedorId, item: "Som" }, gB);
      // Banco: o evento do item tem de apontar para o mesmo fornecedor do item.
      const outro = (await um("SELECT id::text AS id FROM fornecedores WHERE empresa_id = $1::uuid AND nome = 'Lote 0001'", [B])).id;
      await assert.rejects(c3.query(`INSERT INTO fornecedor_eventos (empresa_id, festa_id, fornecimento_id, fornecedor_id, tipo, usuario_id)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'FORNECIMENTO_ATUALIZADO', $5::uuid)`, [B, pB.festaId, x.itemId, outro, gB.u]), { code: "23503" });
    });

    await t.test("nenhuma conta a pagar criada ou alterada", async () => {
      assert.equal((await um("SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM financeiro_contas_pagar t")).h, contasAntes);
    });

    await t.test("total combinado: soma só o vigente com valor", () => {
      assert.deepEqual(sv.combinado([{ situacao: "COMBINADO", valorCentavos: 100 }, { situacao: "CANCELADO", valorCentavos: 900 }, { situacao: "ENTREGUE", valorCentavos: null }]),
        { totalCentavos: 100, semValor: 1 });
    });
  } finally {
    delete global.__kidmaisPgPool;
    for (const c of [c1, c3]) await encerrarDescartavel(c);
  }
});
