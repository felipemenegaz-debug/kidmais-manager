import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, carregar, catalogoNativo, catalogoNoTurno, cenario, cod, cpfValido, dia, executor, id, poolNaTransacao,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";

/**
 * Orçamento com 2 ou 3 opções (186) no PostgreSQL DESCARTÁVEL: painel (prévia, rascunho, publicar, revisar) e cliente (abrir e
 * concluir a opção escolhida). Modelo 186 e, sem a tabela nova, o 185: o código publicado antes da migration segue com um pacote.
 * Dados sintéticos; cada cenário numa transação desfeita, menos os de concorrência e da revisão depois da conclusão, que rodam num
 * banco EXCLUSIVO `kidmais_019_<n>` copiado do modelo 186 e apagado no fim.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_186 = "kidmais_v1_modelo_186";
type Admin = typeof import("./servico-admin.ts");
type Publico = typeof import("./servico-publico.ts");
type Pos = typeof import("./servico-pos-conclusao.ts");
const admin = () => carregar<Admin>("lib/fechamentos/propostas/servico-admin.ts");
const publico = () => carregar<Publico>("lib/fechamentos/propostas/servico-publico.ts");
const pos = () => carregar<Pos>("lib/fechamentos/propostas/servico-pos-conclusao.ts");
const T = (t: unknown) => t as never;
const ctx = () => ({ requestId: randomUUID(), userAgent: "pg-186" });
const ctxPublico = () => ({ requestId: randomUUID(), ip: null, userAgent: "pg-186-cliente" });
const DATA = dia(171);
const VALIDADE = new Date(Date.now() + 7 * 86_400_000).toISOString();

let a: Client, com186 = false, chaveAntes: string | undefined;
test.before(async () => {
  chaveAntes = process.env.ORCAMENTO_OPCOES_ENABLED;
  process.env.ORCAMENTO_OPCOES_ENABLED = "true";
  if (!opt()) return;
  a = await conectarDescartavel();
  com186 = (await a.query(`SELECT 1 WHERE to_regclass('public.proposta_fechamento_opcoes') IS NOT NULL`)).rowCount === 1;
});
test.after(async () => {
  if (chaveAntes === undefined) delete process.env.ORCAMENTO_OPCOES_ENABLED; else process.env.ORCAMENTO_OPCOES_ENABLED = chaveAntes;
  if (a) await encerrarDescartavel(a);
});

async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a), restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); }
}
type Erro = { code?: string; message?: string; httpStatus?: number; details?: Record<string, unknown> | null };
async function recusa(p: () => Promise<unknown>, codigo: string): Promise<Erro> {
  await a.query("SAVEPOINT recusa");
  let erro: Erro | null = null;
  try { await p(); } catch (e) { erro = e as Erro; }
  await a.query("ROLLBACK TO SAVEPOINT recusa");
  assert.ok(erro, `${codigo}: passou`);
  assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
  return erro;
}
/** Os gatilhos adiados (151 e 186) valem no COMMIT; aqui a transação é desfeita, então são conferidos na hora. */
const conferirAdiados = async (db: Client = a) => { await db.query("SET CONSTRAINTS ALL IMMEDIATE"); await db.query("SET CONSTRAINTS ALL DEFERRED"); };

/** Empresa sintética com dois pacotes na tabela: "completa" (com adicional e buffet) e o segundo, sem extras. */
async function montar(db: Client = a) {
  const c = await cenario(db, 0);
  const e = c.empresa;
  const tabela = (await db.query<{ id: string }>(`SELECT id::text AS id FROM tabelas_preco WHERE empresa_id = $1::uuid AND publicada_em IS NULL`, [e])).rows[0].id;
  const segundo = cod().toUpperCase();
  const pacote2 = await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa essencial', 2, true, true) RETURNING id`, [e, segundo]);
  await id(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 900, 'PADRAO') RETURNING id`, [tabela, pacote2]);
  const escopo = await id(db, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [tabela, pacote2]);
  await db.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 1, NULL)`, [escopo]);
  // Preço por convidado só a partir de 20: a sugestão do editor segue a linha da tabela, e abaixo dela não há sugestão.
  const porConvidado = cod().toUpperCase();
  const pacote3 = await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa por convidado', 3, true, true) RETURNING id`, [e, porConvidado]);
  await db.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 20, 'POR_CONVIDADO', 45.50, 'PADRAO')`, [tabela, pacote3]);
  const escopo3 = await id(db, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [tabela, pacote3]);
  await db.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 20, NULL)`, [escopo3]);
  const cat = cod(), adicionalCodigo = cod().toUpperCase();
  const catAdicional = await id(db, `INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria proposta') RETURNING id`, [cat]);
  const adicional = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Pula-pula', $3, $4::uuid, 'PACOTE', 1) RETURNING id`,
    [e, adicionalCodigo, cat, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25.50)`, [tabela, adicional]);
  await db.query(`INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade) VALUES ($1::uuid, $2::uuid, 'EXTRA')`, [c.pacote, adicional]);
  const categoria = await id(db, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados') RETURNING id`, [e, cod().toUpperCase()]);
  await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await db.query(`INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max) VALUES ($1::uuid, $2::uuid, 'TODOS_ATIVOS', 0, 1)`, [c.pacote, categoria]);
  await db.query(`INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
     VALUES ($1::uuid, 10, 3, 'Cartão', false, 'Cenário sintético 186')`, [e]);
  const nativo = await catalogoNativo(db, c);
  return { c, nativo, gestao: nativo.representante, equipe: c.tenant, pacote2, segundo, porConvidado, adicionalCodigo };
}
type Empresa = Awaited<ReturnType<typeof montar>>;
type Corpo = Record<string, unknown>;
const comum = (f: Empresa): Corpo => ({
  nomeReferencia: "Festa da Lia", unidadeId: null, data: DATA, configuracaoId: f.nativo.turno, inicio: "10:00", ajusteMinutos: 0,
  convidados: 30, minimoFaturavel: 30, formaPagamento: "PIX_AVISTA", validaAte: VALIDADE, motivoInterno: "Motivo interno sigiloso",
});
const essencial = (f: Empresa, extra: Corpo = {}) => ({ nome: "Essencial", pacote: f.segundo, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 200_000 }, adicionais: [], ...extra });
const completa = (f: Empresa, extra: Corpo = {}) => ({ nome: "Completa", pacote: "completa", cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], ...extra });
const conjunto = (f: Empresa, extra: Corpo = {}): Corpo => ({ ...comum(f), opcoes: [essencial(f), completa(f)], recomendada: 1, ...extra });
const umPacote = (f: Empresa, extra: Corpo = {}): Corpo => ({ ...comum(f), fim: "22:00", pacote: "completa", cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], ...extra });

