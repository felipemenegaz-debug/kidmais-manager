import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { carregarComBanco, pedido, porSavepoint } from "../../marketing/harness-postgres.ts";
import { carregar, catalogoNativo, catalogoNoTurno, cenario, cod, dia, executor, id, poolNaTransacao } from "../../../scripts/integracao-importados-test-support.ts";

/**
 * Fechamento negociado por link, Etapa 2 (serviço do PAINEL) no PostgreSQL DESCARTÁVEL (postgres-descartavel), modelo 151.
 * Dados sintéticos; cada cenário numa transação desfeita (ROLLBACK), menos o de concorrência, que roda num banco
 * EXCLUSIVO `kidmais_019_<n>` copiado do modelo 151 e apagado no fim (molde previa-sem-trava.postgres.test.ts).
 *  1. preparar, salvar (rascunho único), prévia, publicar, revisão (base = vigente) e detalhe; auditoria sem o token;
 *  2. repetir a publicação: mesma chave e mesmo conteúdo devolve a mesma versão (também depois de mudar o preço);
 *     mesma chave com outro conteúdo = 409; versão-base errada = 409; operação contra a situação;
 *  3. novo link e cancelar (terminal); Equipe recebe 403 em publicar, revisar, novo link e cancelar publicada;
 *  4. isolamento por empresa e por unidade, com propostas pendentes dos dois lados;
 *  5. cada recusa da entrada (pacote, convidados, salão, adicionais, validade, unidade, dados);
 *  6. pacote inelegível e sem preço na quantidade publica sem criar linha em precos_pacote; pacote sem linha: recusa;
 *  7. catálogo e regra de pagamento mudam depois da publicação e o conteúdo congelado fica intacto (conta conferida
 *     com o percentual CONGELADO); exclusão e recategorização do que a proposta guarda são recusadas com mensagem;
 *  8. concorrência em duas conexões: duas publicações da mesma proposta; a segunda espera a trava e recebe 409
 *     (chave nova) ou a mesma versão (mesma chave).
 *  Etapa 3 r2 (Astra r1): criação idempotente pela chave de intenção (auditoria, sem migration), vencidas na Agenda como
 *  EXPIRADA e lista paginada por (criado_em, id) com `apos` (empate na mesma transação e instantes distintos).
 *  Etapa 3 r4 (troca de desenho): `estadoEsperado` obrigatório nas cinco gravações, conferido sob a trava (matriz
 *  ausente/situação/vigente/marca/certo com retrato do banco), casos nomeados e salvar × publicar em duas conexões.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_151 = "kidmais_v1_modelo_151";
let a: Client;

type Servico = typeof import("./servico-admin.ts");
type Buffet = typeof import("../../comercial/catalogo-buffet.ts");
type PacotesAdmin = typeof import("../../comercial/pacotes-admin.ts");
type Tenant = typeof import("../../saas/provar-tenant.ts");
/**
 * r3 (Astra r2 P1): a publicação exige a `assinaturaCondicoes` que a prévia devolve. Este auxiliar faz o que a tela faz:
 * pede a prévia com a MESMA entrada (sem os campos da gravação) no mesmo tenant e envia a assinatura. A prévia roda num
 * SAVEPOINT (é só leitura; se ela recusar — papel, situação, horário —, nada da transação do teste se perde) e, sem
 * prévia válida, vai uma assinatura que não confere: a recusa esperada pelo teste vem antes da comparação. Corpo que já
 * traz `assinaturaCondicoes` passa como está (os testes da assinatura mandam a sua).
 */
const CAMPOS_DA_GRAVACAO = new Set(["chavePublicacao", "estadoEsperado", "versaoBaseEsperada", "assinaturaCondicoes"]);
const SEM_PREVIA = "0".repeat(64);
let savepointsDaPrevia = 0;
async function comAssinaturaDaPrevia(tx: { query: (sql: string) => Promise<unknown> }, corpo: unknown,
  previa: (entrada: Record<string, unknown>) => Promise<{ assinaturaCondicoes: string | null }>) {
  if (!corpo || typeof corpo !== "object" || "assinaturaCondicoes" in corpo) return corpo;
  const entradaDaPrevia = Object.fromEntries(Object.entries(corpo).filter(([k]) => !CAMPOS_DA_GRAVACAO.has(k)));
  const nome = `previa_assinatura_${++savepointsDaPrevia}`;
  let emTransacao = true;
  try { await tx.query(`SAVEPOINT ${nome}`); } catch { emTransacao = false; }
  let assinatura = SEM_PREVIA;
  try {
    assinatura = (await previa(entradaDaPrevia)).assinaturaCondicoes ?? SEM_PREVIA;
    if (emTransacao) await tx.query(`RELEASE SAVEPOINT ${nome}`);
  } catch {
    if (emTransacao) await tx.query(`ROLLBACK TO SAVEPOINT ${nome}`);
  }
  return { ...corpo, assinaturaCondicoes: assinatura };
}
const servicoBruto = (): Servico => {
  const s = carregar<Servico>("lib/fechamentos/propostas/servico-admin.ts");
  return new Proxy(s, { get(alvo, nome, rec) {
    const original = Reflect.get(alvo, nome, rec);
    if (nome !== "publicarProposta" && nome !== "publicarRevisao") return original;
    return async (tx: never, tenant: never, propostaId: string, raw: unknown, c: never) =>
      (original as (...x: unknown[]) => unknown)(tx, tenant, propostaId, await comAssinaturaDaPrevia(tx, raw, (e) => alvo.previaNoTenant(tx, tenant, e)), c);
  } });
};
type EstadoT = { situacao: string; versaoVigenteId: string | null; marcaRascunho: string | null; geracaoLink: string | null };
const GRAVACOES = new Set(["salvarRascunho", "publicarProposta", "publicarRevisao", "gerarNovoLink", "cancelarProposta"]);
/**
 * Etapa 3 r4: `estadoEsperado` é obrigatório nas cinco gravações. Para os cenários que não tratam de conflito, este
 * envoltório preenche o estado ATUAL (lido antes da chamada, fora da trava) quando o corpo não o traz; um
 * `versaoBaseEsperada` legado vira `estadoEsperado.versaoVigenteId` (o resto do estado atual). Os testes do estado
 * esperado usam `servicoBruto()`, sem envoltório. O MESMO corpo reenviado (repetição idempotente) leva o MESMO estado
 * da primeira vez, como a tela que repete o pedido.
 */
const estadoDoCorpo = new WeakMap<object, EstadoT>();
const semBase = (corpo: object) => { const { versaoBaseEsperada: _x, ...resto } = corpo as Record<string, unknown>; void _x; return resto; };
const servico = (): Servico => {
  const s = servicoBruto();
  return new Proxy(s, { get(alvo, nome, rec) {
    const original = Reflect.get(alvo, nome, rec);
    if (typeof nome !== "string" || !GRAVACOES.has(nome)) return original;
    return async (tx: never, tenant: { empresaComprovada: string }, propostaId: string, raw: Record<string, unknown> | undefined, c: unknown) => {
      let corpo = raw;
      if (corpo && typeof corpo === "object" && !("estadoEsperado" in corpo)) {
        const pedidoOriginal = corpo;
        const memo = estadoDoCorpo.get(pedidoOriginal);
        if (memo) return (original as (...x: unknown[]) => unknown)(tx, tenant, propostaId, { ...semBase(pedidoOriginal), estadoEsperado: memo }, c);
        const pid = /^[0-9a-f-]{36}$/i.test(propostaId ?? "") ? propostaId.toLowerCase() : null;
        const atual: EstadoT = (pid ? await s.estadoDaProposta(tx, tenant.empresaComprovada, pid) : null) ?? { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: null, geracaoLink: null };
        const { versaoBaseEsperada, ...resto } = corpo as Record<string, unknown> & { versaoBaseEsperada?: string | null };
        const estadoEsperado = versaoBaseEsperada === undefined ? atual : { ...atual, versaoVigenteId: versaoBaseEsperada };
        estadoDoCorpo.set(pedidoOriginal, estadoEsperado);
        corpo = { ...resto, estadoEsperado };
      }
      return (original as (...x: unknown[]) => unknown)(tx, tenant, propostaId, corpo, c);
    };
  } });
};
const ctx = () => ({ requestId: randomUUID(), userAgent: "pg-151-servico" });
const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const validade = (dias = 7) => new Date(Date.now() + dias * 86_400_000).toISOString();
const DATA = dia(160);

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  try { await corpo(); } finally { await a.query("ROLLBACK"); restaurarPool(); }
}
type Erro = { code?: string; message?: string; httpStatus?: number; status?: number };
/** Recusa dentro da transação do cenário (SAVEPOINT): confere o código e devolve o erro para outras conferências. */
async function recusa(p: () => Promise<unknown>, codigo: string, db: Client = a): Promise<Erro> {
  await db.query("SAVEPOINT recusa");
  let erro: Erro | null = null;
  try { await p(); } catch (e) { erro = e as Erro; }
  await db.query("ROLLBACK TO SAVEPOINT recusa");
  assert.ok(erro, `${codigo}: passou`);
  assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
  return erro;
}
const n = async (sql: string, v: unknown[], db: Client = a) => Number((await db.query<{ n: number }>(sql, v)).rows[0].n);

/**
 * Empresa sintética pronta para propostas: o cenário nativo (pacote COMPLETA com preço FIXO a partir de 1 convidado,
 * tabela publicada, turno 10:00–22:00 com regra PADRAO) e, antes de publicar a tabela: um adicional EXTRA do pacote e
 * um adicional solto (os dois com preço), buffet com uma categoria e dois itens (TODOS_ATIVOS), um pacote inelegível com
 * preço só a partir de 100 convidados (sem regra de disponibilidade) e um pacote sem linha na tabela. Regras de
 * pagamento: Pix à vista 10%.
 */
async function montar(db: Client = a, unidades = 0) {
  const c = await cenario(db, unidades);
  const e = c.empresa;
  const tabela = (await db.query<{ id: string }>(`SELECT id::text AS id FROM tabelas_preco WHERE empresa_id = $1::uuid AND publicada_em IS NULL`, [e])).rows[0].id;
  const codigoInelegivel = cod().toUpperCase();
  const inelegivel = await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa inelegível', 2, true, true) RETURNING id`, [e, codigoInelegivel]);
  const precoInelegivel = await id(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 100, 'FIXO', 900, 'PADRAO') RETURNING id`, [tabela, inelegivel]);
  // Escopo declarado (047) igual ao preço: a partir de 100 convidados, só PADRAO.
  const escopoInelegivel = await id(db, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [tabela, inelegivel]);
  await db.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 100, NULL)`, [escopoInelegivel]);
  const codigoSemLinha = cod().toUpperCase();
  await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa sem linha', 3, true, true) RETURNING id`, [e, codigoSemLinha]);
  const catCodigo = cod();
  const catAdicional = await id(db, `INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria proposta') RETURNING id`, [catCodigo]);
  const adicionalCodigo = cod().toUpperCase();
  const adicional = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Pula-pula', $3, $4::uuid, 'PACOTE', 1) RETURNING id`,
    [e, adicionalCodigo, catCodigo, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25.50)`, [tabela, adicional]);
  const soltoCodigo = cod().toUpperCase();
  const solto = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Solto', $3, $4::uuid, 'PACOTE', 2) RETURNING id`,
    [e, soltoCodigo, catCodigo, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 10)`, [tabela, solto]);
  await db.query(`INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade) VALUES ($1::uuid, $2::uuid, 'EXTRA')`, [c.pacote, adicional]);
  // Adicional cobrado POR CONVIDADO (R2-10: pelos convidados REAIS, não pelo mínimo faturável), R$ 2,00 cada.
  const porConvidadoCodigo = cod().toUpperCase();
  const porConvidado = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Lembrancinha', $3, $4::uuid, 'CONVIDADO', 3) RETURNING id`,
    [e, porConvidadoCodigo, catCodigo, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 2)`, [tabela, porConvidado]);
  await db.query(`INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade) VALUES ($1::uuid, $2::uuid, 'EXTRA')`, [c.pacote, porConvidado]);
  const categoria = await id(db, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados') RETURNING id`, [e, cod().toUpperCase()]);
  const outraCategoria = await id(db, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Doces') RETURNING id`, [e, cod().toUpperCase()]);
  const item = await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  const item2 = await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Empada') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await db.query(`INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max) VALUES ($1::uuid, $2::uuid, 'TODOS_ATIVOS', 0, 2)`, [c.pacote, categoria]);
  await db.query(`INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
     VALUES ($1::uuid, 10, 3, 'Cartão', false, 'Cenário sintético 151')`, [e]);
  const nativo = await catalogoNativo(db, c);
  return { c, nativo, gestao: nativo.representante, equipe: c.tenant, tabela, inelegivel, codigoInelegivel, precoInelegivel, codigoSemLinha,
    adicional, adicionalCodigo, solto, soltoCodigo, porConvidado, porConvidadoCodigo, categoria, outraCategoria, item, item2 };
}
type Empresa = Awaited<ReturnType<typeof montar>>;

const entrada = (f: Empresa, extra: Record<string, unknown> = {}) => ({
  nomeReferencia: "Festa da Lia", unidadeId: f.c.unidade, data: DATA, configuracaoId: f.nativo.turno, inicio: "10:00", fim: "22:00",
  ajusteMinutos: 0, pacote: "completa", convidados: 30, minimoFaturavel: 30,
  cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], formaPagamento: "PIX_AVISTA", validaAte: validade(),
  motivoInterno: "Cliente indicada; negociado com a Gestão", ...extra,
});
const publicacao = (f: Empresa, base: string | null, extra: Record<string, unknown> = {}, chave = `pub-${randomUUID()}`) =>
  ({ ...entrada(f, extra), chavePublicacao: chave, versaoBaseEsperada: base });
/** Etapa 3 r4: publicação com o estado esperado EXPLÍCITO (sem o envoltório). */
const pubE = (f: Empresa, estado: unknown, extra: Record<string, unknown> = {}, chave = `pub-${randomUUID()}`) =>
  ({ ...entrada(f, extra), chavePublicacao: chave, estadoEsperado: estado });
const E0 = { situacao: "RASCUNHO", versaoVigenteId: null, marcaRascunho: null, geracaoLink: null };
const T = (t: unknown) => t as never;

async function preparar(f: Empresa, extra: Record<string, unknown> = {}, db: Client = a) {
  return servico().prepararProposta(executor(db), T(f.equipe), entrada(f, extra), ctx());
}
async function emitida(f: Empresa, extra: Record<string, unknown> = {}, db: Client = a) {
  const r = await preparar(f, extra, db);
  const p = await servico().publicarProposta(executor(db), T(f.gestao), r.propostaId, publicacao(f, null, extra), ctx());
  return { ...p, rascunho: r };
}
const situacao = async (p: string) => (await a.query<{ situacao: string; token_hash: string | null; versao_vigente_id: string | null }>(
  `SELECT situacao, token_hash, versao_vigente_id::text AS versao_vigente_id FROM propostas_fechamento WHERE id = $1::uuid`, [p])).rows[0];

