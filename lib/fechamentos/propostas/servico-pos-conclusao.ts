import type { DbExecutor } from "../../db/contracts.ts";
import { exigirGestaoNoTenant, type TenantComprovado } from "../../saas/provar-tenant.ts";
import { diagnosticarSalaoNoDestino, preferidoInstalado, salaoAtivoDoEscopo, TEXTO_MOTIVO_SALAO } from "../../agenda/salao-festa.ts";
import { adquirirLockConfirmacaoAgenda } from "../../disponibilidade/repositories/disponibilidade.repository.ts";
import { faltaEscolha } from "../../comercial/limites-escolhas.ts";
import { registrarEventoHistorico } from "../../clientes/repositories/index.ts";
import { aplicarRevisaoNegociadaNaTransacao } from "../services/fechamento.service.ts";
import { PropostaError } from "./erros.ts";
import { entradaPropostaSchema, publicarSchema, type EntradaProposta, type EntradaPublicacao } from "./esquemas.ts";
import {
  assinaturaCondicoes, auditar, conferirAssinaturaCondicoes, conferirEstado, entrar, estadoDaProposta, exigirPropostasInstaladas, gravarVersaoPublicada, HORARIO_INDISPONIVEL, idCanonico,
  pacoteIdDaEntrada, resolverProposta, serializacaoEstavel, sha256Hex,
  travarProposta, type ConteudoProposta, type ContextoProposta, type EstadoProposta, type FisicoMantido,
} from "./servico-admin.ts";
import { isAvailabilityServiceError } from "../../disponibilidade/services/errors.ts";
import type { TenantLido } from "../../saas/provar-tenant.ts";
import { camposComerciaisDaVersao } from "./servico-publico.ts";
import { situacaoPosConclusao, type SituacaoPosConclusao } from "./situacao-pos-conclusao.ts";

export { situacaoPosConclusao, type EstadoPosConclusao, type SituacaoPosConclusao } from "./situacao-pos-conclusao.ts";

/**
 * Fechamento negociado por link — Etapa 5: revisão das condições DEPOIS da conclusão pela cliente (R2-18, R2-19, R2-20,
 * R3-9, R3-10 do plano). Só a Gestão; só com a proposta CONCLUIDA e o fechamento em AGUARDANDO_CONTRATO, sem contrato e
 * sem pré-reserva em curso. Uma transação: nova versão publicada → vigente da proposta → fechamento (versão, valores,
 * itens, condição, data/horário) → fotografia NEGOCIADA nova. Dados da cliente, aniversariante e tema não mudam; o link
 * da cliente continua "já concluída" (a proposta segue CONCLUIDA).
 */

const MENSAGEM_BLOQUEIO: Record<Exclude<SituacaoPosConclusao, "REVISAVEL">, string> = {
  PRE_RESERVA_EM_CURSO: "Este pedido já tem pré-reserva em andamento (aceite, comprovante ou sinal). As condições não podem mais ser revisadas por aqui.",
  CONTRATO_EMITIDO: "O contrato deste pedido já foi gerado. Para mudar as condições, trate pela tela do contrato.",
  CONTRATO_EM_ASSINATURA: "O contrato deste pedido está em assinatura. Para mudar as condições, trate pela tela do contrato.",
  CONTRATO_ASSINADO: "O contrato deste pedido já foi assinado pelas duas partes. Mudanças seguem pela festa.",
  CANCELADO: "Este pedido foi cancelado. A proposta fica só para consulta.",
  FORA_DE_AGUARDANDO_CONTRATO: "Este pedido já saiu da etapa de aguardar contrato. A proposta fica só para consulta.",
  SEM_FECHAMENTO: "Não há pedido criado por esta proposta.",
};

function recusar(codigo: string, mensagem: string, status = 409, detalhes: Record<string, unknown> | null = null): never {
  throw new PropostaError(codigo, mensagem, status, detalhes);
}

type FechamentoTravado = {
  id: string; status: string; base_preco: string | null; cliente_id: string | null; estabelecimento_id: string | null; salao_id: string | null;
  data_evento: string; horario_inicio: string; horario_fim: string; configuracao_agenda_id: string | null; proposta_versao_id: string | null;
  buffet_status: string | null;
};

