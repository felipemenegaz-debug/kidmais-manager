/**
 * Contrato do provedor Pix da conta do buffet (baixa automática das parcelas, L1). Só tipos e o erro: nenhum valor de
 * credencial, CPF ou corpo de resposta entra em mensagem de erro.
 */
export type AmbientePix = Record<string, string | undefined>;
export type AmbienteProvedor = 'SANDBOX' | 'PRODUCAO' | 'LOCAL';
export type ProvedorCodigo = 'ASAAS' | 'FALSO';

/** Cobrança como o provedor a devolve, já validada e em centavos. */
export type CobrancaProvedor = {
  id: string;
  status: string;
  billingType: string;
  valorCentavos: number;
  liquidoCentavos: number | null;
  referencia: string | null;
  vencimento: string;
  pagoEm: string | null;
  excluida: boolean;
};
export type QrCodeProvedor = { copiaECola: string; expiraEm: Date | null };
export type EstornoProvedor = { operacao: string; status: string; valorCentavos: number };

export interface ProvedorPix {
  /** Identificador da conta (wallet) da credencial. */
  conta(): Promise<string>;
  /** Há chave Pix ativa na conta. */
  temChavePixAtiva(): Promise<boolean>;
  garantirCliente(dados: { nome: string; cpfCnpj: string }): Promise<string>;
  criarCobranca(dados: { cliente: string; valorCentavos: number; vencimento: string; descricao: string; referencia: string }): Promise<CobrancaProvedor>;
  qrCode(id: string): Promise<QrCodeProvedor>;
  consultar(id: string): Promise<CobrancaProvedor>;
  buscarPorReferencia(referencia: string): Promise<CobrancaProvedor[]>;
  excluir(id: string): Promise<void>;
  estornos(id: string): Promise<EstornoProvedor[]>;
}

/**
 * Classe do erro, que decide o que a emissão pode fazer depois:
 *   NAO_ENVIADO       — comprovadamente antes de qualquer envio (configuração, credencial ilegível): pode tentar de novo.
 *   RECUSADO          — recusa definitiva do provedor (4xx exceto 404/408/429): o pedido não produziu efeito.
 *   NAO_ENCONTRADA    — 404.
 *   INCERTO           — enviado sem resposta conclusiva (tempo esgotado, rede, 5xx, 408/429, resposta ilegível).
 */
export type ClasseErroPix = 'NAO_ENVIADO' | 'RECUSADO' | 'NAO_ENCONTRADA' | 'INCERTO';
export class ProvedorPixError extends Error {
  readonly code: ClasseErroPix;
  constructor(code: ClasseErroPix) {
    super(`PROVEDOR_PIX_${code}`);
    this.name = 'ProvedorPixError';
    this.code = code;
  }
}

export const ID_PROVEDOR = /^[A-Za-z0-9_-]{1,100}$/;
/** UUID completo (8-4-4-4-12 hex): conferido ANTES de qualquer cast ::uuid de texto vindo de fora (referência do provedor, rota). */
export const UUID_PIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATUS_DISPUTA = new Set(['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE',
  'AWAITING_CHARGEBACK_REVERSAL', 'PARTIALLY_REFUNDED']);