test("preparar, salvar (rascunho único), prévia, publicar, revisar e detalhe; auditoria sem o token", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const r = await preparar(f);
    assert.equal(r.situacao, "RASCUNHO");
    assert.equal(r.numero, 1);
    assert.equal(r.conteudo.formato, 1);
    assert.equal(r.conteudo.pacote.codigo, "COMPLETA");
    // Etapa 4 (P2-2): descrição e duração do pacote congeladas na versão, como estavam no catálogo na preparação.
    const cat = (await a.query<{ descricao: string | null; duracao_minutos: number | null }>(`SELECT descricao, duracao_minutos FROM pacotes WHERE id = $1::uuid`, [f.c.pacote])).rows[0];
    assert.deepEqual({ d: r.conteudo.pacote.descricao, m: r.conteudo.pacote.duracaoMinutos }, { d: cat.descricao, m: cat.duracao_minutos === null ? null : Number(cat.duracao_minutos) });
    assert.equal(r.conteudo.pagamento.descontoPercentual, 10);
    assert.equal(r.conteudo.adicionais[0].valorTotalCentavos, 2_550);
    assert.deepEqual(r.conteudo.pacoteComposicao.buffet.map((c) => c.opcoes.map((o) => o.itemNome)), [["Coxinha", "Empada"]]);

    // Rascunho único: dois salvamentos (Equipe) editam a mesma versão; o nome segue o rascunho.
    const s1 = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, entrada(f, { convidados: 35, nomeReferencia: "Festa da Lia 6 anos" }), ctx());
    const s2 = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, entrada(f, { convidados: 36, nomeReferencia: "Festa da Lia 6 anos" }), ctx());
    assert.equal(s1.versaoId, r.versaoId);
    assert.equal(s2.versaoId, r.versaoId);
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [r.propostaId]), 1);
    assert.equal((await a.query(`SELECT nome_referencia FROM propostas_fechamento WHERE id = $1::uuid`, [r.propostaId])).rows[0].nome_referencia, "Festa da Lia 6 anos");

    // Prévia no tenant (Equipe), só leitura: mesmas validações, sem gravar.
    const antes = await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const previa = await s.previaNoTenant(executor(a), T(f.equipe), entrada(f, { convidados: 40 }));
    assert.equal(previa.horario.situacao, "LIVRE");
    assert.equal(previa.conteudo?.convidados.reais, 40);
    assert.ok((previa.conteudo?.composicao.valorContratoCentavos ?? 0) > 0);
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE empresa_id = $1::uuid`, [f.c.empresa]), antes);

    // Publicar (Gestão), sobre nenhuma vigente: a versão em preparação vira a publicada e o link nasce.
    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, null, { convidados: 36, nomeReferencia: "Festa da Lia 6 anos" }), ctx());
    assert.equal(pub.versaoId, r.versaoId);
    assert.equal(pub.repetida, false);
    assert.match(pub.token ?? "", /^[A-Za-z0-9_-]{43}$/);
    const p = await situacao(r.propostaId);
    assert.equal(p.situacao, "EMITIDA");
    assert.equal(p.versao_vigente_id, pub.versaoId);
    assert.equal(p.token_hash, sha(pub.token!));
    const v = (await a.query(`SELECT publicada, conteudo, conteudo_hash, pacote_id::text AS pacote_id, tabela_preco_id::text AS tabela_preco_id, preco_pacote_id::text AS preco_pacote_id
      FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pub.versaoId])).rows[0];
    assert.equal(v.publicada, true);
    assert.equal(v.pacote_id, f.c.pacote);
    assert.equal(v.tabela_preco_id, f.tabela);
    assert.equal(v.conteudo_hash, pub.conteudoHash);
    assert.equal(v.conteudo_hash, sha(s.serializacaoEstavel(v.conteudo)));
    assert.equal(v.conteudo.entrada, undefined, "a versão publicada guarda só o conteúdo congelado");
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [pub.versaoId]), 1);
    assert.deepEqual((await a.query(`SELECT item_nome_publicado AS i FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid ORDER BY ordem`, [pub.versaoId])).rows.map((l) => l.i), ["Coxinha", "Empada"]);

    const detalhe = await s.obterProposta(executor(a), T(f.equipe), r.propostaId);
    assert.equal(detalhe.situacao, "EMITIDA");
    assert.equal(detalhe.vigente?.composicaoConferida, true);
    assert.equal(detalhe.rascunho, null);

    // Revisão: salvar depois de emitida cria a próxima versão (base = vigente), uma só; publicar a revisão não troca o link.
    const rev1 = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, entrada(f, { convidados: 45 }), ctx());
    const rev2 = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, entrada(f, { convidados: 46 }), ctx());
    assert.equal(rev1.numero, 2);
    assert.equal(rev2.versaoId, rev1.versaoId);
    assert.equal(rev1.situacao, "EMITIDA");
    assert.equal((await a.query(`SELECT versao_base_id::text AS b FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [rev1.versaoId])).rows[0].b, pub.versaoId);
    assert.equal((await s.obterProposta(executor(a), T(f.equipe), r.propostaId)).rascunho?.id, rev1.versaoId);
    const revisada = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, pub.versaoId, { convidados: 46, nomeReferencia: "Lia revisada" }), ctx());
    assert.equal(revisada.versaoId, rev1.versaoId);
    assert.equal(revisada.token, null);
    const depois = await situacao(r.propostaId);
    assert.equal(depois.versao_vigente_id, rev1.versaoId);
    assert.equal(depois.token_hash, sha(pub.token!), "o link não muda na revisão");
    // R1 P2-6: o nome de referência acompanha a vigente revisada no detalhe, na lista e na busca.
    assert.equal((await s.obterProposta(executor(a), T(f.equipe), r.propostaId)).nomeReferencia, "Lia revisada");
    const filtrosLista = { situacao: null, unidadeId: null, data: null, limite: 50 };
    assert.equal((await s.listarPropostas(executor(a), T(f.equipe), { ...filtrosLista, busca: null })).find((x) => x.id === r.propostaId)?.nomeReferencia, "Lia revisada");
    assert.deepEqual((await s.listarPropostas(executor(a), T(f.equipe), { ...filtrosLista, busca: "revisada" })).map((x) => x.id), [r.propostaId]);
    assert.deepEqual(await s.listarPropostas(executor(a), T(f.equipe), { ...filtrosLista, busca: "6 anos" }), []);

    // Auditoria: uma linha por operação, com a empresa; nunca o token nem o hash dele.
    const auditoria = (await a.query<{ acao: string; texto: string }>(`SELECT acao, coalesce(dados_antes::text, '') || coalesce(dados_depois::text, '') AS texto
      FROM auditoria WHERE entidade_tipo = 'PROPOSTA_FECHAMENTO' AND entidade_id = $1::uuid ORDER BY criado_em, acao`, [r.propostaId])).rows;
    assert.deepEqual(new Set(auditoria.map((l) => l.acao)), new Set(["PROPOSTA_FECHAMENTO_PREPARADA", "PROPOSTA_FECHAMENTO_RASCUNHO_SALVO", "PROPOSTA_FECHAMENTO_PUBLICADA", "PROPOSTA_FECHAMENTO_REVISADA"]));
    for (const l of auditoria) {
      assert.ok(l.texto.includes(f.c.empresa), `${l.acao}: sem empresa`);
      assert.ok(!l.texto.includes(pub.token!) && !l.texto.includes(sha(pub.token!)), `${l.acao}: token na auditoria`);
    }
  });
});

test("repetir a publicação: mesma chave devolve a mesma versão (também depois de mudar o preço); outro conteúdo, base errada e operação contra a situação = 409", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const r = await preparar(f);
    // Base errada já na primeira publicação (a tela viu uma vigente que não existe).
    await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, randomUUID()), ctx()), "PROPOSTA_ALTERADA");
    await recusa(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, null), ctx()), "PROPOSTA_NAO_PUBLICADA");

    const corpo = publicacao(f, null);
    const primeira = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    const repetida = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    assert.deepEqual({ ...repetida, token: null, repetida: false }, { ...primeira, token: null });
    assert.equal(repetida.repetida, true);
    assert.equal(repetida.token, null, "a repetição não devolve o token de novo");
    assert.equal((await situacao(r.propostaId)).token_hash, sha(primeira.token!), "a repetição não troca o link");

    // Mesma chave, outro conteúdo: 409, nada muda.
    await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo, convidados: 31 }, ctx()), "CHAVE_PUBLICACAO_REUTILIZADA");
    // Mudança de preço (regra de pagamento e valor do adicional) depois da publicação: a repetição ainda devolve a mesma versão.
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 20 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    await a.query(`UPDATE adicionais SET nome = 'Pula-pula grande' WHERE id = $1::uuid`, [f.adicional]);
    const depoisDoPreco = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    assert.equal(depoisDoPreco.repetida, true);
    assert.equal(depoisDoPreco.conteudoHash, primeira.conteudoHash);
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [r.propostaId]), 1);

    // Publicar de novo (chave nova) uma proposta já emitida: 409; a revisão com base errada: 409; com a certa: segue.
    await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, primeira.versaoId), ctx()), "PROPOSTA_JA_PUBLICADA");
    await recusa(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, null), ctx()), "PROPOSTA_ALTERADA");
    await recusa(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, randomUUID()), ctx()), "PROPOSTA_ALTERADA");
    const revisao = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, primeira.versaoId, { convidados: 40 }), ctx());
    assert.equal(revisao.numero, 2);
    // A tela que ainda vê a versão 1 não publica por cima da 2.
    await recusa(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, primeira.versaoId, { convidados: 41 }), ctx()), "PROPOSTA_ALTERADA");
    const v2 = (await a.query(`SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [revisao.versaoId])).rows[0].conteudo;
    assert.equal(v2.pagamento.descontoPercentual, 20, "a revisão usa a regra vigente no momento dela");
    // R1 P3: depois da v2, repetir o corpo e a chave ORIGINAIS devolve a v1, sem token e sem mexer na vigente.
    const original = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    assert.deepEqual({ versaoId: original.versaoId, numero: original.numero, conteudoHash: original.conteudoHash, token: original.token, repetida: original.repetida },
      { versaoId: primeira.versaoId, numero: 1, conteudoHash: primeira.conteudoHash, token: null, repetida: true });
    assert.equal((await situacao(r.propostaId)).versao_vigente_id, revisao.versaoId, "a repetição não volta a vigente para a v1");
  });
});

test("novo link e cancelar (terminal); Equipe recebe 403 em publicar, revisar, novo link e cancelar publicada", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const r = await preparar(f);
    const publicadas = () => n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [r.propostaId]);

    // Equipe: prepara e salva, mas não publica.
    const negado = await recusa(() => s.publicarProposta(executor(a), T(f.equipe), r.propostaId, publicacao(f, null), ctx()), "PAPEL_NAO_AUTORIZADO");
    assert.equal(negado.httpStatus ?? negado.status, 403);
    assert.equal(await publicadas(), 0);
    await recusa(() => s.gerarNovoLink(executor(a), T(f.equipe), r.propostaId, {}, ctx()), "PAPEL_NAO_AUTORIZADO");

    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, null), ctx());
    await recusa(() => s.publicarRevisao(executor(a), T(f.equipe), r.propostaId, publicacao(f, pub.versaoId, { convidados: 40 }), ctx()), "PAPEL_NAO_AUTORIZADO");
    await recusa(() => s.gerarNovoLink(executor(a), T(f.equipe), r.propostaId, {}, ctx()), "PAPEL_NAO_AUTORIZADO");
    await recusa(() => s.cancelarProposta(executor(a), T(f.equipe), r.propostaId, { motivo: "Cliente desistiu" }, ctx()), "PAPEL_NAO_AUTORIZADO");
    assert.equal(await publicadas(), 1);

    // Novo link (Gestão): token novo devolvido uma vez; o anterior deixa de valer.
    const link = await s.gerarNovoLink(executor(a), T(f.gestao), r.propostaId, {}, ctx());
    assert.notEqual(link.token, pub.token);
    assert.equal((await situacao(r.propostaId)).token_hash, sha(link.token));
    // Corpo com campo desconhecido: ZodError (a rota o converte em 400 DADOS_INVALIDOS).
    await a.query("SAVEPOINT zod");
    await assert.rejects(s.gerarNovoLink(executor(a), T(f.gestao), r.propostaId, { token: "x" }, ctx()), (e: { name?: string }) => e.name === "ZodError");
    await a.query("ROLLBACK TO SAVEPOINT zod");

    // Cancelar (Gestão): terminal; o motivo vai para a auditoria.
    const cancelada = await s.cancelarProposta(executor(a), T(f.gestao), r.propostaId, { motivo: "Cliente desistiu da data" }, ctx());
    assert.equal(cancelada.situacao, "CANCELADA");
    assert.equal((await a.query(`SELECT justificativa FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_CANCELADA'`, [r.propostaId])).rows[0].justificativa, "Cliente desistiu da data");
    await recusa(() => s.salvarRascunho(executor(a), T(f.gestao), r.propostaId, entrada(f), ctx()), "PROPOSTA_SITUACAO_INVALIDA");
    await recusa(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, publicacao(f, pub.versaoId), ctx()), "PROPOSTA_SITUACAO_INVALIDA");
    await recusa(() => s.gerarNovoLink(executor(a), T(f.gestao), r.propostaId, {}, ctx()), "PROPOSTA_SITUACAO_INVALIDA");
    await recusa(() => s.cancelarProposta(executor(a), T(f.gestao), r.propostaId, { motivo: "De novo" }, ctx()), "PROPOSTA_SITUACAO_INVALIDA");
    assert.equal((await s.obterProposta(executor(a), T(f.equipe), r.propostaId)).situacao, "CANCELADA");

    // Equipe cancela rascunho (nunca publicado).
    const outro = await preparar(f);
    assert.equal((await s.cancelarProposta(executor(a), T(f.equipe), outro.propostaId, { motivo: "Rascunho errado" }, ctx())).situacao, "CANCELADA");
  });
});

