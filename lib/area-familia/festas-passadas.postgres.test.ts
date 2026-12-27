import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
  type Cenario,
} from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";

/**
 * Festas passadas, só leitura (subfatia 2 de várias festas; D-VP-1 e D-VP-2 de Felipe, 10/12/2026) — PostgreSQL DESCARTÁVEL
 * do modelo 125, sem migration nova. Festas reais (contrato gerado e assinado pelos dois lados); a data da festa é movida
 * para o passado depois da assinatura. Cobre: quais festas entram (mesmo cadastro e buffet, área fechada, até o fim do dia
 * data_evento + 5 anos em São Paulo), recusas iguais, segundo responsável, leitura e documentos da passada pela sessão da
 * festa aberta, Pix e ações presos à festa da sessão, nada gravado, no modelo 125 e no 156 (raiz e filha). Cada teste termina em
 * ROLLBACK.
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

const acesso = () => carregar<typeof import("./acesso.ts")>("lib/area-familia/acesso.ts");
const admin = () => carregar<typeof import("./admin.ts")>("lib/area-familia/admin.ts");
const varias = () => carregar<typeof import("./varias-festas.ts")>("lib/area-familia/varias-festas.ts");
const passadas = () => carregar<typeof import("./festas-passadas.ts")>("lib/area-familia/festas-passadas.ts");
const leitura = () => carregar<typeof import("./leitura.ts")>("lib/area-familia/leitura.ts");
const acoes = () => carregar<typeof import("./acoes.ts")>("lib/area-familia/acoes.ts");

const nativos = new Map<string, Awaited<ReturnType<typeof catalogoNativo>>>();
async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); nativos.clear(); restaurarAmbiente(); restaurarPool(); }
}
const pepper = () => process.env.IDENTIDADE_OTP_PEPPER as string;
/** Pedido de troca (cookie e chave da tela): token qualquer quando o teste não exercita a recuperação. */
const pedido = (token = randomBytes(32).toString("base64url"), chave: string = randomUUID()) => ({ token, chave, pepper: pepper() ?? "pepper-sintetico-da-troca" });
const com156 = async () => (await a.query("SELECT to_regprocedure('public.kidmais156_sessao_cascata()') IS NOT NULL AS ok")).rows[0].ok === true;
/** Hoje no fuso de São Paulo (a mesma régua do prazo de 5 anos e do fechamento da área). */
const hojeSp = async () => (await a.query<{ d: string }>("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;

type Festa = { c: Cenario; festaId: string; contratoId: string; versaoId: string; codigo: string; cpf: string; clienteId: string; ctx: { empresaId: string; usuarioId: string } };
type Cliente = { clienteId: string; cpf: string };

/** Festa real (mesmo padrão de varias-festas.postgres.test.ts): contrato assinado pelos dois lados; a festa nasce na formalização. */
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
  // Cada contrato do mesmo cliente é de outro dia: o limite de códigos por cliente (6 por hora, 12 por dia) não está em teste aqui.
  await a.query("UPDATE validacoes_identidade_cliente SET criado_em = criado_em - interval '26 hours' WHERE cliente_id = $1::uuid", [clienteId]);
  await assinarComoCliente(gerado.contrato.id, cpf);
  const festaId = (await a.query<{ id: string }>("SELECT id::text AS id FROM festas WHERE contrato_id = $1::uuid", [gerado.contrato.id])).rows[0]?.id;
  assert.ok(festaId, "a festa nasce na formalização");
  const versaoId = (await a.query<{ v: string }>("SELECT versao_vigente_id::text AS v FROM contrato_fluxos WHERE contrato_id = $1::uuid", [gerado.contrato.id])).rows[0].v;
  const codigo = (await a.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [c.empresa])).rows[0].codigo;
  return { c, festaId, contratoId: gerado.contrato.id, versaoId, codigo, cpf, clienteId, ctx: { empresaId: c.empresa, usuarioId: c.usuario } };
}
const doCliente = (f: Festa): Cliente => ({ clienteId: f.clienteId, cpf: f.cpf });

/**
 * Move a festa para o passado (data em SQL, sobre `hoje`, a data de São Paulo). Sem gatilhos: a agenda recusaria data
 * passada; aqui só o prazo da leitura está em teste. As travas adiadas da assinatura rodam antes.
 */
async function noPassado(f: Festa, expressao: string, hoje: string) {
  await validarAgora(a);
  await a.query("SET LOCAL session_replication_role = replica");
  await a.query(`UPDATE fechamentos SET data_evento = (${expressao})::date WHERE id = (SELECT fechamento_id FROM contratos WHERE id = $1::uuid)`, [f.contratoId, hoje]);
  await a.query("SET LOCAL session_replication_role = origin");
}

