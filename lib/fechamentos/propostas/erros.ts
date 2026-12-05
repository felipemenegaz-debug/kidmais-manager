/**
 * Erro do fechamento negociado por link (propostas). Mesmo formato dos erros de serviço do repositório
 * (`code`, `httpStatus`, `details`): a rota responde `{ ok: false, codigo, erro, detalhes }`.
 */
export class PropostaError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly details: Record<string, unknown> | null;
  constructor(code: string, message: string, httpStatus = 400, details: Record<string, unknown> | null = null) {
    super(message);
    this.name = "PropostaError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function isPropostaError(erro: unknown): erro is PropostaError {
  return erro instanceof PropostaError;
}
