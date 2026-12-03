/**
 * Versão de referência do contrato (plano da tela simplificada, rev. 4, R3-1): a versão que o topo, o Resumo e a
 * lista de contratos mostram. Uma única regra, sem I/O, usada pela tela e pelo servidor; a lista (fase 2) reproduz a
 * mesma ordem em SQL, com teste de paridade. Não decide ações: o alvo das ações é outra referência.
 *
 * Ordem: 1) vigente apontada pelo fluxo; 2) maior ASSINADA (fluxo ausente ou ponteiro vazio); 3) preparação apontada
 * pelo fluxo (contratação inicial); 4) maior ATIVA; 5) maior de todas, com diagnóstico SEM_VERSAO_VALIDA.
 * Independe da ordem de entrada; ponteiro do fluxo que não pertence às versões informadas é ignorado.
 */
export type VersaoBase = { id: string; numero_versao: number; status: string };
export type FluxoBase = { versao_vigente_id: string | null; versao_em_preparacao_id: string | null } | null | undefined;
export type OrigemReferencia = 'VIGENTE_FLUXO' | 'VIGENTE_LEGADA' | 'PREPARACAO_INICIAL' | 'ATIVA_SEM_FLUXO' | 'SEM_VERSAO_VALIDA';
export type Referencia<V extends VersaoBase> = { versao: V; origem: OrigemReferencia; diagnostico: 'SEM_VERSAO_VALIDA' | null };

export function versaoDeReferencia<V extends VersaoBase>(versoes: readonly V[], fluxo: FluxoBase): Referencia<V> | null {
  if (!versoes.length) return null;
  const ordenadas = [...versoes].sort((a, b) => b.numero_versao - a.numero_versao);
  const porId = (id: string | null | undefined) => (id ? ordenadas.find((v) => v.id === id) : undefined);
  const vigente = porId(fluxo?.versao_vigente_id);
  if (vigente) return { versao: vigente, origem: 'VIGENTE_FLUXO', diagnostico: null };
  const assinada = ordenadas.find((v) => v.status === 'ASSINADA');
  if (assinada) return { versao: assinada, origem: 'VIGENTE_LEGADA', diagnostico: null };
  const preparacao = porId(fluxo?.versao_em_preparacao_id);
  if (preparacao) return { versao: preparacao, origem: 'PREPARACAO_INICIAL', diagnostico: null };
  const ativa = ordenadas.find((v) => v.status === 'ATIVA');
  if (ativa) return { versao: ativa, origem: 'ATIVA_SEM_FLUXO', diagnostico: null };
  return { versao: ordenadas[0], origem: 'SEM_VERSAO_VALIDA', diagnostico: 'SEM_VERSAO_VALIDA' };
}

/**
 * F1a: classificação comum da contratação, usada pela tela, pela lista de contratos e pela fila de contratações.
 * - "sem versão utilizável": contrato AGUARDANDO_ASSINATURA sem vigente, assinada, preparação nem ativa (todas as versões
 *   descartadas antes da primeira formalização). Não é cancelamento: a contratação pode ser retomada.
 * - "cancelado": só o contrato realmente CANCELADO.
 * P2-b do Astra r1 (opção conservadora): só com o registro do fluxo (contrato_fluxos). Contrato antigo sem fluxo no mesmo
 * estado é "sem fluxo": não oferece retomar nem cancelar por aqui; fica "Conferir" com orientação própria.
 */
export const semVersaoUtilizavel = (status: string, origem: OrigemReferencia | null | undefined, temFluxo: boolean) =>
  temFluxo && status === 'AGUARDANDO_ASSINATURA' && origem === 'SEM_VERSAO_VALIDA';
export const semVersaoSemFluxo = (status: string, origem: OrigemReferencia | null | undefined, temFluxo: boolean) =>
  !temFluxo && status === 'AGUARDANDO_ASSINATURA' && origem === 'SEM_VERSAO_VALIDA';
export const contratoCancelado = (status: string) => status === 'CANCELADO';
const SEM_VERSAO_SQL = (c: string) => `${c}.status = 'AGUARDANDO_ASSINATURA'
  AND EXISTS (SELECT 1 FROM contrato_versoes sv WHERE sv.contrato_id = ${c}.id)
  AND NOT EXISTS (SELECT 1 FROM contrato_versoes sv WHERE sv.contrato_id = ${c}.id AND sv.status IN ('ATIVA', 'ASSINADA'))`;
/** Mesma regra em SQL. `c` = contratos, `cf` = contrato_fluxos (pode vir de LEFT JOIN: sem a linha do fluxo, não vale). */
export const semVersaoUtilizavelSql = (c: string, cf: string) => `(${cf}.contrato_id IS NOT NULL AND ${cf}.versao_vigente_id IS NULL AND ${cf}.versao_em_preparacao_id IS NULL
  AND ${SEM_VERSAO_SQL(c)})`;
/** Contrato antigo sem a linha do fluxo e sem versão utilizável (`cf` de LEFT JOIN). */
export const semVersaoSemFluxoSql = (c: string, cf: string) => `(${cf}.contrato_id IS NULL AND ${SEM_VERSAO_SQL(c)})`;
export const contratoCanceladoSql = (c: string) => `(${c}.status = 'CANCELADO')`;
/** Textos comuns do estado "sem versão utilizável" (selo e próximo passo). */
export const ROTULO_SEM_VERSAO = 'Sem versão para assinar';
export const PASSO_RETOMAR = 'Criar nova versão com estes dados';
/** Contrato antigo sem fluxo: orientação própria (tela e fila), sem retomar nem cancelar por aqui. */
export const ORIENTACAO_SEM_FLUXO = 'Contrato antigo sem o registro do fluxo de assinatura e sem versão para assinar. Retomar ou cancelar por aqui não é possível; peça ajuda ao suporte para conferir.';

/**
 * P2 do Astra r2: origem da retomada = a maior versão CANCELADA (descartada). É o mesmo critério do servidor
 * (operarContratoPorContrato/retomar): sem CANCELADA (ex.: só SUBSTITUIDA) não há o que copiar, e a tela, a lista e a
 * fila não oferecem "Criar nova versão com estes dados"; o cancelamento continua disponível.
 */
export function origemDaRetomada<V extends VersaoBase>(versoes: readonly V[]): V | null {
  return [...versoes].sort((a, b) => b.numero_versao - a.numero_versao).find((v) => v.status === 'CANCELADA') ?? null;
}
/** Mesma regra em SQL (`c` = contratos). */
export const existeOrigemDaRetomadaSql = (c: string) =>
  `EXISTS (SELECT 1 FROM contrato_versoes rv WHERE rv.contrato_id = ${c}.id AND rv.status = 'CANCELADA')`;
export const ORIENTACAO_SEM_ORIGEM = 'Nenhuma versão descartada para copiar (as anteriores foram substituídas). Criar nova versão por aqui não é possível; cancele a contratação pelo menu Mais ou peça ajuda ao suporte.';

/** A referência é a versão que vale hoje (assinada), e não uma proposta ainda não assinada. */
export function referenciaVigente(origem: OrigemReferencia) {
  return origem === 'VIGENTE_FLUXO' || origem === 'VIGENTE_LEGADA';
}
