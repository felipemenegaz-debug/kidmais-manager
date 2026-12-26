/** Finalidades que o serviço genérico de identidade emite e confirma (fechamento público e aceite do contrato). */
export type ValidacaoIdentidadeFinalidade =
  | "FECHAMENTO_PUBLICO"
  | "CONTRATO_ACEITE";

/**
 * Finalidade gravada no banco. AREA_FAMILIA (123) é emitida e confirmada só por lib/area-familia: o serviço genérico
 * lê a linha mas recusa a área como "não encontrada" (nunca confirma nem reenvia por e-mail).
 */
export type ValidacaoIdentidadeFinalidadeRegistrada = ValidacaoIdentidadeFinalidade | "AREA_FAMILIA";

export type ValidacaoIdentidadeCanal =
  | "WHATSAPP"
  | "SMS"
  | "EMAIL";

export type ValidacaoIdentidadeStatus =
  | "PENDENTE"
  | "CONFIRMADA"
  | "CONSUMIDA"
  | "RECUPERACAO_PENDENTE"
  | "EXPIRADA"
  | "BLOQUEADA"
  | "CANCELADA";

export type ValidacaoIdentidadeRecord = {
  id: string;
  clienteId: string;
  finalidade: ValidacaoIdentidadeFinalidadeRegistrada;
  canal: ValidacaoIdentidadeCanal | null;
  status: ValidacaoIdentidadeStatus;

  codigoHash: string | null;

  tentativas: number;
  maxTentativas: number;

  envios: number;
  maxEnvios: number;
  ultimoEnvioEm: string | null;

  codigoExpiraEm: string | null;

  confirmadoEm: string | null;
  tokenProvaHash: string | null;
  provaExpiraEm: string | null;

  consumidoEm: string | null;
  consumidoPorFechamentoId: string | null;
  consumidoPorContratoVersaoId: string | null;

  recuperacaoSolicitadaEm: string | null;

  criadoEm: string;
  atualizadoEm: string;
};

export type CreateDesafioIdentidadeInput = {
  clienteId: string;
  finalidade?: ValidacaoIdentidadeFinalidade;
  canal: ValidacaoIdentidadeCanal;
  codigoHash: string;
  codigoExpiraEm: string;
  maxTentativas?: number;
  maxEnvios?: number;
  /** Reserva por e-mail: o desafio novo herda as tentativas e os envios já gastos no anterior. */
  tentativas?: number;
  envios?: number;
  /** Troca de canal: a hora do desafio de origem, para os dois contarem como UMA emissão nos tetos por cliente. */
  criadoEm?: string;
};

export type ConfirmarValidacaoInput = {
  validacaoId: string;
  tokenProvaHash: string;
  provaExpiraEm: string;
};

export type ConsumirProvaIdentidadeInput = {
  tokenProvaHash: string;
  fechamentoId: string;
};

export type ConsumirProvaIdentidadeContratoInput = {
  tokenProvaHash: string;
  contratoVersaoId: string;
};
