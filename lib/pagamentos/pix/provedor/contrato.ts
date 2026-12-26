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
  /** Data de pagamento derivada (clientPaymentDate, ou paymentDate na falta dela): a que o recebimento grava. */
  pagoEm: string | null;
  /** Os dois campos crus de onde pagoEm sai (G3): fontes que discordam em qualquer um são divergentes, mesmo com pagoEm igual. */
  pagoClienteEm: string | null;
  pagoProvedorEm: string | null;
  excluida: boolean;
  /**
   * r20 P1 (G3): o campo `refunds` da própria cobrança (GET pelo id e cada item da busca pela referência). Ausente = nada
   * visto (refunds ausente, null ou lista vazia). 'SIM' = lista não vazia: devolução vista, só segura (nunca PRONTO).
   * 'ILEGIVEL' = presente fora do formato (não é lista nem null): na dúvida não confirma.
   */
  devolucoesVistas?: 'SIM' | 'ILEGIVEL';
  /** Só com devolucoesVistas 'SIM': '<quantas>:<centavos>' que a própria cobrança mostra, ou null na dúvida. Só para conferir o valor exibido; fora da assinatura. */
  devolvidoNaCobranca?: string | null;
  /**
   * r21 P1 (G3): identificadores do recurso que a resposta traz além do id, só para a comparação entre fontes (assinatura):
   * `cliente` = campo `customer` (a quem a cobrança pertence) e `fatura` = `invoiceNumber` (número da cobrança na conta).
   * Ausente ou null = campo omitido aqui; fora do formato = INCERTO na nossa e omitido na alheia (r23). Duas fontes com o mesmo id e valores
   * diferentes (inclusive um ausente e outro presente) são divergentes: nunca concordância, nunca PRONTO.
   */
  cliente?: string;
  fatura?: string;
};
export type QrCodeProvedor = { copiaECola: string; expiraEm: Date | null };

export interface ProvedorPix {
  /** Identificador da conta (wallet) da credencial. */
  conta(): Promise<string>;
  /** Há chave Pix ativa na conta. */
  temChavePixAtiva(): Promise<boolean>;
  /**
   * r21 P2: `antesDeCriar` (opcional) é chamado só no caminho que vai criar o cliente, imediatamente antes do POST
   * /customers. Devolver false = parar: nenhum POST sai e garantirCliente lança NAO_ENVIADO. O adaptador não conhece o banco;
   * quem chama passa a conferência curta (conexão ATIVA, reserva CRIANDO) sem transação aberta durante a rede.
   */
  garantirCliente(dados: { nome: string; cpfCnpj: string; antesDeCriar?: () => Promise<boolean> }): Promise<string>;
  /** O cliente é o deste CPF/CNPJ? Não = false; apagado, sem documento legível, outro id ou sem resposta = INCERTO. Só GET. */
  clienteTemDocumento(cliente: string, cpfCnpj: string): Promise<boolean>;
  criarCobranca(dados: { cliente: string; valorCentavos: number; vencimento: string; descricao: string; referencia: string }): Promise<CobrancaProvedor>;
  /** QR da cobrança; `valorCentavos` é o emitido (o campo 54 do BR Code, se vier, tem de ser ele). BR Code inválido = INCERTO. */
  qrCode(id: string, valorCentavos: number): Promise<QrCodeProvedor>;
  consultar(id: string): Promise<CobrancaProvedor>;
  /** Todos os pagamentos com a referência; parou no meio = ProvedorPixError com os já lidos em `parciais`. */
  buscarPorReferencia(referencia: string): Promise<CobrancaProvedor[]>;
  /** Número de devoluções (totalCount; sem ele, o tamanho da 1ª página). Sem totalCount, devolução além da 1ª página só aparece por aviso.
   * `aoValor` recebe a soma em centavos só quando a lista inteira é válida e toda devolução já foi concluída (DONE); o número não muda. */
  devolucoes(id: string, aoValor?: (centavos: number) => void): Promise<number>;
}

/**
 * Classe do erro, que decide o que a emissão pode fazer depois:
 *   NAO_ENVIADO       — comprovadamente antes de qualquer envio (configuração, credencial ilegível): pode tentar de novo.
 *   RECUSADO          — recusa definitiva do provedor (4xx exceto 404/408/429): o pedido não produziu efeito.
 *   NAO_ENCONTRADA    — 404.
 *   INCERTO           — enviado sem resposta conclusiva (tempo esgotado, rede, 5xx, 408/429, resposta ilegível).
 *   LISTA_LONGA       — a busca pela referência passou do teto curto de páginas: há várias cobranças com ela (destino
 *                       definitivo: a conferir, com o bloqueio mantido).
 * `parciais`: na busca pela referência, os pagamentos válidos já lidos antes de ela parar (falha numa página seguinte,
 * item ilegível ou teto): são evidência, mas a busca não terminou (nunca prova ausência).
 */
export type ClasseErroPix = 'NAO_ENVIADO' | 'RECUSADO' | 'NAO_ENCONTRADA' | 'INCERTO' | 'LISTA_LONGA';
export class ProvedorPixError extends Error {
  readonly code: ClasseErroPix;
  readonly parciais: readonly CobrancaProvedor[];
  constructor(code: ClasseErroPix, parciais: readonly CobrancaProvedor[] = []) {
    super(`PROVEDOR_PIX_${code}`);
    this.name = 'ProvedorPixError';
    this.code = code;
    this.parciais = parciais;
  }
}

export const ID_PROVEDOR = /^[A-Za-z0-9_-]{1,100}$/;
/** UUID completo (8-4-4-4-12 hex): conferido ANTES de qualquer cast ::uuid de texto vindo de fora (referência do provedor, rota). */
export const UUID_PIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATUS_DISPUTA = new Set(['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE',
  'AWAITING_CHARGEBACK_REVERSAL', 'PARTIALLY_REFUNDED']);

/** Cobrança que a família ainda pode pagar como Pix: forma PIX, não excluída e em aberto (PENDING ou OVERDUE). Só esta recebe QR. */
export function pagavelComoPix(p: CobrancaProvedor): boolean {
  return p.billingType === 'PIX' && !p.excluida && (p.status === 'PENDING' || p.status === 'OVERDUE');
}