test("isolamento por empresa e por unidade, com propostas pendentes dos dois lados", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = servico();
    const A = await montar(a, 2);
    const B = await montar();
    const [u1, u2] = A.c.unidades;
    // Unidades nascem sem habilitação de agenda (062); a prova as habilita como nos testes da agenda.
    for (const u of [u1, u2]) {
      await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova da Etapa 2')`, [A.c.empresa, u, A.gestao.usuarioId]);
    }
    const a1 = await preparar(A, { unidadeId: u1, nomeReferencia: "A unidade 1" });
    const a2 = await emitida(A, { unidadeId: u2, nomeReferencia: "A unidade 2" });
    const b1 = await preparar(B, { nomeReferencia: "B rascunho" });
    const b2 = await emitida(B, { nomeReferencia: "B emitida" });
    const ids = (l: Array<{ id: string }>) => l.map((x) => x.id).sort();
    const filtros = (extra: Record<string, unknown> = {}) => ({ situacao: null, unidadeId: null, data: null, busca: null, limite: 50, ...extra });

    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(A.equipe), filtros())), [a1.propostaId, a2.propostaId].sort());
    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(B.equipe), filtros())), [b1.propostaId, b2.propostaId].sort());
    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(A.equipe), filtros({ unidadeId: u1 }))), [a1.propostaId]);
    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(A.equipe), filtros({ unidadeId: u2 }))), [a2.propostaId]);
    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(A.equipe), filtros({ situacao: "RASCUNHO" }))), [a1.propostaId]);
    assert.deepEqual(ids(await s.listarPropostas(executor(a), T(B.equipe), filtros({ busca: "emitida" }))), [b2.propostaId]);
    assert.deepEqual(ids(await s.propostasDaData(executor(a), T(A.equipe), { data: DATA, unidadeId: u2 })), [a2.propostaId]);
    assert.deepEqual(ids(await s.propostasDaData(executor(a), T(A.equipe), { data: DATA, unidadeId: null })), [a1.propostaId, a2.propostaId].sort());
    assert.deepEqual(ids(await s.propostasDaData(executor(a), T(B.equipe), { data: DATA, unidadeId: null })), [b1.propostaId, b2.propostaId].sort());
    // Unidade de outra empresa no filtro: recusada pela regra da agenda (R1 P2-5), nas duas leituras.
    await recusa(() => s.listarPropostas(executor(a), T(B.equipe), filtros({ unidadeId: u1 })), "UNIDADE_INVALIDA");
    await recusa(() => s.propostasDaData(executor(a), T(B.equipe), { data: DATA, unidadeId: u1 }), "UNIDADE_INVALIDA");

    // Proposta de outra empresa: inexistente (404), para ler e para cada escrita.
    await recusa(() => s.obterProposta(executor(a), T(B.equipe), a2.propostaId), "PROPOSTA_NAO_ENCONTRADA");
    await recusa(() => s.salvarRascunho(executor(a), T(B.equipe), a1.propostaId, entrada(B), ctx()), "PROPOSTA_NAO_ENCONTRADA");
    await recusa(() => s.publicarProposta(executor(a), T(B.gestao), a1.propostaId, publicacao(B, null), ctx()), "PROPOSTA_NAO_ENCONTRADA");
    await recusa(() => s.publicarRevisao(executor(a), T(B.gestao), a2.propostaId, publicacao(B, a2.versaoId), ctx()), "PROPOSTA_NAO_ENCONTRADA");
    await recusa(() => s.gerarNovoLink(executor(a), T(B.gestao), a2.propostaId, {}, ctx()), "PROPOSTA_NAO_ENCONTRADA");
    await recusa(() => s.cancelarProposta(executor(a), T(B.gestao), a2.propostaId, { motivo: "Não é minha" }, ctx()), "PROPOSTA_NAO_ENCONTRADA");
    assert.equal((await situacao(a2.propostaId)).situacao, "EMITIDA");

    // Unidade de outra empresa na entrada é recusada; empresa com duas unidades exige a escolha.
    await a.query("SAVEPOINT unidade");
    await assert.rejects(s.prepararProposta(executor(a), T(B.equipe), entrada(B, { unidadeId: u1 }), ctx()));
    await a.query("ROLLBACK TO SAVEPOINT unidade");
    await a.query("SAVEPOINT unidade");
    await assert.rejects(s.prepararProposta(executor(a), T(A.equipe), entrada(A, { unidadeId: null }), ctx()));
    await a.query("ROLLBACK TO SAVEPOINT unidade");
  });
});

test("recusas da entrada: pacote, convidados, salão, adicionais, validade e dados", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const prep = (extra: Record<string, unknown>) => () => s.prepararProposta(executor(a), T(f.equipe), entrada(f, extra), ctx());
    const total = () => n(`SELECT count(*)::int AS n FROM propostas_fechamento WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    await recusa(prep({ pacote: "INEXISTENTE_X" }), "PACOTE_INVALIDO");
    await recusa(prep({ pacote: f.codigoSemLinha, adicionais: [] }), "PACOTE_SEM_LINHA_NA_TABELA");
    await recusa(prep({ salaoId: randomUUID() }), "SALAO_NAO_SE_APLICA");
    await recusa(prep({ adicionais: [{ codigo: f.soltoCodigo, quantidade: 1 }] }), "ADICIONAL_NAO_VINCULADO");
    await recusa(prep({ validaAte: new Date(Date.now() - 60_000).toISOString() }), "VALIDADE_NO_PASSADO");
    await recusa(prep({ validaAte: `${DATA}T13:30:00.000Z` }), "VALIDADE_APOS_EVENTO");
    await a.query(`UPDATE pacotes SET convidados_minimos = 1, convidados_maximos = 40 WHERE id = $1::uuid`, [f.c.pacote]);
    await recusa(prep({ convidados: 41, minimoFaturavel: 41 }), "CONVIDADOS_ACIMA_DO_PACOTE");
    await a.query(`UPDATE pacotes SET convidados_minimos = NULL, convidados_maximos = NULL WHERE id = $1::uuid`, [f.c.pacote]);
    // Adicional inexistente e horário fora do turno: recusados pelo serviço de preço e pela agenda.
    await a.query("SAVEPOINT outros");
    await assert.rejects(prep({ adicionais: [{ codigo: "NAO_EXISTE_X", quantidade: 1 }] })());
    await a.query("ROLLBACK TO SAVEPOINT outros");
    await a.query("SAVEPOINT outros");
    await assert.rejects(prep({ configuracaoId: randomUUID() })());
    await a.query("ROLLBACK TO SAVEPOINT outros");
    // Esquema estrito: empresa, desconto ou preço vindos do corpo; ZodError antes de qualquer leitura.
    for (const extra of [{ empresaId: randomUUID() }, { descontoPercentual: 50 }, { convidados: 0 }]) {
      await a.query("SAVEPOINT zod");
      await assert.rejects(prep(extra)(), (e: { name?: string }) => e.name === "ZodError");
      await a.query("ROLLBACK TO SAVEPOINT zod");
    }
    assert.equal(await total(), 0, "nenhuma recusa grava proposta");
    // Proposta inexistente.
    await recusa(() => s.salvarRascunho(executor(a), T(f.equipe), randomUUID(), entrada(f), ctx()), "PROPOSTA_NAO_ENCONTRADA");
  });
});

test("pacote inelegível e sem preço na quantidade publica sem criar linha em precos_pacote; pacote sem linha na tabela: recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const linhas = () => n(`SELECT count(*)::int AS n FROM precos_pacote WHERE pacote_id = ANY($1::uuid[])`, [[f.inelegivel, f.c.pacote]]);
    const antes = await linhas();
    const extra = { pacote: f.codigoInelegivel, adicionais: [], convidados: 30, minimoFaturavel: 30 };
    const r = await preparar(f, extra);
    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, null, extra), ctx());
    assert.equal(await linhas(), antes, "nenhuma linha nova de preço");
    const v = (await a.query(`SELECT pacote_id::text AS p, preco_pacote_id::text AS l FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pub.versaoId])).rows[0];
    assert.deepEqual(v, { p: f.inelegivel, l: f.precoInelegivel }, "referência estrutural: a linha real do pacote, mesmo fora da quantidade");
    const r2 = await preparar(f);
    await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r2.propostaId, publicacao(f, null, { pacote: f.codigoSemLinha, adicionais: [] }), ctx()), "PACOTE_SEM_LINHA_NA_TABELA");
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [r2.propostaId]), 0);
  });
});

test("catálogo e regra de pagamento mudam e o conteúdo publicado fica intacto; exclusão e recategorização bloqueadas com mensagem", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    // R1 P2-3: um item específico do pacote (sem categoria) e uma categoria do pacote SEM opção só existem no conteúdo.
    const bolo = await id(a, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, NULL, $2, 'Bolo personalizado') RETURNING id`, [f.c.empresa, cod().toUpperCase()]);
    await a.query(`INSERT INTO pacote_itens_especificos (pacote_id, item_id) VALUES ($1::uuid, $2::uuid)`, [f.c.pacote, bolo]);
    await a.query(`INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max) VALUES ($1::uuid, $2::uuid, 'TODOS_ATIVOS', 0, 1)`, [f.c.pacote, f.outraCategoria]);
    const pub = await emitida(f);
    const antes = await s.obterProposta(executor(a), T(f.equipe), pub.propostaId);
    assert.equal(antes.vigente?.conteudo.pagamento.descontoPercentual, 10);
    assert.deepEqual(antes.vigente?.conteudo.pacoteComposicao.itensEspecificos.map((i) => i.itemId), [bolo]);
    assert.deepEqual(antes.vigente?.conteudo.pacoteComposicao.buffet.find((c) => c.categoriaId === f.outraCategoria)?.opcoes, []);
    // Referência estrutural congelada com os metadados da linha (R1 P1-1 e P2-1).
    const referencia = antes.vigente?.conteudo.referenciaEstrutural;
    assert.equal(referencia?.categoriaHorario, "PADRAO");
    assert.equal(referencia?.tabelaPrecoId, f.tabela);
    assert.deepEqual({ tipo: referencia?.tipoCalculo, min: referencia?.convidadosMin, max: referencia?.convidadosMax, cat: referencia?.categoriaLinha, valor: referencia?.valorLinhaCentavos },
      { tipo: "FIXO", min: 1, max: null, cat: "PADRAO", valor: 10_000 });
    const tabelaAntes = (await a.query(`SELECT codigo, nome FROM tabelas_preco WHERE id = $1::uuid`, [f.tabela])).rows[0];
    assert.deepEqual({ codigo: referencia?.tabelaCodigo, nome: referencia?.tabelaNome }, tabelaAntes);
    // A tabela publicada é imutável pelos gatilhos; a prova força a mudança (réplica, só nesta transação desfeita).
    await a.query("SAVEPOINT catalogo");
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE tabelas_preco SET nome = 'Tabela renomeada', codigo = $2 WHERE id = $1::uuid`, [f.tabela, cod()]);
    await a.query(`UPDATE precos_pacote SET valor = 777, convidados_min = 5, convidados_max = 90, tipo_calculo = 'POR_CONVIDADO' WHERE id = $1::uuid`, [referencia?.precoPacoteId]);
    await a.query("SET LOCAL session_replication_role = origin");
    assert.deepEqual((await s.obterProposta(executor(a), T(f.equipe), pub.propostaId)).vigente?.conteudo.referenciaEstrutural, referencia,
      "a referência mostrada guarda os dados da publicação");
    await a.query("ROLLBACK TO SAVEPOINT catalogo");

    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 25 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    await a.query(`UPDATE adicionais SET nome = 'Pula-pula novo' WHERE id = $1::uuid`, [f.adicional]);
    await a.query(`UPDATE buffet_itens SET nome = 'Coxinha nova', ativo = false WHERE id = $1::uuid`, [f.item]);
    await a.query(`UPDATE buffet_categorias SET nome = 'Salgados novos' WHERE id = $1::uuid`, [f.categoria]);
    await a.query(`UPDATE pacotes SET nome = 'Completa nova' WHERE id = $1::uuid`, [f.c.pacote]);
    const depois = await s.obterProposta(executor(a), T(f.equipe), pub.propostaId);
    assert.deepEqual(depois.vigente?.conteudo, antes.vigente?.conteudo);
    assert.equal(depois.vigente?.composicaoConferida, true);
    assert.deepEqual(depois.vigente?.composicao, depois.vigente?.conteudo.composicao, "a conta usa o percentual congelado, não a regra vigente");
    assert.deepEqual((await a.query(`SELECT item_nome_publicado AS i, categoria_nome_publicado AS c FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid ORDER BY ordem`, [pub.versaoId])).rows,
      [{ i: "Coxinha", c: "Salgados" }, { i: "Empada", c: "Salgados" }]);
    assert.equal((await a.query(`SELECT nome_aplicado FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [pub.versaoId])).rows[0].nome_aplicado, "Pula-pula");

    // Exclusão e recategorização do que a proposta guarda: recusadas com a mensagem da proposta.
    const buffet = carregar<Buffet>("lib/comercial/catalogo-buffet.ts");
    const MSG = /proposta de fechamento negociado/;
    assert.match((await recusa(() => buffet.excluirItemBuffet(executor(a), f.c.empresa, f.item2), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.editarItemBuffet(executor(a), f.c.empresa, f.item2, "Empada", f.outraCategoria, true), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.excluirCategoriaBuffet(executor(a), f.c.empresa, f.categoria), "EM_USO")).message ?? "", MSG);
    // Mudar o nome sem mudar a categoria continua livre.
    await buffet.editarItemBuffet(executor(a), f.c.empresa, f.item2, "Empada de frango", f.categoria, true);
    // R1 P2-3: sem o vínculo atual do pacote, o item específico e a categoria sem opção seguem protegidos pelo conteúdo.
    await a.query(`DELETE FROM pacote_itens_especificos WHERE pacote_id = $1::uuid`, [f.c.pacote]);
    await a.query(`DELETE FROM pacote_buffet_categorias WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid`, [f.c.pacote, f.outraCategoria]);
    assert.match((await recusa(() => buffet.excluirItemBuffet(executor(a), f.c.empresa, bolo), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.editarItemBuffet(executor(a), f.c.empresa, bolo, "Bolo", f.outraCategoria, true), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.excluirCategoriaBuffet(executor(a), f.c.empresa, f.outraCategoria), "EM_USO")).message ?? "", MSG);
    // R2 P2-1: o editor aceita UUID em maiúsculas; a guarda por JSON canonicaliza e recusa igual.
    assert.match((await recusa(() => buffet.excluirItemBuffet(executor(a), f.c.empresa, bolo.toUpperCase()), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.editarItemBuffet(executor(a), f.c.empresa, bolo.toUpperCase(), "Bolo", f.outraCategoria, true), "EM_USO")).message ?? "", MSG);
    assert.match((await recusa(() => buffet.excluirCategoriaBuffet(executor(a), f.c.empresa, f.outraCategoria.toUpperCase()), "EM_USO")).message ?? "", MSG);
    assert.equal(await n(`SELECT count(*)::int AS n FROM buffet_itens WHERE id = $1::uuid AND categoria_id IS NULL`, [bolo]), 1);
    assert.equal(await n(`SELECT count(*)::int AS n FROM buffet_categorias WHERE id = $1::uuid`, [f.outraCategoria]), 1);
    // Item que nenhuma proposta guarda continua excluível (a guarda não pega tudo).
    const livre = await id(a, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, NULL, $2, 'Livre') RETURNING id`, [f.c.empresa, cod().toUpperCase()]);
    await buffet.excluirItemBuffet(executor(a), f.c.empresa, livre);
    const pacotes = carregar<PacotesAdmin>("lib/comercial/pacotes-admin.ts");
    await a.query(`UPDATE pacotes SET ativo = false, arquivado_em = now() WHERE id = $1::uuid`, [f.c.pacote]);
    const contexto = { empresaId: f.c.empresa, usuarioId: f.c.usuario, requestId: randomUUID(), motivo: "Prova 151" };
    assert.match((await recusa(() => pacotes.excluirPacoteArquivadoAdmin(executor(a), f.c.pacote, T(contexto)), "EM_USO")).message ?? "", MSG);
    assert.equal(await n(`SELECT count(*)::int AS n FROM pacotes WHERE id = $1::uuid`, [f.c.pacote]), 1);
  });
});

