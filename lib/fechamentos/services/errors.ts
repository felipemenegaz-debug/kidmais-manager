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
  | "INTENCAO_JA_USADA";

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

export function isFechamentoServiceError(
  error: unknown,
): error is FechamentoServiceError {
  return error instanceof FechamentoServiceError;
}
