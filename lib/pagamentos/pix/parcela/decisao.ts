/**
 * Decisão da conciliação do Pix das parcelas (166, desenho r7 "na dúvida, avisa"): função PURA, sem banco nem rede.
 *
 * Princípios: (1) só o caminho normal exato dá baixa; (2) anormal precisa de UMA evidência, normal precisa de TODAS as
 * fontes respondidas, e fonte que falhou nunca apaga evidência de outra; (3) o que não está na lista fechada de situações
 * normais (status, combinação ou estado desconhecidos inclusive) vira AVISAR: é o padrão; (4) é o chamador que garante
 * que aviso ligado a uma cobrança só se encerra com pendência ou com consulta completa normal.
 */
import { STATUS_DISPUTA, type CobrancaProvedor } from '../provedor/contrato.ts';
import { hojeBrasilia } from '../../../financeiro/calculos.ts';

/** CRIANDO há menos disto: a emissão ainda pode gravar o id; espera, sem consultar nem contar prazo. */
export const CRIANDO_PARADO_MS = 2 * 60_000;
/** Sem conclusão por tanto tempo (ou cobrança sem id e sem achado em CONFERIR): avisa / conta a ausência. */
export const PRAZO_SEM_CONCLUSAO_MS = 24 * 60 * 60_000;

/** Status de quem já recebeu (mesmo que depois devolvido ou disputado): a lista de devoluções é pedida para todos. */
export const STATUS_CREDITO: ReadonlySet<string> = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', ...STATUS_DISPUTA]);
const emAberto = (s: string) => s === 'PENDING' || s === 'OVERDUE';

/** O que a decisão precisa da cobrança (lida no banco no início do item). */
export type CobrancaObservada = {
  id: string; estado: string; idExterno: string | null; valorCentavos: number; cancelar: boolean;
  criadaEm: Date; qrVencido: boolean; temQr: boolean;
};

/**
 * Observação (rede, fora da transação). principal: consulta do id gravado (null = sem id; 'AUSENTE' = 404; 'FALHOU' = sem
 * resposta). busca: pagamentos com a nossa referência. devolucao: número de devoluções por id de pagamento com crédito (evidência
 * DEVOLUCAO_<n>; a decisão só distingue 0 de mais de 0).
 */
export type Observacao = {
  principal: CobrancaProvedor | 'AUSENTE' | 'FALHOU' | null;
  busca: readonly CobrancaProvedor[] | 'LISTA_LONGA' | 'FALHOU';
  /** Número de devoluções do pagamento (para a decisão só vale 0 ou mais de 0). */
  devolucao: ReadonlyMap<string, number | 'FALHOU'>;
};

export type DadosCredito = { taxaCentavos: number; recebidoEm: string };

export type Decisao =
  | { acao: 'ESPERAR' }
  | { acao: 'NORMAL' }
  | { acao: 'LIGAR'; id: string }
  | { acao: 'BAIXAR'; pagamento: CobrancaProvedor; dados: DadosCredito }
  | { acao: 'EXCLUIR' }
  | { acao: 'ENCERRAR' }
  | { acao: 'BUSCAR_QR' }
  | { acao: 'INCONCLUSIVO' }
  | { acao: 'AVISAR'; evidencias: string[] }
  /** CONFERIR: avisa o que for novo; encerrar = marca não pagável (true), limpa a marca (false) ou mantém (null). */
  | { acao: 'CONFERIR'; evidencias: string[]; encerrar: boolean | null };

/** Pagamentos vistos, sem repetir id (a consulta direta vale sobre a busca). */
export function pagamentosDe(o: Observacao): CobrancaProvedor[] {
  const porId = new Map<string, CobrancaProvedor>();
  if (o.principal && typeof o.principal === 'object') porId.set(o.principal.id, o.principal);
  if (Array.isArray(o.busca)) for (const p of o.busca) if (!porId.has(p.id)) porId.set(p.id, p);
  return [...porId.values()];
}

const comDevolucao = (o: Observacao, id: string) => { const n = o.devolucao.get(id); return typeof n === 'number' && n > 0; };

/** Todas as fontes responderam (lista longa é resposta: vira evidência). */
export function completa(o: Observacao) {
  return o.principal !== 'FALHOU' && o.busca !== 'FALHOU'
    && pagamentosDe(o).every((p) => !STATUS_CREDITO.has(p.status) || typeof o.devolucao.get(p.id) === 'number');
}

/** '<id>:<situação>': SEM_PAGAMENTO (pendente, vencida, 404) ou '<status>:<valor>' com os sufixos que houver. */
export function evidenciaDe(p: CobrancaProvedor, referencia: string, devolucao: number | 'FALHOU' | undefined) {
  if (emAberto(p.status)) return `${p.id}:SEM_PAGAMENTO`;
  return `${p.id}:${p.status}:${p.valorCentavos}${p.excluida ? ':EXCLUIDA' : ''}${typeof devolucao === 'number' && devolucao > 0 ? `:DEVOLUCAO_${devolucao}` : ''}`
    + `${p.billingType !== 'PIX' ? ':NAO_PIX' : ''}${p.referencia !== referencia ? ':OUTRA_REFERENCIA' : ''}`;
}

export function evidenciasDe(c: CobrancaObservada, o: Observacao) {
  const r = pagamentosDe(o).map((p) => evidenciaDe(p, c.id, o.devolucao.get(p.id)));
  if (o.principal === 'AUSENTE' && c.idExterno) r.push(`${c.idExterno}:SEM_PAGAMENTO`);
  if (o.busca === 'LISTA_LONGA') r.push('LISTA_LONGA');
  return r;
}