const previa = (f: Empresa, corpo: Corpo, db: Client = a) => admin().previaNoTenant(executor(db), T(f.gestao), corpo);
const preparar = (f: Empresa, corpo: Corpo, db: Client = a) => admin().prepararProposta(executor(db), T(f.equipe), corpo, ctx());
const salvar = (f: Empresa, propostaId: string, corpo: Corpo, estadoEsperado: unknown, db: Client = a) =>
  admin().salvarRascunho(executor(db), T(f.equipe), propostaId, { ...corpo, estadoEsperado }, ctx());
async function gravar(operacao: "publicarProposta" | "publicarRevisao", f: Empresa, propostaId: string, corpo: Corpo, estadoEsperado: unknown, db: Client = a, chave = `pub-${randomUUID()}`) {
  const assinaturaCondicoes = (await previa(f, corpo, db)).assinaturaCondicoes;
  return admin()[operacao](executor(db), T(f.gestao), propostaId, { ...corpo, estadoEsperado, chavePublicacao: chave, assinaturaCondicoes }, ctx());
}
async function emitida(f: Empresa, corpo: Corpo = conjunto(f), db: Client = a) {
  const r = await preparar(f, corpo, db);
  const p = await gravar("publicarProposta", f, r.propostaId, corpo, r.estado, db);
  return { ...p, token: p.token! };
}
const detalhe = (f: Empresa, propostaId: string, db: Client = a) => admin().obterProposta(executor(db), T(f.gestao), propostaId);
type Vista = { situacao: string; versaoId: string; conteudoHash: string; opcoes?: Array<Vista & { nome: string; recomendada: boolean; fim: string; pacote: { nome: string }; composicao: { valorContratoCentavos: number } }>;
  pacoteComposicao: { buffet: Array<{ opcoes: Array<{ chave: string }> }> } };
const abrir = (f: Empresa, token: string, db: Client = a) => publico().abrirProposta(executor(db), f.c.empresa, { token }) as unknown as Promise<Vista>;
const conclusao = (token: string, v: { versaoId: string; conteudoHash: string }, extra: Corpo = {}) => ({
  token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chaveIntencao: `intencao-${randomUUID()}`, identidade: { tipo: "NOVO_CLIENTE" },
  cliente: { nomeCompleto: "Cliente Sintética da Silva", cpf: cpfValido(), telefone: "11999998888", whatsapp: "11999998888", email: `${randomUUID()}@example.invalid`,
    cep: "01001000", logradouro: "Rua Sintética", numero: "1", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP" },
  aniversariante: { nome: "Lia", idade: 6 }, temaFesta: "Fundo do mar", buffet: { modo: "DEPOIS" }, ...extra,
});
const concluir = (f: Empresa, corpo: unknown, db: Client = a) => publico().concluirProposta(executor(db), f.c.empresa, corpo, ctxPublico());
const fechamentos = async (propostaId: string, db: Client = a) => (await db.query<{ versao: string; pacote: string; valor: string }>(
  `SELECT proposta_versao_id::text AS versao, pacote_id::text AS pacote, valor_tabela::text AS valor FROM fechamentos WHERE proposta_id = $1::uuid`, [propostaId])).rows;
const linhas = async (propostaId: string) => (await a.query<{ nome: string; ordem: number; recomendada: boolean; publicada: boolean; numero: number; conjunto: string }>(
  `SELECT o.nome, o.ordem::int AS ordem, o.recomendada, v.publicada, v.numero, o.conjunto_id::text AS conjunto
     FROM proposta_fechamento_opcoes o JOIN proposta_fechamento_versoes v ON v.id = o.versao_id WHERE o.proposta_id = $1::uuid ORDER BY v.publicada DESC, o.conjunto_id, o.ordem`, [propostaId])).rows;
const versoes = async (propostaId: string) => (await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [propostaId])).rows[0].n;

test("sem a 186: proposta de um pacote prepara, publica, revisa, abre e conclui como hoje; a de opções responde NAO_INSTALADO e nada grava", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (com186) return t.skip("modelo com a 186");
  await emTx(async () => {
    const f = await montar();
    assert.equal((await recusa(() => previa(f, conjunto(f)), "NAO_INSTALADO")).httpStatus, 503);
    await recusa(() => preparar(f, conjunto(f)), "NAO_INSTALADO");
    const p = await emitida(f, umPacote(f));
    await recusa(() => salvar(f, p.propostaId, conjunto(f), p.estado), "NAO_INSTALADO");
    const r = await gravar("publicarRevisao", f, p.propostaId, umPacote(f, { convidados: 31 }), p.estado);
    const lista = await admin().listarPropostas(executor(a), T(f.gestao), { situacao: null, unidadeId: null, data: null, busca: null, limite: 10 });
    assert.deepEqual(lista.map((l) => [l.id, l.opcoes]), [[p.propostaId, 0]]);
    assert.equal((await admin().propostasDaData(executor(a), T(f.gestao), { data: DATA, unidadeId: null })).length, 1);
    assert.equal((await detalhe(f, p.propostaId)).conjunto, null);
    const v = await abrir(f, p.token);
    assert.equal(v.versaoId, r.versaoId); assert.ok(!("opcoes" in v));
    const { protocolo } = await concluir(f, conclusao(p.token, v));
    await conferirAdiados();
    assert.deepEqual(await publico().abrirProposta(executor(a), f.c.empresa, { token: p.token }), { situacao: "CONCLUIDA", protocolo });
    assert.deepEqual((await fechamentos(p.propostaId)).map((x) => x.versao), [r.versaoId]);
  });
});

