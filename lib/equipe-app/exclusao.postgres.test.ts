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
 * A pessoa exclui a própria conta (183), pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL, com dados COMMITADOS (c1 = a tela, c4 = outro
 * aparelho, c3 grava fixtures e observa). Roda no modelo 183 e no 182: sem a 183, 503 com o caminho do e-mail e nada muda. Fixtures 100%
 * sintéticas; contrato e plano seguem convite.postgres.test.ts.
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
type Conv = { comandarConvites(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; consultarConvitesDaFesta(festaId: string, ctx: Ctx): Promise<{ vagas: Array<{ vagaId: string; revisao: number }> }> };
type Eq = { comandarEquipe(festaId: string, raw: unknown, ctx: Ctx): Promise<R>; comandarPrestador(raw: unknown, ctx: Ctx): Promise<R & { prestadorId: string }> };
type Planos = { planoConfirmado(tx: unknown, empresaId: string): Promise<string | null> };
type Conta = { entrarNoApp(raw: unknown, token: string | null): Promise<{ sessao: null | { token: string } }>; sairDoApp(raw: unknown, token: string | null): Promise<{ encerradas: number }> };
type Painel = { consultarAcessoAoApp(id: string, ctx: Ctx): Promise<R>; comandarAcessoAoApp(id: string, raw: unknown, ctx: Ctx): Promise<R & { segredo?: string }> };
type Leitura = { consultarApp(token: string | null): Promise<{ dados: { pessoa: R } }> };
type Previa = { festas: { buffet: string; funcao: string; inicio: string; fim: string }[]; outraFesta: boolean; convites: number; vistos: string };
type Exc = { comandarConta(raw: unknown, token: string | null): Promise<unknown> };
type Pub = { responderConvitePublico(raw: unknown): Promise<R> };
type Remocao = { consultarRemocao(id: string, ctx: Ctx): Promise<{ impede: string | null }> };

const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));
let seq = Number(BigInt("0x" + randomBytes(5).toString("hex")) % 100_000_000n);
function cpf() {
  const d = String(100_000_000 + ++seq).slice(0, 9).split("").map(Number);
  for (const n of [9, 10]) { const s = d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0); d.push(((s * 10) % 11) % 10); }
  return d.join("");
}

