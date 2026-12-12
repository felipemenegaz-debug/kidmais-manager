import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
  type Cenario,
} from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";

/**
 * 156 (várias festas do mesmo contratante) — comportamento no PostgreSQL DESCARTÁVEL do modelo 125, com a 156 aplicada no
 * before (se o modelo ainda não a tiver). Festas reais (contrato gerado e assinado pelos dois lados). Cobre: lista e troca só
 * entre festas do mesmo cadastro no mesmo buffet; recusas (outro cliente, outro buffet, contrato cancelado, área fechada,
 * segundo responsável, a própria festa); volta à festa de origem; cascatas (sair, sair de todos na festa B, desconectar
 * todos na festa B, troca de contato); prazo e "lembrar" da filha presos aos da raiz; origem imutável; down recusado com
 * dados. Cada teste termina em ROLLBACK.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let pronto = false;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};
const UP = readFileSync("database/migrations/20261208_156_area_familia_varias_festas.sql", "utf8");
const DOWN = readFileSync("database/rollback/20261208_156_area_familia_varias_festas_down.sql", "utf8");
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");

const acesso = () => carregar<typeof import("./acesso.ts")>("lib/area-familia/acesso.ts");
const admin = () => carregar<typeof import("./admin.ts")>("lib/area-familia/admin.ts");
const varias = () => carregar<typeof import("./varias-festas.ts")>("lib/area-familia/varias-festas.ts");
const tenant = () => carregar<typeof import("../saas/provar-tenant.ts")>("lib/saas/provar-tenant.ts");
const acoes = () => carregar<typeof import("./acoes.ts")>("lib/area-familia/acoes.ts");

const nativos = new Map<string, Awaited<ReturnType<typeof catalogoNativo>>>();
async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); nativos.clear(); restaurarAmbiente(); restaurarPool(); }
}
async function recusaSql(sql: string, params: unknown[], re: RegExp, rotulo: string) {
  await a.query("SAVEPOINT trava");
  await assert.rejects(a.query(sql, params), (e) => re.test((e as Error).message) || re.test(String((e as { code?: string }).code)), rotulo);
  await a.query("ROLLBACK TO SAVEPOINT trava");
}
const pepper = () => process.env.IDENTIDADE_OTP_PEPPER as string;
/** Pedido de troca (cookie e chave da tela): token qualquer quando o teste não exercita a recuperação. */
const pedido = (token = randomBytes(32).toString("base64url"), chave: string = randomUUID()) => ({ token, chave, pepper: pepper() ?? "pepper-sintetico-da-troca" });

type Festa = { c: Cenario; festaId: string; contratoId: string; codigo: string; cpf: string; clienteId: string; ctx: { empresaId: string; usuarioId: string } };
type Cliente = { clienteId: string; cpf: string };

/**
 * Festa real: empresa ATIVA com catálogo (ou a de `c`), cliente PF completo (ou o mesmo `cliente`, para a segunda festa do
 * mesmo cadastro), contrato assinado pelos dois lados: a festa nasce na formalização.
 */
