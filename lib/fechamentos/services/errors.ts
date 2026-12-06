export type FechamentoServiceErrorCode =
  | "REVISAO_COMERCIAL_INVALIDA"
  | "REVISAO_IMPORTADO_INCONSISTENTE"
  | "FECHAMENTO_NAO_ENCONTRADO"
  | "DADOS_INVALIDOS"
  | "BUFFET_INVALIDO"
  | "PRECO_MUDOU"
  | "TOTAL_TABELA_MUDOU"
  | "VALOR_PROPOSTO_INVALIDO"
  | "IDENTIDADE_OBRIGATORIA"
  | "CPF_DIVERGENTE_DA_IDENTIDADE"
  | "DOCUMENTO_DIVERGENTE_DA_IDENTIDADE"
  | "PJ_INDISPONIVEL"
  | "CNPJ_EXISTENTE_REQUER_VALIDACAO"
  | "MODELO_INCOMPATIVEL_PJ"
  | "CPF_EXISTENTE_REQUER_VALIDACAO"
  | "PEDIDO_NAO_CONCLUIDO"
  | "ANIVERSARIANTE_INVALIDO"
  | "CADASTRO_INCOMPLETO"
  | "FLUXO_INTERNO_NAO_AUTORIZADO"
  | "EMPRESA_INCOMPATIVEL"
  | "PACOTE_FORA_ESCOPO_V1"
  | "SALAO_INDISPONIVEL"
  | "REGRAS_PAGAMENTO_MUDARAM"
  | "INTENCAO_JA_USADA"
  | "FECHAMENTO_NEGOCIADO";

export class FechamentoServiceError extends Error {
  constructor(
    public readonly code: FechamentoServiceErrorCode,
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "FechamentoServiceError";
  }
}

/**
 * R2-17 (151): edição administrativa, revisão inicial e preparação recalculam pela tabela e apagariam o valor negociado.
 * As guardas leem a base já carregada (registro ou snapshot), sem consulta nova.
 */
// r2: o texto mora em revisar-proposta.ts (módulo sem sintaxe de parâmetro-propriedade, lido pelos testes de tela).
export { MENSAGEM_NEGOCIADO_REVISAR as MENSAGEM_FECHAMENTO_NEGOCIADO } from "../propostas/revisar-proposta.ts";

export function isFechamentoServiceError(
  error: unknown,
): error is FechamentoServiceError {
  return error instanceof FechamentoServiceError;
}