test("Excluir a própria conta do aplicativo: prévia, recusas, o que sai, o que fica e o aviso na ficha", { skip: !opt(), timeout: 600_000 }, async () => {
  const c1 = await conectarDescartavel();
  const c3 = await conectarDescartavel({ travar: false });
  const c4 = await conectarDescartavel({ travar: false });
  const tela = new AsyncLocalStorage<Client>();
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? c1).query(sql, v),
    connect: async () => { const c = tela.getStore() ?? c1; return { release() {}, query: async (sql: string, v?: unknown[]) => { const r = await c.query(sql, v); if (gancho?.quando.test(sql)) { const g = gancho; gancho = null; await g.fazer(); } return r; } }; } };
  /** Faz outra coisa, em outra conexão, logo depois da consulta escolhida: torna certa a corrida que o relógio só acertaria às vezes. */
  let gancho: null | { quando: RegExp; fazer: () => Promise<unknown> } = null;
  const naTela = <T>(c: Client, f: () => Promise<T>) => tela.run(c, f);
  try {
    const usar = <T>(f: string) => exigirCjs(resolve(raiz, f)) as T;
    const cv = usar<Conv>("lib/equipe/convites.ts"), eq = usar<Eq>("lib/equipe/service.ts"), pub = usar<Pub>("lib/equipe/convites-publico.ts");
    const planos = usar<Planos>("lib/assinatura/limites-usuarios.ts"), conta = usar<Conta>("lib/equipe-app/conta.ts"), painel = usar<Painel>("lib/equipe-app/painel.ts");
    const exc = usar<Exc>("lib/equipe-app/exclusao.ts"), leitura = usar<Leitura>("lib/equipe-app/leitura.ts"), remocao = usar<Remocao>("lib/equipe/remocao-dados.ts");
    const esperar = async (c: Client) => {
      for (let k = 0; k < 200; k++) { if ((await c3.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted", [(c as unknown as { processID: number }).processID])).rowCount) return; await new Promise((ok) => setTimeout(ok, 25)); }
      assert.fail("a exclusão deveria esperar a trava");
    };
    const { versaoVigente } = usar<{ versaoVigente(d: string): { versao: string } }>("lib/cadastro/documentos-legais.ts"), { TERMOS_APP_VERSAO } = usar<{ TERMOS_APP_VERSAO: string }>("lib/equipe-app/textos.ts");
    const emTx = porTransacao(c3);
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const com183 = Number((await um("SELECT count(*) AS n FROM pg_constraint WHERE conname = 'kidmais183_pessoas_exclusao_check'")).n) === 1;
    assert.equal(com183, process.env.KIDMAIS_POSTGRES_MODELO === "183", "o banco é o do modelo pedido");

    // ---------------------------------------------------------------- fixtures
    const identidade = async (nome: string) => (await c3.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo)
      VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@excluir.test`, nome, SENHA_FALSA])).rows[0].id;
    async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", caps: string[], nome: string) {
      return emTx(async () => {
        const u = await identidade(nome);
        const { membership } = await vincular(c3, e, u, papel, nome);
        for (const cap of caps) await c3.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture excluir conta')`, [e, membership, cap, u]);
        const token = randomBytes(32).toString("base64url");
        await c3.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
          VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
        return { u, ctx: (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null }) };
      });
    }
    const { A, B, baseA, baseB } = await emTx(async () => {
      const A = await empresa(c3, "Buffet Excluir A sintético"), B = await empresa(c3, "Buffet Excluir B sintético");
      return { A, B, baseA: await comercial(c3, A), baseB: await comercial(c3, B) };
    });
    const TODAS = ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"];
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão A");
    const gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO", TODAS, "Gestão B");
    const opA = await pessoa(A, "ADMINISTRATIVO", ["FESTA_CONSULTAR", "FESTA_OPERAR"], "Operação A");
    type P = typeof gA;

    // A data é a do banco, em São Paulo: o relógio de quem roda o teste não muda a idade nem a festa.
    const hojeNoBanco = new Date(`${(await um("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).d}T12:00:00Z`).getTime();
    let dia = 0, tel = 0;
    const bases = new Map<string, Awaited<ReturnType<typeof comercial>>>([[A, baseA], [B, baseB]]), donos = new Map<string, string>([[A, gA.u], [B, gB.u]]);
    const dataUnica = () => new Date(hojeNoBanco + (200 + ++dia) * 86_400_000).toISOString().slice(0, 10);
    const snapshotDe = (f: string, data: string, ini: string, fim: string) => ({ comercial: { valorFinalContrato: 4500 }, evento: { data, horarioInicio: ini, horarioFim: fim, convidados: 50,
      pacote: { codigo: "COMPLETA", nome: "Completa sintética" } }, contratacao: { buffet: {}, adicionais: [] }, fechamento: { id: f } });
    async function festaFormal(e: string, data = dataUnica()) {
      const base = bases.get(e)!, dono = donos.get(e)!;
      const f = await emTx(async () => {
        await travaAgendaFixture(c3, e);
        const cl = await cliente(c3, e, "Família Convites Sintética", `55119777${String(60000 + ++tel).padStart(5, "0")}`, `${cod("c")}@excluir.test`);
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
    const publico = (corpo: R) => naTela(c1, () => pub.responderConvitePublico(corpo));
    const lista = async (p: Festa, vagaId: string, g: P = gA) => {
      const v = (await naTela(c1, () => cv.consultarConvitesDaFesta(p.festaId, g.ctx()))).vagas.find((x) => x.vagaId === vagaId) as unknown as { lista: string; revisao: number };
      return { lista: v.lista, revisao: v.revisao };
    };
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

    // ---------------------------------------------------------------- conta do aplicativo
    const emitir = async (p: string, g: P = gA) => (await naTela(c1, () => painel.comandarAcessoAoApp(p, { acao: "emitir" }, g.ctx()))).segredo as string;
    const cadastrar = async (p: string, nome: string, documento: string, nascimento: string, g: P = gA) => (await conta.entrarNoApp({ acao: "cadastrar", nome, cpf: documento, email: `${cod("p")}@excluir.test`,
      telefone: "61988887777", nascimento, endereco: { cep: "70000000", logradouro: "Rua Sintética", numero: "1", complemento: "", bairro: "Centro", cidade: "Brasília", uf: "DF" },
      ...(nascimento === nascimentoBia ? { responsavelNome: "Mãe da Bia Sintética", responsavelTelefone: "61977776666", responsavelAutoriza: true } : {}),
      aceite: true, termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente("PRIVACIDADE").versao, segredo: await emitir(p, g) }, null)).sessao!.token;
    const ligar = async (p: string, token: string, g: P) => { await conta.entrarNoApp({ acao: "entrar", segredo: await emitir(p, g), como: "LIGAR" }, token); };
    const pessoaDe = async (p: string) => (await um("SELECT pessoa_id::text AS id FROM equipe_pessoa_vinculos WHERE prestador_id = $1::uuid ORDER BY criado_em DESC LIMIT 1", [p])).id as string;
    const previa = (token: string | null) => naTela(c1, () => exc.comandarConta({ acao: "previa" }, token)) as Promise<Previa>;
    /** O código dos convites vistos, como o servidor o calcula. */
    const ref = (...ids: string[]) => createHash("sha256").update([...ids].sort().join()).digest("hex");
    const excluir = (token: string | null, corpo: R = {}, c: Client = c1) => naTela(c, () => exc.comandarConta({ acao: "excluir", nascimento: "1990-05-10", vistos: ref(), pedirRemocao: false, ...corpo }, token));
    const anosAtras = (n: number, dias: number) => { const d = new Date(hojeNoBanco - dias * 86_400_000); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };
    const nascimentoBia = anosAtras(16, 100);
    /** Tudo o que a exclusão mexe: recusada, nada pode mudar. */
    const retrato = async (pessoaId: string) => um(`SELECT to_jsonb(p) - 'atualizado_em' AS pessoa,
      (SELECT count(*) FROM equipe_pessoa_vinculos WHERE pessoa_id = p.id AND encerrado_em IS NULL)::int AS vinculos, (SELECT count(*) FROM equipe_app_sessoes WHERE pessoa_id = p.id AND encerrada_em IS NULL)::int AS sessoes,
      (SELECT count(*) FROM equipe_pessoa_enderecos WHERE pessoa_id = p.id)::int AS enderecos, (SELECT count(*) FROM equipe_app_eventos WHERE pessoa_id = p.id)::int AS eventos,
      (SELECT count(*) FROM festa_vaga_ofertas o WHERE o.estado = 'ABERTA' AND o.prestador_id IN (SELECT prestador_id FROM equipe_pessoa_vinculos WHERE pessoa_id = p.id))::int AS ofertas FROM equipe_pessoas p WHERE p.id = $1::uuid`, [pessoaId]);
    async function recusa(pessoaId: string, f: () => Promise<unknown>, status: number, re?: RegExp) {
      const antes = await retrato(pessoaId);
      await assert.rejects(f(), erro(status, re));
      assert.deepEqual(await retrato(pessoaId), antes, `recusa ${status} não grava nada`);
    }
    const acesso = (p: string, g: P) => naTela(c1, () => painel.consultarAcessoAoApp(p, g.ctx()));

    const diurna = await festaFormal(A), noturna = await festaFormal(A), doB = await festaFormal(B);
    const vDia = await novaVaga(diurna, "15:00", "19:00"), vDia2 = await novaVaga(diurna, "15:00", "19:00"), vNoite = await novaVaga(noturna, "20:00", "23:00");
    const vB = await novaVaga(doB, "15:00", "19:00", gB);
    const ana = await prestador("Ana Adulta Sintética"), anaB = await prestador("Ana no B", gB), bia = await prestador("Bia Dezesseis Sintética");
    const cpfAna = cpf(), tokenAna = await cadastrar(ana, "Ana Adulta Sintética", cpfAna, "1990-05-10");
    const pAna = await pessoaDe(ana);

    if (!com183) {
      assert.equal((await leitura.consultarApp(tokenAna)).dados.pessoa.podeExcluir, undefined, "sem a 183 o Perfil mantém o caminho do e-mail");
      await recusa(pAna, () => previa(tokenAna), 503, /contato@demerzellabs/);
      await recusa(pAna, () => excluir(tokenAna), 503, /contato@demerzellabs/);
      const a = await acesso(ana, gA);
      assert.deepEqual([a.contaExcluidaEm, a.remocaoPedidaEm], [null, null]);
      return;
    }

    // Aparelho 2 entrou só pelo link do A, antes de o B existir na conta: depois de ligar o B, ele vê só uma parte e não exclui.
    const tokenParcial = (await conta.entrarNoApp({ acao: "entrar", segredo: await emitir(ana), como: "ENTRAR" }, null)).sessao!.token;
    await ligar(anaB, tokenAna, gB);
    assert.equal((await leitura.consultarApp(tokenAna)).dados.pessoa.podeExcluir, true);
    assert.equal((await leitura.consultarApp(tokenParcial)).dados.pessoa.podeExcluir, false);
    await recusa(pAna, () => previa(tokenParcial), 403);
    await recusa(pAna, () => excluir(tokenParcial), 403);
    // A recusa do aparelho parcial não espera cadastro preso por ninguém.
    await c3.query("BEGIN"); await c3.query("SELECT 1 FROM prestadores WHERE id = ANY($1::uuid[]) FOR UPDATE", [[ana, anaB]]);
    await c1.query("SET lock_timeout = '1s'"); await assert.rejects(excluir(tokenParcial, { pedirRemocao: true }), erro(403)); await c1.query("RESET lock_timeout"); await c3.query("COMMIT");
    await assert.rejects(previa(null), erro(401)); await assert.rejects(excluir(null), erro(401)); await assert.rejects(excluir("x".repeat(43)), erro(401));

    // Festa marcada que não terminou: a prévia mostra e a exclusão recusa.
    await eqCmd(diurna, { acao: "designar", vagaId: vDia, revisao: await revisaoDa(vDia), prestadorId: ana, confirmarAvisos: true });
    const comFesta = await previa(tokenAna);
    assert.deepEqual(comFesta.festas, [{ buffet: comFesta.festas[0].buffet, funcao: "Monitor", inicio: `${diurna.data}T15:00`, fim: `${diurna.data}T19:00` }]);
    assert.match(comFesta.festas[0].buffet, /Buffet Excluir A/); 
    await recusa(pAna, () => excluir(tokenAna), 409, /festa que não terminou/);
    await eqCmd(diurna, { acao: "remover_titular", vagaId: vDia, revisao: await revisaoDa(vDia), motivo: "Pessoa pediu para sair" });

    // Convites sem resposta nos dois buffets; o que chegou depois da prévia faz conferir de novo.
    const oA = await oferta(diurna, vDia, await reservaAprovada(diurna, vDia, ana));
    assert.deepEqual([(await previa(tokenAna)).festas, (await previa(tokenAna)).vistos], [[], ref(oA.ofertaId)]);
    const oB = await oferta(doB, vB, await reservaAprovada(doB, vB, anaB, gB), gB);
    await recusa(pAna, () => excluir(tokenAna, { vistos: ref(oA.ofertaId) }), 409, /mudou/);
    // A mesma quantidade não basta: tem de ser os convites que ela viu.
    await recusa(pAna, () => excluir(tokenAna, { vistos: ref(oA.ofertaId, randomUUID()) }), 409, /mudou/);
    const { vistos, convites } = await previa(tokenAna); assert.deepEqual([vistos, convites], [ref(oA.ofertaId, oB.ofertaId), 2]);

    // Confirmação: data impossível nem conta; dez erradas em 24 horas param até a certa.
    for (const nascimento of ["10/05/1990", "1990-02-31", ""]) await recusa(pAna, () => excluir(tokenAna, { vistos, nascimento }), 400, /nascimento/);
    const semEventos = async () => { const { eventos, ...resto } = await retrato(pAna); return { eventos: eventos as number, resto }; };
    const antesDasErradas = await semEventos();
    for (let k = 0; k < 10; k++) await assert.rejects(excluir(tokenAna, { vistos, nascimento: "1990-05-11" }), erro(400, /nascimento/));
    const depoisDasErradas = await semEventos();
    assert.deepEqual(depoisDasErradas.resto, antesDasErradas.resto); assert.equal(depoisDasErradas.eventos, antesDasErradas.eventos + 10, "a tentativa fica gravada, e só ela");
    await recusa(pAna, () => excluir(tokenAna, { vistos }), 429);
    await c3.query("UPDATE equipe_app_eventos SET criado_em = criado_em - interval '25 hours' WHERE pessoa_id = $1::uuid AND tipo = 'EXCLUSAO_RECUSADA'", [pAna]);

    // Lista de espera: já respondeu, não é convite sem resposta e continua valendo depois da exclusão.
    const terceira = await festaFormal(A), vEspera = await novaVaga(terceira, "15:00", "19:00"), zeca = await prestador("Zeca Primeiro Sintético");
    const chamada = await cmd(terceira, { acao: "chamar_pessoas", vagaId: vEspera, revisao: await revisaoDa(vEspera), pessoas: [zeca, ana], prazoMinutos: 120, valorCentavos: 18000, confirmarAvisos: true }) as unknown as { convites: { ofertaId: string; prestadorId: string; segredo: string }[] };
    for (const p of [zeca, ana]) { const { segredo } = chamada.convites.find((x) => x.prestadorId === p)!; await publico({ acao: "aceitar", segredo, termos: (await publico({ acao: "ver", segredo })).termos }); }
    const oEspera = chamada.convites.find((x) => x.prestadorId === ana)!;
    assert.equal((await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oEspera.ofertaId])).estado, "ESPERA");
    assert.equal((await previa(tokenAna)).convites, 2);

    // Corrida: enquanto a exclusão espera o cadastro, o buffet escala a pessoa. A festa nova é vista e nada sai.
    {
      await c3.query("BEGIN"); await c3.query("SELECT 1 FROM prestadores WHERE id = $1::uuid FOR UPDATE", [ana]);
      const antes = await um("SELECT count(*)::int AS n FROM equipe_app_eventos WHERE pessoa_id = $1::uuid", [pAna]);
      const p = excluir(tokenAna, { vistos }); p.catch(() => undefined);
      await esperar(c1);
      await c3.query(`INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 18000, $4::uuid)`, [A, vDia2, ana, gA.u]);
      await c3.query("COMMIT");
      await assert.rejects(p, erro(409, /festa que não terminou/));
      assert.equal((await um("SELECT count(*)::int AS n FROM equipe_app_eventos WHERE pessoa_id = $1::uuid", [pAna])).n, antes.n);
      await eqCmd(diurna, { acao: "remover_titular", vagaId: vDia2, revisao: await revisaoDa(vDia2), motivo: "Escalada por engano" });
    }

    // Outro aparelho saindo: ele prende a própria sessão e depois grava o evento, que referencia a pessoa. A exclusão espera, sem impasse.
    {
      await c3.query("BEGIN");
      const x = (await c3.query("UPDATE equipe_app_sessoes SET encerrada_em = clock_timestamp(), motivo_fim = 'SAIU' WHERE token_hash = $1 RETURNING id", [createHash("sha256").update(tokenParcial).digest("hex")])).rows[0].id;
      const p = excluir(tokenAna, { vistos: ref() }); p.catch(() => undefined);
      await esperar(c1);
      await c3.query("INSERT INTO equipe_app_eventos (pessoa_id, sessao_id, tipo, origem) VALUES ($1::uuid, $2::uuid, 'SESSAO_ENCERRADA', 'SESSAO_APP')", [pAna, x]);
      await c3.query("COMMIT");
      await assert.rejects(p, erro(409, /mudou/), "sem impasse; recusa só porque o corpo não traz os convites");
    }

    // Buffet suspenso: o aplicativo já não o mostra, e a prévia também não. Festa dele impede, sem dizer qual.
    await um("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid", [B]);
    assert.deepEqual(await previa(tokenAna), { festas: [], outraFesta: false, convites: 1, vistos });
    // Convite que o B mandou depois da prévia, antes de ser suspenso: a pessoa não o viu, então confere de novo e ele não é cancelado.
    await recusa(pAna, () => excluir(tokenAna, { vistos: ref(oA.ofertaId) }), 409, /mudou/);
    const escalaB = (await um("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, criada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 18000, $4::uuid) RETURNING id", [B, vB, anaB, gB.u])).id;
    assert.deepEqual(await previa(tokenAna), { festas: [], outraFesta: true, convites: 1, vistos });
    await recusa(pAna, () => excluir(tokenAna, { vistos }), 409, /festa que não terminou/);
    await emTx(async () => { await c3.query("SET LOCAL session_replication_role = replica"); await c3.query("DELETE FROM festa_designacoes WHERE id = $1::uuid", [escalaB]); });
    await um("UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid", [B]);

    // Segundo aparelho com a conta inteira, para depois da exclusão.
    const tokenDois = (await conta.entrarNoApp({ acao: "entrar", segredo: await emitir(ana), como: "ENTRAR" }, null)).sessao!.token;
    await conta.entrarNoApp({ acao: "entrar", segredo: await emitir(anaB, gB), como: "ENTRAR" }, tokenDois);

    // Duas confirmações do mesmo aparelho ao mesmo tempo: uma exclusão só, e as duas respondem que deu certo.
    const [r1, r2] = await Promise.all([excluir(tokenAna, { vistos, pedirRemocao: true }), excluir(tokenAna, { vistos, pedirRemocao: true }, c4)]);
    assert.deepEqual([r1, r2], [{ excluida: true }, { excluida: true }]);
    assert.deepEqual(await excluir(tokenAna, { vistos, pedirRemocao: true }), { excluida: true }, "repetir depois da resposta perdida");
    // Sucesso só para a repetição do que foi feito: outra escolha, ou outro aparelho da conta, não ouve que deu certo.
    await assert.rejects(excluir(tokenAna, { vistos }), erro(401)); await assert.rejects(excluir(tokenDois, { vistos, pedirRemocao: true }), erro(401));
    const depois = await retrato(pAna), linha = depois.pessoa as R;
    for (const k of ["cpf", "nome", "email", "telefone", "nascimento", "responsavel_nome", "responsavel_telefone", "responsavel_autorizou_em"]) assert.equal(linha[k], null, k);
    assert.ok(linha.excluida_em); assert.equal(linha.menor_na_exclusao, false);
    assert.deepEqual([depois.vinculos, depois.sessoes, depois.enderecos, depois.ofertas], [0, 0, 0, 0]);
    assert.equal((await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oEspera.ofertaId])).estado, "ESPERA");
    assert.equal((await um("SELECT count(*)::int AS n FROM equipe_app_links WHERE prestador_id = ANY($1::uuid[]) AND encerrado_em IS NULL", [[ana, anaB]])).n, 0);
    const tipos = (await c3.query<{ tipo: string; n: number }>(`SELECT tipo, count(*)::int AS n FROM equipe_app_eventos WHERE pessoa_id = $1::uuid AND origem = 'SESSAO_APP'
      AND tipo IN ('CONTA_EXCLUIDA', 'REMOCAO_PEDIDA', 'VINCULO_ENCERRADO') GROUP BY 1 ORDER BY 1`, [pAna])).rows;
    assert.deepEqual(tipos, [{ tipo: "CONTA_EXCLUIDA", n: 1 }, { tipo: "REMOCAO_PEDIDA", n: 2 }, { tipo: "VINCULO_ENCERRADO", n: 2 }]);
    const rastro = JSON.stringify((await c3.query("SELECT dados FROM equipe_app_eventos WHERE pessoa_id = $1::uuid", [pAna])).rows);
    for (const x of [cpfAna, "1990-05-10", "61988887777", "excluir.test"]) assert.ok(!rastro.includes(x), "o histórico não guarda o que saiu");
    for (const o of [oA, oB]) {
      assert.equal((await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [o.ofertaId])).estado, "REVOGADA");
      assert.deepEqual(await um("SELECT origem, usuario_id FROM festa_equipe_convite_eventos WHERE oferta_id = $1::uuid AND tipo = 'OFERTA_REVOGADA'", [o.ofertaId]), { origem: "SESSAO_APP", usuario_id: null });
    }
    for (const x of [tokenAna, tokenParcial]) await assert.rejects(leitura.consultarApp(x), erro(401));
    await assert.rejects(previa(tokenAna), erro(401));

    // Ficha: a data para todos; o pedido só para a Gestão; e o botão que já existe atende.
    const daGestao = await acesso(ana, gA), daEquipe = await acesso(ana, opA);
    assert.ok(daGestao.contaExcluidaEm && daGestao.remocaoPedidaEm); assert.ok(daEquipe.contaExcluidaEm); assert.equal(daEquipe.remocaoPedidaEm, null);
    assert.equal(daGestao.menorDeIdade, false); assert.equal((await um("SELECT nome FROM prestadores WHERE id = $1::uuid", [ana])).nome, "Ana Adulta Sintética");
    assert.equal((await naTela(c1, () => remocao.consultarRemocao(ana, gA.ctx()))).impede, null);

    // Mesmo CPF: conta nova, sem o que saiu. O pedido é da ficha e continua até a Gestão atender.
    await cadastrar(ana, "Ana de Volta Sintética", cpfAna, "1990-05-10");
    assert.notEqual(await pessoaDe(ana), pAna);
    const voltou = await acesso(ana, gA); assert.deepEqual([voltou.contaExcluidaEm, voltou.remocaoPedidaEm], [null, daGestao.remocaoPedidaEm]); assert.equal((await acesso(ana, opA)).remocaoPedidaEm, null);

    // 16 anos: excluída a conta, a noite continua travada e a ficha avisa. Sem pedido de remoção, nada aparece.
    const tokenBia = await cadastrar(bia, "Bia Dezesseis Sintética", cpf(), nascimentoBia), noite = vNoite;
    assert.deepEqual(await excluir(tokenBia, { nascimento: nascimentoBia }), { excluida: true });
    const fichaBia = await acesso(bia, gA);
    assert.deepEqual([fichaBia.menorDeIdade, fichaBia.responsavel, fichaBia.remocaoPedidaEm], [true, null, null]); assert.ok(fichaBia.contaExcluidaEm);
    await assert.rejects(eqCmd(noturna, { acao: "designar", vagaId: noite, revisao: await revisaoDa(noite), prestadorId: bia, confirmarAvisos: true }), /22h/);

    // Acesso já encerrado pelo buffet A: o pedido chega também a ele, e a exclusão no B não mexe no que já estava encerrado.
    const caio = await prestador("Caio Dois Buffets"), caioB = await prestador("Caio no B", gB), tokenCaio = await cadastrar(caio, "Caio Dois Buffets", cpf(), "1990-05-10");
    await ligar(caioB, tokenCaio, gB);
    await naTela(c1, () => painel.comandarAcessoAoApp(caio, { acao: "encerrar" }, gA.ctx()));
    // Convite novo do A, que ele já encerrou, não atrapalha nem é cancelado: não é mais assunto desta conta.
    const vCaio = await novaVaga(diurna, "15:00", "19:00"), oCaio = await oferta(diurna, vCaio, await reservaAprovada(diurna, vCaio, caio));
    // A primeira confirmação termina no meio da segunda, antes de ela ler a sessão: a segunda responde sucesso, e não 401.
    gancho = { quando: /kidmais183_eventos_tipo_check/, fazer: () => excluir(tokenCaio, { pedirRemocao: true }, c4) };
    assert.deepEqual(await excluir(tokenCaio, { pedirRemocao: true }), { excluida: true }); assert.equal(gancho, null);
    assert.equal((await um("SELECT estado FROM festa_vaga_ofertas WHERE id = $1::uuid", [oCaio.ofertaId])).estado, "ABERTA");
    const fechada = await acesso(caio, gA), aberta = await acesso(caioB, gB);
    assert.ok(fechada.remocaoPedidaEm); assert.equal(fechada.contaExcluidaEm, null, "o buffet que já tinha encerrado não fica sabendo da exclusão, só do pedido");
    assert.ok(aberta.contaExcluidaEm && aberta.remocaoPedidaEm);

    // Quem só teve o acesso encerrado pelo buffet continua podendo voltar para a mesma conta com a 183.
    const dora = await prestador("Dora Volta Sintética"), cpfDora = cpf();
    await cadastrar(dora, "Dora Volta Sintética", cpfDora, "1990-05-10"); const pDora = await pessoaDe(dora);
    await naTela(c1, () => painel.comandarAcessoAoApp(dora, { acao: "encerrar" }, gA.ctx()));
    await cadastrar(dora, "Dora Volta Sintética", cpfDora, "1990-05-10");
    assert.equal(await pessoaDe(dora), pDora);

    // Buffet ligado e encerrado no meio da exclusão: o cadastro dele não está preso, então o pedido não sai antes de conferir de novo.
    const gil = await prestador("Gil Sintético"), gilB = await prestador("Gil no B", gB), tokenGil = await cadastrar(gil, "Gil Sintético", cpf(), "1990-05-10"), segredoGilB = await emitir(gilB, gB);
    gancho = { quando: /DISTINCT ON \(w\.empresa_id/, fazer: async () => { await naTela(c4, () => conta.entrarNoApp({ acao: "entrar", segredo: segredoGilB, como: "LIGAR" }, tokenGil)); await naTela(c4, () => painel.comandarAcessoAoApp(gilB, { acao: "encerrar" }, gB.ctx())); } };
    await assert.rejects(excluir(tokenGil, { pedirRemocao: true }), erro(409, /mudou/)); assert.equal(gancho, null);
    assert.deepEqual(await excluir(tokenGil, { pedirRemocao: true }), { excluida: true });
    assert.ok((await acesso(gilB, gB)).remocaoPedidaEm);

    // Outro buffet ligado à conta, por outro aparelho, no meio da prévia: este aparelho vê só o que já abria.
    const eva = await prestador("Eva Sintética"), evaB = await prestador("Eva no B", gB), tokenEva = await cadastrar(eva, "Eva Sintética", cpf(), "1990-05-10");
    const outroAparelho = (await conta.entrarNoApp({ acao: "entrar", segredo: await emitir(eva), como: "ENTRAR" }, null)).sessao!.token, segredoB = await emitir(evaB, gB);
    await eqCmd(doB, { acao: "designar", vagaId: vB, revisao: await revisaoDa(vB), prestadorId: evaB, confirmarAvisos: true }, gB);
    gancho = { quando: /AS inteira/, fazer: () => naTela(c4, () => conta.entrarNoApp({ acao: "entrar", segredo: segredoB, como: "LIGAR" }, outroAparelho)) };
    assert.deepEqual(await previa(tokenEva), { festas: [], outraFesta: false, convites: 0, vistos: ref() }); assert.equal(gancho, null);
    await assert.rejects(previa(tokenEva), erro(403));
  } finally {
    await encerrarDescartavel(c1); await encerrarDescartavel(c3); await encerrarDescartavel(c4);
  }
});
