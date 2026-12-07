import type { DbExecutor } from '../../db/contracts';
import { ContratoServiceError } from '../services/errors';

/**
 * F4a, reserva do horário ao liberar (plano 21.26–21.37). Chave, tabela presente e controle da criação.
 * - Chave `CONTRATO_RESERVA_AO_LIBERAR=on`: só decide CRIAR (liberar, renovar, "Reservar horário"). Encerrar, converter,
 *   soltar, descartar e cancelar uma reserva existente rodam sempre que a tabela existe (21.8.2, 21.10.2).
 * - Tabela ausente (F4a no ar antes da 146): todos os caminhos seguem inteiros o caminho de hoje (21.10.2).
 * - Controle `contrato_reservas_controle`: toda criação pega C (compartilhada) e lê a linha numa instrução separada;
 *   sem linha = 503; suspensa = liberação de hoje (21.12.3, 21.14.7, 21.32.2).
 */
export const CHAVE_RESERVA_AO_LIBERAR = 'CONTRATO_RESERVA_AO_LIBERAR';
export const MENSAGEM_SEM_CONTROLE = 'Reserva de horário indisponível; fale com o suporte';

export function reservaAoLiberarLigada(env: Record<string, string | undefined> = process.env) {
    return env[CHAVE_RESERVA_AO_LIBERAR] === 'on';
}

/** Igual a `recebimentosInstalados`: instrução própria, depois das travas da empresa. */
export async function reservasInstaladas(tx: DbExecutor) {
    const { rows } = await tx.query<{ instalada: boolean }>(
        "SELECT to_regclass('public.contrato_reservas_horario') IS NOT NULL AS instalada");
    return rows[0]?.instalada === true;
}

export type EstadoCriacao = 'HABILITADA' | 'SUSPENSA';

/** C (compartilhada) e, numa instrução separada, a linha global. Sem trava de linha na linha global (21.28.3). */
export async function lerControleCriacao(tx: DbExecutor): Promise<EstadoCriacao> {
    await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:f4:criacao', 0))");
    const { rows } = await tx.query<{ suspensa: boolean }>(
        'SELECT criacao_suspensa_em IS NOT NULL AS suspensa FROM contrato_reservas_controle WHERE id');
    if (!rows[0]) {
        console.error('[F4a] contrato_reservas_controle sem a linha de controle: criação de reservas indisponível.');
        throw new ContratoServiceError('RESERVA_INDISPONIVEL', MENSAGEM_SEM_CONTROLE, 503);
    }
    return rows[0].suspensa ? 'SUSPENSA' : 'HABILITADA';
}