test("publicar 2 opções e concluir a que não é a recomendada: um link, valores do servidor, um pedido só com a escolhida e as outras no histórico", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    const pv = await previa(f, conjunto(f));
    assert.equal(pv.horario.situacao, "LIVRE");
    assert.deepEqual(pv.opcoes!.map((o) => [o.nome, o.recomendada, o.conteudo.composicao.valorContratoCentavos]), [["Essencial", false, 180_000], ["Completa", true, 272_025]]);
    assert.equal(pv.conteudo!.composicao.valorContratoCentavos, 272_025, "os campos de sempre são os da recomendada");
    const pub = await emitida(f);
    await conferirAdiados();
    assert.deepEqual((await linhas(pub.propostaId)).map((l) => [l.nome, l.ordem, l.recomendada, l.publicada, l.numero]), [["Essencial", 1, false, true, 1], ["Completa", 2, true, true, 2]]);
    const antes = await detalhe(f, pub.propostaId);
    assert.equal(antes.estado!.versaoVigenteId, pub.versaoId); assert.equal(antes.rascunho, null); assert.equal(antes.conjunto!.escolhidaId, null);
    assert.deepEqual(antes.conjunto!.opcoes.map((o) => o.nome), ["Essencial", "Completa"]);
    const [item] = await admin().listarPropostas(executor(a), T(f.gestao), { situacao: "EMITIDA", unidadeId: null, data: DATA, busca: null, limite: 10 });
    assert.deepEqual([item.id, item.opcoes, item.valorContratoCentavos], [pub.propostaId, 2, 272_025]);

    const v = await abrir(f, pub.token);
    assert.equal(v.versaoId, pub.versaoId);
    assert.deepEqual(v.opcoes!.map((o) => [o.nome, o.recomendada, o.pacote.nome, o.composicao.valorContratoCentavos]),
      [["Essencial", false, "Festa essencial", 180_000], ["Completa", true, "Festa 061", 272_025]]);
    const texto = JSON.stringify(v);
    for (const proibido of ["Motivo interno sigiloso", "Festa da Lia", pub.propostaId, f.gestao.usuarioId, f.c.empresa, f.nativo.turno, "referenciaEstrutural", "conjunto"]) {
      assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
    }
    const escolhida = v.opcoes![0], outra = v.opcoes![1];
    // A opção escolhida manda: a chave do buffet da outra opção não vale, nem o hash da outra versão.
    await recusa(() => concluir(f, conclusao(pub.token, escolhida, { buffet: { modo: "AGORA", escolhas: [outra.pacoteComposicao.buffet[0].opcoes[0].chave] } })), "BUFFET_INVALIDO");
    await recusa(() => concluir(f, conclusao(pub.token, { versaoId: escolhida.versaoId, conteudoHash: outra.conteudoHash })), "PROPOSTA_REVISADA");
    const corpo = conclusao(pub.token, escolhida);
    const r = await concluir(f, corpo);
    await conferirAdiados();
    assert.deepEqual(await concluir(f, corpo), { protocolo: r.protocolo, repetida: true });
    await recusa(() => concluir(f, { ...corpo, versaoId: outra.versaoId, conteudoHash: outra.conteudoHash }), "PROPOSTA_JA_CONCLUIDA");
    await recusa(() => concluir(f, conclusao(pub.token, outra)), "PROPOSTA_JA_CONCLUIDA");
    assert.deepEqual(await fechamentos(pub.propostaId), [{ versao: escolhida.versaoId, pacote: f.pacote2, valor: "2000.00" }]);
    // Quem reabre o link (ou perdeu a resposta e trocou de opção) vê qual opção virou pedido.
    assert.deepEqual(await publico().abrirProposta(executor(a), f.c.empresa, { token: pub.token }),
      { situacao: "CONCLUIDA", protocolo: r.protocolo, opcao: { nome: "Essencial", valorContratoCentavos: 180_000 } });
    const depois = await detalhe(f, pub.propostaId);
    assert.equal(depois.situacao, "CONCLUIDA"); assert.equal(depois.vigente!.id, escolhida.versaoId);
    assert.equal(depois.conjunto!.escolhidaId, escolhida.versaoId); assert.equal(depois.conjunto!.opcoes.length, 2);
    const aud = (await a.query<{ antes: Corpo; depois: Corpo }>(`SELECT dados_antes AS antes, dados_depois AS depois FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_CONCLUIDA'`, [pub.propostaId])).rows;
    assert.equal(aud.length, 1);
    assert.deepEqual([aud[0].antes.versaoVigenteId, aud[0].depois.versaoVigenteId, aud[0].depois.opcaoEscolhida, aud[0].depois.opcoesNaoEscolhidas], [outra.versaoId, escolhida.versaoId, "Essencial", ["Completa"]]);
  });
});

