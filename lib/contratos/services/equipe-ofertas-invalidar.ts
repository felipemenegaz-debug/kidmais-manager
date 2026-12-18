import type { DbExecutor } from '../../db/contracts.ts';

/**
 * Convites da equipe (M02-F2), vistos de fora do módulo da equipe (como equipe-cancelamento.service.ts): revogar a oferta aberta quando a vaga muda por fora do convite (edição, troca ou designação
 * direta de titular, revisão de turno, encerramento, cancelamento ou remoção da festa). Roda na MESMA transação de quem
 * muda a vaga, depois da trava da vaga, e grava o evento OFERTA_REVOGADA junto. A tela aberta pelo link morre porque o
 * estado deixa de ser ABERTA (o aceite confere estado, segredo, revisão e termos com a vaga travada).
 *
 * Sem a 168 (to_regclass nulo) não faz nada: o código roda com e sem a migration. Sem import de plano nem de financeiro:
 * revogar não depende do plano (o histórico e a proteção valem em qualquer plano).
 */

async function convitesInstalados(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_vaga_ofertas') IS NOT NULL AND to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

export type Revogacao = { empresaId: string; vagaIds: string[]; motivo: string; usuarioId: string | null };

/**
 * Revoga as ofertas ABERTA das vagas dadas (da empresa dada). Oferta já vencida pelo prazo (agora >= prazo) é registrada como
 * VENCIDA, não como revogada. Devolve quantas mudaram. Origem do evento: PAINEL com usuário, SISTEMA sem.
 */
export async function revogarOfertasAbertas(tx: DbExecutor, r: Revogacao) {
  if (!r.vagaIds.length || !(await convitesInstalados(tx))) return 0;
  const linhas = (await tx.query<{ id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; estado: string }>(
    `UPDATE festa_vaga_ofertas SET estado=CASE WHEN clock_timestamp()>=prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em=clock_timestamp(),motivo_fim=CASE WHEN clock_timestamp()>=prazo THEN 'Prazo encerrado' ELSE left($3,300) END
      WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND estado='ABERTA'
      RETURNING id,festa_id,vaga_id,reserva_id,prestador_id,estado`, [r.empresaId, r.vagaIds, r.motivo])).rows;
  for (const o of linhas) {
    await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
    [r.empresaId, o.festa_id, o.vaga_id, o.reserva_id, o.id, o.prestador_id, o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA',
      r.usuarioId ? 'PAINEL' : 'SISTEMA', r.usuarioId, JSON.stringify({ motivo: o.estado === 'VENCIDA' ? 'Prazo encerrado' : r.motivo.slice(0, 300) })]);
  }
  return linhas.length;
}
