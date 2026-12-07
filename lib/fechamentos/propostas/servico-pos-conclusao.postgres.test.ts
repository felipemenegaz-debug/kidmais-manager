import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { carregarComBanco, pedido, porSavepoint } from "../../marketing/harness-postgres.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, congelarEAssinarKidmais, cenario, cod, cpfValido, dia, executor, id, poolNaTransacao,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { idSalaoFixture } from "../../../scripts/guarda-salao-fixture-test-support.ts";

/**
 * Fechamento negociado por link, Etapa 5: revisão das condições DEPOIS da conclusão (servico-pos-conclusao.ts) no
 * PostgreSQL DESCARTÁVEL, modelo 151. Dados sintéticos; cada cenário numa transação desfeita (ROLLBACK), menos as corridas,
 * que rodam num banco EXCLUSIVO copiado do modelo 151 e apagado no fim (mesmo molde das Etapas 2 e 4).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_151 = "kidmais_v1_modelo_151";
let a: Client;

type Admin = typeof import("./servico-admin.ts");
type Publico = typeof import("./servico-publico.ts");
type Pos = typeof import("./servico-pos-conclusao.ts");
const admin = () => carregar<Admin>("lib/fechamentos/propostas/servico-admin.ts");
const publico = () => carregar<Publico>("lib/fechamentos/propostas/servico-publico.ts");
const pos = () => carregar<Pos>("lib/fechamentos/propostas/servico-pos-conclusao.ts");
const ctx = () => ({ requestId: randomUUID(), userAgent: "pg-151-pos" });
const ctxPublico = () => ({ requestId: randomUUID(), ip: null, userAgent: "pg-151-cliente" });
const validade = (dias = 7) => new Date(Date.now() + dias * 86_400_000).toISOString();
const DATA = dia(170);
const T = (t: unknown) => t as never;

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); }
}
type Erro = { code?: string; message?: string; httpStatus?: number; status?: number; details?: Record<string, unknown>; detalhes?: Record<string, unknown> };
async function recusa(p: () => Promise<unknown>, codigo: string, db: Client = a): Promise<Erro> {
  await db.query("SAVEPOINT recusa");
  let erro: Erro | null = null;
  try { await p(); } catch (e) { erro = e as Erro; }
  await db.query("ROLLBACK TO SAVEPOINT recusa");
  assert.ok(erro, `${codigo}: passou`);
  assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
  return erro;
}
const detalhes = (e: Erro) => (e.detalhes ?? e.details ?? {}) as Record<string, unknown>;
const n = async (sql: string, v: unknown[], db: Client = a) => Number((await db.query<{ n: number }>(sql, v)).rows[0].n);

/** Mesma empresa sintética das Etapas 2 e 4 (pacote COMPLETA, adicional, buffet com 2 itens, Pix à vista 10%, parcelado 3%). */
async function montar(db: Client = a, unidades = 0) {
  const c = await cenario(db, unidades);
  const e = c.empresa;
  const tabela = (await db.query<{ id: string }>(`SELECT id::text AS id FROM tabelas_preco WHERE empresa_id = $1::uuid AND publicada_em IS NULL`, [e])).rows[0].id;
  const catCodigo = cod();
  const catAdicional = await id(db, `INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria proposta') RETURNING id`, [catCodigo]);
  const adicionalCodigo = cod().toUpperCase();
  const adicional = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Pula-pula', $3, $4::uuid, 'PACOTE', 1) RETURNING id`,
    [e, adicionalCodigo, catCodigo, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25.50)`, [tabela, adicional]);
  await db.query(`INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade) VALUES ($1::uuid, $2::uuid, 'EXTRA')`, [c.pacote, adicional]);
  const categoria = await id(db, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados') RETURNING id`, [e, cod().toUpperCase()]);
  const coxinha = await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Empada') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await db.query(`INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max) VALUES ($1::uuid, $2::uuid, 'TODOS_ATIVOS', 0, 2)`, [c.pacote, categoria]);
  await db.query(`INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
     VALUES ($1::uuid, 10, 3, 'Cartão', false, 'Cenário sintético 151')`, [e]);
  const nativo = await catalogoNativo(db, c);
  const codigo = (await db.query<{ codigo: string }>(`SELECT codigo FROM empresas WHERE id = $1::uuid`, [e])).rows[0].codigo;
  return { c, nativo, codigo, gestao: nativo.representante, equipe: c.tenant, tabela, adicionalCodigo, categoria, coxinha };
}
type Empresa = Awaited<ReturnType<typeof montar>>;

const entrada = (f: Empresa, extra: Record<string, unknown> = {}) => ({
  nomeReferencia: "Festa da Lia", unidadeId: f.c.unidade, data: DATA, configuracaoId: f.nativo.turno, inicio: "10:00", fim: "22:00",
  ajusteMinutos: 0, pacote: "completa", convidados: 30, minimoFaturavel: 30,
  cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], formaPagamento: "PIX_AVISTA", validaAte: validade(),
  motivoInterno: "Motivo interno sigiloso", ...extra,
});
type Estado = Awaited<ReturnType<Admin["prepararProposta"]>>["estado"];
async function emitida(f: Empresa, extra: Record<string, unknown> = {}, db: Client = a) {
  const s = admin();
  const r = await s.prepararProposta(executor(db), T(f.equipe), entrada(f, extra), ctx());
  // r3 (Astra r2 P1): a Gestão confere a prévia e publica com a assinatura das condições.
  const previa = await s.previaNoTenant(executor(db), T(f.gestao), entrada(f, extra));
  const p = await s.publicarProposta(executor(db), T(f.gestao), r.propostaId,
    { ...entrada(f, extra), chavePublicacao: `pub-${randomUUID()}`, estadoEsperado: r.estado, assinaturaCondicoes: previa.assinaturaCondicoes }, ctx());
  return { ...p, token: p.token!, propostaId: r.propostaId };
}
type Vista = { versaoId: string; conteudoHash: string; pacoteComposicao: { buffet: Array<{ opcoes: Array<{ chave: string }> }> } };
const dadosCliente = (cpf = cpfValido()) => ({
  nomeCompleto: "Cliente Sintética da Silva", cpf, telefone: "11999998888", whatsapp: "11999998888", email: `${randomUUID()}@example.invalid`,
  cep: "01001000", logradouro: "Rua Sintética", numero: "1", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP",
});
const abrir = (f: Empresa, token: string, db: Client = a) =>
  publico().abrirProposta(executor(db), f.c.empresa, { token }) as Promise<Vista & { situacao: string; protocolo?: string }>;

/**
 * Proposta emitida e concluída pela cliente. `buffetAgora`: escolhe a primeira opção (Coxinha) na conclusão.
 * Devolve o fechamento, o estado da proposta (o que a tela reenvia) e o CPF da cliente.
 */
async function concluida(f: Empresa, opcoes: { extra?: Record<string, unknown>; buffetAgora?: boolean;
  antesDeConcluir?: (pub: Awaited<ReturnType<typeof emitida>>) => Promise<unknown> } = {}, db: Client = a) {
  const pub = await emitida(f, opcoes.extra ?? {}, db);
  if (opcoes.antesDeConcluir) await opcoes.antesDeConcluir(pub);
  const v = await abrir(f, pub.token, db);
  const cpf = cpfValido();
  const buffet = opcoes.buffetAgora ? { modo: "AGORA", escolhas: [v.pacoteComposicao.buffet[0].opcoes[0].chave] } : { modo: "DEPOIS" };
  const r = await publico().concluirProposta(executor(db), f.c.empresa, {
    token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chaveIntencao: `intencao-${randomUUID()}`,
    identidade: { tipo: "NOVO_CLIENTE" }, cliente: dadosCliente(cpf), aniversariante: { nome: "Lia", idade: 6 }, temaFesta: "Fundo do mar", buffet,
  }, ctxPublico()) as { protocolo: string };
  const fe = await fechamentoDa(pub.propostaId, db);
  const estado = (await admin().estadoDaProposta(executor(db), f.c.empresa, pub.propostaId))!;
  return { pub, fe, estado, cpf, protocolo: r.protocolo };
}
const fechamentoDa = async (propostaId: string, db: Client = a) => (await db.query<{ f: Record<string, unknown> }>(
  `SELECT to_jsonb(f) AS f FROM fechamentos f WHERE proposta_id = $1::uuid`, [propostaId])).rows[0]?.f;
