import type { DbExecutor } from '../../db/contracts';
import { papelClienteInstalado } from '../../contratos/papel-cliente-instalado';
import { hashSnapshotContrato } from '../../contratos/services/snapshot-core';
import { lerPosicaoFinanceira } from '../repositories/alteracao-financeira.repository';
import { classificarFinanceiroVenda, cobreConfirmacao, type EstadoFinanceiroVenda } from './confirmacao-venda-core';
import { AlteracaoFinanceiraError, posicaoEconomica, reaisCentavos, saldoItemVigente } from './alteracao-financeira-core';
import type { FatosDaVenda } from './confirmacao-venda-core';

type VinculoVenda = {
  id: string;
  status: string;
  data_passada: boolean;
  importada: boolean;
  contrato_id: string | null;
  contrato_status: string | null;
  cancelado: boolean;
  vigente_id: string | null;
  versao_assinada: boolean;
  evento_confere: boolean;
  snapshot: unknown;
  snapshot_hash: string | null;
  bilateral: boolean;
  pagamentos: string[];
  reserva: string | null;
};

export async function lerVinculosVenda(tx: DbExecutor, empresaId: string, ids: readonly string[], comSnapshot = true) {
  if (!ids.length) return [];
  const papel = await papelClienteInstalado(tx);
  return (await tx.query<VinculoVenda>(`SELECT f.id::text,f.status,
    f.data_evento < (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS data_passada,
    f.origem_fechamento='IMPORTACAO_HISTORICA' AS importada,
    c.id::text AS contrato_id,c.status AS contrato_status,(f.status='CANCELADO' OR c.cancelado_em IS NOT NULL
      OR c.status='CANCELADO' OR p.cancelado) AS cancelado,
    v.id::text AS vigente_id,(v.status='ASSINADA' AND v.assinado_em IS NOT NULL AND v.numero_versao=c.versao_atual) AS versao_assinada,
    (v.snapshot->'fechamento'->>'id'=f.id::text AND v.snapshot->'evento'->>'data'=f.data_evento::text
      AND left(v.snapshot->'evento'->>'horarioInicio',5)=left(f.horario_inicio::text,5)
      AND left(v.snapshot->'evento'->>'horarioFim',5)=left(f.horario_fim::text,5)) AS evento_confere,
    ${comSnapshot ? "v.snapshot" : "NULL::jsonb AS snapshot"},v.snapshot_hash::text,
    EXISTS (SELECT 1 FROM contrato_assinaturas a WHERE a.contrato_versao_id=v.id AND a.parte='KIDMAIS'
      AND a.snapshot_hash=v.snapshot_hash AND a.pdf_hash=v.documento_pdf_hash AND (
        (v.aceite_metodo='OTP' AND EXISTS (SELECT 1 FROM contrato_assinaturas b WHERE b.contrato_versao_id=v.id
          AND b.parte='CLIENTE' AND b.snapshot_hash=a.snapshot_hash AND b.pdf_hash=a.pdf_hash AND b.documento_id=a.documento_id))
        ${papel ? "OR (v.aceite_metodo='PAPEL_CLIENTE' AND EXISTS (SELECT 1 FROM contrato_assinaturas_papel pp WHERE pp.empresa_id=f.empresa_id AND pp.contrato_id=c.id AND pp.contrato_versao_id=v.id))" : ''}
      )) AS bilateral,p.pagamentos,p.reserva
    FROM fechamentos f JOIN pacotes pacote ON pacote.id=f.pacote_id AND pacote.empresa_id=f.empresa_id
    LEFT JOIN contratos c ON c.fechamento_id=f.id
    LEFT JOIN contrato_fluxos cf ON cf.contrato_id=c.id
    LEFT JOIN contrato_versoes v ON v.id=cf.versao_vigente_id AND v.contrato_id=c.id
    LEFT JOIN LATERAL (
      SELECT coalesce(array_agg(p.id::text ORDER BY p.id),ARRAY[]::text[]) AS pagamentos,
        max(p.reserva_status)::text AS reserva,coalesce(bool_or(p.status='CANCELADO'),false) AS cancelado
      FROM pagamentos p JOIN contrato_versoes pv ON pv.id=p.contrato_versao_id WHERE pv.contrato_id=c.id
    ) p ON true
    WHERE f.empresa_id=$1::uuid AND f.id=ANY($2::uuid[])`, [empresaId, ids])).rows;
}