/** Parcelas sintéticas do contrato (uma vencida, uma em aberto, uma futura e uma paga), como em leitura.postgres.test.ts. */
async function parcelas(f: Festa) {
  let pagamento = (await a.query<{ id: string }>("SELECT pag.id::text AS id FROM pagamentos pag WHERE pag.contrato_versao_id = $1::uuid", [f.versaoId])).rows[0]?.id;
  pagamento ??= await id(a, "INSERT INTO pagamentos (contrato_versao_id, valor_total_contratado) VALUES ($1::uuid, 4000) RETURNING id", [f.versaoId]);
  await a.query("UPDATE pagamento_planos SET numero_versao = numero_versao + 100 WHERE pagamento_id = $1::uuid", [pagamento]);
  const plano = await id(a, "INSERT INTO pagamento_planos (pagamento_id, numero_versao, meio_pagamento, modalidade, quantidade_parcelas) VALUES ($1::uuid, 1, 'PIX', 'PARCELADO', 4) RETURNING id", [pagamento]);
  const ids: string[] = [];
  for (const [numero, vence] of [[1, -5], [2, 10], [3, 90], [4, -20]] as const) {
    ids.push(await id(a, "INSERT INTO pagamento_parcelas (plano_id, numero, valor_previsto, vencimento, confirma_reserva) VALUES ($1::uuid, $2, 1000, $3::date, false) RETURNING id", [plano, numero, dia(vence)]));
  }
  return ids;
}

/** Entrada completa pelo link da festa (código capturado do envio). Devolve o token e a sessão lida. */
async function entrar(f: Festa, papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL" = "CONTRATANTE", documento: string | null = f.cpf) {
  const link = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, papel);
  let codigo = "";
  const deps = { pepper: pepper(), enviarOtp: async (x: { codigo: string }) => { codigo = x.codigo; } };
  const inicio = await acesso().iniciarEntrada(executor(a), deps as never, { empresaCodigo: f.codigo, token: link.caminho.split("#")[1], documento }) as { ok: boolean; validacaoId: string };
  assert.equal(inicio.ok, true, `entrada recusada: ${JSON.stringify(inicio)}`);
  const r = await acesso().confirmarEntrada(executor(a), { pepper: pepper() }, { empresaCodigo: f.codigo, validacaoId: inicio.validacaoId, codigo, lembrar: false, aparelho: "Chrome no Android" }) as { ok: boolean; token: string; sessaoId: string };
  assert.equal(r.ok, true);
  await validarAgora(a);
  const s = await acesso().lerSessao(executor(a), f.codigo, r.token);
  assert.ok(s, "sessão ativa");
  return { ...r, s };
}

/** Linhas gravadas nesta transação (todas as tabelas): a leitura da festa passada não pode mexer em nada. */
const gravadas = async () => Number((await a.query<{ n: string }>(
  "SELECT coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::text AS n FROM pg_stat_xact_user_tables")).rows[0].n);

