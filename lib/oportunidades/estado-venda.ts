import type { DbExecutor } from '../db/contracts';
import type { EstadoFinanceiroVenda, EstadoVenda } from '../pagamentos/services/confirmacao-venda-core';
import { avaliarVenda, classificarFinanceiroVenda, parcelaDeConfirmacaoRecebida } from '../pagamentos/services/confirmacao-venda-core';
import { lerFatosDaVenda, lerResumoFinanceiroVenda, lerVinculosVenda } from '../pagamentos/services/confirmacao-venda-leitura';

export type VerificacaoVenda = {
  estado: EstadoVenda | null;
  financeiro: EstadoFinanceiroVenda | null;
  sinal: 'RECEBIDO' | 'PENDENTE' | 'INDISPONIVEL' | null;
  assinaturas: 'BILATERAL' | 'PENDENTES' | 'INDISPONIVEIS';
  reserva: 'CONFIRMADA' | 'CONFLITO' | 'PENDENTE' | 'INDISPONIVEL';
  acao: { tipo: 'CONFERIR_VENDA' } | {
    tipo: 'ABRIR_CONTRATO' | 'ABRIR_PAGAMENTOS' | 'REVISAR_AGENDA' | 'REVISAR_FECHAMENTO';
    href: string;
  } | null;
};

export type AcessoVenda = { financeiro: boolean; gestao: boolean };

export async function consultarEstadosVenda(
  tx: DbExecutor, empresaId: string, ids: readonly string[], acesso: AcessoVenda, detalhe = false,
) {
  const vinculos = await lerVinculosVenda(tx, empresaId, ids, detalhe);
  const resumidos = acesso.financeiro && !detalhe
    ? await lerResumoFinanceiroVenda(tx, empresaId, vinculos.flatMap(v => v.pagamentos.length === 1 ? v.pagamentos : []))
    : new Map<never, never>();
  const resultado = new Map<string, VerificacaoVenda>();

  for (const v of vinculos) {
    const fatos = await lerFatosDaVenda(tx, v, acesso.financeiro && detalhe, detalhe);
    const resumo = resumidos.get(v.pagamentos[0]);
    const sinal = fatos.posicao ? !!parcelaDeConfirmacaoRecebida(fatos.posicao) : resumo?.sinalRecebido;
    const financeiro = fatos.posicao ? classificarFinanceiroVenda(fatos.posicao) : resumo?.financeiro;
    let estado: VerificacaoVenda['estado'] = avaliarVenda(fatos);
    // A lista aponta o cartão para conferência. A decisão usa a posição completa, recalculada sob trava no POST.
    if (resumo && estado === 'NAO_ELEGIVEL' && fatos.contratoValido && fatos.bilateral && !fatos.cancelada
      && ['CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO'].includes(v.status)
      && !fatos.importada && !fatos.dataPassada && fatos.reserva === 'PENDENTE') {
      if (!resumo.planoAtivo) estado = 'SEM_PLANO_ATIVO';
      else if (!resumo.movimentoEmRevisao) estado = sinal ? 'A_CONFERIR' : 'AGUARDANDO_SINAL';
    }
    if (!acesso.financeiro && ['SEM_PLANO_ATIVO', 'AGUARDANDO_SINAL', 'A_CONFERIR', 'NAO_ELEGIVEL'].includes(estado)) estado = null;

    const contrato = v.contrato_id ? '/admin/contratos?contratoId=' + encodeURIComponent(v.contrato_id) : null;
    const revisao = '/admin/fechamentos/' + encodeURIComponent(v.id) + '/revisao';
    let acao: VerificacaoVenda['acao'] = contrato ? { tipo: 'ABRIR_CONTRATO', href: contrato } : { tipo: 'REVISAR_FECHAMENTO', href: revisao };
    if (estado === 'REVISAO_HUMANA' && detalhe && acesso.gestao && acesso.financeiro && avaliarVenda(fatos, true) === 'A_CONFERIR') {
      acao = { tipo: 'CONFERIR_VENDA' };
    } else if (estado === 'REVISAO_HUMANA') acao = { tipo: 'REVISAR_FECHAMENTO', href: revisao };
    else if (estado === 'CONFLITO_AGENDA') acao = { tipo: 'REVISAR_AGENDA', href: revisao };
    else if (estado === 'A_CONFERIR' && acesso.gestao && acesso.financeiro) acao = { tipo: 'CONFERIR_VENDA' };
    else if (acesso.financeiro && contrato && ['CONFIRMADA', 'SEM_PLANO_ATIVO', 'AGUARDANDO_SINAL', 'A_CONFERIR', 'NAO_ELEGIVEL'].includes(estado ?? '')) {
      acao = { tipo: 'ABRIR_PAGAMENTOS', href: contrato + '#financeiro' };
    }

    resultado.set(v.id, {
      estado,
      financeiro: acesso.financeiro ? financeiro ?? (v.pagamentos.length ? 'INDISPONIVEL' : 'SEM_PLANO') : null,
      sinal: acesso.financeiro ? sinal === undefined ? 'INDISPONIVEL' : sinal ? 'RECEBIDO' : 'PENDENTE' : null,
      assinaturas: fatos.bilateral ? 'BILATERAL' : v.contrato_status === 'AGUARDANDO_ASSINATURA' ? 'PENDENTES' : 'INDISPONIVEIS',
      reserva: v.status === 'CONFIRMADO' ? 'CONFIRMADA' : v.reserva === 'CONFLITO' ? 'CONFLITO'
        : v.reserva === 'PENDENTE' ? 'PENDENTE' : 'INDISPONIVEL',
      acao,
    });
  }
  return resultado;
}
