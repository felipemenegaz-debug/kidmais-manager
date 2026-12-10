import type { DbExecutor } from '../../db/contracts';
import { ContratoServiceError } from '../services/errors';
import { MENSAGENS_RESERVA } from './classificar';
import { reservaAbertaDoContrato } from './fontes';
import { encerrarReserva } from './gravar';
import { reservasInstaladas } from './instaladas';

/**
 * Encerramentos sem sucessora. Rodam com a chave ligada ou desligada, desde que a tabela exista (21.8.2, 21.10.2), não
 * pegam C nem trava de data (dúvida 14.7, padrão) e rodam na mesma transação da ação que os causa.
 */

/** Cancelamento da contratação antes da formalização (administrativo e CRM, 21.32.7): toda reserva aberta do contrato. */
export async function encerrarReservaPorCancelamento(tx: DbExecutor, contratoId: string, por: string | null) {
    if (!(await reservasInstaladas(tx))) return false;
    const aberta = await reservaAbertaDoContrato(tx, contratoId);
    return aberta ? encerrarReserva(tx, aberta.id, 'SOLTA_CANCELAMENTO', por) : false;
}

/** Descarte da única versão (D-F4-1): a reserva aberta do contrato, qualquer que seja a versão dela. */
export async function encerrarReservaPorDescarte(tx: DbExecutor, contratoId: string, por: string) {
    if (!(await reservasInstaladas(tx))) return false;
    const aberta = await reservaAbertaDoContrato(tx, contratoId);
    return aberta ? encerrarReserva(tx, aberta.id, 'SOLTA_DESCARTE', por) : false;
}

/** "Soltar o horário" (21.2, 21.8.2): a linha aberta precisa ser a vista na tela; o link da cliente continua valendo. */
export async function soltarReservaPeloOperador(tx: DbExecutor, contratoId: string, pedido: { reservaId: string; versaoId: string }, por: string) {
    const aberta = (await reservasInstaladas(tx)) ? await reservaAbertaDoContrato(tx, contratoId) : null;
    if (!aberta || aberta.id !== pedido.reservaId || aberta.versaoId !== pedido.versaoId)
        throw new ContratoServiceError('RESERVA_MUDOU', MENSAGENS_RESERVA.reservaMudou, 409);
    await encerrarReserva(tx, aberta.id, 'SOLTA_OPERADOR', por);
    return { soltaId: aberta.id };
}
