import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import ts from "typescript";
import type { Client } from "pg";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { hashSnapshotContrato } from "../contratos/services/snapshot-core.ts";
import { cliente, cod, comercial, empresa, executor, fechamento, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";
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

type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type R = Record<string, unknown>;
type Entrou = { resposta: R & { situacao: string }; sessao: null | { token: string; expiraEm: Date } };
type Conta = { entrarNoApp(raw: unknown, token: string | null): Promise<Entrou>; sairDoApp(raw: unknown, token: string | null): Promise<{ encerradas: number }>; atualizarDadosDoApp(raw: unknown, token: string | null): Promise<{ alterados: number }> };
type Item = R & { buffet: string; funcao: string; inicio: string; valorCentavos: number | null; compensacaoCentavos: number | null };
type Leitura = { consultarApp(token: string | null): Promise<{ renovadaAte: Date | null; dados: { primeiroNome: string; pessoa: R; buffets: { nome: string }[]; aparelhos: { este: boolean }[]; convites: Item[]; espera: Item[]; agenda: (Item & { mudou: boolean })[] } }> };
type Painel = { consultarAcessoAoApp(id: string, ctx: Ctx): Promise<R & { disponivel: boolean }>; comandarAcessoAoApp(id: string, raw: unknown, ctx: Ctx): Promise<R & { segredo?: string }> };
type Conv = { comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ vagaId: string; revisao: number; lista: string }> }> };
type Eq = { comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };

const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
/** CPF sintético válido e único. */
let seq = Number(BigInt("0x" + randomBytes(5).toString("hex")) % 100_000_000n);
function cpf() {
  const d = String(100_000_000 + ++seq).slice(0, 9).split("").map(Number);
  for (const n of [9, 10]) { const s = d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0); d.push(((s * 10) % 11) % 10); }
  return d.join("");
}
const anos = (n: number, dias = 0) => { const h = new Date(Date.now() - 3 * 3_600_000 + dias * 86_400_000); return String(h.getUTCFullYear() - n) + h.toISOString().slice(4, 10).replace("-02-29", "-02-28"); };

/**
 * Aplicativo do freelancer (M02-F5a) pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL, com dados COMMITADOS e duas conexões (duas telas).
 * Roda no modelo 171 e, sem a 171 (modelo 170), prova indisponível sem erro de SQL. Fixtures 100% sintéticas (as de contrato e plano
 * seguem convites.postgres.test.ts). Todo o console é capturado: nenhum segredo, CPF ou cookie pode aparecer em log nem no histórico.
 */
