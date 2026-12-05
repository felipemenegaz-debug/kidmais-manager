import type { DbExecutor } from '../db/contracts';
import { TITULO_REVISAR_PROPOSTA, enderecoRevisarPropostaSeLigado, fechamentoNegociadoNoAmbiente } from './propostas/revisar-proposta.ts';
import { ORIENTACAO_SEM_FLUXO, ORIENTACAO_SEM_ORIGEM, PASSO_RETOMAR, existeOrigemDaRetomadaSql, semVersaoSemFluxoSql, semVersaoUtilizavelSql } from '../contratos/versao-referencia.ts';
import { ORIGEM_POR_PRIORIDADE, PRIORIDADE_REFERENCIA_SQL } from '../contratos/services/lista-contratos.ts';
import { situacaoDoContrato, type Selo } from '../contratos/situacao-contrato.ts';

export const estadosEmContratacao = ['RASCUNHO', 'AGUARDANDO_APROVACAO', 'APROVADO', 'AGUARDANDO_CONTRATO', 'CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO', 'CONFIRMADO'];
export type ContratacaoRow = {
    id: string; clienteId: string | null; cliente: string; clienteStatus: string | null; data: string; inicio: string; fim: string;
    pacote: string; convidados: number; criadoEm: string; status: string; formaPagamento: string | null;
    contratoId: string | null; contratoStatus: string | null; versaoId: string | null;
    edicaoEstado: string | null; documentoRevisado: boolean; valorContratual: string | null; temFesta: boolean;
    /** F1a: AGUARDANDO_ASSINATURA sem versão utilizável (mesma regra da lista e da tela). */
    semVersaoUtilizavel?: boolean;
    /** P2-b do Astra r1: contrato antigo sem contrato_fluxos no mesmo estado — "Conferir", sem retomar nem cancelar. */
    semVersaoSemFluxo?: boolean;
    /** P2 do Astra r2: há versão CANCELADA para copiar (mesmo critério do servidor e da tela). */
    retomavel?: boolean;
    /**
     * F5 (D-F5-1): entradas de `situacaoDoContrato`, as mesmas da lista de contratos. `prioridadeRef` nula = contrato sem
     * versões; `estadoReferencia` = edição da versão de referência; `estadoPreparacao` = edição da preparação do fluxo.
     */
    prioridadeRef: number | null; estadoReferencia: string | null; estadoPreparacao: string | null; temFluxo: boolean; temVigente: boolean;
    /** Etapa 5 (151): base de preço do pedido e a proposta que o criou; só o NEGOCIADA tem proposta. */
    basePreco?: string | null;
    propostaId?: string | null;
};
type SoDaConsulta = 'temFesta' | 'documentoRevisado' | 'semVersaoUtilizavel' | 'semVersaoSemFluxo' | 'retomavel' | 'prioridadeRef' | 'estadoReferencia' | 'estadoPreparacao' | 'temFluxo' | 'temVigente' | 'basePreco' | 'propostaId';
/** `tomSituacao`: com contrato, o tom do selo comum; sem contrato, nulo (regra própria do fechamento). */
export type Contratacao = Omit<ContratacaoRow, SoDaConsulta> & {
    situacao: string; tomSituacao: Selo['tom'] | null; proximoPasso: string; acao: { titulo: string; href: string }; acessoPublico: string | null;
    /**
     * Etapa 5: pedido NEGOCIADO sem contrato, com a chave ligada. Pacote, data, convidados e valores mudam pela proposta.
     * r2 (Astra r1 P2): a chave só existe quando há link; TABELA (e a chave desligada) mantêm o formato anterior.
     */
    revisarProposta?: { titulo: string; href: string };
};