test.before(async () => {
  if (!opt()) return;
  process.env.FESTA_ENABLED = "true";
  a = await conectarDescartavel();
  pronto = (await a.query("SELECT to_regclass('public.festa_pendencias_familia') IS NOT NULL AS ok")).rows[0].ok === true;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("passadas: fim do prazo com datas fixas (SP, inclusive 29/02)", { skip: !opt(), timeout: 120_000 }, async () => {
  const fim = async (data: string) => (await a.query<{ f: string }>(
    `SELECT to_char(${passadas().SQL_FIM_DA_CONSULTA.replaceAll("fe.data_evento", "$1::date")} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS f`, [data])).rows[0].f;
  assert.equal(await fim("2021-06-15"), "2026-06-16 03:00", "até o fim do dia data + 5 anos em São Paulo");
  assert.equal(await fim("2024-02-29"), "2029-03-01 03:00", "29/02 + 5 anos = fim de 28/02");
  assert.equal(await fim("2023-02-28"), "2028-02-29 03:00", "28/02 visto num ano bissexto acaba no fim de 28/02");
});

test("passadas: só as do mesmo cadastro e buffet, área fechada, até o fim do dia data_evento + 5 anos (SP); recusas iguais", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const hoje = await hojeSp();
    const A = await festa(40, undefined, undefined, "Ana Maria Sintética");
    const recente = await festa(50, A.c, doCliente(A), "Bia Sintética");
    const quase5 = await festa(60, A.c, doCliente(A), "Caio Sintético");
    const limite = await festa(70, A.c, doCliente(A), "Duda Sintética");
    const fora = await festa(80, A.c, doCliente(A), "Enzo Sintético");
    const aindaAberta = await festa(90, A.c, doCliente(A), "Fábio Sintético");
    const cancelada = await festa(100, A.c, doCliente(A), "Gabi Sintética");
    const invalidada = await festa(110, A.c, doCliente(A), "Hugo Sintético");
    const semAssinada = await festa(120, A.c, doCliente(A), "Íris Sintética");
    const outroCliente = await festa(130, A.c);
    const outroBuffet = await festa(140);
    // Mesmo CPF em outro buffet é outro cadastro.
    const mesmoCpfOutroBuffet = await festa(150, undefined, undefined);
    const trocaCpf = await a.query("UPDATE clientes SET cpf = $2 WHERE id = $1::uuid", [mesmoCpfOutroBuffet.clienteId, A.cpf]);
    assert.equal(trocaCpf.rowCount, 1, "o cliente do outro buffet recebe o mesmo CPF");
    const cpfs = (await a.query<{ cpf: string }>("SELECT cpf FROM clientes WHERE id = ANY($1::uuid[]) ORDER BY id", [[A.clienteId, mesmoCpfOutroBuffet.clienteId]])).rows;
    assert.equal(cpfs.length, 2);
    assert.equal(cpfs[0].cpf, cpfs[1].cpf, "mesmo CPF nos dois buffets");

    await noPassado(recente, "$2::date - 31", hoje);
    await noPassado(quase5, "$2::date - interval '4 years 11 months'", hoje);
    await noPassado(limite, "$2::date - interval '5 years'", hoje);
    await noPassado(fora, "$2::date - interval '5 years' - interval '1 day'", hoje);
    await noPassado(aindaAberta, "$2::date - 30", hoje);
    for (const f of [cancelada, invalidada, semAssinada, outroCliente, outroBuffet, mesmoCpfOutroBuffet]) await noPassado(f, "$2::date - 400", hoje);
    await validarAgora(a);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [cancelada.contratoId]);
    await a.query("UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste das passadas' WHERE id = $1::uuid", [invalidada.festaId, A.ctx.usuarioId]);
    await a.query("UPDATE contrato_versoes SET status = 'CANCELADA' WHERE id = $1::uuid", [semAssinada.versaoId]);
    await a.query("SET LOCAL session_replication_role = origin");

    const { s } = await entrar(A);
    const p = passadas();
    const lista = await p.listarFestasPassadas(executor(a), s);
    // Em 29/02, hoje - 5 anos cai em 28/02, cujo prazo acabou ontem (28/02 + 5 anos = 28/02): a Duda sai da lista.
    const hoje29fev = hoje.endsWith("-02-29");
    const entram = hoje29fev ? [recente, quase5] : [recente, quase5, limite];
    assert.deepEqual(lista.map((x) => x.id), entram.map((f) => f.festaId), "data decrescente; o último dia dos 5 anos entra");
    assert.deepEqual(lista.map((x) => x.aniversariante), hoje29fev ? ["Bia", "Caio"] : ["Bia", "Caio", "Duda"], "só o primeiro nome");
    if (!hoje29fev) assert.equal(lista[2].data, (await a.query<{ d: string }>("SELECT ($1::date - interval '5 years')::date::text AS d", [hoje])).rows[0].d);

    // Abre: a passada, inclusive com o id em maiúsculas.
    for (const f of entram) {
      const alvo = await p.alvoDaFestaPassada(executor(a), s, f.festaId.toUpperCase());
      assert.deepEqual(alvo && [alvo.festaId, alvo.contratoId, alvo.versao.id], [f.festaId, f.contratoId, f.versaoId]);
    }
    // Recusa igual (null) para tudo o mais.
    for (const [rotulo, pedido] of [
      ["fora dos 5 anos (um dia depois)", fora.festaId], ...(hoje29fev ? [["28/02 de 5 anos atrás, visto em 29/02", limite.festaId] as const] : []), ["área ainda aberta", aindaAberta.festaId], ["a própria festa da sessão", A.festaId],
      ["contrato cancelado", cancelada.festaId], ["festa invalidada", invalidada.festaId], ["vigente não assinada", semAssinada.festaId],
      ["outro cliente do mesmo buffet", outroCliente.festaId], ["outro buffet", outroBuffet.festaId], ["mesmo CPF em outro buffet", mesmoCpfOutroBuffet.festaId],
      ["inexistente", randomUUID()], ["não é UUID", "abc"], ["lista", [quase5.festaId]],
    ] as const) {
      assert.equal(await p.alvoDaFestaPassada(executor(a), s, pedido), null, rotulo);
    }
    // A festa da sessão entra na lista (para a volta) mesmo sem a 156.
    assert.deepEqual(await p.festaDaSessaoNaLista(executor(a), s), { id: A.festaId, data: (await a.query<{ d: string }>("SELECT fe.data_evento::text AS d FROM contratos c JOIN fechamentos fe ON fe.id = c.fechamento_id WHERE c.id = $1::uuid", [A.contratoId])).rows[0].d.slice(0, 10), aniversariante: "Ana", atual: true });
  });
});