export async function lerFatosDaVenda(tx: DbExecutor, v: VinculoVenda, financeiro: boolean, verificarHash = true): Promise<FatosDaVenda> {
  const versaoIntegra = v.versao_assinada && (!verificarHash || (v.snapshot != null && hashSnapshotContrato(v.snapshot) === v.snapshot_hash));
  let posicao = null;
  if (financeiro && v.contrato_id && v.pagamentos.length === 1 && (versaoIntegra || v.status === 'CONFIRMADO')) {
    try {
      posicao = await lerPosicaoFinanceira(tx, v.contrato_id, true);
    } catch (erro) {
      if (!(erro instanceof AlteracaoFinanceiraError)) throw erro;
    }
  }
  return {
    status: v.status, dataPassada: v.data_passada, importada: v.importada, cancelada: v.cancelado,
    contratoValido: v.contrato_status === 'ASSINADO' && !!versaoIntegra && v.evento_confere
      && (!posicao || posicao.vigente.id === v.vigente_id),
    bilateral: !!versaoIntegra && v.bilateral,
    totalObrigacoes: v.pagamentos.length, reserva: v.pagamentos.length === 1 ? v.reserva : null, posicao,
  };
}

export type ResumoFinanceiroVenda = {
  financeiro: EstadoFinanceiroVenda;
  sinalRecebido: boolean;
  planoAtivo: boolean;
  movimentoEmRevisao: boolean;
};

type ItemSinal = { programada: boolean; previsto: string; recebido: string; estornado: string; base: string | null; recebidoBase: string | null; estornadoBase: string | null };

