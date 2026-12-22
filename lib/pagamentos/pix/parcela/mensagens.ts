import type { MotivoRecusa } from './confirmacao.ts';

/** Mensagens curtas para a equipe. As de diferença pedem nova conferência (a linha desce para 'Precisa conferir'). */
const DESCEU = 'O aviso passou para "Precisa conferir" e nada foi registrado.';
const DIFERENCA = `O Asaas mostrou uma informação diferente da que estava na lista. ${DESCEU}`;
const PARCELA = `A parcela mudou depois que este Pix entrou na lista. ${DESCEU}`;
export const MENSAGENS_RECUSA: Record<MotivoRecusa, string> = {
  INDISPONIVEL: 'O Pix automático não está disponível agora.',
  NAO_ENCONTRADA: 'Este Pix não está mais na lista.',
  JA_RESOLVIDA: 'Este Pix já foi resolvido.',
  REVISAO_MUDOU: 'A lista mudou. Recarregue e tente de novo.',
  NAO_PRONTO: 'Este Pix precisa ser conferido antes.',
  NAO_CONFERIR: 'Este Pix já está pronto para confirmar.',
  OBSERVACAO_DIFERENTE: DIFERENCA,
  COBRANCA_MUDOU: DIFERENCA,
  AVISO_NOVO: DIFERENCA,
  AVISO_PENDENTE: DIFERENCA,
  OUTRA_LINHA_ABERTA: DIFERENCA,
  PARCELA_MUDOU: PARCELA,
  SALDO_MUDOU: PARCELA,
  CREDITO_JA_REGISTRADO: 'Esta parcela já tem um recebimento registrado. Confira no Financeiro.',
  ASSINATURA_NECESSARIA: 'A situação da assinatura não permite esta ação.',
};
