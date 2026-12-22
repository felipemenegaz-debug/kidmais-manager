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

/**
 * manterChamadas (tela B, 175): designar titular numa vaga não revoga os convites de chamada em lote presos a ela (o aceite
 * da chamada ocupa outra vaga livre do grupo ou vai para a espera). Os demais motivos revogam também os da chamada.
 */
export type Revogacao = { empresaId: string; vagaIds: string[]; motivo: string; usuarioId: string | null; manterChamadas?: boolean };

/**
 * Revoga as ofertas ABERTA e ESPERA (lista de espera da chamada, 175) das vagas dadas (da empresa dada). Oferta já vencida pelo prazo (agora >= prazo) é registrada como
 * VENCIDA, não como revogada. Devolve quantas mudaram. Origem do evento: PAINEL com usuário, SISTEMA sem.
 */
export async function revogarOfertasAbertas(tx: DbExecutor, r: Revogacao) {
  if (!r.vagaIds.length || !(await convitesInstalados(tx))) return 0;
  // Um só relógio (M02-F2 r5): estado, encerramento, motivo e evento com o mesmo instante; o motivo do evento é o gravado.
  const linhas = (await tx.query<{ id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; estado: string; motivo_fim: string; em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t)
     UPDATE festa_vaga_ofertas x SET estado=CASE WHEN x.estado='ABERTA' AND agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em=agora.t,motivo_fim=CASE WHEN x.estado='ABERTA' AND agora.t>=x.prazo THEN 'Prazo encerrado' ELSE left($3,300) END
      FROM agora WHERE x.empresa_id=$1::uuid AND x.vaga_id=ANY($2::uuid[]) AND x.estado IN ('ABERTA','ESPERA')
        AND ($4::boolean IS NOT TRUE OR to_jsonb(x)->>'chamada_id' IS NULL)
      RETURNING x.id,x.festa_id,x.vaga_id,x.reserva_id,x.prestador_id,x.estado,x.motivo_fim,x.encerrada_em::text AS em`, [r.empresaId, r.vagaIds, r.motivo, r.manterChamadas === true])).rows;
  for (const o of linhas) {
    await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados,criado_em)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::timestamptz)`,
    [r.empresaId, o.festa_id, o.vaga_id, o.reserva_id, o.id, o.prestador_id, o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA',
      r.usuarioId ? 'PAINEL' : 'SISTEMA', r.usuarioId, JSON.stringify({ motivo: o.motivo_fim }), o.em]);
  }
  return linhas.length;
}