const corpoRevisao = (f: Empresa, estado: Estado, extra: Record<string, unknown> = {}, chave = `rev-${randomUUID()}`) =>
  ({ ...entrada(f, extra), chavePublicacao: chave, estadoEsperado: estado });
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
async function revisar(f: Empresa, propostaId: string, corpo: unknown, tenant: unknown = f.gestao, db: Client = a) {
  const tx = executor(db);
  const assinado = await comAssinaturaDaPrevia(tx, corpo, (e) => pos().previaRevisaoConcluidaNoTenant(tx, T(tenant), propostaId, e));
  return pos().revisarPropostaConcluida(tx, T(tenant), propostaId, assinado, ctx());
}
const versoes = (propostaId: string, db: Client = a) => n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [propostaId], db);
const conteudoDa = async (versaoId: string, db: Client = a) => (await db.query<{ c: { composicao: { totalCentavos: number; valorContratoCentavos: number } } }>(
  `SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [versaoId])).rows[0].c;
const contratos = () => carregar<typeof import("../../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
async function gerar(f: Empresa, fechamentoId: string, db: Client = a) {
  return contratos().gerarContrato({ fechamentoId } as never, { usuarioId: f.c.usuario, origem: "SISTEMA", executor: executor(db) } as never) as unknown as Promise<{
    contrato: { id: string }; versao: { id: string; snapshot: { comercial: Record<string, unknown> } } }>;
}
async function modeloAtivo(f: Empresa, db: Client = a) {
  await db.query(`UPDATE modelos_contrato_empresa SET situacao = 'SUBSTITUIDO', substituido_em = now() WHERE empresa_id = $1::uuid AND situacao = 'ATIVO'`, [f.c.empresa]);
  const m = { titulo: "Contrato", contratada: { nome: "Buffet Sintético Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
    preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
    clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} ({{festa.pacote}}) para {{contratante.nome}}, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }] };
  await db.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [f.c.empresa, JSON.stringify(m), "1".repeat(64), f.c.usuario]);
}
async function aceite(f: Empresa, fe: Record<string, unknown>, db: Client = a, travar = false) {
  // Como o aceite da família: a configuração da agenda travada antes (exigência da 114 pelo gatilho da 131).
  if (travar) await travarConfiguracaoAgenda(executor(db), f.c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  await db.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
    VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '10:00') AT TIME ZONE 'America/Sao_Paulo', ($4::date + time '22:00') AT TIME ZONE 'America/Sao_Paulo', 25000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
  [f.c.empresa, fe.id, fe.cliente_id, fe.data_evento]);
}

// =====================================================================================================================

test("revisão permitida: valor, convidados, adicionais, data e forma; versão, vigente, fechamento, itens, fotografia NEGOCIADA, condição; 151 IMMEDIATE; link segue concluída; repetição idempotente; contrato com os valores novos", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const { pub, fe, estado, protocolo } = await concluida(f, { buffetAgora: true });
    assert.equal(fe.status, "AGUARDANDO_CONTRATO");
    const fotoAntes = String(fe.pacote_snapshot_vigente_id);
    const clienteAntes = await a.query(`SELECT to_jsonb(c) AS c FROM clientes c WHERE id = $1::uuid`, [fe.cliente_id]);
    const novaData = dia(172);
    const corpo = corpoRevisao(f, estado, { data: novaData, convidados: 35, minimoFaturavel: 35,
      cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 }, adicionais: [], formaPagamento: "PIX_PARCELADO" });
    const r = await revisar(f, pub.propostaId, corpo);
    assert.equal(r.repetida, false);
    assert.equal(r.situacao, "CONCLUIDA");
    assert.equal(r.fechamentoId, fe.id);
    assert.equal(r.buffet, "PRESERVADO", "Coxinha segue opção da versão nova");
    assert.equal(r.numero, 2);

    // Proposta: só a vigente mudou; a versão nova é publicada e a anterior continua.
    const p = (await a.query(`SELECT situacao, versao_vigente_id::text AS v, nome_referencia FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0];
    assert.deepEqual(p, { situacao: "CONCLUIDA", v: r.versaoId, nome_referencia: "Festa da Lia" });
    assert.equal(await versoes(pub.propostaId), 2);
    const conteudo = await conteudoDa(r.versaoId);

    // Fechamento: versão, data, horário, convidados, valores, condição e itens da versão nova; cliente e status iguais.
    const depois = (await fechamentoDa(pub.propostaId))!;
    assert.equal(depois.proposta_versao_id, r.versaoId);
    assert.equal(depois.status, "AGUARDANDO_CONTRATO");
    assert.equal(depois.base_preco, "NEGOCIADA");
    assert.equal(depois.cliente_id, fe.cliente_id);
    assert.equal(depois.data_evento, novaData);
    assert.equal(String(depois.horario_inicio).slice(0, 5), "10:00");
    assert.equal(String(depois.horario_fim).slice(0, 5), "22:00");
    assert.equal(Number(depois.convidados), 35);
    assert.equal(Math.round(Number(depois.valor_tabela) * 100), conteudo.composicao.totalCentavos);
    assert.equal(conteudo.composicao.totalCentavos, 35 * 12_000);
    assert.equal((depois.condicao_pagamento as { descontoPercentual: number }).descontoPercentual, 3);
    assert.equal(await n(`SELECT count(*)::int AS n FROM fechamento_adicionais WHERE fechamento_id = $1::uuid`, [fe.id]), 0);
    assert.equal(depois.buffet_status, fe.buffet_status, "buffet preservado");
    assert.deepEqual((await a.query(`SELECT to_jsonb(c) AS c FROM clientes c WHERE id = $1::uuid`, [fe.cliente_id])).rows, clienteAntes.rows, "cliente intacta");

    // Fotografia NEGOCIADA nova, apontando para a anterior, com o ator e o motivo.
    const foto = (await a.query(`SELECT id::text AS id, base_preco, snapshot_anterior_id::text AS anterior, ator_usuario_id::text AS ator, sequencia, convidados
      FROM fechamento_pacote_snapshots WHERE id = $1::uuid`, [depois.pacote_snapshot_vigente_id])).rows[0];
    assert.notEqual(foto.id, fotoAntes);
    assert.deepEqual({ b: foto.base_preco, ant: foto.anterior, ator: foto.ator, seq: foto.sequencia, conv: Number(foto.convidados) },
      { b: "NEGOCIADA", ant: fotoAntes, ator: f.gestao.usuarioId, seq: 2, conv: 35 });

    // Estado final adiado da 151 conferido agora.
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");

    // Link da cliente: continua "já concluída", com o mesmo protocolo.
    assert.deepEqual(await abrir(f, pub.token), { situacao: "CONCLUIDA", protocolo });

    // Histórico da cliente e auditoria.
    assert.equal(await n(`SELECT count(*)::int AS n FROM eventos_historico_cliente WHERE entidade_id = $1::uuid AND tipo_evento = 'FECHAMENTO_REVISADO'`, [fe.id]), 1);
    const aud = (await a.query<{ d: Record<string, unknown>; ator: string }>(`SELECT dados_depois AS d, ator_tipo AS ator FROM auditoria
      WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_REVISADA_APOS_CONCLUSAO'`, [pub.propostaId])).rows;
    assert.equal(aud.length, 1);
    assert.equal(aud[0].d.buffet, "PRESERVADO");
    assert.equal(aud[0].d.versaoVigenteId, r.versaoId);

    // Repetição: mesma chave e mesmo corpo = a mesma resposta, nada novo; mesma chave com outro conteúdo = 409.
    const de_novo = await revisar(f, pub.propostaId, corpo);
    assert.deepEqual({ ...de_novo, estado: null }, { ...r, repetida: true, estado: null });
    assert.equal(await versoes(pub.propostaId), 2);
    await recusa(() => revisar(f, pub.propostaId, { ...corpo, convidados: 36, minimoFaturavel: 36 }), "CHAVE_PUBLICACAO_REUTILIZADA");
    // estadoEsperado antigo (de antes da revisão) com chave nova: 409, nada gravado.
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado, { convidados: 40, minimoFaturavel: 40 })), "PROPOSTA_ALTERADA");
    assert.equal(await versoes(pub.propostaId), 2);

    // Uma segunda revisão com o estado novo passa (versão 3) e a fotografia encadeia de novo.
    const r3 = await revisar(f, pub.propostaId, corpoRevisao(f, r.estado, { data: novaData, convidados: 35, minimoFaturavel: 35,
      cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 11_000 }, adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], formaPagamento: "PIX_AVISTA" }));
    assert.equal(r3.numero, 3);
    assert.equal(await n(`SELECT count(*)::int AS n FROM fechamento_adicionais WHERE fechamento_id = $1::uuid`, [fe.id]), 1);

    // Contrato gerado depois leva os valores da versão vigente.
    const gerado = await gerar(f, String(fe.id));
    const c3 = await conteudoDa(r3.versaoId);
    assert.equal(Math.round(Number(gerado.versao.snapshot.comercial.valorFinalContrato) * 100), c3.composicao.valorContratoCentavos);
    assert.equal(gerado.versao.snapshot.comercial.basePreco, "NEGOCIADA");
    // E então a revisão fica bloqueada (contrato emitido).
    const bloqueio = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r3.estado)), "REVISAO_POS_CONCLUSAO_BLOQUEADA");
    assert.equal(detalhes(bloqueio).situacaoFechamento, "CONTRATO_EMITIDO");
    assert.equal(detalhes(bloqueio).contratoId, gerado.contrato.id);
  });
});

