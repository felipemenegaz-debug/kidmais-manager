export type ContratoServiceErrorCode =
  | "FECHAMENTO_NAO_ENCONTRADO"
  | "CONTRATO_ASSINADO_EM_PAPEL"
  | "STATUS_FECHAMENTO_NAO_PERMITE_CONTRATO"
  | "CLIENTE_NAO_VINCULADO"
  | "CADASTRO_CONTRATUAL_INCOMPLETO"
  | "ANIVERSARIANTE_NAO_VINCULADO"
  | "REFERENCIA_COMERCIAL_INCONSISTENTE"
  | "SALAO_INDISPONIVEL"
  | "CONTRATO_NAO_ENCONTRADO"
  | "CONTRATO_ACESSO_NAO_AUTORIZADO"
  | "COMPROVANTE_NAO_ENCONTRADO"
  | "CONTRATO_ASSINADO_NAO_REGERAR"
  | "MODELO_INCOMPATIVEL_PJ"
  | "CONTRATO_CANCELADO_NAO_REGERAR"
  | "CONTRATO_JA_ASSINADO"
  | "STATUS_CONTRATO_NAO_PERMITE_ASSINATURA"
  | "VERSAO_CONTRATO_DIVERGENTE"
  | "DOCUMENTO_CONTRATO_DIVERGENTE"
  | "DOCUMENTO_CONTRATO_INTEGRIDADE_FALHOU"
  | "MODELO_CONTRATO_OFICIAL_NAO_DISPONIVEL"
  | "TEMPLATE_CONTRATUAL_NAO_HOMOLOGADO"
  | "DADOS_CONTRATUAIS_INCONSISTENTES"
  // 124: assinatura do cliente em papel registrada pela Gestão.
  | "PAPEL_NAO_AUTORIZADO"
  | "CHAVE_IDEMPOTENCIA_REUTILIZADA"
  | "DATA_DECLARADA_INVALIDA"
  | "ARQUIVO_PAPEL_INVALIDO"
  | "FORMALIZACAO_AGENDA_RECUSADA"
  | "ASSINATURA_PAPEL_NAO_ENCONTRADA"
  | "ASSINATURA_PAPEL_INDISPONIVEL"
  // F1a (retomar a contratação): estado diferente do visto pela tela, base do fechamento mudada, contrato sem fluxo.
  | "CONTRATACAO_MUDOU"
  | "MUDOU_DESDE_A_TELA"
  | "BASE_DO_FECHAMENTO_MUDOU"
  | "CONTRATACAO_SEM_FLUXO"
  // 151 (R2-17): fechamento negociado não passa pela edição que recalcula pela tabela.
  | "FECHAMENTO_NEGOCIADO"
  // F4a (reserva do horário ao liberar): controle ausente (503), reserva diferente da tela, horário reservado divergente
  // no aceite, previsão diferente da gravação real (erro interno).
  | "RESERVA_INDISPONIVEL"
  | "RESERVA_MUDOU"
  | "CHAVE_IDEMPOTENCIA_INVALIDA"
  | "CHAVE_IDEMPOTENCIA_REUTILIZADA"
  | "RESERVA_NAO_CORRESPONDE"
  | "INCONSISTENCIA_DESTINO_RESERVA";

export class ContratoServiceError extends Error {
  public readonly code: ContratoServiceErrorCode;
  public readonly httpStatus: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ContratoServiceErrorCode,
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ContratoServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function isContratoServiceError(
  error: unknown,
): error is ContratoServiceError {
  return error instanceof ContratoServiceError;
}
