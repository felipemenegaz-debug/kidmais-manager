import type { PosicaoFinanceira } from '../repositories/alteracao-financeira.repository';
import { reaisCentavos } from './alteracao-financeira-core.ts';

export type EstadoVenda = 'CONFIRMADA' | 'AGUARDANDO_ASSINATURAS' | 'SEM_PLANO_ATIVO' | 'AGUARDANDO_SINAL'
  | 'A_CONFERIR' | 'CONFLITO_AGENDA' | 'NAO_ELEGIVEL' | 'REVISAO_HUMANA';
export type EstadoFinanceiroVenda = 'SEM_PLANO' | 'PENDENTE' | 'PARCIAL' | 'QUITADO' | 'CANCELADO'
  | 'ESTORNADO' | 'INDISPONIVEL';

export function classificarFinanceiroVenda(p: { pagamento: { status: string }; posicao: PosicaoFinanceira['posicao'] }): EstadoFinanceiroVenda {
  if (p.pagamento.status === 'CANCELADO') return 'CANCELADO';
  const { recebido, liquido, saldo } = p.posicao;
  if (recebido > 0n && liquido === 0n) return 'ESTORNADO';
  if (liquido > 0n) return saldo === 0n ? 'QUITADO' : 'PARCIAL';
  return 'PENDENTE';
}

type ProvaFinanceiraVenda = {
  pagamento: { status: string };
  original: { status: string };
  planos: Array<Pick<PosicaoFinanceira['planos'][number], 'id' | 'status'>>;
  parcelas: Array<Pick<PosicaoFinanceira['parcelas'][number], 'id' | 'plano_id' | 'confirma_reserva' | 'status' | 'valor_previsto' | 'recebido' | 'estornado'>>;
  cronograma: Pick<NonNullable<PosicaoFinanceira['cronograma']>, 'id'> | null;
  futuro: Array<Pick<PosicaoFinanceira['futuro'][number], 'parcelaId' | 'valorCentavos'>>;
  posicao: PosicaoFinanceira['posicao'];
  motivos: string[];
  estornos: Array<Pick<PosicaoFinanceira['estornos'][number], 'status'>>;
  devolucoes: Array<Pick<PosicaoFinanceira['devolucoes'][number], 'estado'>>;
};

export function parcelaDeConfirmacaoRecebida(p: ProvaFinanceiraVenda): string | null {
  const ativos = p.planos.filter(plano => plano.status === 'ATIVO');
  if (ativos.length !== 1) return null;
  const parcelas = p.parcelas.filter(parcela => parcela.confirma_reserva && parcela.status !== 'CANCELADA');
  const programadas = parcelas.filter(parcela =>
    p.cronograma ? p.futuro.some(item => item.parcelaId === parcela.id) : parcela.plano_id === ativos[0].id);
  // A reprogramação pode retirar do futuro uma parcela já paga. Continua exigida a alocação integral.
  const candidatas = p.cronograma && programadas.length === 0
    ? parcelas.filter(parcela => p.planos.some(plano => plano.id === parcela.plano_id && plano.status !== 'CANCELADO'))
    : programadas;
  if (candidatas.length !== 1) return null;

  const parcela = candidatas[0];
  const previsto = reaisCentavos(parcela.valor_previsto);
  const liquido = reaisCentavos(parcela.recebido) - reaisCentavos(parcela.estornado);
  const vigente = p.futuro.find(item => item.parcelaId === parcela.id);
  // A posição já desconta os movimentos confirmados. Saldo futuro zero por alteração contratual não prova baixa.
  if (!vigente && !p.cronograma) return null;
  return cobreConfirmacao(previsto, liquido, BigInt(vigente?.valorCentavos ?? 0)) ? parcela.id : null;
}

export function cobreConfirmacao(previsto: bigint, liquido: bigint, saldoVigente: bigint) {
  return previsto > 0n && liquido >= previsto && saldoVigente === 0n;
}

export type FatosDaVenda = {
  status: string;
  dataPassada: boolean;
  importada: boolean;
  cancelada: boolean;
  contratoValido: boolean;
  bilateral: boolean;
  totalObrigacoes: number;
  reserva: string | null;
  posicao: ProvaFinanceiraVenda | null;
};

export function avaliarVenda(f: FatosDaVenda, confirmarDataPassada = false): EstadoVenda {
  if (f.status === 'CONFIRMADO') return 'CONFIRMADA';
  if (f.cancelada || f.importada || f.totalObrigacoes > 1) return 'NAO_ELEGIVEL';
  if (f.reserva === 'CONFLITO') return 'CONFLITO_AGENDA';
  if (f.dataPassada && (!confirmarDataPassada || !f.posicao || classificarFinanceiroVenda(f.posicao) !== 'QUITADO')) return 'REVISAO_HUMANA';
  if (!f.bilateral) return 'AGUARDANDO_ASSINATURAS';
  if (!f.contratoValido || !['CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO'].includes(f.status)) return 'NAO_ELEGIVEL';
  if (f.totalObrigacoes === 0) return 'SEM_PLANO_ATIVO';
  const p = f.posicao;
  if (!p || p.pagamento.status === 'CANCELADO' || f.reserva !== 'PENDENTE'
    || p.original.status !== 'ASSINADA' || p.motivos.length > 0
    || p.estornos.some(e => e.status === 'SOLICITADO')
    || p.devolucoes.some(d => ['PENDENTE', 'CONCLUIDA'].includes(d.estado))) return 'NAO_ELEGIVEL';
  if (!p.planos.some(plano => plano.status === 'ATIVO')) return 'SEM_PLANO_ATIVO';
  if (p.posicao.liquido <= 0n || !parcelaDeConfirmacaoRecebida(p)) return 'AGUARDANDO_SINAL';
  return 'A_CONFERIR';
}
