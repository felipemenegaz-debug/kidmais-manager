import { ContratoServiceError } from '../services/errors.ts';

/** O que dizer depois do motivo da recusa. Sem orientação (liberação e aceite): "gere a versão de novo". */
export type OrientacaoDaRecusa = { seOcupado?: string; seInelegivel?: string; seUnidade?: string };

export const ORIENTACAO_PADRAO = 'Ajuste a festa e gere a versão de novo.';

/** Texto das recusas de elegibilidade da 146 (unidade sem habilitação e salão inelegível). */
export function textoInelegivel(motivo: 'UNIDADE_SEM_HABILITACAO' | 'SALAO_INELEGIVEL', o: OrientacaoDaRecusa = {}): string {
    const seInelegivel = o.seInelegivel ?? ORIENTACAO_PADRAO;
    return motivo === 'UNIDADE_SEM_HABILITACAO'
        ? 'A unidade desta festa não está habilitada para a agenda. ' + (o.seUnidade ?? seInelegivel)
        : 'O salão desta festa não está disponível para reserva. ' + seInelegivel;
}

const ORIENTACAO_ANTIGA = /\s*[.;]?\s*(o buffet vai enviar uma nova versão|ajuste a festa e gere a versão de novo)\.?\s*$/i;

/**
 * No "Reservar horário" e no "Renovar", quem lê é o buffet. A recusa do salão na simulação (regime por salão) vem de
 * módulos que também falam com a cliente ("o buffet vai enviar uma nova versão"): troca esse fim pela orientação do
 * buffet; "Horário indisponível" vira a orientação de ocupado. Sem orientação, ou erro que não é recusa 409, devolve o
 * erro como veio.
 */
export function orientarRecusa(erro: unknown, o?: OrientacaoDaRecusa): unknown {
    if (!o?.seInelegivel || !o.seOcupado || !(erro instanceof ContratoServiceError) || erro.httpStatus !== 409) return erro;
    const base = erro.message.replace(ORIENTACAO_ANTIGA, '').replace(/[.:;\s]+$/, '');
    const texto = /^horário indisponível/i.test(base) ? 'O horário está ocupado. ' + o.seOcupado : base + '. ' + o.seInelegivel;
    return new ContratoServiceError(erro.code, texto, erro.httpStatus, erro.details);
}