test("papel e empresa: Equipe 403 sem gravar; Gestão de outra empresa 404; proposta EMITIDA 409 REVISAO_POS_CONCLUSAO_BLOQUEADA com a situação; nome de referência fixo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const g = await montar();
    const { pub, estado } = await concluida(f);
    const equipe = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado), f.equipe), "PAPEL_NAO_AUTORIZADO");
    assert.equal(equipe.status ?? equipe.httpStatus, 403);
    const outra = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado), g.gestao), "PROPOSTA_NAO_ENCONTRADA");
    assert.equal(outra.status ?? outra.httpStatus, 404);
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado, { nomeReferencia: "Outro nome" })), "NOME_REFERENCIA_FIXO");
    const emitidaSo = await emitida(f, { data: dia(174) });
    const estadoEmitida = (await admin().estadoDaProposta(executor(a), f.c.empresa, emitidaSo.propostaId))!;
    // r2 (Astra r1 P3): o mesmo código da tela (REVISAO_POS_CONCLUSAO_BLOQUEADA), com a situação da proposta nos detalhes.
    const naoConcluida = await recusa(() => revisar(f, emitidaSo.propostaId, corpoRevisao(f, estadoEmitida, { data: dia(174) })), "REVISAO_POS_CONCLUSAO_BLOQUEADA");
    assert.equal(naoConcluida.status ?? naoConcluida.httpStatus, 409);
    assert.deepEqual(detalhes(naoConcluida), { situacaoProposta: "EMITIDA" });
    assert.equal(await versoes(emitidaSo.propostaId), 1);
    assert.equal(await versoes(pub.propostaId), 1);
  });
});

test("buffet: escolhas que não valem na versão nova são limpas (PENDENTE, campos vazios, histórico diz); sem escolhas = PENDENTE", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const { pub, fe, estado } = await concluida(f, { buffetAgora: true });
    assert.equal(fe.buffet_status, "DEFINIDO");
    // Coxinha sai do catálogo: a versão nova (TODOS_ATIVOS) só oferece Empada.
    await a.query(`UPDATE buffet_itens SET ativo = false WHERE id = $1::uuid`, [f.coxinha]);
    const r = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { convidados: 32, minimoFaturavel: 32 }));
    assert.equal(r.buffet, "LIMPO");
    const depois = (await fechamentoDa(pub.propostaId))!;
    assert.equal(depois.buffet_status, "PENDENTE");
    for (const [k, v] of Object.entries(depois)) if (k.startsWith("buffet_") && k !== "buffet_status") assert.equal(v, null, `${k} limpo`);
    // O retrato da conclusão fica como histórico (um só); o estado vigente é o do fechamento (PENDENTE, campos vazios).
    assert.equal(await n(`SELECT count(*)::int AS n FROM fechamento_buffet_snapshots WHERE fechamento_id = $1::uuid`, [fe.id]), 1);
    const ev = (await a.query<{ detalhe: string }>(`SELECT detalhe FROM eventos_historico_cliente WHERE entidade_id = $1::uuid AND tipo_evento = 'FECHAMENTO_REVISADO'`, [fe.id])).rows;
    assert.match(ev[0].detalhe, /voltaram a pendente/);
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");

    const sem = await concluida(f, { extra: { data: dia(176) } });
    const r2 = await revisar(f, sem.pub.propostaId, corpoRevisao(f, sem.estado, { data: dia(176), convidados: 31, minimoFaturavel: 31 }));
    assert.equal(r2.buffet, "PENDENTE");
  });
});

test("unidade invariante: outra unidade é recusada antes de gravar; a mesma unidade revisa", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar(a, 2);
    const [u1, u2] = f.c.unidades;
    for (const u of [u1, u2]) {
      await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova da Etapa 5')`, [f.c.empresa, u, f.gestao.usuarioId]);
    }
    const { pub, fe, estado } = await concluida(f, { extra: { unidadeId: u2 } });
    assert.equal(fe.estabelecimento_id, u2);
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado, { unidadeId: u1 })), "UNIDADE_INVARIANTE");
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado, { unidadeId: u1, data: dia(178) })), "UNIDADE_INVARIANTE");
    assert.equal(await versoes(pub.propostaId), 1);
    const r = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { unidadeId: u2, convidados: 33, minimoFaturavel: 33 }));
    assert.equal((await fechamentoDa(pub.propostaId))!.estabelecimento_id, u2);
    assert.equal(r.numero, 2);
  });
});

test("revalidação física: destino ocupado (pré-reserva com garantia de outro pedido) é recusado sem gravar; outra data livre passa", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const primeira = await concluida(f);
    const ocupa = await concluida(f, { extra: { data: dia(180) } });
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await aceite(f, ocupa.fe);
    await a.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, aceite_sequencia, sinal_garantido_centavos, confirmado_em, garantia_ate)
      VALUES ($1::uuid, $2::uuid, 'E12345678202612051234Ab123456789', 10000, $3::uuid, 1, 10000, now(), now() + interval '48 hours')`, [f.c.empresa, ocupa.fe.id, f.c.usuario]);
    const e = await recusa(() => revisar(f, primeira.pub.propostaId, corpoRevisao(f, primeira.estado, { data: dia(180) })), "HORARIO_NAO_DISPONIVEL");
    assert.equal(e.status ?? e.httpStatus, 409);
    assert.equal(await versoes(primeira.pub.propostaId), 1);
    assert.equal((await fechamentoDa(primeira.pub.propostaId))!.data_evento, DATA);
    const r = await revisar(f, primeira.pub.propostaId, corpoRevisao(f, primeira.estado, { data: dia(181) }));
    assert.equal((await fechamentoDa(primeira.pub.propostaId))!.data_evento, dia(181));
    assert.equal(r.numero, 2);
  });
});

test("estados bloqueados (409 com a situação e o caminho): contrato emitido, em assinatura, assinado; pré-reserva (aceite, comprovante, garantia); cancelado", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await modeloAtivo(f);
    let d = 180;
    const nova = () => concluida(f, { extra: { data: dia(++d) } });
    const bloqueado = async (x: Awaited<ReturnType<typeof nova>>, situacao: string, selo: string | null = null) => {
      const e = await recusa(() => revisar(f, x.pub.propostaId, corpoRevisao(f, x.estado, { data: String(x.fe.data_evento), convidados: 31, minimoFaturavel: 31 })),
        "REVISAO_POS_CONCLUSAO_BLOQUEADA");
      assert.equal(e.status ?? e.httpStatus, 409);
      assert.equal(detalhes(e).situacaoFechamento, situacao, JSON.stringify(detalhes(e)));
      assert.equal(detalhes(e).fechamentoId, x.fe.id);
      assert.equal(await versoes(x.pub.propostaId), 1, `${situacao}: nada gravado`);
      // A leitura da tela devolve a mesma situação.
      const lido = await admin().obterProposta(executor(a), T(f.gestao), x.pub.propostaId) as { pedido: { situacao: string; seloContrato: { texto: string } | null } | null };
      assert.equal(lido.pedido?.situacao, situacao);
      // Rótulo do contrato igual ao da lista de contratos (situacaoDoContrato, PR #678); sem contrato, nenhum selo.
      // Sem contrato o campo vem explicitamente null (Astra r1 P3), não ausente nem vazio.
      if (selo === null) assert.strictEqual(lido.pedido?.seloContrato, null, `${situacao}: sem selo`);
      else assert.equal(lido.pedido?.seloContrato?.texto, selo, `${situacao}: selo do contrato`);
      return detalhes(e);
    };

    const emitido = await nova();
    const g1 = await gerar(f, String(emitido.fe.id));
    assert.equal((await bloqueado(emitido, "CONTRATO_EMITIDO", "Falta o buffet assinar")).contratoId, g1.contrato.id);

    const emAssinatura = await nova();
    const g2 = await gerar(f, String(emAssinatura.fe.id));
    const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    await congelarEAssinarKidmais(a, adm.operarContrato as never, g2.versao.id, f.c.empresa, f.c.token, f.nativo.tokenRepresentante);
    assert.equal((await bloqueado(emAssinatura, "CONTRATO_EM_ASSINATURA", "Falta a cliente assinar")).contratoId, g2.contrato.id);

    const assinado = await nova();
    const g3 = await gerar(f, String(assinado.fe.id));
    await congelarEAssinarKidmais(a, adm.operarContrato as never, g3.versao.id, f.c.empresa, f.c.token, f.nativo.tokenRepresentante);
    await assinarComoCliente(g3.contrato.id, assinado.cpf);
    const det3 = await bloqueado(assinado, "CONTRATO_ASSINADO", "Assinado");
    assert.equal(det3.contratoId, g3.contrato.id);
    assert.ok(det3.festaId, "assinado leva à festa");

    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    const soAceite = await nova();
    await aceite(f, soAceite.fe);
    await bloqueado(soAceite, "PRE_RESERVA_EM_CURSO");

    const comComprovante = await nova();
    await aceite(f, comComprovante.fe);
    await a.query(`INSERT INTO pre_reserva_comprovantes (empresa_id, fechamento_id, cliente_id, aceite_sequencia, chave_idempotencia, enviado_em, arquivo, arquivo_tipo, arquivo_tamanho, arquivo_sha256)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 1, $4, clock_timestamp(), $5, 'application/pdf', 1, $6)`,
    [f.c.empresa, comComprovante.fe.id, comComprovante.fe.cliente_id, "f".repeat(64), Buffer.from("%PDF-1.4\n%%EOF\n"), "0".repeat(64)]);
    await bloqueado(comComprovante, "PRE_RESERVA_EM_CURSO");

    const comGarantia = await nova();
    await aceite(f, comGarantia.fe);
    await a.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, aceite_sequencia, sinal_garantido_centavos, confirmado_em, garantia_ate)
      VALUES ($1::uuid, $2::uuid, $3, 10000, $4::uuid, 1, 10000, now(), now() + interval '48 hours')`,
    [f.c.empresa, comGarantia.fe.id, `E${String(Date.now()).padStart(20, "0")}Ab123456789`, f.c.usuario]);
    await bloqueado(comGarantia, "PRE_RESERVA_EM_CURSO");

    const cancelado = await nova();
    const op = carregar<typeof import("../../oportunidades/service.ts")>("lib/oportunidades/service.ts");
    await op.recusarPedido(executor(a), T(f.gestao), String(cancelado.fe.id), { motivo: "Preço" } as never);
    await bloqueado(cancelado, "CANCELADO");

    // Revisável lido pela tela.
    const livre = await nova();
    const lido = await admin().obterProposta(executor(a), T(f.gestao), livre.pub.propostaId) as { pedido: { situacao: string } | null };
    assert.equal(lido.pedido?.situacao, "REVISAVEL");
    const lista = await admin().listarPropostas(executor(a), T(f.gestao), { situacao: "CONCLUIDA", unidadeId: null, data: null, busca: null, limite: 50 });
    const itens = lista.map((i) => [i.id, i.pedido?.situacao]);
    assert.ok(itens.some(([pid, s]) => pid === livre.pub.propostaId && s === "REVISAVEL"), JSON.stringify(itens));
    assert.ok(itens.some(([pid, s]) => pid === cancelado.pub.propostaId && s === "CANCELADO"));
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Rota com Request real