/** Ainda pode ser paga: algum nosso não excluído fora de crédito, lista longa, principal alheia viva ou observação incompleta. */
export function pagavel(c: CobrancaObservada, o: Observacao) {
  return !completa(o) || o.busca === 'LISTA_LONGA'
    || pagamentosDe(o).some((p) => !p.excluida && (p.referencia === c.id ? !STATUS_CREDITO.has(p.status) : p.id === c.idExterno));
}

/**
 * Tarifa e data efetiva só de dados conclusivos do provedor (nada de tarifa zero nem "agora" inventados). Data de hoje
 * = o instante da conciliação; dia anterior = meio-dia de Brasília.
 */
export function dadosDoCredito(p: CobrancaProvedor, agora: Date): DadosCredito | null {
  const hoje = hojeBrasilia(agora);
  if (p.liquidoCentavos == null || !Number.isSafeInteger(p.liquidoCentavos) || p.liquidoCentavos <= 0 || p.liquidoCentavos > p.valorCentavos) return null;
  if (!p.pagoEm || !/^\d{4}-\d{2}-\d{2}$/.test(p.pagoEm) || p.pagoEm > hoje) return null;
  const meioDia = new Date(`${p.pagoEm}T12:00:00-03:00`);
  if (Number.isNaN(meioDia.getTime()) || meioDia.toISOString().slice(0, 10) !== p.pagoEm) return null;
  return { taxaCentavos: p.valorCentavos - p.liquidoCentavos, recebidoEm: p.pagoEm === hoje ? agora.toISOString() : meioDia.toISOString() };
}

/**
 * Pagamento que cabe numa linha normal do estado (fora isso, é evidência anormal mesmo com a observação incompleta).
 * Exato = referência nossa, forma PIX e valor emitido; nas cobranças com id, também o id gravado.
 */
function cabeNoNormal(c: CobrancaObservada, p: CobrancaProvedor) {
  const exato = p.referencia === c.id && p.billingType === 'PIX' && p.valorCentavos === c.valorCentavos;
  const principal = exato && p.id === c.idExterno;
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA':
      return exato && !p.excluida && ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED'].includes(p.status);
    case 'ATIVA': case 'CANCELANDO':
      return principal && (emAberto(p.status) || (!p.excluida && (p.status === 'RECEIVED' || p.status === 'CONFIRMED')));
    case 'PAGA':
      return principal && !p.excluida && p.status === 'RECEIVED';
    case 'CANCELADA': case 'EXPIRADA':
      return principal && p.excluida && emAberto(p.status);
    default:
      return false;
  }
}

export function decidir(c: CobrancaObservada, o: Observacao, agora: Date): Decisao {
  if (c.estado === 'CRIANDO' && agora.getTime() - c.criadaEm.getTime() < CRIANDO_PARADO_MS) return { acao: 'ESPERAR' };
  const pagamentos = pagamentosDe(o);
  const evidencias = evidenciasDe(c, o);
  const inteira = completa(o);
  if (c.estado === 'CONFERIR') {
    const semProva = !c.idExterno && pagamentos.length === 0 && agora.getTime() - c.criadaEm.getTime() < PRAZO_SEM_CONCLUSAO_MS;
    return { acao: 'CONFERIR', evidencias, encerrar: pagavel(c, o) ? (inteira ? false : null) : semProva ? null : true };
  }
  // Avisar sempre leva ao menos uma evidência (sem pagamento nenhum visto: a própria cobrança, sem pagamento).
  const aviso: Decisao = { acao: 'AVISAR', evidencias: evidencias.length ? evidencias : [`${c.id}:SEM_PAGAMENTO`] };
  // Evidência anormal: uma basta, com ou sem as outras fontes.
  const ausenteNormal = ['CANCELADA', 'EXPIRADA', 'FALHOU'].includes(c.estado);
  if (o.busca === 'LISTA_LONGA' || pagamentos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal)
      || pagamentos.some((p) => comDevolucao(o, p.id) || !cabeNoNormal(c, p))) return aviso;
  if (!inteira) return { acao: 'INCONCLUSIVO' };
  const p = pagamentos[0] as CobrancaProvedor | undefined;
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA':
      return p ? { acao: 'LIGAR', id: p.id } : { acao: 'INCONCLUSIVO' };
    case 'ATIVA': case 'CANCELANDO': {
      if (!p) return aviso;
      if (p.status === 'RECEIVED') {
        const dados = dadosDoCredito(p, agora);
        return dados ? { acao: 'BAIXAR', pagamento: p, dados } : { acao: 'INCONCLUSIVO' };
      }
      if (p.status === 'CONFIRMED') return { acao: 'INCONCLUSIVO' };
      if (p.excluida) return { acao: 'ENCERRAR' };
      if (c.estado === 'CANCELANDO' || c.cancelar || c.qrVencido) return { acao: 'EXCLUIR' };
      return c.temQr ? { acao: 'NORMAL' } : { acao: 'BUSCAR_QR' };
    }
    case 'PAGA':
      return p ? { acao: 'NORMAL' } : aviso;
    case 'CANCELADA': case 'EXPIRADA':
      return p || o.principal === 'AUSENTE' ? { acao: 'NORMAL' } : aviso;
    case 'FALHOU':
      return p ? aviso : { acao: 'NORMAL' };
    default:
      return aviso;
  }
}