test("versão de outro conjunto, de outra proposta e de outra empresa são recusadas; revisar troca o conjunto inteiro e mantém o link", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar(), g = await montar();
    const pub = await emitida(f), irma = await emitida(f, conjunto(f, { nomeReferencia: "Outra festa" })), alheia = await emitida(g);
    const velha = await abrir(f, pub.token), daIrma = await abrir(f, irma.token), daAlheia = await abrir(g, alheia.token);
    for (const o of [...daIrma.opcoes!, ...daAlheia.opcoes!]) await recusa(() => concluir(f, conclusao(pub.token, o)), "PROPOSTA_REVISADA");
    await recusa(() => abrir(g, pub.token), "PROPOSTA_INDISPONIVEL");

    // Três opções no lugar das duas: o mesmo link, e nenhuma versão do conjunto anterior serve mais.
    const nova = conjunto(f, { opcoes: [essencial(f), completa(f), completa(f, { nome: "Premium", cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 } })], recomendada: 0 });
    const r = await gravar("publicarRevisao", f, pub.propostaId, nova, pub.estado);
    await conferirAdiados();
    assert.equal(r.token, null);
    const atual = await abrir(f, pub.token);
    assert.deepEqual(atual.opcoes!.map((o) => [o.nome, o.recomendada]), [["Essencial", true], ["Completa", false], ["Premium", false]]);
    assert.equal(atual.versaoId, atual.opcoes![0].versaoId);
    for (const o of velha.opcoes!) await recusa(() => concluir(f, conclusao(pub.token, o)), "PROPOSTA_REVISADA");
    assert.equal(new Set((await linhas(pub.propostaId)).map((l) => l.conjunto)).size, 2, "o conjunto anterior fica no histórico");

    // Um pacote só no lugar das opções, e de volta: o link continua, e as opções antigas não abrem mais.
    const um = await gravar("publicarRevisao", f, pub.propostaId, umPacote(f), r.estado);
    const vUm = await abrir(f, pub.token);
    assert.ok(!("opcoes" in vUm)); assert.equal(vUm.versaoId, um.versaoId);
    await recusa(() => concluir(f, conclusao(pub.token, atual.opcoes![1])), "PROPOSTA_REVISADA");
    assert.equal((await detalhe(f, pub.propostaId)).conjunto, null);
    await gravar("publicarRevisao", f, pub.propostaId, conjunto(f), um.estado);
    assert.equal((await abrir(f, pub.token)).opcoes!.length, 2);
    await conferirAdiados();
  });
});

test("rascunho: 3 opções, 2, um pacote e de volta; a marca muda com o nome, a ordem e a recomendada; nada sobra no banco", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    const tres = conjunto(f, { opcoes: [essencial(f), completa(f), completa(f, { nome: "Premium" })] });
    const r = await preparar(f, tres);
    await conferirAdiados();
    let d = await detalhe(f, r.propostaId);
    assert.deepEqual(d.rascunho!.opcoes!.map((o) => [o.nome, o.recomendada]), [["Essencial", false], ["Completa", true], ["Premium", false]]);
    assert.equal(d.rascunho!.id, r.versaoId, "o rascunho principal é o da recomendada"); assert.equal(d.conjunto, null);
    const [item] = await admin().listarPropostas(executor(a), T(f.gestao), { situacao: "RASCUNHO", unidadeId: null, data: null, busca: null, limite: 10 });
    assert.deepEqual([item.opcoes, item.pacote!.nome, item.versao!.id], [3, "Festa 061", r.versaoId]);
    assert.deepEqual(d.estado, r.estado);

    const marcas = new Set([r.estado.marcaRascunho]);
    let estado = r.estado;
    for (const corpo of [{ ...tres, recomendada: 0 }, { ...tres, opcoes: [essencial(f, { nome: "Leve" }), completa(f), completa(f, { nome: "Premium" })] },
      { ...tres, opcoes: [completa(f), essencial(f), completa(f, { nome: "Premium" })] }]) {
      const s = await salvar(f, r.propostaId, corpo, estado);
      await recusa(() => salvar(f, r.propostaId, corpo, estado), "PROPOSTA_ALTERADA");
      marcas.add(s.estado.marcaRascunho); estado = s.estado;
    }
    assert.equal(marcas.size, 4, "cada mudança muda a marca");
    const s2 = await salvar(f, r.propostaId, conjunto(f), estado);
    assert.equal(await versoes(r.propostaId), 2, "a opção retirada saiu");
    const s1 = await salvar(f, r.propostaId, umPacote(f), s2.estado);
    assert.equal(await versoes(r.propostaId), 1); assert.deepEqual(await linhas(r.propostaId), []);
    d = await detalhe(f, r.propostaId);
    assert.equal(d.rascunho!.opcoes, null);
    const s3 = await salvar(f, r.propostaId, conjunto(f), s1.estado);
    await conferirAdiados();
    // Publicar um pacote só a partir de um rascunho com opções: as que sobram saem e o conjunto não fica pela metade.
    const p = await gravar("publicarProposta", f, r.propostaId, umPacote(f), s3.estado);
    await conferirAdiados();
    assert.equal(await versoes(r.propostaId), 1); assert.deepEqual(await linhas(r.propostaId), []);
    assert.equal((await abrir(f, p.token!)).versaoId, p.versaoId);
  });
});