type Rota = { POST(r: unknown, c?: unknown): Promise<Response> };
test("rota POST /revisar-concluida com Request real: chave desligada 404, Equipe 403, Gestão 200, estado antigo 409", { skip: !opt(), timeout: 300_000 }, async () => {
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  try {
    await emTx(async () => {
      const f = await montar();
      const { pub, estado } = await concluida(f);
      const agora = new Date().toISOString();
      const sessaoEquipe = { usuario_id: f.c.usuario, papel: "ADMINISTRATIVO", autenticado_em: agora, consultado_em: agora };
      const sessaoGestao = { ...sessaoEquipe, usuario_id: f.gestao.usuarioId };
      let sessao: Record<string, unknown> = sessaoEquipe;
      const extras = {
        "http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => sessao, tokenAdmin: () => "token-sintetico" },
        "db/postgres": { db: () => executor(a), withTransaction: porSavepoint(a), withTransacaoLeitura: porSavepoint(a) },
        "autenticacao/service": { consultarSessao: async () => sessao },
      };
      const rota = carregarComBanco("app/api/admin/propostas-fechamento/[id]/revisar-concluida/route.ts", a, () => sessao, extras, new Map()) as unknown as Rota;
      const url = `http://127.0.0.1:3000/api/admin/propostas-fechamento/${pub.propostaId}/revisar-concluida?empresaId=${f.c.empresa}`;
      const comId = { params: Promise.resolve({ id: pub.propostaId }) };
      const json = async (r: Response) => ({ status: r.status, corpo: await r.json() as { ok: boolean; codigo?: string; data?: Record<string, unknown> } });
      // r3 (Astra r2 P1): o corpo leva a assinatura da prévia de contexto (como a tela).
      const previaRota = await pos().previaRevisaoConcluidaNoTenant(executor(a), T(f.gestao), pub.propostaId, entrada(f, { convidados: 34, minimoFaturavel: 34 }));
      const corpo = { ...corpoRevisao(f, estado, { convidados: 34, minimoFaturavel: 34 }), assinaturaCondicoes: previaRota.assinaturaCondicoes };

      delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
      assert.equal((await rota.POST(pedido(url, corpo), comId)).status, 404);
      process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";

      const equipe = await json(await rota.POST(pedido(url, corpo), comId));
      assert.deepEqual({ s: equipe.status, c: equipe.corpo.codigo }, { s: 403, c: "PAPEL_NAO_AUTORIZADO" });
      sessao = sessaoGestao;
      // r3: sem a assinatura = 400; assinatura que não confere = 409 CONDICOES_MUDARAM com a prévia nova em detalhes.previa.
      const { assinaturaCondicoes: _sem, ...semAssinatura } = corpo;
      void _sem;
      const faltando = await json(await rota.POST(pedido(url, semAssinatura), comId));
      assert.deepEqual({ s: faltando.status, c: faltando.corpo.codigo }, { s: 400, c: "DADOS_INVALIDOS" });
      const mudou = await json(await rota.POST(pedido(url, { ...corpo, assinaturaCondicoes: "0".repeat(64) }), comId));
      assert.deepEqual({ s: mudou.status, c: mudou.corpo.codigo }, { s: 409, c: "CONDICOES_MUDARAM" }, JSON.stringify(mudou.corpo));
      const previaMudou = (mudou.corpo as { detalhes?: { previa?: { assinaturaCondicoes?: string; conteudo?: { convidados?: { reais: number } } } } }).detalhes?.previa;
      assert.equal(previaMudou?.assinaturaCondicoes, previaRota.assinaturaCondicoes, "a prévia nova é a de agora");
      assert.equal(previaMudou?.conteudo?.convidados?.reais, 34);
      assert.equal(await versoes(pub.propostaId), 1, "nada gravado");
      const ok = await json(await rota.POST(pedido(url, corpo), comId));
      assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
      assert.equal(ok.corpo.data?.buffet, "PENDENTE");
      assert.equal(ok.corpo.data?.situacao, "CONCLUIDA");
      const velho = await json(await rota.POST(pedido(url, { ...corpoRevisao(f, estado, { convidados: 35, minimoFaturavel: 35 }), assinaturaCondicoes: previaRota.assinaturaCondicoes }), comId));
      assert.deepEqual({ s: velho.status, c: velho.corpo.codigo }, { s: 409, c: "PROPOSTA_ALTERADA" });
      const invalido = await json(await rota.POST(pedido(url, { ...corpo, valorTotal: 1 }), comId));
      assert.equal(invalido.status, 400);
    });
  } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Corridas em duas conexões (banco exclusivo)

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
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await a.query("SET statement_timeout = '30s'");
    x = await conectarDescartavel({ database: nome, travar: false });
    y = await conectarDescartavel({ database: nome, travar: false });
    await corpo(x, y);
  } catch (erro) {
    corpoFalhou = true;
    throw erro;
  } finally {
    restaurarAmbiente();
    await tentar(async () => { if (y) await encerrarDescartavel(y, false); });
    await tentar(async () => { if (x) await encerrarDescartavel(x, false); });
    await tentar(() => a.query("SET statement_timeout = 0"));
    await tentar(() => a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => a.query("SET statement_timeout = '30s'"));
    if (falhas.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhas);
    if (falhas.length && !corpoFalhou) throw falhas[0];
  }
}
/**
 * Espera a conexão `pid` ficar presa numa trava. r2 (Astra r1 P3): além de wait_event_type = 'Lock', exige que o
 * bloqueador (pg_blocking_pids) seja a outra conexão do teste (`bloqueador`) e devolve o comando que espera e a última
 * consulta do bloqueador (pg_stat_activity.query), registrados no log da prova.
 */