type Buffet = "PRESERVADO" | "LIMPO" | "PENDENTE";

export type RespostaRevisaoConcluida = {
  propostaId: string; versaoId: string; numero: number; conteudoHash: string; situacao: "CONCLUIDA"; fechamentoId: string;
  /** PRESERVADO: as escolhas valem para a versão nova; LIMPO: não valiam, o buffet voltou a pendente; PENDENTE: não havia escolhas. */
  buffet: Buffet | null;
  repetida: boolean;
  estado: EstadoProposta;
};

const hhmm = (t: string | null | undefined) => (t ?? "").slice(0, 5);

/**
 * Escolhas da cliente (último retrato do buffet) contra a VERSÃO nova: cada par categoria/item precisa ser opção publicada
 * na versão, e cada categoria respeitar mínimo e máximo. Sem escolha nenhuma, vale se nenhuma categoria exigir mínimo.
 */
async function buffetValeParaVersao(tx: DbExecutor, fechamentoId: string, versaoId: string, c: ConteudoProposta) {
  const escolhas = (await tx.query<{ categoria_id: string; item_id: string }>(
    `SELECT e.categoria_id::text AS categoria_id, e.item_id::text AS item_id
       FROM fechamento_buffet_escolhas e
      WHERE e.snapshot_id = (SELECT s.id FROM fechamento_buffet_snapshots s WHERE s.fechamento_id = $1::uuid AND s.contrato_versao_id IS NULL
                              ORDER BY s.criado_em DESC, s.id DESC LIMIT 1)`, [fechamentoId])).rows;
  const opcoes = new Set((await tx.query<{ par: string }>(
    `SELECT categoria_id::text || ':' || item_id::text AS par FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid`, [versaoId])).rows.map((r) => r.par));
  if (escolhas.some((e) => !opcoes.has(`${e.categoria_id}:${e.item_id}`))) return false;
  const codigoDe = new Map(c.pacoteComposicao.buffet.map((b) => [b.categoriaId, b.codigo]));
  const porCodigo: Record<string, string[]> = {};
  for (const e of escolhas) {
    const codigo = codigoDe.get(e.categoria_id);
    if (!codigo) return false;
    (porCodigo[codigo] ??= []).push(e.item_id);
  }
  const regras = c.pacoteComposicao.buffet.map((b) => ({ codigo: b.codigo, nome: b.nome, min: b.escolhasMin, max: b.escolhasMax }));
  if (regras.some((r) => (porCodigo[r.codigo]?.length ?? 0) > r.max)) return false;
  return faltaEscolha(regras, porCodigo) === null;
}

type FechamentoDoPlano = Pick<FechamentoTravado, "id" | "estabelecimento_id" | "salao_id" | "data_evento" | "horario_inicio" | "horario_fim"
  | "configuracao_agenda_id">;

/** Plano da revisão: entrada com o salão efetivo, se o físico muda e o salão atribuído pela equipe (se houver). */
export type PlanoRevisao = { entrada: EntradaProposta; fisicoIgual: boolean; equipe: { id: string; nome: string; ativo: boolean } | null };

/**
 * r2 (Astra r1 P2): salão efetivo com a mesma precedência da emissão (escolherSalaoParaEmissao): o atribuído pela equipe
 * (fechamentos.salao_id, B7 avulsa) → a sala garantida de uma pré-reserva (não existe com o pedido REVISAVEL: garantia
 * ativa bloqueia) → a preferência da cliente (o salão da proposta) → o automático. Só lê.
 * Com salão da equipe, a revisão não troca o salão: pedir um terceiro salão é recusado (a troca é pela Agenda); manter o
 * da proposta ou o da equipe vale como manter o atribuído, que é validado para o novo destino, pacote e convidados.
 */
