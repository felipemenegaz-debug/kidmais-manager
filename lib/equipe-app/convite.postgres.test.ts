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
 * Convite respondido pela conta do aplicativo (tela B, B1b, 181) e trava de 16 e 17 anos no turno da noite, pelos SERVIÇOS REAIS no
 * PostgreSQL DESCARTÁVEL, com dados COMMITADOS (c1 = a tela, c3 grava fixtures e observa). Roda no modelo 181 e no 175: sem a 181
 * o aplicativo responde 503 com o aviso de usar o link, e o link e a trava de idade seguem iguais. Fixtures 100% sintéticas; contrato
 * formalizado e plano gravados com session_replication_role = replica (precedente: convites.postgres.test.ts).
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
process.env.EQUIPE_APP_ENABLED = "true";

type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type R = Record<string, unknown>;
type Resp = R & { situacao: string; termos?: string; mensagem?: string; menorNoturno?: boolean; aviso?: string };
type Conv = { comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ vagaId: string; revisao: number }> }> };
type Pub = { responderConvitePublico(raw: unknown): Promise<Resp>; CONVITE_ENCERRADO: Resp };
type Eq = { comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };
type Conta = { entrarNoApp(raw: unknown, token: string | null): Promise<{ sessao: null | { token: string } }> };
type Painel = { comandarAcessoAoApp(id: string, raw: unknown, ctx: Ctx): Promise<R & { segredo?: string }> };
type App = { responderConvitePeloApp(raw: unknown, token: string | null): Promise<Resp>; MSG_CONVITE_SO_PELO_LINK: string; contaNoConviteInstalada(tx: unknown): Promise<boolean> };
type Chamada = { chamadaId: string; convites: Array<{ ofertaId: string; prestadorId: string; segredo?: string }> };
type LidaChamada = { chamadaId: string; aviso: string | null; primeiraDaEspera: null | { ofertaId: string; nome: string } };
type Noite = { MSG_MENOR_NOTURNO_PESSOA: string; mensagemMenorNoturnoPainel(nome: string): string;
  menorNoTurnoNoturno(tx: unknown, i: { empresaId: string; prestadorId: string } & ({ vagaId: string } | { inicio: Date; fim: Date })): Promise<boolean>;
  vagasNoturnas(tx: unknown, empresaId: string, vagaIds: string[]): Promise<Set<string>> };

const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
const comMensagem = (texto: string) => (e: unknown) => (e as Error).message === texto;
let seq = Number(BigInt("0x" + randomBytes(5).toString("hex")) % 100_000_000n);
function cpf() {
  const d = String(100_000_000 + ++seq).slice(0, 9).split("").map(Number);
  for (const n of [9, 10]) { const s = d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0); d.push(((s * 10) % 11) % 10); }
  return d.join("");
}