async function esperarTrava(pid: number, pendente?: Promise<{ erro: Erro | null }>, bloqueador?: number) {
  let pronta: { erro: Erro | null } | null = null;
  void pendente?.then((r) => { pronta = r; });
  for (let i = 0; i < 200; i++) {
    if (pronta) assert.fail(`a segunda conexão terminou sem esperar: ${(pronta as { erro: Erro | null }).erro?.code} ${(pronta as { erro: Erro | null }).erro?.message}`);
    const r = await a.query<{ w: string | null; espera: string; bloqueadores: number[] }>(
      `SELECT wait_event_type AS w, query AS espera, pg_blocking_pids($1) AS bloqueadores FROM pg_stat_activity WHERE pid = $1`, [pid]);
    const linha = r.rows[0];
    if (linha?.w === "Lock" && linha.bloqueadores.length) {
      if (bloqueador !== undefined) assert.deepEqual(linha.bloqueadores, [bloqueador], "o bloqueador é a outra conexão do teste");
      const b = (await a.query<{ pid: number; estado: string; query: string }>(
        `SELECT pid, state AS estado, query FROM pg_stat_activity WHERE pid = ANY($1::int[]) ORDER BY pid`, [linha.bloqueadores])).rows;
      const resumo = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160);
      // r3 (Astra r2 P3): a instrução completa da sessão em espera fica em `esperaCompleta` (o resumo é só para o log).
      const info = { espera: resumo(linha.espera), esperaCompleta: linha.espera, bloqueadores: b.map((x) => ({ pid: x.pid, estado: x.estado, ultimaConsulta: resumo(x.query) })) };
      console.log(`trava: pid ${pid} espera ${JSON.stringify(info)}`);
      return info;
    }
    await new Promise((fim) => setTimeout(fim, 50));
  }
  assert.fail("a segunda conexão não esperou a trava");
}
const pidDe = async (c: Client) => (await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
const resultado = <V>(p: Promise<V>) => p.then((v) => ({ v, erro: null as Erro | null }), (e: Erro) => ({ v: null, erro: e }));

async function preparar(x: Client) {
  await x.query("BEGIN");
  const f = await montar(x);
  await travarConfiguracaoAgenda(executor(x), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
  const um = await concluida(f, {}, x);
  const dois = await concluida(f, { extra: { data: dia(177) } }, x);
  await x.query("COMMIT");
  return { f, um, dois };
}

test("corrida revisão × emissão do contrato nas duas ordens: quem chega depois espera a trava do fechamento", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const { f, um, dois } = await preparar(x);
    const pidX = await pidDe(x), pidY = await pidDe(y);

    // Revisão primeiro: a emissão espera e sai com os valores NOVOS.
    await x.query("BEGIN");
    const r = await revisar(f, um.pub.propostaId, corpoRevisao(f, um.estado, { convidados: 38, minimoFaturavel: 38 }), f.gestao, x);
    await y.query("BEGIN");
    const emissao = resultado(gerar(f, String(um.fe.id), y));
    await esperarTrava(pidY, emissao, pidX);
    await x.query("COMMIT");
    const e1 = await emissao;
    await y.query("COMMIT");
    assert.equal(e1.erro, null, `${e1.erro?.code} ${e1.erro?.message}`);
    assert.equal(Math.round(Number(e1.v!.versao.snapshot.comercial.valorFinalContrato) * 100), (await conteudoDa(r.versaoId, x)).composicao.valorContratoCentavos);

    // Emissão primeiro: a revisão espera e recebe 409 CONTRATO_EMITIDO, sem gravar.
    await y.query("BEGIN");
    const g = await gerar(f, String(dois.fe.id), y);
    await x.query("BEGIN");
    const revisao = resultado(revisar(f, dois.pub.propostaId, corpoRevisao(f, dois.estado, { data: dia(177), convidados: 38, minimoFaturavel: 38 }), f.gestao, x));
    await esperarTrava(pidX, revisao, pidY);
    await y.query("COMMIT");
    const e2 = await revisao;
    await x.query("ROLLBACK");
    assert.equal(e2.erro?.code, "REVISAO_POS_CONCLUSAO_BLOQUEADA", `${e2.erro?.code} ${e2.erro?.message}`);
    assert.equal(detalhes(e2.erro!).situacaoFechamento, "CONTRATO_EMITIDO");
    assert.equal(detalhes(e2.erro!).contratoId, g.contrato.id);
    assert.equal(await versoes(dois.pub.propostaId, x), 1);
  });
});

test("corrida revisão × pré-reserva (aceite, que abre o caminho do Pix) nas duas ordens", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const { f, um, dois } = await preparar(x);
    const pidX = await pidDe(x), pidY = await pidDe(y);

    // Revisão primeiro: o aceite espera o fechamento (gatilho da 130) e entra depois, sobre o pedido já revisado.
    await x.query("BEGIN");
    await revisar(f, um.pub.propostaId, corpoRevisao(f, um.estado, { convidados: 39, minimoFaturavel: 39 }), f.gestao, x);
    await y.query("BEGIN");
    const ac = resultado(aceite(f, um.fe, y, true));
    await esperarTrava(pidY, ac, pidX);
    await x.query("COMMIT");
    const a1 = await ac;
    await y.query("COMMIT");
    assert.equal(a1.erro, null, `${a1.erro?.code} ${a1.erro?.message}`);
    assert.equal(Number((await fechamentoDa(um.pub.propostaId, x))!.convidados), 39);

    // Aceite primeiro: a revisão espera a trava do fechamento e recebe 409 PRE_RESERVA_EM_CURSO.
    await y.query("BEGIN");
    await aceite(f, dois.fe, y, true);
    await x.query("BEGIN");
    const revisao = resultado(revisar(f, dois.pub.propostaId, corpoRevisao(f, dois.estado, { data: dia(177), convidados: 39, minimoFaturavel: 39 }), f.gestao, x));
    await esperarTrava(pidX, revisao, pidY);
    await y.query("COMMIT");
    const e2 = await revisao;
    await x.query("ROLLBACK");
    assert.equal(e2.erro?.code, "REVISAO_POS_CONCLUSAO_BLOQUEADA", `${e2.erro?.code} ${e2.erro?.message}`);
    assert.equal(detalhes(e2.erro!).situacaoFechamento, "PRE_RESERVA_EM_CURSO");
    assert.equal(await versoes(dois.pub.propostaId, x), 1);
  });
});

// =====================================================================================================================
// r2 (Astra r1): rascunho anterior à conclusão, salão efetivo, ciclo da pré-reserva com o Meu pedido real, prévia com o
// horário ocupado e a corrida com a confirmação do sinal.

const ARQUIVO = "lib/fechamentos/propostas/servico-pos-conclusao.postgres.test.ts";
const PEPPER = "pepper-sintetico-pos-conclusao";
const usuarioDe = (t: unknown) => (t as { usuarioId: string }).usuarioId;

test("r2 P1: rascunho da Equipe deixado antes da conclusão não entra na revisão: a versão nova parte da vigente, o rascunho é apagado e auditado", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const { pub, fe, estado } = await concluida(f, { antesDeConcluir: async (p) => {
      const estadoEmitida = await admin().estadoDaProposta(executor(a), f.c.empresa, p.propostaId);
      await admin().salvarRascunho(executor(a), T(f.equipe), p.propostaId, { ...entrada(f, { nomeReferencia: "Nome do rascunho", convidados: 44, minimoFaturavel: 44,
        cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 5_000 }, motivoInterno: "Rascunho da equipe" }), estadoEsperado: estadoEmitida }, ctx());
    } });
    const rascunhos = (await a.query<{ id: string; preparado_por: string }>(`SELECT id::text AS id, preparado_por::text AS preparado_por
      FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND NOT publicada`, [pub.propostaId])).rows;
    assert.equal(rascunhos.length, 1, "o rascunho da Equipe sobreviveu à conclusão");
    assert.equal(rascunhos[0].preparado_por, usuarioDe(f.equipe));
    assert.equal((await a.query(`SELECT situacao FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0].situacao, "CONCLUIDA");

    // A Gestão revisa só os convidados a partir da vigente (o que a tela envia).
    const r = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { convidados: 31, minimoFaturavel: 31 }));
    assert.equal(await n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND NOT publicada`, [pub.propostaId]), 0, "rascunho apagado");
    const nova = (await a.query<{ preparado_por: string; publicada: boolean; c: { nomeReferencia: string; convidados: { reais: number }; composicao: { totalCentavos: number } } }>(
      `SELECT preparado_por::text AS preparado_por, publicada, conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [r.versaoId])).rows[0];
    assert.equal(nova.publicada, true);
    assert.equal(nova.preparado_por, usuarioDe(f.gestao), "versão nova preparada pela Gestão, não a do rascunho");
    assert.equal(nova.c.convidados.reais, 31);
    assert.equal(nova.c.composicao.totalCentavos, 31 * 9_990 + 2_550, "preço da vigente (R$ 99,90 + adicional), não o do rascunho (R$ 50,00)");
    assert.equal((await a.query(`SELECT nome_referencia FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0].nome_referencia, "Festa da Lia");
    const depois = (await fechamentoDa(pub.propostaId))!;
    assert.equal(Number(depois.convidados), 31);
    assert.equal(Math.round(Number(depois.valor_tabela) * 100), 31 * 9_990 + 2_550);
    assert.equal(depois.id, fe.id);
    const aud = (await a.query<{ d: { rascunhosDescartados: Array<{ versaoId: string; preparadoPor: string }> } }>(`SELECT dados_depois AS d FROM auditoria
      WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_REVISADA_APOS_CONCLUSAO'`, [pub.propostaId])).rows;
    assert.equal(aud.length, 1);
    assert.deepEqual(aud[0].d.rascunhosDescartados.map((x) => [x.versaoId, x.preparadoPor]), [[rascunhos[0].id, usuarioDe(f.equipe)]]);
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
  });
});