async function festa(diasAteFesta: number, c?: Cenario, cliente?: Cliente, aniversariante = "Ana Maria Sintética"): Promise<Festa> {
  c ??= await cenario(a, 0);
  let nativo = nativos.get(c.empresa);
  if (!nativo) {
    nativo = await catalogoNativo(a, c);
    nativos.set(c.empresa, nativo);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  }
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por)
                 SELECT $1::uuid, 1, $2::jsonb, $3, $4::uuid WHERE NOT EXISTS (SELECT 1 FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = cliente?.cpf ?? cpfValido();
  const clienteId = cliente?.clienteId ?? await id(a,
    `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Maria Contratante Silva', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
    [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
  const aniv = await id(a, "INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, $2) RETURNING id", [clienteId, aniversariante]);
  const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
    [dia(diasAteFesta), nativo.turno, c.empresa, c.pacote, clienteId, aniv]);
  const contratos = carregar<typeof import("../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  const adm = carregar<typeof import("../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Operar, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
  await assinarComoCliente(gerado.contrato.id, cpf);
  const festaId = (await a.query<{ id: string }>("SELECT id::text AS id FROM festas WHERE contrato_id = $1::uuid", [gerado.contrato.id])).rows[0]?.id;
  assert.ok(festaId, "a festa nasce na formalização");
  const codigo = (await a.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [c.empresa])).rows[0].codigo;
  return { c, festaId, contratoId: gerado.contrato.id, codigo, cpf, clienteId, ctx: { empresaId: c.empresa, usuarioId: c.usuario } };
}
const doCliente = (f: Festa): Cliente => ({ clienteId: f.clienteId, cpf: f.cpf });

/** Entrada completa pelo link da festa (código capturado do envio). Devolve o token e a sessão lida. */
async function entrar(f: Festa, papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL" = "CONTRATANTE", documento: string | null = f.cpf, lembrar = false) {
  const link = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, papel);
  let codigo = "";
  const deps = { pepper: pepper(), enviarOtp: async (x: { codigo: string }) => { codigo = x.codigo; } };
  const inicio = await acesso().iniciarEntrada(executor(a), deps as never, { empresaCodigo: f.codigo, token: link.caminho.split("#")[1], documento }) as { ok: boolean; validacaoId: string };
  assert.equal(inicio.ok, true, `entrada recusada: ${JSON.stringify(inicio)}`);
  const r = await acesso().confirmarEntrada(executor(a), { pepper: pepper() }, { empresaCodigo: f.codigo, validacaoId: inicio.validacaoId, codigo, lembrar, aparelho: "Chrome no Android" }) as { ok: boolean; token: string; sessaoId: string; expiraEm: Date };
  assert.equal(r.ok, true);
  await validarAgora(a);
  return r;
}
const sessao = (f: Festa, token: string) => acesso().lerSessao(executor(a), f.codigo, token);
async function trocar(f: Festa, token: string, destino: string, chave: string = randomUUID()) {
  const s = await sessao(f, token);
  assert.ok(s, "sessão ativa antes da troca");
  const r = await varias().trocarFesta(executor(a), s, destino, "Safari no iPhone", pedido(token, chave));
  if (r.ok) await validarAgora(a);
  return r;
}
async function ok(r: Awaited<ReturnType<typeof trocar>>) {
  assert.equal(r.ok, true, `troca recusada: ${JSON.stringify(r)}`);
  return r as Extract<typeof r, { ok: true }>;
}
const RECUSADO = { ok: false, motivo: "RECUSADO" };
const linha = async (sessaoId: string) => (await a.query<{ festa: string; origem: string | null; revogada: boolean; motivo: string | null; expira: Date; lembrar: boolean }>(
  `SELECT festa_id::text AS festa, origem_sessao_id::text AS origem, revogada_em IS NOT NULL AS revogada, motivo_revogacao AS motivo, expira_em AS expira, lembrar
     FROM area_familia_sessoes WHERE id = $1::uuid`, [sessaoId])).rows[0];

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  const com125 = (await a.query("SELECT to_regclass('public.festa_pendencias_familia') IS NOT NULL AS ok")).rows[0].ok;
  if (!com125) return;
  const com156 = (await a.query("SELECT to_regprocedure('public.kidmais156_sessao_cascata()') IS NOT NULL AS ok")).rows[0].ok;
  if (!com156) await a.query(UP);
  pronto = true;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("156: o contratante vê as festas abertas do mesmo cadastro e troca entre elas sem código novo; volta à festa de origem", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40, undefined, undefined, "Ana Maria Sintética");
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const outroCliente = await festa(80, A.c, undefined, "Carla Sintética");
    const raiz = await entrar(A, "CONTRATANTE", A.cpf, true);
    const sA = (await sessao(A, raiz.token))!;

    // Lista: as duas festas do mesmo cadastro, por data, a atual marcada; a do outro cliente fica fora.
    const lista = await varias().listarFestasDoContratante(executor(a), sA);
    assert.deepEqual(lista.map((x) => [x.id, x.atual, x.aniversariante]), [[A.festaId, true, "Ana"], [B.festaId, false, "Bruno"]]);
    assert.ok(!lista.some((x) => x.id === outroCliente.festaId));
    assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_pessoas WHERE festa_id = $1::uuid", [B.festaId])).rows[0].n, 0, "listar não cria nada");

    // Troca para B: sessão filha da raiz, mesmo "lembrar", prazo até o da raiz; contratante de B criado pela família.
    const paraB = await ok(await trocar(A, raiz.token, B.festaId));
    assert.equal(paraB.lembrar, true);
    const filhaB = await linha(paraB.sessaoId);
    assert.equal(filhaB.festa, B.festaId);
    assert.equal(filhaB.origem, raiz.sessaoId);
    assert.equal(filhaB.lembrar, true);
    assert.ok(filhaB.expira.getTime() <= (await linha(raiz.sessaoId)).expira.getTime(), "prazo da filha ≤ o da raiz");
    const contratanteB = (await a.query("SELECT cliente_id::text AS cliente, criado_por_pessoa_id IS NOT NULL AS pela_familia FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'CONTRATANTE'", [B.festaId])).rows;
    assert.deepEqual(contratanteB, [{ cliente: A.clienteId, pela_familia: true }]);
    const sB = (await sessao(B, paraB.token))!;
    assert.equal(sB.festaId, B.festaId);
    assert.equal(sB.papel, "CONTRATANTE");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_eventos WHERE festa_id = $1::uuid AND tipo = 'ENTRADA'", [B.festaId])).rows[0].n, 1);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid AND finalidade = 'AREA_FAMILIA'", [A.clienteId])).rows[0].n, 1, "sem código novo");
    assert.deepEqual((await varias().listarFestasDoContratante(executor(a), sB)).map((x) => [x.id, x.atual]), [[A.festaId, false], [B.festaId, true]]);
    // Painel do buffet: em B, o aparelho aparece como entrado pela festa A (com a data dela); em A, a raiz não tem marca.
    const dataA = (await a.query("SELECT fe.data_evento::text AS d FROM contratos c JOIN fechamentos fe ON fe.id = c.fechamento_id WHERE c.id = $1::uuid", [A.contratoId])).rows[0].d.slice(0, 10);
    assert.deepEqual((await admin().resumoAreaFamilia(executor(a), B.ctx, B.festaId)).aparelhos.map((x) => [x.id, x.porOutraFesta]), [[paraB.sessaoId, dataA]]);
    assert.deepEqual((await admin().resumoAreaFamilia(executor(a), A.ctx, A.festaId)).aparelhos.map((x) => [x.id, x.porOutraFesta]), [[raiz.sessaoId, null]]);

    // A própria festa: recusa. Volta à festa de origem: filha nova em A; a filha de B cai com TROCA_DE_FESTA; a raiz segue.
    assert.deepEqual(await trocar(B, paraB.token, B.festaId), RECUSADO);
    assert.deepEqual(await trocar(B, paraB.token, B.festaId.toUpperCase()), RECUSADO, "a própria festa em maiúsculas");
    const deVolta = await ok(await trocar(B, paraB.token, A.festaId));
    assert.deepEqual(await linha(paraB.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "TROCA_DE_FESTA"]);
    assert.deepEqual(await linha(deVolta.sessaoId).then((l) => [l.festa, l.origem, l.revogada]), [A.festaId, raiz.sessaoId, false]);
    assert.equal((await linha(raiz.sessaoId)).revogada, false, "a raiz segue sendo a prova do código");
    assert.equal(await sessao(B, paraB.token), null);
    assert.equal((await sessao(A, deVolta.token))?.festaId, A.festaId);
    // A volta à festa de origem não é "outra festa": um aparelho só em A (a filha, sem marca); B fica sem aparelho.
    assert.deepEqual((await admin().resumoAreaFamilia(executor(a), A.ctx, A.festaId)).aparelhos.map((x) => [x.id, x.porOutraFesta]), [[deVolta.sessaoId, null]]);
    assert.deepEqual((await admin().resumoAreaFamilia(executor(a), B.ctx, B.festaId)).aparelhos, []);
    // De novo para B (UUID em maiúsculas também vale): reaproveita o contratante de B (não cria outro).
    const outraVez = await ok(await trocar(A, deVolta.token, B.festaId.toUpperCase()));
    assert.equal((await linha(outraVez.sessaoId)).festa, B.festaId);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'CONTRATANTE'", [B.festaId])).rows[0].n, 1);
    // Pedido antigo que saiu com o cookie da raiz quando ela já tem filha ativa: recusado (sem cookie novo); a filha
    // segue valendo, e o navegador que recebeu a resposta dela por último não fica com um token revogado.
    assert.deepEqual(await trocar(A, raiz.token, B.festaId), RECUSADO, "cookie da raiz com filha ativa");
    assert.deepEqual(await linha(outraVez.sessaoId).then((l) => [l.revogada, l.festa]), [false, B.festaId]);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE origem_sessao_id = $1::uuid AND revogada_em IS NULL", [raiz.sessaoId])).rows[0].n, 1);
    const antigo = outraVez;
    await recusaSql(`INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, origem_sessao_id, token_hash, lembrar, expira_em, aparelho)
                     SELECT pessoa_id, festa_id, empresa_id, origem_sessao_id, $2, lembrar, expira_em, aparelho FROM area_familia_sessoes WHERE id = $1::uuid`,
      [antigo.sessaoId, randomUUID().replace(/-/g, "").padEnd(64, "0")], /kidmais156_sessoes_origem_ativa_idx/, "segunda filha ativa à mão");
    // O limite conta pela raiz, de qualquer filha.
    assert.equal(await varias().raizDaSessao(executor(a), deVolta.sessaoId), raiz.sessaoId);
    assert.equal(await varias().raizDaSessao(executor(a), raiz.sessaoId), raiz.sessaoId);
  });
});

test("156: festa exibida — ação de uma aba que mostra outra festa é recusada sem gravar; troca com chave recupera a resposta perdida", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40, undefined, undefined, "Ana Maria Sintética");
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const raiz = await entrar(A);
    const deps = { pepper: pepper(), hoje: new Date().toISOString().slice(0, 10) };
    const eventos = async () => (await a.query("SELECT count(*)::int AS n FROM area_familia_eventos WHERE festa_id IN ($1::uuid, $2::uuid)", [A.festaId, B.festaId])).rows[0].n;
    const sessoes = async () => (await a.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE revogada_em IS NULL)::int AS ativas FROM area_familia_sessoes WHERE id = $1::uuid OR origem_sessao_id = $1::uuid", [raiz.sessaoId])).rows[0];

    // Aba 1 mostra A; a aba 2 troca para B (o cookie, um por empresa, passa a ser o da filha em B).
    const chave1 = randomUUID();
    const paraB = await ok(await trocar(A, raiz.token, B.festaId, chave1));
    const sB = (await sessao(B, paraB.token))!;
    // A aba 1 age com a festa que mostra (A): recusada antes de gravar, em toda ação, mesmo a que não tem alvo no corpo.
    const antes = await eventos();
    for (const acao of [{ acao: "REMOVER_SEGUNDO" }, { acao: "LINK_SEGUNDO" }, { acao: "CONVIDAR_SEGUNDO", nome: "João Sintético", whatsapp: "21988887777" }] as const) {
      assert.deepEqual(await acoes().agirComSessao(executor(a), B.codigo, paraB.token, sB, A.festaId, acao as never, deps), { ok: false, motivo: "FESTA_TROCADA" }, acao.acao);
    }
    assert.equal(await eventos(), antes, "nada gravado");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'SEGUNDO_RESPONSAVEL'", [B.festaId])).rows[0].n, 0, "nenhum segundo criado em B");
    // A festa exibida igual à da sessão (inclusive em maiúsculas) segue para a ação.
    assert.notDeepEqual(await acoes().agirComSessao(executor(a), B.codigo, paraB.token, sB, B.festaId.toUpperCase(), { acao: "REMOVER_SEGUNDO" }, deps), { ok: false, motivo: "FESTA_TROCADA" });

    // Resposta da troca perdida: o navegador ficou com o cookie da raiz. A mesma chave recupera a filha, sem gravar nada,
    // nem a marca de uso (último uso de 6 minutos atrás continua igual; lerSessao o atualizaria).
    await a.query("UPDATE area_familia_sessoes SET ultimo_uso_em = clock_timestamp() - interval '6 minutes' WHERE id IN ($1::uuid, $2::uuid)", [paraB.sessaoId, raiz.sessaoId]);
    const usos = async () => (await a.query("SELECT id::text AS id, ultimo_uso_em FROM area_familia_sessoes WHERE id IN ($1::uuid, $2::uuid) ORDER BY id", [paraB.sessaoId, raiz.sessaoId])).rows;
    const usosAntes = await usos();
    const fotografia = await sessoes();
    const rec = await varias().recuperarTroca(executor(a), A.codigo, pedido(raiz.token, chave1), B.festaId);
    assert.deepEqual(rec && { token: rec.token, lembrar: rec.lembrar }, { token: paraB.token, lembrar: paraB.lembrar });
    assert.deepEqual(await usos(), usosAntes, "recuperar não marca uso");
    // A rota lê a sessão sem marcar uso (marcarUso: false); a leitura comum marca.
    assert.equal((await acesso().lerSessao(executor(a), A.codigo, raiz.token, { marcarUso: false }))?.festaId, A.festaId);
    assert.deepEqual(await usos(), usosAntes, "leitura da rota da troca não marca uso");
    assert.equal(rec?.expiraEm.getTime(), paraB.expiraEm.getTime());
    assert.equal((await varias().recuperarTroca(executor(a), A.codigo, pedido(raiz.token, chave1), B.festaId.toUpperCase()))?.token, paraB.token, "UUID em maiúsculas");
    assert.deepEqual(await sessoes(), fotografia, "recuperar não cria nem revoga sessão");
    // Outra chave, outra festa, outro cookie ou outro buffet: nada a recuperar.
    assert.equal(await varias().recuperarTroca(executor(a), A.codigo, pedido(raiz.token), B.festaId), null, "outra chave");
    assert.equal(await varias().recuperarTroca(executor(a), A.codigo, pedido(raiz.token, chave1), A.festaId), null, "outra festa");
    assert.equal(await varias().recuperarTroca(executor(a), A.codigo, pedido(undefined, chave1), B.festaId), null, "outro cookie");
    assert.equal(await varias().recuperarTroca(executor(a), A.codigo, { ...pedido(raiz.token, chave1), pepper: "outro" }, B.festaId), null, "sem o pepper");
    assert.equal(await varias().recuperarTroca(executor(a), "outro-buffet", pedido(raiz.token, chave1), B.festaId), null, "outro buffet");
    // Repetir a troca com a raiz e a mesma chave enquanto a filha está ativa: recusada sem gravar (a rota então recupera).
    assert.deepEqual(await trocar(A, raiz.token, B.festaId, chave1), RECUSADO);
    assert.deepEqual(await sessoes(), fotografia);

    // Troca a partir da filha (B → A), resposta perdida: o cookie ficou com a filha revogada (TROCA_DE_FESTA). A mesma
    // chave ainda recupera a filha nova; a filha revogada não recupera a troca anterior (chave1) nem abre nada sozinha.
    const chave2 = randomUUID();
    const deVolta = await ok(await trocar(B, paraB.token, A.festaId, chave2));
    assert.equal(await sessao(B, paraB.token), null);
    assert.equal((await varias().recuperarTroca(executor(a), B.codigo, pedido(paraB.token, chave2), A.festaId))?.token, deVolta.token);
    assert.equal(await varias().recuperarTroca(executor(a), A.codigo, pedido(raiz.token, chave1), B.festaId), null, "a filha de chave1 caiu");
    // Fora da janela (a sessão da área só registra uso e revogação; a janela vem por parâmetro), a filha revogada não recupera.
    assert.equal(varias().JANELA_RECUPERAR_TROCA, "10 minutes");
    assert.equal(await varias().recuperarTroca(executor(a), B.codigo, pedido(paraB.token, chave2), A.festaId, "0 seconds"), null, "fora da janela");

    // Chave já usada com a raiz sem filha ativa (forçado: a filha cai sem cascata, só ela): a troca é recusada antes de
    // gravar qualquer coisa (o token derivado já existe).
    await a.query("UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'TROCA_DE_FESTA' WHERE id = $1::uuid", [deVolta.sessaoId]);
    assert.equal((await linha(raiz.sessaoId)).revogada, false, "a raiz segue ativa");
    const semFilha = await sessoes();
    assert.deepEqual(await trocar(A, raiz.token, B.festaId, chave1), RECUSADO, "chave1 já gerou uma sessão");
    assert.deepEqual(await sessoes(), semFilha, "nada gravado");
    assert.ok((await ok(await trocar(A, raiz.token, B.festaId))).token !== paraB.token, "chave nova troca normalmente");
  });
});

test("156: recusas iguais — outro cliente, outro buffet, contrato cancelado, área fechada, festa invalidada e segundo responsável", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40);
    const outroCliente = await festa(60, A.c);
    const outroBuffet = await festa(70);
    const cancelada = await festa(80, A.c, doCliente(A), "Caio Sintético");
    const fechada = await festa(90, A.c, doCliente(A), "Duda Sintética");
    const invalidada = await festa(100, A.c, doCliente(A), "Enzo Sintético");
    // Há mais de 30 dias pela data de São Paulo, como no fechamento (SQL_FECHAMENTO_AREA): current_date segue o fuso do
    // servidor (UTC na CI) e, entre 00:00 e 03:00 UTC, deixaria a área ainda aberta.
    await a.query("UPDATE fechamentos SET data_evento = (now() AT TIME ZONE 'America/Sao_Paulo')::date - 31 WHERE id = (SELECT fechamento_id FROM contratos WHERE id = $1::uuid)", [fechada.contratoId]);
    // Cancelar e invalidar sem os gatilhos: o banco (019, 124) exige o fluxo de cancelamento e a vigência coerente; aqui só o
    // predicado da troca está em teste (como na suíte da 123). Antes, as travas adiadas da assinatura rodam com o contrato
    // ainda assinado.
    await validarAgora(a);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [cancelada.contratoId]);
    await a.query("UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste da 156' WHERE id = $1::uuid", [invalidada.festaId, A.ctx.usuarioId]);
    await a.query("SET LOCAL session_replication_role = origin");
    const raiz = await entrar(A);
    const sA = (await sessao(A, raiz.token))!;

    assert.deepEqual((await varias().listarFestasDoContratante(executor(a), sA)).map((x) => x.id), [A.festaId], "só a festa aberta do cadastro");
    for (const [rotulo, destino] of [
      ["outro cliente do mesmo buffet", outroCliente.festaId], ["outro buffet", outroBuffet.festaId], ["contrato cancelado", cancelada.festaId],
      ["área fechada", fechada.festaId], ["festa invalidada", invalidada.festaId], ["festa inexistente", randomUUID()],
    ] as const) {
      assert.deepEqual(await trocar(A, raiz.token, destino), RECUSADO, rotulo);
    }
    // O CPF igual em outro buffet é outro cadastro: também recusa.
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE origem_sessao_id = $1::uuid", [raiz.sessaoId])).rows[0].n, 0, "nenhuma filha criada");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM festa_pessoas WHERE festa_id = ANY($1::uuid[])", [[outroCliente.festaId, outroBuffet.festaId, cancelada.festaId, fechada.festaId]])).rows[0].n, 0, "nenhuma pessoa criada");

    // Segundo responsável: nem lista nem troca, mesmo com festas do mesmo cadastro abertas.
    const B = await festa(110, A.c, doCliente(A), "Fábio Sintético");
    await admin().cadastrarSegundo(executor(a), A.ctx, A.festaId, { nome: "Gil Segundo", whatsapp: "11944443333" }, pepper());
    const seg = await entrar(A, "SEGUNDO_RESPONSAVEL", null);
    const sSeg = (await sessao(A, seg.token))!;
    assert.deepEqual(await varias().listarFestasDoContratante(executor(a), sSeg), []);
    assert.deepEqual(await trocar(A, seg.token, B.festaId), RECUSADO);
    // E o banco recusa filha do segundo responsável mesmo escrita à mão.
    const contratanteB = await id(a, "INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_usuario_id) VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid) RETURNING id",
      [B.festaId, A.ctx.empresaId, A.clienteId, A.ctx.usuarioId]);
    await recusaSql(`INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, origem_sessao_id, token_hash, lembrar, expira_em)
                     SELECT $1::uuid, $2::uuid, empresa_id, id, $3, lembrar, expira_em FROM area_familia_sessoes WHERE id = $4::uuid`,
      [contratanteB, B.festaId, "h".repeat(64), seg.sessaoId], /só o contratante troca/, "filha a partir do segundo responsável");
    // A família não cria contratante de festa de outro cliente.
    const pessoaA = sA.pessoaId;
    await recusaSql("INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_pessoa_id) VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid)",
      [outroCliente.festaId, A.ctx.empresaId, outroCliente.clienteId, pessoaA], /só o contratante da mesma festa cadastra/, "contratante de outro cliente pela família");
  });
});

test("156: cascatas — sair, sair de todos na festa B, desconectar todos na festa B e troca de contato derrubam tudo do cadastro", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const estranha = await festa(80, A.c);
    const limparLimite = () => a.query("UPDATE validacoes_identidade_cliente SET criado_em = criado_em - interval '25 hours' WHERE cliente_id = $1::uuid OR festa_pessoa_id IS NOT NULL", [A.clienteId]);
    const daEstranha = await entrar(estranha);

    // 1. Sair na filha: cai a filha, a raiz (SAIR) e as irmãs.
    const r1 = await entrar(A);
    const f1 = await ok(await trocar(A, r1.token, B.festaId));
    await acesso().sair(executor(a), (await sessao(B, f1.token))!);
    assert.deepEqual(await linha(r1.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "SAIR"]);
    assert.equal(await sessao(A, r1.token), null);
    // Sair na raiz: a filha cai com ORIGEM_ENCERRADA.
    const r2 = await entrar(A);
    const f2 = await ok(await trocar(A, r2.token, B.festaId));
    await acesso().sair(executor(a), (await sessao(A, r2.token))!);
    assert.deepEqual(await linha(f2.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "ORIGEM_ENCERRADA"]);
    assert.equal(await sessao(B, f2.token), null);

    // 2. "Sair de todos" na festa B derruba a sessão que entrou pela A (outro aparelho) e a filha.
    await limparLimite();
    const r3 = await entrar(A);
    const f3 = await ok(await trocar(A, r3.token, B.festaId));
    const outroAparelho = await entrar(A);
    await acesso().sairDeTodos(executor(a), (await sessao(B, f3.token))!);
    for (const s of [r3.sessaoId, f3.sessaoId, outroAparelho.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
    assert.ok(await sessao(estranha, daEstranha.token), "o outro cliente segue conectado");
    // 2b. "Sair de todos" AUTENTICADO com a filha de B, e uma troca termina antes da saída (como na rota, que autentica fora
    // da transação): o cadastro autenticado conclui a saída (raiz, filha nova e outro aparelho caem).
    await limparLimite();
    const r6 = await entrar(A);
    const f6 = await ok(await trocar(A, r6.token, B.festaId));
    const autenticada6 = (await sessao(B, f6.token))!;
    const cadastro6 = (await varias().cadastroDaSessao(executor(a), autenticada6))!;
    assert.deepEqual([cadastro6.raizId, cadastro6.clienteId], [r6.sessaoId, A.clienteId]);
    const g6 = await ok(await trocar(B, f6.token, A.festaId));
    const outro6 = await entrar(A);
    assert.equal((await linha(f6.sessaoId)).motivo, "TROCA_DE_FESTA");
    await varias().sairDeTodosDoCadastro(executor(a), autenticada6, cadastro6);
    for (const s of [r6.sessaoId, g6.sessaoId, outro6.sessaoId]) assert.deepEqual(await linha(s).then((l) => [l.revogada, l.motivo]), [true, "SAIR_DE_TODOS"], s);
    assert.ok(await sessao(estranha, daEstranha.token), "o outro cliente segue conectado");
    // Um pedido NOVO com o cookie substituído (ou vencido) não autentica: a rota não chega a sair (só apaga o cookie).
    await limparLimite();
    const r8 = await entrar(A);
    const f8 = await ok(await trocar(A, r8.token, B.festaId));
    await ok(await trocar(B, f8.token, A.festaId));
    assert.equal(await sessao(B, f8.token), null, "cookie substituído pela troca não autentica");
    const r9 = await entrar(A);
    await a.query("UPDATE area_familia_sessoes SET expira_em = criado_em + interval '1 millisecond' WHERE id = $1::uuid", [r9.sessaoId]);
    assert.equal(await sessao(A, r9.token), null, "cookie vencido não autentica");
    assert.equal(await varias().cadastroDaSessao(executor(a), { ...(await sessao(estranha, daEstranha.token))!, papel: "SEGUNDO_RESPONSAVEL" }), null, "segundo responsável segue pelo caminho de antes");

    // 2c. "Sair deste aparelho" autenticado com a filha de B, e uma troca para A termina antes da saída: cai a RAIZ do
    // aparelho e, com ela, a filha nova; o outro aparelho do mesmo cadastro continua.
    await limparLimite();
    const r10 = await entrar(A);
    const f10 = await ok(await trocar(A, r10.token, B.festaId));
    const autenticada10 = (await sessao(B, f10.token))!;
    const cadastro10 = (await varias().cadastroDaSessao(executor(a), autenticada10))!;
    const g10 = await ok(await trocar(B, f10.token, A.festaId));
    const outro10 = await entrar(A);
    await varias().sairDesteAparelho(executor(a), autenticada10, cadastro10);
    assert.deepEqual(await linha(r10.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "SAIR"]);
    assert.deepEqual(await linha(g10.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "ORIGEM_ENCERRADA"]);
    assert.equal(await sessao(A, g10.token), null, "o cookie devolvido pela troca não vale mais");
    assert.ok(await sessao(A, outro10.token), "o outro aparelho segue conectado");

    // 3. "Desconectar todos" do buffet na festa B derruba a sessão que entrou pela A, mesmo sem filha em B.
    await limparLimite();
    const r4 = await entrar(A);
    const f4 = await ok(await trocar(A, r4.token, B.festaId));
    const soEmA = await entrar(A);
    await admin().desconectarTodos(executor(a), B.ctx, B.festaId);
    for (const s of [r4.sessaoId, f4.sessaoId, soEmA.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
    assert.ok(await sessao(estranha, daEstranha.token), "o outro cliente segue conectado");
    // 3b. Sem nenhuma sessão do contratante em B (nunca entrou lá ou já saiu): o "Desconectar todos" de B alcança A também.
    await limparLimite();
    const semB = await entrar(A);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE festa_id = $1::uuid AND revogada_em IS NULL", [B.festaId])).rows[0].n, 0);
    const desc = await admin().desconectarTodos(executor(a), B.ctx, B.festaId);
    assert.equal((await linha(semB.sessaoId)).revogada, true, "a sessão de A cai pelo cadastro");
    assert.equal(desc.desconectados, 1, "um aparelho (o de A)");
    // 3c. Um aparelho que entrou por código em A e outro por código em B: "Desconectar todos" de B conta os dois.
    await limparLimite();
    const porA = await entrar(A);
    const porB = await entrar(B);
    const desc2 = await admin().desconectarTodos(executor(a), B.ctx, B.festaId);
    for (const s of [porA.sessaoId, porB.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
    assert.equal(desc2.desconectados, 2, "um por raiz, das sessões que esta operação derrubou");
    // 3d. Raiz em A com filha em B: um aparelho só.
    await limparLimite();
    const r7 = await entrar(A);
    await ok(await trocar(A, r7.token, B.festaId));
    assert.equal((await admin().desconectarTodos(executor(a), A.ctx, A.festaId)).desconectados, 1, "raiz e filha = um aparelho");
    // 3e. Raiz já vencida (sem revogação) cai junto, mas não conta: só aparelhos ainda no prazo.
    await limparLimite();
    const vencida = await entrar(A);
    const viva = await entrar(A);
    await a.query("UPDATE area_familia_sessoes SET expira_em = criado_em + interval '1 millisecond' WHERE id = $1::uuid", [vencida.sessaoId]);
    assert.equal((await admin().desconectarTodos(executor(a), A.ctx, A.festaId)).desconectados, 1, "só o aparelho no prazo");
    for (const s of [vencida.sessaoId, viva.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
    assert.ok(await sessao(estranha, daEstranha.token), "o outro cliente segue conectado");

    // 4. Troca de contato do cadastro: tudo cai.
    await limparLimite();
    const r5 = await entrar(A);
    const f5 = await ok(await trocar(A, r5.token, B.festaId));
    await a.query("UPDATE clientes SET whatsapp = '11911112222' WHERE id = $1::uuid", [A.clienteId]);
    assert.equal(await sessao(A, r5.token), null);
    assert.equal(await sessao(B, f5.token), null);
    assert.ok(await sessao(estranha, daEstranha.token), "o outro cliente segue conectado");
    // Sessão revogada não volta, nem a filha.
    await recusaSql("UPDATE area_familia_sessoes SET revogada_em = NULL, motivo_revogacao = NULL WHERE id = $1::uuid", [f5.sessaoId], /23514|revogad/, "filha revogada não volta");
  });
});

test("156: travas do banco — prazo e lembrar da filha presos à raiz, encurtar a raiz encurta a filha, origem imutável, sem cadeia", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const raiz = await entrar(A, "CONTRATANTE", A.cpf, true);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    const pessoaB = (await a.query<{ id: string }>("SELECT id::text AS id FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'CONTRATANTE'", [B.festaId])).rows[0].id;
    const inserirFilha = (origem: string, expira: string, lembrar: boolean) => recusaSql(
      `INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, origem_sessao_id, token_hash, lembrar, expira_em)
       SELECT $1::uuid, $2::uuid, empresa_id, id, $3, $5, ${expira} FROM area_familia_sessoes WHERE id = $4::uuid`,
      [pessoaB, B.festaId, randomUUID().replace(/-/g, "").padEnd(64, "0"), origem, lembrar], /sem origem válida/, `filha ${expira} lembrar=${lembrar}`);
    await inserirFilha(raiz.sessaoId, "expira_em + interval '1 minute'", true);
    await inserirFilha(raiz.sessaoId, "expira_em", false);
    await inserirFilha(filha.sessaoId, "expira_em", true); // filha de filha (cadeia)
    // Sem origem e sem validação: o CHECK da prova recusa.
    await recusaSql(`INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, token_hash, lembrar, expira_em)
                     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, false, now() + interval '1 hour')`,
      [pessoaB, B.festaId, A.ctx.empresaId, "f".repeat(64)], /kidmais156_sessoes_prova_check/, "sem prova nenhuma");

    // Origem imutável (nem para nula, nem para outra).
    await recusaSql("UPDATE area_familia_sessoes SET origem_sessao_id = NULL WHERE id = $1::uuid", [filha.sessaoId], /origem da sessão é imutável|prova_check/, "origem para nula");
    const outraRaiz = await entrar(A, "CONTRATANTE", A.cpf, true);
    await recusaSql("UPDATE area_familia_sessoes SET origem_sessao_id = $2::uuid WHERE id = $1::uuid", [filha.sessaoId, outraRaiz.sessaoId], /origem da sessão é imutável/, "origem trocada");

    // Encurtar a raiz encurta a filha (nunca passa do prazo da raiz).
    await a.query("UPDATE area_familia_sessoes SET expira_em = clock_timestamp() + interval '1 hour' WHERE id = $1::uuid", [raiz.sessaoId]);
    const [r, fl] = [await linha(raiz.sessaoId), await linha(filha.sessaoId)];
    assert.equal(fl.revogada, false);
    assert.ok(fl.expira.getTime() <= r.expira.getTime(), "filha encurtada junto");
    assert.ok((fl.expira.getTime() - Date.now()) / 3_600_000 < 1.01);
    // Raiz vencida não gera filha nova (o prazo vai a 1 ms depois da criação, já no passado pelo relógio).
    await a.query("UPDATE area_familia_sessoes SET expira_em = criado_em + interval '1 millisecond' WHERE id = $1::uuid", [outraRaiz.sessaoId]);
    assert.ok((await linha(outraRaiz.sessaoId)).expira.getTime() < Date.now());
    await inserirFilha(outraRaiz.sessaoId, "expira_em", true);
    // Raiz revogada também não.
    const terceira = await entrar(A, "CONTRATANTE", A.cpf, true);
    await acesso().sair(executor(a), (await sessao(A, terceira.token))!);
    await inserirFilha(terceira.sessaoId, "expira_em", true);
  });
});

test("156: o down recusa quando há sessão de outra festa gravada", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const raiz = await entrar(A);
    await ok(await trocar(A, raiz.token, B.festaId));
    await recusaSql("SET LOCAL kidmais.rollback_156 = 'remover-varias-festas-vazias';" + semTransacao(DOWN), [], /há sessões de outra festa gravadas/, "down com dados");
    assert.ok((await a.query("SELECT to_regprocedure('public.kidmais156_sessao_cascata()') IS NOT NULL AS ok")).rows[0].ok, "a 156 segue instalada");
  });
});

/**
 * Testes de duas conexões: os dados ficam GRAVADOS (a outra conexão precisa vê-los). São os últimos do arquivo; o banco da
 * suíte é descartável. Cada conexão tem statement_timeout de 15 s para nada ficar preso se o teste errar.
 */
async function gravado<T>(corpo: () => Promise<T>): Promise<T> {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const r = await corpo();
    await a.query("COMMIT");
    return r;
  } catch (e) {
    await a.query("ROLLBACK");
    throw e;
  } finally { nativos.clear(); restaurarAmbiente(); restaurarPool(); }
}
/** Conexões a e b e um observador (obs) para ver as esperas no PostgreSQL (pg_blocking_pids), sem depender do relógio. */
type Esperas = { obs: Client; pidA: number; pidB: number };
async function duasConexoes(corpo: (b: Client, e: Esperas) => Promise<void>) {
  const b = await conectarDescartavel({ travar: false });
  const obs = await conectarDescartavel({ travar: false });
  const pid = async (c: Client) => Number((await c.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0].p);
  try {
    await corpo(b, { obs, pidA: await pid(a), pidB: await pid(b) });
  } finally {
    await b.query("ROLLBACK").catch(() => undefined);
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(b);
    await encerrarDescartavel(obs);
  }
}
/** Espera (no observador) até a conexão `alvo` estar bloqueada pela conexão `por`. */
async function esperaPor(obs: Client, alvo: number, por: number) {
  for (let i = 0; i < 400; i++) {
    const bloqueadores = (await obs.query<{ b: number[] }>("SELECT pg_blocking_pids($1) AS b", [alvo])).rows[0].b.map(Number);
    if (bloqueadores.includes(por)) return;
    await new Promise((fim) => setTimeout(fim, 25));
  }
  throw new Error(`pid ${alvo} não ficou esperando ${por}`);
}
const comecar = async (c: Client) => { await c.query("BEGIN"); await c.query("SET LOCAL statement_timeout = '15s'"); };

test("156: duas conexões — troca concluída × revogação da raiz: a revogação espera e derruba também a filha nova", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { B, C, raiz, filha } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const C = await festa(80, A.c, doCliente(A), "Carla Sintética");
    const raiz = await entrar(A);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    return { B, C, raiz, filha };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    // T (b): a troca B → C termina, com a raiz e a filha presas, e ainda não fez COMMIT.
    const autenticada = (await acesso().lerSessao(executor(b), B.codigo, filha.token))!;
    await comecar(b);
    const nova = await ok(await varias().trocarFesta(executor(b), autenticada, C.festaId, "Safari no iPhone", pedido()));
    // R (a): revoga a RAIZ direto (como o cancelamento do contrato da festa A): espera T.
    await comecar(a);
    const revogacao = a.query("UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'CONTRATO_CANCELADO' WHERE id = $1::uuid", [raiz.sessaoId]);
    await esperaPor(obs, pidA, pidB);
    await b.query("COMMIT");
    await revogacao;
    await a.query("COMMIT");
    assert.deepEqual(await linha(raiz.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "CONTRATO_CANCELADO"]);
    assert.deepEqual(await linha(nova.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "ORIGEM_ENCERRADA"], "a filha nova cai pela cascata");
    assert.equal(await acesso().lerSessao(executor(a), C.codigo, nova.token), null);
  });
});

test("156: duas conexões — revogação que prende a filha e pede a raiz × troca: a troca desiste pelo teto (55P03) e a revogação termina", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { B, C, raiz, filha } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const C = await festa(80, A.c, doCliente(A), "Carla Sintética");
    const raiz = await entrar(A);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    return { B, C, raiz, filha };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    const autenticada = (await acesso().lerSessao(executor(b), B.codigo, filha.token))!;
    // R (a): prende a FILHA (como a troca de contato, que derruba a filha e depois, pela cascata, a raiz). Depois que T
    // começa a travar as sessões, R pede a raiz: se T já a tiver, há ciclo, e T precisa desistir antes do detector de R.
    await comecar(a);
    await a.query("SELECT 1 FROM area_familia_sessoes WHERE id = $1::uuid FOR UPDATE", [filha.sessaoId]);
    // T (b): a troca B → C entra e trava (raiz e filha no mesmo SELECT, com teto).
    await comecar(b);
    const troca = varias().trocarFesta(executor(b), autenticada, C.festaId, "Safari no iPhone", pedido()).then(
      () => assert.fail("a troca devia desistir"), (e: unknown) => e);
    // A troca já espera a filha presa por R (conferido no PostgreSQL, não pelo relógio).
    await esperaPor(obs, pidB, pidA);
    const revogacao = a.query("UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR' WHERE id = $1::uuid", [filha.sessaoId]);
    const e = await troca;
    // Só 55P03: a troca desistiu pelo próprio teto (travarSessoes), não foi escolhida pelo detector de deadlock (40P01).
    assert.equal((e as { code?: string }).code, "55P03", `a troca desiste pelo teto: ${String((e as { code?: string }).code)}`);
    await b.query("ROLLBACK");
    await revogacao;
    await a.query("COMMIT");
    assert.deepEqual(await linha(filha.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "SAIR"]);
    assert.deepEqual(await linha(raiz.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "SAIR"], "a cascata filha → raiz terminou");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE festa_id = $1::uuid", [C.festaId])).rows[0].n, 0, "nenhuma sessão em C");
    // A repetição da rota encontra a sessão encerrada: "entre de novo".
    await comecar(b);
    assert.deepEqual(await varias().trocarFesta(executor(b), autenticada, C.festaId, "Safari no iPhone", pedido()), { ok: false, motivo: "SESSAO" });
    await b.query("ROLLBACK");
  });
});

test("156: duas conexões — \"Desconectar todos\" pelas festas A e B do mesmo cadastro ao mesmo tempo: as duas terminam e os dois segundos caem", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { A, B, raiz, filha, segA, segB } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    await admin().cadastrarSegundo(executor(a), A.ctx, A.festaId, { nome: "Gil Segundo", whatsapp: "11944443333" }, pepper());
    await admin().cadastrarSegundo(executor(a), B.ctx, B.festaId, { nome: "Iara Segunda", whatsapp: "11955554444" }, pepper());
    const segA = await entrar(A, "SEGUNDO_RESPONSAVEL", null);
    const segB = await entrar(B, "SEGUNDO_RESPONSAVEL", null);
    const raiz = await entrar(A);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    return { A, B, raiz, filha, segA, segB };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    await comecar(a);
    await comecar(b);
    const porA = await admin().desconectarTodos(executor(a), A.ctx, A.festaId);
    const porB = admin().desconectarTodos(executor(b), B.ctx, B.festaId);
    await esperaPor(obs, pidB, pidA); // B espera a trava do cadastro presa por A
    await a.query("COMMIT");
    const rB = await porB;
    await b.query("COMMIT");
    assert.equal(porA.desconectados, 2, "o segundo de A e o aparelho do contratante (raiz + filha)");
    assert.equal(rB.desconectados, 1, "só o segundo de B sobrou");
    for (const s of [raiz.sessaoId, filha.sessaoId, segA.sessaoId, segB.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
  });
});

/** Marca quando a promessa termina, para conferir que uma operação segue esperando uma trava. */
function acompanhar<T>(p: Promise<T>) {
  const estado = { pronto: false };
  const fim = p.then((v) => { estado.pronto = true; return v; }, (e) => { estado.pronto = true; throw e; });
  return { estado, fim };
}

test("156: duas conexões — transação do painel com a empresa travada × troca: a troca espera na empresa, sem deadlock", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { A, B, C, raiz, filha, outro } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const C = await festa(80, A.c, doCliente(A), "Carla Sintética");
    const outro = await festa(90, A.c); // outro cliente do mesmo buffet
    const raiz = await entrar(A);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    return { A, B, C, raiz, filha, outro };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    const autenticada = (await acesso().lerSessao(executor(b), B.codigo, filha.token))!;
    // P (a): como withTenantTransaction, trava a empresa FOR UPDATE antes de tudo.
    await comecar(a);
    await a.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [A.ctx.empresaId]);
    // T (b): a troca B → C pede a empresa em KEY SHARE antes da trava do cadastro: espera P sem segurar nada.
    await comecar(b);
    const troca = acompanhar(varias().trocarFesta(executor(b), autenticada, C.festaId, "Safari no iPhone", pedido()));
    await esperaPor(obs, pidB, pidA);
    assert.equal(troca.estado.pronto, false, "a troca espera a empresa");
    // P segue: "Desconectar todos" da festa A pega a trava do cadastro e as sessões sem cruzar com T.
    const desc = await admin().desconectarTodos(executor(a), A.ctx, A.festaId);
    assert.equal(desc.desconectados, 1, "raiz e filha = um aparelho");
    await a.query("COMMIT");
    assert.deepEqual(await troca.fim, { ok: false, motivo: "SESSAO" }, "a troca termina depois e encontra a sessão encerrada");
    await b.query("COMMIT");
    // A mesma sessão encerrada recebe SESSAO seja qual for o destino: fora do cadastro, a própria festa ou outra do cadastro.
    for (const destino of [outro.festaId, B.festaId, C.festaId, randomUUID()]) {
      await comecar(b);
      assert.deepEqual(await varias().trocarFesta(executor(b), autenticada, destino, "Safari no iPhone", pedido()), { ok: false, motivo: "SESSAO" }, destino);
      await b.query("ROLLBACK");
    }
    for (const id of [raiz.sessaoId, filha.sessaoId]) assert.equal((await linha(id)).revogada, true, id);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE festa_id = $1::uuid", [C.festaId])).rows[0].n, 0, "nenhuma sessão em C");
  });
});

test("156: duas conexões — ação da família com a festa B travada × sair deste aparelho: a saída espera na festa, antes das sessões", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { B, raiz, filha } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const raiz = await entrar(A);
    const filha = await ok(await trocar(A, raiz.token, B.festaId));
    return { B, raiz, filha };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    const autenticada = (await acesso().lerSessao(executor(b), B.codigo, filha.token))!;
    const cadastro = (await varias().cadastroDaSessao(executor(b), autenticada))!;
    // F (a): como agirComSessao, trava a festa B FOR UPDATE; a sessão vem depois.
    await comecar(a);
    await a.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR UPDATE", [B.festaId]);
    // S (b): sair deste aparelho com a filha de B. Espera a festa B antes de prender qualquer sessão.
    await comecar(b);
    const saida = acompanhar(varias().sairDesteAparelho(executor(b), autenticada, cadastro));
    await esperaPor(obs, pidB, pidA);
    assert.equal(saida.estado.pronto, false, "a saída espera a festa B");
    // F pega as sessões sem esperar (S ainda não prendeu nenhuma): NOWAIT falharia se estivessem presas.
    await a.query("SELECT 1 FROM area_familia_sessoes WHERE id IN ($1::uuid, $2::uuid) FOR UPDATE NOWAIT", [filha.sessaoId, raiz.sessaoId]);
    await a.query("COMMIT");
    await saida.fim;
    await b.query("COMMIT");
    assert.deepEqual(await linha(raiz.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "SAIR"]);
    assert.deepEqual(await linha(filha.sessaoId).then((l) => [l.revogada, l.motivo]), [true, "ORIGEM_ENCERRADA"]);
  });
});

for (const modo of ["deste aparelho", "de todos"] as const) {
  test(`156: duas conexões — troca sem COMMIT × sair ${modo}: a saída espera e derruba também a filha nova`, { skip: !opt(), timeout: 600_000 }, async (t) => {
    if (!pronto) return t.skip("modelo sem a 125");
    const { B, C, raiz, filha, outra } = await gravado(async () => {
      const A = await festa(40);
      const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
      const C = await festa(80, A.c, doCliente(A), "Carla Sintética");
      const raiz = await entrar(A);
      const filha = await ok(await trocar(A, raiz.token, B.festaId));
      const outra = await entrar(A); // outro aparelho do mesmo cadastro
      return { B, C, raiz, filha, outra };
    });
    await duasConexoes(async (b, { obs, pidA, pidB }) => {
      // A saída autentica (fora da transação) com o cookie da filha em B.
      const paraSair = (await acesso().lerSessao(executor(a), B.codigo, filha.token))!;
      const cadastro = (await varias().cadastroDaSessao(executor(a), paraSair))!;
      // T (b): o mesmo aparelho troca B → C e ainda não fez COMMIT.
      await comecar(b);
      const nova = await ok(await varias().trocarFesta(executor(b), (await acesso().lerSessao(executor(b), B.codigo, filha.token))!, C.festaId, "Safari no iPhone", pedido()));
      // S (a): espera a trava do cadastro.
      await comecar(a);
      const saida = acompanhar(modo === "deste aparelho"
        ? varias().sairDesteAparelho(executor(a), paraSair, cadastro)
        : varias().sairDeTodosDoCadastro(executor(a), paraSair, cadastro));
      await esperaPor(obs, pidA, pidB);
      assert.equal(saida.estado.pronto, false, "a saída espera a troca");
      await b.query("COMMIT");
      await saida.fim;
      await a.query("COMMIT");
      assert.equal((await linha(raiz.sessaoId)).revogada, true, "a raiz cai");
      assert.equal((await linha(nova.sessaoId)).revogada, true, "a filha nova (C) cai");
      assert.equal(await acesso().lerSessao(executor(a), C.codigo, nova.token), null);
      assert.equal((await linha(outra.sessaoId)).revogada, modo === "de todos", modo === "de todos" ? "o outro aparelho cai" : "o outro aparelho segue");
    });
  });
}

/** Painel real: prova de tenant (empresa FOR UPDATE) e, dentro dela, para no portão até o teste liberar. */
function painelComPortao<T>(f: Festa, trabalho: (tx: ReturnType<typeof executor>) => Promise<T>) {
  let liberar!: () => void;
  const portao = new Promise<void>((r) => { liberar = r; });
  let dentro!: () => void;
  const chegou = new Promise<void>((r) => { dentro = r; });
  const fim = tenant().executarNoTenant(executor(a), { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO" }, f.ctx.empresaId, async (tx) => {
    dentro();
    await portao;
    return trabalho(tx);
  });
  return { chegou, liberar, fim };
}

test("156: duas conexões — ação da família na festa B × \"Desconectar todos\" da festa A (prova de tenant real): a ação espera na empresa e termina", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { A, B, raiz, seg, pend, segredo } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    await admin().cadastrarSegundo(executor(a), B.ctx, B.festaId, { nome: "Iara Segunda", whatsapp: "11955554444" }, pepper());
    const seg = await entrar(B, "SEGUNDO_RESPONSAVEL", null);
    const pend = await id(a, `INSERT INTO festa_pendencias (festa_id, natureza, descricao, prioridade, prazo, criado_por)
                              VALUES ($1::uuid, 'CLIENTE', 'Enviar a lista de convidados', 'NORMAL', now() + interval '10 days', $2::uuid) RETURNING id`,
      [B.festaId, B.ctx.usuarioId]);
    await admin().configurarPendenciaFamilia(executor(a), B.ctx, B.festaId, pend, { visivel: true, texto: "Enviar a lista de convidados" });
    // Link do contratante em B, sem entrada: põe o contratante do cadastro em B, e o painel de A passa a travar B também
    // (travarFestasDoCadastro). Sem isso o painel nem tentaria B e o teste não reproduziria o ciclo da r5.
    await admin().gerarLinkArea(executor(a), B.ctx, B.festaId, "CONTRATANTE");
    const raiz = await entrar(A);
    return { A, B, raiz, seg, pend, segredo: pepper() };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    const previa = (await acesso().lerSessao(executor(b), B.codigo, seg.token))!;
    // P (a): "Desconectar todos" de A pelo caminho do painel: a prova de tenant trava a empresa e para no portão.
    await comecar(a);
    const painel = painelComPortao(A, (tx) => admin().desconectarTodos(tx, A.ctx, A.festaId));
    await painel.chegou;
    // F (b): o segundo responsável de B marca a pendência: pede a empresa antes da festa B e espera P sem segurá-la.
    await comecar(b);
    const acao = acompanhar(acoes().agirComSessao(executor(b), B.codigo, seg.token, previa, B.festaId,
      { acao: "PENDENCIA_FEITA", pendencia: pend }, { pepper: segredo, hoje: new Date().toISOString().slice(0, 10) }));
    await esperaPor(obs, pidB, pidA);
    // F espera na empresa sem segurar B: na transação do painel, B está livre (NOWAIT falharia com 55P03 se F a tivesse).
    await a.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR KEY SHARE NOWAIT", [B.festaId]);
    // P segue: trava as festas do cadastro (B inclusive) sem cruzar com F.
    painel.liberar();
    assert.equal((await painel.fim).desconectados, 1, "o aparelho do contratante");
    await a.query("COMMIT");
    const r = await acao.fim;
    await b.query("COMMIT");
    assert.equal(typeof r === "object" && r.ok, true, `a ação termina: ${JSON.stringify(r)}`);
    assert.equal((await a.query("SELECT feito_em IS NOT NULL AS f FROM festa_pendencias_familia WHERE pendencia_id = $1::uuid", [pend])).rows[0].f, true, "pendência marcada");
    assert.equal((await linha(raiz.sessaoId)).revogada, true, "o contratante caiu");
    assert.equal((await linha(seg.sessaoId)).revogada, false, "o segundo de B segue");
  });
});

test("156: duas conexões — entrada por código em B sem COMMIT × \"Desconectar todos\" de A (prova de tenant real): o painel espera, derruba e conta a raiz nova", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  const { A, B, raiz, inicio, codigo, segredo } = await gravado(async () => {
    const A = await festa(40);
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const raiz = await entrar(A);
    const link = await admin().gerarLinkArea(executor(a), B.ctx, B.festaId, "CONTRATANTE");
    let codigo = "";
    const deps = { pepper: pepper(), enviarOtp: async (x: { codigo: string }) => { codigo = x.codigo; } };
    const inicio = await acesso().iniciarEntrada(executor(a), deps as never, { empresaCodigo: B.codigo, token: link.caminho.split("#")[1], documento: B.cpf }) as { ok: boolean; validacaoId: string };
    assert.equal(inicio.ok, true);
    return { A, B, raiz, inicio, codigo, segredo: pepper() };
  });
  await duasConexoes(async (b, { obs, pidA, pidB }) => {
    // E (b): confirma o código em B e ainda não fez COMMIT (a sessão nova prende a empresa em KEY SHARE).
    await comecar(b);
    const entrada = await acesso().confirmarEntrada(executor(b), { pepper: segredo },
      { empresaCodigo: B.codigo, validacaoId: inicio.validacaoId, codigo, lembrar: false, aparelho: "Chrome no Android" }) as { ok: boolean; sessaoId: string };
    assert.equal(entrada.ok, true);
    // P (a): "Desconectar todos" de A: a prova de tenant espera E na empresa.
    await comecar(a);
    const painel = painelComPortao(A, (tx) => admin().desconectarTodos(tx, A.ctx, A.festaId));
    await esperaPor(obs, pidA, pidB);
    await b.query("COMMIT");
    await painel.chegou;
    painel.liberar();
    const desc = await painel.fim;
    await a.query("COMMIT");
    assert.equal(desc.desconectados, 2, "a raiz de A e a raiz nova de B");
    for (const s of [raiz.sessaoId, entrada.sessaoId]) assert.equal((await linha(s)).revogada, true, s);
  });
});

test("156: repetirSeTravaOcupada repete só 55P03/40P01, até 3 vezes", async () => {
  let n = 0;
  const travada = Object.assign(new Error("lock timeout"), { code: "55P03" });
  assert.equal(await varias().repetirSeTravaOcupada(async () => { n++; if (n < 3) throw travada; return "ok"; }), "ok");
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(varias().repetirSeTravaOcupada(async () => { n++; throw travada; }), /lock timeout/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(varias().repetirSeTravaOcupada(async () => { n++; throw new Error("outro"); }), /outro/);
  assert.equal(n, 1, "outro erro não repete");
});
