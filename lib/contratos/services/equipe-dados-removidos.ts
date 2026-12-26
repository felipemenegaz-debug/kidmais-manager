/**
 * Dados do profissional removidos, a pedido ou pelo prazo (D-EF-8): o que o cancelamento da contratação e o módulo da equipe usam juntos. Fica do lado de
 * contratos porque a equipe já depende daqui e o contrário criaria um ciclo entre os módulos.
 */
export const MOTIVO_REMOVIDO = 'Texto removido com os dados do profissional.';

/** Cancelamento da contratação: o motivo escrito pela Gestão vai junto para a equipe (equipe-cancelamento.service.ts). */
export const PREFIXO_CANCELADA = 'Contratação cancelada: ';
export const MOTIVO_CANCELADA_REMOVIDO = `Contratação cancelada. ${MOTIVO_REMOVIDO}`;

/** O marcador da remoção é o evento dela, sem coluna nova. Para usar numa consulta com `prestadores p`. */
export const SQL_DADOS_REMOVIDOS = `EXISTS(SELECT 1 FROM festa_equipe_eventos r WHERE r.empresa_id=p.empresa_id AND r.prestador_id=p.id
  AND r.tipo='PRESTADOR_ATUALIZADO' AND r.dados->'remocao' IS NOT NULL)`;