test("R1: categoria do horário obrigatória, limites smallint, adicional por convidado, opções do buffet e condição do Pix", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servico();

    // P1-1: a linha estrutural existe, mas o horário não tem regra de categoria: preparar e publicar recusam.
    const r = await preparar(f);
    await a.query("SAVEPOINT categoria");
    await a.query(`UPDATE regras_categoria_horario SET ativo = false WHERE configuracao_agenda_id = $1::uuid`, [f.nativo.turno]);
    assert.ok(await n(`SELECT count(*)::int AS n FROM precos_pacote WHERE pacote_id = $1::uuid`, [f.c.pacote]) > 0, "a linha estrutural existe");
    await recusa(() => preparar(f), "CATEGORIA_HORARIO_NAO_CONFIGURADA");
    await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, publicacao(f, null), ctx()), "CATEGORIA_HORARIO_NAO_CONFIGURADA");
    await a.query("ROLLBACK TO SAVEPOINT categoria");

    // P1-2: 32767 (smallint) entra; 32768 não, nos convidados reais e no mínimo faturável; valor fechado com poucos reais.
    const grande = { convidados: 32_767, minimoFaturavel: 32_767, adicionais: [] };
    assert.equal((await s.previaNoTenant(executor(a), T(f.equipe), entrada(f, grande))).conteudo?.convidados.faturados, 32_767);
    const fechado = { convidados: 2, minimoFaturavel: 32_767, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 },
      adicionais: [{ codigo: f.porConvidadoCodigo, quantidade: 10_000 }] };
    const pf = await emitida(f, fechado);
    for (const extra of [{ convidados: 32_768, minimoFaturavel: 32_768 }, { convidados: 2, minimoFaturavel: 32_768, cobranca: { modo: "VALOR_FECHADO", valorCentavos: 500_000 } }]) {
      await a.query("SAVEPOINT zod");
      await assert.rejects(s.previaNoTenant(executor(a), T(f.equipe), entrada(f, extra)), (e: { name?: string }) => e.name === "ZodError");
      await a.query("ROLLBACK TO SAVEPOINT zod");
    }
    // Cada campo numérico congelado cabe no tipo da coluna de destino da conclusão (fechamentos, fechamento_adicionais,
    // fechamento_pacote_snapshots): o próprio PostgreSQL converte, e estouro seria erro aqui.
    const c = (await a.query(`SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pf.versaoId])).rows[0].conteudo;
    assert.deepEqual({ reais: c.convidados.reais, faturados: c.convidados.faturados, pacote: c.composicao.pacoteCentavos }, { reais: 2, faturados: 32_767, pacote: 500_000 });
    const lembrancinha = c.adicionais.find((x: { codigo: string }) => x.codigo === f.porConvidadoCodigo);
    assert.deepEqual({ cobrada: lembrancinha.quantidadeCobrada, total: lembrancinha.valorTotalCentavos }, { cobrada: 20_000, total: 4_000_000 },
      "adicional por convidado usa os convidados REAIS (2 × 10.000 × R$ 2,00), não o mínimo faturável");
    const tipos = (await a.query(`SELECT $1::int::smallint AS reais, $2::int::smallint AS faturados, $3::int::smallint AS faixa_min,
        ($4::bigint / 100.0)::numeric(12,2) AS pacote, ($5::bigint / 100.0)::numeric(12,2) AS adicionais, ($6::bigint / 100.0)::numeric(12,2) AS total,
        ($7::bigint / 100.0)::numeric(12,2) AS desconto, ($8::bigint / 100.0)::numeric(12,2) AS contrato, $9::numeric(5,2) AS percentual,
        $10::numeric(12,3) AS quantidade, ($11::bigint / 100.0)::numeric(12,2) AS linha`,
      [c.convidados.reais, c.convidados.faturados, c.referenciaEstrutural.convidadosMin, c.composicao.pacoteCentavos, c.composicao.adicionaisCentavos,
        c.composicao.totalCentavos, c.composicao.descontoCentavos, c.composicao.valorContratoCentavos, c.pagamento.descontoPercentual,
        lembrancinha.quantidadeCobrada, c.referenciaEstrutural.valorLinhaCentavos])).rows[0];
    assert.equal(tipos.faturados, 32_767);
    assert.equal(tipos.contrato, (c.composicao.valorContratoCentavos / 100).toFixed(2));

    // P2-2: categoria pede 2 escolhas; uma opção é desativada entre o rascunho e a publicação: recusa nomeando a categoria.
    await a.query(`UPDATE pacote_buffet_categorias SET escolhas_min = 2 WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid`, [f.c.pacote, f.categoria]);
    const rb = await preparar(f);
    await a.query(`UPDATE buffet_itens SET ativo = false WHERE id = $1::uuid`, [f.item2]);
    const semOpcoes = await recusa(() => s.publicarProposta(executor(a), T(f.gestao), rb.propostaId, publicacao(f, null), ctx()), "BUFFET_SEM_OPCOES_SUFICIENTES");
    assert.match(semOpcoes.message ?? "", /Salgados/);
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [rb.propostaId]), 0);
    await a.query(`UPDATE buffet_itens SET ativo = true WHERE id = $1::uuid`, [f.item2]);
    await a.query(`UPDATE pacote_buffet_categorias SET escolhas_min = 0 WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid`, [f.c.pacote, f.categoria]);

    // P2-4: Pix parcelado conferido contra o valor do CONTRATO (depois do desconto de 3%), pela regra do financeiro.
    // Total 30 × R$ 99,90 + R$ 25,50 = R$ 3.022,50; contrato = R$ 2.931,83.
    const pix = (condicaoPix: Record<string, unknown>) => ({ formaPagamento: "PIX_PARCELADO", condicaoPix });
    const ok = await s.previaNoTenant(executor(a), T(f.equipe), entrada(f, pix({ entradaCentavos: 93_183, parcelaCentavos: 100_000, quantidadeParcelas: 2 })));
    assert.deepEqual({ total: ok.conteudo?.composicao.totalCentavos, contrato: ok.conteudo?.composicao.valorContratoCentavos }, { total: 302_250, contrato: 293_183 });
    // Entrada acima do contrato, mas abaixo do total sem desconto: recusada (a conta é a do contrato).
    const acima = await recusa(() => preparar(f, pix({ entradaCentavos: 300_000, parcelaCentavos: null, quantidadeParcelas: null })), "CONDICAO_PIX_INVALIDA");
    assert.match(acima.message ?? "", /entrada não pode superar/i);
    // Valor e quantidade que não quitam o saldo: viraria contraproposta no financeiro, então recusa aqui.
    await recusa(() => preparar(f, pix({ entradaCentavos: null, parcelaCentavos: 100_000, quantidadeParcelas: 2 })), "CONDICAO_PIX_INVALIDA");
    // Quantidade que não cabe no calendário até a festa.
    await recusa(() => preparar(f, pix({ entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: 60 })), "CONDICAO_PIX_INVALIDA");
    const pixOk = await preparar(f, pix({ entradaCentavos: 293_183, parcelaCentavos: null, quantidadeParcelas: null }));
    assert.equal(pixOk.conteudo.pagamento.condicaoPix?.entradaCentavos, 293_183, "entrada igual ao contrato, sem saldo: aceita");
  });
});

test("R1: filtro de unidade sem filtro, principal do regime e unidade por UUID, nas duas leituras", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = servico();
    const A = await montar(a, 2);
    const B = await montar(a, 1);
    const [principal, filial] = A.c.unidades;
    for (const [empresa, u, ator] of [[A.c.empresa, principal, A.gestao.usuarioId], [A.c.empresa, filial, A.gestao.usuarioId], [B.c.empresa, B.c.unidade, B.gestao.usuarioId]]) {
      await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova da Etapa 2')`, [empresa, u, ator]);
    }
    // Regime de unidades (139) como nas suítes U2r: guarda desligada só no INSERT.
    await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
    await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r')`,
      [A.c.empresa, principal, filial, A.gestao.usuarioId]);
    await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");

    // Pendências na principal (unidade nula = a principal do regime) e na filial: rascunho e emitida em cada uma.
    const pr = await preparar(A, { unidadeId: null, nomeReferencia: "Principal rascunho" });
    const pe = await emitida(A, { unidadeId: null, nomeReferencia: "Principal emitida" });
    const fr = await preparar(A, { unidadeId: filial, nomeReferencia: "Filial rascunho" });
    const fe = await emitida(A, { unidadeId: filial, nomeReferencia: "Filial emitida" });
    assert.equal((await a.query(`SELECT estabelecimento_id FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pe.versaoId])).rows[0].estabelecimento_id, null);
    const ids = (l: Array<{ id: string }>) => l.map((x) => x.id).sort();
    const lista = (unidadeId: string | null) => s.listarPropostas(executor(a), T(A.equipe), { situacao: null, unidadeId, data: null, busca: null, limite: 50 });
    const daData = (unidadeId: string | null) => s.propostasDaData(executor(a), T(A.equipe), { data: DATA, unidadeId });
    const todas = [pr.propostaId, pe.propostaId, fr.propostaId, fe.propostaId].sort();
    for (const leitura of [lista, daData]) {
      assert.deepEqual(ids(await leitura(null)), todas, "sem filtro: todas");
      assert.deepEqual(ids(await leitura("PRINCIPAL")), [pr.propostaId, pe.propostaId].sort(), "PRINCIPAL: só a principal");
      assert.deepEqual(ids(await leitura(filial)), [fr.propostaId, fe.propostaId].sort(), "UUID: só a filial");
      // R2 P2-4: a mesma filial com o UUID em maiúsculas devolve os mesmos ids.
      assert.deepEqual(ids(await leitura(filial!.toUpperCase())), [fr.propostaId, fe.propostaId].sort(), "UUID em maiúsculas: a mesma filial");
      // A principal não é pedível pelo id (regra da Agenda) e unidade de outra empresa é recusada.
      await recusa(() => leitura(principal), "UNIDADE_INVALIDA");
      await recusa(() => leitura(B.c.unidade!), "UNIDADE_INVALIDA");
    }
    // Fora do regime não há principal para filtrar.
    await recusa(() => s.listarPropostas(executor(a), T(B.equipe), { situacao: null, unidadeId: "PRINCIPAL", data: null, busca: null, limite: 50 }), "UNIDADE_PRINCIPAL_SEM_REGIME");
    await recusa(() => s.propostasDaData(executor(a), T(B.equipe), { data: DATA, unidadeId: "PRINCIPAL" }), "UNIDADE_PRINCIPAL_SEM_REGIME");
  });
});

test("R2 P2-4: UUID em maiúsculas na entrada se comporta como em minúsculas (unidade, horário, id da proposta e versão-base)", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = servico();
    const f = await montar(a, 1);
    await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova da Etapa 2')`, [f.c.empresa, f.c.unidade, f.gestao.usuarioId]);
    const maiusculas ={ unidadeId: f.c.unidade!.toUpperCase(), configuracaoId: f.nativo.turno.toUpperCase() };
    const r = await preparar(f, maiusculas);
    assert.equal(r.conteudo.unidade?.id, f.c.unidade, "a unidade congelada fica em minúsculas");
    assert.equal(r.conteudo.configuracaoId, f.nativo.turno);
    assert.deepEqual({ ...r.conteudo, validaAte: null }, { ...(await s.previaNoTenant(executor(a), T(f.equipe), entrada(f))).conteudo, validaAte: null },
      "o mesmo conteúdo da grafia minúscula");
    const salvo = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId.toUpperCase(), entrada(f, maiusculas), ctx());
    assert.equal(salvo.propostaId, r.propostaId);
    const chave = `pub-${randomUUID()}`;
    const validaAte = validade();
    const visto = salvo.estado;
    const v1 = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId.toUpperCase(), pubE(f, visto, { ...maiusculas, validaAte }, chave), ctx());
    // Mesma chave e mesmo pedido com a grafia minúscula: a repetição idempotente reconhece (o resumo usa a forma canônica).
    const repetida = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, pubE(f, visto, { validaAte }, chave), ctx());
    assert.deepEqual({ repetida: repetida.repetida, versaoId: repetida.versaoId }, { repetida: true, versaoId: v1.versaoId });
    // Revisão com a versão vigente do estado esperado em maiúsculas.
    const v2 = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId,
      pubE(f, { ...v1.estado, versaoVigenteId: v1.versaoId.toUpperCase() }, { ...maiusculas, convidados: 31 }), ctx());
    const detalhe = await s.obterProposta(executor(a), T(f.equipe), r.propostaId.toUpperCase());
    assert.equal(detalhe.vigente?.id, v2.versaoId);
    assert.equal(detalhe.vigente?.conteudo.unidade?.id, f.c.unidade);
    // Id fora do formato: inexistente.
    await recusa(() => s.obterProposta(executor(a), T(f.equipe), "nao-e-uuid"), "PROPOSTA_NAO_ENCONTRADA");
  });
});

/** Espera, por consulta (sem sleep fixo), o relógio do banco passar do instante dado. */
async function esperarRelogioPassar(db: Client, instante: string) {
  for (let i = 0; i < 400; i += 1) {
    if ((await db.query<{ ok: boolean }>(`SELECT clock_timestamp() > $1::timestamptz AS ok`, [instante])).rows[0].ok) return;
    await new Promise((fim) => setTimeout(fim, 25));
  }
  throw new Error("o relógio não passou do instante");
}

type Rota = { GET?(r: unknown, c?: unknown): Promise<Response>; POST?(r: unknown, c?: unknown): Promise<Response>; PUT?(r: unknown, c?: unknown): Promise<Response> };
const RAIZ = "app/api/admin/propostas-fechamento";