test("passadas: leitura e documentos da passada pela sessão da festa aberta; sem Pix, sem ações; Pix e ações presos à festa da sessão; nada gravado", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const hoje = await hojeSp();
    const A = await festa(40, undefined, undefined, "Ana Maria Sintética");
    const P = await festa(50, A.c, doCliente(A), "Bia Sintética");
    await noPassado(P, "$2::date - 400", hoje);
    const minhas = await parcelas(A);
    const daPassada = await parcelas(P);
    const { s } = await entrar(A);
    const l = leitura();
    const p = passadas();

    const antes = await gravadas();
    const alvo = await p.alvoDaFestaPassada(executor(a), s, P.festaId);
    assert.ok(alvo);
    const d = await l.lerMinhaFesta(executor(a), s, hoje, alvo);
    assert.ok(d);
    assert.deepEqual(d.consulta, { festaId: P.festaId });
    assert.equal(d.acoes.disponivel, false, "sem ações na passada");
    assert.deepEqual(d.acoes.pendencias, []);
    assert.equal(d.papel, "CONTRATANTE");
    assert.deepEqual(d.pagamentos.parcelas.map((x) => x.id).sort(), [...daPassada].sort(), "só as parcelas do contrato da passada");
    assert.ok(d.pagamentos.parcelas.every((x) => x.pix === false), "nenhum Pix na passada");
    assert.ok(d.pagamentos.saldoCentavos > 0, "o saldo aparece, só não se paga por aqui");
    assert.ok(d.festa.aniversariante.startsWith("Bia"));
    assert.ok(d.documentos.some((x) => x.tipo === "contrato") && d.documentos.some((x) => x.tipo === "resumo"));

    // Documentos da passada: contrato, resumo e comprovante dela; comprovante da festa aberta recusado com a passada e vice-versa.
    for (const tipo of ["contrato", "resumo"] as const) {
      const r = await l.adquirirDocumentoFamilia(executor(a), s, { tipo }, alvo);
      assert.equal(r.ok, true, tipo);
      if (r.ok) assert.equal(l.materializarDocumentoFamilia(r).pdf.subarray(0, 5).toString("latin1"), "%PDF-");
    }
    const dela = await l.comprovantesDaVersao(executor(a), P.versaoId);
    const meus = await l.comprovantesDaVersao(executor(a), A.versaoId);
    assert.ok(dela.length >= 1 && meus.length >= 1);
    assert.equal((await l.adquirirDocumentoFamilia(executor(a), s, { tipo: "comprovante", id: dela[0].id }, alvo)).ok, true);
    assert.deepEqual(await l.adquirirDocumentoFamilia(executor(a), s, { tipo: "comprovante", id: meus[0].id }, alvo), { ok: false, motivo: "NAO_ENCONTRADO" }, "comprovante da festa aberta pela passada");
    assert.deepEqual(await l.adquirirDocumentoFamilia(executor(a), s, { tipo: "comprovante", id: dela[0].id }), { ok: false, motivo: "NAO_ENCONTRADO" }, "comprovante da passada sem pedir a passada");
    assert.equal(await gravadas(), antes, "ler a festa passada e os documentos não grava nada");

    // A festa da sessão segue a mesma: leitura sem passada, Pix e ações só dela.
    const atual = await l.lerMinhaFesta(executor(a), s, hoje);
    assert.ok(atual && !("consulta" in atual), "sem `consulta` na festa da sessão");
    assert.deepEqual(atual.pagamentos.parcelas.map((x) => x.id).sort(), [...minhas].sort());
    assert.equal((await l.contratoDaSessao(executor(a), s))?.contratoId, A.contratoId, "a rota do Pix usa o contrato da sessão");
    const NAO = { ok: false, motivo: "NAO_ENCONTRADO" };
    assert.deepEqual(await acoes().executarAcaoFamilia(executor(a), s, { acao: "AVISAR_PAGAMENTO", parcela: daPassada[1] } as never, { pepper: pepper(), hoje }), NAO, "aviso de pagamento de parcela da passada");
  });
});

