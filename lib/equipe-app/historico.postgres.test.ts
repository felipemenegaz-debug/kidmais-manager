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
type Nota = { nota: number | null; festas: number; escalas: number; fatos: { cumpridas: number; faltas: number; cancelamentos: number; emCimaDaHora: number; contestadas: number } };
type Item = { id: string; inicio: string; situacao: string; foraDaNota: string | null; versoes: { acao: string; tipo: string; texto: string | null }[]; pontos: number | null; pontosDoBuffet: number | null; revisao: number; registro: null | { seu: boolean; avisadoEm: string | null; observacao: string | null; contestacao: string | null; resposta: string | null; contestado: boolean }; podeRegistrar: string[]; podeContestar: boolean };
type Ficha = { disponivel: boolean; podeOperar: boolean; usaOApp: boolean; nota: Nota; escalas: Item[]; mais: number };
type App = { disponivel: boolean; buffets: { buffet: string; nota: Nota; notaDoBuffet: Nota; escalas: Item[] }[] };
type Hist = { consultarHistorico(id: string, ctx: Ctx, paginas?: number): Promise<Ficha>; comandarHistorico(id: string, raw: unknown, ctx: Ctx): Promise<Ficha>; consultarHistoricoDoApp(t: string | null): Promise<App>; comandarHistoricoDoApp(raw: unknown, t: string | null): Promise<App>;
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
  // Roda uma vez, logo depois da primeira leitura das escalas: outra pessoa mexendo no meio de uma consulta.
  let noMeio: null | (() => Promise<unknown>) = null;
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v),
    connect: async () => { const c = tela.getStore() ?? c1; return { query: async (sql: string, v?: unknown[]) => { const q = await c.query(sql, v); if (noMeio && c === c1 && sql.includes("CROSS JOIN equipe_historico_inicio")) { const f = noMeio; noMeio = null; await f(); } return q; }, release() {} }; } };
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
    const documento = cpf();
    const entrar = async (p: string, g: typeof gA, token: string | null, acao: R) => (await conta.entrarNoApp({ ...acao, segredo: (await painel.comandarAcessoAoApp(p, { acao: "emitir" }, g.ctx())).segredo }, token)).sessao?.token ?? token!;
    const token = await entrar(ana, gA, null, { acao: "cadastrar", nome: "Ana Souza Sintética", cpf: documento, email: "ana@historico.test", telefone: "61988887777", nascimento: "1995-03-10", endereco: { cep: "70000000", logradouro: "Rua Sintética", numero: "1", complemento: "", bairro: "Centro", cidade: "Brasília", uf: "DF" }, aceite: true, termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao });
    if (!(await um("SELECT to_regclass('public.equipe_escala_fatos') IS NOT NULL AS ok")).ok) {
      assert.deepEqual([await h.consultarHistorico(ana, gA.ctx()), await h.consultarNotas(gA.ctx())], [{ disponivel: false }, { disponivel: false }]);
      await assert.rejects(h.comandarHistorico(ana, { acao: "retirar", escalaId: randomUUID(), revisao: 1 }, gA.ctx()), erro(503));
      const { consultarApp } = usar<{ consultarApp(t: string): Promise<{ dados: R }> }>("lib/equipe-app/leitura.ts");
      assert.equal((await consultarApp(token)).dados.comHistorico, false);
      assert.deepEqual(await h.consultarHistoricoDoApp(token), { disponivel: false });
      await assert.rejects(h.comandarHistoricoDoApp({ acao: "retirar", escalaId: randomUUID(), revisao: 1 }, token), erro(503));
      return;
    }
    const fA = await festaFormal(A), fB = await festaFormal(B), fC = await festaFormal(A);
    const turnos = new Map<string, string>(), comTurno = (raw: R): R => raw.acao === "registrar" ? { turno: turnos.get(raw.escalaId as string), ...raw } : raw;
    // Turno a partir de agora, em ms; `saiu`: quando saiu da escala. A pessoa entrou 30 dias antes do turno.
    const escala = async (p: string, f: typeof fA, inicio: number, saiu: number | null = null, entrou = Math.min(inicio, 0) - 30 * D) => emTx(async () => {
      const comeca = new Date(Math.floor((Date.now() + inicio) / 60_000) * 60_000); // minuto cheio, como a 182 exige
      const u = await um("SELECT estabelecimento_id AS e, salao_id AS s FROM fechamentos WHERE id=$1", [f.f]);
      const v = (await um(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, ref_inicio, ref_fim, ref_estabelecimento_id, ref_salao_id, criado_por)
        VALUES ($1, $2, 'Monitor', $3, $4, $5, $6, '15:00', '19:00', $7, $8, $9) RETURNING id`, [f.empresa, f.festaId, comeca, new Date(comeca.getTime() + 5 * H), f.versao, f.data, u.e, u.s, donos.get(f.empresa)])).id;
      const d = (await um(`INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, inicio_vigencia, fim_vigencia, motivo_fim, criada_por, encerrada_por) VALUES ($1, $2, $3, $4, $5::timestamptz, CASE WHEN $5::timestamptz IS NOT NULL THEN 'Troca' END, $6::uuid, CASE WHEN $5::timestamptz IS NOT NULL THEN $6::uuid END) RETURNING id::text AS id`,
        [f.empresa, v, p, new Date(Date.now() + entrou), saiu === null ? null : new Date(Date.now() + saiu), donos.get(f.empresa)])).id as string;
      turnos.set(d, [comeca.getTime(), comeca.getTime() + 5 * H].map((x) => new Date(x - 3 * H).toISOString().slice(0, 16)).join("|"));
      return d;
    });
    const local = (ms: number) => new Date(Date.now() + ms - 3 * H).toISOString().slice(0, 16);
    const desde = (ms: number) => c3.query("UPDATE equipe_historico_inicio SET desde = clock_timestamp() + $1 * interval '1 millisecond'", [ms]);
    const item = (r: { escalas: Item[] }, id: string) => r.escalas.find((x) => x.id === id)!;
    const cmd = (raw: R, p = ana, g = gA) => h.comandarHistorico(p, comTurno(raw), g.ctx());

    // Escala de antes do registro aparece e não conta; daqui para a frente, sem registro conta 3 dias depois.
    const velha = await escala(ana, fA, -20 * D); await desde(-15 * D);
    const boas: string[] = []; for (const d of [-14, -12, -10, -8]) boas.push(await escala(ana, await festaFormal(A), d * D));
    const recente = await escala(ana, await festaFormal(A), -2 * D), marcada = await escala(ana, fA, 5 * D), saiu = await escala(ana, await festaFormal(A), -4 * D, -6 * D - H), cancelada = await escala(ana, fC, -9 * D);
    await emTx(async () => { await travaAgendaFixture(c3, A); await c3.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1", [fC.contrato]); });
    let r = await h.consultarHistorico(ana, gA.ctx());
    const situacoes = (x: Ficha) => [velha, boas[0], recente, marcada, saiu, cancelada].map((id) => item(x, id)?.situacao);
    assert.deepEqual(situacoes(r), ["SEM_REGISTRO", "CUMPRIU", "AGUARDANDO", undefined, "SAIU", "FESTA_CANCELADA"]);
    assert.deepEqual([r.nota.nota, r.nota.festas, r.usaOApp, r.podeOperar], [null, 4, true, true]);
    assert.equal((await h.consultarHistorico(bia, gA.ctx())).usaOApp, false);
    assert.deepEqual([item(r, velha).podeRegistrar, item(r, cancelada).podeRegistrar, item(r, saiu).podeRegistrar], [[], [], ["DESISTIU", "DISPENSADO_PELO_BUFFET", "MOTIVO_ACEITO"]]);

    // Registro do buffet: permissões, empresa, revisão e horários.
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, ana, verA), erro(403));
    assert.equal((await h.consultarHistorico(ana, verA.ctx())).podeOperar, false);
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, ana, gB), erro(404));
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" }, bia), erro(404));
    await assert.rejects(h.consultarHistorico(ana, gB.ctx()), erro(404));
    await assert.rejects(cmd({ acao: "registrar", escalaId: velha, revisao: 0, tipo: "FALTA_SEM_AVISO" }), erro(409, /não vale para esta festa/));
    await assert.rejects(cmd({ acao: "registrar", escalaId: marcada, revisao: 0, tipo: "DESISTIU", avisadoEm: local(-H) }), erro(409));
    for (const [avisadoEm, re] of [[undefined, /dia e a hora/], ["2026-02-30T10:00", /dia e a hora/], [local(2 * H), /depois de agora/], [local(-60 * D), /antes de a pessoa entrar/], [local(-H), /depois do fim da festa/], [local(-4 * D + 5 * H + 60_000), /depois do fim da festa/]] as const)
      await assert.rejects(cmd({ acao: "registrar", escalaId: saiu, revisao: 0, tipo: "DESISTIU", avisadoEm }), erro(400, re));
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU", turno: turnos.get(recente)!.split("|")[0] + "|2020-01-01T10:00" }), erro(409, /mudou/), "só o fim da vaga mudou com a tela aberta");
    r = await cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "CUMPRIU" });
    assert.deepEqual([r.nota.nota, item(r, recente).revisao, item(r, recente).registro!.seu], [5, 1, true]);
    await assert.rejects(cmd({ acao: "registrar", escalaId: recente, revisao: 0, tipo: "FALTA_SEM_AVISO" }), erro(409, /mudou/));
    r = await cmd({ acao: "registrar", escalaId: saiu, revisao: 0, tipo: "DESISTIU", avisadoEm: local(-6 * D - H), texto: "  Avisou por telefone " });
    assert.deepEqual([item(r, saiu).pontos, item(r, saiu).pontosDoBuffet, item(r, saiu).registro!.observacao, r.nota.nota], [3, null, "Avisou por telefone", 4.7]);
    // A vaga remarcada depois não muda a antecedência já registrada.
    await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '20 days', fim = fim + interval '20 days' WHERE id = (SELECT vaga_id FROM festa_designacoes WHERE id = $1)", [saiu]);
    assert.equal(item(await h.consultarHistorico(ana, gA.ctx()), saiu).pontos, 3);

    // A pessoa entra pelo link do buffet A e vê só ele; a escala do buffet B não aparece nem pode ser comandada.
    const naB = await escala(anaB, fB, -10 * D);
    const doApp = async () => h.consultarHistoricoDoApp(token), app = (raw: R, sessao = token) => h.comandarHistoricoDoApp(comTurno(raw), sessao);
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
    r = await cmd({ acao: "registrar", escalaId: saiu, revisao: 3, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-6 * D - H) });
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

    // Contestado sem resposta não volta à nota: nem regravando igual, nem retirando e registrando de novo, nem passando por outro registro.
    const alvo = boas[1], vale = (x: Ficha) => [item(x, alvo).registro?.contestado, item(x, alvo).pontos, item(x, alvo).registro?.contestacao];
    await cmd({ acao: "registrar", escalaId: alvo, revisao: 0, tipo: "FALTA_SEM_AVISO", texto: "Não veio" });
    await app({ acao: "contestar", escalaId: alvo, revisao: 1, texto: "Eu avisei antes" });
    r = await cmd({ acao: "registrar", escalaId: alvo, revisao: 2, tipo: "FALTA_SEM_AVISO", texto: "Não veio mesmo" });
    assert.deepEqual(vale(r), [true, null, "Eu avisei antes"]);
    await cmd({ acao: "retirar", escalaId: alvo, revisao: 3 });
    r = await cmd({ acao: "registrar", escalaId: alvo, revisao: 4, tipo: "FALTA_SEM_AVISO" });
    assert.deepEqual(vale(r), [true, null, "Eu avisei antes"]);
    r = await cmd({ acao: "registrar", escalaId: alvo, revisao: 5, tipo: "DESISTIU", avisadoEm: local(-13 * D) });
    assert.deepEqual(vale(r), [false, 1, null], "mudou o que aconteceu: vale o novo, que pode ser contestado");
    r = await cmd({ acao: "registrar", escalaId: alvo, revisao: 6, tipo: "FALTA_SEM_AVISO" });
    assert.deepEqual(vale(r), [true, null, "Eu avisei antes"]);
    r = await cmd({ acao: "manter", escalaId: alvo, revisao: 7, texto: "Ninguém recebeu aviso" });
    assert.deepEqual(vale(r), [false, 0, "Eu avisei antes"]);
    // Duas contestações na mesma festa: responder uma não responde a outra.
    const duplo = boas[2]; let rev = 0; const passo = async (raw: R, dela = false) => { if (dela) await app({ ...raw, escalaId: duplo, revisao: rev++ }); else r = await cmd({ ...raw, escalaId: duplo, revisao: rev++ }); };
    await passo({ acao: "registrar", tipo: "FALTA_SEM_AVISO" }); await passo({ acao: "contestar", texto: "Fui e trabalhei" }, true);
    await passo({ acao: "registrar", tipo: "DESISTIU", avisadoEm: local(-11 * D) }); await passo({ acao: "contestar", texto: "Não desisti" }, true);
    await passo({ acao: "manter", texto: "Desistiu sim" }); await passo({ acao: "registrar", tipo: "FALTA_SEM_AVISO" });
    assert.deepEqual([item(r, duplo).registro?.contestado, item(r, duplo).pontos, item(r, duplo).registro?.contestacao], [true, null, "Fui e trabalhei"]);
    await passo({ acao: "retirar" });
    // Os autores se alternam no mesmo tipo: a resposta do buffet à pessoa não responde o que ele mesmo contestou.
    const mesmo = { acao: "registrar", tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-10 * D + H) };
    await passo(mesmo, true); await passo({ acao: "contestar", texto: "Trabalhou com a gente" }); await passo({ acao: "retirar" }, true);
    await passo(mesmo); await passo({ acao: "contestar", texto: "Ninguém me avisou" }, true); await passo({ acao: "manter", texto: "Avisamos na hora" }); await passo({ acao: "retirar" });
    await passo(mesmo, true);
    const refeito = item((await doApp()).buffets[0], duplo);
    assert.deepEqual([refeito.registro?.contestado, refeito.pontosDoBuffet, refeito.registro?.contestacao], [true, null, "Trabalhou com a gente"]);
    await passo({ acao: "retirar" }, true); r = await h.consultarHistorico(ana, gA.ctx());
    // Os dois lados veem todas as versões, com o texto de cada uma, também do que foi retirado.
    const versoes = item((await doApp()).buffets[0], alvo).versoes;
    assert.deepEqual(versoes, item(r, alvo).versoes);
    assert.deepEqual(versoes.map((v) => v.acao + ":" + v.tipo), ["REGISTRADO:FALTA_SEM_AVISO", "CONTESTADO:FALTA_SEM_AVISO", "CORRIGIDO:FALTA_SEM_AVISO", "RETIRADO:FALTA_SEM_AVISO", "REGISTRADO:FALTA_SEM_AVISO", "CORRIGIDO:DESISTIU", "CORRIGIDO:FALTA_SEM_AVISO", "MANTIDO:FALTA_SEM_AVISO"]);
    assert.deepEqual([versoes[0].texto, versoes[1].texto], ["Não veio", "Eu avisei antes"]);

    // Saiu e a vaga foi adiada depois: a antecedência é a do turno que valia para a pessoa.
    const adiada = await escala(bia, fA, -2 * D, -3 * D), turnoAntes = turnos.get(adiada)!.split("|")[0];
    await emTx(async () => {
      await c3.query(`INSERT INTO festa_equipe_eventos (empresa_id, festa_id, vaga_id, tipo, usuario_id, dados) SELECT d.empresa_id, v.festa_id, v.id, 'VAGA_ATUALIZADA', $2, jsonb_build_object('antes', jsonb_build_object('turno', jsonb_build_object('inicio', $3::text, 'fim', to_char(v.fim AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI')))) FROM festa_designacoes d JOIN festa_vagas v ON v.id = d.vaga_id WHERE d.id = $1`, [adiada, gA.u, turnoAntes]);
      await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '10 days', fim = fim + interval '10 days' WHERE id = (SELECT vaga_id FROM festa_designacoes WHERE id = $1)", [adiada]);
    });
    r = await h.consultarHistorico(bia, gA.ctx());
    assert.deepEqual([item(r, adiada).inicio.slice(0, 16), item(r, adiada).situacao], [turnoAntes, "SAIU"]);
    r = await cmd({ acao: "registrar", escalaId: adiada, revisao: 0, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-3 * D) }, bia);
    assert.equal(item(r, adiada).pontosDoBuffet, 1);

    // Falta retirada e vaga remarcada para a frente: a festa volta a ser marcada, e o que foi registrado continua à vista dos dois lados.
    const adiante = await escala(ana, fA, -3 * D);
    await cmd({ acao: "registrar", escalaId: adiante, revisao: 0, tipo: "FALTA_SEM_AVISO" }); await cmd({ acao: "retirar", escalaId: adiante, revisao: 1 });
    await c3.query("UPDATE festa_vagas SET inicio = inicio + interval '10 days', fim = fim + interval '10 days' WHERE id = (SELECT vaga_id FROM festa_designacoes WHERE id = $1)", [adiante]);
    for (const x of [await h.consultarHistorico(ana, gA.ctx()), (await doApp()).buffets[0]]) assert.deepEqual([item(x, adiante)?.situacao, item(x, adiante)?.pontos, item(x, adiante)?.versoes.map((v) => v.acao)], ["MARCADA", null, ["REGISTRADO", "RETIRADO"]]);
    // O buffet retira entre a leitura das escalas e a das versões: o cartão não se contradiz.
    const meio = await escala(ana, fA, -7 * D); await cmd({ acao: "registrar", escalaId: meio, revisao: 0, tipo: "FALTA_SEM_AVISO" });
    await c3.query("INSERT INTO equipe_escala_fato_eventos (designacao_id, empresa_id, revisao, acao, lado, usuario_id, tipo) VALUES ($1, $2, 2, 'RETIRADO', 'BUFFET', $3, 'FALTA_SEM_AVISO')", [meio, A, gA.u]);
    assert.deepEqual([item((await doApp()).buffets[0], meio).revisao, item((await doApp()).buffets[0], meio).versoes.length], [1, 1]);
    await c3.query("DELETE FROM equipe_escala_fato_eventos WHERE designacao_id = $1 AND revisao = 2", [meio]);

    // O buffet retira uma dispensa no meio da consulta do aplicativo: placar e cartão contam a mesma história.
    const durante = await escala(ana, fA, -5 * D); await cmd({ acao: "registrar", escalaId: durante, revisao: 0, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-5 * D + H) });
    const placar = (x: Awaited<ReturnType<typeof doApp>>) => [x.buffets[0].notaDoBuffet.fatos.cancelamentos, item(x.buffets[0], durante).situacao, item(x.buffets[0], durante).versoes.length], antesDela = await doApp(), n = antesDela.buffets[0].notaDoBuffet.fatos.cancelamentos;
    noMeio = () => tela.run(c2, () => cmd({ acao: "retirar", escalaId: durante, revisao: 1 }));
    const naHora = await doApp(); assert.equal(noMeio, null);
    assert.deepEqual([placar(antesDela), placar(naHora), placar(await doApp())], [[n, "DISPENSADO_PELO_BUFFET", 1], [n, "DISPENSADO_PELO_BUFFET", 1], [n - 1, "CUMPRIU", 2]]);

    // Trocado depois do fim: quem saiu trabalhou; quem entrou só cumpre se o buffet registrar, e não pode levar falta.
    const trocado = await escala(bia, fA, -9 * D, -8 * D), entrou = await escala(bia, fA, -9 * D, null, -8 * D);
    r = await h.consultarHistorico(bia, gA.ctx());
    assert.deepEqual([item(r, trocado).situacao, item(r, entrou).situacao, item(r, entrou).pontos, item(r, entrou).podeRegistrar], ["CUMPRIU", "ENTROU_DEPOIS", null, ["CUMPRIU"]]);

    // Desistência de festa que ainda vai acontecer: aparece e pode ser contestada, e só entra na nota no dia.
    const futura = await escala(bia, fA, 3 * D, -H);
    r = await cmd({ acao: "registrar", escalaId: futura, revisao: 0, tipo: "DESISTIU", avisadoEm: local(-H) }, bia);
    assert.deepEqual([item(r, futura).pontos, item(r, futura).foraDaNota, r.nota.fatos.cancelamentos], [null, "FUTURA", 0]);

    // Uma festa com cinco pessoas é uma festa; fornecedor não forma nota.
    for (let k = 0; k < 4; k += 1) await escala(await prestador(B, "Pessoa B " + k), fB, -10 * D);
    const som = (await um("INSERT INTO prestadores (empresa_id, tipo, nome, funcoes, criado_por) VALUES ($1, 'FORNECEDOR', 'Som Sintético', '{Som}', $2) RETURNING id::text AS id", [B, gB.u])).id as string;
    const doSom = await escala(som, fB, -10 * D);
    const notasB = await h.consultarNotas(gB.ctx());
    assert.deepEqual([notasB.buffet.nota, notasB.buffet.festas, notasB.buffet.escalas], [null, 1, 5]);
    // Mudar o tipo do cadastro não muda o que ele era quando foi escalado, nos dois sentidos.
    const trocarTipo = async (id: string, de: string, para: string) => { await c3.query("UPDATE prestadores SET tipo=$2 WHERE id=$1", [id, para]); await c3.query("INSERT INTO festa_equipe_eventos (empresa_id, prestador_id, tipo, usuario_id, dados) VALUES ($1, $2, 'PRESTADOR_ATUALIZADO', $3, jsonb_build_object('antes', jsonb_build_object('tipo', $4::text)))", [B, id, gB.u, de]); };
    await trocarTipo(som, "FORNECEDOR", "PESSOA"); await trocarTipo(anaB, "PESSOA", "FORNECEDOR");
    assert.equal((await h.consultarNotas(gB.ctx())).buffet.escalas, 5);
    assert.deepEqual((await h.consultarHistorico(som, gB.ctx())).escalas, []);
    await assert.rejects(cmd({ acao: "registrar", escalaId: doSom, revisao: 0, tipo: "CUMPRIU" }, som, gB), erro(404));
    // Virou fornecedora com contestação pendente: o buffet ainda abre a ficha e responde.
    const dela = await escala(anaB, fB, -6 * D, null, -20 * D);
    await c3.query("UPDATE festa_designacoes SET inicio_vigencia = now() - interval '20 days' WHERE id = $1", [dela]);
    let doB = await cmd({ acao: "registrar", escalaId: dela, revisao: 0, tipo: "FALTA_SEM_AVISO" }, anaB, gB);
    await c3.query("UPDATE equipe_escala_fatos SET contestado_em = now(), contestacao = 'Eu fui' WHERE designacao_id = $1", [dela]);
    assert.ok((await h.consultarNotas(gB.ctx())).esperandoResposta.includes(anaB));
    assert.equal(item(await h.consultarHistorico(anaB, gB.ctx()), dela).registro?.contestado, true);
    doB = await cmd({ acao: "manter", escalaId: dela, revisao: 1, texto: "Não veio" }, anaB, gB);
    assert.deepEqual([item(doB, dela).registro?.contestado, item(doB, dela).pontos], [false, 0]);
    await cmd({ acao: "retirar", escalaId: dela, revisao: 2 }, anaB, gB);
    await trocarTipo(som, "PESSOA", "FORNECEDOR"); await trocarTipo(anaB, "FORNECEDOR", "PESSOA");
    await assert.rejects(cmd({ acao: "registrar", escalaId: doSom, revisao: 0, tipo: "CUMPRIU" }, som, gB), erro(404));
    await assert.rejects(h.consultarHistorico(som, gB.ctx()), erro(404), "fornecedor que nunca foi pessoa não tem ficha");

    // Mais de uma página: nada fica inalcançável, e o que espera resposta vem primeiro. Contestação não vence com os 12 meses.
    const caio = await prestador(A, "Caio Sintético"), antiga = await escala(caio, fA, -13 * D);
    await c3.query(`WITH v AS (INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, ref_inicio, ref_fim, ref_estabelecimento_id, ref_salao_id, criado_por)
        SELECT v.empresa_id, v.festa_id, v.funcao, v.inicio + n * interval '1 hour', v.fim + n * interval '1 hour', v.ref_versao_id, v.ref_data, v.ref_inicio, v.ref_fim, v.ref_estabelecimento_id, v.ref_salao_id, v.criado_por
        FROM festa_vagas v JOIN festa_designacoes d ON d.vaga_id = v.id, generate_series(1, 104) n WHERE d.id = $1 RETURNING id, empresa_id, inicio, criado_por)
      INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, inicio_vigencia, criada_por) SELECT empresa_id, id, $2, inicio - interval '1 day', criado_por FROM v`, [antiga, caio]);
    const p2 = await h.consultarHistorico(caio, gA.ctx(), 2);
    let p1 = await h.consultarHistorico(caio, gA.ctx());
    assert.deepEqual([p1.escalas.length, p1.mais, item(p1, antiga), p2.escalas.length, p2.mais, p2.escalas[104].id], [100, 5, undefined, 105, 0, antiga]);
    await cmd({ acao: "registrar", escalaId: antiga, revisao: 0, tipo: "FALTA_SEM_AVISO" }, caio);
    await c3.query("UPDATE equipe_escala_fatos SET contestado_em = now(), contestacao = 'Eu fui', turno_inicio = turno_inicio - interval '400 days', turno_fim = turno_fim - interval '400 days' WHERE designacao_id = $1", [antiga]);
    assert.ok((await h.consultarNotas(gA.ctx())).esperandoResposta.includes(caio));
    p1 = await h.consultarHistorico(caio, gA.ctx());
    assert.deepEqual([p1.escalas[0].id, p1.escalas[0].foraDaNota, p1.escalas[0].podeRegistrar.includes("CUMPRIU")], [antiga, "ANTIGA", true]);
    r = await cmd({ acao: "manter", escalaId: antiga, revisao: 1, texto: "Não foi" }, caio);
    assert.equal(r.nota.fatos.faltas, 0, "resolvido, não volta à nota");

    // A mesma pessoa nos dois buffets: cada aparelho vê e comanda só o que abriu.
    const dois = await entrar(ana, gA, null, { acao: "entrar", como: "ENTRAR" });
    await entrar(anaB, gB, dois, { acao: "entrar", como: "LIGAR" });
    const soB = await entrar(anaB, gB, null, { acao: "entrar", como: "ENTRAR" });
    const nomes = async (s: string) => (await h.consultarHistoricoDoApp(s)).buffets.map((b) => b.buffet.slice(0, 18));
    assert.deepEqual([await nomes(token), await nomes(dois), await nomes(soB)], [["Buffet Histórico A"], ["Buffet Histórico A", "Buffet Histórico B"], ["Buffet Histórico B"]]);
    const dispensa = (escalaId: string) => ({ acao: "registrar", escalaId, revisao: escalaId === duplo ? rev : 0, tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: local(-11 * D) });
    await assert.rejects(app(dispensa(naB), token), erro(404)); await assert.rejects(app(dispensa(boas[2]), soB), erro(404));
    m = await app(dispensa(naB), dois);
    assert.equal(item(m.buffets[1], naB).registro!.seu, true);

    // Inativar o cadastro enquanto a pessoa registra: o comando espera e não grava.
    await c3.query("BEGIN"); await c3.query("SELECT 1 FROM prestadores WHERE id=$1 FOR UPDATE", [ana]); await c3.query("UPDATE prestadores SET ativo=false WHERE id=$1", [ana]);
    const tarde = tela.run(c2, () => app(dispensa(boas[2]))).then(() => "gravou", (e: Error & { status?: number }) => e.status);
    for (let k = 0; ; k += 1) { if (Number((await um("SELECT count(*) AS n FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0 AND datname=current_database()")).n) === 1) break; assert.ok(k < 200, "o comando não chegou à trava"); await new Promise((ok) => setTimeout(ok, 50)); }
    await c3.query("COMMIT");
    assert.equal(await tarde, 401);
    assert.deepEqual([(await um("SELECT tipo, revisao FROM equipe_escala_fatos WHERE designacao_id=$1", [duplo]))].map((x) => [x.tipo, x.revisao]), [["RETIRADO", rev]]);
    assert.equal((await h.consultarHistorico(ana, gA.ctx())).usaOApp, false, "inativa, ela não vê os registros");
    await c3.query("UPDATE prestadores SET ativo=true WHERE id=$1", [ana]);

    // Duas telas ao mesmo tempo: a segunda espera a trava e recebe "mudou".
    const pid = (await um("SELECT pg_backend_pid() AS n")).n;
    await c3.query("BEGIN"); await c3.query("SELECT 1 FROM festa_designacoes WHERE id=$1 FOR UPDATE", [boas[0]]);
    const duas = [c1, c2].map((c, k) => tela.run(c, () => cmd({ acao: "registrar", escalaId: boas[0], revisao: 0, tipo: k ? "FALTA_SEM_AVISO" : "CUMPRIU" })).then(() => "ok", (e: Error) => e.message));
    for (let k = 0; ; k += 1) { if (Number((await um("SELECT count(*) AS n FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0 AND datname=current_database()")).n) === 2) break; assert.ok(k < 200, "as duas telas não chegaram à trava de " + pid); await new Promise((ok) => setTimeout(ok, 50)); }
    await c3.query("COMMIT");
    const fim = (await Promise.all(duas)).sort();
    assert.equal(fim.filter((x) => x === "ok").length, 1); assert.match(fim.find((x) => x !== "ok")!, /mudou enquanto a tela/);

    // D-EF-8: com acesso vivo ao aplicativo, a remoção recusa.
    const rem = usar<{ consultarRemocao(id: string, ctx: Ctx): Promise<{ revisao: number; nomeFicaAte: string | null; impede: string | null }>; removerDados(id: string, raw: unknown, ctx: Ctx): Promise<R> }>("lib/equipe/remocao-dados.ts");
    const remover = async () => { const { revisao, nomeFicaAte } = await rem.consultarRemocao(ana, gA.ctx()); return rem.removerDados(ana, { chave: randomUUID(), revisao, nomeFicaAte }, gA.ctx()); };
    await c3.query("UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim='Teste' WHERE prestador_id=$1 AND fim_vigencia IS NULL", [ana]);
    await assert.rejects(remover(), erro(409, /ainda tem acesso ao aplicativo/));

    // Encerrado o acesso pelo buffet, o histórico do aplicativo fecha junto.
    await painel.comandarAcessoAoApp(ana, { acao: "encerrar" }, gA.ctx());
    await assert.rejects(doApp(), erro(401));

    // Quem só tem falta registrada não trabalhou; contestada e sem resposta, o registro fica.
    const davi = await prestador(A, "Davi Faltou Sintético"), faltou = await escala(davi, fA, -7 * D), prazo = async () => (await rem.consultarRemocao(davi, gA.ctx())).nomeFicaAte;
    assert.ok(await prazo());
    await cmd({ acao: "registrar", escalaId: faltou, revisao: 0, tipo: "FALTA_SEM_AVISO" }, davi);
    assert.equal(await prazo(), null);
    await c3.query("UPDATE equipe_escala_fatos SET contestado_em=now(), contestacao='Eu fui' WHERE designacao_id=$1", [faltou]);
    assert.ok(await prazo());

    // Link ainda não usado é encerrado junto; os textos escritos sobre a pessoa saem e o tipo do registro fica.
    await painel.comandarAcessoAoApp(ana, { acao: "emitir" }, gA.ctx());
    const textos = () => um(`SELECT count(*)::int AS fatos, count(*) FILTER (WHERE observacao IS NOT NULL OR (contestacao IS NOT NULL AND contestacao NOT LIKE 'Texto removido%') OR (resposta IS NOT NULL AND resposta NOT LIKE 'Texto removido%'))::int AS com_texto,
      (SELECT count(*)::int FROM equipe_escala_fato_eventos e JOIN equipe_escala_fatos f USING (designacao_id) WHERE f.prestador_id=$1 AND e.texto IS NOT NULL) AS eventos FROM equipe_escala_fatos WHERE prestador_id=$1`, [ana]);
    const antes = await textos(); assert.ok(antes.eventos > 0, "havia texto escrito");
    assert.ok((await remover()).nomeFicaAte, "trabalhou: o nome fica no registro do pagamento");
    assert.deepEqual(await textos(), { fatos: antes.fatos, com_texto: 0, eventos: 0 });
    assert.deepEqual(await um("SELECT count(*) FILTER (WHERE encerrado_em IS NULL)::int AS abertos, (SELECT count(*)::int FROM equipe_app_eventos e WHERE e.link_id=(SELECT id FROM equipe_app_links WHERE prestador_id=$1 ORDER BY emitido_em DESC LIMIT 1) AND e.tipo='LINK_ENCERRADO') AS evento FROM equipe_app_links WHERE prestador_id=$1", [ana]), { abertos: 0, evento: 1 });
    // Tela aberta antes da remoção não repõe texto: a ficha fica só para consulta.
    const ficha = await h.consultarHistorico(ana, gA.ctx()), dela2 = ficha.escalas.find((x) => x.registro)!;
    assert.equal(ficha.podeOperar, false);
    await assert.rejects(cmd({ acao: "registrar", escalaId: dela2.id, revisao: dela2.revisao, tipo: "CUMPRIU", texto: "Texto antigo" }), erro(409, /já foram removidos/));
    assert.equal((await textos()).com_texto, 0);
    assert.equal((await um("SELECT count(*)::int AS n FROM equipe_pessoas WHERE nome='Ana Souza Sintética'")).n, 1, "a conta da própria pessoa não é do buffet");
    assert.equal((await rem.consultarRemocao(ana, gA.ctx())).impede?.includes("já foram removidos"), true);
  } finally {
    await c3.query("ROLLBACK").catch(() => undefined);
    for (const c of [c3, c2, c1]) await encerrarDescartavel(c);
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
  }
});