test("rotas HTTP com Request real: chave desligada 404, sem a 151 503, caminho feliz, 403 da Equipe ao publicar e 400 de filtro desconhecido", { skip: !opt(), timeout: 300_000 }, async () => {
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  try {
    await emTx(async () => {
      const f = await montar();
      const agora = new Date().toISOString();
      const sessaoEquipe = { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO", autenticado_em: agora, consultado_em: agora };
      const sessaoGestao = { ...sessaoEquipe, usuario_id: f.gestao.usuarioId };
      let sessao: Record<string, unknown> = sessaoEquipe;
      const cache = new Map();
      const extras = {
        "http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => sessao, tokenAdmin: () => "token-sintetico" },
        "db/postgres": { db: () => executor(a), withTransaction: porSavepoint(a), withTransacaoLeitura: porSavepoint(a) },
        "autenticacao/service": { consultarSessao: async () => sessao },
      };
      const rota = (arquivo: string) => carregarComBanco(`${RAIZ}/${arquivo}`, a, () => sessao, extras, cache) as unknown as Rota;
      const lista = rota("route.ts"), daData = rota("da-data/route.ts"), previa = rota("previa/route.ts"), detalhe = rota("[id]/route.ts");
      const publicar = rota("[id]/publicar/route.ts"), revisar = rota("[id]/revisar/route.ts"), novoLink = rota("[id]/novo-link/route.ts"), cancelar = rota("[id]/cancelar/route.ts");
      const url = (caminho: string, consulta = "") => `http://127.0.0.1:3000/api/admin/propostas-fechamento${caminho}?empresaId=${f.c.empresa}${consulta}`;
      const comId = (id: string) => ({ params: Promise.resolve({ id }) });
      const json = async (r: Response) => ({ status: r.status, corpo: await r.json() as { ok: boolean; codigo?: string; data?: Record<string, unknown> } });
      const adicionais = rota("adicionais/route.ts");
      const todas = (pid: string) => [
        // Etapa 3 r3: GET válido de adicionais do editor também na matriz (404 desligada, 503 sem a 151).
        () => adicionais.GET!(pedido(url("/adicionais", `&pacote=completa&data=${DATA}&convidados=20`))),
        () => lista.GET!(pedido(url(""))), () => lista.POST!(pedido(url(""), entrada(f))),
        () => daData.GET!(pedido(url("/da-data", `&data=${DATA}`))), () => previa.POST!(pedido(url("/previa"), entrada(f))),
        () => detalhe.GET!(pedido(url(`/${pid}`)), comId(pid)), () => detalhe.PUT!(pedido(url(`/${pid}`), { ...entrada(f), estadoEsperado: E0 }, "PUT"), comId(pid)),
        // r3: assinatura no formato (a chave desligada e a falta da 151 respondem antes de conferir as condições).
        () => publicar.POST!(pedido(url(`/${pid}/publicar`), { ...pubE(f, E0), assinaturaCondicoes: "0".repeat(64) }), comId(pid)),
        () => revisar.POST!(pedido(url(`/${pid}/revisar`), { ...pubE(f, E0), assinaturaCondicoes: "0".repeat(64) }), comId(pid)),
        () => novoLink.POST!(pedido(url(`/${pid}/novo-link`), { estadoEsperado: E0 }), comId(pid)),
        () => cancelar.POST!(pedido(url(`/${pid}/cancelar`), { motivo: "Prova", estadoEsperado: E0 }), comId(pid)),
      ];

      // Chave desligada: toda rota responde 404, sem tocar no banco.
      delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
      for (const chamar of todas(randomUUID())) assert.equal((await chamar()).status, 404);
      process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";

      // Chave ligada sem a 151 (tabelas renomeadas só neste SAVEPOINT): 503 NAO_INSTALADO em toda rota.
      await a.query("SET CONSTRAINTS ALL IMMEDIATE");
      await a.query("SET CONSTRAINTS ALL DEFERRED");
      await a.query("SAVEPOINT sem151");
      for (const t of ["propostas_fechamento", "proposta_fechamento_versoes", "proposta_fechamento_versao_adicionais", "proposta_fechamento_versao_buffet"]) {
        await a.query(`ALTER TABLE ${t} RENAME TO ${t}_fora`);
      }
      // Com Gestão: o papel é conferido antes da instalação (Equipe recebe 403 em publicar antes de ver a 503).
      sessao = sessaoGestao;
      for (const chamar of todas(randomUUID())) {
        const r = await json(await chamar());
        assert.deepEqual({ status: r.status, codigo: r.corpo.codigo }, { status: 503, codigo: "NAO_INSTALADO" });
      }
      sessao = sessaoEquipe;
      // R2 P3-2: no MESMO savepoint sem a 151, a Equipe recebe 403 ao publicar (papel antes da instalação).
      const equipeSem151 = await json(await publicar.POST!(pedido(url(`/${randomUUID()}/publicar`), { ...pubE(f, E0), assinaturaCondicoes: "0".repeat(64) }), comId(randomUUID())));
      assert.deepEqual({ status: equipeSem151.status, codigo: equipeSem151.corpo.codigo }, { status: 403, codigo: "PAPEL_NAO_AUTORIZADO" });
      await a.query("ROLLBACK TO SAVEPOINT sem151");

      // Chave ligada com a 151: caminho feliz.
      const preparada = await json(await lista.POST!(pedido(url(""), entrada(f))));
      assert.equal(preparada.status, 201, JSON.stringify(preparada.corpo));
      const pid = String(preparada.corpo.data?.propostaId);
      // r4: toda resposta de gravação traz o estado; a tela o reenvia na próxima.
      let estado = preparada.corpo.data?.estado;
      assert.equal(preparada.corpo.data?.marcaCriacao, (estado as { marcaRascunho: string }).marcaRascunho);
      assert.equal((await json(await previa.POST!(pedido(url("/previa"), entrada(f))))).status, 200);
      // r3 (Astra r2 P1): como a tela, a publicação pela rota leva a assinatura que a rota da prévia devolveu.
      const assinada = async (corpo: Record<string, unknown>) => {
        const { chavePublicacao: _c, estadoEsperado: _e, ...semGravacao } = corpo;
        void _c; void _e;
        const p = await json(await previa.POST!(pedido(url("/previa"), semGravacao)));
        assert.equal(p.status, 200, JSON.stringify(p.corpo));
        return { ...corpo, assinaturaCondicoes: String((p.corpo.data as { assinaturaCondicoes?: string } | undefined)?.assinaturaCondicoes) };
      };
      // r4: estado esperado ausente = 400 pela rota em cada uma das cinco gravações, nada gravado.
      sessao = sessaoGestao;
      for (const [nome, chamar] of [
        ["PUT", () => detalhe.PUT!(pedido(url(`/${pid}`), entrada(f, { convidados: 31 }), "PUT"), comId(pid))],
        ["publicar", () => publicar.POST!(pedido(url(`/${pid}/publicar`), { ...entrada(f), chavePublicacao: `pub-${randomUUID()}` }), comId(pid))],
        ["revisar", () => revisar.POST!(pedido(url(`/${pid}/revisar`), { ...entrada(f), chavePublicacao: `pub-${randomUUID()}` }), comId(pid))],
        ["novo link", () => novoLink.POST!(pedido(url(`/${pid}/novo-link`), {}), comId(pid))],
        ["cancelar", () => cancelar.POST!(pedido(url(`/${pid}/cancelar`), { motivo: "Prova" }), comId(pid))],
      ] as const) {
        const r = await json(await chamar());
        assert.deepEqual({ status: r.status, codigo: r.corpo.codigo }, { status: 400, codigo: "DADOS_INVALIDOS" }, nome);
      }
      assert.equal((await situacao(pid)).situacao, "RASCUNHO");
      sessao = sessaoEquipe;
      const put1 = await json(await detalhe.PUT!(pedido(url(`/${pid}`), { ...entrada(f, { convidados: 31 }), estadoEsperado: estado }, "PUT"), comId(pid)));
      assert.equal(put1.status, 200, JSON.stringify(put1.corpo));
      estado = put1.corpo.data?.estado;
      // Equipe não publica: 403.
      const negado = await json(await publicar.POST!(pedido(url(`/${pid}/publicar`), await assinada(pubE(f, estado))), comId(pid)));
      assert.equal(negado.status, 403, JSON.stringify(negado.corpo));
      sessao = sessaoGestao;
      // r3 (Astra r2 P1): sem a assinatura = 400; assinatura que não confere = 409 CONDICOES_MUDARAM com a prévia nova
      // em `detalhes.previa` (conteúdo e assinatura) para a tela mostrar; nada publicado.
      const semAssinatura = await json(await publicar.POST!(pedido(url(`/${pid}/publicar`), pubE(f, estado)), comId(pid)));
      assert.deepEqual({ status: semAssinatura.status, codigo: semAssinatura.corpo.codigo }, { status: 400, codigo: "DADOS_INVALIDOS" });
      const mudou = await json(await publicar.POST!(pedido(url(`/${pid}/publicar`), { ...pubE(f, estado), assinaturaCondicoes: "0".repeat(64) }), comId(pid)));
      assert.deepEqual({ status: mudou.status, codigo: mudou.corpo.codigo }, { status: 409, codigo: "CONDICOES_MUDARAM" }, JSON.stringify(mudou.corpo));
      const previaMudou = (mudou.corpo as { detalhes?: { previa?: { assinaturaCondicoes?: string; conteudo?: { composicao?: unknown } } } }).detalhes?.previa;
      assert.match(String(previaMudou?.assinaturaCondicoes), /^[0-9a-f]{64}$/);
      assert.ok(previaMudou?.conteudo?.composicao, "a prévia nova vem com o conteúdo");
      assert.equal((await situacao(pid)).situacao, "RASCUNHO", "nada publicado");
      const pub = await json(await publicar.POST!(pedido(url(`/${pid}/publicar`), await assinada(pubE(f, estado))), comId(pid)));
      assert.equal(pub.status, 200, JSON.stringify(pub.corpo));
      assert.match(String(pub.corpo.data?.token), /^[A-Za-z0-9_-]{43}$/);
      // r3: o endereço do buffet vem com o token (a tela mostra o link mesmo se a releitura falhar).
      assert.ok(pub.corpo.data && "enderecoBuffet" in pub.corpo.data, JSON.stringify(pub.corpo.data));
      // r4: PUT com o estado de ANTES da publicação = 409 PROPOSTA_ALTERADA (detalhes: situação e número da vigente); o atual = 200.
      const antesDaPublicacao = estado;
      estado = pub.corpo.data?.estado;
      const putVelho = await json(await detalhe.PUT!(pedido(url(`/${pid}`), { ...entrada(f, { convidados: 32 }), estadoEsperado: antesDaPublicacao }, "PUT"), comId(pid)));
      assert.deepEqual({ status: putVelho.status, codigo: putVelho.corpo.codigo, detalhes: (putVelho.corpo as { detalhes?: unknown }).detalhes },
        { status: 409, codigo: "PROPOSTA_ALTERADA", detalhes: { situacao: "EMITIDA", numeroVigente: 1 } });
      const put2 = await json(await detalhe.PUT!(pedido(url(`/${pid}`), { ...entrada(f, { convidados: 32 }), estadoEsperado: estado }, "PUT"), comId(pid)));
      assert.equal(put2.status, 200, JSON.stringify(put2.corpo));
      estado = put2.corpo.data?.estado;
      // O GET devolve o mesmo estado que a última gravação.
      assert.deepEqual((await json(await detalhe.GET!(pedido(url(`/${pid}`)), comId(pid)))).corpo.data?.estado, estado);
      const rev = await json(await revisar.POST!(pedido(url(`/${pid}/revisar`), await assinada(pubE(f, estado, { convidados: 33 }))), comId(pid)));
      assert.equal(rev.status, 200, JSON.stringify(rev.corpo));
      estado = rev.corpo.data?.estado;
      const link = await json(await novoLink.POST!(pedido(url(`/${pid}/novo-link`), { estadoEsperado: estado }), comId(pid)));
      assert.equal(link.status, 200);
      assert.ok(link.corpo.data && "enderecoBuffet" in link.corpo.data && typeof link.corpo.data.token === "string");
      estado = link.corpo.data?.estado;
      sessao = sessaoEquipe;
      const lido = await json(await detalhe.GET!(pedido(url(`/${pid}`)), comId(pid)));
      assert.equal(lido.status, 200);
      assert.equal((lido.corpo.data as { vigente: { numero: number } }).vigente.numero, 2);
      const listada = await json(await lista.GET!(pedido(url("", "&situacao=EMITIDA&limite=10"))));
      assert.deepEqual((listada.corpo.data as unknown as Array<{ id: string }>).map((x) => x.id), [pid]);
      const doDia = await json(await daData.GET!(pedido(url("/da-data", `&data=${DATA}`))));
      assert.deepEqual((doDia.corpo.data as unknown as Array<{ id: string }>).map((x) => x.id), [pid]);

      // Etapa 3 r2: adicionais do editor sem o teto de 1.000 convidados (até o limite do esquema); entrada inválida = 400;
      // chave desligada = 404. r3: data de calendário inexistente = 400 (não erro interno no cast do banco).
      const doPacote = async (convidados: string, data = DATA) => json(await adicionais.GET!(pedido(url("/adicionais", `&pacote=completa&data=${data}&convidados=${convidados}`))));
      for (const data of ["2027-02-30", "2026-13-01", "2026-04-31"]) {
        const r = await doPacote("20", data);
        assert.deepEqual({ status: r.status, codigo: r.corpo.codigo }, { status: 400, codigo: "DADOS_INVALIDOS" }, data);
      }
      for (const qtd of ["20", "2000"]) {
        const r = await doPacote(qtd);
        assert.equal(r.status, 200, `${qtd}: ${JSON.stringify(r.corpo)}`);
        const nomes = ((r.corpo.data as { adicionais: Array<{ nome: string }> }).adicionais).map((x) => x.nome);
        assert.ok(nomes.includes("Pula-pula"), `${qtd}: ${nomes.join(", ")}`);
      }
      for (const qtd of ["0", "1e3", "20.5", "32768"]) {
        const r = await doPacote(qtd);
        assert.deepEqual({ status: r.status, codigo: r.corpo.codigo }, { status: 400, codigo: "DADOS_INVALIDOS" }, qtd);
      }
      delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
      assert.equal((await doPacote("20")).status, 404);
      process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";

      // Filtro de nome desconhecido ou repetido: 400 nas duas listas (antes de normalizar).
      for (const r of [
        await lista.GET!(pedido(url("", "&situacoes=EMITIDA"))), await lista.GET!(pedido(url("", "&situacao=EMITIDA&situacao=RASCUNHO"))),
        await daData.GET!(pedido(url("/da-data", `&data=${DATA}&unidade=x`))), await daData.GET!(pedido(url("/da-data", `&data=${DATA}&busca=x`))),
      ]) {
        const corpo = await json(r);
        assert.deepEqual({ status: corpo.status, codigo: corpo.corpo.codigo }, { status: 400, codigo: "DADOS_INVALIDOS" });
      }

      sessao = sessaoGestao;
      assert.equal((await json(await cancelar.POST!(pedido(url(`/${pid}/cancelar`), { motivo: "Cliente desistiu", estadoEsperado: estado }), comId(pid)))).status, 200);
    });
  } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

/** Banco exclusivo do teste de concorrência: criado do modelo 151 e apagado no fim, passe ou falhe. */
async function comBancoExclusivo(corpo: (x: Client, y: Client) => Promise<void>) {
  assert.equal((await a.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_151])).rowCount, 1, "modelo 151 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await a.query("SET statement_timeout = 0");
  try { await a.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_151}`); }
  catch (erro) { await a.query("SET statement_timeout = '30s'"); throw erro; }
  const falhas: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhas.push(erro); } };
  let corpoFalhou = false;
  let x: Client | null = null;
  let y: Client | null = null;
  try {
    await a.query("SET statement_timeout = '30s'");
    x = await conectarDescartavel({ database: nome, travar: false });
    y = await conectarDescartavel({ database: nome, travar: false });
    await corpo(x, y);
  } catch (erro) {
    corpoFalhou = true;
    throw erro;
  } finally {
    await tentar(async () => { if (y) await encerrarDescartavel(y, false); });
    await tentar(async () => { if (x) await encerrarDescartavel(x, false); });
    await tentar(() => a.query("SET statement_timeout = 0"));
    await tentar(() => a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => a.query("SET statement_timeout = '30s'"));
    if (falhas.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhas);
    if (falhas.length && !corpoFalhou) throw falhas[0];
  }
}

/** Espera a conexão `pid` ficar parada numa trava (outra transação segura a linha). */
async function esperarTrava(pid: number) {
  for (let i = 0; i < 200; i++) {
    const r = await a.query<{ w: string | null }>(`SELECT wait_event_type AS w FROM pg_stat_activity WHERE pid = $1`, [pid]);
    if (r.rows[0]?.w === "Lock") return;
    await new Promise((fim) => setTimeout(fim, 50));
  }
  assert.fail("a segunda conexão não esperou a trava");
}

test("horário livre: início às 15:00 (ajuste 900, minutos desde 00:00) passa pelas rotas de prévia, criação e publicação; ajuste que não é o do início é recusado", { skip: !opt(), timeout: 300_000 }, async () => {
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";
  try {
    await emTx(async () => {
      const f = await montar();
      const livre = await id(a, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
          ordem_exibicao, empresa_id, capacidade, horario_livre) VALUES ($1, 'Horário livre', '00:00', '23:59', 0, 30, 1, $2::uuid, 1, true) RETURNING id`, [cod(), f.c.empresa]);
      await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
        VALUES ($1::uuid, 'LIVRE', 'POR_HORARIO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
      await catalogoNoTurno(a, f.c, livre);
      const agora = new Date().toISOString();
      const sessao = { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO", autenticado_em: agora, consultado_em: agora };
      const cache = new Map();
      const extras = {
        "http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => sessao, tokenAdmin: () => "token-sintetico" },
        "db/postgres": { db: () => executor(a), withTransaction: porSavepoint(a), withTransacaoLeitura: porSavepoint(a) },
        "autenticacao/service": { consultarSessao: async () => sessao },
      };
      const rota = (arquivo: string) => carregarComBanco(`${RAIZ}/${arquivo}`, a, () => sessao, extras, cache) as unknown as Rota;
      const enviar = async (arquivo: string, caminho: string, corpo: unknown, pid?: string) => {
        const url = `http://127.0.0.1:3000/api/admin/propostas-fechamento${caminho}?empresaId=${f.c.empresa}`;
        const r = await rota(arquivo).POST!(pedido(url, corpo), pid ? { params: Promise.resolve({ id: pid }) } : undefined);
        return { status: r.status, corpo: await r.json() as { codigo?: string; data?: Record<string, unknown> } };
      };
      const as15 = entrada(f, { configuracaoId: livre, inicio: "15:00", fim: "19:00", ajusteMinutos: 900 });

      const previa = await enviar("previa/route.ts", "/previa", as15);
      assert.equal(previa.status, 200, JSON.stringify(previa.corpo));
      assert.equal((previa.corpo.data?.horario as { situacao: string }).situacao, "LIVRE");
      const criada = await enviar("route.ts", "", as15);
      assert.equal(criada.status, 201, JSON.stringify(criada.corpo));
      const pid = String(criada.corpo.data?.propostaId);
      const publicada = await enviar("[id]/publicar/route.ts", `/${pid}/publicar`, { ...as15, chavePublicacao: `pub-${randomUUID()}`,
        estadoEsperado: criada.corpo.data?.estado, assinaturaCondicoes: previa.corpo.data?.assinaturaCondicoes }, pid);
      assert.ok(publicada.status < 300, JSON.stringify(publicada.corpo));
      const c = (await a.query<{ c: Record<string, unknown> }>(`SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [pid])).rows[0].c;
      assert.deepEqual({ i: c.inicio, f: c.fim, a: c.ajusteMinutos }, { i: "15:00", f: "19:00", a: 900 });

      // O teto do esquema é só o do dia: o ajuste que não corresponde ao início continua recusado pela agenda.
      const trocado = await enviar("route.ts", "", { ...as15, ajusteMinutos: 930 });
      assert.deepEqual({ status: trocado.status, codigo: trocado.corpo.codigo }, { status: 409, codigo: "HORARIO_NAO_DISPONIVEL" });
    });
  } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED; else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

test("concorrência em duas conexões: a segunda publicação espera a trava e recebe 409 (chave nova) ou a mesma versão (mesma chave)", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = servico();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const r = await preparar(f, {}, x);
    await x.query("COMMIT");
    const sessao = { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO" };
    const pidY = (await y.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const publicadas = async () => n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [r.propostaId], x);

    // Rodada 1: chaves diferentes, as duas sobre "nenhuma vigente". A primeira confirma; a segunda vê a vigente nova: 409.
    await x.query("BEGIN");
    const tx1 = await provarTenant(executor(x), sessao, f.c.empresa);
    const primeira = await s.publicarProposta(executor(x), tx1, r.propostaId, publicacao(f, null), ctx());
    await y.query("BEGIN");
    const segunda = (async () => {
      const ty = await provarTenant(executor(y), sessao, f.c.empresa);
      return s.publicarProposta(executor(y), ty, r.propostaId, publicacao(f, null), ctx());
    })().then(() => null, (e: Erro) => e);
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const erro = await segunda;
    await y.query("ROLLBACK");
    assert.equal(erro?.code, "PROPOSTA_ALTERADA", `${erro?.code} ${erro?.message}`);
    assert.equal(await publicadas(), 1);

    // Rodada 2: revisão com a MESMA chave e o mesmo corpo nas duas conexões: a segunda devolve a versão da primeira.
    const corpo = publicacao(f, primeira.versaoId, { convidados: 44 });
    await x.query("BEGIN");
    const t2 = await provarTenant(executor(x), sessao, f.c.empresa);
    const rev = await s.publicarRevisao(executor(x), t2, r.propostaId, corpo, ctx());
    await y.query("BEGIN");
    const repetida = (async () => {
      const ty = await provarTenant(executor(y), sessao, f.c.empresa);
      return s.publicarRevisao(executor(y), ty, r.propostaId, corpo, ctx());
    })();
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const resposta = await repetida;
    await y.query("COMMIT");
    assert.equal(resposta.repetida, true);
    assert.equal(resposta.versaoId, rev.versaoId);
    assert.equal(await publicadas(), 2);
    const vigente = (await x.query(`SELECT versao_vigente_id::text AS v FROM propostas_fechamento WHERE id = $1::uuid`, [r.propostaId])).rows[0].v;
    assert.equal(vigente, rev.versaoId);
  });
});

test("R1 P3 / r4: salvar rascunho × publicar em duas conexões reais, nas duas ordens: a tela que não viu a outra gravação recebe 409 e nada grava", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = servicoBruto();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const r = await preparar(f, {}, x);
    const v1 = await s.publicarProposta(executor(x), T(f.gestao), r.propostaId, pubE(f, r.estado), ctx());
    await x.query("COMMIT");
    const gestao = { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO" };
    const equipe = { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO" };
    const pidY = (await y.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const versoes = async () => (await x.query<{ numero: number; publicada: boolean; base: string | null; convidados: number }>(
      `SELECT numero, publicada, versao_base_id::text AS base, (conteudo->'convidados'->>'reais')::int AS convidados
         FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid ORDER BY numero`, [r.propostaId])).rows;

    // Ordem 1: as duas telas viram o mesmo estado (v1, sem rascunho). X salva o rascunho (50) e segura a trava; Y publica a
    // revisão (44) e espera. Depois do COMMIT de X, a marca do rascunho mudou: Y recebe 409 e o rascunho de X fica intacto.
    const visto1 = v1.estado;
    await x.query("BEGIN");
    const rascunho = await s.salvarRascunho(executor(x), await provarTenant(executor(x), equipe, f.c.empresa), r.propostaId,
      { ...entrada(f, { convidados: 50 }), estadoEsperado: visto1 }, ctx());
    await y.query("BEGIN");
    const publicacaoY = (async () => s.publicarRevisao(executor(y), await provarTenant(executor(y), gestao, f.c.empresa), r.propostaId,
      pubE(f, visto1, { convidados: 44 }), ctx()))().then(() => null, (e: Erro) => e);
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const erroY = await publicacaoY;
    await y.query("ROLLBACK");
    assert.equal(erroY?.code, "PROPOSTA_ALTERADA", `${erroY?.code} ${erroY?.message}`);
    assert.deepEqual(await versoes(), [
      { numero: 1, publicada: true, base: null, convidados: 30 },
      { numero: 2, publicada: false, base: v1.versaoId, convidados: 50 },
    ]);
    assert.deepEqual(await s.estadoDaProposta(executor(x), f.c.empresa, r.propostaId), rascunho.estado, "o rascunho de X fica como X gravou");

    // Ordem 2: as duas telas viram o rascunho de X. X publica a revisão (45, v2) e segura a trava; Y salva (47) e espera.
    // Depois do COMMIT, a vigente e a marca mudaram: Y recebe 409 e não nasce rascunho sobre a vigente que Y não viu.
    const visto2 = rascunho.estado;
    await x.query("BEGIN");
    const v2 = await s.publicarRevisao(executor(x), await provarTenant(executor(x), gestao, f.c.empresa), r.propostaId,
      pubE(f, visto2, { convidados: 45 }), ctx());
    await y.query("BEGIN");
    const salvarY = (async () => s.salvarRascunho(executor(y), await provarTenant(executor(y), equipe, f.c.empresa), r.propostaId,
      { ...entrada(f, { convidados: 47 }), estadoEsperado: visto2 }, ctx()))().then(() => null, (e: Erro) => e);
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const erroSalvar = await salvarY;
    await y.query("ROLLBACK");
    assert.equal(erroSalvar?.code, "PROPOSTA_ALTERADA", `${erroSalvar?.code} ${erroSalvar?.message}`);
    assert.equal(v2.versaoId, rascunho.versaoId, "a publicação de X consumiu o rascunho que X viu");
    assert.deepEqual(await versoes(), [
      { numero: 1, publicada: true, base: null, convidados: 30 },
      { numero: 2, publicada: true, base: v1.versaoId, convidados: 45 },
    ]);
    assert.equal((await x.query(`SELECT versao_vigente_id::text AS v FROM propostas_fechamento WHERE id = $1::uuid`, [r.propostaId])).rows[0].v, v2.versaoId);
  });
});

/**
 * Cenário de relógio em duas conexões, sem sleep fixo: X segura a trava da empresa; Y abre a transação (o now() de Y fica
 * parado ANTES de `instante`) e espera a trava; o relógio do banco passa de `instante` (conferido por consulta); X confirma.
 * Assim, conta pelo início da transação (now()) e conta pelo instante corrente dão respostas opostas, de forma determinística.
 */
async function depoisDaEspera<R>(x: Client, y: Client, f: Empresa, instante: string, trabalhoY: () => Promise<R>) {
  const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
  const pidY = (await y.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  await x.query("BEGIN");
  await provarTenant(executor(x), { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO" }, f.c.empresa);
  await y.query("BEGIN");
  assert.equal((await y.query<{ ok: boolean }>(`SELECT now() < $1::timestamptz AS ok`, [instante])).rows[0].ok, true, "o now() de Y fica antes do instante");
  const resultado = trabalhoY().then((v) => ({ v, erro: null as Erro | null }), (e: Erro) => ({ v: null, erro: e }));
  await esperarTrava(pidY);
  await esperarRelogioPassar(x, instante);
  await x.query("COMMIT");
  const r = await resultado;
  await y.query("ROLLBACK");
  return r;
}

test("R1 P2-7: a validade da NOVA publicação vence durante a espera da trava; confere pelo relógio atual", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = servico();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const r = await preparar(f, {}, x);
    await x.query("COMMIT");
    const instante = new Date(Date.now() + 1_000).toISOString();
    const { erro } = await depoisDaEspera(x, y, f, instante, async () => s.publicarProposta(executor(y),
      await provarTenant(executor(y), { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO" }, f.c.empresa), r.propostaId,
      publicacao(f, null, { validaAte: instante }), ctx()));
    assert.equal(erro?.code, "VALIDADE_NO_PASSADO", `${erro?.code} ${erro?.message}`);
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [r.propostaId], x), 0);
  });
});

test("R2 P2-3: preparar e salvar rascunho conferem a validade pelo instante corrente, depois da espera da trava", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = servico();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const r = await preparar(f, {}, x);
    await x.query("COMMIT");
    const equipe = { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO" };
    const contar = () => n(`SELECT count(*)::int AS n FROM propostas_fechamento WHERE empresa_id = $1::uuid`, [f.c.empresa], x);
    const antes = await contar();

    const i1 = new Date(Date.now() + 1_000).toISOString();
    const p = await depoisDaEspera(x, y, f, i1, async () => s.prepararProposta(executor(y), await provarTenant(executor(y), equipe, f.c.empresa),
      entrada(f, { validaAte: i1 }), ctx()));
    assert.equal(p.erro?.code, "VALIDADE_NO_PASSADO", `preparar: ${p.erro?.code} ${p.erro?.message}`);
    assert.equal(await contar(), antes);

    const i2 = new Date(Date.now() + 1_000).toISOString();
    const sv = await depoisDaEspera(x, y, f, i2, async () => s.salvarRascunho(executor(y), await provarTenant(executor(y), equipe, f.c.empresa),
      r.propostaId, entrada(f, { validaAte: i2, convidados: 33 }), ctx()));
    assert.equal(sv.erro?.code, "VALIDADE_NO_PASSADO", `salvar: ${sv.erro?.code} ${sv.erro?.message}`);
    assert.equal((await x.query(`SELECT (conteudo->'convidados'->>'reais')::int AS c FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [r.propostaId])).rows[0].c, 30);
  });
});

