import type { DbExecutor } from '../db/contracts';
import { SQL_DADOS_REMOVIDOS } from '../contratos/services/equipe-dados-removidos';
import { NOME_REMOVIDO } from './remocao-dados-regra';

/**
 * Cadastro com os dados removidos, a pedido ou pelo prazo (D-EF-8). O marcador é o evento da remoção: sem coluna nova. Fica à parte de
 * remocao-dados.ts para o serviço da equipe e o aplicativo conferirem sem import circular.
 */
export const MSG_JA_REMOVIDO = 'Os dados deste profissional já foram removidos. Para trabalhar de novo, faça um cadastro novo.';
export { SQL_DADOS_REMOVIDOS };
/**
 * Nome para históricos e convites: de quem teve os dados removidos, sai o nome trocado. O do cadastro, quando ainda existe, é só do
 * registro do pagamento, que a Gestão consulta na escala da festa e na ficha.
 */
export const SQL_NOME_NO_HISTORICO = `CASE WHEN NOT p.ativo AND ${SQL_DADOS_REMOVIDOS} THEN '${NOME_REMOVIDO}' ELSE p.nome END AS nome`;
export async function dadosJaRemovidos(tx: DbExecutor, empresaId: string, prestadorId: string) {
  return (await tx.query<{ ok: boolean }>(`SELECT ${SQL_DADOS_REMOVIDOS} AS ok FROM prestadores p WHERE p.empresa_id=$1::uuid AND p.id=$2::uuid`, [empresaId, prestadorId])).rows[0]?.ok === true;
}