test("tudo ou nada: a recusa diz a opção, nada é gravado; entrada estrita; chave desligada não monta, mas o link publicado abre e conclui", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    const r = await preparar(f, conjunto(f));
    const foto = async () => JSON.stringify([await linhas(r.propostaId), await versoes(r.propostaId), (await detalhe(f, r.propostaId)).estado]);
    const antes = await foto();
    const ruim = (o: Corpo) => conjunto(f, { opcoes: [essencial(f), completa(f, o)] });
    const e = await recusa(() => gravar("publicarProposta", f, r.propostaId, ruim({ pacote: "nao-existe" }), r.estado), "PACOTE_INVALIDO");
    assert.match(e.message!, /^Opção B, Completa: /); assert.equal(e.details!.opcao, 1);
    const extra = await recusa(() => previa(f, conjunto(f, { opcoes: [essencial(f, { adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }] }), completa(f)] })), "ADICIONAL_NAO_VINCULADO");
    assert.match(extra.message!, /^Opção A, Essencial: /); assert.equal(extra.details!.opcao, 0);
    const validade = await recusa(() => previa(f, conjunto(f, { validaAte: "2020-01-01T00:00:00Z" })), "VALIDADE_NO_PASSADO");
    assert.doesNotMatch(validade.message!, /Opção/, "o que é do orçamento inteiro não aponta uma opção");
    assert.equal(await foto(), antes);

    for (const corpo of [conjunto(f, { opcoes: [completa(f)] }), conjunto(f, { opcoes: [1, 2, 3, 4].map((i) => essencial(f, { nome: `O${i}` })) }), conjunto(f, { recomendada: 2 }),
      conjunto(f, { opcoes: [essencial(f), completa(f, { nome: " essencial " })] }), conjunto(f, { pacote: "completa" }), conjunto(f, { fim: "22:00" }),
      conjunto(f, { opcoes: [essencial(f), completa(f, { valor: 1 })] }), conjunto(f, { opcoes: [essencial(f), completa(f, { nome: "x".repeat(41) })] }), { ...umPacote(f), opcoes: [] }]) {
      await assert.rejects(previa(f, corpo), (x: Error) => x.name === "ZodError", JSON.stringify(corpo).slice(0, 200));
    }

    const pub = await gravar("publicarProposta", f, r.propostaId, conjunto(f), r.estado);
    process.env.ORCAMENTO_OPCOES_ENABLED = "false";
    try {
      await recusa(() => previa(f, conjunto(f)), "OPCOES_DESLIGADAS");
      await recusa(() => preparar(f, conjunto(f)), "OPCOES_DESLIGADAS");
      await recusa(() => admin().publicarRevisao(executor(a), T(f.gestao), r.propostaId, { ...conjunto(f), estadoEsperado: pub.estado, chavePublicacao: `pub-${randomUUID()}`, assinaturaCondicoes: "0".repeat(128) }, ctx()), "OPCOES_DESLIGADAS");
      const v = await abrir(f, pub.token!);
      await concluir(f, conclusao(pub.token!, v.opcoes![1]));
      await conferirAdiados();
      assert.deepEqual((await fechamentos(r.propostaId)).map((x) => x.versao), [pub.versaoId]);
    } finally { process.env.ORCAMENTO_OPCOES_ENABLED = "true"; }
  });
});