/** Presentation only. Never advances a contract, creates Festa or reserves an interval. */
export function classificarContratacao(row: ContratacaoRow, negociadoLigado = fechamentoNegociadoNoAmbiente()): Contratacao | null {
    if (row.temFesta || row.contratoStatus === 'CANCELADO' || (row.edicaoEstado === 'CANCELADA' && row.contratoStatus !== 'ASSINADO' && !row.semVersaoUtilizavel && !row.semVersaoSemFluxo) || !estadosEmContratacao.includes(row.status)) return null;
    let situacao = 'Fechamento em preparação', titulo = 'Abrir revisão', proximoPasso = 'Conferir os dados do fechamento.';
    const href = row.contratoId
        ? `/admin/contratos?contratoId=${encodeURIComponent(row.contratoId)}${row.versaoId ? `&versaoId=${encodeURIComponent(row.versaoId)}` : ''}`
        : `/admin/fechamentos/${encodeURIComponent(row.id)}/revisao`;
    let acessoPublico: string | null = null, tomSituacao: Selo['tom'] | null = null;
    if (row.contratoId) {
        // F5 (D-F5-1): o selo é o mesmo da lista de contratos e do topo da tela do contrato (situacaoDoContrato). Aqui
        // ficam só o próximo passo e a ação, que dependem da versão que a fila abre.
        const selo = situacaoDoContrato({ status: row.contratoStatus ?? '', origem: ORIGEM_POR_PRIORIDADE[row.prioridadeRef ?? 5],
            temVersao: row.prioridadeRef != null, temFluxo: row.temFluxo, temVigente: row.temVigente,
            estadoPreparacao: row.estadoPreparacao, estadoReferencia: row.estadoReferencia }).selo;
        situacao = selo.texto; tomSituacao = selo.tom;
        titulo = 'Abrir contrato';
        proximoPasso = 'Conferir o contrato e preparar o documento para assinatura.';
        if (row.semVersaoUtilizavel) {
            // P2 do Astra r2: retomar só com versão descartada para copiar (existeOrigemDaRetomadaSql = origemDaRetomada).
            if (row.retomavel) {
                titulo = PASSO_RETOMAR;
                proximoPasso = 'Abrir o contrato e criar nova versão com os dados da versão descartada.';
            } else proximoPasso = ORIENTACAO_SEM_ORIGEM;
        } else if (row.semVersaoSemFluxo) {
            proximoPasso = ORIENTACAO_SEM_FLUXO;
        } else if (row.edicaoEstado === 'AGUARDANDO_CLIENTE') {
            proximoPasso = 'Acompanhar a assinatura do cliente pelo acesso público.';
            acessoPublico = `/contrato/${encodeURIComponent(row.contratoId)}`;
        } else if (row.edicaoEstado === 'ASSINADA_KIDMAIS') {
            proximoPasso = 'Liberar o contrato para assinatura do cliente.';
        } else if (row.edicaoEstado === 'EM_ELABORACAO' && row.documentoRevisado) {
            titulo = 'Assinar pelo buffet';
            proximoPasso = 'Abrir o contrato e concluir a assinatura administrativa.';
        } else if (row.edicaoEstado === 'EM_ELABORACAO') {
            // Contrato ou revisão em elaboração: o passo padrão (conferir e preparar o documento).
        } else if (row.contratoStatus === 'ASSINADO') {
            proximoPasso = 'Solicitar verificação operacional da Festa. Não gerar outro contrato.';
        } else if (row.edicaoEstado === 'CANCELADA') {
            proximoPasso = 'Conferir o contrato antes de retomar a contratação.';
        }
    } else if (row.status === 'AGUARDANDO_APROVACAO') {
        situacao = 'Aguardando aprovação comercial';
        titulo = 'Revisar proposta';
        proximoPasso = 'Conferir a proposta e aprovar ou recusar a condição comercial.';
    } else if (row.status === 'AGUARDANDO_CONTRATO') {
        situacao = 'Aguardando contrato';
        titulo = 'Gerar contrato';
        proximoPasso = 'Abrir a revisão e conferir os dados antes de gerar o contrato.';
    } else if (row.status === 'APROVADO') {
        situacao = 'Proposta aprovada';
        proximoPasso = 'Conferir o fechamento aprovado e seu próximo passo contratual.';
    } else if (['CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO', 'CONFIRMADO'].includes(row.status)) {
        situacao = 'Vínculo contratual pendente de verificação';
        proximoPasso = 'Conferir o fechamento; não criar uma contratação duplicada.';
    }
    // Etapa 5: o pedido negociado muda pela proposta (a edição e a revisão inicial recalculam pela tabela e recusam com
    // FECHAMENTO_NEGOCIADO). Com contrato, a revisão da proposta está bloqueada e o caminho é o contrato.
    // r2: com a chave FECHAMENTO_NEGOCIADO_ENABLED desligada, nenhum link (a página responderia 404) e o aviso diz por quê.
    const negociadoSemContrato = row.basePreco === 'NEGOCIADA' && !row.contratoId;
    const hrefRevisar = negociadoSemContrato ? enderecoRevisarPropostaSeLigado(row.propostaId ?? null, negociadoLigado) : null;
    if (negociadoSemContrato && row.status === 'AGUARDANDO_CONTRATO')
        proximoPasso = hrefRevisar
            ? 'Gerar o contrato com o valor negociado. Para mudar pacote, data, convidados ou valores, use "Revisar proposta".'
            : 'Gerar o contrato com o valor negociado. As condições negociadas só mudam pelo fechamento negociado, que está desligado no momento.';
    // Explicit DTO: no CPF, tokens, signatures, full snapshot or document payload.
    return { id: row.id, clienteId: row.clienteId, cliente: row.cliente, clienteStatus: row.clienteStatus, data: row.data, inicio: row.inicio, fim: row.fim,
        pacote: row.pacote, convidados: row.convidados, criadoEm: row.criadoEm, status: row.status,
        formaPagamento: row.formaPagamento, contratoId: row.contratoId, contratoStatus: row.contratoStatus,
        versaoId: row.versaoId, edicaoEstado: row.edicaoEstado, valorContratual: row.valorContratual,
        situacao, tomSituacao, proximoPasso, acao: { titulo, href }, acessoPublico,
        ...(hrefRevisar ? { revisarProposta: { titulo: TITULO_REVISAR_PROPOSTA, href: hrefRevisar } } : {}) };
}

