import type { DbExecutor } from '../../db/contracts';

/**
 * Cancelamento da contratação (M02-F1): encerra as designações abertas e as vagas das festas do contrato, na MESMA
 * transação do cancelamento, e grava um evento por festa. O histórico (designações encerradas, valores e eventos) é
 * preservado. Sem a 167 no banco é no-op. Não cria nem altera conta a pagar.
 * Chamado por cancelarContratacaoDaFesta com o contrato já travado; a empresa é a comprovada do cancelamento.
 */
export async function encerrarEquipeDoContrato(tx: DbExecutor, empresaId: string, contratoId: string, usuarioId: string, motivo: string) {
  const instalada = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_equipe_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
  if (!instalada) return { vagas: 0, designacoes: 0 };
  const texto = ('Contratação cancelada: ' + motivo.trim()).slice(0, 300);
  const vagas = (await tx.query<{ id: string; festa_id: string }>(`SELECT v.id,v.festa_id FROM festa_vagas v JOIN festas f ON f.id=v.festa_id
    WHERE f.contrato_id=$1::uuid AND v.empresa_id=$2::uuid AND v.encerrada_em IS NULL ORDER BY v.id FOR UPDATE OF v`, [contratoId, empresaId])).rows;
  if (!vagas.length) return { vagas: 0, designacoes: 0 };
  const ids = vagas.map(v => v.id);
  const fechadas = (await tx.query<{ vaga_id: string }>(`UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4
    WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND fim_vigencia IS NULL RETURNING vaga_id`, [empresaId, ids, texto, usuarioId])).rows;
  await tx.query(`UPDATE festa_vagas SET encerrada_em=clock_timestamp(),encerrada_motivo=$3,revisao=revisao+1,atualizado_em=clock_timestamp()
    WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[])`, [empresaId, ids, texto]);
  for (const festaId of [...new Set(vagas.map(v => v.festa_id))]) {
    const daFesta = vagas.filter(v => v.festa_id === festaId).map(v => v.id);
    await tx.query(`INSERT INTO festa_equipe_eventos(empresa_id,festa_id,tipo,usuario_id,dados) VALUES($1,$2,'EQUIPE_ENCERRADA_CANCELAMENTO',$3,$4::jsonb)`,
      [empresaId, festaId, usuarioId, JSON.stringify({ motivo: texto, vagas: daFesta.length, designacoes: fechadas.filter(d => daFesta.includes(d.vaga_id)).length })]);
  }
  return { vagas: ids.length, designacoes: fechadas.length };
}
