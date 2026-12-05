import { ROTULO_SEM_VERSAO, contratoCancelado, semVersaoUtilizavel, type OrigemReferencia } from './versao-referencia.ts';

/**
 * F5 (plano "fluxo de contratos simplificado", seção 20): a situação do contrato é calculada por esta função só, com as
 * mesmas entradas, na lista de contratos, na ficha da cliente (contratações em andamento) e no topo da tela do contrato.
 * Sem banco e sem I/O. "Para gerar" (fechamento sem contrato) tem regra própria e não passa por aqui.
 *
 * Entradas (as mesmas colunas que a lista já lê):
 * - `status`: contratos.status.
 * - `origem`: origem da versão de referência (`versaoDeReferencia` / `PRIORIDADE_REFERENCIA_SQL`).
 * - `temVersao`: o contrato tem ao menos uma versão (sem versões: origem SEM_VERSAO_VALIDA, selo "Conferir").
 * - `temFluxo`: existe a linha de contrato_fluxos.
 * - `temVigente`: contrato_fluxos.versao_vigente_id preenchido.
 * - `estadoPreparacao`: estado da edição apontada por contrato_fluxos.versao_em_preparacao_id.
 * - `estadoReferencia`: estado da edição da versão de referência.
 */
export type EntradaSituacao = {
  status: string; origem: OrigemReferencia; temVersao: boolean; temFluxo: boolean; temVigente: boolean;
  estadoPreparacao: string | null; estadoReferencia: string | null;
};
export type EtapaAssinatura = 'BUFFET' | 'LIBERAR' | 'CLIENTE';
export type TomSituacao = 'neutro' | 'alerta' | 'info' | 'ok';
export type Selo = { texto: string; tom: TomSituacao };
export type SituacaoContrato = {
  cancelado: boolean; semVersao: boolean; diagnostico: boolean; alteracao: boolean; aguardandoCliente: boolean;
  etapaAssinatura: EtapaAssinatura | null; selo: Selo;
};

export const EDICOES_ABERTAS: readonly string[] = ['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'];
/** D-F5-1 (Felipe, 05/12/2026): os textos da lista, com "Falta a cliente assinar" no lugar de "Com a cliente". */
export const SELO = {
  CANCELADO: 'Cancelado', CONFERIR: 'Conferir', ALTERACAO: 'Alteração em andamento', ASSINADO: 'Assinado', EM_PREPARACAO: 'Em preparação',
  BUFFET: 'Falta o buffet assinar', LIBERAR: 'Falta liberar para a cliente', CLIENTE: 'Falta a cliente assinar',
  SEM_VERSAO: ROTULO_SEM_VERSAO,
} as const;

export function situacaoDoContrato(e: EntradaSituacao): SituacaoContrato {
  const cancelado = contratoCancelado(e.status);
  // Sem versões não é "sem versão utilizável": a regra exige versão (mesma de semVersaoUtilizavelSql).
  const semVersao = e.temVersao && semVersaoUtilizavel(e.status, e.origem, e.temFluxo);
  // `diagnostico` segue só a origem (a lista o usa para esconder o valor); no selo, "sem versão" vem antes de "Conferir".
  const diagnostico = e.origem === 'SEM_VERSAO_VALIDA';
  const alteracao = !cancelado && e.temVigente && EDICOES_ABERTAS.includes(e.estadoPreparacao ?? '');
  const aguardandoCliente = !cancelado && (e.status === 'AGUARDANDO_ASSINATURA' || e.estadoPreparacao === 'AGUARDANDO_CLIENTE');
  let etapaAssinatura: EtapaAssinatura | null = null;
  if (aguardandoCliente && !semVersao) {
    const estado = e.estadoPreparacao ?? e.estadoReferencia;
    etapaAssinatura = estado === 'AGUARDANDO_CLIENTE' ? 'CLIENTE' : estado === 'ASSINADA_KIDMAIS' ? 'LIBERAR' : 'BUFFET';
  }
  // Ordem: cancelado vence tudo (mesmo sem versão válida); depois sem versão, conferir, alteração, etapa, assinado.
  const selo: Selo = cancelado ? { texto: SELO.CANCELADO, tom: 'neutro' }
    : semVersao ? { texto: SELO.SEM_VERSAO, tom: 'alerta' }
    : diagnostico ? { texto: SELO.CONFERIR, tom: 'alerta' }
    : alteracao ? { texto: SELO.ALTERACAO, tom: 'alerta' }
    : etapaAssinatura ? { texto: SELO[etapaAssinatura], tom: 'info' }
    : e.status === 'ASSINADO' ? { texto: SELO.ASSINADO, tom: 'ok' }
    : { texto: SELO.EM_PREPARACAO, tom: 'neutro' };
  return { cancelado, semVersao, diagnostico, alteracao, aguardandoCliente, etapaAssinatura, selo };
}

/**
 * D-F5-3 (Felipe, 05/12/2026): busca sem acento, feita na consulta, sem migration e sem índice. A MESMA tabela serve ao
 * SQL (`semAcentoSql`, translate sobre lower) e ao JS (`semAcento`), para os dois lados compararem igual.
 */
const ACENTOS_DE = 'áàâãäåéèêëíìîïóòôõöúùûüçñýÿÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ';
const ACENTOS_PARA = 'aaaaaaeeeeiiiiooooouuuucnyyaaaaaaeeeeiiiiooooouuuucny';
const MAPA_ACENTOS = new Map([...ACENTOS_DE].map((c, i) => [c, ACENTOS_PARA[i]]));
export function semAcento(texto: string): string {
  return [...texto.normalize('NFC').toLowerCase()].map((c) => MAPA_ACENTOS.get(c) ?? c).join('');
}
export function semAcentoSql(expr: string): string {
  // NFC antes de lower/translate (r1 do Astra): nome gravado com o acento decomposto compara igual ao JS.
  return `translate(lower(normalize(${expr}, NFC)), '${ACENTOS_DE}', '${ACENTOS_PARA}')`;
}
