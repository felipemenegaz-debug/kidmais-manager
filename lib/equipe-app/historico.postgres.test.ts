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
process.env.EQUIPE_APP_ENABLED = "true";
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${"x".repeat(24)}`;


type R = Record<string, unknown>;
type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type Nota = { nota: number | null; festas: number; fatos: { cumpridas: number; faltas: number; cancelamentos: number; emCimaDaHora: number; contestadas: number } };
type Item = { id: string; situacao: string; pontos: number | null; pontosDoBuffet: number | null; revisao: number; registro: null | { seu: boolean; avisadoEm: string | null; observacao: string | null; contestacao: string | null; resposta: string | null; contestado: boolean }; podeRegistrar: string[]; podeContestar: boolean };
type Ficha = { disponivel: boolean; podeOperar: boolean; usaOApp: boolean; nota: Nota; escalas: Item[]; mais: number };
type App = { disponivel: boolean; buffets: { buffet: string; nota: Nota; notaDoBuffet: Nota; escalas: Item[] }[] };
type Hist = { consultarHistorico(id: string, ctx: Ctx): Promise<Ficha>; comandarHistorico(id: string, raw: unknown, ctx: Ctx): Promise<Ficha>; consultarHistoricoDoApp(t: string | null): Promise<App>; comandarHistoricoDoApp(raw: unknown, t: string | null): Promise<App>;
  consultarNotas(ctx: Ctx): Promise<{ disponivel: boolean; buffet: Nota; pessoas: { id: string; nota: number }[]; esperandoResposta: string[] }> };
type Conta = { entrarNoApp(raw: unknown, token: string | null): Promise<{ sessao: null | { token: string } }> };
type Painel = { comandarAcessoAoApp(id: string, raw: unknown, ctx: Ctx): Promise<R & { segredo?: string }> };
const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
const H = 3_600_000, D = 24 * H;
let seq = Number(BigInt("0x" + randomBytes(5).toString("hex")) % 100_000_000n);
function cpf() {
  const d = String(100_000_000 + ++seq).slice(0, 9).split("").map(Number);
  for (const n of [9, 10]) { const s = d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0); d.push(((s * 10) % 11) % 10); }
  return d.join("");
}

/**
 * Histórico e nota (M02-F5b, fatia 2) pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL. No modelo 178 (sem a 180) prova indisponível sem
 * erro de SQL. Uma festa sintética por buffet, com vagas em horários passados e futuros gravadas direto no banco.
 */
test("M02-F5b: histórico, registro, contestação e nota pelos serviços reais", { skip: !opt(), timeout: 300_000 }, async () => {
  const c1 = await conectarDescartavel(), c2 = await conectarDescartavel({ travar: false }), c3 = await conectarDescartavel({ travar: false });
  const tela = new AsyncLocalStorage<Client>();
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v),
    connect: async () => { const c = tela.getStore() ?? c1; return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }; } };
  try {
    const usar = <T>(f: string) => exigirCjs(resolve(raiz, f)) as T;
    const h = usar<Hist>("lib/equipe-app/historico.ts"), conta = usar<Conta>("lib/equipe-app/conta.ts"), painel = usar<Painel>("lib/equipe-app/painel.ts");
    const { versaoVigente } = usar<{ versaoVigente(d: string): { versao: string } }>("lib/cadastro/documentos-legais.ts"), { TERMOS_APP_VERSAO } = usar<{ TERMOS_APP_VERSAO: string }>("lib/equipe-app/textos.ts");
    const emTx = porTransacao(c3), um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@aplicativo.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture aplicativo')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => { const A = await empresa(c3, "Buffet Histórico A " + cod("a")), B = await empresa(c3, "Buffet Histórico B " + cod("b")); return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) }; });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A"), verA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta A"), gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    let dia = 0, tel = 0;
    const bases = new Map<string, Awaited<ReturnType<typeof comercial>>>([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.now() + (60 + ++dia) * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Aplicativo Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@aplicativo.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, "15:00", "19:00");
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% aplicativo ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("aplicativo").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data, empresa: e };
      });
    }
    const prestador = async (e: string, nome: string) => (await um("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, funcoes, criado_por) VALUES ($1, 'PESSOA', $2, '61988887777', '{Monitor}', $3) RETURNING id::text AS id", [e, nome, donos.get(e)])).id as string;
    const ana = await prestador(A, "Ana Sintética"), bia = await prestador(A, "Bia Sintética"), anaB = await prestador(B, "Ana no B");
    if (!(await um("SELECT to_regclass('public.equipe_escala_fatos') IS NOT NULL AS ok")).ok) {
      assert.deepEqual([await h.consultarHistorico(ana, gA.ctx()), await h.consultarNotas(gA.ctx())], [{ disponivel: false }, { disponivel: false }]);
      await assert.rejects(h.comandarHistorico(ana, { acao: "retirar", escalaId: randomUUID(), revisao: 1 }, gA.ctx()), erro(503));
      return;
    }
    const fA = await festaFormal(A), fB = await festaFormal(B), fC = await festaFormal(A);
    // Turno a partir de agora, em ms; `saiu`: quando saiu da escala. A pessoa entrou 30 dias antes do turno.
    const escala = async (p: string, f: typeof fA, inicio: number, saiu: number | null = null) => emTx(async () => {
      const u = await um("SELECT estabelecimento_id AS e, salao_id AS s FROM fechamentos WHERE id=$1", [f.f]);
      const v = (await um(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, ref_inicio, ref_fim, ref_estabelecimento_id, ref_salao_id, criado_por)
        VALUES ($1, $2, 'Monitor', $3, $4, $5, $6, '15:00', '19:00', $7, $8, $9) RETURNING id`, [f.empresa, f.festaId, new Date(Date.now() + inicio), new Date(Date.now() + inicio + 5 * H), f.versao, f.data, u.e, u.s, donos.get(f.empresa)])).id;
      return (await um(`INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, inicio_vigencia, fim_vigencia, motivo_fim, criada_por, encerrada_por) VALUES ($1, $2, $3, $4, $5::timestamptz, CASE WHEN $5::timestamptz IS NOT NULL THEN 'Troca' END, $6::uuid, CASE WHEN $5::timestamptz IS NOT NULL THEN $6::uuid END) RETURNING id::text AS id`,
        [f.empresa, v, p, new Date(Date.now() + Math.min(inicio, 0) - 30 * D), saiu === null ? null : new Date(Date.now() + saiu), donos.get(f.empresa)])).id as string;
    });
    const local = (ms: number) => new Date(Date.now() + ms - 3 * H).toISOString().slice(0, 16);
    const desde = (ms: number) => c3.query("UPDATE equipe_historico_inicio SET desde = clock_timestamp() + $1 * interval '1 millisecond'", [ms]);
    const item = (r: { escalas: Item[] }, id: string) => r.escalas.find((x) => x.id === id)!;
    const cmd = (raw: R, p = ana, g = gA) => h.comandarHistorico(p, raw, g.ctx());

    // Escala de antes do registro aparece e não conta; daqui para a frente, sem registro conta 3 dias depois.
    const velha = await escala(ana, fA, -20 * D); await desde(-15 * D);
    const boas: string[] = []; for (const d of [-14, -12, -10, -8]) boas.push(await escala(ana, fA, d * D));
    const recente = await escala(ana, fA, -2 * D), marcada = await escala(ana, fA, 5 * D), saiu = await escala(ana, fA, 4 * D, -H), cancelada = await escala(ana, fC, -9 * D);
    await emTx(async () => { await travaAgendaFixture(c3, A); await c3.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1", [fC.contrato]); });
    let r = await h.consultarHistorico(ana, gA.ctx());
    const situacoes = (x: Ficha) => [velha, boas[0], recente, marcada, saiu, cancelada].map((id) => item(x, id)?.situacao);
    assert.deepEqual(situacoes(r), ["SEM_REGISTRO", "CUMPRIU", "AGUARDANDO", undefined, "SAIU", "FESTA_CANCELADA"]);
    assert.deepEqual([r.nota.nota, r.nota.festas, r.usaOApp, r.podeOperar], [null, 4, false, true]);
    assert.deepEqual([item(r, velha).podeRegistrar, item(r, cancelada).podeRegistrar, item(r, saiu).podeRegistrar], [[], [], ["DESISTIU", "DISPENSADO_PELO_BUFFET", "MOTIVO_ACEITO"]]);

    // Registro do buffet: permissões, empresa, revisão e horários.
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, ana, verA), erro(403));
    assert.equal((await h.consultarHistorico(ana, verA.ctx())).podeOperar, false);
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, ana, gB), erro(404));
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, bia), erro(404));
    await assert.rejects(h.consultarHistorico(ana, gB.ctx()), erro(404));
    await assert.rejects(cmd({ acao: "registrar", escalaId: velha, revisao: 0, tipo: "FALTA_SEM_AVISO" }), erro(409, /não vale para esta festa/));
    await assert.rejects(cmd({ acao: "registrar", escalaId: marcada, revisao: 0, tipo: "DESISTIU", avisadoEm: local(-H) }), erro(409));
    for (const [avisadoEm, re] of [[undefined, /dia e a hora/], ["2026-02-30T10:00", /dia e a hora/], [local(2 * H), /depois de agora/], [local(-60 * D), /antes de a pessoa entrar/]] as const)
      await assert.rejects(cmd({ acao: "registrar", escalaId: saiu, revisao: 0, tipo: "DESISTIU", avisadoEm }), erro(400, re));
    r = await cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" });
    assert.deepEqual([r.nota.nota, item(r, recente).revisao, item(r, recente).registro!.seu], [5, 1, true]);
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "FALTA_SEM_AVISO" }), erro(409, /mudou/));
    r = await cmd({ acao: "registrar", escalaId: saiu, revisao: 0, tipo: "DESISTIU", avisadoEm: local(-H), texto: "  Avisou por telefone " });
    assert.deepEqual([item(r, saiu).pontos, item(r, saiu).pontosDoBuffet, item(r, saiu).registro!.observacao, r.nota.nota], [3, null, "Avisou por telefone", 4.7]);
    // A vaga remarcada depois não muda a antecedência já registrada.
    await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '20 days', fim = fim + interval '20 days' WHERE id = (SELECT vaga_id FROM festa_designacoes WHERE id = $1)", [saiu]);
    assert.equal(item(await h.consultarHistorico(ana, gA.ctx()), saiu).pontos, 3);

    // A pessoa entra pelo link do buffet A e vê só ele; a escala do buffet B não aparece nem pode ser comandada.
    const naB = await escala(anaB, fB, -10 * D), documento = cpf();
    const entrar = async (p: string, g: typeof gA, token: string | null, acao: R) => (await conta.entrarNoApp({ ...acao, segredo: (await painel.comandarAcessoAoApp(p, { acao: "emitir" }, g.ctx())).segredo }, token)).sessao!.token;
    const token = await entrar(ana, gA, null, { acao: "cadastrar", nome: "Ana Souza Sintética", cpf: documento, email: "ana@historico.test", telefone: "61988887777", nascimento: "1995-03-10", endereco: { cep: "70000000", logradouro: "Rua Sintética", numero: "1", complemento: "", bairro: "Centro", cidade: "Brasília", uf: "DF" }, aceite: true, termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao });
    const doApp = async () => h.consultarHistoricoDoApp(token), app = (raw: R) => h.comandarHistoricoDoApp(raw, token);
    let m = await doApp();
    assert.deepEqual([m.buffets.length, m.buffets[0].nota.nota, item(m.buffets[0], saiu).registro!.seu, item(m.buffets[0], saiu).podeContestar, item(m.buffets[0], naB)], [1, 4.7, false, true, undefined]);
    await assert.rejects(app({ acao: "registrar", escalaId: naB, revisao: 0, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-H) }), erro(404));
    await assert.rejects(h.consultarHistoricoDoApp(null), erro(401));
    for (const tipo of ["CUMPRIU", "FALTA_SEM_AVISO", "MOTIVO_ACEITO"]) await assert.rejects(app({ acao: "registrar", escalaId: boas[0], revisao: 0, tipo }), erro(409), tipo);
    await assert.rejects(app({ acao: "retirar", escalaId: saiu, revisao: 1 }), erro(403));

    // Contestação: sai da nota até a resposta; mantida, volta; corrigida, vale o novo e pode ser contestada de novo.
    await assert.rejects(app({ acao: "contestar", escalaId: saiu, revisao: 1, texto: " x " }), erro(400));
    m = await app({ acao: "contestar", escalaId: saiu, revisao: 1, texto: "Foi o buffet que me tirou" });
    assert.deepEqual([m.buffets[0].nota.nota, m.buffets[0].nota.fatos.contestadas, item(m.buffets[0], saiu).pontos], [5, 1, null]);
    assert.deepEqual((await h.consultarNotas(gA.ctx())).esperandoResposta, [ana]);
    await assert.rejects(app({ acao: "contestar", escalaId: saiu, revisao: 2, texto: "De novo" }), erro(409, /já foi contestado/));
    r = await cmd({ acao: "manter", escalaId: saiu, revisao: 2, texto: "Temos a mensagem do dia" });
    assert.deepEqual([r.nota.nota, item(r, saiu).registro!.resposta, r.usaOApp], [4.7, "Temos a mensagem do dia", true]);
    await assert.rejects(cmd({ acao: "manter", escalaId: saiu, revisao: 3, texto: "De novo" }), erro(409));
    r = await cmd({ acao: "registrar", escalaId: saiu, revisao: 3, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-H) });
    assert.deepEqual([r.nota.nota, item(r, saiu).pontosDoBuffet, item(r, saiu).registro!.contestacao], [5, 3, null]);
    assert.equal((await doApp()).buffets[0].notaDoBuffet.nota, 4.7);

    // Dispensa registrada pela pessoa: vale na nota do buffet, ele contesta, e ela retira.
    m = await app({ acao: "registrar", escalaId: boas[3], revisao: 0, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-8 * D + H) });
    assert.deepEqual([item(m.buffets[0], boas[3]).pontosDoBuffet, item(m.buffets[0], boas[3]).pontos], [0, null]);
    await assert.rejects(cmd({ acao: "registrar", escalaId: boas[3], revisao: 1, tipo: "CUMPRIU" }), erro(409, /conteste/));
    r = await cmd({ acao: "contestar", escalaId: boas[3], revisao: 1, texto: "Trabalhou até o fim" });
    assert.equal(item(r, boas[3]).pontosDoBuffet, null);
    m = await app({ acao: "retirar", escalaId: boas[3], revisao: 2 });
    assert.deepEqual([item(m.buffets[0], boas[3]).situacao, item(m.buffets[0], boas[3]).registro, item(m.buffets[0], boas[3]).revisao], ["CUMPRIU", null, 3]);
    r = await cmd({ acao: "registrar", escalaId: boas[3], revisao: 3, tipo: "FALTA_SEM_AVISO" });
    assert.deepEqual([item(r, boas[3]).pontos, r.nota.nota], [0, 4]);
    assert.deepEqual((await c3.query("SELECT acao, lado, revisao FROM equipe_escala_fato_eventos WHERE designacao_id=$1 ORDER BY revisao", [boas[3]])).rows.map((x) => Object.values(x).join(":")), ["REGISTRADO:PESSOA:1", "CONTESTADO:BUFFET:2", "RETIRADO:PESSOA:3", "REGISTRADO:BUFFET:4"]);

    // Festa remarcada sem rever a escala: não conta sozinha nem aceita registro.
    const revisar = await escala(bia, { ...fA, data: "2020-01-01" }, -10 * D);
    r = await h.consultarHistorico(bia, gA.ctx());
    assert.deepEqual([item(r, revisar).situacao, item(r, revisar).pontos, item(r, revisar).podeRegistrar], ["EM_REVISAO", null, []]);
    await assert.rejects(cmd({ acao: "registrar", escalaId: revisar, revisao: 0, tipo: "CUMPRIU" }, bia), erro(409, /em revisão/));

    // Duas telas ao mesmo tempo: a segunda espera a trava e recebe "mudou".
    const pid = (await um("SELECT pg_backend_pid() AS n")).n;
    await c3.query("BEGIN"); await c3.query("SELECT 1 FROM festa_designacoes WHERE id=$1 FOR UPDATE", [boas[0]]);
    const duas = [c1, c2].map((c, k) => tela.run(c, () => cmd({ acao: "registrar", escalaId: boas[0], revisao: 0, tipo: k ? "FALTA_SEM_AVISO" : "CUMPRIU" })).then(() => "ok", (e: Error) => e.message));
    for (let k = 0; ; k += 1) { if (Number((await um("SELECT count(*) AS n FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0 AND datname=current_database()")).n) === 2) break; assert.ok(k < 200, "as duas telas não chegaram à trava de " + pid); await new Promise((ok) => setTimeout(ok, 50)); }
    await c3.query("COMMIT");
    const fim = (await Promise.all(duas)).sort();
    assert.equal(fim.filter((x) => x === "ok").length, 1); assert.match(fim.find((x) => x !== "ok")!, /mudou enquanto a tela/);

    // Encerrado o acesso pelo buffet, o histórico do aplicativo fecha junto.
    await painel.comandarAcessoAoApp(ana, { acao: "encerrar" }, gA.ctx());
    await assert.rejects(doApp(), erro(401));
  } finally {
    await c3.query("ROLLBACK").catch(() => undefined);
    for (const c of [c3, c2, c1]) await encerrarDescartavel(c);
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
  }
});