test("publicação: repetir a chave devolve a mesma; preço mudado depois da prévia = CONDICOES_MUDARAM com as opções novas e nada gravado; Equipe não publica", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    const r = await preparar(f, conjunto(f));
    const velha = (await previa(f, conjunto(f))).assinaturaCondicoes;
    assert.match(velha!, /^[0-9a-f]{128}$/, "uma assinatura por opção");
    const corpo = { ...conjunto(f), estadoEsperado: r.estado, chavePublicacao: `pub-${randomUUID()}`, assinaturaCondicoes: velha };
    await assert.rejects(admin().publicarProposta(executor(a), T(f.equipe), r.propostaId, corpo, ctx()), /Só a Gestão publica/);
    // Trocar só a recomendada também muda o que a Gestão conferiu.
    await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, recomendada: 0 }, ctx()), "CONDICOES_MUDARAM");
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 20 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const e = await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, corpo, ctx()), "CONDICOES_MUDARAM");
    const nova = e.details!.previa as { assinaturaCondicoes: string; opcoes: Array<{ conteudo: { composicao: { valorContratoCentavos: number } } }> };
    assert.deepEqual(nova.opcoes.map((o) => o.conteudo.composicao.valorContratoCentavos), [160_000, 241_800]);
    assert.ok((await linhas(r.propostaId)).every((l) => !l.publicada));
    assert.deepEqual([e.details!.opcao, e.details!.opcoes], [0, [0, 1]]);
    // Só o adicional da B muda de preço: a recusa diz B, sem culpar a A.
    await a.query("SAVEPOINT so_b");
    await a.query(`UPDATE precos_adicional pa SET valor = 30 FROM adicionais ad WHERE ad.id = pa.adicional_id AND ad.empresa_id = $1::uuid`, [f.c.empresa]);
    const soB = await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, assinaturaCondicoes: nova.assinaturaCondicoes }, ctx()), "CONDICOES_MUDARAM");
    assert.match(soB.message!, /^Opção B, Completa: as condições mudaram desde a prévia/);
    assert.deepEqual([soB.details!.opcao, soB.details!.opcoes], [1, [1]]);
    await a.query("ROLLBACK TO SAVEPOINT so_b");
    // Só um item do cardápio da B é trocado por outro, com o mesmo preço e as mesmas escolhas: a Gestão confere de novo.
    await a.query("SAVEPOINT cardapio");
    const trocado = (await a.query<{ categoria_id: string }>(`UPDATE buffet_itens SET ativo = false WHERE empresa_id = $1::uuid AND nome = 'Coxinha' RETURNING categoria_id::text AS categoria_id`, [f.c.empresa])).rows[0];
    await id(a, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Kibe') RETURNING id`, [f.c.empresa, trocado.categoria_id, cod().toUpperCase()]);
    const cardapio = await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, assinaturaCondicoes: nova.assinaturaCondicoes }, ctx()), "CONDICOES_MUDARAM");
    assert.match(cardapio.message!, /^Opção B, Completa: as condições mudaram/); assert.deepEqual(cardapio.details!.opcoes, [1]);
    assert.ok((await linhas(r.propostaId)).every((l) => !l.publicada));
    await a.query("ROLLBACK TO SAVEPOINT cardapio");
    // Opção acrescentada ou retirada depois da prévia: a recusa aponta a posição.
    const tres = conjunto(f, { opcoes: [essencial(f), completa(f), essencial(f, { nome: "Leve" })] });
    const comC = await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, ...tres, assinaturaCondicoes: nova.assinaturaCondicoes }, ctx()), "CONDICOES_MUDARAM");
    assert.match(comC.message!, /^Opção C, Leve: as condições mudaram/); assert.deepEqual(comC.details!.opcoes, [2]);
    const semC = await recusa(async () => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, assinaturaCondicoes: (await previa(f, tres)).assinaturaCondicoes }, ctx()), "CONDICOES_MUDARAM");
    assert.match(semC.message!, /^Opção C: retirada depois da prévia\. Confira/); assert.equal(semC.details!.opcoes, undefined);
    const certo = { ...corpo, assinaturaCondicoes: nova.assinaturaCondicoes };
    const p = await admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, certo, ctx());
    const de_novo = await admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, certo, ctx());
    assert.deepEqual([de_novo.versaoId, de_novo.repetida, de_novo.token], [p.versaoId, true, null]);
    await recusa(() => admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...certo, recomendada: 0 }, ctx()), "CHAVE_PUBLICACAO_REUTILIZADA");
    // A chave interna da opção secundária não é alcançada por nenhuma chave que a tela possa mandar.
    const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
    const chaves = (await a.query<{ versao: string; chave: string }>(`SELECT id::text AS versao, chave_publicacao AS chave FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [r.propostaId])).rows;
    assert.deepEqual(chaves.find((l) => l.versao !== p.versaoId)!.chave, sha(`${sha(certo.chavePublicacao)}|opcao|1`));
    await assert.rejects(admin().publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...certo, chavePublicacao: `${sha(certo.chavePublicacao)}|opcao|1` }, ctx()));
    assert.equal(await versoes(r.propostaId), 2);
    await conferirAdiados();
  });
});

test("o término segue o pacote de cada opção (horário livre) e o salão é um só, que serve a todas", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    await a.query("SAVEPOINT livre");
    await a.query(`UPDATE pacotes SET duracao_minutos = CASE WHEN id = $1::uuid THEN 180 ELSE 300 END WHERE empresa_id = $2::uuid`, [f.pacote2, f.c.empresa]);
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) VALUES ($1::uuid, 'LIVRE', 'POR_HORARIO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
    const livre = await id(a, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos, ordem_exibicao, empresa_id, capacidade, horario_livre)
      VALUES ($1, $1, '00:00', '23:59', 0, 30, 1, $2::uuid, 1, true) RETURNING id`, [cod().toUpperCase(), f.c.empresa]);
    for (const pacote of [f.c.pacote, f.pacote2]) await catalogoNoTurno(a, { ...f.c, pacote }, livre);
    const v = await previa(f, conjunto(f, { configuracaoId: livre, inicio: "09:00", ajusteMinutos: 540 }));
    assert.equal(v.horario.situacao, "LIVRE", v.horario.mensagem ?? "");
    assert.deepEqual(v.opcoes!.map((o) => [o.conteudo.inicio, o.conteudo.fim]), [["09:00", "12:00"], ["09:00", "14:00"]]);
    // Depois do meio-dia (14:00 = 840 minutos desde 00:00): prévia, publicação, link e conclusão.
    await a.query("SAVEPOINT depois_do_meio_dia");
    const daTarde = conjunto(f, { configuracaoId: livre, inicio: "14:00", ajusteMinutos: 840 });
    const p14 = await emitida(f, daTarde);
    const aberta14 = await abrir(f, p14.token);
    assert.deepEqual(aberta14.opcoes!.map((o) => o.fim), ["17:00", "19:00"]);
    await concluir(f, conclusao(p14.token, aberta14.opcoes![0]));
    assert.deepEqual((await fechamentos(p14.propostaId)).map((x) => x.pacote), [f.pacote2]);
    // Revisão depois da escolha, só do preço, com o mesmo horário.
    const soPreco = { ...comum(f), configuracaoId: livre, inicio: "14:00", ajusteMinutos: 840, fim: "17:00", pacote: f.segundo, adicionais: [], cobranca: { modo: "VALOR_FECHADO", valorCentavos: 210_000 } };
    const assinatura14 = (await pos().previaRevisaoConcluidaNoTenant(executor(a), T(f.gestao), p14.propostaId, soPreco)).assinaturaCondicoes;
    const rev14 = await pos().revisarPropostaConcluida(executor(a), T(f.gestao), p14.propostaId, { ...soPreco, estadoEsperado: (await detalhe(f, p14.propostaId)).estado,
      chavePublicacao: `pub-${randomUUID()}`, assinaturaCondicoes: assinatura14 }, ctx());
    assert.deepEqual(await fechamentos(p14.propostaId), [{ versao: rev14.versaoId, pacote: f.pacote2, valor: "2100.00" }]);
    const vigente14 = (await detalhe(f, p14.propostaId)).vigente!.conteudo;
    assert.deepEqual([vigente14.inicio, vigente14.fim, vigente14.ajusteMinutos], ["14:00", "17:00", 840]);
    // Ajuste que não é o do início escolhido continua recusado pela agenda.
    await recusa(() => preparar(f, { ...daTarde, ajusteMinutos: 870 }), "HORARIO_NAO_DISPONIVEL");
    await a.query("ROLLBACK TO SAVEPOINT depois_do_meio_dia");
    await a.query(`UPDATE pacotes SET duracao_minutos = 900 WHERE id = $1::uuid`, [f.c.pacote]);
    // Às 11:00 só a de 3 horas termina no mesmo dia: o horário é um só, então o aviso diz qual opção não cabe.
    const tarde = await previa(f, conjunto(f, { configuracaoId: livre, inicio: "11:00", ajusteMinutos: 660 }));
    assert.equal(tarde.horario.situacao, "OCUPADO"); assert.match(tarde.horario.mensagem!, /^Opção B, Completa: /);
    await a.query("ROLLBACK TO SAVEPOINT livre");

    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por) VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
    const salao = (nome: string, ordem: number) => id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, $2, $3, 120) RETURNING id`, [f.c.empresa, nome, ordem]);
    await salao("Azul", 1); const verde = await salao("Verde", 2);
    // A Completa só acontece no Verde; sozinha, a Essencial ficaria no Azul.
    await a.query(`INSERT INTO pacote_saloes (pacote_id, salao_id) VALUES ($1::uuid, $2::uuid)`, [f.c.pacote, verde]);
    assert.deepEqual((await previa(f, conjunto(f))).opcoes!.map((o) => o.conteudo.salao!.nome), ["Verde", "Verde"]);
    const r = await preparar(f, conjunto(f));
    const guardada = (await detalhe(f, r.propostaId)).rascunho!.conteudo as unknown as { entrada: Corpo };
    assert.ok(!guardada.entrada.salaoId, "o salão automático não vira escolha da equipe");
    const azul = (await a.query<{ id: string }>(`SELECT id::text AS id FROM agenda_saloes WHERE empresa_id = $1::uuid AND nome = 'Azul'`, [f.c.empresa])).rows[0].id;
    const e = await recusa(() => previa(f, conjunto(f, { salaoId: azul })), "SALAO_NAO_SERVE");
    assert.match(e.message!, /^Opção B, Completa: /);
    await a.query(`INSERT INTO pacote_saloes (pacote_id, salao_id) VALUES ($1::uuid, $2::uuid)`, [f.pacote2, azul]);
    const semSalao = await recusa(() => previa(f, conjunto(f)), "SEM_SALAO_COMUM");
    assert.match(semSalao.message!, /^Opção B, Completa: /); assert.equal(semSalao.details!.opcao, 1);
    // Com três, a apontada é a que eliminou o último salão comum, não a segunda.
    const naTerceira = await recusa(() => previa(f, conjunto(f, { opcoes: [essencial(f), essencial(f, { nome: "Leve" }), completa(f)] })), "SEM_SALAO_COMUM");
    assert.match(naTerceira.message!, /^Opção C, Completa: /); assert.equal(naTerceira.details!.opcao, 2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Commits de verdade (banco exclusivo)

async function comBancoExclusivo(corpo: (x: Client, y: Client) => Promise<void>) {
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await a.query("SET statement_timeout = 0");
  await a.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_186}`);
  const restaurarAmbiente = ambienteAssinatura();
  let x: Client | null = null, y: Client | null = null;
  try {
    x = await conectarDescartavel({ database: nome, travar: false });
    y = await conectarDescartavel({ database: nome, travar: false });
    await corpo(x, y);
  } finally {
    restaurarAmbiente();
    for (const c of [y, x]) if (c) await encerrarDescartavel(c, false);
    await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await a.query("SET statement_timeout = '30s'");
  }
}
async function emCommit<R>(db: Client, corpo: () => Promise<R>): Promise<R> {
  await db.query("BEGIN");
  try { const r = await corpo(); await db.query("COMMIT"); return r; } catch (e) { await db.query("ROLLBACK"); throw e; }
}
async function esperarTrava(pid: number) {
  for (let i = 0; i < 200; i++) {
    if ((await a.query<{ w: string | null }>(`SELECT wait_event_type AS w FROM pg_stat_activity WHERE pid = $1`, [pid])).rows[0]?.w === "Lock") return;
    await new Promise((fim) => setTimeout(fim, 50));
  }
  assert.fail("a segunda conexão não esperou a trava");
}