test("R2 P2-2: proposta que vence durante a espera da trava aparece EXPIRADA nas duas listagens (instante do comando)", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = servico();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const instante = new Date(Date.now() + 2_000).toISOString();
    const pub = await emitida(f, { validaAte: instante }, x);
    await x.query("COMMIT");
    const equipe = { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO" };
    const filtros = (situacao: string | null) => ({ situacao, unidadeId: null, data: null, busca: null, limite: 50 });
    const { v, erro } = await depoisDaEspera(x, y, f, instante, async () => {
      const t = await provarTenant(executor(y), equipe, f.c.empresa);
      return {
        todas: await s.listarPropostas(executor(y), t, filtros(null)),
        expiradas: await s.listarPropostas(executor(y), t, filtros("EXPIRADA")),
        emitidas: await s.listarPropostas(executor(y), t, filtros("EMITIDA")),
        daData: await s.propostasDaData(executor(y), t, { data: DATA, unidadeId: null }),
      };
    });
    assert.equal(erro, null, `${erro?.code} ${erro?.message}`);
    const ids = (l: Array<{ id: string }>) => l.map((i) => i.id);
    assert.equal(v!.todas.find((i) => i.id === pub.propostaId)?.situacao, "EXPIRADA");
    assert.deepEqual(ids(v!.expiradas), [pub.propostaId]);
    assert.deepEqual(ids(v!.emitidas), []);
    // Etapa 3 r2 (Astra r1 P2): a vencida aparece na Agenda como EXPIRADA, para a revisão com nova validade.
    assert.deepEqual(v!.daData.map((i) => [i.id, i.situacao]), [[pub.propostaId, "EXPIRADA"]], "vencida aparece na data como EXPIRADA");
  });
});

test("Etapa 3 r2: criação idempotente pela chave de intenção (auditoria, sem migration)", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = servico();
    const f = await montar();
    const base = entrada(f);
    const chave = `nova-${randomUUID()}`;
    const contar = () => n(`SELECT count(*)::int AS n FROM propostas_fechamento WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const r1 = await s.prepararProposta(executor(a), T(f.equipe), { ...base, chaveIntencao: chave }, ctx());
    assert.equal(r1.repetida, undefined);
    // Resposta perdida: a repetição com a mesma chave e a mesma entrada devolve a MESMA proposta, sem gravar nada.
    const r2 = await s.prepararProposta(executor(a), T(f.equipe), { ...base, chaveIntencao: chave }, ctx());
    assert.equal(r2.propostaId, r1.propostaId);
    assert.equal(r2.versaoId, r1.versaoId);
    assert.equal(r2.repetida, true);
    assert.equal(await contar(), 1);
    assert.equal(await n(`SELECT count(*)::int AS n FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_PREPARADA'`, [r1.propostaId]), 1, "uma auditoria só");
    // A auditoria guarda o hash da chave e do pedido, nunca a chave em claro.
    const aud = (await a.query<{ d: Record<string, unknown>; t: string }>(
      `SELECT dados_depois AS d, dados_depois::text AS t FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_PREPARADA'`, [r1.propostaId])).rows[0];
    assert.equal(aud.d.chaveIntencao, sha(chave));
    assert.match(String(aud.d.resumoPedido), /^[0-9a-f]{64}$/);
    assert.equal(aud.t.includes(chave), false);
    // Mesma chave com outra entrada: 409, nunca outra proposta.
    await recusa(() => s.prepararProposta(executor(a), T(f.equipe), { ...base, nomeReferencia: "Outra festa", chaveIntencao: chave }, ctx()), "INTENCAO_JA_USADA");
    assert.equal(await contar(), 1);
    // Depois de salvar por cima, a repetição devolve o estado ATUAL da mesma proposta.
    await s.salvarRascunho(executor(a), T(f.equipe), r1.propostaId, { ...base, nomeReferencia: "Festa da Lia (editada)" }, ctx());
    const r3 = await s.prepararProposta(executor(a), T(f.equipe), { ...base, chaveIntencao: chave }, ctx());
    assert.equal(r3.propostaId, r1.propostaId);
    assert.equal(r3.situacao, "RASCUNHO");
    assert.equal(await contar(), 1);
    // A chave vale por autor: outro usuário com a mesma chave cria a própria proposta; sem chave, cada pedido cria uma.
    const outro = await s.prepararProposta(executor(a), T(f.gestao), { ...base, chaveIntencao: chave }, ctx());
    assert.notEqual(outro.propostaId, r1.propostaId);
    await s.prepararProposta(executor(a), T(f.equipe), base, ctx());
    await s.prepararProposta(executor(a), T(f.equipe), base, ctx());
    assert.equal(await contar(), 4);
    // Chave fora do formato: recusada pelo esquema.
    await a.query("SAVEPOINT chave");
    await assert.rejects(s.prepararProposta(executor(a), T(f.equipe), { ...base, chaveIntencao: "curta" }, ctx()));
    await a.query("ROLLBACK TO SAVEPOINT chave");
  });
});