test("r2 P2: salão efetivo com salão atribuído pela equipe (B7 avulsa): preferido diferente, capacidade dentro e além, terceiro salão e troca de pacote", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                   VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
    const pequeno = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Pequeno', 1, 50) RETURNING id`, [f.c.empresa]);
    const grande = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Grande', 2, 120) RETURNING id`, [f.c.empresa]);
    const medio = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Médio', 3, 80) RETURNING id`, [f.c.empresa]);
    const { pub, fe, estado } = await concluida(f, { extra: { salaoId: pequeno } });
    assert.equal(fe.salao_id, null, "a conclusão não atribui salão");

    // B7 avulsa: a equipe atribui o Médio (80) pela Agenda; a preferência da cliente continua o Pequeno (50).
    const troca = carregar<typeof import("../../agenda/troca-salao.ts")>("lib/agenda/troca-salao.ts");
    await troca.trocarSalaoDaFesta(executor(a), { empresaId: f.c.empresa, usuarioId: f.c.usuario, requestId: randomUUID() }, String(fe.id), medio);
    assert.equal((await fechamentoDa(pub.propostaId))!.salao_id, medio);

    // Preferido (Pequeno, o da vigente) diferente do atribuído, 70 convidados: cabem no Médio (80), não no Pequeno (50).
    const r1 = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { salaoId: pequeno, convidados: 70, minimoFaturavel: 70 }));
    let depois = (await fechamentoDa(pub.propostaId))!;
    assert.equal(depois.salao_id, medio, "o atribuído pela equipe continua");
    assert.equal(Number(depois.convidados), 70);
    assert.equal((await conteudoDa(r1.versaoId) as unknown as { salao: { id: string } }).salao.id, medio, "a versão nova registra o salão efetivo");
    const aud = (await a.query<{ d: { salaoAtribuidoPelaEquipe: string | null } }>(`SELECT dados_depois AS d FROM auditoria
      WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_REVISADA_APOS_CONCLUSAO'`, [pub.propostaId])).rows;
    assert.equal(aud[0].d.salaoAtribuidoPelaEquipe, medio);

    // Mudança só comercial com o salão da vigente (Médio): passa, salão igual.
    const r2 = await revisar(f, pub.propostaId, corpoRevisao(f, r1.estado, { salaoId: medio, convidados: 70, minimoFaturavel: 70,
      cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 8_000 } }));
    assert.equal((await fechamentoDa(pub.propostaId))!.salao_id, medio);

    // Além da capacidade do atribuído (100 > 80, mas o Grande comportaria): recusa com o motivo e o caminho da Agenda, sem
    // virar outro salão; nada gravado.
    const alem = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r2.estado, { salaoId: medio, convidados: 100, minimoFaturavel: 100 })), "SALAO_ATRIBUIDO_NAO_SERVE");
    assert.equal(detalhes(alem).salaoId, medio);
    assert.match(String(alem.message), /Médio.*Agenda/);
    // Além de todos os salões (130 > 120): a recusa geral de capacidade do Core.
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r2.estado, { salaoId: medio, convidados: 130, minimoFaturavel: 130 })), "SEM_SALAO_PARA_CONVIDADOS");
    // Terceiro salão (Grande): a revisão não troca o salão atribuído.
    const terceiro = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r2.estado, { salaoId: grande, convidados: 60, minimoFaturavel: 60 })), "SALAO_ATRIBUIDO_PELA_EQUIPE");
    assert.equal(detalhes(terceiro).salaoId, medio);
    assert.equal(await versoes(pub.propostaId), 3);

    // Troca de pacote (Pocket, a partir de 40): revalida o físico com o atribuído e mantém o Grande.
    const pocket = await id(a, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, 'POCKET', 'Pocket', 3, true, true) RETURNING id`, [f.c.empresa]);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 40, 'POR_CONVIDADO', 150, 'PADRAO')`, [f.tabela, pocket]);
    const escopo = await id(a, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [f.tabela, pocket]);
    await a.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 40, NULL)`, [escopo]);
    await a.query("SET LOCAL session_replication_role = origin");
    for (let ds = 1; ds <= 7; ds++) {
      await a.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio) VALUES ($1::uuid, $2, $3::uuid, 'DISPONIVEL', '2020-01-01')
        ON CONFLICT (pacote_id, dia_semana, configuracao_agenda_id, vigencia_inicio) DO NOTHING`, [pocket, ds, f.nativo.turno]);
    }
    const r3 = await revisar(f, pub.propostaId, corpoRevisao(f, r2.estado, { pacote: "POCKET", salaoId: medio, convidados: 70, minimoFaturavel: 70, adicionais: [] }));
    depois = (await fechamentoDa(pub.propostaId))!;
    assert.deepEqual([depois.pacote_id, depois.salao_id], [pocket, medio]);
    assert.equal(r3.numero, 4);
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
  });
});

async function ligarPiloto(f: Empresa) {
  await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por) VALUES($1,true,10000,$2)`, [f.c.empresa, f.c.usuario]);
  await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
    VALUES($1,'EMAIL','primeiro@example.test','Buffet Teste','Sao Paulo',$2)`, [f.c.empresa, f.c.usuario]);
}
/** Sessão do Meu pedido montada como a entrada por código faria (mesma assinatura do contato de acesso-pedido.ts). */
async function sessaoDa(empresaId: string, clienteId: string) {
  const c = (await a.query<{ destino: string; alterado: string }>(`SELECT whatsapp AS destino,
    to_char(atualizado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS alterado FROM clientes WHERE id = $1::uuid`, [clienteId])).rows[0];
  const contato = createHmac("sha256", PEPPER).update("meu-pedido:contato:v1|")
    .update(JSON.stringify([empresaId, clienteId, "w", c.destino.trim(), c.alterado])).digest("base64url");
  return { empresaId, clienteId, expiraEm: Date.now() + 10 * 60_000, canal: "w" as const, contato };
}