test("passadas: segundo responsável não vê nem abre; sessão revogada não lê", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  await emTx(async () => {
    const hoje = await hojeSp();
    const A = await festa(40);
    const P = await festa(50, A.c, doCliente(A), "Bia Sintética");
    await noPassado(P, "$2::date - 400", hoje);
    await admin().cadastrarSegundo(executor(a), A.ctx, A.festaId, { nome: "Gil Segundo", whatsapp: "11944443333" }, pepper());
    const seg = await entrar(A, "SEGUNDO_RESPONSAVEL", null);
    const p = passadas();
    assert.deepEqual(await p.listarFestasPassadas(executor(a), seg.s), []);
    assert.equal(await p.alvoDaFestaPassada(executor(a), seg.s, P.festaId), null);
    assert.equal(await p.festaDaSessaoNaLista(executor(a), seg.s), null);
    // Mesmo forjando o papel, a pessoa da sessão do segundo não é contratante: a junção recusa.
    const forjada = { ...seg.s, papel: "CONTRATANTE" as const };
    assert.deepEqual(await p.listarFestasPassadas(executor(a), forjada), []);
    assert.equal(await p.alvoDaFestaPassada(executor(a), forjada, P.festaId), null);

    const dono = await entrar(A);
    assert.equal((await p.listarFestasPassadas(executor(a), dono.s)).length, 1);
    // Sessão revogada: a porta (lerSessao) já não devolve sessão; nada é lido.
    await a.query("UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR' WHERE id = $1::uuid", [dono.sessaoId]);
    assert.equal(await acesso().lerSessao(executor(a), A.codigo, dono.token), null);
  });
});

test("passadas com a 156: a filha (na festa B) vê e abre o mesmo que a raiz", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  if (!(await com156())) return t.skip("roda no modelo 156");
  await emTx(async () => {
    const hoje = await hojeSp();
    const A = await festa(40, undefined, undefined, "Ana Maria Sintética");
    const B = await festa(60, A.c, doCliente(A), "Bruno Sintético");
    const P = await festa(70, A.c, doCliente(A), "Bia Sintética");
    await noPassado(P, "$2::date - 400", hoje);
    const raiz = await entrar(A);
    const p = passadas();
    const daRaiz = await p.listarFestasPassadas(executor(a), raiz.s);
    const troca = await varias().trocarFesta(executor(a), raiz.s, B.festaId, "Safari no iPhone", pedido());
    assert.equal(troca.ok, true, JSON.stringify(troca));
    if (!troca.ok) return;
    await validarAgora(a);
    const filha = await acesso().lerSessao(executor(a), A.codigo, troca.token);
    assert.ok(filha && filha.festaId === B.festaId);
    assert.deepEqual(await p.listarFestasPassadas(executor(a), filha), daRaiz);
    assert.deepEqual(daRaiz.map((x) => x.id), [P.festaId]);
    assert.equal((await p.alvoDaFestaPassada(executor(a), filha, P.festaId))?.festaId, P.festaId);
    // As abertas (156) e as passadas não se misturam.
    assert.deepEqual((await varias().listarFestasDoContratante(executor(a), filha)).map((x) => x.id).sort(), [A.festaId, B.festaId].sort());
  });
});

test("passadas sem a 156 (modelo 125): lista e leitura funcionam igual", { skip: !opt(), timeout: 900_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 125");
  if (await com156()) return t.skip("roda no modelo 125");
  await emTx(async () => {
    const hoje = await hojeSp();
    const A = await festa(40);
    const P = await festa(50, A.c, doCliente(A), "Bia Sintética");
    await noPassado(P, "$2::date - 400", hoje);
    const { s } = await entrar(A);
    const p = passadas();
    assert.deepEqual((await p.listarFestasPassadas(executor(a), s)).map((x) => x.id), [P.festaId]);
    assert.deepEqual(await varias().listarFestasDoContratante(executor(a), s), [], "sem a 156, nenhuma aberta listada");
    assert.equal((await p.festaDaSessaoNaLista(executor(a), s))?.id, A.festaId, "a festa da sessão entra para a volta");
    const alvo = await p.alvoDaFestaPassada(executor(a), s, P.festaId);
    assert.ok(alvo);
    assert.deepEqual((await leitura().lerMinhaFesta(executor(a), s, hoje, alvo))?.consulta, { festaId: P.festaId });
  });
});