export async function planejarRevisao(tx: DbExecutor, empresaId: string, fechamento: FechamentoDoPlano, atual: ConteudoProposta,
  entrada: EntradaProposta): Promise<PlanoRevisao> {
  let equipe: PlanoRevisao["equipe"] = null;
  if (fechamento.salao_id) {
    const pedido = entrada.salaoId ? entrada.salaoId.toLowerCase() : null;
    if (pedido && pedido !== fechamento.salao_id && pedido !== (atual.salao?.id ?? null)) {
      recusar("SALAO_ATRIBUIDO_PELA_EQUIPE", "O salão deste pedido foi atribuído pela equipe e não muda pela revisão. Para trocar o salão, use a Agenda.", 409,
        { salaoId: fechamento.salao_id });
    }
    const ativo = await salaoAtivoDoEscopo(tx, empresaId, fechamento.estabelecimento_id, fechamento.salao_id);
    equipe = ativo ? { ...ativo, ativo: true } : { id: fechamento.salao_id, nome: "atribuído", ativo: false };
  }
  const efetiva: EntradaProposta = equipe ? { ...entrada, salaoId: equipe.id } : entrada;
  const fisicoIgual = entrada.data === fechamento.data_evento && entrada.data === atual.data
    && hhmm(entrada.inicio) === hhmm(fechamento.horario_inicio) && hhmm(entrada.fim) === hhmm(fechamento.horario_fim)
    && entrada.configuracaoId === (fechamento.configuracao_agenda_id ?? atual.configuracaoId)
    && entrada.ajusteMinutos === atual.ajusteMinutos
    && (equipe ? equipe.ativo : (entrada.salaoId ?? null) === (atual.salao?.id ?? null))
    && entrada.convidados === atual.convidados.reais;
  return { entrada: efetiva, fisicoIgual, equipe };
}

/**
 * Resolve a versão nova pelo plano. Físico igual: reaproveita período e salão (o da equipe, se houver). Pacote novo muda
 * duração e capacidade: revalida o físico (com `travarData`, a data na aplicação). O salão da equipe que não serve ao
 * destino é recusado com o motivo e o caminho da Agenda (nunca vira outro salão).
 */
export async function resolverRevisao(tx: DbExecutor, empresaId: string, fechamento: FechamentoDoPlano, atual: ConteudoProposta, plano: PlanoRevisao,
  travarData: ((data: string) => Promise<unknown>) | null) {
  const fisicoMantido: FisicoMantido | null = plano.fisicoIgual
    ? { periodoNome: atual.periodoNome, salao: plano.equipe ? { id: plano.equipe.id, nome: plano.equipe.nome } : atual.salao }
    : null;
  try {
    let r = await resolverProposta(tx, empresaId, plano.entrada, fisicoMantido);
    if (fisicoMantido && r.pacoteId !== atual.pacote.id) {
      if (travarData) await travarData(plano.entrada.data);
      r = await resolverProposta(tx, empresaId, plano.entrada, null);
    }
    return r;
  } catch (erro) {
    if (plano.equipe && erro instanceof PropostaError && (erro.code === "SALAO_NAO_SERVE" || erro.code === "SALAO_NAO_SE_APLICA")) {
      const e = plano.entrada;
      const pacoteId = await pacoteIdDaEntrada(tx, empresaId, e.pacote);
      const motivo = pacoteId ? await diagnosticarSalaoNoDestino(tx, { fechamentoId: fechamento.id, data: e.data, inicio: e.inicio, fim: e.fim,
        configuracaoId: e.configuracaoId, pacoteId, empresaId, estabelecimentoId: fechamento.estabelecimento_id, convidados: e.convidados }, plano.equipe.id) : null;
      const nome = plano.equipe.ativo ? `O salão ${plano.equipe.nome}` : "O salão atribuído";
      recusar("SALAO_ATRIBUIDO_NAO_SERVE",
        `${nome} foi atribuído pela equipe e não serve às novas condições${motivo ? ` (${TEXTO_MOTIVO_SALAO[motivo]})` : ""}. Para trocar o salão, use a Agenda.`, 409,
        { salaoId: plano.equipe.id, motivo });
    }
    throw erro;
  }
}