test("r2 P2/P3: pré-reserva pelo Meu pedido real: oferta antiga recusada depois da revisão (OFERTA_DESATUALIZADA); ciclo devolvido sem garantia volta a REVISAVEL; aceite novo bloqueia de novo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await a.query(`SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE`, [f.c.empresa]);
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await ligarPiloto(f);
    const { pub, fe, estado } = await concluida(f);
    const mp = carregar<typeof import("../../pre-reserva/meu-pedido.ts")>("lib/pre-reserva/meu-pedido.ts");
    const conf = carregar<typeof import("../../pre-reserva/confirmacao.ts")>("lib/pre-reserva/confirmacao.ts");
    const dev = carregar<typeof import("../../pre-reserva/devolucao.ts")>("lib/pre-reserva/devolucao.ts");
    const sess = await sessaoDa(f.c.empresa, String(fe.cliente_id));
    const item = async () => (await mp.listarMeuPedido(executor(a), f.c.empresa, T(sess), PEPPER)).find((i) => i.id === fe.id)!;
    const oferta = async () => {
      const o = (await item()).oferta;
      assert.ok(o.disponivel, JSON.stringify(o));
      return { termosVersao: (o as { termos: { versao: string } }).termos.versao, versaoOferta: (o as { versaoOferta: string }).versaoOferta };
    };
    const aceitar = (dados: { termosVersao: string; versaoOferta: string }) => mp.aceitarOfertaMeuPedido(executor(a), f.c.empresa, T(sess), String(fe.id), dados, PEPPER);
    const situacao = async () => ((await admin().obterProposta(executor(a), T(f.gestao), pub.propostaId)) as { pedido: { situacao: string } | null }).pedido?.situacao;

    // A cliente abriu a oferta; a Gestão revisa o valor; o aceite com a oferta antiga é recusado.
    const antiga = await oferta();
    const r1 = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 } }));
    const nova = await oferta();
    assert.notEqual(nova.versaoOferta, antiga.versaoOferta, "o preço revisado muda a versão da oferta");
    await recusa(() => aceitar(antiga), "OFERTA_DESATUALIZADA");
    assert.equal(await n(`SELECT count(*)::int AS n FROM pre_reserva_aceites WHERE fechamento_id = $1::uuid`, [fe.id]), 0);
    const aceite1 = await aceitar(nova) as { sequencia: number; precoAceitoCentavos?: number };
    assert.equal(aceite1.sequencia, 1);
    assert.equal(Number((await a.query(`SELECT preco_aceito_centavos AS p FROM pre_reserva_aceites WHERE fechamento_id = $1::uuid`, [fe.id])).rows[0].p), Math.round((30 * 12_000 + 2_550) * 0.9),
      "o aceite leva o valor revisado (contrato com Pix à vista)");
    assert.equal(await situacao(), "PRE_RESERVA_EM_CURSO");
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r1.estado, { convidados: 32, minimoFaturavel: 32 })), "REVISAO_POS_CONCLUSAO_BLOQUEADA");

    // Sinal sem garantia (dia bloqueado na conferência), em devolução: continua em curso.
    const bloqueio = await id(a, `INSERT INTO bloqueios_agenda(data,dia_inteiro,motivo,empresa_id,criado_por_usuario_id) VALUES($1,true,'Teste',$2,$3) RETURNING id`,
      [DATA, f.c.empresa, f.c.usuario]);
    const referencia = "E1234567820261205123400011223350";
    assert.deepEqual(await conf.confirmarSinal(executor(a), T(f.gestao), String(fe.id), { referencia, valorCentavos: 10_000, aceiteSequencia: 1 }),
      { garantiaAte: null, motivo: "HORARIO_INDISPONIVEL" });
    await a.query(`UPDATE bloqueios_agenda SET ativo = false WHERE id = $1::uuid`, [bloqueio]);
    assert.equal(await situacao(), "PRE_RESERVA_EM_CURSO", "sinal ainda não devolvido");
    await dev.assumirDevolucao(executor(a), T(f.gestao), referencia);
    assert.equal(await situacao(), "PRE_RESERVA_EM_CURSO", "devolução em andamento");
    const agora = (await a.query<{ i: string }>(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS i`)).rows[0].i;
    await dev.confirmarDevolucao(executor(a), T(f.gestao), referencia, { referencia: "saida-r2-pos", valorCentavos: 10_000, devolvidoEm: agora, extratoConferido: true });

    // Devolvido sem garantia: o Meu pedido renova a oferta e a revisão volta a valer.
    assert.equal((await item()).preReserva.novoAceiteNecessario, true);
    assert.equal(await situacao(), "REVISAVEL");
    const r2 = await revisar(f, pub.propostaId, corpoRevisao(f, r1.estado, { convidados: 32, minimoFaturavel: 32, cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 } }));
    assert.equal(r2.numero, 3);
    // Novo aceite (ciclo novo) com a oferta renovada: bloqueia de novo.
    const aceite2 = await aceitar(await oferta()) as { sequencia: number };
    assert.equal(aceite2.sequencia, 2);
    assert.equal(await situacao(), "PRE_RESERVA_EM_CURSO");
    const e = await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, r2.estado, { convidados: 33, minimoFaturavel: 33, cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 } })),
      "REVISAO_POS_CONCLUSAO_BLOQUEADA");
    assert.equal(detalhes(e).situacaoFechamento, "PRE_RESERVA_EM_CURSO");
    assert.equal(await versoes(pub.propostaId), 3);
  });
});

test("r2 P3: prévia no contexto com o horário ocupado por outro pedido: mudança só comercial mostra antes e depois; mudança física = OCUPADO; a aplicação segue o mesmo critério", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const { pub, estado } = await concluida(f);
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    // Outro pedido CONFIRMADO no mesmo dia e horário, depois da conclusão.
    await idSalaoFixture(a, ARQUIVO, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100,
             'ATENDIMENTO_KIDMAIS', NULL, 'CONFIRMADO' FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
      [DATA, f.nativo.turno, f.c.empresa, f.c.pacote]);
    const previa = (extra: Record<string, unknown>) => pos().previaRevisaoConcluidaNoTenant(executor(a), T(f.gestao), pub.propostaId, entrada(f, extra));
    const comercial = await previa({ cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 }, formaPagamento: "PIX_PARCELADO" });
    assert.equal(comercial.horario.situacao, "LIVRE");
    assert.equal(comercial.conteudo?.composicao.totalCentavos, 30 * 12_000 + 2_550);
    assert.equal(comercial.conteudo?.data, DATA);
    const fisica = await previa({ convidados: 31, minimoFaturavel: 31 });
    assert.equal(fisica.horario.situacao, "OCUPADO", JSON.stringify(fisica));
    assert.equal(fisica.conteudo, null);
    assert.equal(await versoes(pub.propostaId), 1, "prévia não grava");
    await recusa(() => revisar(f, pub.propostaId, corpoRevisao(f, estado, { convidados: 31, minimoFaturavel: 31 })), "HORARIO_NAO_DISPONIVEL");
    const r = await revisar(f, pub.propostaId, corpoRevisao(f, estado, { cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 12_000 }, formaPagamento: "PIX_PARCELADO" }));
    assert.equal((await conteudoDa(r.versaoId)).composicao.totalCentavos, comercial.conteudo?.composicao.totalCentavos, "a aplicação grava o que a prévia mostrou");
  });
});

test("r2 P3: corrida revisão × confirmação do sinal (confirmarSinal real primeiro): a revisão espera a trava do fechamento, o bloqueador é identificado e a recusa é PRE_RESERVA_EM_CURSO", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const { f, dois } = await preparar(x);
    const pidX = await pidDe(x), pidY = await pidDe(y);
    await x.query("BEGIN");
    await aceite(f, dois.fe, x, true);
    await x.query("COMMIT");
    const conf = carregar<typeof import("../../pre-reserva/confirmacao.ts")>("lib/pre-reserva/confirmacao.ts");

    // O sinal é confirmado (com garantia) e a transação fica aberta; a revisão entra depois.
    await y.query("BEGIN");
    await travarConfiguracaoAgenda(executor(y), f.c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const garantia = await conf.confirmarSinal(executor(y), T(f.gestao), String(dois.fe.id), { referencia: "E1234567820261205123400099887766", valorCentavos: 10_000, aceiteSequencia: 1 });
    await x.query("BEGIN");
    const revisao = resultado(revisar(f, dois.pub.propostaId, corpoRevisao(f, dois.estado, { data: dia(177), convidados: 39, minimoFaturavel: 39 }), f.gestao, x));
    const trava = await esperarTrava(pidX, revisao, pidY);
    assert.equal(trava.bloqueadores[0].pid, pidY);
    // r3 (Astra r2 P3): a revisão espera no SELECT do fechamento com FOR UPDATE (instrução completa, não o resumo).
    assert.match(trava.esperaCompleta, /\bFROM\s+fechamentos\b[\s\S]*\bFOR\s+UPDATE\b/i, trava.esperaCompleta);
    assert.doesNotMatch(trava.esperaCompleta, /propostas_fechamento[\s\S]*FOR\s+UPDATE/i, "não é a trava da proposta");
    await y.query("COMMIT");
    const e = await revisao;
    await x.query("ROLLBACK");
    assert.equal(e.erro?.code, "REVISAO_POS_CONCLUSAO_BLOQUEADA", `${e.erro?.code} ${e.erro?.message}`);
    assert.equal(detalhes(e.erro!).situacaoFechamento, "PRE_RESERVA_EM_CURSO");
    assert.ok((garantia as { garantiaAte: string | null }).garantiaAte, JSON.stringify(garantia));
    assert.equal(await versoes(dois.pub.propostaId, x), 1);
  });
});

test("r2 P3: rota POST /previa-revisao-concluida com Request real: chave desligada 404, Gestão 200 só leitura, entrada inválida 400, proposta EMITIDA 409", { skip: !opt(), timeout: 300_000 }, async () => {
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  try {
    await emTx(async () => {
      const f = await montar();
      const { pub } = await concluida(f);
      const emitidaSo = await emitida(f, { data: dia(174) });
      const agora = new Date().toISOString();
      const sessao = { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO", autenticado_em: agora, consultado_em: agora };
      const extras = {
        "http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => sessao, tokenAdmin: () => "token-sintetico" },
        "db/postgres": { db: () => executor(a), withTransaction: porSavepoint(a), withTransacaoLeitura: porSavepoint(a) },
        "autenticacao/service": { consultarSessao: async () => sessao },
      };
      const rota = carregarComBanco("app/api/admin/propostas-fechamento/[id]/previa-revisao-concluida/route.ts", a, () => sessao, extras, new Map()) as unknown as Rota;
      const chamar = async (pid: string, corpo: unknown) => {
        const r = await rota.POST(pedido(`http://127.0.0.1:3000/api/admin/propostas-fechamento/${pid}/previa-revisao-concluida?empresaId=${f.c.empresa}`, corpo),
          { params: Promise.resolve({ id: pid }) });
        return { status: r.status, corpo: await r.json() as { ok: boolean; codigo?: string; data?: { horario: { situacao: string }; conteudo: { convidados: { reais: number } } | null } } };
      };
      delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
      assert.equal((await chamar(pub.propostaId, entrada(f, { convidados: 34, minimoFaturavel: 34 }))).status, 404);
      process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";
      const ok = await chamar(pub.propostaId, entrada(f, { convidados: 34, minimoFaturavel: 34 }));
      assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
      assert.deepEqual([ok.corpo.data?.horario.situacao, ok.corpo.data?.conteudo?.convidados.reais], ["LIVRE", 34]);
      assert.equal(await versoes(pub.propostaId), 1, "nada gravado");
      assert.equal((await chamar(pub.propostaId, { ...entrada(f), valorTotal: 1 })).status, 400);
      const naoConcluida = await chamar(emitidaSo.propostaId, entrada(f, { data: dia(174) }));
      assert.deepEqual({ s: naoConcluida.status, c: naoConcluida.corpo.codigo }, { s: 409, c: "REVISAO_POS_CONCLUSAO_BLOQUEADA" });
    });
  } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// r3 (Astra r2): a aplicação fica presa às condições RESOLVIDAS que a Gestão conferiu (P1) e o salão efetivo (P2).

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