test("Etapa 3 r2: lista paginada por (criado_em, id) com 'apos', sem repetir nem pular, mantendo os filtros", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = servico();
    const f = await montar();
    const criadas: string[] = [];
    for (let i = 0; i < 7; i += 1) criadas.push((await preparar(f, { nomeReferencia: `Festa ${i}` })).propostaId);
    const filtros = (extra: Record<string, unknown> = {}) => ({ situacao: null, unidadeId: null, data: null, busca: null, limite: 3, ...extra });
    const paginar = async (extra: Record<string, unknown> = {}) => {
      const vistos: string[][] = [];
      let apos: string | null = null;
      for (;;) {
        const pagina: string[] = (await s.listarPropostas(executor(a), T(f.equipe), filtros({ ...extra, apos }))).map((x) => x.id);
        vistos.push(pagina);
        if (pagina.length < 3) return vistos;
        apos = pagina[pagina.length - 1];
      }
    };
    // Mesma transação: criado_em empatado; o desempate é o id (DESC).
    const empatadas = await paginar();
    assert.deepEqual(empatadas.map((p) => p.length), [3, 3, 1]);
    assert.deepEqual(empatadas.flat(), [...criadas].sort().reverse(), "ordem estável, sem repetir nem pular");
    // Filtros preservados na continuação (busca e situação).
    assert.deepEqual((await paginar({ busca: "Festa 1" })).flat(), [criadas[1]]);
    const emitida = await s.publicarProposta(executor(a), T(f.gestao), criadas[3], publicacao(f, null, { nomeReferencia: "Festa 3" }), ctx());
    assert.equal(emitida.propostaId, criadas[3]);
    assert.deepEqual((await paginar({ situacao: "RASCUNHO" })).flat(), [...criadas].sort().reverse().filter((x) => x !== criadas[3]));
    // "apos" de outra empresa ou inexistente não vaza nada.
    const B = await montar();
    const deB = (await preparar(B)).propostaId;
    assert.deepEqual(await s.listarPropostas(executor(a), T(f.equipe), filtros({ apos: deB })), []);
    await a.query("SAVEPOINT apos");
    await assert.rejects(s.listarPropostas(executor(a), T(f.equipe), filtros({ apos: "nao-e-uuid" })));
    await a.query("ROLLBACK TO SAVEPOINT apos");
  });
});

test("Etapa 3 r2: paginação com instantes de criação diferentes (cada proposta na própria transação): mais recente primeiro", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x) => {
    const s = servico();
    await x.query("BEGIN");
    const f = await montar(x);
    await x.query("COMMIT");
    // criado_em é imutável (gatilho da 151) e vem do instante da transação: uma transação por proposta.
    const criadas: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      await x.query("BEGIN");
      criadas.push((await preparar(f, { nomeReferencia: `Festa ${i}` }, x)).propostaId);
      await x.query("COMMIT");
    }
    const instantes = (await x.query<{ id: string }>(`SELECT id::text AS id FROM propostas_fechamento WHERE empresa_id = $1::uuid ORDER BY criado_em DESC`, [f.c.empresa])).rows.map((l) => l.id);
    assert.deepEqual(instantes, [...criadas].reverse(), "instantes distintos e crescentes");
    const vistos: string[] = [];
    let apos: string | null = null;
    for (let pagina = 0; pagina < 5; pagina += 1) {
      const lote: string[] = (await s.listarPropostas(executor(x), T(f.equipe), { situacao: null, unidadeId: null, data: null, busca: null, limite: 2, apos })).map((p) => p.id);
      vistos.push(...lote);
      if (lote.length < 2) break;
      apos = lote[lote.length - 1];
    }
    assert.deepEqual(vistos, [...criadas].reverse(), "mais recente primeiro, sem repetir nem pular");
    // Proposta criada DEPOIS do início da leitura não entra no meio da continuação (fica no topo, para a próxima leitura).
    const primeira = (await s.listarPropostas(executor(x), T(f.equipe), { situacao: null, unidadeId: null, data: null, busca: null, limite: 2, apos: null })).map((p) => p.id);
    await x.query("BEGIN");
    const nova = (await preparar(f, { nomeReferencia: "Festa nova" }, x)).propostaId;
    await x.query("COMMIT");
    const seguinte = (await s.listarPropostas(executor(x), T(f.equipe), { situacao: null, unidadeId: null, data: null, busca: null, limite: 2, apos: primeira[1] })).map((p) => p.id);
    assert.deepEqual(seguinte, [criadas[2], criadas[1]]);
    assert.equal(seguinte.includes(nova), false);
  });
});

/** Retrato do que as gravações tocam (proposta, versões, filhos e auditoria), para provar que um 409 não gravou nada. */
async function retrato(pid: string) {
  const q = async (sql: string) => (await a.query(sql, [pid])).rows;
  return {
    proposta: await q(`SELECT situacao, versao_vigente_id::text AS v, nome_referencia, token_hash, token_emitido_em::text AS t, cancelado_em::text AS c
      FROM propostas_fechamento WHERE id = $1::uuid`),
    versoes: await q(`SELECT id::text AS id, numero, publicada, versao_base_id::text AS b, conteudo::text AS conteudo, valida_ate::text AS va, motivo_interno,
      conteudo_hash, chave_publicacao FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid ORDER BY numero`),
    filhos: await q(`SELECT (SELECT count(*)::int FROM proposta_fechamento_versao_adicionais WHERE proposta_id = $1::uuid) AS ad,
      (SELECT count(*)::int FROM proposta_fechamento_versao_buffet WHERE proposta_id = $1::uuid) AS bu`),
    auditoria: await q(`SELECT count(*)::int AS n FROM auditoria WHERE entidade_id = $1::uuid`),
  };
}
/** Recusa SEM desfazer (sem SAVEPOINT): o retrato tirado depois mostra o que a chamada teria gravado antes de recusar. */
async function recusaSemDesfazer(p: () => Promise<unknown>, codigo: string): Promise<Erro & { details?: unknown }> {
  let erro: (Erro & { details?: unknown }) | null = null;
  try { await p(); } catch (e) { erro = e as Erro; }
  assert.ok(erro, `${codigo}: passou`);
  assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
  return erro;
}

test("Etapa 3 r4: estadoEsperado nas cinco gravações: ausente = 400 (ZodError); situação, vigente, marca ou geração do link diferente = 409 sem gravar; certo = grava", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servicoBruto();
    const sw = servico();
    // Proposta com rascunho (marca não nula): RASCUNHO recém-preparada, ou EMITIDA com o rascunho da próxima versão.
    const comRascunhoEmitida = async () => {
      const p = await emitida(f);
      await sw.salvarRascunho(executor(a), T(f.equipe), p.propostaId, entrada(f, { convidados: 34 }), ctx());
      return p.propostaId;
    };
    const casos: Array<{ nome: string; montar: () => Promise<string>; chamar: (pid: string, estado?: unknown) => Promise<unknown> }> = [
      { nome: "PUT", montar: comRascunhoEmitida,
        chamar: (pid, e) => s.salvarRascunho(executor(a), T(f.equipe), pid, e === undefined ? entrada(f, { convidados: 35 }) : { ...entrada(f, { convidados: 35 }), estadoEsperado: e }, ctx()) },
      { nome: "publicar", montar: async () => (await preparar(f)).propostaId,
        chamar: (pid, e) => s.publicarProposta(executor(a), T(f.gestao), pid, e === undefined ? { ...entrada(f), chavePublicacao: `pub-${randomUUID()}` } : pubE(f, e), ctx()) },
      { nome: "revisar", montar: comRascunhoEmitida,
        chamar: (pid, e) => s.publicarRevisao(executor(a), T(f.gestao), pid, e === undefined ? { ...entrada(f, { convidados: 36 }), chavePublicacao: `pub-${randomUUID()}` } : pubE(f, e, { convidados: 36 }), ctx()) },
      { nome: "novo link", montar: comRascunhoEmitida,
        chamar: (pid, e) => s.gerarNovoLink(executor(a), T(f.gestao), pid, e === undefined ? {} : { estadoEsperado: e }, ctx()) },
      { nome: "cancelar", montar: comRascunhoEmitida,
        chamar: (pid, e) => s.cancelarProposta(executor(a), T(f.gestao), pid, e === undefined ? { motivo: "Cliente desistiu" } : { motivo: "Cliente desistiu", estadoEsperado: e }, ctx()) },
    ];
    for (const caso of casos) {
      const pid = await caso.montar();
      const estado = (await s.estadoDaProposta(executor(a), f.c.empresa, pid))!;
      assert.match(String(estado.marcaRascunho), /^[0-9a-f]{64}$/, `${caso.nome}: há rascunho`);
      const antes = await retrato(pid);
      // Ausente: ZodError (a rota responde 400 DADOS_INVALIDOS), antes de qualquer leitura.
      await assert.rejects(caso.chamar(pid), (e: { name?: string }) => e.name === "ZodError", `${caso.nome}: ausente`);
      assert.deepEqual(await retrato(pid), antes, `${caso.nome}: ausente não grava`);
      const outraSituacao = estado.situacao === "RASCUNHO" ? "EMITIDA" : "RASCUNHO";
      for (const [campo, errado] of [["situacao", outraSituacao], ["versaoVigenteId", randomUUID()], ["versaoVigenteId", estado.versaoVigenteId ? null : randomUUID()],
        ["marcaRascunho", "0".repeat(64)], ["marcaRascunho", null],
        // r5 (Astra r4 P1): a geração do link também conta.
        ["geracaoLink", "0".repeat(64)], ["geracaoLink", estado.geracaoLink ? null : "f".repeat(64)]] as const) {
        const erro = await recusaSemDesfazer(() => caso.chamar(pid, { ...estado, [campo]: errado }), "PROPOSTA_ALTERADA");
        assert.equal(erro.httpStatus ?? erro.status, 409);
        assert.deepEqual(Object.keys(erro.details as object).sort(), ["numeroVigente", "situacao"], `${caso.nome}/${campo}: detalhes resumidos`);
        assert.equal((erro.details as { situacao: string }).situacao, estado.situacao);
        assert.deepEqual(await retrato(pid), antes, `${caso.nome}/${campo}=${String(errado)}: nada gravado`);
      }
      // Estado certo: grava e devolve o estado novo, igual ao que o GET passa a mostrar.
      const r = await caso.chamar(pid, estado) as { estado: unknown };
      assert.notDeepEqual(await retrato(pid), antes, `${caso.nome}: certo grava`);
      assert.deepEqual(r.estado, await s.estadoDaProposta(executor(a), f.c.empresa, pid), `${caso.nome}: estado devolvido`);
      assert.deepEqual((await s.obterProposta(executor(a), T(f.equipe), pid)).estado, r.estado, `${caso.nome}: GET devolve o mesmo estado`);
    }
  });
});

test("Etapa 3 r5 (Astra r4 P1): a geração do link entra no estado esperado; duas rotações a partir da mesma leitura: a segunda recebe 409 e o primeiro link continua valendo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servicoBruto();
    // RASCUNHO: sem link, geração null explícito.
    const r = await preparar(f);
    assert.equal(r.estado.geracaoLink, null, "rascunho sem link");
    // Publicar emite o primeiro link: a geração passa a existir (opaca, 64 hex, sem relação com o token).
    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, pubE(f, r.estado), ctx());
    assert.match(String(pub.estado.geracaoLink), /^[0-9a-f]{64}$/);
    assert.notEqual(pub.estado.geracaoLink, sha(pub.token!), "a geração não é o hash do token");
    assert.notEqual(pub.estado.geracaoLink, pub.token);
    // Duas telas leram o mesmo estado (o da publicação). A primeira gera um link novo: a geração muda.
    const leitura = (await s.estadoDaProposta(executor(a), f.c.empresa, r.propostaId))!;
    assert.deepEqual(leitura, pub.estado);
    const l1 = await s.gerarNovoLink(executor(a), T(f.gestao), r.propostaId, { estadoEsperado: leitura }, ctx());
    assert.notEqual(l1.estado!.geracaoLink, leitura.geracaoLink, "a rotação muda a geração");
    assert.equal(l1.estado!.situacao, leitura.situacao);
    assert.equal(l1.estado!.versaoVigenteId, leitura.versaoVigenteId);
    assert.equal(l1.estado!.marcaRascunho, leitura.marcaRascunho);
    // A segunda, com a mesma leitura (só a geração difere): 409, nada gravado, e o link da primeira continua o vigente.
    const antes = await retrato(r.propostaId);
    const erro = await recusaSemDesfazer(() => s.gerarNovoLink(executor(a), T(f.gestao), r.propostaId, { estadoEsperado: leitura }, ctx()), "PROPOSTA_ALTERADA");
    assert.equal(erro.httpStatus ?? erro.status, 409);
    assert.deepEqual(erro.details, { situacao: "EMITIDA", numeroVigente: 1 });
    assert.deepEqual(await retrato(r.propostaId), antes, "a segunda rotação não gravou");
    assert.equal((await situacao(r.propostaId)).token_hash, sha(l1.token!), "o primeiro link novo continua abrindo a proposta");
    // Quem não viu a rotação também não publica revisão, não salva rascunho e não cancela com a leitura antiga.
    await recusaSemDesfazer(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, pubE(f, leitura, { convidados: 41 }), ctx()), "PROPOSTA_ALTERADA");
    await recusaSemDesfazer(() => s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, { ...entrada(f, { convidados: 41 }), estadoEsperado: leitura }, ctx()), "PROPOSTA_ALTERADA");
    await recusaSemDesfazer(() => s.cancelarProposta(executor(a), T(f.gestao), r.propostaId, { motivo: "Cliente desistiu", estadoEsperado: leitura }, ctx()), "PROPOSTA_ALTERADA");
    assert.deepEqual(await retrato(r.propostaId), antes, "nenhuma das três gravou");
    // Com a leitura nova, a revisão grava e não troca o link (a geração continua a mesma).
    const rev = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, pubE(f, l1.estado!, { convidados: 41 }), ctx());
    assert.equal(rev.estado.geracaoLink, l1.estado!.geracaoLink, "revisão não troca o link");
    assert.equal((await situacao(r.propostaId)).token_hash, sha(l1.token!));
    // O GET devolve a mesma geração; outra proposta tem geração diferente mesmo emitida no mesmo instante da transação.
    assert.equal((await s.obterProposta(executor(a), T(f.equipe), r.propostaId)).estado?.geracaoLink, rev.estado.geracaoLink);
    const outra = await emitida(f);
    assert.notEqual(outra.estado.geracaoLink, pub.estado.geracaoLink, "a geração inclui o id da proposta");
  });
});

