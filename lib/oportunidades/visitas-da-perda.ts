import type { DbExecutor } from '../db/contracts.ts';

/**
 * Regra 21: perder a oportunidade cancela a visita que ainda viria (ou o outro horário ainda oferecido) e deixa a família marcada como não avisada. Na transação de quem grava a
 * perda, com o cartão travado. Sem a 189, nada. Fica aqui, e não em lib/visitas, para o funil não depender das visitas.
 */
export async function cancelarVisitasDaPerda(tx: DbExecutor, empresaId: string, usuarioId: string, alvo: { tipo: 'CONTATO' | 'FECHAMENTO'; id: string }) {
  if (!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.visitas') IS NOT NULL AS ok")).rows[0]?.ok) return 0;
  const cartao = alvo.tipo === 'CONTATO' ? 'v.contato_id=$2::uuid'
    : '(v.fechamento_id=$2::uuid OR v.contato_id IN (SELECT k.id FROM marketing_contatos k WHERE k.empresa_id=$1::uuid AND k.fechamento_id=$2::uuid))';
  const r = await tx.query(`UPDATE visitas v SET situacao='CANCELADA',encerrada_por='FUNIL',vence_em=NULL,nova_data=NULL,nova_inicio=NULL,nova_fim=NULL,nova_por=NULL,nova_vence_em=NULL,nova_acao_id=NULL,funil_pendente=false,
      aviso_pendente=true,revisao=v.revisao+1,atualizada_por=$3::uuid,atualizada_em=clock_timestamp()
    WHERE v.empresa_id=$1::uuid AND ${cartao} AND v.situacao IN ('PEDIDA','CONFIRMADA')
      AND ((v.data+v.inicio) AT TIME ZONE 'America/Sao_Paulo' > clock_timestamp() OR v.nova_vence_em > clock_timestamp()) RETURNING v.id`, [empresaId, alvo.id, usuarioId]);
  return r.rows.length;
}