/** Resumo da página inteira em uma ida ao banco. Posição completa só no detalhe e na transação de confirmação. */
export async function lerResumoFinanceiroVenda(tx: DbExecutor, empresaId: string, pagamentos: readonly string[]) {
  const resumo = new Map<string, ResumoFinanceiroVenda>();
  if (!pagamentos.length) return resumo;
  const { rows } = await tx.query<{
    id: string; status: string; original: string; recebido: string; estornado: string; devolvido: string; ajustes: string;
    estorno_pendente: boolean; devolucao_aberta_ou_concluida: boolean; ativos: number; candidatas: ItemSinal[];
  }>(`SELECT p.id::text,p.status,p.valor_total_contratado::text AS original,
    coalesce(r.recebido,0)::text AS recebido, coalesce(e.estornado,0)::text AS estornado,
    coalesce(d.devolvido,0)::text AS devolvido, coalesce(aj.delta,0)::text AS ajustes,
    coalesce(e.pendente,false) AS estorno_pendente,coalesce(d.com_movimento,false) AS devolucao_aberta_ou_concluida,
    pl.ativos,coalesce(s.candidatas,'[]'::jsonb) AS candidatas
    FROM pagamentos p JOIN contrato_versoes v ON v.id=p.contrato_versao_id
    JOIN contratos c ON c.id=v.contrato_id
    JOIN fechamentos f ON f.id=c.fechamento_id AND f.empresa_id=$1::uuid
    JOIN pacotes pacote ON pacote.id=f.pacote_id AND pacote.empresa_id=f.empresa_id
    LEFT JOIN pagamento_cronogramas cr ON cr.pagamento_id=p.id AND cr.estado='ATIVO'
    LEFT JOIN LATERAL (
      SELECT sum(valor_bruto) FILTER (WHERE status='CONFIRMADO') AS recebido FROM pagamento_recebimentos WHERE pagamento_id=p.id
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT sum(e.valor) FILTER (WHERE e.status='CONFIRMADO') AS estornado,bool_or(e.status='SOLICITADO') AS pendente
      FROM pagamento_estornos e JOIN pagamento_recebimentos r ON r.id=e.recebimento_id WHERE r.pagamento_id=p.id
    ) e ON true
    LEFT JOIN LATERAL (
      SELECT sum(valor_centavos) FILTER (WHERE estado='CONCLUIDA') AS devolvido,
        bool_or(estado IN ('PENDENTE','CONCLUIDA')) AS com_movimento FROM pagamento_devolucoes WHERE pagamento_id=p.id
    ) d ON true
    LEFT JOIN LATERAL (SELECT sum(delta_centavos) AS delta FROM pagamento_ajustes_contratuais WHERE pagamento_id=p.id) aj ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS ativos FROM pagamento_planos WHERE pagamento_id=p.id AND status='ATIVO') pl ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('programada',i.id IS NOT NULL OR cr.id IS NULL,'previsto',pp.valor_previsto::text,'recebido',coalesce(ra.valor,0)::text,
        'estornado',coalesce(ea.valor,0)::text,'base',i.saldo_inicial_centavos::text,
        'recebidoBase',i.recebido_base_centavos::text,'estornadoBase',i.estornado_base_centavos::text)) AS candidatas
      FROM pagamento_planos plano JOIN pagamento_parcelas pp ON pp.plano_id=plano.id
      LEFT JOIN pagamento_cronograma_itens i ON i.cronograma_id=cr.id AND i.parcela_id=pp.id
      LEFT JOIN LATERAL (
        SELECT sum(a.valor_alocado) AS valor FROM pagamento_recebimento_alocacoes a
        JOIN pagamento_recebimentos r ON r.id=a.recebimento_id AND r.pagamento_id=p.id AND r.status='CONFIRMADO'
        WHERE a.parcela_id=pp.id
      ) ra ON true
      LEFT JOIN LATERAL (
        SELECT sum(e.valor) AS valor FROM pagamento_estornos e WHERE e.parcela_id=pp.id AND e.status='CONFIRMADO'
      ) ea ON true
      WHERE plano.pagamento_id=p.id AND pp.confirma_reserva AND pp.status<>'CANCELADA'
        AND ((cr.id IS NOT NULL AND plano.status<>'CANCELADO') OR (cr.id IS NULL AND plano.status='ATIVO'))
    ) s ON true
    WHERE p.id=ANY($2::uuid[])`, [empresaId, pagamentos]);
  for (const row of rows) {
    try {
      const posicao = posicaoEconomica(reaisCentavos(row.original), BigInt(row.ajustes),
        reaisCentavos(row.recebido), reaisCentavos(row.estornado), BigInt(row.devolvido), 0n);
      const planoAtivo = row.ativos === 1;
      const programadas = row.candidatas.filter(candidata => candidata.programada);
      const candidatas = programadas.length ? programadas : row.candidatas;
      const sinalRecebido = planoAtivo && candidatas.length === 1 && temSinalLiquido(candidatas[0]);
      resumo.set(row.id, {
        financeiro: classificarFinanceiroVenda({ pagamento: { status: row.status }, posicao }),
        sinalRecebido, planoAtivo, movimentoEmRevisao: row.estorno_pendente || row.devolucao_aberta_ou_concluida,
      });
    } catch (erro) {
      if (!(erro instanceof AlteracaoFinanceiraError)) throw erro;
    }
  }
  return resumo;
}

function temSinalLiquido(item: ItemSinal) {
  const previsto = reaisCentavos(item.previsto);
  const recebido = reaisCentavos(item.recebido);
  const estornado = reaisCentavos(item.estornado);
  const saldo = saldoItemVigente({ base: item.base === null ? previsto : BigInt(item.base),
    recebido, estornado, recebidoBase: BigInt(item.recebidoBase ?? 0), estornadoBase: BigInt(item.estornadoBase ?? 0) });
  return cobreConfirmacao(previsto, recebido - estornado, saldo);
}