test("Etapa 3 r4: casos nomeados (cancelar depois de outra aba publicar, Beto e Ana, rascunho antigo, repetições idempotentes)", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servicoBruto();

    // 1. A tela da Gestão abriu o RASCUNHO; outra aba publica; a primeira cancela: 409, a proposta segue EMITIDA, link válido.
    const r = await preparar(f);
    const telaRascunho = r.estado;
    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, pubE(f, telaRascunho), ctx());
    const erroCancelar = await recusaSemDesfazer(() => s.cancelarProposta(executor(a), T(f.gestao), r.propostaId,
      { motivo: "Cliente desistiu", estadoEsperado: telaRascunho }, ctx()), "PROPOSTA_ALTERADA");
    assert.deepEqual(erroCancelar.details, { situacao: "EMITIDA", numeroVigente: 1 });
    const depois = (await a.query(`SELECT situacao, token_hash, cancelado_em FROM propostas_fechamento WHERE id = $1::uuid`, [r.propostaId])).rows[0];
    assert.deepEqual(depois, { situacao: "EMITIDA", token_hash: sha(pub.token!), cancelado_em: null }, "continua EMITIDA com o mesmo link");
    // Equipe também não cancela a partir da tela velha (antes: só o papel barrava).
    await recusaSemDesfazer(() => s.cancelarProposta(executor(a), T(f.equipe), r.propostaId,
      { motivo: "Cliente desistiu", estadoEsperado: telaRascunho }, ctx()), "PROPOSTA_ALTERADA");

    // 2. Ana e Beto abrem a emitida (sem rascunho). Beto salva um rascunho; Ana publica com a marca antiga (null): 409; o
    //    rascunho de Beto fica intacto (mesmo estado, mesmo conteúdo).
    const telaAnaEBeto = pub.estado;
    const beto = await s.salvarRascunho(executor(a), T(f.equipe), r.propostaId, { ...entrada(f, { convidados: 50 }), estadoEsperado: telaAnaEBeto }, ctx());
    const conteudoBeto = (await a.query(`SELECT conteudo::text AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [beto.versaoId])).rows[0].c;
    await recusaSemDesfazer(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, pubE(f, telaAnaEBeto, { convidados: 44 }), ctx()), "PROPOSTA_ALTERADA");
    assert.deepEqual(await s.estadoDaProposta(executor(a), f.c.empresa, r.propostaId), beto.estado);
    assert.equal((await a.query(`SELECT conteudo::text AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid AND NOT publicada`, [beto.versaoId])).rows[0].c, conteudoBeto);
    // Ana também não salva por cima do rascunho de Beto.
    await recusaSemDesfazer(() => s.salvarRascunho(executor(a), T(f.gestao), r.propostaId, { ...entrada(f, { convidados: 44 }), estadoEsperado: telaAnaEBeto }, ctx()), "PROPOSTA_ALTERADA");
    assert.deepEqual(await s.estadoDaProposta(executor(a), f.c.empresa, r.propostaId), beto.estado);

    // 3. Rascunho antigo com base diferente da vigente (como o fluxo da etapa 2 podia deixar): a marca o cobre (a tela que o
    //    viu publica), e a versão publicada fica com base = vigente.
    await a.query(`UPDATE proposta_fechamento_versoes SET versao_base_id = NULL WHERE id = $1::uuid AND NOT publicada`, [beto.versaoId]);
    await recusaSemDesfazer(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, pubE(f, beto.estado, { convidados: 51 }), ctx()), "PROPOSTA_ALTERADA");
    const atual = (await s.estadoDaProposta(executor(a), f.c.empresa, r.propostaId))!;
    const corpo = pubE(f, atual, { convidados: 51 });
    const v2 = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    assert.equal((await a.query(`SELECT versao_base_id::text AS b FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [v2.versaoId])).rows[0].b, pub.versaoId);

    // 4. Repetições idempotentes continuam ANTES da conferência: o mesmo corpo (com o estado de antes) devolve a mesma versão.
    const repetida = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, corpo, ctx());
    assert.deepEqual({ repetida: repetida.repetida, versaoId: repetida.versaoId, estado: repetida.estado }, { repetida: true, versaoId: v2.versaoId, estado: v2.estado });
    // Mesma chave com o estado diferente = outro pedido: 409 de chave reutilizada, nada gravado.
    await recusaSemDesfazer(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, { ...corpo, estadoEsperado: { ...atual, marcaRascunho: null } }, ctx()),
      "CHAVE_PUBLICACAO_REUTILIZADA");
    // Criação com a mesma chave de intenção: devolve o estado ATUAL e a marca da criação; a tela compara os dois.
    const chave = `nova-${randomUUID()}`;
    const baseCriacao = entrada(f);
    const c1 = await s.prepararProposta(executor(a), T(f.equipe), { ...baseCriacao, chaveIntencao: chave }, ctx());
    const c2 = await s.prepararProposta(executor(a), T(f.equipe), { ...baseCriacao, chaveIntencao: chave }, ctx());
    assert.deepEqual({ repetida: c2.repetida, estado: c2.estado, marca: c2.marcaCriacao }, { repetida: true, estado: c1.estado, marca: c1.estado.marcaRascunho });
    await s.publicarProposta(executor(a), T(f.gestao), c1.propostaId, pubE(f, c1.estado, { convidados: 60 }), ctx());
    const c3 = await s.prepararProposta(executor(a), T(f.equipe), { ...baseCriacao, chaveIntencao: chave }, ctx());
    assert.equal(c3.estado.situacao, "EMITIDA", "a repetição mostra que outra aba publicou");
    assert.equal(c3.marcaCriacao, c1.marcaCriacao);
    assert.notEqual(c3.estado.marcaRascunho, c3.marcaCriacao);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// r3 (Astra r2 P1): a gravação fica presa às condições RESOLVIDAS que a Gestão conferiu na prévia.

/**
 * r3: o preço do adicional muda na tabela (o gatilho 030 protege o preço já usado; a prova força a mudança como réplica,
 * só nesta transação, que é desfeita no fim do cenário).
 */
async function mudarPrecoAdicional(valor: number, onde: string, args: unknown[]) {
  await a.query("SET LOCAL session_replication_role = replica");
  await a.query(`UPDATE precos_adicional SET valor = ${valor} WHERE ${onde}`, args);
  await a.query("SET LOCAL session_replication_role = origin");
}
/**
 * r3 (Astra r2 P1): recusa conferida DENTRO da transação, antes de desfazer: `verificar` roda com o que o serviço deixou
 * no banco no instante da recusa (prova que nada foi gravado antes do erro, não só depois do ROLLBACK).
 */
async function recusaVendo(p: () => Promise<unknown>, codigo: string, verificar: () => Promise<void>, db: Client = a) {
  await db.query("SAVEPOINT recusa_vendo");
  type ErroVisto = Erro & { detalhes?: Record<string, unknown>; details?: Record<string, unknown> };
  let erro = null as ErroVisto | null;
  try { await p(); } catch (e) { erro = e as ErroVisto; }
  try {
    assert.ok(erro, `${codigo}: passou`);
    assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
    await verificar();
  } finally { await db.query("ROLLBACK TO SAVEPOINT recusa_vendo"); }
  return erro!;
}
type PreviaDoErro = { horario: { situacao: string }; assinaturaCondicoes: string;
  conteudo: { pagamento: { descontoPercentual: number }; composicao: { totalCentavos: number; valorContratoCentavos: number; descontoPercentual: number };
    adicionais: Array<{ valorUnitarioCentavos: number; valorTotalCentavos: number }>; salao: { id: string; nome: string } | null } };
const previaDoErro = (e: { detalhes?: Record<string, unknown>; details?: Record<string, unknown> }) =>
  ((e.detalhes ?? e.details ?? {}) as { previa: PreviaDoErro }).previa;

test("r3 P1: publicar e revisar — regra de pagamento e preço do adicional mudam entre a prévia e o POST: 409 CONDICOES_MUDARAM com a prévia nova, nada gravado; com a assinatura atual, grava; a repetição pela chave vem antes", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const s = servicoBruto();
    const r = await preparar(f);
    const versoesPublicadas = (pid: string) => n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND publicada`, [pid]);

    // ---- publicarProposta
    const e1 = entrada(f);
    const p1 = await s.previaNoTenant(executor(a), T(f.gestao), e1);
    assert.equal(p1.conteudo?.pagamento.descontoPercentual, 10);
    assert.match(String(p1.assinaturaCondicoes), /^[0-9a-f]{64}$/);
    assert.equal((await s.previaNoTenant(executor(a), T(f.gestao), entrada(f))).assinaturaCondicoes, p1.assinaturaCondicoes, "assinatura determinística (validade fora)");
    const corpo1 = { ...e1, chavePublicacao: `pub-${randomUUID()}`, estadoEsperado: r.estado };
    // A regra da empresa passa de 10% para 5% depois da prévia.
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 5 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const nada = async () => {
      const sit = await situacao(r.propostaId);
      assert.deepEqual([sit.situacao, sit.token_hash, sit.versao_vigente_id], ["RASCUNHO", null, null], "nada publicado no instante da recusa");
      assert.equal(await versoesPublicadas(r.propostaId), 0);
    };
    const m1 = previaDoErro(await recusaVendo(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo1, assinaturaCondicoes: p1.assinaturaCondicoes }, ctx()),
      "CONDICOES_MUDARAM", nada));
    assert.equal(m1.horario.situacao, "LIVRE");
    assert.equal(m1.conteudo.pagamento.descontoPercentual, 5, "a prévia nova traz o percentual novo");
    assert.notEqual(m1.conteudo.composicao.valorContratoCentavos, p1.conteudo?.composicao.valorContratoCentavos);
    assert.notEqual(m1.assinaturaCondicoes, p1.assinaturaCondicoes);
    // O preço do adicional muda depois da prévia nova: a assinatura da prévia nova também não vale mais.
    await mudarPrecoAdicional(40, `adicional_id = $1::uuid`, [f.adicional]);
    const m2 = previaDoErro(await recusaVendo(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo1, assinaturaCondicoes: m1.assinaturaCondicoes }, ctx()),
      "CONDICOES_MUDARAM", nada));
    assert.equal(m2.conteudo.adicionais[0].valorUnitarioCentavos, 4_000, "preço novo do adicional na prévia nova");
    assert.notEqual(m2.assinaturaCondicoes, m1.assinaturaCondicoes);
    // Com a assinatura atual (a que a tela mostrou no 409), grava o que foi mostrado.
    const pub = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo1, assinaturaCondicoes: m2.assinaturaCondicoes }, ctx());
    const v1 = (await a.query<{ c: { composicao: unknown; pagamento: { descontoPercentual: number } } }>(`SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pub.versaoId])).rows[0].c;
    assert.deepEqual(v1.composicao, m2.conteudo.composicao, "grava a composição que a Gestão conferiu");
    assert.equal(v1.pagamento.descontoPercentual, 5);
    // Repetição idempotente pela chave: vem antes da assinatura (mesmo com a assinatura antiga).
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 7 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const repetida = await s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...corpo1, assinaturaCondicoes: p1.assinaturaCondicoes }, ctx());
    assert.equal(repetida.repetida, true);
    assert.equal(repetida.versaoId, pub.versaoId);
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 10 WHERE empresa_id = $1::uuid`, [f.c.empresa]);

    // ---- publicarRevisao
    const estado = (await s.estadoDaProposta(executor(a), f.c.empresa, r.propostaId))!;
    const e2 = entrada(f, { convidados: 40, minimoFaturavel: 40 });
    const p2 = await s.previaNoTenant(executor(a), T(f.gestao), e2);
    const corpo2 = { ...e2, chavePublicacao: `pub-${randomUUID()}`, estadoEsperado: estado };
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 5 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const intacta = async () => {
      const sit = await situacao(r.propostaId);
      assert.equal(sit.versao_vigente_id, pub.versaoId, "a vigente não mudou no instante da recusa");
      assert.equal(await versoesPublicadas(r.propostaId), 1);
    };
    const m3 = previaDoErro(await recusaVendo(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, { ...corpo2, assinaturaCondicoes: p2.assinaturaCondicoes }, ctx()),
      "CONDICOES_MUDARAM", intacta));
    assert.equal(m3.conteudo.pagamento.descontoPercentual, 5);
    await mudarPrecoAdicional(45, `adicional_id = $1::uuid`, [f.adicional]);
    const m4 = previaDoErro(await recusaVendo(() => s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, { ...corpo2, assinaturaCondicoes: m3.assinaturaCondicoes }, ctx()),
      "CONDICOES_MUDARAM", intacta));
    assert.equal(m4.conteudo.adicionais[0].valorUnitarioCentavos, 4_500);
    const rev = await s.publicarRevisao(executor(a), T(f.gestao), r.propostaId, { ...corpo2, assinaturaCondicoes: m4.assinaturaCondicoes }, ctx());
    const v2 = (await a.query<{ c: { composicao: unknown } }>(`SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [rev.versaoId])).rows[0].c;
    assert.deepEqual(v2.composicao, m4.conteudo.composicao);
    assert.equal((await situacao(r.propostaId)).versao_vigente_id, rev.versaoId);
  });
});

test("D-BX-5: a condição do Pix é conferida até o prazo de quitação da empresa; a prévia avisa quando o prazo já passou", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!(await a.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_pix_prazo_quitacao') IS NOT NULL AS ok")).rows[0].ok) return t.skip("modelo sem a 176");
  await emTx(async () => {
    const f = await montar();
    const s = servico();
    const prazo = (dias: number) => a.query(`INSERT INTO empresa_pix_prazo_quitacao (empresa_id, dias, atualizado_por) VALUES ($1::uuid, $2, $3::uuid)
      ON CONFLICT (empresa_id) DO UPDATE SET dias = EXCLUDED.dias`, [f.c.empresa, dias, f.gestao.usuarioId]);
    const previa = (data: string, quantidadeParcelas: number | null, formaPagamento = "PIX_PARCELADO") => s.previaNoTenant(executor(a), T(f.equipe), entrada(f, { data, formaPagamento,
      condicaoPix: formaPagamento === "PIX_PARCELADO" ? { entradaCentavos: 50_000, parcelaCentavos: null, quantidadeParcelas } : null }));
    // Festa a 95 dias: 3 mensais até a festa (até 92 dias); com 30 dias de prazo, só 2 (até 62, limite 65).
    await prazo(0);
    const ate = await previa(dia(95), 3);
    assert.equal(ate.avisoPrazoPix, null);
    await prazo(30);
    assert.match((await recusa(() => previa(dia(95), 3), "CONDICAO_PIX_INVALIDA")).message ?? "", /prazo de quitação/);
    const dois = await previa(dia(95), 2);
    assert.doesNotMatch(JSON.stringify(dois.conteudo), /prazoQuitacao|avisoPrazo/i, "fora do conteúdo congelado");
    const vencido = await previa(dia(20), 1);
    assert.match(vencido.avisoPrazoPix ?? "", /já passou.*dia da festa/);
    assert.equal((await previa(dia(20), null, "PIX_AVISTA")).avisoPrazoPix, null, "Pix à vista não usa o prazo");
    // Um único vencimento (sem entrada) não vira proposta: o contrato PIX_PARCELADO recusaria o plano na assinatura.
    const unico = await recusa(() => s.previaNoTenant(executor(a), T(f.equipe), entrada(f, { data: dia(95), formaPagamento: "PIX_PARCELADO",
      condicaoPix: { entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: 1 } })), "CONDICAO_PIX_INVALIDA");
    assert.match(unico.message ?? "", /único vencimento.*Informe uma entrada/);
    // 409 CONDICOES_MUDARAM na publicação: a prévia nova leva o aviso do prazo, que não entra no conteúdo.
    const condicao = { data: dia(20), formaPagamento: "PIX_PARCELADO", condicaoPix: { entradaCentavos: 50_000, parcelaCentavos: null, quantidadeParcelas: 1 } };
    const r = await preparar(f, condicao);
    const mudou = await recusa(() => s.publicarProposta(executor(a), T(f.gestao), r.propostaId, { ...publicacao(f, null, condicao), assinaturaCondicoes: "0".repeat(64) }, ctx()), "CONDICOES_MUDARAM") as unknown as
      { details: { previa: { avisoPrazoPix: string | null; conteudo: unknown } } };
    assert.equal(mudou.details.previa.avisoPrazoPix, vencido.avisoPrazoPix);
    assert.doesNotMatch(JSON.stringify(mudou.details.previa.conteudo), /avisoPrazo/i);
  });
});