test("duas pessoas com o mesmo link escolhem opções diferentes ao mesmo tempo: um pedido só, o da primeira", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await comBancoExclusivo(async (x, y) => {
    const { f, pub } = await emCommit(x, async () => { const f = await montar(x); return { f, pub: await emitida(f, conjunto(f), x) }; });
    const v = await abrir(f, pub.token, x);
    const pidY = (await y.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    await x.query("BEGIN");
    await concluir(f, conclusao(pub.token, v.opcoes![0]), x);
    await y.query("BEGIN");
    const segunda = concluir(f, conclusao(pub.token, v.opcoes![1]), y).then(() => null, (e: Erro) => e);
    await esperarTrava(pidY);
    await x.query("COMMIT");
    assert.equal((await segunda)?.code, "PROPOSTA_JA_CONCLUIDA");
    await y.query("ROLLBACK");
    assert.deepEqual((await fechamentos(pub.propostaId, x)).map((l) => l.versao), [v.opcoes![0].versaoId]);
  });
});

test("depois da escolha, a revisão vale só para a escolhida; o painel continua mostrando o conjunto enviado e qual foi", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await comBancoExclusivo(async (x, y) => {
    const { f, pub } = await emCommit(x, async () => { const f = await montar(x); return { f, pub: await emitida(f, conjunto(f), x) }; });
    // Um rascunho de revisão com opções, em aberto quando a família conclui: some na revisão do pedido, sem deixar resto.
    await emCommit(x, () => salvar(f, pub.propostaId, conjunto(f, { recomendada: 0 }), pub.estado, x));
    const v = await abrir(f, pub.token, x), escolhida = v.opcoes![0];
    // A transação da primeira revisão começa ANTES da conclusão: o horário dela é mais antigo que o da escolha.
    await y.query("BEGIN"); await y.query("SELECT now()");
    const { protocolo } = await emCommit(x, () => concluir(f, conclusao(pub.token, escolhida), x));
    const corpo = umPacote(f, { pacote: f.segundo, adicionais: [], cobranca: { modo: "VALOR_FECHADO", valorCentavos: 210_000 } });
    const revisar = async (extra: Corpo, db: Client = x) => {
      const estadoEsperado = (await detalhe(f, pub.propostaId, x)).estado;
      const envio = { ...corpo, ...extra };
      const assinatura = (await pos().previaRevisaoConcluidaNoTenant(executor(x), T(f.gestao), pub.propostaId, envio)).assinaturaCondicoes;
      const gravarRevisao = () => pos().revisarPropostaConcluida(executor(db), T(f.gestao), pub.propostaId, { ...envio, estadoEsperado, chavePublicacao: `pub-${randomUUID()}`, assinaturaCondicoes: assinatura }, ctx());
      if (db === x) return emCommit(x, gravarRevisao);
      const r = await gravarRevisao();
      await db.query("COMMIT");
      return r;
    };
    await assert.rejects(pos().revisarPropostaConcluida(executor(x), T(f.gestao), pub.propostaId, { ...conjunto(f), chavePublicacao: `pub-${randomUUID()}`, estadoEsperado: pub.estado, assinaturaCondicoes: "0".repeat(64) }, ctx()), (e: Error) => e.name === "ZodError");
    const r1 = await revisar({}, y);
    assert.equal((await detalhe(f, pub.propostaId, x)).conjunto!.escolhidaId, escolhida.versaoId, "revisão com horário anterior à escolha");
    const r2 = await revisar({ cobranca: { modo: "VALOR_FECHADO", valorCentavos: 220_000 } });
    const d = await detalhe(f, pub.propostaId, x);
    assert.equal(d.vigente!.id, r2.versaoId); assert.notEqual(r1.versaoId, r2.versaoId);
    assert.equal(d.conjunto!.escolhidaId, escolhida.versaoId); assert.deepEqual(d.conjunto!.opcoes.map((o) => o.nome), ["Essencial", "Completa"]);
    assert.equal(d.rascunho, null);
    // O link da família continua dizendo o que ela escolheu ao enviar, não a versão revisada depois.
    assert.deepEqual(await publico().abrirProposta(executor(x), f.c.empresa, { token: pub.token }),
      { situacao: "CONCLUIDA", protocolo, opcao: { nome: "Essencial", valorContratoCentavos: 180_000 } });
    assert.deepEqual(await fechamentos(pub.propostaId, x), [{ versao: r2.versaoId, pacote: f.pacote2, valor: "2200.00" }]);
    assert.equal((await x.query(`SELECT 1 FROM proposta_fechamento_opcoes`)).rowCount, 2);
  });
});