test("B1b: convite pela conta do aplicativo e trava de 16 e 17 anos no turno da noite", { skip: !opt(), timeout: 600_000 }, async () => {
  const c1 = await conectarDescartavel();
  const c3 = await conectarDescartavel({ travar: false });
  const tela = new AsyncLocalStorage<Client>();
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v),
    connect: async () => { const c = tela.getStore() ?? c1; return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }; } };
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  try {
    const usar = <T>(f: string) => exigirCjs(resolve(raiz, f)) as T;
    const cv = usar<Conv>("lib/equipe/convites.ts"), pub = usar<Pub>("lib/equipe/convites-publico.ts"), eq = usar<Eq>("lib/equipe/service.ts");
    const planos = usar<Planos>("lib/assinatura/limites-usuarios.ts"), conta = usar<Conta>("lib/equipe-app/conta.ts"), painel = usar<Painel>("lib/equipe-app/painel.ts");
    const app = usar<App>("lib/equipe-app/convite.ts"), noite = usar<Noite>("lib/equipe/menor-noturno.ts");
    const leitura = usar<{ consultarApp(token: string): Promise<{ dados: { convites: Array<{ id: string; cheia?: true; menorNoturno?: true }>; espera: Array<{ id: string }>; agenda: Array<{ id: string }> } }> }>("lib/equipe-app/leitura.ts");
    const { versaoVigente } = usar<{ versaoVigente(d: string): { versao: string } }>("lib/cadastro/documentos-legais.ts"), { TERMOS_APP_VERSAO } = usar<{ TERMOS_APP_VERSAO: string }>("lib/equipe-app/textos.ts");
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const com181 = Number((await um("SELECT count(*) AS n FROM pg_constraint WHERE conname IN ('kidmais181_aceites_origem_check', 'kidmais181_eventos_origem_check')")).n) === 2;
    const com182 = Number((await um("SELECT count(*) AS n FROM pg_constraint WHERE conname = 'kidmais182_vagas_minuto_check' AND conrelid = 'public.festa_vagas'::regclass")).n) === 1;

    // ---------------------------------------------------------------- fixtures
        const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@convite-app.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture convite app')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Convite App A sintético"), B = await empresa(c3, "Buffet Convite App B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    type P = typeof gA;

    let dia = 0, tel = 0;
    const bases = new Map<string, Awaited<ReturnType<typeof comercial>>>([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(Date.UTC(2027, 5, 1) + ++dia * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Convites Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@convite-app.test`);
        return fechamento(c3, e, base, cl, { data, status: "AGUARDANDO_PAGAMENTO" });
      });
      return emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const id = async (sql: string, v: unknown[]) => (await c3.query<{ id: string }>(sql, v)).rows[0].id;
        const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual) VALUES ($1::uuid, 'ASSINADO', now(), 1) RETURNING id::text AS id`, [f]);
        const snapshot = snapshotDe(f, data, "15:00", "19:00");
        const hash = hashSnapshotContrato(snapshot);
        const pdf = Buffer.from(`%PDF-1.4\n% convites ${randomUUID()}\n%%EOF\n`);
        const pdfHash = createHash("sha256").update(pdf).digest("hex");
        const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id::text AS id`, [contrato, JSON.stringify(snapshot), hash, pdfHash]);
        const doc = await id(`INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, gerado_por_usuario_id)
          VALUES ($1::uuid, 'CONTRATO', 1, $2, 'CONTRATO_EQUIPE', 1, $3, $4, $5, $6::uuid) RETURNING id::text AS id`, [versao, hash, pdfHash, pdf.length, pdf, dono]);
        await c3.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id, documento_revisado_id, revisado_por_usuario_id, revisado_em)
          VALUES ($1::uuid, $2::uuid, 'INICIAL', 'CONCLUIDA', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid, $4::uuid, $3::uuid, now())`, [versao, contrato, dono, doc]);
        await c3.query(`INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
        const festaId = await id(`INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid) RETURNING id::text AS id`,
          [contrato, versao, randomUUID(), createHash("sha256").update("convites").digest("hex"), dono]);
        await c3.query("SET LOCAL session_replication_role = origin");
        return { f, contrato, versao, festaId, data, empresa: e };
      });
    }
    type Festa = Awaited<ReturnType<typeof festaFormal>>;
    async function plano(e: string, nome: "ESSENCIAL" | "PROFISSIONAL" | "PREMIUM", dono: string) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), $2, 'MENSAL', 'teste-168', 9700, 9700, $3) RETURNING id::text AS id`, [e, nome, dono])).rows[0].id;
        await c3.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $2 WHERE id = $1`, [k, cod("pay_")]);
        await c3.query(`INSERT INTO empresa_assinaturas (empresa_id, plano, situacao, ciclo, periodo_atual_fim, teste_inicio, teste_fim, contratacao_atual_id)
          VALUES ($1, $2, 'ATIVA', 'MENSAL', now() + interval '30 days', now() - interval '40 days', now() - interval '10 days', $3)
          ON CONFLICT (empresa_id) DO UPDATE SET plano = EXCLUDED.plano, contratacao_atual_id = EXCLUDED.contratacao_atual_id`, [e, nome, k]);
        await c3.query("SET LOCAL session_replication_role = origin");
      });
      return planos.planoConfirmado(executor(c3), e);
    }
    assert.equal(await plano(A, "PROFISSIONAL", gA.u), "profissional");
    assert.equal(await plano(B, "PREMIUM", gB.u), "premium");

    const eqCmd = (p: Festa, corpo: R, g: P = gA) => naTela(c1, () => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const revisaoDa = async (vagaId: string) => Number((await um("SELECT revisao FROM festa_vagas WHERE id = $1::uuid", [vagaId])).revisao);
    const cmd = (p: Festa, corpo: R, g: P = gA) => naTela(c1, () => cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, ...corpo }, g.ctx()));
    const lista = async (p: Festa, vagaId: string, g: P = gA) => {
      const v = (await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, g.ctx()))).vagas.find((x) => x.vagaId === vagaId) as unknown as { lista: string; revisao: number };
      return { lista: v.lista, revisao: v.revisao };
    };
    const publico = (corpo: R) => naTela(c1, () => pub.responderConvitePublico(corpo));
    const peloApp = (corpo: R, token: string | null) => naTela(c1, () => app.responderConvitePeloApp(corpo, token));
    const prestador = async (nome: string, g: P = gA) => (await naTela(c1, () => eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", funcoes: [], nome }, g.ctx()))).prestadorId;
    const novaVaga = async (p: Festa, horaInicio: string, horaFim: string, g: P = gA) =>
      (await eqCmd(p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio, horaFim, confirmarAvisos: true }, g)).vagaId as string;
    async function reservaAprovada(p: Festa, vagaId: string, prestadorId: string, g: P = gA) {
      const { reservaId } = await cmd(p, { acao: "adicionar_reserva", vagaId, prestadorId, ...(await lista(p, vagaId, g)) }, g) as { reservaId: string };
      await cmd(p, { acao: "aprovar_reserva", vagaId, reservaId, valorCentavos: 18000, compensacaoCentavos: 5000, ...(await lista(p, vagaId, g)) }, g);
      return reservaId;
    }
    async function oferta(p: Festa, vagaId: string, reservaId: string, g: P = gA) {
      const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id = $1::uuid", [reservaId])).a as string;
      return cmd(p, { acao: "criar_oferta", vagaId, revisao: await revisaoDa(vagaId), reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: true }, g) as Promise<{ ofertaId: string; segredo: string }>;
    }
    /** Conta do aplicativo da pessoa do cadastro `p`, com a data de nascimento dada; devolve o token da sessão. */
    const contaDoApp = async (p: string, nome: string, nascimento: string, g: P = gA) => (await conta.entrarNoApp({ acao: "cadastrar", nome, cpf: cpf(), email: `${cod("p")}@convite-app.test`,
      telefone: "61988887777", nascimento, endereco: { cep: "70000000", logradouro: "Rua Sintética", numero: "1", complemento: "", bairro: "Centro", cidade: "Brasília", uf: "DF" },
      ...(nascimento.startsWith("2010") ? { responsavelNome: "Mãe da Bia Sintética", responsavelTelefone: "61977776666", responsavelAutoriza: true } : {}),
      aceite: true, termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao, segredo: (await naTela(c1, () => painel.comandarAcessoAoApp(p, { acao: "emitir" }, g.ctx()))).segredo }, null)).sessao!.token;
    const chamar = async (p: Festa, vagaId: string, pessoas: string[]) =>
      cmd(p, { acao: "chamar_pessoas", vagaId, revisao: await revisaoDa(vagaId), pessoas, prazoMinutos: 120, valorCentavos: 18000, confirmarAvisos: true }) as unknown as Promise<Chamada>;
    const doConvite = (ch: Chamada, prestadorId: string) => ch.convites.find((x) => x.prestadorId === prestadorId)!;
    const chamadaLida = async (p: Festa, chamadaId: string) =>
      ((await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, gA.ctx()))) as unknown as { chamadas: LidaChamada[] }).chamadas.find((x) => x.chamadaId === chamadaId)!;
    const aceitarPeloLink = async (segredo: string) => publico({ acao: "aceitar", segredo, termos: (await publico({ acao: "ver", segredo })).termos });
    const foto = async (vagaId: string) => um(`SELECT (SELECT count(*) FROM festa_designacoes WHERE vaga_id = $1::uuid)::int AS designacoes,
      (SELECT count(*) FROM festa_vaga_aceites WHERE vaga_id = $1::uuid)::int AS aceites,
      (SELECT string_agg(estado, ',' ORDER BY criado_em) FROM festa_vaga_ofertas WHERE vaga_id = $1::uuid) AS ofertas,
      (SELECT count(*) FROM festa_equipe_convite_eventos WHERE vaga_id = $1::uuid)::int AS eventos`, [vagaId]);

    // Dia: 15h às 19h. Noite: 20h às 23h (passa das 22h no horário de São Paulo).
    const diurna = await festaFormal(A), noturna = await festaFormal(A), doB = await festaFormal(B);
    const vDia = await novaVaga(diurna, "15:00", "19:00"), vNoite = await novaVaga(noturna, "20:00", "23:00"), vNoite2 = await novaVaga(noturna, "20:00", "23:00");
    const vB = await novaVaga(doB, "15:00", "19:00", gB);
    const ana = await prestador("Ana Adulta Sintética"), bia = await prestador("Bia Dezessete Sintética"), cid = await prestador("Cid Sem Conta Sintético");
    const anaB = await prestador("Ana no B", gB);

    // A oferta da noite para a Bia nasce com a idade dela desconhecida (sem conta no app): o painel deixa e o buffet decide.
    const oBia = await oferta(noturna, vNoite, await reservaAprovada(noturna, vNoite, bia));
    // Idade desconhecida também não trava a designação direta no turno da noite.
    await eqCmd(noturna, { acao: "designar", vagaId: vNoite2, revisao: await revisaoDa(vNoite2), prestadorId: cid, confirmarAvisos: true });
    // Chamada da noite (1 vaga) feita antes de saber a idade de Iara e Bia: Gil ocupa a vaga, Iara e depois Hugo entram na espera.
    const gil = await prestador("Gil Adulto Sintético"), iara = await prestador("Iara Dezessete Sintética"), hugo = await prestador("Hugo Adulto Sintético");
    const noite2 = await festaFormal(A);
    const vNG = await novaVaga(noite2, "20:00", "23:00");
    const chNoite = await chamar(noite2, vNG, [gil, iara, hugo, bia]);
    assert.equal((await aceitarPeloLink(doConvite(chNoite, gil).segredo!)).situacao, "ACEITA");
    assert.equal((await aceitarPeloLink(doConvite(chNoite, iara).segredo!)).situacao, "ESPERA", "idade desconhecida não trava a espera");
    assert.equal((await aceitarPeloLink(doConvite(chNoite, hugo).segredo!)).situacao, "ESPERA");
    const tokenAna = await contaDoApp(ana, "Ana Adulta Sintética", "1995-03-10");
    // A Bia tem 16 anos hoje e 17 na data das festas (junho de 2027): pode ter conta, não pode trabalhar à noite.
    const tokenBia = await contaDoApp(bia, "Bia Dezessete Sintética", "2010-01-01");
    const tokenAnaB = await contaDoApp(anaB, "Ana do Buffet B", "1990-05-05", gB);
    await contaDoApp(iara, "Iara Dezessete Sintética", "2010-01-01");

    // ---------------------------------------------------------------- painel: 16 e 17 anos no turno da noite
    const msgPainel = noite.mensagemMenorNoturnoPainel("Bia Dezessete Sintética");
    const vNoite3 = await novaVaga(noturna, "21:00", "23:30");
    const rBia3 = await reservaAprovada(noturna, vNoite3, bia);
    const antes3 = await foto(vNoite3);
    await assert.rejects(oferta(noturna, vNoite3, rBia3), comMensagem(msgPainel), "convite da noite para quem tem 17 anos");
    await assert.rejects(eqCmd(noturna, { acao: "designar", vagaId: vNoite3, revisao: await revisaoDa(vNoite3), prestadorId: bia, confirmarAvisos: true }), comMensagem(msgPainel), "designação direta");
    assert.deepEqual(await foto(vNoite3), antes3, "a recusa do painel não grava nada");
    // De dia a Bia pode: o convite sai normalmente.
    const vDia2 = await novaVaga(diurna, "15:00", "19:00");
    const oBiaDia = await oferta(diurna, vDia2, await reservaAprovada(diurna, vDia2, bia));
    // Mudar para a noite o turno de uma vaga com a Bia como titular também é recusado.
    const vDia3 = await novaVaga(diurna, "15:00", "19:00");
    await eqCmd(diurna, { acao: "designar", vagaId: vDia3, revisao: await revisaoDa(vDia3), prestadorId: bia, confirmarAvisos: true });
    await assert.rejects(eqCmd(diurna, { acao: "editar_vaga", vagaId: vDia3, revisao: await revisaoDa(vDia3), funcao: "Monitor", tarefas: "Recreação", data: diurna.data, horaInicio: "19:00", horaFim: "22:30", confirmarAvisos: true }),
      comMensagem(msgPainel), "turno do titular indo para a noite");
    // Revisar o turno (r1 do Astra, P1) com a Bia como titular também não leva o turno para a noite; nada grava.
    const turnoDa = async (vagaId: string) => ({ ...(await foto(vagaId)), ...(await um(`SELECT v.inicio::text AS inicio, v.fim::text AS fim, v.revisao,
      (SELECT string_agg(d.prestador_id::text || '@' || d.id::text, ',' ORDER BY d.id) FROM festa_designacoes d WHERE d.vaga_id = v.id AND d.fim_vigencia IS NULL) AS vigentes,
      (SELECT count(*) FROM festa_equipe_eventos e WHERE e.vaga_id = v.id)::int AS historico FROM festa_vagas v WHERE v.id = $1::uuid`, [vagaId])) });
    const antesRevisao = await turnoDa(vDia3);
    assert.match(String(antesRevisao.vigentes), new RegExp(bia));
    await assert.rejects(eqCmd(diurna, { acao: "revisar_turno", vagaId: vDia3, revisao: await revisaoDa(vDia3), data: diurna.data, horaInicio: "19:00", horaFim: "22:30", confirmarAvisos: true }),
      comMensagem(msgPainel), "revisar_turno do titular indo para a noite");
    assert.deepEqual(await turnoDa(vDia3), antesRevisao, "turno, revisão, titular e histórico iguais");
    // Reemitir o link da noite para a Bia (r1 do Astra, P2): recusado com a mensagem nominal; o link antigo continua o mesmo.
    const antesLink = await um("SELECT token_hash, emissoes FROM festa_vaga_ofertas WHERE id = $1::uuid", [oBia.ofertaId]);
    await assert.rejects(cmd(noturna, { acao: "gerar_link", vagaId: vNoite, ofertaId: oBia.ofertaId }), comMensagem(msgPainel), "gerar_link da noite para quem tem 17 anos");
    assert.deepEqual(await um("SELECT token_hash, emissoes FROM festa_vaga_ofertas WHERE id = $1::uuid", [oBia.ofertaId]), antesLink);

    // Noite decidida no banco (r2 do Astra, P2): terminar às 22:00:00 não é noite; 22:00:00.000001 é, embora o Date do JS só veja 22h.
    const vAte22 = await novaVaga(diurna, "18:00", "22:00");
    const tx3 = executor(c3);
    assert.equal(await noite.menorNoTurnoNoturno(tx3, { empresaId: A, prestadorId: bia, vagaId: vAte22 }), false, "até 22:00:00 em ponto");
    assert.equal((await noite.vagasNoturnas(tx3, A, [vAte22, vNoite, vDia])).has(vAte22), false);
    assert.deepEqual([...(await noite.vagasNoturnas(tx3, A, [vAte22, vNoite, vDia]))], [vNoite]);
    assert.deepEqual([...(await noite.vagasNoturnas(tx3, B, [vNoite]))], [], "vaga de outro buffet não é lida");
    // Com a 182 o banco recusa esse horário (minuto cheio); sem ela, a noite segue decidida pela vaga gravada.
    if (com182) await assert.rejects(c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [vAte22]),
      (e) => (e as { code?: string }).code === "23514", "a 182 recusa 22:00:00.000001");
    else await c3.query("BEGIN");
    if (!com182) try {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [vAte22]);
      const fimLido = (await um("SELECT fim FROM festa_vagas WHERE id = $1::uuid", [vAte22])).fim as Date;
      assert.equal(await noite.menorNoTurnoNoturno(tx3, { empresaId: A, prestadorId: bia, inicio: new Date(fimLido.getTime() - 4 * 3_600_000), fim: fimLido }), false,
        "o Date do JS perde o microssegundo");
      assert.equal(await noite.menorNoTurnoNoturno(tx3, { empresaId: A, prestadorId: bia, vagaId: vAte22 }), true, "22:00:00.000001 pela vaga gravada");
      assert.deepEqual([...(await noite.vagasNoturnas(tx3, A, [vAte22]))], [vAte22]);
    } finally { await c3.query("ROLLBACK"); }
    // gerar_link de convite já vencido de quem tem 17 anos (r2 do Astra, P2): vence com evento, como o de qualquer pessoa.
    const lia = await prestador("Lia Dezessete Sintética");
    const vNoite4 = await novaVaga(noturna, "20:00", "23:00");
    const oLia = await oferta(noturna, vNoite4, await reservaAprovada(noturna, vNoite4, lia));
    await contaDoApp(lia, "Lia Dezessete Sintética", "2010-01-01");
    await emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oLia.ofertaId]);
    });
    const venceu = await cmd(noturna, { acao: "gerar_link", vagaId: vNoite4, ofertaId: oLia.ofertaId }) as R;
    assert.equal(venceu.vencida, true, JSON.stringify(venceu));
    assert.equal(venceu.segredo, undefined, "nenhum link novo");
    assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oLia.ofertaId]), { estado: "VENCIDA", motivo_fim: "Prazo encerrado" });
    assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oLia.ofertaId])).n), 1);

    // ---------------------------------------------------------------- chamada da noite: menor não entra nem segura a fila
    // Grupo cheio: a Bia (idade já conhecida) não vai para a espera; nada grava.
    const segBiaNoite = doConvite(chNoite, bia).segredo!;
    const vistoBiaNoite = await publico({ acao: "ver", segredo: segBiaNoite });
    assert.equal(vistoBiaNoite.menorNoturno, true); assert.equal(vistoBiaNoite.cheia, true);
    const antesFila = await foto(vNG);
    assert.deepEqual(await publico({ acao: "aceitar", segredo: segBiaNoite, termos: vistoBiaNoite.termos }),
      { situacao: "INDISPONIVEL", mensagem: noite.MSG_MENOR_NOTURNO_PESSOA, menorNoturno: true }, "menor não entra na espera da noite");
    assert.deepEqual(await foto(vNG), antesFila);
    // Vaga livre de novo: Iara (17 anos, entrou antes) não é a primeira; o painel aponta Hugo e só Hugo é reaberto (r1 do Astra, P2).
    await eqCmd(noite2, { acao: "remover_titular", vagaId: vNG, revisao: await revisaoDa(vNG), motivo: "Desistiu (sintético)" });
    const lidaNoite = await chamadaLida(noite2, chNoite.chamadaId);
    assert.equal(lidaNoite.primeiraDaEspera?.ofertaId, doConvite(chNoite, hugo).ofertaId);
    assert.match(String(lidaNoite.aviso), /Hugo/);
    await assert.rejects(cmd(noite2, { acao: "reabrir_espera", vagaId: vNG, ofertaId: doConvite(chNoite, iara).ofertaId, prazoMinutos: 120, confirmarAvisos: true }),
      comMensagem(noite.mensagemMenorNoturnoPainel("Iara Dezessete Sintética")));
    const reaberto = await cmd(noite2, { acao: "reabrir_espera", vagaId: vNG, ofertaId: doConvite(chNoite, hugo).ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { segredo?: string };
    assert.match(String(reaberto.segredo), /^[A-Za-z0-9_-]{43}$/, "Hugo é reaberto mesmo atrás da Iara na fila");

    // ---------------------------------------------------------------- link: a Bia vê o aviso e não consegue aceitar
    const vistoBia = await publico({ acao: "ver", segredo: oBia.segredo });
    assert.equal(vistoBia.situacao, "ABERTA");
    assert.equal(vistoBia.menorNoturno, true); assert.equal(vistoBia.aviso, noite.MSG_MENOR_NOTURNO_PESSOA);
    const antesBia = await foto(vNoite);
    assert.deepEqual(await publico({ acao: "aceitar", segredo: oBia.segredo, termos: vistoBia.termos }),
      { situacao: "INDISPONIVEL", mensagem: noite.MSG_MENOR_NOTURNO_PESSOA, menorNoturno: true }, "aceite da noite pelo link");
    assert.deepEqual(await foto(vNoite), antesBia, "o aceite recusado não grava nada");
    // Leitura do link enquanto o vínculo de quem tem 17 anos é concluído (r2 do Astra, P3): o link espera o cadastro e lê a idade nova.
    const mia = await prestador("Mia Dezessete Sintética");
    const vNoite5 = await novaVaga(noturna, "20:00", "23:00");
    const oMia = await oferta(noturna, vNoite5, await reservaAprovada(noturna, vNoite5, mia));
    await contaDoApp(mia, "Mia Dezessete Sintética", "2010-01-01");
    await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em = clock_timestamp(), motivo_fim = 'ENCERRADO_PELO_BUFFET' WHERE prestador_id = $1::uuid AND encerrado_em IS NULL", [mia]);
    assert.equal((await publico({ acao: "ver", segredo: oMia.segredo })).menorNoturno, undefined, "sem vínculo aberto, idade desconhecida");
    {
      const pidLink = (c1 as unknown as { processID: number }).processID;
      await c3.query("BEGIN");
      await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [mia]);
      const lendo = publico({ acao: "ver", segredo: oMia.segredo });
      lendo.catch(() => undefined);
      let esperando = false;
      for (let k = 0; k < 200 && !esperando; k++) {
        esperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pidLink])).rowCount;
        if (!esperando) await new Promise((ok) => setTimeout(ok, 25));
      }
      assert.ok(esperando, "o link espera o cadastro travado");
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em = NULL, motivo_fim = NULL WHERE prestador_id = $1::uuid", [mia]);
      await c3.query("COMMIT");
      const lido = await lendo;
      assert.equal(lido.menorNoturno, true, "a idade lida é a do vínculo concluído"); assert.equal(lido.aviso, noite.MSG_MENOR_NOTURNO_PESSOA);
    }
    // De diurna o aviso não aparece.
    const vistoDia = await publico({ acao: "ver", segredo: oBiaDia.segredo });
    assert.equal(vistoDia.situacao, "ABERTA"); assert.equal(vistoDia.menorNoturno, undefined);

    const oAna = await oferta(diurna, vDia, await reservaAprovada(diurna, vDia, ana));
    const oAnaB = await oferta(doB, vB, await reservaAprovada(doB, vB, anaB, gB), gB);

    // ---------------------------------------------------------------- r3 do Astra: esperas, prazos e cadastro relidos sob trava
    const pidC1 = (c1 as unknown as { processID: number }).processID;
    const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    /** Trava algo em c3, dispara o pedido na tela (c1), espera ele ficar preso, muda o banco e solta. Devolve o pedido em andamento. */
    async function travado<T>(travar: () => Promise<unknown>, pedir: () => Promise<T>, enquanto: () => Promise<unknown>) {
      await c3.query("BEGIN");
      let p: Promise<T>;
      try {
        await travar();
        p = pedir(); p.catch(() => undefined);
        let esperando = false;
        for (let k = 0; k < 200 && !esperando; k++) {
          esperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pidC1])).rowCount;
          if (!esperando) await dormir(25);
        }
        assert.ok(esperando, "o pedido espera a trava");
        await enquanto();
        await c3.query("COMMIT");
      } catch (e) { await c3.query("ROLLBACK").catch(() => undefined); throw e; }
      return { p };
    }
    const travarCadastro = (id: string) => () => c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [id]);
    /** Prazo de 3 segundos a partir de agora (criado há 2 horas, dentro do CHECK da 168). */
    const prazoCurto = (ofertaId: string) => emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() + interval '3 seconds' WHERE id = $1::uuid", [ofertaId]);
    });
    const ateVencer = (ofertaId: string) => async () => {
      for (let k = 0; k < 100; k++) { if ((await um("SELECT clock_timestamp() >= prazo AS v FROM festa_vaga_ofertas WHERE id = $1::uuid", [ofertaId])).v) return; await dormir(100); }
      assert.fail("o prazo não venceu");
    };
    const inativar = (id: string) => async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE prestadores SET ativo = false WHERE id = $1::uuid", [id]);
    };
    const reativar = (id: string) => emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE prestadores SET ativo = true WHERE id = $1::uuid", [id]);
    });

    // Idade conferida na vaga que seria ocupada (r3 do Astra, P1): a âncora termina às 22:00:00 (não é noite) e está ocupada; a outra
    // vaga do grupo termina às 22:00:00.000001 (é noite). Quem tem 17 anos vê o aviso e não é escalado nela: nem designação nem aceite.
    const nina = await prestador("Nina Dezessete Sintética"), otto = await prestador("Otto Adulto Sintético");
    const fP1 = await festaFormal(A);
    const va1 = await novaVaga(fP1, "18:00", "22:00"), va2 = await novaVaga(fP1, "18:00", "22:00");
    const chP1 = await chamar(fP1, va1, [otto, nina]);
    // Prazo vencendo enquanto o aceite espera o cadastro (P2): sem aviso de idade, VENCIDA com evento.
    const vN6 = await novaVaga(noturna, "20:00", "23:00");
    const oNina = await oferta(noturna, vN6, await reservaAprovada(noturna, vN6, nina));
    const noite6 = await festaFormal(A);
    const vNC = await novaVaga(noite6, "20:00", "23:00");
    const chNina = await chamar(noite6, vNC, [nina]);
    await contaDoApp(nina, "Nina Dezessete Sintética", "2010-01-01");
    assert.equal((await aceitarPeloLink(doConvite(chP1, otto).segredo!)).situacao, "ACEITA");
    assert.deepEqual(await um("SELECT vaga_id::text AS v FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [doConvite(chP1, otto).ofertaId]), { v: va1 });
    // B1b-2 (decisão de Felipe em 24/12/2026, migration 182): 22:00:00 e 22:00:00.000001 são turnos diferentes. Sem a 182, a vaga do
    // microssegundo fica fora do grupo da chamada: com a âncora ocupada o grupo está cheio, a Nina vai para a espera e nada é gravado
    // na vaga da noite (22:00:00 em ponto não é noite, então sem aviso). Com a 182 esse horário nem chega ao banco.
    if (!com182) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [va2]);
      });
      const antesVa2 = await foto(va2);
      const vistoNinaP1 = await publico({ acao: "ver", segredo: doConvite(chP1, nina).segredo! });
      assert.equal(vistoNinaP1.cheia, true, JSON.stringify(vistoNinaP1));
      assert.equal(vistoNinaP1.menorNoturno, undefined, "a vaga do grupo termina às 22:00:00");
      assert.equal((await publico({ acao: "aceitar", segredo: doConvite(chP1, nina).segredo!, termos: vistoNinaP1.termos })).situacao, "ESPERA");
      assert.deepEqual(await foto(va2), antesVa2, "nenhuma designação nem aceite na vaga da noite");
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE prestador_id = $1::uuid", [nina])).n), 0);
      // Reabrir com a âncora das 22:00:00 livre e de maior id (B1b-3, P3 do Astra na r4 da B1b-2): a vaga de menor id termina às
      // 22:00:00.000001 e fica fora do grupo; a reabertura para quem tem 17 anos sai e o aceite ocupa a âncora (22:00:00 não é noite).
      {
        const fR = await festaFormal(A);
        const [micro, ancora] = [await novaVaga(fR, "18:00", "22:00"), await novaVaga(fR, "18:00", "22:00")].sort();
        await emTx(async () => {
          await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vagas SET fim = fim + interval '1 microsecond' WHERE id = $1::uuid", [micro]);
        });
        const pia = await prestador("Pia Dezessete Sintética"), duo = await prestador("Duo Adulto Sintético");
        await contaDoApp(pia, "Pia Dezessete Sintética", "2010-01-01");
        const chR = await chamar(fR, ancora, [duo, pia]);
        assert.equal((await aceitarPeloLink(doConvite(chR, duo).segredo!)).situacao, "ACEITA");
        assert.equal((await aceitarPeloLink(doConvite(chR, pia).segredo!)).situacao, "ESPERA", "a vaga do microssegundo não é do grupo");
        await eqCmd(fR, { acao: "remover_titular", vagaId: ancora, revisao: await revisaoDa(ancora), motivo: "Desistiu (sintético)" });
        const antesMicro = await foto(micro);
        const reR = await cmd(fR, { acao: "reabrir_espera", vagaId: ancora, ofertaId: doConvite(chR, pia).ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
        assert.equal((await aceitarPeloLink(reR.segredo)).situacao, "ACEITA");
        assert.deepEqual(await um("SELECT vaga_id::text AS v FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [reR.ofertaId]), { v: ancora }, "o aceite ocupa a âncora diurna");
        assert.deepEqual(await foto(micro), antesMicro, "nada na vaga da noite");
      }
    }

    const termosNina = (await publico({ acao: "ver", segredo: oNina.segredo })).termos;
    await prazoCurto(oNina.ofertaId);
    const aceiteNina = await travado(travarCadastro(nina), () => publico({ acao: "aceitar", segredo: oNina.segredo, termos: termosNina }), ateVencer(oNina.ofertaId));
    assert.deepEqual(await aceiteNina.p, pub.CONVITE_ENCERRADO, "convite individual vencido na espera");
    assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oNina.ofertaId]), { estado: "VENCIDA" });
    assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oNina.ofertaId])).n), 1);
    const cNina = doConvite(chNina, nina);
    const termosCNina = (await publico({ acao: "ver", segredo: cNina.segredo! })).termos;
    await prazoCurto(cNina.ofertaId);
    const aceiteCNina = await travado(travarCadastro(nina), () => publico({ acao: "aceitar", segredo: cNina.segredo!, termos: termosCNina }), ateVencer(cNina.ofertaId));
    assert.deepEqual(await aceiteCNina.p, pub.CONVITE_ENCERRADO, "convite de chamada vencido na espera");
    assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [cNina.ofertaId]), { estado: "VENCIDA" });

    // Cadastro inativado enquanto o link espera a trava (P2): nada aparece aberto e o LINK_ABERTO não grava; individual e chamada.
    const rui = await prestador("Rui Adulto Sintético"), sol = await prestador("Sol Adulta Sintética");
    const vI = await novaVaga(diurna, "15:00", "19:00");
    const oRui = await oferta(diurna, vI, await reservaAprovada(diurna, vI, rui));
    const antesRui = await foto(vI);
    const verRui = await travado(travarCadastro(rui), () => publico({ acao: "ver", segredo: oRui.segredo }), inativar(rui));
    assert.deepEqual(await verRui.p, pub.CONVITE_ENCERRADO, "individual com o cadastro inativado na espera");
    assert.deepEqual(await foto(vI), antesRui, "sem LINK_ABERTO");
    await reativar(rui);
    assert.equal((await publico({ acao: "ver", segredo: oRui.segredo })).situacao, "ABERTA");
    const vC = await novaVaga(diurna, "10:00", "12:00");
    const chSol = await chamar(diurna, vC, [sol]);
    const antesSol = await foto(vC);
    const verSol = await travado(travarCadastro(sol), () => publico({ acao: "ver", segredo: doConvite(chSol, sol).segredo! }), inativar(sol));
    assert.deepEqual(await verSol.p, pub.CONVITE_ENCERRADO, "chamada com o cadastro inativado na espera");
    assert.deepEqual(await foto(vC), antesSol, "sem LINK_ABERTO na chamada");
    await reativar(sol);
    // Reativação confirmada enquanto o link espera a trava (r4 do Astra, P2): a própria resposta já mostra o convite aberto.
    await emTx(async () => { await inativar(rui)(); });
    const verRui2 = await travado(travarCadastro(rui), () => publico({ acao: "ver", segredo: oRui.segredo }), async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE prestadores SET ativo = true WHERE id = $1::uuid", [rui]);
    });
    assert.equal((await verRui2.p).situacao, "ABERTA", "individual reativado na espera");
    await emTx(async () => { await inativar(sol)(); });
    const verSol2 = await travado(travarCadastro(sol), () => publico({ acao: "ver", segredo: doConvite(chSol, sol).segredo! }), async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE prestadores SET ativo = true WHERE id = $1::uuid", [sol]);
    });
    assert.equal((await verSol2.p).situacao, "ABERTA", "chamada reativada na espera");
    // Vínculo de quem tem 17 anos confirmado enquanto o link de uma chamada ABERTA da noite espera o cadastro (r5 do Astra na B1b,
    // P3 8): a própria resposta pendente já traz o aviso de idade.
    {
      const zoe = await prestador("Zoe Dezessete Sintética");
      const noiteZ = await festaFormal(A);
      const vZ = await novaVaga(noiteZ, "20:00", "23:00");
      const chZ = await chamar(noiteZ, vZ, [zoe]);
      await contaDoApp(zoe, "Zoe Dezessete Sintética", "2010-01-01");
      await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em = clock_timestamp(), motivo_fim = 'ENCERRADO_PELO_BUFFET' WHERE prestador_id = $1::uuid AND encerrado_em IS NULL", [zoe]);
      const segZ = doConvite(chZ, zoe).segredo!;
      const semVinculo = await publico({ acao: "ver", segredo: segZ });
      assert.equal(semVinculo.situacao, "ABERTA");
      assert.equal(semVinculo.menorNoturno, undefined, "sem vínculo aberto, idade desconhecida");
      const verZ = await travado(travarCadastro(zoe), () => publico({ acao: "ver", segredo: segZ }), async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em = NULL, motivo_fim = NULL WHERE prestador_id = $1::uuid", [zoe]);
      });
      const lidoZ = await verZ.p;
      assert.equal(lidoZ.situacao, "ABERTA");
      assert.equal(lidoZ.menorNoturno, true, "a idade lida é a do vínculo confirmado na espera");
      assert.equal(lidoZ.aviso, noite.MSG_MENOR_NOTURNO_PESSOA);
    }

    // Fila relida depois das travas (P2): a primeira da espera vence enquanto o reabrir espera o cadastro dela; a segunda é reaberta.
    const xis = await prestador("Xis Adulto Sintético"), alfa = await prestador("Alfa Adulta Sintética"), gama = await prestador("Gama Adulta Sintética"), beto = await prestador("Beto Adulto Sintético");
    const vF = await novaVaga(diurna, "08:00", "10:00");
    const chF = await chamar(diurna, vF, [xis, alfa, gama, beto]);
    assert.equal((await aceitarPeloLink(doConvite(chF, xis).segredo!)).situacao, "ACEITA");
    for (const p of [alfa, gama, beto]) assert.equal((await aceitarPeloLink(doConvite(chF, p).segredo!)).situacao, "ESPERA");
    await eqCmd(diurna, { acao: "remover_titular", vagaId: vF, revisao: await revisaoDa(vF), motivo: "Desistiu (sintético)" });
    // Painel lido enquanto a primeira vence esperando o cadastro dela (r4 do Astra, P2): a primeira passa a ser a segunda.
    await prazoCurto(doConvite(chF, alfa).ofertaId);
    const lidaF = await travado(travarCadastro(alfa), () => chamadaLida(diurna, chF.chamadaId), ateVencer(doConvite(chF, alfa).ofertaId));
    const painelF = await lidaF.p;
    assert.equal(painelF.primeiraDaEspera?.ofertaId, doConvite(chF, gama).ofertaId, JSON.stringify(painelF));
    assert.match(String(painelF.aviso), /Gama/);
    await prazoCurto(doConvite(chF, gama).ofertaId);
    const reabreBeto = await travado(travarCadastro(gama),
      () => cmd(diurna, { acao: "reabrir_espera", vagaId: vF, ofertaId: doConvite(chF, beto).ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as Promise<R & { segredo?: string }>,
      ateVencer(doConvite(chF, gama).ofertaId));
    assert.match(String((await reabreBeto.p).segredo), /^[A-Za-z0-9_-]{43}$/, "a segunda é reaberta quando a primeira vence na espera");

    // Chamada da noite em lote com quem tem 17 anos e um adulto (P3): recusa com o nome e nada grava.
    const noiteL = await festaFormal(A);
    const vNL = await novaVaga(noiteL, "20:00", "23:00");
    const loteDe = async () => ({ ...(await foto(vNL)), ...(await um(`SELECT v.revisao, (SELECT count(*) FROM festa_vaga_reservas r WHERE r.vaga_id = v.id)::int AS reservas,
      (SELECT count(*) FROM festa_vaga_ofertas o WHERE o.festa_id = v.festa_id)::int AS ofertas_festa FROM festa_vagas v WHERE v.id = $1::uuid`, [vNL])) });
    const antesNL = await loteDe();
    await assert.rejects(chamar(noiteL, vNL, [bia, ana]), comMensagem(msgPainel), "recusa nominal de menor no turno da noite");
    assert.deepEqual(await loteDe(), antesNL);

    // Detecção da 181 por tabela de public (r1 do Astra, P2): CHECKs com os mesmos nomes em outro schema não contam.
    await c3.query("BEGIN");
    try {
      await c3.query(`CREATE SCHEMA b1b_homonimo;
        CREATE TABLE b1b_homonimo.festa_vaga_aceites (origem text, CONSTRAINT kidmais181_aceites_origem_check CHECK (origem IS NOT NULL));
        CREATE TABLE b1b_homonimo.festa_equipe_convite_eventos (origem text, CONSTRAINT kidmais181_eventos_origem_check CHECK (origem IS NOT NULL))`);
      assert.equal(await app.contaNoConviteInstalada(c3), com181, "homônimos em outro schema não mudam a detecção");
    } finally { await c3.query("ROLLBACK"); }

    if (!com181) {
      // ---------------------------------------------------------------- sem a 181: o app pede o link, o link segue igual
      await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, tokenAna), erro(503, new RegExp(app.MSG_CONVITE_SO_PELO_LINK)));
      await assert.rejects(peloApp({ acao: "aceitar", ofertaId: oAna.ofertaId, termos: "a".repeat(64) }, tokenAna), erro(503));
      await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, null), erro(401), "sem sessão é 401 antes do 503");
      // Sessão encerrada enquanto a conta espera as tabelas da 181 (r3 do Astra, P2): 401, não 503.
      {
        const sessaoAna = "pessoa_id = (SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid AND encerrado_em IS NULL)";
        const r = await travado(() => c3.query("LOCK TABLE public.festa_vaga_aceites IN ACCESS EXCLUSIVE MODE"), () => peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, tokenAna),
          () => c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE encerrada_em IS NULL AND ${sessaoAna}`, [ana]));
        await assert.rejects(r.p, erro(401), "sessão encerrada durante a espera pela 181");
        await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = NULL, motivo_fim = NULL WHERE ${sessaoAna}`, [ana]);
        await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, tokenAna), erro(503), "sessão de volta: 503 de novo");
      }
      const termos = (await publico({ acao: "ver", segredo: oAna.segredo })).termos;
      assert.equal((await publico({ acao: "aceitar", segredo: oAna.segredo, termos })).situacao, "ACEITA");
      assert.equal((await publico({ acao: "recusar", segredo: oBia.segredo, termos: (await publico({ acao: "ver", segredo: oBia.segredo })).termos })).situacao, "RECUSADA", "a Bia recusa pelo link");
      return;
    }

    // ---------------------------------------------------------------- com a 181: o convite pela conta do app
    // Primeiro aceite real pelo app disputando o rollback da 181, com conexões independentes, nas duas ordens (r5 do Astra na B1b,
    // P3 6). Ainda não há nenhuma resposta SESSAO_APP gravada neste ponto da suíte.
    {
      const sql181 = (f: string) => readFileSync(resolve(raiz, "database", f), "utf8");
      const DOWN181 = sql181("rollback/20261223_181_equipe_convite_pela_conta_down.sql");
      const CONFIRMA181 = "SET kidmais.rollback_181 = 'remover-origem-app-sem-uso';";
      const sessaoApp = async () => Number((await um(`SELECT (SELECT count(*) FROM festa_vaga_aceites WHERE origem = 'SESSAO_APP') + (SELECT count(*) FROM festa_equipe_convite_eventos WHERE origem = 'SESSAO_APP') AS n`)).n);
      assert.equal(await sessaoApp(), 0);
      const uma = await prestador("Uma Adulta Sintética");
      const vU = await novaVaga(diurna, "15:00", "19:00");
      const oUma = await oferta(diurna, vU, await reservaAprovada(diurna, vU, uma));
      const tokenUma = await contaDoApp(uma, "Uma Adulta Sintética", "1991-01-01");
      const termosUma = (await peloApp({ acao: "ver", ofertaId: oUma.ofertaId }, tokenUma)).termos;
      // DOWN primeiro: o aceite espera o rollback terminar e responde 503 (usar o link), sem gravar nada.
      const antesU = await foto(vU);
      const corpoDown = CONFIRMA181 + DOWN181.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
      const r = await travado(() => c3.query(corpoDown), () => peloApp({ acao: "aceitar", ofertaId: oUma.ofertaId, termos: termosUma }, tokenUma), async () => undefined);
      await assert.rejects(r.p, erro(503, new RegExp(app.MSG_CONVITE_SO_PELO_LINK)), "aceite depois do rollback da 181");
      assert.deepEqual(await foto(vU), antesU, "nada gravado");
      assert.equal(await app.contaNoConviteInstalada(c3), false);
      await c3.query(sql181("checks/20261223_181_precheck.sql"));
      await c3.query(sql181("migrations/20261223_181_equipe_convite_pela_conta.sql"));
      await c3.query(sql181("checks/20261223_181_postcheck.sql"));
      // Aceite primeiro: o rollback espera o aceite terminar, vê a resposta SESSAO_APP e recusa; o aceite fica.
      const c4 = await conectarDescartavel({ travar: false });
      try {
        const pid4 = (c4 as unknown as { processID: number }).processID;
        await c3.query("BEGIN");
        let aceite: Promise<Resp>, down: Promise<unknown>;
        try {
          await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [uma]);
          aceite = peloApp({ acao: "aceitar", ofertaId: oUma.ofertaId, termos: termosUma }, tokenUma); aceite.catch(() => undefined);
          let esperando = false;
          for (let k = 0; k < 200 && !esperando; k++) {
            esperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pidC1])).rowCount;
            if (!esperando) await dormir(25);
          }
          assert.ok(esperando, "o aceite espera o cadastro com as tabelas da 168 já travadas");
          down = c4.query(CONFIRMA181 + DOWN181); down.catch(() => undefined);
          let downEsperando = false;
          for (let k = 0; k < 120 && !downEsperando; k++) {
            downEsperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pid4])).rowCount;
            if (!downEsperando) await dormir(25);
          }
          assert.ok(downEsperando, "o rollback espera o aceite");
          await c3.query("COMMIT");
        } catch (e) { await c3.query("ROLLBACK").catch(() => undefined); throw e; }
        assert.equal((await aceite).situacao, "ACEITA");
        await assert.rejects(down, /já há respostas pelo aplicativo/, "rollback recusado por uso");
        await c4.query("ROLLBACK");
      } finally { await encerrarDescartavel(c4); }
      assert.deepEqual(await um("SELECT origem FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [oUma.ofertaId]), { origem: "SESSAO_APP" });
      assert.equal(await app.contaNoConviteInstalada(c3), true, "a 181 continua aplicada");
    }
    // Sem sessão, sessão de outra pessoa, convite de outro buffet ou inexistente: nada vaza.
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, null), erro(401));
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, randomBytes(32).toString("base64url")), erro(401));
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oAnaB.ofertaId }, tokenAna), erro(404), "convite de outro buffet");
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, tokenAnaB), erro(404), "convite de outra pessoa");
    await assert.rejects(peloApp({ acao: "ver", ofertaId: randomUUID() }, tokenAna), erro(404));
    await assert.rejects(peloApp({ acao: "aceitar", ofertaId: oAna.ofertaId }, tokenAna), (e) => (e as Error).name === "ZodError", "aceitar sem termos");

    // Ver pelo app não marca o link como aberto.
    const eventosAntes = Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid", [oAna.ofertaId])).n);
    const visto = await peloApp({ acao: "ver", ofertaId: oAna.ofertaId }, tokenAna);
    assert.equal(visto.situacao, "ABERTA"); assert.match(String(visto.termos), /^[0-9a-f]{64}$/);
    assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid", [oAna.ofertaId])).n), eventosAntes, "ver pelo app não grava evento");
    // Termos antigos não aceitam; os atuais aceitam, com origem SESSAO_APP no aceite e no histórico; repetir devolve o mesmo resultado.
    assert.notEqual((await peloApp({ acao: "aceitar", ofertaId: oAna.ofertaId, termos: "0".repeat(64) }, tokenAna)).situacao, "ACEITA");
    assert.equal((await peloApp({ acao: "aceitar", ofertaId: oAna.ofertaId, termos: visto.termos }, tokenAna)).situacao, "ACEITA");
    assert.equal((await peloApp({ acao: "aceitar", ofertaId: oAna.ofertaId, termos: visto.termos }, tokenAna)).situacao, "ACEITA", "repetir é idempotente");
    assert.deepEqual(await um("SELECT origem FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [oAna.ofertaId]), { origem: "SESSAO_APP" });
    assert.deepEqual(await um("SELECT origem, usuario_id FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_ACEITA'", [oAna.ofertaId]), { origem: "SESSAO_APP", usuario_id: null });
    assert.equal(Number((await um("SELECT count(*) AS n FROM festa_designacoes WHERE vaga_id = $1::uuid AND prestador_id = $2::uuid AND fim_vigencia IS NULL", [vDia, ana])).n), 1);

    // A Bia, pelo app: vê o aviso, não aceita (nada gravado) e recusa.
    const vistoApp = await peloApp({ acao: "ver", ofertaId: oBia.ofertaId }, tokenBia);
    assert.equal(vistoApp.menorNoturno, true); assert.equal(vistoApp.aviso, noite.MSG_MENOR_NOTURNO_PESSOA);
    const antesApp = await foto(vNoite);
    assert.deepEqual(await peloApp({ acao: "aceitar", ofertaId: oBia.ofertaId, termos: vistoApp.termos }, tokenBia),
      { situacao: "INDISPONIVEL", mensagem: noite.MSG_MENOR_NOTURNO_PESSOA, menorNoturno: true });
    assert.deepEqual(await foto(vNoite), antesApp, "o aceite recusado pelo app não grava nada");
    assert.equal((await peloApp({ acao: "recusar", ofertaId: oBia.ofertaId, termos: vistoApp.termos }, tokenBia)).situacao, "RECUSADA");
    assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oBia.ofertaId]), { estado: "RECUSADA" });
    assert.deepEqual(await um("SELECT origem, usuario_id FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_RECUSADA'", [oBia.ofertaId]), { origem: "SESSAO_APP", usuario_id: null });
    // O link da Bia, depois da recusa pelo app, mostra a recusa.
    assert.equal((await publico({ acao: "ver", segredo: oBia.segredo })).situacao, "RECUSADA");

    // Teste de staging de 28/12/2026 (P2): a rota de convite gastava o limite de identidade (o do CPF) até ao só abrir o convite.
    // Pela rota inteira, sem origem confiável: abrir não tem outro limite além da admissão; responder conta 60/h por sessão; e o
    // limite de identidade da mesma origem fica intacto para o cadastro e a entrada.
    {
      process.env.ADMIN_AUTH_ORIGIN = "http://localhost:3999";
      const { POST } = usar<{ POST(r: unknown, c?: unknown): Promise<Response> }>("app/equipe-app/api/convite/route.ts"), { NextRequest } = exigirCjs("next/server") as typeof import("next/server");
      const { COOKIE_APP } = usar<{ COOKIE_APP: string }>("lib/equipe-app/segredo.ts"), lim = usar<{ limitarPublico(r: unknown, k: string): Promise<Response | null> }>("lib/http/limite-publico.ts");
      const pedido = (corpo: R, token: string) => new NextRequest("http://localhost:3999/equipe-app/api/convite", { method: "POST", body: JSON.stringify(corpo),
        headers: { origin: "http://localhost:3999", "content-type": "application/json", cookie: `${COOKIE_APP}=${token}` } });
      const status = async (corpo: R, token: string) => (await POST(pedido(corpo, token), {})).status;
      const contar = async (n: number, corpo: () => R, token: string) => { const r: Record<number, number> = {}; for (let k = 0; k < n; k += 1) { const s = await status(corpo(), token); r[s] = (r[s] ?? 0) + 1; } return r; };
      assert.deepEqual(await contar(250, () => ({ acao: "ver", ofertaId: oBia.ofertaId }), tokenBia), { 200: 250 }, "abrir o convite 250 vezes não esbarra no limite de identidade (200/h sem origem)");
      assert.deepEqual(await contar(60, () => ({ acao: "recusar", ofertaId: randomUUID(), termos: "0".repeat(64) }), tokenBia), { 404: 60 }, "60 respostas da mesma sessão passam pelo limite e chegam ao serviço");
      assert.equal(await status({ acao: "recusar", ofertaId: randomUUID(), termos: "0".repeat(64) }, tokenBia), 429, "a 61ª da mesma sessão espera");
      assert.equal(await status({ acao: "ver", ofertaId: oBia.ofertaId }, tokenBia), 200, "abrir segue livre com a sessão no limite");
      assert.equal(await status({ acao: "recusar", ofertaId: randomUUID(), termos: "0".repeat(64) }, tokenAna), 404, "outra sessão na mesma rede segue até o serviço");
      const identidade: Array<Response | null> = []; for (let k = 0; k < 201; k += 1) identidade.push(await lim.limitarPublico(pedido({}, tokenAna), "IDENTIDADE"));
      assert.deepEqual([identidade.slice(0, 200).every((x) => x === null), identidade[200]?.status], [true, 429], "o limite de identidade (cadastro e entrada) continua inteiro, e continua valendo");
    }

    // A Bia pelo app na chamada da noite: também não entra na espera. Na lista, o convite fica para responder sem a promessa de
    // espera (r2 a r6 do Astra, P3), mesmo com as vagas da noite cheias para os adultos.
    const listaDo = async (token: string) => (await naTela(c1, () => leitura.consultarApp(token))).dados;
    {
      // r7 do Astra (P3): o convite traz menorNoturno, como o detalhe; conta em "para responder" e não em "com espera".
      const daBia = (await listaDo(tokenBia)).convites;
      assert.deepEqual(daBia.filter((c) => c.id === doConvite(chNoite, bia).ofertaId).map((c) => [c.cheia ?? false, c.menorNoturno ?? false]), [[false, true]], "menor no turno da noite: sem promessa de espera");
      assert.equal(daBia.filter((c) => c.id === doConvite(chNoite, bia).ofertaId && c.cheia).length, 0, "não conta em com espera");
      // r11 do Astra (P3): a trava da noite agora é decidida em lote; o convite de dia da mesma menor segue sem ela.
      assert.deepEqual(daBia.filter((c) => c.id === oBiaDia.ofertaId).map((c) => c.menorNoturno ?? false), [false], "de dia, menor sem trava");
    }
    const antesAppNoite = await foto(vNG);
    assert.deepEqual(await peloApp({ acao: "aceitar", ofertaId: doConvite(chNoite, bia).ofertaId, termos: vistoBiaNoite.termos }, tokenBia),
      { situacao: "INDISPONIVEL", mensagem: noite.MSG_MENOR_NOTURNO_PESSOA, menorNoturno: true });
    assert.deepEqual(await foto(vNG), antesAppNoite);

    // Chamada de dia pela conta (r1 do Astra, P2): Eva ocupa a vaga livre e Fábio vai para a espera, com origem SESSAO_APP.
    const eva = await prestador("Eva Adulta Sintética"), fabio = await prestador("Fábio Adulto Sintético");
    const tokenEva = await contaDoApp(eva, "Eva Adulta Sintética", "1993-04-04"), tokenFabio = await contaDoApp(fabio, "Fábio Adulto Sintético", "1991-07-07");
    const vDG = await novaVaga(diurna, "09:00", "13:00");
    const chDia = await chamar(diurna, vDG, [eva, fabio]);
    const oEva = doConvite(chDia, eva).ofertaId, oFabio = doConvite(chDia, fabio).ofertaId;
    const vistoEva = await peloApp({ acao: "ver", ofertaId: oEva }, tokenEva);
    assert.equal(vistoEva.situacao, "ABERTA", JSON.stringify(vistoEva)); assert.equal(vistoEva.chamada, true, JSON.stringify(vistoEva)); assert.equal(vistoEva.cheia, false);
    // B2b-3: a lista do app acompanha o link. Com a vaga livre, o convite do Fábio está entre os para responder, sem aviso de espera.
    assert.deepEqual((await listaDo(tokenFabio)).convites.filter((c) => c.id === oFabio).map((c) => c.cheia ?? false), [false]);
    assert.equal((await peloApp({ acao: "aceitar", ofertaId: oEva, termos: vistoEva.termos }, tokenEva)).situacao, "ACEITA");
    assert.deepEqual(await um("SELECT origem, vaga_id::text AS vaga FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [oEva]), { origem: "SESSAO_APP", vaga: vDG });
    // Vaga âncora ocupada pela Eva (achado do teste em staging, 26/12/2026): o convite aberto do Fábio continua na lista, marcado
    // como cheio, em vez de sumir.
    assert.deepEqual((await listaDo(tokenFabio)).convites.filter((c) => c.id === oFabio).map((c) => c.cheia ?? false), [true], "chamada cheia continua no app");
    const vistoFabio = await peloApp({ acao: "ver", ofertaId: oFabio }, tokenFabio);
    assert.equal(vistoFabio.cheia, true, JSON.stringify(vistoFabio));
    assert.equal((await peloApp({ acao: "aceitar", ofertaId: oFabio, termos: vistoFabio.termos }, tokenFabio)).situacao, "ESPERA");
    assert.deepEqual(await um("SELECT origem, usuario_id FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_EM_ESPERA'", [oFabio]), { origem: "SESSAO_APP", usuario_id: null });
    assert.equal((await peloApp({ acao: "ver", ofertaId: oFabio }, tokenFabio)).situacao, "ESPERA");
    {
      const dF = await listaDo(tokenFabio);
      assert.ok(!dF.convites.some((c) => c.id === oFabio), "depois do aceite sai dos para responder");
      assert.deepEqual(dF.espera.map((c) => c.id), [oFabio], "e vai para a lista de espera");
    }
    /** Lê com `ler` e roda `acao` em c3 no meio da leitura: logo depois da 1ª consulta de c1 cujo SQL casa com `casa` ou, com
     *  `depois` = n, logo depois da n-ésima consulta seguinte, seja qual for o texto dela. Falha se a leitura não chegar lá (r3 e r4 do Astra, P3). */
    const noMeio = async <T,>(casa: RegExp, acao: () => Promise<unknown>, ler: () => Promise<T>, depois = 0): Promise<T> => {
      let feito: Promise<unknown> | null = null, vistas = -1;
      const q = c1.query;
      (c1 as { query: unknown }).query = (...a: unknown[]) => {
        const r = (q as (...x: unknown[]) => Promise<unknown>).apply(c1, a);
        if (vistas < 0 && casa.test(String(a[0]))) vistas = 0; else if (vistas >= 0) vistas += 1;
        if (feito || vistas !== depois) return r;
        feito = r.then(acao);
        return feito.then(() => r);
      };
      try { const v = await ler(); assert.ok(feito, `a leitura não passou por ${casa}`); await feito; return v; } finally { (c1 as { query: unknown }).query = q; }
    };
    // B2b-3, mais casos da lista: (1) chamada de duas vagas com a âncora ocupada e outra livre aparece sem aviso de espera; (2) quem
    // já foi escalado, depois do convite, numa vaga do mesmo turno some da lista, como o link (que encerra o convite); (3) convite
    // individual com a vaga ocupada continua fora. As escalas entram direto no banco: o teste não depende de o serviço revogar.
    {
      const hugo = await prestador("Hugo Adulto Sintético"), ivo = await prestador("Ivo Adulto Sintético"), gil = await prestador("Gil Titular Sintético");
      const tokenIvo = await contaDoApp(ivo, "Ivo Adulto Sintético", "1990-02-02");
      const fX = await festaFormal(A);
      const vx1 = await novaVaga(fX, "09:00", "13:00"), vx2 = await novaVaga(fX, "09:00", "13:00");
      const chX = await chamar(fX, vx1, [hugo, ivo]);
      const oIvo = doConvite(chX, ivo).ofertaId;
      assert.equal((await aceitarPeloLink(doConvite(chX, hugo).segredo!)).situacao, "ACEITA");
      const ocupada = (await um("SELECT vaga_id::text AS v FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [doConvite(chX, hugo).ofertaId])).v as string;
      const livre = ocupada === vx1 ? vx2 : vx1;
      assert.deepEqual((await listaDo(tokenIvo)).convites.filter((c) => c.id === oIvo).map((c) => c.cheia ?? false), [false], "ainda há vaga: sem aviso de espera");
      const escalarDireto = (ofertaId: string, vagaId: string, prestadorId: string) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
          SELECT o.empresa_id,$2::uuid,$3::uuid,o.valor_centavos,false,o.criado_por,clock_timestamp() FROM festa_vaga_ofertas o WHERE o.id=$1::uuid`, [ofertaId, vagaId, prestadorId]);
      });
      // (3) Individual: vaga nova, convite para o Ivo e titular gravado direto; a lista não mostra.
      const vx3 = await novaVaga(fX, "15:00", "18:00");
      const oInd = await oferta(fX, vx3, await reservaAprovada(fX, vx3, ivo));
      assert.deepEqual((await listaDo(tokenIvo)).convites.filter((c) => c.id === oInd.ofertaId).map((c) => c.cheia ?? false), [false], "individual com a vaga livre aparece");
      await escalarDireto(oInd.ofertaId, vx3, gil);
      assert.ok(!(await listaDo(tokenIvo)).convites.some((c) => c.id === oInd.ofertaId), "individual com a vaga ocupada não aparece");
      // (2) Ivo escalado direto na vaga livre do mesmo turno da chamada, no meio da leitura da lista dele (logo depois da consulta
      // dos convites, antes das vagas do grupo): nunca aparece como cheio (r3 do Astra, P2).
      const durante = await noMeio(/AS designadas/, () => escalarDireto(oIvo, livre, ivo), () => listaDo(tokenIvo));
      assert.deepEqual(durante.convites.filter((c) => c.id === oIvo && c.cheia), [], "escalado durante a leitura: sem aviso de espera");
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oIvo]), { estado: "ABERTA" }, "o convite segue aberto no banco");
      assert.ok(!(await listaDo(tokenIvo)).convites.some((c) => c.id === oIvo), "escalado no mesmo turno: some da lista");
      assert.equal((await publico({ acao: "ver", segredo: doConvite(chX, ivo).segredo! })).situacao, pub.CONVITE_ENCERRADO.situacao, "o link também encerra");
    }
    // B2b-3, r1 do Astra (P2): o grupo é o do link (mesmos termos, com tarefas). (4) Vaga do mesmo turno com outras tarefas, livre,
    // não tira o aviso de espera; (5) a pessoa escalada nessa vaga continua com o convite na lista, como no link.
    {
      const leo = await prestador("Leo Adulto Sintético"), mia = await prestador("Mia Adulta Sintética");
      const tokenMia = await contaDoApp(mia, "Mia Adulta Sintética", "1992-03-03");
      const fY = await festaFormal(A);
      const vy1 = await novaVaga(fY, "09:00", "13:00");
      const vyT = (await eqCmd(fY, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Pintura de rosto", data: fY.data, horaInicio: "09:00", horaFim: "13:00", confirmarAvisos: true })).vagaId as string;
      const chY = await chamar(fY, vy1, [leo, mia]);
      const oMia = doConvite(chY, mia).ofertaId;
      assert.equal((await aceitarPeloLink(doConvite(chY, leo).segredo!)).situacao, "ACEITA");
      assert.equal((await publico({ acao: "ver", segredo: doConvite(chY, mia).segredo! })).cheia, true, "o link já diz cheia");
      assert.deepEqual((await listaDo(tokenMia)).convites.filter((c) => c.id === oMia).map((c) => c.cheia ?? false), [true], "vaga de outras tarefas não conta como livre");
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
          SELECT o.empresa_id,$2::uuid,$3::uuid,o.valor_centavos,false,o.criado_por,clock_timestamp() FROM festa_vaga_ofertas o WHERE o.id=$1::uuid`, [oMia, vyT, mia]);
      });
      assert.equal((await publico({ acao: "ver", segredo: doConvite(chY, mia).segredo! })).situacao, "ABERTA", "o link segue aberto");
      assert.deepEqual((await listaDo(tokenMia)).convites.filter((c) => c.id === oMia).map((c) => c.cheia ?? false), [true], "escalada em vaga de outras tarefas: continua na lista");
      // (5b) r2 do Astra (P2): ela aceita pelo app, vai para a espera e a lista de espera continua mostrando o convite.
      const vistoMia = await peloApp({ acao: "ver", ofertaId: oMia }, tokenMia);
      assert.equal((await peloApp({ acao: "aceitar", ofertaId: oMia, termos: vistoMia.termos }, tokenMia)).situacao, "ESPERA");
      const dMia = await listaDo(tokenMia);
      assert.ok(!dMia.convites.some((c) => c.id === oMia), "saiu dos para responder");
      assert.deepEqual(dMia.espera.map((c) => c.id), [oMia], "na espera, com a designação em vaga de outras tarefas");
      // (5c) r8 do Astra (P2): escalada numa vaga do MESMO grupo (mesmo turno, mesmas tarefas): sai da espera, como no link.
      const vyG = await novaVaga(fY, "09:00", "13:00");
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
          SELECT o.empresa_id,$2::uuid,$3::uuid,o.valor_centavos,false,o.criado_por,clock_timestamp() FROM festa_vaga_ofertas o WHERE o.id=$1::uuid`, [oMia, vyG, mia]);
      });
      assert.deepEqual((await listaDo(tokenMia)).espera.map((c) => c.id), [], "escalada no mesmo grupo: sai da espera");
    }
    // (6) A única vaga livre do grupo está guardada para a reabertura de outra pessoa: o link diz cheia e a lista avisa a espera.
    {
      const otto = await prestador("Otto Adulto Sintético"), pedro = await prestador("Pedro Adulto Sintético"), quim = await prestador("Quim Adulto Sintético");
      const tokenQuim = await contaDoApp(quim, "Quim Adulto Sintético", "1989-05-05"), tokenPedro = await contaDoApp(pedro, "Pedro Adulto Sintético", "1988-06-06");
      const fZ = await festaFormal(A);
      const vz = await novaVaga(fZ, "09:00", "13:00");
      const chZ = await chamar(fZ, vz, [otto, pedro, quim]);
      const oQuim = doConvite(chZ, quim).ofertaId;
      assert.equal((await aceitarPeloLink(doConvite(chZ, otto).segredo!)).situacao, "ACEITA");
      assert.equal((await aceitarPeloLink(doConvite(chZ, pedro).segredo!)).situacao, "ESPERA");
      await eqCmd(fZ, { acao: "remover_titular", vagaId: vz, revisao: await revisaoDa(vz), motivo: "Desistiu (sintético)" });
      const reZ = await cmd(fZ, { acao: "reabrir_espera", vagaId: vz, ofertaId: doConvite(chZ, pedro).ofertaId, prazoMinutos: 120, confirmarAvisos: true }) as R & { ofertaId: string; segredo: string };
      assert.equal((await publico({ acao: "ver", segredo: doConvite(chZ, quim).segredo! })).cheia, true, "o link guarda a vaga para a reabertura");
      assert.deepEqual((await listaDo(tokenQuim)).convites.filter((c) => c.id === oQuim).map((c) => c.cheia ?? false), [true], "vaga guardada não conta como livre");
      // r2 do Astra (P3): para o Pedro, dono da reabertura, a vaga guardada é dele: sem aviso de espera.
      assert.deepEqual((await listaDo(tokenPedro)).convites.filter((c) => c.id === reZ.ofertaId).map((c) => c.cheia ?? false), [false], "a reabertura ocupa a vaga guardada");
      // r8 a r11 do Astra (P2/P3): o relógio da leitura é o da primeira consulta. A leitura testada recebe um relógio controlado
      // (T, 10 s antes do relógio real); os prazos do convite do Quim (T + 1 s) e da reabertura (T + 1,5 s) ficam depois de T e já
      // vencidos no relógio real. Nesse instante o convite segue cheio, com a vaga ainda guardada para a reabertura, nunca "livre"
      // porque o tempo andou entre duas consultas; a leitura seguinte, com o relógio real, o omite. Sem setTimeout. Prazos devolvidos depois.
      {
        const ids = [oQuim, reZ.ofertaId];
        const antes = (await c3.query("SELECT id::text,criado_em::text AS c,prazo::text AS p FROM festa_vaga_ofertas WHERE id=ANY($1::uuid[])", [ids])).rows as Array<{ id: string; c: string; p: string }>;
        const mudarPrazo = (sql: string, v: unknown[]) => emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query(sql, v); });
        const T = (await c3.query("SELECT (clock_timestamp()-interval '10 seconds')::text AS t")).rows[0].t as string;
        await mudarPrazo(`UPDATE festa_vaga_ofertas o SET prazo=$3::timestamptz+CASE WHEN o.id=$1::uuid THEN interval '1 second' ELSE interval '1500 milliseconds' END,
          criado_em=$3::timestamptz+CASE WHEN o.id=$1::uuid THEN interval '1 second' ELSE interval '1500 milliseconds' END-interval '2 hours' WHERE o.id=ANY($2::uuid[])`, [oQuim, ids, T]);
        const RELOGIO = /^SELECT clock_timestamp\(\)::text AS agora$/;
        let relogios = 0;
        const ordem: string[] = [];
        const q = c1.query;
        (c1 as { query: unknown }).query = (...a: unknown[]) => {
          if (typeof a[0] === "string") ordem.push(a[0]);
          if (typeof a[0] === "string" && RELOGIO.test(a[0])) { relogios += 1; a = ["SELECT $1::timestamptz::text AS agora", [T]]; }
          return (q as (...x: unknown[]) => unknown).apply(c1, a);
        };
        const durante = await (async () => { try { return await listaDo(tokenQuim); } finally { (c1 as { query: unknown }).query = q; } })();
        assert.equal(relogios, 1, "a leitura lê o relógio uma vez");
        // r1 da correção (Astra, P3): o relógio é a primeira consulta da transação de leitura, logo depois do BEGIN, que fixa o instantâneo.
        const iRelogio = ordem.findIndex((x) => RELOGIO.test(x));
        assert.equal(ordem[iRelogio - 1]?.trim(), "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", "relógio logo depois do BEGIN da leitura");
        assert.deepEqual(durante.convites.filter((c) => c.id === oQuim).map((c) => c.cheia ?? false), [true], "no relógio da leitura os dois prazos valem: o convite segue cheio");
        assert.ok(!(await listaDo(tokenQuim)).convites.some((c) => c.id === oQuim), "a leitura seguinte omite o convite vencido");
        for (const a of antes) await mudarPrazo("UPDATE festa_vaga_ofertas SET criado_em=$2::timestamptz,prazo=$3::timestamptz WHERE id=$1::uuid", [a.id, a.c, a.p]);
      }
      // r2 do Astra (P2): o Pedro aceita a reabertura no meio da leitura da lista do Quim (logo depois da 1ª leitura de
      // titulares). Ocupação e reaberturas vêm do mesmo instantâneo, então a vaga nunca aparece livre para o Quim.
      const termosPedro = (await publico({ acao: "ver", segredo: reZ.segredo })).termos;
      // O ponto é logo depois da 1ª leitura dos titulares vigentes (a instrução conjunta, AS titulares, ou a leitura avulsa de
      // titularesDe); se não for atingido, o teste falha. Separados nessa ordem, o aceite cai entre titulares e reaberturas (r4 e r5 do
      // Astra, P3). Na ordem inversa não há erro: a reabertura é lida guardando a vaga e o Pedro aparece depois como titular.
      const dQuim = await noMeio(/AS titulares|SELECT\s+vaga_id\s*,\s*prestador_id\s+FROM\s+festa_designacoes/i, () => naTela(c3, () => pub.responderConvitePublico({ acao: "aceitar", segredo: reZ.segredo, termos: termosPedro })), () => listaDo(tokenQuim));
      assert.deepEqual(dQuim.convites.filter((c) => c.id === oQuim).map((c) => c.cheia ?? false), [true], "aceite da reabertura durante a leitura: continua cheia");
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [reZ.ofertaId]), { estado: "ACEITA" });
      assert.deepEqual((await listaDo(tokenQuim)).convites.filter((c) => c.id === oQuim).map((c) => c.cheia ?? false), [true], "depois do aceite: cheia");
    }
    // B2b-3, r4 e r5 do Astra (P2): o buffet encerra a vaga livre da chamada no meio da leitura da lista (depois da consulta dos
    // convites, antes das vagas do grupo), com outra vaga igual já ocupada ou sem ela. A lista só pode devolver o convite livre ou
    // tirá-lo; nunca o aviso de espera.
    {
      const rita = await prestador("Rita Adulta Sintética");
      const tokenRita = await contaDoApp(rita, "Rita Adulta Sintética", "1991-07-07");
      const fW = await festaFormal(A);
      const vw = await novaVaga(fW, "09:00", "13:00"), vw2 = await novaVaga(fW, "09:00", "13:00");
      const chW = await chamar(fW, vw, [rita]), oRita = doConvite(chW, rita).ofertaId;
      // A outra vaga igual ganha titular direto (sem passar pela chamada): a âncora é a única livre.
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
          SELECT o.empresa_id,$2::uuid,$3::uuid,o.valor_centavos,false,o.criado_por,clock_timestamp() FROM festa_vaga_ofertas o WHERE o.id=$1::uuid`, [oRita, vw2, await prestador("Tito Titular Sintético")]);
      });
      assert.deepEqual((await listaDo(tokenRita)).convites.filter((c) => c.id === oRita).map((c) => c.cheia ?? false), [false], "vaga livre: sem aviso de espera");
      const rev = await revisaoDa(vw);
      const encerrar = () => naTela(c3, () => eq.comandarEquipe(fW.festaId, { chave: randomUUID(), versaoId: fW.versao, acao: "encerrar_vaga", vagaId: vw, revisao: rev, motivo: "Não precisa mais (sintético)" }, gA.ctx()));
      const durante = await noMeio(/AS designadas/, encerrar, () => listaDo(tokenRita));
      assert.deepEqual(durante.convites.filter((c) => c.id === oRita && c.cheia), [], "vaga encerrada durante a leitura: sem aviso de espera");
      assert.ok((await um("SELECT encerrada_em FROM festa_vagas WHERE id = $1::uuid", [vw])).encerrada_em, "a vaga foi encerrada");
      assert.ok(!(await listaDo(tokenRita)).convites.some((c) => c.id === oRita), "depois: fora da lista");
    }
    // B2b-3, r8 do Astra (P1): sessão encerrada entre a renovação e a leitura (logo depois do COMMIT da primeira transação): 401,
    // nunca a lista de quem já perdeu o acesso.
    {
      const zuza = await prestador("Zuza Adulto Sintético"), tokenZuza = await contaDoApp(zuza, "Zuza Adulto Sintético", "1984-02-02");
      const encerrar = () => emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE equipe_app_sessoes SET encerrada_em=clock_timestamp(),motivo_fim='SAIU' WHERE token_hash=$1", [createHash("sha256").update(tokenZuza).digest("hex")]); });
      await assert.rejects(noMeio(/^COMMIT$/, encerrar, () => listaDo(tokenZuza)), erro(401), "sessão encerrada entre as duas transações");
    }
    // B2b-3, r8 do Astra (P2): o Zeca aceita pelo link a única vaga no meio da leitura (depois dos convites, antes da agenda). A
    // resposta é de um instante só: o convite aberto e a agenda sem a festa, nunca as duas coisas nem nenhuma.
    {
      const zeca = await prestador("Zeca Adulto Sintético"), tokenZeca = await contaDoApp(zeca, "Zeca Adulto Sintético", "1983-01-01");
      const fZc = await festaFormal(A);
      const vzc = await novaVaga(fZc, "09:00", "13:00");
      const chZc = await chamar(fZc, vzc, [zeca]), oZeca = doConvite(chZc, zeca).ofertaId, segZc = doConvite(chZc, zeca).segredo!;
      const termosZc = (await publico({ acao: "ver", segredo: segZc })).termos;
      const aceitar = async () => assert.equal((await naTela(c3, () => pub.responderConvitePublico({ acao: "aceitar", segredo: segZc, termos: termosZc }))).situacao, "ACEITA");
      // r9 do Astra (P3): o aceite vem logo depois da primeira das duas consultas, a dos convites ou a da agenda, qualquer que seja a
      // ordem. A resposta tem exatamente uma das duas representações.
      const durante = await noMeio(/AS designadas|JOIN festa_designacoes d ON d\.empresa_id=w\.empresa_id/, aceitar, () => listaDo(tokenZeca));
      const comConvite = durante.convites.some((c) => c.id === oZeca), naAgenda = durante.agenda.length === 1;
      assert.ok(comConvite !== naAgenda && durante.agenda.length <= 1, "aceite durante a leitura: o convite ou a escala, nunca os dois nem nenhum");
      const depois = await listaDo(tokenZeca);
      assert.deepEqual([depois.convites.length, depois.agenda.length], [0, 1], "depois: a festa na agenda");
    }
    // B2b-3, r9 do Astra (P2): entre o BEGIN da leitura e a primeira instrução (a que fixa o instantâneo), o convite cheio da Nina
    // vence e o buffet cria uma vaga igual. O relógio da lista é o desse instantâneo: o convite já venceu e sai, nunca "livre".
    {
      const caio = await prestador("Caio Adulto Sintético"), nina = await prestador("Nina Adulta Sintética");
      const tokenNina = await contaDoApp(nina, "Nina Adulta Sintética", "1982-04-04");
      const fN = await festaFormal(A);
      const vn = await novaVaga(fN, "09:00", "13:00");
      const chN = await chamar(fN, vn, [caio, nina]), oNina = doConvite(chN, nina).ofertaId;
      assert.equal((await aceitarPeloLink(doConvite(chN, caio).segredo!)).situacao, "ACEITA");
      assert.deepEqual((await listaDo(tokenNina)).convites.filter((c) => c.id === oNina).map((c) => c.cheia ?? false), [true], "cheia antes");
      // No gancho logo depois do BEGIN (r10 do Astra, P3): o prazo passa a ser o relógio do PostgreSQL nesse momento (depois do BEGIN,
      // antes do instantâneo), com as duas horas entre criação e prazo, e a vaga nova é criada antes de a primeira instrução sair.
      const vencerECriar = async () => {
        await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("WITH t AS (SELECT clock_timestamp() AS p) UPDATE festa_vaga_ofertas o SET prazo=t.p,criado_em=t.p-interval '2 hours' FROM t WHERE o.id=$1::uuid", [oNina]); });
        await naTela(c3, () => eq.comandarEquipe(fN.festaId, { chave: randomUUID(), versaoId: fN.versao, acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: fN.data, horaInicio: "09:00", horaFim: "13:00", confirmarAvisos: true }, gA.ctx())); };
      const durante = await noMeio(/REPEATABLE READ/, vencerECriar, () => listaDo(tokenNina));
      assert.ok(!durante.convites.some((c) => c.id === oNina), "vencido antes do instantâneo: fora da lista, nunca livre");
    }
    // B2b-3, r7 do Astra (P2): no meio da leitura da lista (logo depois da consulta das ofertas), o Xavi recusa pelo link e a Yara
    // aceita a única vaga. A lista do Xavi é de um instante só: o convite aberto sem aviso de espera, nunca aberto e cheio.
    {
      const xavi = await prestador("Xavi Adulto Sintético"), yara = await prestador("Yara Adulta Sintética");
      const tokenXavi = await contaDoApp(xavi, "Xavi Adulto Sintético", "1986-03-03");
      const fX = await festaFormal(A);
      const vx = await novaVaga(fX, "09:00", "13:00");
      const chX = await chamar(fX, vx, [xavi, yara]), oXavi = doConvite(chX, xavi).ofertaId;
      const segX = doConvite(chX, xavi).segredo!, segY = doConvite(chX, yara).segredo!;
      const termosX = (await publico({ acao: "ver", segredo: segX })).termos, termosY = (await publico({ acao: "ver", segredo: segY })).termos;
      const mexer = async () => {
        assert.equal((await naTela(c3, () => pub.responderConvitePublico({ acao: "recusar", segredo: segX, termos: termosX }))).situacao, "RECUSADA");
        assert.equal((await naTela(c3, () => pub.responderConvitePublico({ acao: "aceitar", segredo: segY, termos: termosY }))).situacao, "ACEITA");
      };
      const durante = await noMeio(/AS designadas/, mexer, () => listaDo(tokenXavi));
      assert.deepEqual(durante.convites.filter((c) => c.id === oXavi).map((c) => c.cheia ?? false), [false], "recusa e aceite durante a leitura: sem aviso de espera");
      assert.deepEqual((await listaDo(tokenXavi)).convites.filter((c) => c.id === oXavi), [], "depois: o convite recusado sai");
    }
    // B2b-3, r6 do Astra (P2): no meio da leitura da lista da Ugo, o buffet cria outra vaga igual e a Vera aceita a âncora. Sempre
    // houve uma vaga livre: o convite da Ugo fica sem aviso de espera. O ponto é logo depois da leitura das vagas do grupo (a
    // instrução conjunta, AS vagas, ou uma leitura avulsa das vagas da função); se não for atingido, o teste falha.
    {
      const ugo = await prestador("Ugo Adulto Sintético"), vera = await prestador("Vera Adulta Sintética");
      const tokenUgo = await contaDoApp(ugo, "Ugo Adulto Sintético", "1987-09-09");
      const fU = await festaFormal(A);
      const vu = await novaVaga(fU, "09:00", "13:00");
      const chU = await chamar(fU, vu, [ugo, vera]), oUgo = doConvite(chU, ugo).ofertaId, segVera = doConvite(chU, vera).segredo!;
      const termosVera = (await publico({ acao: "ver", segredo: segVera })).termos;
      let nova = "";
      const mexer = async () => {
        nova = (await naTela(c3, () => eq.comandarEquipe(fU.festaId, { chave: randomUUID(), versaoId: fU.versao, acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: fU.data, horaInicio: "09:00", horaFim: "13:00", confirmarAvisos: true }, gA.ctx()))).vagaId as string;
        assert.equal((await naTela(c3, () => pub.responderConvitePublico({ acao: "aceitar", segredo: segVera, termos: termosVera }))).situacao, "ACEITA");
      };
      const durante = await noMeio(/AS vagas|FROM festa_vagas v WHERE v\.empresa_id=\$1::uuid AND v\.festa_id=\$2::uuid AND v\.funcao=\$3/, mexer, () => listaDo(tokenUgo));
      assert.deepEqual((await um("SELECT vaga_id::text AS v FROM festa_vaga_aceites WHERE oferta_id = $1::uuid", [doConvite(chU, vera).ofertaId])).v, vu, "a Vera ficou com a âncora");
      assert.ok(nova, "a vaga nova existe");
      assert.deepEqual(durante.convites.filter((c) => c.id === oUgo).map((c) => c.cheia ?? false), [false], "vaga criada e âncora aceita durante a leitura: sem aviso de espera");
      assert.deepEqual((await listaDo(tokenUgo)).convites.filter((c) => c.id === oUgo).map((c) => c.cheia ?? false), [false], "depois: a vaga nova está livre");
    }
    // Duas contas do mesmo buffet: o convite da outra pessoa responde o mesmo 404 de um convite inexistente.
    const msg404 = async (ofertaId: string, token: string, acao = "ver") => {
      try { await peloApp(acao === "ver" ? { acao, ofertaId } : { acao, ofertaId, termos: "0".repeat(64) }, token); } catch (e) { return [(e as { status?: number }).status, (e as Error).message]; }
      return null;
    };
    for (const acao of ["ver", "aceitar", "recusar"]) {
      const inexistente = await msg404(randomUUID(), tokenEva, acao);
      assert.equal(inexistente?.[0], 404, acao);
      const antesEsp = await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oFabio]);
      assert.deepEqual(await msg404(oFabio, tokenEva, acao), inexistente, acao);
      assert.deepEqual(await msg404(oEva, tokenFabio, acao), inexistente, acao);
      assert.deepEqual(await msg404(oEva, tokenAna, acao), inexistente, acao);
      assert.deepEqual(await msg404(oAnaB.ofertaId, tokenEva, acao), inexistente, acao + " em outro buffet");
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oFabio]), antesEsp, acao + ": nada gravado");
    }
    const saiu = await peloApp({ acao: "recusar", ofertaId: oFabio, termos: vistoFabio.termos }, tokenFabio);
    assert.deepEqual(saiu, { situacao: "RECUSADA", saiuDaEspera: true });
    assert.deepEqual(await um("SELECT origem FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_RECUSADA'", [oFabio]), { origem: "SESSAO_APP" });

    // Espera com o prazo vencido, pela conta (r2 do Astra, P2): convite encerrado e VENCIDA com evento, sem ESPERA nem termos.
    const jo = await prestador("Jô Adulto Sintético"), ka = await prestador("Ká Adulta Sintética");
    const tokenKa = await contaDoApp(ka, "Ká Adulta Sintética", "1994-08-08");
    const vDG2 = await novaVaga(diurna, "09:00", "13:00");
    const chDia2 = await chamar(diurna, vDG2, [jo, ka]);
    assert.equal((await aceitarPeloLink(doConvite(chDia2, jo).segredo!)).situacao, "ACEITA");
    const oKa = doConvite(chDia2, ka).ofertaId;
    const vistoKa = await peloApp({ acao: "ver", ofertaId: oKa }, tokenKa);
    assert.equal((await peloApp({ acao: "aceitar", ofertaId: oKa, termos: vistoKa.termos }, tokenKa)).situacao, "ESPERA");
    await emTx(async () => {
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE festa_vaga_ofertas SET criado_em = clock_timestamp() - interval '2 hours', prazo = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [oKa]);
    });
    assert.deepEqual(await peloApp({ acao: "ver", ofertaId: oKa }, tokenKa), pub.CONVITE_ENCERRADO, "espera vencida");
    assert.deepEqual(await um("SELECT estado, motivo_fim FROM festa_vaga_ofertas WHERE id = $1::uuid", [oKa]), { estado: "VENCIDA", motivo_fim: "Prazo encerrado" });
    assert.deepEqual(await um("SELECT origem FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oKa]), { origem: "SISTEMA" });

    // Sessão encerrada DURANTE a espera pelo cadastro (r1 do Astra, P1): 401, nada sai e nada grava, ao ver e ao aceitar.
    const duda = await prestador("Duda Adulta Sintética");
    const vDia4 = await novaVaga(diurna, "15:00", "19:00");
    const oDuda = await oferta(diurna, vDia4, await reservaAprovada(diurna, vDia4, duda));
    const tokenDuda = await contaDoApp(duda, "Duda Adulta Sintética", "1992-02-02");
    const termosDuda = (await peloApp({ acao: "ver", ofertaId: oDuda.ofertaId }, tokenDuda)).termos;
    const pidTela = (c1 as unknown as { processID: number }).processID;
    const sessaoDuda = "pessoa_id = (SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid AND encerrado_em IS NULL)";
    for (const corpo of [{ acao: "ver" }, { acao: "aceitar", termos: termosDuda }, { acao: "recusar", termos: termosDuda }]) {
      const antes = await foto(vDia4);
      await c3.query("BEGIN");
      await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [duda]);
      const pendente = peloApp({ ...corpo, ofertaId: oDuda.ofertaId }, tokenDuda);
      pendente.catch(() => undefined);
      let esperando = false;
      for (let k = 0; k < 200 && !esperando; k++) {
        esperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pidTela])).rowCount;
        if (!esperando) await new Promise((ok) => setTimeout(ok, 25));
      }
      assert.ok(esperando, `${corpo.acao}: a tela espera o cadastro travado`);
      await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE encerrada_em IS NULL AND ${sessaoDuda}`, [duda]);
      await c3.query("COMMIT");
      await assert.rejects(pendente, erro(401), `${corpo.acao} com a sessão encerrada na espera`);
      assert.deepEqual(await foto(vDia4), antes, `${corpo.acao}: nada gravado`);
      // Sessão de volta para o próximo caso (só no banco descartável).
      await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = NULL, motivo_fim = NULL WHERE ${sessaoDuda}`, [duda]);
    }
    assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oDuda.ofertaId]), { estado: "ABERTA" });
    // Convite ABERTO de outra pessoa com os termos certos (r3 do Astra, P3): o mesmo 404 do inexistente; oferta, escala, aceite e eventos iguais.
    {
      for (const acao of ["ver", "aceitar", "recusar"]) {
        const inexistente = await msg404(randomUUID(), tokenEva, acao);
        const antes = { ...(await foto(vDia4)), ...(await um("SELECT estado, encerrada_em::text AS e FROM festa_vaga_ofertas WHERE id = $1::uuid", [oDuda.ofertaId])) };
        let pego: unknown[] | null = null;
        try { await peloApp(acao === "ver" ? { acao, ofertaId: oDuda.ofertaId } : { acao, ofertaId: oDuda.ofertaId, termos: termosDuda }, tokenEva); } catch (e) { pego = [(e as { status?: number }).status, (e as Error).message]; }
        assert.deepEqual(pego, inexistente, acao + " no convite aberto de outra pessoa");
        assert.deepEqual({ ...(await foto(vDia4)), ...(await um("SELECT estado, encerrada_em::text AS e FROM festa_vaga_ofertas WHERE id = $1::uuid", [oDuda.ofertaId])) }, antes);
      }
    }
    // Sessão encerrada enquanto a conta espera as tabelas da 181, num convite inexistente (r4 do Astra, P2): 401, não 404.
    {
      const r = await travado(() => c3.query("LOCK TABLE public.festa_vaga_aceites IN ACCESS EXCLUSIVE MODE"), () => peloApp({ acao: "ver", ofertaId: randomUUID() }, tokenDuda),
        () => c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE encerrada_em IS NULL AND ${sessaoDuda}`, [duda]));
      await assert.rejects(r.p, erro(401), "sessão encerrada na espera pela 181 com convite inexistente");
      await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = NULL, motivo_fim = NULL WHERE ${sessaoDuda}`, [duda]);
    }
    // Sessão que vence sozinha enquanto a conta espera as tabelas da 181, num convite inexistente (r5 do Astra na B1b, P3 9): o prazo
    // é conferido pelo relógio de depois da espera, não pelo início da transação. Nada muda na linha da sessão durante a espera.
    {
      const linhaDuda = async () => (await c3.query(`SELECT to_jsonb(s) AS l FROM equipe_app_sessoes s WHERE encerrada_em IS NULL AND ${sessaoDuda} ORDER BY 1::text`, [duda])).rows.map((x) => x.l);
      await c3.query(`UPDATE equipe_app_sessoes SET expira_em = clock_timestamp() + interval '3 seconds' WHERE encerrada_em IS NULL AND ${sessaoDuda}`, [duda]);
      const antesSessao = await linhaDuda();
      assert.equal(antesSessao.length, 1);
      const r = await travado(() => c3.query("LOCK TABLE public.festa_vaga_aceites IN ACCESS EXCLUSIVE MODE"), () => peloApp({ acao: "ver", ofertaId: randomUUID() }, tokenDuda),
        async () => {
          for (let k = 0; k < 100; k++) { if ((await um(`SELECT bool_and(clock_timestamp() >= expira_em) AS v FROM equipe_app_sessoes WHERE encerrada_em IS NULL AND ${sessaoDuda}`, [duda])).v) return; await dormir(100); }
          assert.fail("a sessão não venceu");
        });
      await assert.rejects(r.p, erro(401), "sessão vencida na espera pela 181 com convite inexistente");
      assert.deepEqual(await linhaDuda(), antesSessao, "a linha da sessão segue igual");
      await c3.query(`UPDATE equipe_app_sessoes SET expira_em = clock_timestamp() + interval '8 hours' WHERE encerrada_em IS NULL AND ${sessaoDuda}`, [duda]);
    }
    // Sessão que vence enquanto o aceite espera a própria linha da sessão (r4 do Astra, P2): 401, sem escala, aceite nem evento.
    {
      const teo = await prestador("Téo Adulto Sintético");
      const vT = await novaVaga(diurna, "15:00", "19:00");
      const oTeo = await oferta(diurna, vT, await reservaAprovada(diurna, vT, teo));
      const tokenTeo = await contaDoApp(teo, "Téo Adulto Sintético", "1990-10-10");
      const sessaoTeo = "pessoa_id = (SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid AND encerrado_em IS NULL)";
      const termosTeo = (await peloApp({ acao: "ver", ofertaId: oTeo.ofertaId }, tokenTeo)).termos;
      const antesT = await foto(vT);
      await c3.query(`UPDATE equipe_app_sessoes SET expira_em = clock_timestamp() + interval '3 seconds' WHERE encerrada_em IS NULL AND ${sessaoTeo}`, [teo]);
      const r = await travado(() => c3.query(`SELECT 1 FROM equipe_app_sessoes WHERE encerrada_em IS NULL AND ${sessaoTeo} FOR UPDATE`, [teo]),
        () => peloApp({ acao: "aceitar", ofertaId: oTeo.ofertaId, termos: termosTeo }, tokenTeo),
        async () => {
          for (let k = 0; k < 100; k++) { if ((await um(`SELECT bool_and(clock_timestamp() >= expira_em) AS v FROM equipe_app_sessoes WHERE ${sessaoTeo}`, [teo])).v) return; await dormir(100); }
          assert.fail("a sessão não venceu");
        });
      await assert.rejects(r.p, erro(401), "sessão vencida durante a espera pela própria linha");
      assert.deepEqual(await foto(vT), antesT);
    }
    // Espera vencendo enquanto a conta espera o cadastro (r3 do Astra, P3): convite encerrado, VENCIDA com evento.
    {
      const leo = await prestador("Léo Adulto Sintético"), mel = await prestador("Mel Adulta Sintética");
      const tokenMel = await contaDoApp(mel, "Mel Adulta Sintética", "1994-09-09");
      const vDG3 = await novaVaga(diurna, "09:00", "13:00");
      const chDia3 = await chamar(diurna, vDG3, [leo, mel]);
      assert.equal((await aceitarPeloLink(doConvite(chDia3, leo).segredo!)).situacao, "ACEITA");
      const oMel = doConvite(chDia3, mel).ofertaId;
      const vistoMel = await peloApp({ acao: "ver", ofertaId: oMel }, tokenMel);
      assert.equal((await peloApp({ acao: "aceitar", ofertaId: oMel, termos: vistoMel.termos }, tokenMel)).situacao, "ESPERA");
      await prazoCurto(oMel);
      const r = await travado(travarCadastro(mel), () => peloApp({ acao: "ver", ofertaId: oMel }, tokenMel), ateVencer(oMel));
      assert.deepEqual(await r.p, pub.CONVITE_ENCERRADO, "espera vencida durante a espera pelo cadastro");
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oMel]), { estado: "VENCIDA" });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oMel])).n), 1);
    }

    // Buffet suspenso e sessão encerrada enquanto a conta esperava a empresa (r2 do Astra, P2): 401, não "convite encerrado".
    {
      const pidTela2 = (c1 as unknown as { processID: number }).processID;
      const sessaoAnaB = "pessoa_id = (SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid AND encerrado_em IS NULL)";
      const antesB = await foto(vB);
      await c3.query("BEGIN");
      await c3.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", [B]);
      const pendente = peloApp({ acao: "ver", ofertaId: oAnaB.ofertaId }, tokenAnaB);
      pendente.catch(() => undefined);
      let esperando = false;
      for (let k = 0; k < 200 && !esperando; k++) {
        esperando = !!(await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [pidTela2])).rowCount;
        if (!esperando) await new Promise((ok) => setTimeout(ok, 25));
      }
      assert.ok(esperando, "a conta espera a empresa travada");
      await c3.query("SET LOCAL session_replication_role = replica");
      await c3.query("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid", [B]);
      await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE encerrada_em IS NULL AND ${sessaoAnaB}`, [anaB]);
      await c3.query("COMMIT");
      await assert.rejects(pendente, erro(401), "buffet suspenso com a sessão encerrada na espera");
      assert.deepEqual(await foto(vB), antesB);
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query("UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid", [B]);
        await c3.query(`UPDATE equipe_app_sessoes SET encerrada_em = NULL, motivo_fim = NULL WHERE ${sessaoAnaB}`, [anaB]);
      });
    }

    // Convite de chamada já lido como vencido, ainda ABERTA no banco (B1b-3, P2 do Astra na r4 da B1b-2): o aceite pela conta trava
    // só o próprio cadastro, não espera o de um terceiro com convite na vaga candidata, responde convite encerrado e grava um só evento.
    {
      const fV = await festaFormal(A);
      const vV = await novaVaga(fV, "15:00", "19:00");
      const gui = await prestador("Gui Vencido Sintético"), lia = await prestador("Lia Terceira Sintética");
      const tokenGui = await contaDoApp(gui, "Gui Vencido Sintético", "1992-02-02");
      const chV = await chamar(fV, vV, [gui, lia]);
      const oGui = doConvite(chV, gui).ofertaId;
      const vistoGui = await peloApp({ acao: "ver", ofertaId: oGui }, tokenGui);
      assert.equal(vistoGui.situacao, "ABERTA");
      await prazoCurto(oGui);
      await ateVencer(oGui)();
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oGui]), { estado: "ABERTA" }, "vencido só pelo relógio");
      let pendente: ReturnType<typeof peloApp> | null = null;
      let esperou = false;
      await c3.query("BEGIN");
      try {
        await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [lia]);
        pendente = peloApp({ acao: "aceitar", ofertaId: oGui, termos: vistoGui.termos }, tokenGui);
        pendente.catch(() => undefined);
        const marca = Symbol("esperou");
        esperou = (await Promise.race([pendente, dormir(4000).then(() => marca)])) === marca;
      } finally { await c3.query("ROLLBACK"); }
      assert.equal(esperou, false, "o aceite vencido não espera o cadastro de terceiro");
      assert.equal((await pendente!).situacao, pub.CONVITE_ENCERRADO.situacao);
      assert.deepEqual(await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oGui]), { estado: "VENCIDA" });
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_VENCIDA'", [oGui])).n), 1);
    }

    // Sessão encerrada: 401, mesmo para um convite que ela já viu.
    await c3.query("UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE pessoa_id = (SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid AND encerrado_em IS NULL)", [bia]);
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oBiaDia.ofertaId }, tokenBia), erro(401));
    // Vínculo encerrado pelo buffet: o convite some da conta (404) e o link continua respondendo.
    await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em = clock_timestamp(), motivo_fim = 'ENCERRADO_PELO_BUFFET' WHERE prestador_id = $1::uuid AND encerrado_em IS NULL", [anaB]);
    await assert.rejects(peloApp({ acao: "ver", ofertaId: oAnaB.ofertaId }, tokenAnaB), (e) => [401, 404].includes((e as { status?: number }).status ?? 0));
    assert.equal((await publico({ acao: "ver", segredo: oAnaB.segredo })).situacao, "ABERTA");
  } finally {
    await encerrarDescartavel(c1); await encerrarDescartavel(c3);
  }
});