test("r3 P1: concluída — regra de pagamento e preço do adicional mudam entre a prévia e a aplicação: 409 CONDICOES_MUDARAM com a prévia nova, pedido e rascunho intactos; com a assinatura atual, aplica", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const { pub, fe, estado } = await concluida(f, { antesDeConcluir: async (p) => {
      const estadoEmitida = await admin().estadoDaProposta(executor(a), f.c.empresa, p.propostaId);
      await admin().salvarRascunho(executor(a), T(f.equipe), p.propostaId, { ...entrada(f, { convidados: 44, minimoFaturavel: 44, motivoInterno: "Rascunho da equipe" }),
        estadoEsperado: estadoEmitida }, ctx());
    } });
    const rascunhos = () => n(`SELECT count(*)::int AS n FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid AND NOT publicada`, [pub.propostaId]);
    assert.equal(await rascunhos(), 1);
    const valorDoPedido = async () => { const x = (await fechamentoDa(pub.propostaId))!; return [x.proposta_versao_id, Number(x.convidados), String(x.valor_tabela)]; };
    const pedidoAntes = await valorDoPedido();
    const versoesAntes = await versoes(pub.propostaId); // a vigente e o rascunho da Equipe
    const intacto = async () => {
      assert.deepEqual(await valorDoPedido(), pedidoAntes, "o pedido não mudou no instante da recusa");
      assert.equal(await versoes(pub.propostaId), versoesAntes, "nenhuma versão nova");
      assert.equal(await rascunhos(), 1, "o rascunho não foi descartado");
      assert.equal((await a.query(`SELECT versao_vigente_id::text AS v FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0].v, fe.proposta_versao_id);
    };
    const extra = { convidados: 31, minimoFaturavel: 31 };
    const previa = await pos().previaRevisaoConcluidaNoTenant(executor(a), T(f.gestao), pub.propostaId, entrada(f, extra));
    assert.equal(previa.conteudo?.pagamento.descontoPercentual, 10);
    const corpo = corpoRevisao(f, estado, extra);
    // A regra da empresa passa de 10% para 5% depois da prévia.
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 5 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const m1 = previaDoErro(await recusaVendo(() => revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: previa.assinaturaCondicoes }), "CONDICOES_MUDARAM", intacto));
    assert.equal(m1.conteudo.pagamento.descontoPercentual, 5, "a prévia nova traz o percentual novo");
    assert.notEqual(m1.conteudo.composicao.valorContratoCentavos, previa.conteudo?.composicao.valorContratoCentavos);
    // O preço do adicional muda depois da prévia nova.
    await mudarPrecoAdicional(40, `adicional_id = (SELECT id FROM adicionais WHERE empresa_id = $1::uuid AND codigo = $2)`, [f.c.empresa, f.adicionalCodigo]);
    const m2 = previaDoErro(await recusaVendo(() => revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: m1.assinaturaCondicoes }), "CONDICOES_MUDARAM", intacto));
    assert.equal(m2.conteudo.adicionais[0].valorUnitarioCentavos, 4_000);
    assert.notEqual(m2.assinaturaCondicoes, m1.assinaturaCondicoes);
    // Com a assinatura atual: aplica o que foi mostrado, e só então o rascunho é descartado.
    const r = await revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: m2.assinaturaCondicoes });
    assert.deepEqual((await conteudoDa(r.versaoId)).composicao, m2.conteudo.composicao as never, "aplica a composição conferida");
    assert.equal(Math.round(Number((await fechamentoDa(pub.propostaId))!.valor_tabela) * 100), m2.conteudo.composicao.totalCentavos);
    assert.equal(await rascunhos(), 0);
    // Repetição pela chave vem antes da assinatura.
    const repetida = await revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: previa.assinaturaCondicoes });
    assert.equal(repetida.repetida, true);
    assert.equal(repetida.versaoId, r.versaoId);
  });
});

test("r3 P2: detalhe traz o salão EFETIVO e a origem; troca do salão na Agenda depois da prévia = 409 CONDICOES_MUDARAM; com a assinatura nova, aplica no salão novo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                   VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
    const pequeno = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Pequeno', 1, 50) RETURNING id`, [f.c.empresa]);
    const grande = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Grande', 2, 120) RETURNING id`, [f.c.empresa]);
    const medio = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Médio', 3, 80) RETURNING id`, [f.c.empresa]);
    const { pub, fe, estado } = await concluida(f, { extra: { salaoId: pequeno } });
    const detalheDe = async () => (await admin().obterProposta(executor(a), T(f.gestao), pub.propostaId)) as unknown as { salaoEfetivo: { id: string; nome: string; origem: string } | null; vigente: { conteudo: { salao: { id: string } | null } } };
    // Sem atribuição da equipe: o salão da proposta.
    assert.deepEqual((await detalheDe()).salaoEfetivo, { id: pequeno, nome: "Pequeno", origem: "PROPOSTA" });

    // A equipe atribui o Médio pela Agenda; a preferência da vigente continua o Pequeno.
    const troca = carregar<typeof import("../../agenda/troca-salao.ts")>("lib/agenda/troca-salao.ts");
    await troca.trocarSalaoDaFesta(executor(a), { empresaId: f.c.empresa, usuarioId: f.c.usuario, requestId: randomUUID() }, String(fe.id), medio);
    const d1 = await detalheDe();
    assert.deepEqual(d1.salaoEfetivo, { id: medio, nome: "Médio", origem: "EQUIPE" }, "abertura com a preferência diferente: o detalhe mostra o efetivo");
    assert.equal(d1.vigente.conteudo.salao?.id, pequeno, "a vigente guarda a preferência");

    // A tela abre (preferência Pequeno no formulário, Médio mostrado), muda só os convidados e confere a prévia.
    const extra = { salaoId: pequeno, convidados: 40, minimoFaturavel: 40 };
    const previa = await pos().previaRevisaoConcluidaNoTenant(executor(a), T(f.gestao), pub.propostaId, entrada(f, extra));
    assert.equal(previa.conteudo?.salao?.id, medio, "a prévia mostra o salão efetivo (Médio)");
    // Depois de abrir a tela, a equipe troca para o Grande pela Agenda.
    await troca.trocarSalaoDaFesta(executor(a), { empresaId: f.c.empresa, usuarioId: f.c.usuario, requestId: randomUUID() }, String(fe.id), grande);
    const corpo = corpoRevisao(f, estado, extra);
    const versaoAntes = (await fechamentoDa(pub.propostaId))!.proposta_versao_id;
    const m = previaDoErro(await recusaVendo(() => revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: previa.assinaturaCondicoes }), "CONDICOES_MUDARAM", async () => {
      const x = (await fechamentoDa(pub.propostaId))!;
      assert.deepEqual([x.proposta_versao_id, x.salao_id, Number(x.convidados)], [versaoAntes, grande, 30], "nada aplicado no instante da recusa");
      assert.equal(await versoes(pub.propostaId), 1);
    }));
    assert.deepEqual(m.conteudo.salao, { id: grande, nome: "Grande" }, "a prévia nova mostra o salão que a equipe pôs");
    assert.deepEqual((await detalheDe()).salaoEfetivo, { id: grande, nome: "Grande", origem: "EQUIPE" });
    const r = await revisar(f, pub.propostaId, { ...corpo, assinaturaCondicoes: m.assinaturaCondicoes });
    const depois = (await fechamentoDa(pub.propostaId))!;
    assert.deepEqual([depois.salao_id, Number(depois.convidados)], [grande, 40]);
    assert.equal((await conteudoDa(r.versaoId) as unknown as { salao: { id: string } }).salao.id, grande);
  });
});