test("criação repetida com a mesma chave devolve a mesma opção (a recomendada), em qualquer posição", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com186) return t.skip("modelo sem a 186");
  await emTx(async () => {
    const f = await montar();
    for (const recomendada of [0, 1]) {
      const corpo = conjunto(f, { recomendada, chaveIntencao: `intencao-${randomUUID()}` });
      const r = await preparar(f, corpo), de_novo = await preparar(f, corpo);
      assert.equal(de_novo.repetida, true);
      assert.deepEqual([de_novo.propostaId, de_novo.versaoId, de_novo.numero, de_novo.conteudo.pacote.id], [r.propostaId, r.versaoId, r.numero, r.conteudo.pacote.id]);
      assert.equal(await versoes(r.propostaId), 2);
    }
  });
});

test("preço da tabela para o editor: linha dos convidados cobrados, só da empresa comprovada; sem linha ou com período de outra empresa, sem sugestão", { skip: !opt(), timeout: 300_000 }, async () => {
  const { precoDaTabelaNoTenant } = carregar<typeof import("./preco-tabela.ts")>("lib/fechamentos/propostas/preco-tabela.ts");
  await emTx(async () => {
    const f = await montar(), outra = await montar();
    const ler = (extra: Record<string, string | null> = {}, tenant = f.gestao) =>
      precoDaTabelaNoTenant(executor(a), T(tenant), { pacote: f.segundo, data: DATA, configuracaoId: f.nativo.turno, convidados: "30", cobrados: "30", ...extra });
    assert.deepEqual(await ler(), { modo: "VALOR_FECHADO", centavos: 90_000 });
    assert.deepEqual(await ler({ pacote: f.porConvidado }), { modo: "POR_CONVIDADO", centavos: 4_550 });
    assert.equal(await ler({ pacote: f.porConvidado, convidados: "19", cobrados: "19" }), null, "abaixo da primeira linha");
    assert.deepEqual(await ler({ pacote: f.porConvidado, convidados: "19", cobrados: "20" }), { modo: "POR_CONVIDADO", centavos: 4_550 }, "a linha é a dos cobrados");
    await a.query("UPDATE pacotes SET convidados_maximos = 50 WHERE empresa_id = $1::uuid AND codigo = $2", [f.c.empresa, f.porConvidado]);
    assert.deepEqual(await ler({ pacote: f.porConvidado, convidados: "50", cobrados: "51" }), { modo: "POR_CONVIDADO", centavos: 4_550 }, "o limite do pacote é dos reais");
    assert.equal(await ler({ pacote: f.porConvidado, convidados: "51", cobrados: "51" }), null, "acima do que o pacote comporta, a prévia recusaria");
    assert.equal(await ler({ configuracaoId: randomUUID() }), null);
    await a.query("UPDATE configuracao_agenda SET empresa_id = $2::uuid WHERE id = $1::uuid", [outra.nativo.turno, outra.c.empresa]);
    assert.equal(await ler({ configuracaoId: outra.nativo.turno }), null, "período de outra empresa");
    await recusa(() => ler({ pacote: outra.segundo }), "PACOTE_INVALIDO");
    for (const extra of [{ pacote: null }, { data: "2027-02-30" }, { configuracaoId: "x" }, { convidados: "0" }, { convidados: "40000" }, { convidados: "1e3" }, { cobrados: null }, { cobrados: "29" }] as Array<Record<string, string | null>>) await recusa(() => ler(extra), "DADOS_INVALIDOS");
  });
});