/** Apaga as versões não publicadas da proposta (a 151 só protege as publicadas) e devolve quais eram, para a auditoria. */
async function descartarRascunhos(tx: DbExecutor, empresaId: string, propostaId: string) {
  const linhas = (await tx.query<{ id: string; numero: number; preparado_por: string | null }>(
    `SELECT id::text AS id, numero, preparado_por::text AS preparado_por FROM proposta_fechamento_versoes
      WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid AND NOT publicada ORDER BY numero FOR UPDATE`, [empresaId, propostaId])).rows;
  if (!linhas.length) return [];
  const ids = linhas.map((l) => l.id);
  await tx.query(`DELETE FROM proposta_fechamento_versao_adicionais WHERE empresa_id = $1::uuid AND versao_id = ANY($2::uuid[])`, [empresaId, ids]);
  await tx.query(`DELETE FROM proposta_fechamento_versao_buffet WHERE empresa_id = $1::uuid AND versao_id = ANY($2::uuid[])`, [empresaId, ids]);
  await tx.query(`DELETE FROM proposta_fechamento_versoes WHERE empresa_id = $1::uuid AND id = ANY($2::uuid[]) AND NOT publicada`, [empresaId, ids]);
  return linhas.map((l) => ({ versaoId: l.id, numero: l.numero, preparadoPor: l.preparado_por }));
}

/**
 * Revisão da proposta CONCLUIDA. Ordem (R2-19): Gestão → empresa (prova do tenant, FOR UPDATE) → configuração da agenda
 * (entrar) → proposta FOR UPDATE → fechamento FOR UPDATE → repetição (chave) → estadoEsperado → situação relida sob as
 * travas (contrato, pré-reserva, status) → nome de referência → datas de origem e destino em ordem → revalidação física só
 * se o físico mudar → unidade invariante → versão publicada → vigente → fechamento → buffet → salão preferido → histórico.
 */
