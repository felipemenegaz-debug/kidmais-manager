/**
 * Fechamento negociado, etapa 5: situação do pedido de uma proposta concluída, para a lista e para o editor. Só
 * apresentação; quem decide é o servidor (lib/fechamentos/propostas/situacao-pos-conclusao.ts, relido sob as travas na
 * revisão). Cada situação bloqueada diz por quê e leva ao lugar onde a mudança é tratada: pedido, contrato ou festa.
 */
export type PedidoDaProposta = {
  situacao: string;
  fechamentoId: string | null;
  fechamentoStatus?: string | null;
  contratoId: string | null;
  festaId: string | null;
  /** Selo do contrato pela função comum (situacaoDoContrato), o mesmo da lista de contratos e da ficha da cliente. */
  seloContrato?: { texto: string; tom: string } | null;
};

/** Situações em que o pedido já tem contrato: o rótulo é o selo do contrato (F5/PR #678), não um texto próprio. */
const COM_CONTRATO = new Set(['CONTRATO_EMITIDO', 'CONTRATO_EM_ASSINATURA', 'CONTRATO_ASSINADO']);

export const ROTULO_PEDIDO: Record<string, string> = {
  REVISAVEL: 'Aguardando contrato',
  PRE_RESERVA_EM_CURSO: 'Pré-reserva em andamento',
  CONTRATO_EMITIDO: 'Contrato gerado',
  CONTRATO_EM_ASSINATURA: 'Contrato em assinatura',
  CONTRATO_ASSINADO: 'Contrato assinado',
  CANCELADO: 'Pedido cancelado',
  FORA_DE_AGUARDANDO_CONTRATO: 'Pedido em outra etapa',
  SEM_FECHAMENTO: 'Sem pedido',
};

const EXPLICACAO: Record<string, string> = {
  REVISAVEL: 'O contrato ainda não foi gerado. A Gestão pode revisar as condições: o pedido é atualizado e o link da cliente continua como concluído.',
  PRE_RESERVA_EM_CURSO: 'A cliente já aceitou a pré-reserva (ou há comprovante ou sinal). As condições não podem mais ser revisadas por aqui; trate pelo pedido.',
  CONTRATO_EMITIDO: 'O contrato deste pedido já foi gerado. Para mudar as condições, trate pela tela do contrato.',
  CONTRATO_EM_ASSINATURA: 'O contrato deste pedido está em assinatura. Para mudar as condições, trate pela tela do contrato.',
  CONTRATO_ASSINADO: 'O contrato foi assinado pelas duas partes. Mudanças seguem pela festa.',
  CANCELADO: 'Este pedido foi cancelado. A proposta fica só para consulta.',
  FORA_DE_AGUARDANDO_CONTRATO: 'Este pedido já saiu da etapa de aguardar contrato. A proposta fica só para consulta.',
  SEM_FECHAMENTO: 'Não há pedido criado por esta proposta.',
};

const pedidoHref = (id: string) => `/admin/fechamentos/${encodeURIComponent(id)}/revisao`;
const contratoHref = (id: string) => `/admin/contratos?contratoId=${encodeURIComponent(id)}`;
const festaHref = (id: string) => `/admin/festas/${encodeURIComponent(id)}`;

/** Caminho de cada situação: pré-reserva → pedido; contrato gerado ou em assinatura → contrato; assinado → festa. */
export function caminhoDoPedido(p: PedidoDaProposta): { titulo: string; href: string } | null {
  switch (p.situacao) {
    case 'CONTRATO_EMITIDO':
    case 'CONTRATO_EM_ASSINATURA':
      return p.contratoId ? { titulo: 'Abrir o contrato', href: contratoHref(p.contratoId) } : null;
    case 'CONTRATO_ASSINADO':
      if (p.festaId) return { titulo: 'Abrir a festa', href: festaHref(p.festaId) };
      return p.contratoId ? { titulo: 'Abrir o contrato', href: contratoHref(p.contratoId) } : null;
    case 'SEM_FECHAMENTO':
      return null;
    default:
      return p.fechamentoId ? { titulo: 'Abrir o pedido', href: pedidoHref(p.fechamentoId) } : null;
  }
}

export function explicacaoDoPedido(p: PedidoDaProposta): string {
  return EXPLICACAO[p.situacao] ?? 'Situação do pedido desconhecida. Recarregue a página.';
}

/**
 * Rótulo do pedido. Com contrato, o selo do contrato (o mesmo texto da lista de contratos: "Falta o buffet assinar",
 * "Falta liberar para a cliente", "Falta a cliente assinar", "Assinado", "Alteração em andamento"...); sem o selo (resposta
 * antiga), o texto próprio da situação.
 */
export const rotuloDoPedido = (p: PedidoDaProposta | null | undefined) => {
  if (!p) return null;
  const selo = p.seloContrato?.texto;
  if (selo && COM_CONTRATO.has(p.situacao)) return selo;
  // Contrato cancelado: o mesmo selo da lista de contratos. Pedido cancelado com contrato ainda ativo fica com o texto
  // próprio, para nunca mostrar "Assinado" num pedido cancelado.
  if (selo && p.situacao === 'CANCELADO' && p.contratoId && selo === 'Cancelado') return selo;
  return ROTULO_PEDIDO[p.situacao] ?? p.situacao;
};

export const revisavel = (p: PedidoDaProposta | null | undefined) => p?.situacao === 'REVISAVEL';

/** Aviso depois da revisão: o que aconteceu com as escolhas do buffet (dito pelo servidor). */
export function avisoDaRevisaoConcluida(buffet: unknown): string {
  const base = 'Condições revisadas. O pedido foi atualizado e o link da cliente continua como concluído.';
  if (buffet === 'PRESERVADO') return `${base} As escolhas do buffet da cliente continuam valendo.`;
  if (buffet === 'LIMPO') return `${base} As escolhas do buffet não valem para as novas condições e voltaram a pendente.`;
  return base;
}
