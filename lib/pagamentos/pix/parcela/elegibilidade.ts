/**
 * Elegibilidade da parcela pela POSIÇÃO ATUAL (a mesma lista do financeiro: listarRecebiveisDoContrato, com cronograma
 * e parcela preservada de plano substituído). Usada na emissão e de novo, sob trava, na baixa.
 */
import type { DbExecutor } from '../../../db/contracts';
import { listarRecebiveisDoContrato, type Recebivel } from '../../../financeiro/servico.ts';
import { documentoDoSnapshot } from '../../../identidade/documento';
import { lerPosicaoFinanceira } from '../../repositories/alteracao-financeira.repository';

export type CadeiaParcela = { parcela_id: string; plano_id: string; pagamento_id: string; contrato_id: string; numero: number };

/** Parcela → plano → pagamento → contrato, só se a empresa for a dona pela cadeia (outra empresa: nulo). */
export async function cadeiaDaParcela(tx: DbExecutor, empresaId: string, parcelaId: string) {
  return (await tx.query<CadeiaParcela>(
    `SELECT pp.id::text parcela_id, pl.id::text plano_id, p.id::text pagamento_id, v.contrato_id::text contrato_id, pp.numero
       FROM pagamento_parcelas pp
       JOIN pagamento_planos pl ON pl.id = pp.plano_id
       JOIN pagamentos p ON p.id = pl.pagamento_id
       JOIN contrato_versoes v ON v.id = p.contrato_versao_id
       JOIN contratos c ON c.id = v.contrato_id
       JOIN fechamentos f ON f.id = c.fechamento_id
      WHERE pp.id = $1::uuid AND f.empresa_id = $2::uuid`, [parcelaId, empresaId])).rows[0] ?? null;
}

export function semSaldo(r: Recebivel) {
  return r.saldoCentavos <= 0 || r.status === 'Cancelado' || r.status === 'Reembolsado' || r.status === 'Pago';
}

/** Título em aberto da parcela na posição atual, ou nulo (inexistente, de outro pagamento ou sem saldo). */
export async function tituloElegivel(tx: DbExecutor, empresaId: string, cadeia: CadeiaParcela, hoje: string) {
  const r = (await listarRecebiveisDoContrato(tx, empresaId, cadeia.contrato_id, hoje))
    .find((t) => t.id === cadeia.parcela_id && t.pagamentoId === cadeia.pagamento_id && t.origem !== 'ENTRADA_MANUAL');
  return r && !semSaldo(r) ? r : null;
}

/** Nome e documento do contratante da versão financeiramente reconhecida, nunca o cadastro atual do cliente. */
export async function contratanteDoPix(tx: DbExecutor, contratoId: string) {
  const contratante = (await lerPosicaoFinanceira(tx, contratoId)).reconhecida.snapshot.contratante;
  const documento = contratante ? documentoDoSnapshot(contratante) : null;
  const nome = contratante?.tipoPessoa === 'PJ' ? contratante.razaoSocial || contratante.nomeFantasia || contratante.nomeCompleto : contratante?.nomeCompleto;
  return { nome, documento };
}