export async function revisarPropostaConcluida(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta): Promise<RespostaRevisaoConcluida> {
  propostaId = idCanonico(propostaId);
  const entradaPub: EntradaPublicacao = publicarSchema.parse(raw);
  exigirGestaoNoTenant(tenant, "Só a Gestão revisa as condições de uma proposta concluída.");
  await entrar(tx, tenant);
  const empresaId = tenant.empresaComprovada;
  const proposta = await travarProposta(tx, empresaId, propostaId);
  const fechamento = (await tx.query<FechamentoTravado>(
    `SELECT id::text AS id, status, base_preco, cliente_id::text AS cliente_id, estabelecimento_id::text AS estabelecimento_id,
            salao_id::text AS salao_id, data_evento::text AS data_evento, horario_inicio::text AS horario_inicio,
            horario_fim::text AS horario_fim, configuracao_agenda_id::text AS configuracao_agenda_id,
            proposta_versao_id::text AS proposta_versao_id, buffet_status
       FROM fechamentos WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid FOR UPDATE`, [empresaId, propostaId])).rows[0] ?? null;

  // r3: a assinatura das condições conferidas fica fora do resumo da repetição (a repetição pela chave vem antes).
  const { chavePublicacao, estadoEsperado, assinaturaCondicoes: conferida, ...entrada } = entradaPub;
  const chaveHash = sha256Hex(chavePublicacao);
  const resumo = sha256Hex(serializacaoEstavel({ operacao: "REVISAR_CONCLUIDA", propostaId, estadoEsperado, entrada }));
  const anterior = (await tx.query<{ id: string; numero: number; conteudo_hash: string; resumo_entradas: string }>(
    `SELECT id::text AS id, numero, conteudo_hash, resumo_entradas FROM proposta_fechamento_versoes
      WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid AND chave_publicacao = $3 AND publicada`, [empresaId, propostaId, chaveHash])).rows[0];
  if (anterior) {
    if (anterior.resumo_entradas !== resumo) recusar("CHAVE_PUBLICACAO_REUTILIZADA", "Esta chave de publicação já foi usada com outro conteúdo.", 409);
    const estadoAtual = await estadoDaProposta(tx, empresaId, propostaId);
    if (!estadoAtual || !fechamento) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
    const buffet = (await tx.query<{ buffet: Buffet | null }>(
      `SELECT dados_depois->>'buffet' AS buffet FROM auditoria
        WHERE entidade_tipo = 'PROPOSTA_FECHAMENTO' AND entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_REVISADA_APOS_CONCLUSAO'
          AND dados_depois->>'versaoVigenteId' = $2 ORDER BY criado_em DESC LIMIT 1`, [propostaId, anterior.id])).rows[0]?.buffet ?? null;
    return { propostaId, versaoId: anterior.id, numero: anterior.numero, conteudoHash: anterior.conteudo_hash, situacao: "CONCLUIDA",
      fechamentoId: fechamento.id, buffet, repetida: true, estado: estadoAtual };
  }

  await conferirEstado(tx, empresaId, propostaId, estadoEsperado);
  // r2 (Astra r1 P3): estado conferido e situação não elegível = REVISAO_POS_CONCLUSAO_BLOQUEADA com a situação da proposta;
  // PROPOSTA_ALTERADA fica só para os quatro campos desatualizados (acima).
  if (proposta.situacao !== "CONCLUIDA") {
    recusar("REVISAO_POS_CONCLUSAO_BLOQUEADA", "Só proposta concluída pela cliente recebe esta revisão.", 409, { situacaoProposta: proposta.situacao });
  }
  // Situação relida SOB as travas da proposta e do fechamento: contrato, pré-reserva e status (R3-10).
  const pos = await situacaoPosConclusao(tx, empresaId, propostaId);
  if (pos.situacao !== "REVISAVEL" || !fechamento) {
    recusar("REVISAO_POS_CONCLUSAO_BLOQUEADA", MENSAGEM_BLOQUEIO[pos.situacao as Exclude<SituacaoPosConclusao, "REVISAVEL">] ?? "Revisão indisponível.", 409,
      { situacaoFechamento: pos.situacao, fechamentoId: pos.fechamentoId, contratoId: pos.contratoId, festaId: pos.festaId });
  }
  if (fechamento.base_preco !== "NEGOCIADA") recusar("REVISAO_POS_CONCLUSAO_BLOQUEADA", "Este pedido não é negociado.", 409, { situacaoFechamento: "FORA_DE_AGUARDANDO_CONTRATO" });
  // A 151 não deixa a proposta concluída mudar de nome: a tela envia o mesmo.
  if (entrada.nomeReferencia !== proposta.nome_referencia) {
    recusar("NOME_REFERENCIA_FIXO", "O nome de referência de uma proposta concluída não muda.", 409);
  }

  const vigente = (await tx.query<{ id: string; conteudo: ConteudoProposta; estabelecimento_id: string | null }>(
    `SELECT id::text AS id, conteudo, estabelecimento_id::text AS estabelecimento_id FROM proposta_fechamento_versoes
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND publicada`, [proposta.versao_vigente_id, empresaId])).rows[0];
  if (!vigente) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  const atual = vigente.conteudo;

  // Unidade invariante (R3-9), antes de qualquer leitura de agenda: unidade pedida diferente da do fechamento.
  if (entrada.unidadeId && entrada.unidadeId.toLowerCase() !== (fechamento.estabelecimento_id ?? "")
    && !(fechamento.estabelecimento_id === null && atual.unidade?.id === entrada.unidadeId.toLowerCase())) {
    recusar("UNIDADE_INVARIANTE", "A unidade de um pedido concluído não muda. Para outra unidade, cancele e faça uma nova proposta.", 409);
  }

  // Físico (data, horário, configuração, ajuste, salão efetivo e convidados) e salão atribuído pela equipe: o mesmo plano
  // da prévia da concluída. Com o físico mudando, trava as datas de origem e destino em ordem estável antes de revalidar.
  const plano = await planejarRevisao(tx, empresaId, fechamento, atual, entrada);
  if (!plano.fisicoIgual) {
    for (const data of [...new Set([fechamento.data_evento, entrada.data])].sort()) await adquirirLockConfirmacaoAgenda(data, tx);
  }
  const r = await resolverRevisao(tx, empresaId, fechamento, atual, plano, (data) => adquirirLockConfirmacaoAgenda(data, tx));
  if ((r.estabelecimentoId ?? null) !== (fechamento.estabelecimento_id ?? null) || (r.estabelecimentoId ?? null) !== (vigente.estabelecimento_id ?? null)) {
    recusar("UNIDADE_INVARIANTE", "A unidade de um pedido concluído não muda. Para outra unidade, cancele e faça uma nova proposta.", 409);
  }
  // r3 (Astra r2 P1/P2): o pedido só recebe o que a Gestão conferiu na prévia (valores, regra de pagamento, preços e o salão
  // efetivo, inclusive uma troca na Agenda depois da prévia). Antes de descartar rascunho e de gravar: nada muda no 409.
  conferirAssinaturaCondicoes(r.conteudo, conferida, r.avisoPrazoPix);

  // r2 (Astra r1 P1): um rascunho pendente só pode ser anterior à conclusão (salvar rascunho recusa a CONCLUIDA). Ele não
  // é lido nem consumido: é descartado aqui, e a versão nova nasce da vigente, com a autoria de quem revisa.
  const descartados = await descartarRascunhos(tx, empresaId, propostaId);

  // Ordem da 151: versão publicada → vigente da proposta (só ela muda na CONCLUIDA) → fechamento.
  const { versao, conteudoHash } = await gravarVersaoPublicada(tx, tenant, propostaId, proposta.versao_vigente_id, r, chaveHash, resumo);
  await tx.query(`UPDATE propostas_fechamento SET versao_vigente_id = $3::uuid WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [propostaId, empresaId, versao.id]);

  let buffet: Buffet = "PENDENTE";
  if (fechamento.buffet_status && fechamento.buffet_status !== "PENDENTE") {
    buffet = (await buffetValeParaVersao(tx, fechamento.id, versao.id, r.conteudo)) ? "PRESERVADO" : "LIMPO";
  }
  const comerciais = await camposComerciaisDaVersao(tx, empresaId,
    { id: versao.id, pacote_id: r.pacoteId, tabela_preco_id: r.tabelaPrecoId, preco_pacote_id: r.precoPacoteId }, r.conteudo);
  await aplicarRevisaoNegociadaNaTransacao({
    ...comerciais, fechamentoId: fechamento.id, limparBuffet: buffet === "LIMPO",
    motivo: "Revisão da proposta negociada depois da conclusão.", atorUsuarioId: tenant.usuarioId,
  }, tx);
  // LIMPO: o fechamento volta a PENDENTE com os campos do buffet vazios (aplicarRevisaoNegociadaNaTransacao). O retrato das
  // escolhas da conclusão fica como histórico; nenhum leitor usa o retrato como estado vigente, e com o status PENDENTE a
  // próxima revisão nem o consulta.
  // Preferência da cliente = salão da proposta. Com salão atribuído pela equipe (que vem antes na emissão), a preferência
  // fica como estava: a revisão nunca grava fechamentos.salao_id nem troca a escolha de ninguém.
  if (!plano.equipe && await preferidoInstalado(tx)) {
    await tx.query(`UPDATE fechamentos SET salao_preferido_id = $2::uuid WHERE id = $1::uuid`, [fechamento.id, r.conteudo.salao?.id ?? null]);
  }

  if (fechamento.cliente_id) {
    await registrarEventoHistorico({
      clienteId: fechamento.cliente_id, clienteOrigemId: fechamento.cliente_id, tipoEvento: "FECHAMENTO_REVISADO", origem: "PROPOSTA_FECHAMENTO",
      entidadeTipo: "FECHAMENTO", entidadeId: fechamento.id,
      detalhe: buffet === "LIMPO"
        ? "Condições da proposta negociada revisadas pelo buffet; as escolhas do buffet voltaram a pendente."
        : "Condições da proposta negociada revisadas pelo buffet.",
      metadata: { propostaId, versaoId: versao.id, numero: versao.numero, buffet },
    }, tx);
  }
  await auditar(tx, tenant, ctx, "PROPOSTA_FECHAMENTO_REVISADA_APOS_CONCLUSAO", propostaId,
    { situacao: "CONCLUIDA", versaoVigenteId: proposta.versao_vigente_id, fechamentoId: fechamento.id,
      valorContratoCentavos: atual.composicao.valorContratoCentavos, data: atual.data, inicio: atual.inicio, fim: atual.fim },
    { situacao: "CONCLUIDA", versaoVigenteId: versao.id, numero: versao.numero, conteudoHash, fechamentoId: fechamento.id, buffet,
      rascunhosDescartados: descartados, salaoAtribuidoPelaEquipe: plano.equipe?.id ?? null,
      valorContratoCentavos: r.conteudo.composicao.valorContratoCentavos, data: r.conteudo.data, inicio: r.conteudo.inicio, fim: r.conteudo.fim });
  const estado = await estadoDaProposta(tx, empresaId, propostaId);
  if (!estado) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return { propostaId, versaoId: versao.id, numero: versao.numero, conteudoHash, situacao: "CONCLUIDA", fechamentoId: fechamento.id, buffet,
    repetida: false, estado };
}

/**
 * r2 (Astra r1 P3): prévia SÓ LEITURA da revisão da concluída, no contexto da proposta: o mesmo plano da aplicação
 * (salão efetivo e critério de mudança física). Físico igual: não revalida a disponibilidade (como a aplicação), então
 * uma mudança só comercial mostra antes e depois mesmo com o horário ocupado por outro pedido depois da conclusão.
 * Sem travas de data (leitura); a aplicação revalida tudo sob as travas.
 */
export async function previaRevisaoConcluidaNoTenant(tx: DbExecutor, tenant: TenantLido, propostaId: string, raw: unknown) {
  propostaId = idCanonico(propostaId);
  const entrada = entradaPropostaSchema.parse(raw);
  await exigirPropostasInstaladas(tx);
  const empresaId = tenant.empresaComprovada;
  const proposta = (await tx.query<{ situacao: string; versao_vigente_id: string | null }>(
    `SELECT situacao, versao_vigente_id::text AS versao_vigente_id FROM propostas_fechamento WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [propostaId, empresaId])).rows[0];
  if (!proposta) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  if (proposta.situacao !== "CONCLUIDA") {
    recusar("REVISAO_POS_CONCLUSAO_BLOQUEADA", "Só proposta concluída pela cliente recebe esta revisão.", 409, { situacaoProposta: proposta.situacao });
  }
  const fechamento = (await tx.query<FechamentoDoPlano>(
    `SELECT id::text AS id, estabelecimento_id::text AS estabelecimento_id, salao_id::text AS salao_id, data_evento::text AS data_evento,
            horario_inicio::text AS horario_inicio, horario_fim::text AS horario_fim, configuracao_agenda_id::text AS configuracao_agenda_id
       FROM fechamentos WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid`, [empresaId, propostaId])).rows[0];
  const vigente = (await tx.query<{ conteudo: ConteudoProposta }>(
    `SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid AND empresa_id = $2::uuid AND publicada`,
    [proposta.versao_vigente_id, empresaId])).rows[0];
  if (!fechamento || !vigente) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  try {
    const plano = await planejarRevisao(tx, empresaId, fechamento, vigente.conteudo, entrada);
    const r = await resolverRevisao(tx, empresaId, fechamento, vigente.conteudo, plano, null);
    return { horario: { situacao: "LIVRE" as const, mensagem: null }, conteudo: r.conteudo, assinaturaCondicoes: assinaturaCondicoes(r.conteudo), avisoPrazoPix: r.avisoPrazoPix };
  } catch (erro) {
    if (!isAvailabilityServiceError(erro) && !(erro instanceof PropostaError)) throw erro;
    if (!HORARIO_INDISPONIVEL.has(erro.code)) throw erro;
    return { horario: { situacao: "OCUPADO" as const, mensagem: erro.message }, conteudo: null, assinaturaCondicoes: null };
  }
}
