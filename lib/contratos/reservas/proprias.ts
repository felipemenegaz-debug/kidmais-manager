import type { DbExecutor } from '../../db/contracts';
import { reservasInstaladas } from './instaladas';

/**
 * F4a (21.14.5, 21.12.4): origens da própria contratação que a consulta oficial de disponibilidade NÃO conta contra ela.
 * - `RESERVA_CONTRATO`: sempre (a reserva aberta do próprio contrato, de qualquer versão).
 * - `PRE_RESERVA` (sinal próprio): só quando a versão em operação participou, isto é, existe linha (aberta ou encerrada)
 *   com `contrato_versao_id` igual a ela. Uma linha de V1 não faz a V2 participar. Sem versão (edição administrativa,
 *   proposta ainda sem versão) ou versão legada: o sinal conta como hoje.
 * Tabela 146 ausente: nenhuma exclusão (caminho de hoje). Bloqueios, terceiros, capacidade e salão exigido seguem contando.
 */
export async function excluirPropriasDaConsulta(tx: DbExecutor, fechamentoId: string, versaoId: string | null) {
    if (!(await reservasInstaladas(tx))) return null;
    const participou = versaoId !== null && (await tx.query(
        'SELECT 1 FROM contrato_reservas_horario WHERE contrato_versao_id = $1::uuid LIMIT 1', [versaoId])).rows.length > 0;
    return { fechamentoId, origens: participou ? ['RESERVA_CONTRATO', 'PRE_RESERVA'] : ['RESERVA_CONTRATO'] };
}