test("M02-F5a: link, cadastro, sessão, leitura e painel do aplicativo pelos serviços reais", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const c1 = await conectarDescartavel();
  const c2 = await conectarDescartavel({ travar: false });
  const c3 = await conectarDescartavel({ travar: false });
  const global = globalThis as { __kidmaisPgPool?: unknown };
  const tela = new AsyncLocalStorage<Client>();
  global.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v),
    connect: async () => { const c = tela.getStore() ?? c1; return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }; } };
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  const log: string[] = [], segredos: string[] = [];
  const originais = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = (...a: unknown[]) => { log.push(format(...a)); originais[k](...a); };
  try {
    const conta = exigirCjs(resolve(raiz, "lib/equipe-app/conta.ts")) as Conta;
    const leitura = exigirCjs(resolve(raiz, "lib/equipe-app/leitura.ts")) as Leitura;
    const painel = exigirCjs(resolve(raiz, "lib/equipe-app/painel.ts")) as Painel;
    const cv = exigirCjs(resolve(raiz, "lib/equipe/convites.ts")) as Conv;
    const eq = exigirCjs(resolve(raiz, "lib/equipe/service.ts")) as Eq;
    const planos = exigirCjs(resolve(raiz, "lib/assinatura/limites-usuarios.ts")) as Planos;
    const { versaoVigente } = exigirCjs(resolve(raiz, "lib/cadastro/documentos-legais.ts")) as { versaoVigente(d: string): { versao: string } };
    const { TERMOS_APP_VERSAO } = exigirCjs(resolve(raiz, "lib/equipe-app/textos.ts")) as { TERMOS_APP_VERSAO: string };
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];

    // ---------------------------------------------------------------- fixtures (as de convites.postgres.test.ts)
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
    const nomeA = "Buffet Aplicativo A " + cod("a"), nomeB = "Buffet Aplicativo B " + cod("b");
    const { A, B, C, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, nomeA), B = await empresa(c3, nomeB), C = await empresa(c3, "Buffet Aplicativo C " + cod("c"));
      return { A, B, C, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operador A");
    const verA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR"], "Consulta A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    const gC = await pessoa(C, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão C");
    type P = typeof gA;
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
    async function plano(e: string, nome: "ESSENCIAL" | "PROFISSIONAL" | "PREMIUM", dono: string) {
      await emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        const k = (await c3.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
          VALUES ($1, gen_random_uuid(), $2, 'MENSAL', 'teste-171', 9700, 9700, $3) RETURNING id::text AS id`, [e, nome, dono])).rows[0].id;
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
    assert.equal(await plano(C, "PREMIUM", gC.u), "premium");

    const prestador = async (nome: string, g: P = gA, tipo = "PESSOA") => (await eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo, funcoes: ["Monitor"], nome, telefone: "61988887777" }, g.ctx())).prestadorId;
    const emitir = async (id: string, g: P = gA, c = c1) => { const r = await naTela(c, () => painel.comandarAcessoAoApp(id, { acao: "emitir" }, g.ctx())); assert.match(r.segredo!, /^[A-Za-z0-9_-]{43}$/); segredos.push(r.segredo!); return r.segredo!; };
    const entrar = async (raw: R, token: string | null = null, c = c1) => { const r = await naTela(c, () => conta.entrarNoApp(raw, token)); if (r.sessao) segredos.push(r.sessao.token); return r; };
    const ver = async (segredo: string, token: string | null = null) => (await entrar({ acao: "ver", segredo }, token)).resposta;
    // Com a 178 o cadastro exige endereço (endereco.ts); antes dela o campo não existe. Endereço sintético, igual ao de pedidos.postgres.test.ts.
    let com178 = false;
    const endereco = { cep: "70000-000", logradouro: "Quadra Sintética 1", numero: "S/N", complemento: "", bairro: "Asa Teste", cidade: "Brasília", uf: "df" };
    const dados = (extra: R = {}) => ({ nome: "Ana Souza Sintética", cpf: cpf(), email: "Ana@Aplicativo.Test", telefone: "(61) 98888-7777", nascimento: "1995-03-10", aceite: true,
      termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao, ...(com178 ? { endereco } : {}), ...extra });
    const cadastrar = (segredo: string, extra: R = {}, token: string | null = null, c = c1) => entrar({ acao: "cadastrar", segredo, ...dados(extra) }, token, c);

    if (!(await um("SELECT to_regclass('public.equipe_pessoas') IS NOT NULL AS ok")).ok) {
      await t.test("sem a 171: entrada indisponível, sem sessão, painel não mostra e comando dá 503, sem erro de SQL", async () => {
        const id = await prestador("Ana Sem171"), s = randomBytes(32).toString("base64url");
        assert.equal((await ver(s)).situacao, "INDISPONIVEL");
        await assert.rejects(leitura.consultarApp(s), erro(401));
        assert.deepEqual(await conta.sairDoApp({}, s), { encerradas: 0 });
        assert.deepEqual(await painel.consultarAcessoAoApp(id, gA.ctx()), { disponivel: false });
        await assert.rejects(painel.comandarAcessoAoApp(id, { acao: "emitir" }, gA.ctx()), erro(503));
        assert.ok(!/42P01|does not exist/i.test(log.join("\n")));
      });
      return;
    }
    com178 = (await um("SELECT to_regclass('public.equipe_cadastro_codigos') IS NOT NULL AND to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL AND to_regclass('public.equipe_pessoa_enderecos') IS NOT NULL AS ok")).ok === true;
    const contar = async (tabela: string) => Number((await um("SELECT count(*) AS n FROM " + tabela)).n);
    const ativacoes = async (prestadorId: string) => Number((await um("SELECT ativacoes FROM equipe_app_links WHERE prestador_id=$1 AND encerrado_em IS NULL", [prestadorId])).ativacoes);

    let ana = "", tokenAna = "", anaB = "";
    const cpfAna = cpf();
    await t.test("cadastro pelo link: ver não grava, cadastro cria conta, vínculo e sessão de 30 dias, e o link vale para dois aparelhos", async () => {
      ana = await prestador("Ana Souza");
      const s = await emitir(ana);
      const antes = [await contar("equipe_app_eventos"), await contar("equipe_app_sessoes")];
      const v = await ver(s);
      assert.deepEqual(v, { situacao: "CADASTRAR", buffet: nomeA, nome: "Ana", cadastro: { nome: "Ana Souza", telefone: v.cadastro && (v.cadastro as R).telefone, ...(com178 ? { comEndereco: true } : {}) } });
      assert.deepEqual([await contar("equipe_app_eventos"), await contar("equipe_app_sessoes")], antes);
      assert.equal(await ativacoes(ana), 0);
      const r = await cadastrar(s, { cpf: cpfAna.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") });
      assert.equal(r.resposta.situacao, "PRONTO");
      tokenAna = r.sessao!.token;
      assert.ok(Math.abs(r.sessao!.expiraEm.getTime() - Date.now() - 30 * 86_400_000) < 60_000);
      const p = await um("SELECT cpf,email,telefone,responsavel_nome FROM equipe_pessoas WHERE cpf=$1", [cpfAna]);
      assert.deepEqual(p, { cpf: cpfAna, email: "ana@aplicativo.test", telefone: "61988887777", responsavel_nome: null });
      assert.equal((await ver(s, tokenAna)).situacao, "JA_ENTROU");
      assert.equal(await ativacoes(ana), 1, "abrir de novo no mesmo aparelho não gasta ativação");
      // Segundo aparelho: entra na mesma conta; terceiro: link gasto.
      assert.equal((await ver(s)).situacao, "ENTRAR");
      const segundo = await entrar({ acao: "entrar", segredo: s, como: "ENTRAR" });
      assert.ok(segundo.sessao);
      assert.equal((await ver(s)).situacao, "INDISPONIVEL");
      assert.equal((await entrar({ acao: "entrar", segredo: s, como: "ENTRAR" })).resposta.situacao, "INDISPONIVEL");
      assert.equal((await ver(s, tokenAna)).situacao, "JA_ENTROU", "link gasto segue de atalho no aparelho que já entrou");
      assert.equal((await leitura.consultarApp(tokenAna)).dados.aparelhos.length, 2);
    });

    await t.test("cadastro: cada dado errado tem mensagem própria e nada fica gravado; 16 e 17 exigem responsável", async () => {
      const id = await prestador("Bia Lima"), s = await emitir(id);
      const antes = [await contar("equipe_pessoas"), await contar("equipe_app_eventos")];
      const casos: [R, RegExp][] = [[{ nome: "Bia" }, /nome completo/], [{ cpf: "11111111111" }, /CPF/], [{ email: "bia" }, /e-mail/], [{ email: "a@b.c" }, /e-mail/], [{ telefone: "123" }, /telefone/], [{ nascimento: "2001-02-30" }, /nascimento/],
        [{ nascimento: "1850-01-01" }, /nascimento/], [{ nascimento: anos(16, 1) }, /16 anos ou mais/], [{ nascimento: anos(17) }, /responsável por você/],
        [{ nascimento: anos(18, 1), responsavelNome: "Mãe da Bia", responsavelTelefone: "61977776666", responsavelAutoriza: false }, /responsável por você/], [{ aceite: false }, /aceite/]];
      for (const [extra, re] of casos) await assert.rejects(cadastrar(s, extra), erro(400, re), JSON.stringify(extra));
      await assert.rejects(cadastrar(s, { termosVersao: "antiga" }), erro(409, /atualizados/));
      await assert.rejects(cadastrar(s, { cpf: cpfAna }), erro(409, /Já existe uma conta/));
      assert.deepEqual([await contar("equipe_pessoas"), await contar("equipe_app_eventos"), await ativacoes(id)], [...antes, 0]);
      // Exatamente 16 anos hoje, com responsável.
      const cpfMenor = cpf(), nascMenor = anos(16);
      const r = await cadastrar(s, { cpf: cpfMenor, nascimento: nascMenor, responsavelNome: "Carla Lima", responsavelTelefone: "61977776666", responsavelAutoriza: true });
      const d = (await leitura.consultarApp(r.sessao!.token)).dados;
      assert.equal(d.pessoa.menorDeIdade, true);
      assert.equal(d.pessoa.responsavel, "Carla Lima");
      // A 178 e as seguintes acrescentam campos (endereço, exclusão, contato); CPF e nascimento nunca voltam em nenhuma delas.
      // r1 do Astra (P2): a busca desce em todos os níveis, e só os campos conhecidos da 178 em diante podem somar-se aos de base.
      const base = ["email", "menorDeIdade", "nome", "parcial", "responsavel", "telefone"], chaves = Object.keys(d.pessoa).sort();
      const todas = (o: unknown): string[] => o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [k, ...todas(v)]) : [];
      assert.ok(!todas(d.pessoa).some((k) => /cpf|nascimento/i.test(k)), "CPF e nascimento nunca voltam");
      const texto = JSON.stringify(d.pessoa);
      assert.ok(!texto.includes(cpfMenor) && !texto.includes(nascMenor), "nem o valor do CPF ou do nascimento, em campo nenhum");
      const extras = com178 ? ["comEndereco", "contatoAutorizado", "endereco", "podeExcluir"] : [];
      assert.deepEqual(chaves.filter((k) => !extras.includes(k)), base);
      const pa = await painel.consultarAcessoAoApp(id, gA.ctx());
      assert.deepEqual([pa.menorDeIdade, pa.responsavel], [true, { nome: "Carla Lima", telefone: "61977776666" }]);
      assert.equal((await painel.consultarAcessoAoApp(id, opA.ctx())).responsavel, null, "contato do responsável só para a Gestão");
      // 18 anos hoje: não pede nem guarda responsável, mesmo se vier.
      const m = await prestador("Caio Maior"), sm = await emitir(m), cp = cpf();
      await cadastrar(sm, { cpf: cp, nascimento: anos(18), responsavelNome: "Não Guardar", responsavelTelefone: "61977776666", responsavelAutoriza: true });
      assert.equal((await um("SELECT responsavel_nome FROM equipe_pessoas WHERE cpf=$1", [cp])).responsavel_nome, null);
    });

    await t.test("dois buffets, uma conta: ligar exige o link com a sessão aberta e a posse do link de um buffet nunca mostra o outro", async () => {
      anaB = await prestador("Ana no B", gB);
      const sB = await emitir(anaB, gB);
      await assert.rejects(cadastrar(sB, { cpf: cpfAna }), erro(409, /Já existe uma conta/));
      assert.equal((await ver(sB, tokenAna)).situacao, "LIGAR");
      await assert.rejects(entrar({ acao: "entrar", segredo: sB, como: "ENTRAR" }, tokenAna), erro(409));
      const r = await entrar({ acao: "entrar", segredo: sB, como: "LIGAR" }, tokenAna);
      assert.deepEqual([r.resposta.situacao, r.sessao], ["PRONTO", null], "liga na sessão que já existe");
      assert.deepEqual((await leitura.consultarApp(tokenAna)).dados.buffets.map((b) => b.nome).sort(), [nomeA, nomeB].sort());
      // O próprio buffet B abre o link que gerou: entra só no que é dele.
      const espiao = await entrar({ acao: "entrar", segredo: sB, como: "ENTRAR" });
      assert.deepEqual((await leitura.consultarApp(espiao.sessao!.token)).dados.buffets.map((b) => b.nome), [nomeB]);
      // Outro cadastro no mesmo buffet, e link de outra pessoa com sessão aberta.
      const dupla = await emitir(await prestador("Ana repetida"));
      assert.equal((await ver(dupla, tokenAna)).situacao, "OUTRO_CADASTRO");
      const caio = await prestador("Caio Dias"), sc = await emitir(caio);
      await cadastrar(sc);
      assert.equal((await ver(sc, tokenAna)).situacao, "OUTRA_CONTA");
      await assert.rejects(entrar({ acao: "entrar", segredo: sc, como: "ENTRAR" }, tokenAna), erro(409));
    });

    await t.test("leitura: convites abertos e agenda só dos buffets abertos na sessão, com valor e sem o nome da festa", async () => {
      const cmdEq = (p: { festaId: string; versao: string }, corpo: R, g: P) => eq.comandarEquipe(p.festaId, { chave: randomUUID(), versaoId: p.versao, confirmarAvisos: true, ...corpo }, g.ctx());
      async function vagaCom(g: P, e: string, pr: string, valor: number, convite: boolean) {
        const p = await festaFormal(e);
        const vagaId = (await cmdEq(p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: p.data, horaInicio: "15:00", horaFim: "19:00" }, g)).vagaId as string;
        if (!convite) { await cmdEq(p, { acao: "designar", vagaId, revisao: 1, prestadorId: pr, valorCentavos: valor }, g); return { p, vagaId, reservaId: "" }; }
        const cmd = async (corpo: R) => { const v = (await cv.consultarConvitesDaFesta(p.festaId, g.ctx())).vagas.find((x) => x.vagaId === vagaId)!; return cv.comandarConvites(p.festaId, { chave: randomUUID(), versaoId: p.versao, vagaId, revisao: v.revisao, ...corpo }, g.ctx()); };
        const lista = async () => (await cv.consultarConvitesDaFesta(p.festaId, g.ctx())).vagas.find((x) => x.vagaId === vagaId)!.lista;
        const { reservaId } = await cmd({ acao: "adicionar_reserva", prestadorId: pr, lista: await lista() }) as { reservaId: string };
        await cmd({ acao: "aprovar_reserva", reservaId, valorCentavos: valor, compensacaoCentavos: 5000, lista: await lista() });
        const aprovacao = (await um("SELECT aprovacao_id::text AS a FROM festa_vaga_reservas WHERE id=$1", [reservaId])).a;
        const o = await cmd({ acao: "criar_oferta", reservaId, aprovacao, prazoMinutos: 120, confirmarAvisos: true, conflitosVistos: [] }) as { ofertaId: string; segredo: string };
        segredos.push(o.segredo);
        return { p, vagaId, reservaId, ofertaId: o.ofertaId };
      }
      const ca = await vagaCom(gA, A, ana, 18000, true), cb = await vagaCom(gB, B, anaB, 22000, true);
      await vagaCom(gA, A, ana, 15000, false);
      const d = (await leitura.consultarApp(tokenAna)).dados;
      assert.deepEqual(d.convites.map((c) => [c.buffet, c.valorCentavos, c.compensacaoCentavos]).sort(), [[nomeA, 18000, 5000], [nomeB, 22000, 5000]].sort());
      assert.deepEqual(d.agenda.map((a) => [a.buffet, a.funcao, a.mudou]), [[nomeA, "Monitor", false]]);
      assert.ok(!JSON.stringify(d).includes("Família"), "sem nome da família");
      // A quantidade de consultas não cresce com a quantidade de festas.
      const consultas = async () => { let n = 0; const q = c1.query; (c1 as { query: unknown }).query = (...a: unknown[]) => { n++; return (q as (...x: unknown[]) => unknown).apply(c1, a); }; try { await leitura.consultarApp(tokenAna); } finally { (c1 as { query: unknown }).query = q; } return n; };
      const umaFesta = await consultas();
      for (let i = 0; i < 3; i++) await vagaCom(gA, A, ana, 16000, false);
      assert.equal((await leitura.consultarApp(tokenAna)).dados.agenda.length, 4);
      assert.equal(await consultas(), umaFesta);
      // Nem com a quantidade de convites individuais abertos da mesma empresa (r10 e r11 do Astra, P3; r1 da correção, P3): com a
      // pessoa de 16 anos nos turnos, a trava da noite consulta o banco uma vez por empresa (A e B), não por convite. Os turnos são
      // de dia: nenhum convite ganha a trava. Nascimento e convites extras devolvidos depois.
      const menor = (sim: boolean) => emTx(async () => {
        await c3.query("SET LOCAL session_replication_role = replica");
        await c3.query(`UPDATE equipe_pessoas SET nascimento=$2::date,responsavel_nome=$3,responsavel_telefone=$4,responsavel_autorizou_em=CASE WHEN $3::text IS NULL THEN NULL ELSE clock_timestamp() END
          WHERE id=(SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id=$1::uuid ORDER BY encerrado_em DESC NULLS FIRST LIMIT 1)`,
          sim ? [ana, anos(16, -1), "Carla Lima", "61977776666"] : [ana, "1995-03-10", null, null]);
      });
      await menor(true);
      try {
        const comMenor = await consultas();
        assert.equal(comMenor, umaFesta + 2, "menor nos turnos: uma consulta da noite por empresa");
        const extras = [];
        for (let i = 0; i < 3; i++) extras.push(await vagaCom(gA, A, ana, 17000, true));
        const cinco = (await leitura.consultarApp(tokenAna)).dados.convites;
        assert.deepEqual([cinco.length, cinco.filter((c) => c.menorNoturno).length], [5, 0], "de dia, sem trava");
        assert.equal(await consultas(), comMenor);
        for (const x of extras) await cv.comandarConvites(x.p.festaId, { chave: randomUUID(), versaoId: x.p.versao, acao: "revogar_oferta", vagaId: x.vagaId, ofertaId: x.ofertaId, motivo: "Fim do teste" }, gA.ctx());
      } finally { await menor(false); }
      assert.equal((await leitura.consultarApp(tokenAna)).dados.convites.length, 2);
      assert.equal(await consultas(), umaFesta, "adulta: a trava da noite não consulta");
      // Sessão aberta só pelo link do B não vê nada do A.
      const s2 = await emitir(anaB, gB), so = (await entrar({ acao: "entrar", segredo: s2, como: "ENTRAR" })).sessao!.token;
      const db = (await leitura.consultarApp(so)).dados;
      assert.deepEqual([db.convites.map((c) => c.buffet), db.agenda.length], [[nomeB], 0]);
      assert.ok(!JSON.stringify(db).includes(nomeA));
      // B2b-2: convite na lista de espera vem em `espera`, fora de `convites`, na ordem da fila. Vencido, ou com a pessoa já escalada
      // em outra vaga da mesma função na festa, sai. A sessão só do B não vê a espera do A. Antes da 175 não há espera: vem vazia.
      const com175 = (await um("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='festa_vaga_ofertas' AND column_name='chamada_id') AS ok")).ok;
      if (!com175) assert.deepEqual((await leitura.consultarApp(tokenAna)).dados.espera, []);
      else {
        const w1 = await vagaCom(gA, A, ana, 17000, true), w2 = await vagaCom(gA, A, ana, 19000, true);
        const paraEspera = (id: string, s: number) => emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET estado='ESPERA',encerrada_em=clock_timestamp()-make_interval(secs=>$2),chamada_id=gen_random_uuid() WHERE id=$1", [id, s]); });
        await paraEspera(w2.ofertaId!, 60); await paraEspera(w1.ofertaId!, 30);
        let dw = (await leitura.consultarApp(tokenAna)).dados;
        assert.deepEqual(dw.espera.map((c) => [c.id, c.buffet, c.valorCentavos, c.compensacaoCentavos]), [[w2.ofertaId, nomeA, 19000, 5000], [w1.ofertaId, nomeA, 17000, 5000]]);
        assert.ok(!dw.convites.some((c) => c.id === w1.ofertaId || c.id === w2.ofertaId), "a espera não é convite para responder");
        assert.deepEqual((await leitura.consultarApp(so)).dados.espera, []);
        // Outra vaga de Monitor na mesma festa, em outro turno (r2 do Astra, P2): no mesmo turno o serviço já revoga a espera, e o
        // teste passaria sem o filtro da leitura. A oferta continua em ESPERA no banco; quem a tira da lista é a escala nova.
        const outra = (await cmdEq(w2.p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: w2.p.data, horaInicio: "10:00", horaFim: "13:00" }, gA)).vagaId as string;
        await cmdEq(w2.p, { acao: "designar", vagaId: outra, revisao: 1, prestadorId: ana, valorCentavos: 19000 }, gA);
        assert.deepEqual(await um("SELECT estado,prazo>clock_timestamp() AS no_prazo FROM festa_vaga_ofertas WHERE id=$1", [w2.ofertaId]), { estado: "ESPERA", no_prazo: true });
        // A agenda devolve o id da designação (r10 do Astra, P2), não o da vaga.
        const escalaEm = async (vagaId: string) => (await um("SELECT id::text FROM festa_designacoes WHERE vaga_id=$1::uuid AND prestador_id=$2::uuid AND fim_vigencia IS NULL", [vagaId, ana])).id as string;
        const dOutra = await escalaEm(outra);
        // Vencida: criação, aceite e prazo recuam juntos, com as mesmas duas horas de validade (CHECK do prazo da 168).
        await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica");
          await c3.query("UPDATE festa_vaga_ofertas SET criado_em=clock_timestamp()-interval '3 hours',encerrada_em=clock_timestamp()-interval '2 hours',prazo=clock_timestamp()-interval '1 hour' WHERE id=$1", [w1.ofertaId]); });
        dw = (await leitura.consultarApp(tokenAna)).dados;
        // B2b-3 (r8 do Astra, P2): a escala nova é em outro turno, fora do grupo da oferta; pela regra do link, a w2 segue na fila.
        assert.deepEqual(dw.espera.map((c) => c.id), [w2.ofertaId], "vencida sai; escalada em outro turno da mesma função segue na espera");
        assert.deepEqual([dw.agenda.length, dw.agenda.some((e) => e.id === dOutra)], [5, true], "a escala em outro turno vai para a agenda");
        // Escalada numa vaga do mesmo grupo (mesmo turno, mesmos termos): sai da espera.
        const mesma = (await cmdEq(w2.p, { acao: "criar_vaga", funcao: "Monitor", tarefas: "Recreação", data: w2.p.data, horaInicio: "15:00", horaFim: "19:00" }, gA)).vagaId as string;
        await cmdEq(w2.p, { acao: "designar", vagaId: mesma, revisao: 1, prestadorId: ana, valorCentavos: 19000, confirmarAvisos: true }, gA);
        const dMesma = await escalaEm(mesma);
        dw = (await leitura.consultarApp(tokenAna)).dados;
        assert.deepEqual(dw.espera, [], "escalada no mesmo grupo sai da espera");
        assert.deepEqual([dw.agenda.length, dw.agenda.some((e) => e.id === dOutra), dw.agenda.some((e) => e.id === dMesma)], [6, true, true], "as duas escalas novas na agenda (r9 do Astra, P2)");
      }
      // Convite que deixou de valer some: revogado pelo buffet e vaga alterada.
      await cv.comandarConvites(cb.p.festaId, { chave: randomUUID(), versaoId: cb.p.versao, acao: "revogar_oferta", vagaId: cb.vagaId, ofertaId: cb.ofertaId, motivo: "Mudou o plano" }, gB.ctx());
      await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE festa_vaga_ofertas SET termos_hash=$2 WHERE id=$1", [ca.ofertaId, "0".repeat(64)]); });
      assert.deepEqual((await leitura.consultarApp(tokenAna)).dados.convites, []);
    });

    await t.test("sessão: renova no uso depois de uma hora, vence em 30 dias parada, sair e sair dos outros", async () => {
      assert.equal((await leitura.consultarApp(tokenAna)).renovadaAte, null, "uso recente não regrava");
      const mover = (t2: string, idade: string) => emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE equipe_app_sessoes SET criada_em=criada_em-$2::interval,ultima_atividade_em=ultima_atividade_em-$2::interval,expira_em=expira_em-$2::interval WHERE token_hash=$1", [createHash("sha256").update(t2).digest("hex"), idade]); });
      await mover(tokenAna, "29 days");
      const r = (await leitura.consultarApp(tokenAna)).renovadaAte;
      assert.ok(r && Math.abs(r.getTime() - Date.now() - 30 * 86_400_000) < 60_000);
      const id = await prestador("Davi Rocha"), s = await emitir(id), um1 = (await cadastrar(s)).sessao!.token, dois = (await entrar({ acao: "entrar", segredo: s, como: "ENTRAR" })).sessao!.token;
      assert.deepEqual(await conta.sairDoApp({ outros: true }, um1), { encerradas: 1 });
      await assert.rejects(leitura.consultarApp(dois), erro(401));
      assert.deepEqual(await conta.atualizarDadosDoApp({ nome: "Davi Rocha Neto", email: "davi@aplicativo.test", telefone: "61911112222" }, um1), { alterados: 3 });
      await assert.rejects(conta.atualizarDadosDoApp({ nome: "Davi", email: "davi@aplicativo.test", telefone: "61911112222" }, um1), erro(400));
      await assert.rejects(conta.atualizarDadosDoApp({ nome: "Davi Rocha", email: "a@b.c", telefone: "61911112222" }, um1), erro(400, /e-mail/));
      // Conta dos termos anteriores: recebe o convite para aceitar os novos, mesmo sem a 178 (sem endereço), e ele some depois do aceite.
      assert.equal("aceiteNovo" in (await leitura.consultarApp(um1)).dados.pessoa, false);
      await c3.query("UPDATE equipe_pessoas SET termos_versao='2026-12-22-minuta4' WHERE id=(SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE prestador_id=$1::uuid AND encerrado_em IS NULL)", [id]);
      const antiga = (await leitura.consultarApp(um1)).dados.pessoa;
      // r1 do Astra (P2): com a 178 o valor tem de ser true; sem ela, a chave não existe.
      assert.deepEqual([antiga.aceiteNovo, com178 ? antiga.comEndereco : "comEndereco" in antiga], [true, com178 ? true : false]);
      assert.deepEqual(await conta.atualizarDadosDoApp({ aceite: true, termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao }, um1), { alterados: 1 });
      assert.equal("aceiteNovo" in (await leitura.consultarApp(um1)).dados.pessoa, false);
      // Aparelho vencido não é outro aparelho: nada a encerrar, nada no histórico.
      const tres = (await entrar({ acao: "entrar", segredo: await emitir(id), como: "ENTRAR" })).sessao!.token;
      await mover(tres, "30 days 1 minute");
      const eventosAntes = await contar("equipe_app_eventos");
      assert.deepEqual(await conta.sairDoApp({ outros: true }, um1), { encerradas: 0 });
      assert.equal(await contar("equipe_app_eventos"), eventosAntes);
      assert.deepEqual(await conta.sairDoApp({}, um1), { encerradas: 1 });
      await assert.rejects(leitura.consultarApp(um1), erro(401));
      await assert.rejects(conta.sairDoApp({ outros: true }, um1), erro(401));
      assert.deepEqual(await conta.sairDoApp({}, um1), { encerradas: 0 });
      const v = await prestador("Edu Prazo"), vencida = (await cadastrar(await emitir(v))).sessao!.token;
      await mover(vencida, "30 days 1 minute");
      await assert.rejects(leitura.consultarApp(vencida), erro(401));
    });

    await t.test("link: vence em 72 horas, reemitir cancela o anterior e mantém quem já entrou, cadastro inativo e empresa suspensa não abrem", async () => {
      const id = await prestador("Fabi Melo"), s = await emitir(id);
      const token = (await cadastrar(s)).sessao!.token;
      const s2 = await emitir(id);
      assert.equal((await ver(s)).situacao, "INDISPONIVEL");
      assert.ok((await leitura.consultarApp(token)).dados.buffets.length);
      await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE equipe_app_links SET emitido_em=emitido_em-interval '72 hours',expira_em=expira_em-interval '72 hours' WHERE prestador_id=$1 AND encerrado_em IS NULL", [id]); });
      assert.equal((await ver(s2)).situacao, "INDISPONIVEL");
      assert.equal((await entrar({ acao: "entrar", segredo: s2, como: "ENTRAR" })).resposta.situacao, "INDISPONIVEL");
      const s3 = await emitir(id);
      await c3.query("UPDATE prestadores SET ativo=false WHERE id=$1", [id]);
      assert.equal((await ver(s3)).situacao, "INDISPONIVEL");
      const prazoDe = async () => String((await um("SELECT expira_em::text AS e FROM equipe_app_sessoes WHERE token_hash=$1", [createHash("sha256").update(token).digest("hex")])).e);
      await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE equipe_app_sessoes SET criada_em=criada_em-interval '2 days',ultima_atividade_em=ultima_atividade_em-interval '2 days',expira_em=expira_em-interval '2 days' WHERE token_hash=$1", [createHash("sha256").update(token).digest("hex")]); });
      const prazo = await prazoDe(), contatoNovo = { nome: "Fabi Trocada", email: "fabi@aplicativo.test", telefone: "61911112222" };
      const semBuffet = async (motivo: string) => { await assert.rejects(leitura.consultarApp(token), erro(401), motivo); await assert.rejects(conta.atualizarDadosDoApp(contatoNovo, token), erro(401), motivo); assert.equal(await prazoDe(), prazo, "não renova"); };
      await semBuffet("único cadastro inativo");
      assert.equal((await ver(s3, token)).situacao, "INDISPONIVEL", "o atalho do aparelho só vale com o buffet valendo");
      assert.equal(((await painel.consultarAcessoAoApp(id, gA.ctx())).link as R).vale, false, "a ficha não diz que o link vale");
      await assert.rejects(painel.comandarAcessoAoApp(id, { acao: "emitir" }, gA.ctx()), erro(409, /inativo/));
      await c3.query("UPDATE prestadores SET ativo=true WHERE id=$1", [id]);
      await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE empresas SET status='SUSPENSA' WHERE id=$1", [A]); });
      assert.equal((await ver(s3)).situacao, "INDISPONIVEL");
      await semBuffet("única empresa suspensa");
      await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("UPDATE empresas SET status='ATIVA' WHERE id=$1", [A]); });
      assert.equal((await leitura.consultarApp(token)).dados.buffets.length, 1, "volta quando o buffet volta");
      assert.equal((await ver(randomBytes(32).toString("base64url"))).situacao, "INDISPONIVEL");
    });

    await t.test("encerrar: derruba o acesso deste buffet na hora, sem mexer no outro, e um acesso refeito não reabre a sessão antiga", async () => {
      // Sessão nascida no B e ligada ao A: encerrar o A só tira o A dela.
      const a = await prestador("Gabi Reis"), b = await prestador("Gabi no B", gB);
      const sessaoB = (await cadastrar(await emitir(b, gB))).sessao!.token, sA = await emitir(a);
      await entrar({ acao: "entrar", segredo: sA, como: "LIGAR" }, sessaoB);
      const sessaoA = (await entrar({ acao: "entrar", segredo: sA, como: "ENTRAR" })).sessao!.token;
      const fimNaFicha = async (id: string, quem: typeof gA) => ((await painel.consultarAcessoAoApp(id, quem.ctx())) as R).encerradoEm;
      assert.equal(await fimNaFicha(a, gA), null, "com acesso aberto não há encerramento a mostrar");
      const r = await painel.comandarAcessoAoApp(a, { acao: "encerrar" }, opA.ctx());
      assert.match(String(r.encerradoEm), /^\d{4}-\d\d-\d\dT\d\d:\d\d/, "a ficha diz quando fechou");
      assert.deepEqual([await fimNaFicha(a, gA), await fimNaFicha(b, gB), await fimNaFicha(await prestador("Nunca Entrou"), gA)], [r.encerradoEm, null, null], "só o buffet que encerrou, e nunca para quem não entrou");
      assert.deepEqual([r.entrouEm, r.link, r.podeEncerrar, "segredo" in r], [null, null, false, false]);
      await assert.rejects(leitura.consultarApp(sessaoA), erro(401));
      assert.deepEqual((await leitura.consultarApp(sessaoB)).dados.buffets.map((x) => x.nome), [nomeB]);
      const novo = await emitir(a);
      assert.equal((await ver(novo, sessaoB)).situacao, "LIGAR");
      await entrar({ acao: "entrar", segredo: novo, como: "LIGAR" }, sessaoB);
      const fresca = (await entrar({ acao: "entrar", segredo: novo, como: "ENTRAR" })).sessao!.token;
      assert.equal(await fimNaFicha(a, gA), null, "voltou: o encerramento antigo some");
      assert.deepEqual((await leitura.consultarApp(fresca)).dados.buffets.map((x) => x.nome), [nomeA]);
      // Encerra e refaz o vínculo por outro aparelho da mesma pessoa: a sessão antiga, que tinha aberto o A, só volta a ver o A abrindo o link nela.
      const outroAparelho = (await entrar({ acao: "entrar", segredo: await emitir(b, gB), como: "ENTRAR" })).sessao!.token;
      await painel.comandarAcessoAoApp(a, { acao: "encerrar" }, gA.ctx());
      const refeito = await emitir(a);
      await entrar({ acao: "entrar", segredo: refeito, como: "LIGAR" }, outroAparelho);
      assert.equal((await leitura.consultarApp(outroAparelho)).dados.buffets.length, 2);
      assert.deepEqual((await leitura.consultarApp(sessaoB)).dados.buffets.map((x) => x.nome), [nomeB]);
      assert.equal((await ver(refeito, sessaoB)).situacao, "ENTRAR");
      await entrar({ acao: "entrar", segredo: refeito, como: "ENTRAR" }, sessaoB);
      assert.equal((await leitura.consultarApp(sessaoB)).dados.buffets.length, 2);
    });

    await t.test("volta de quem tem um buffet só: acesso encerrado, link novo com o mesmo CPF e nascimento religa a conta; outro cadastro ou nascimento, não", async () => {
      const id = await prestador("Lia Costa"), c = cpf();
      const velha = (await cadastrar(await emitir(id), { cpf: c, email: "lia@aplicativo.test" })).sessao!.token;
      const pessoaDe = async () => (await um("SELECT id,email FROM equipe_pessoas WHERE cpf=$1", [c])) as { id: string; email: string };
      const { id: pessoaLia } = await pessoaDe();
      await painel.comandarAcessoAoApp(id, { acao: "encerrar" }, gA.ctx());
      await assert.rejects(leitura.consultarApp(velha), erro(401));
      const s = await emitir(id);
      assert.equal((await ver(s)).situacao, "CADASTRAR");
      await assert.rejects(cadastrar(s, { cpf: c, nascimento: "1995-03-11" }), erro(409, /Já existe uma conta/));
      assert.equal(await ativacoes(id), 0);
      await assert.rejects(cadastrar(await emitir(await prestador("Outra Lia")), { cpf: c }), erro(409, /Já existe uma conta/), "outro cadastro do mesmo buffet não religa");
      const nova = (await cadastrar(s, { cpf: c, email: "trocado@aplicativo.test" })).sessao!.token;
      assert.deepEqual(await pessoaDe(), { id: pessoaLia, email: "trocado@aplicativo.test" }, "mesma pessoa; sem outro buffet, vale o contato novo");
      assert.deepEqual((await leitura.consultarApp(nova)).dados.buffets.map((x) => x.nome), [nomeA]);
      await assert.rejects(leitura.consultarApp(velha), erro(401), "a sessão encerrada não volta");
      // Sessão nascida no A que também abriu o B segue aberta, só com o B.
      const sB = await emitir(await prestador("Lia no B", gB), gB);
      await entrar({ acao: "entrar", segredo: sB, como: "LIGAR" }, nova);
      await painel.comandarAcessoAoApp(id, { acao: "encerrar" }, gA.ctx());
      assert.deepEqual((await leitura.consultarApp(nova)).dados.buffets.map((x) => x.nome), [nomeB]);
    });

    await t.test("volta com outro buffet aberto não muda a conta; de 16 a 17, o responsável registrado é o da autorização", async () => {
      const a = await prestador("Nina Alves"), b = await prestador("Nina no B", gB), c = cpf(), resp = (nome: string) => ({ cpf: c, nascimento: anos(17), responsavelNome: nome, responsavelTelefone: "61977776666", responsavelAutoriza: true });
      const guardado = () => um("SELECT email,responsavel_nome FROM equipe_pessoas WHERE cpf=$1", [c]);
      const s1 = (await cadastrar(await emitir(a), { ...resp("Rosa Alves"), email: "nina@aplicativo.test" })).sessao!.token;
      await painel.comandarAcessoAoApp(a, { acao: "encerrar" }, gA.ctx());
      await assert.rejects(leitura.consultarApp(s1), erro(401));
      // Sem outro buffet: o responsável novo entra no lugar do antigo, com a autorização de agora.
      const s2 = (await cadastrar(await emitir(a), { ...resp("Paulo Alves"), email: "nina@aplicativo.test" })).sessao!.token;
      assert.deepEqual(await guardado(), { email: "nina@aplicativo.test", responsavel_nome: "Paulo Alves" });
      assert.deepEqual((await painel.consultarAcessoAoApp(a, gA.ctx())).responsavel, { nome: "Paulo Alves", telefone: "61977776666" });
      // Fez 18: o nome do responsável deixa de sair na resposta, mesmo guardado.
      assert.equal((await leitura.consultarApp(s2)).dados.pessoa.responsavel, "Paulo Alves");
      await c3.query("UPDATE equipe_pessoas SET nascimento=$2::date WHERE cpf=$1", [c, anos(18)]);
      const adulta = (await leitura.consultarApp(s2)).dados.pessoa;
      assert.deepEqual([adulta.menorDeIdade, adulta.responsavel], [false, null]);
      await c3.query("UPDATE equipe_pessoas SET nascimento=$2::date WHERE cpf=$1", [c, anos(17)]);
      // Com o B aberto, o link do A não religa sem o aparelho da pessoa, nem com tudo certo; no aparelho dela, liga.
      await entrar({ acao: "entrar", segredo: await emitir(b, gB), como: "LIGAR" }, s2);
      await painel.comandarAcessoAoApp(a, { acao: "encerrar" }, gA.ctx());
      const s = await emitir(a);
      await assert.rejects(cadastrar(s, { ...resp("Outra Pessoa"), email: "outra@aplicativo.test" }), erro(409, /Já existe uma conta/));
      assert.equal(await ativacoes(a), 0);
      assert.deepEqual(await guardado(), { email: "nina@aplicativo.test", responsavel_nome: "Paulo Alves" });
      await entrar({ acao: "entrar", segredo: s, como: "LIGAR" }, s2);
      assert.equal((await leitura.consultarApp(s2)).dados.buffets.length, 2);
    });

    await t.test("alcance: a sessão de um buffet não vê o contato, não corrige a conta e não derruba aparelho do outro", async () => {
      const a = await prestador("Olga Pires"), b = await prestador("Olga no B", gB);
      const doA = (await cadastrar(await emitir(a), { email: "olga@aplicativo.test" })).sessao!.token, sB = await emitir(b, gB);
      const novo = { nome: "Olga Trocada", email: "invasor@aplicativo.test", telefone: "61900001111" };
      assert.equal((await leitura.consultarApp(doA)).dados.pessoa.parcial, false);
      const ambos = (await entrar({ acao: "entrar", segredo: await emitir(a), como: "ENTRAR" })).sessao!.token;
      await entrar({ acao: "entrar", segredo: sB, como: "LIGAR" }, ambos);
      const doB = (await entrar({ acao: "entrar", segredo: sB, como: "ENTRAR" })).sessao!.token;
      for (const token of [doA, doB]) {
        const d = (await leitura.consultarApp(token)).dados;
        assert.deepEqual([d.pessoa.parcial, d.pessoa.email, d.pessoa.telefone, d.aparelhos.length], [true, null, null, 1]);
        await assert.rejects(conta.atualizarDadosDoApp(novo, token), erro(403, /todos os seus buffets/));
        assert.deepEqual(await conta.sairDoApp({ outros: true }, token), { encerradas: 0 });
      }
      const inteira = (await leitura.consultarApp(ambos)).dados;
      assert.deepEqual([inteira.pessoa.parcial, inteira.pessoa.email, inteira.aparelhos.length], [false, "olga@aplicativo.test", 3]);
      assert.deepEqual(await conta.atualizarDadosDoApp({ ...novo, email: "olga2@aplicativo.test" }, ambos), { alterados: 3 });
      for (const [token, nome] of [[doA, "Olga Pires"], [doB, "Olga no B"]]) {
        const d = (await leitura.consultarApp(token)).dados;
        assert.deepEqual([d.pessoa.nome, d.primeiroNome], [nome, "Olga"], "sessão parcial mostra o nome do cadastro dela, não o da conta");
      }
      // Buffet novo: a sessão parcial não liga, nem mexe no alcance da inteira; a inteira liga.
      const nC = await emitir(await prestador("Olga no C", gC), gC);
      assert.equal((await ver(nC, doA)).situacao, "CONTA_PARCIAL");
      await assert.rejects(entrar({ acao: "entrar", segredo: nC, como: "LIGAR" }, doA), erro(409));
      assert.equal((await leitura.consultarApp(ambos)).dados.pessoa.parcial, false);
      assert.equal((await um("SELECT ativacoes FROM equipe_app_links WHERE token_hash=$1", [createHash("sha256").update(nC).digest("hex")])).ativacoes, 0);
      assert.equal((await ver(nC, ambos)).situacao, "LIGAR");
      // Outro aparelho só do A está ao alcance do A; o do B segue de pé.
      const doA2 = (await entrar({ acao: "entrar", segredo: await emitir(a), como: "ENTRAR" })).sessao!.token;
      assert.equal((await leitura.consultarApp(doA)).dados.aparelhos.length, 2);
      assert.deepEqual(await conta.sairDoApp({ outros: true }, doA), { encerradas: 1 });
      await assert.rejects(leitura.consultarApp(doA2), erro(401));
      for (const token of [doB, ambos]) assert.ok((await leitura.consultarApp(token)).dados.buffets.length);
      assert.deepEqual(await conta.sairDoApp({ outros: true }, ambos), { encerradas: 2 });
    });

    await t.test("último acesso: dois buffets encerrando juntos, ou o outro suspenso, não deixam sessão viva sem buffet", async () => {
      const comDois = async () => {
        const a = await prestador("Rui Prado"), b = await prestador("Rui no B", gB), c = cpf();
        const token = (await cadastrar(await emitir(a), { cpf: c })).sessao!.token;
        await entrar({ acao: "entrar", segredo: await emitir(b, gB), como: "LIGAR" }, token);
        return { a, b, c, token };
      };
      const x = await comDois();
      // Quem segura a pessoa faz os dois encerramentos chegarem juntos à decisão.
      let juntos: Promise<unknown> = Promise.resolve();
      await emTx(async () => {
        await c3.query("SELECT 1 FROM equipe_pessoas WHERE cpf=$1 FOR NO KEY UPDATE", [x.c]);
        juntos = Promise.all([naTela(c1, () => painel.comandarAcessoAoApp(x.a, { acao: "encerrar" }, gA.ctx())), naTela(c2, () => painel.comandarAcessoAoApp(x.b, { acao: "encerrar" }, gB.ctx()))]);
        await new Promise((r) => setTimeout(r, 400));
      });
      await juntos;
      await assert.rejects(leitura.consultarApp(x.token), erro(401));
      // Leitura de um aparelho parcial que chega junto com o encerramento dos dois: 401, nunca o contato.
      const z = await comDois(), parcial = (await entrar({ acao: "entrar", segredo: await emitir(z.a), como: "ENTRAR" })).sessao!.token;
      let leu: Promise<unknown> = Promise.resolve();
      await emTx(async () => {
        await c3.query("SELECT 1 FROM equipe_pessoas WHERE cpf=$1 FOR NO KEY UPDATE", [z.c]);
        leu = naTela(c2, () => leitura.consultarApp(parcial)).then((r) => r.dados.pessoa, (e) => (e as { status?: number }).status);
        await new Promise((r) => setTimeout(r, 300));
        await c3.query("UPDATE equipe_app_sessoes SET encerrada_em=clock_timestamp(),motivo_fim='VINCULO_ENCERRADO' WHERE token_hash=$1", [createHash("sha256").update(parcial).digest("hex")]);
        await c3.query("UPDATE equipe_pessoa_vinculos SET encerrado_em=clock_timestamp(),motivo_fim='ENCERRADO_PELO_BUFFET',encerrado_por=$2 WHERE pessoa_id=(SELECT id FROM equipe_pessoas WHERE cpf=$1)", [z.c, gA.u]);
      });
      assert.equal(await leu, 401);
      // Segundo encerramento do A, com o B suspenso: o aparelho que só tinha aberto o A da vigência anterior espera o B voltar.
      const w = await comDois();
      const segundo = (await entrar({ acao: "entrar", segredo: await emitir(w.b, gB), como: "ENTRAR" })).sessao!.token;
      await painel.comandarAcessoAoApp(w.a, { acao: "encerrar" }, gA.ctx());
      await entrar({ acao: "entrar", segredo: await emitir(w.a), como: "LIGAR" }, segundo);
      await c3.query("UPDATE prestadores SET ativo=false WHERE id=$1", [w.b]);
      await painel.comandarAcessoAoApp(w.a, { acao: "encerrar" }, gA.ctx());
      await c3.query("UPDATE prestadores SET ativo=true WHERE id=$1", [w.b]);
      assert.deepEqual((await leitura.consultarApp(w.token)).dados.buffets.map((x) => x.nome), [nomeB]);
      await assert.rejects(leitura.consultarApp(segundo), erro(401), "o que abriu o vínculo encerrado cai");
      const y = await comDois();
      await c3.query("UPDATE prestadores SET ativo=false WHERE id=$1", [y.b]);
      await painel.comandarAcessoAoApp(y.a, { acao: "encerrar" }, gA.ctx());
      await assert.rejects(leitura.consultarApp(y.token), erro(401));
    });

    await t.test("painel: papéis, outra empresa e fornecedor", async () => {
      const id = await prestador("Hugo Paz");
      await assert.rejects(painel.comandarAcessoAoApp(id, { acao: "emitir" }, opA.ctx()), erro(403, /Gestão/));
      await assert.rejects(painel.comandarAcessoAoApp(id, { acao: "encerrar" }, verA.ctx()), erro(403));
      assert.deepEqual(await painel.consultarAcessoAoApp(id, verA.ctx()).then((x) => [x.podeGerar, x.podeEncerrar]), [false, false]);
      await assert.rejects(painel.consultarAcessoAoApp(id, gB.ctx()), erro(404));
      await assert.rejects(painel.comandarAcessoAoApp(id, { acao: "emitir" }, gB.ctx()), erro(404));
      const forn = await prestador("Som e Luz Ltda", gA, "EMPRESA").catch(() => null);
      if (forn) await assert.rejects(painel.comandarAcessoAoApp(forn, { acao: "emitir" }, gA.ctx()), erro(400));
    });

    await t.test("ao mesmo tempo: duas ativações da última vaga do link, dois cadastros com o mesmo CPF e entrar contra encerrar", async () => {
      const id = await prestador("Iara Luz"), s = await emitir(id);
      await cadastrar(s);
      const r = await Promise.all([entrar({ acao: "entrar", segredo: s, como: "ENTRAR" }, null, c1), entrar({ acao: "entrar", segredo: s, como: "ENTRAR" }, null, c2)]);
      assert.deepEqual(r.map((x) => x.resposta.situacao).sort(), ["INDISPONIVEL", "PRONTO"]);
      assert.equal(await ativacoes(id), 2);
      const p1 = await emitir(await prestador("João Um")), p2 = await emitir(await prestador("João Dois", gB), gB), mesmo = cpf();
      const c = await Promise.allSettled([cadastrar(p1, { cpf: mesmo }, null, c1), cadastrar(p2, { cpf: mesmo }, null, c2)]);
      assert.deepEqual(c.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      const k = await prestador("Kika Sol"), sk = await emitir(k);
      const e = await Promise.allSettled([cadastrar(sk, {}, null, c1), naTela(c2, () => painel.comandarAcessoAoApp(k, { acao: "encerrar" }, gA.ctx()))]);
      assert.equal(e[1].status, "fulfilled");
      const vivos = await um("SELECT (SELECT count(*) FROM equipe_pessoa_vinculos WHERE prestador_id=$1 AND encerrado_em IS NULL)::int AS v,(SELECT count(*) FROM equipe_app_sessoes x JOIN equipe_app_links l ON l.id=x.link_id WHERE l.prestador_id=$1 AND x.encerrada_em IS NULL)::int AS s", [k]);
      assert.deepEqual(vivos, { v: 0, s: 0 }, "encerrar sempre ganha, em qualquer ordem");
    });

    await t.test("nenhum segredo, cookie ou CPF em log ou no histórico", async () => {
      const eventos = JSON.stringify((await c3.query("SELECT * FROM equipe_app_eventos")).rows), tudo = log.join("\n") + eventos;
      for (const s of segredos) assert.ok(!tudo.includes(s));
      const cpfs = (await c3.query("SELECT cpf,telefone,email FROM equipe_pessoas")).rows as { cpf: string; telefone: string; email: string }[];
      for (const p of cpfs) for (const v of [p.cpf, p.telefone, p.email]) assert.ok(!tudo.includes(v));
      assert.ok(!tudo.includes("1995-03-10"));
    });
  } finally {
    Object.assign(console, originais);
    delete global.__kidmaisPgPool;
    await encerrarDescartavel(c3, false);
    await encerrarDescartavel(c2, false);
    await encerrarDescartavel(c1);
  }
});