/** Sem versão utilizável: a fila aponta para a última versão (a descartada), não para versao_atual. */
const SEM_VERSAO = semVersaoUtilizavelSql('c', 'cf');
export const contratacoesSql = `WITH fila AS (
 SELECT f.id, cl.id AS "clienteId", COALESCE(cl.nome_completo,'Cliente não vinculado') AS cliente, cl.status AS "clienteStatus",
 f.data_evento::text AS data, f.horario_inicio::text AS inicio, f.horario_fim::text AS fim,
 COALESCE(p.nome,'Pacote não informado') AS pacote, f.convidados,
 f.criado_em::text AS "criadoEm", f.status, f.forma_pagamento_pretendida AS "formaPagamento",
 c.id AS "contratoId", c.status AS "contratoStatus", v.id AS "versaoId", e.estado AS "edicaoEstado",
 (e.documento_revisado_id IS NOT NULL) AS "documentoRevisado",
 v.snapshot->'comercial'->>'valorFinalContrato' AS "valorContratual",
 EXISTS(SELECT 1 FROM public.festas ft WHERE ft.contrato_id=c.id) AS "temFesta",
 COALESCE(${SEM_VERSAO}, false) AS "semVersaoUtilizavel",
 COALESCE(${semVersaoSemFluxoSql('c', 'cf')}, false) AS "semVersaoSemFluxo",
 COALESCE(${existeOrigemDaRetomadaSql('c')}, false) AS "retomavel",
 ref.prioridade AS "prioridadeRef", ref.estado AS "estadoReferencia", prep.estado AS "estadoPreparacao",
 (cf.contrato_id IS NOT NULL) AS "temFluxo", (cf.versao_vigente_id IS NOT NULL) AS "temVigente",
 to_jsonb(f)->>'base_preco' AS "basePreco", to_jsonb(f)->>'proposta_id' AS "propostaId"
 FROM public.fechamentos f
 LEFT JOIN public.clientes cl ON cl.id=f.cliente_id AND cl.empresa_id=$3::uuid
 LEFT JOIN public.pacotes p ON p.id=f.pacote_id
 LEFT JOIN public.contratos c ON c.fechamento_id=f.id
 LEFT JOIN public.contrato_fluxos cf ON cf.contrato_id=c.id
 -- F5: versão de referência pela MESMA ordem da lista de contratos (PRIORIDADE_REFERENCIA_SQL), para o selo comum.
 LEFT JOIN LATERAL (SELECT ${PRIORIDADE_REFERENCIA_SQL} AS prioridade, re.estado
   FROM public.contrato_versoes v LEFT JOIN public.contrato_edicoes re ON re.contrato_versao_id=v.id
  WHERE v.contrato_id=c.id ORDER BY prioridade, v.numero_versao DESC LIMIT 1) ref ON true
 LEFT JOIN public.contrato_edicoes prep ON prep.contrato_versao_id=cf.versao_em_preparacao_id
 LEFT JOIN public.contrato_versoes v ON v.contrato_id=c.id AND
 (v.id=COALESCE(cf.versao_em_preparacao_id,cf.versao_vigente_id)
  OR (cf.versao_em_preparacao_id IS NULL AND cf.versao_vigente_id IS NULL AND v.numero_versao=CASE WHEN ${SEM_VERSAO} THEN (SELECT max(uv.numero_versao) FROM public.contrato_versoes uv WHERE uv.contrato_id=c.id) ELSE c.versao_atual END))
 LEFT JOIN public.contrato_edicoes e ON e.contrato_versao_id=v.id
 WHERE f.empresa_id=$3::uuid AND f.status=ANY($1::text[]) AND ($2::uuid IS NULL OR cl.id=$2::uuid)
 ) SELECT * FROM fila WHERE NOT "temFesta" AND "contratoStatus" IS DISTINCT FROM 'CANCELADO'
 ORDER BY data,inicio,"criadoEm",id`;

/**
 * Fila do tenant comprovado. `empresaId` filtra fechamentos.empresa_id (054) na consulta;
 * fechamento de outra empresa ou legado sem empresa não aparece, nem pelo clienteId.
 */
export async function listarContratacoes(tx: DbExecutor, empresaId: string, clienteId?: string): Promise<Contratacao[]> {
    if (typeof empresaId !== 'string' || empresaId === '') throw new Error('Empresa administrativa não comprovada.');
    const result = await tx.query<ContratacaoRow>(contratacoesSql, [estadosEmContratacao, clienteId ?? null, empresaId]);
    return result.rows.map((r) => classificarContratacao(r)).filter((r): r is Contratacao => r !== null);
}

export async function listarContratacoesParaGerar(tx: DbExecutor, empresaId: string, clienteId?: string): Promise<Contratacao[]> {
    const contratacoes = await listarContratacoes(tx, empresaId, clienteId);
    return contratacoes.filter((c) => c.contratoId === null && (c.status === 'AGUARDANDO_CONTRATO' || c.status === 'APROVADO'));
}
