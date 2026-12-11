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
 * buffet; "Horário indisponível" vira a orientação de ocupado. Qualquer outro erro (sem orientação, não 409, ou 409 com
 * texto próprio, como o estado documental) volta como veio.
 */
export function orientarRecusa(erro: unknown, o?: OrientacaoDaRecusa): unknown {
    if (!o?.seInelegivel || !o.seOcupado || !(erro instanceof ContratoServiceError) || erro.httpStatus !== 409) return erro;
    let texto: string;
    if (/^horário indisponível/i.test(erro.message)) texto = 'O horário desta festa não está disponível. ' + o.seOcupado;
    else if (ORIENTACAO_ANTIGA.test(erro.message)) texto = erro.message.replace(ORIENTACAO_ANTIGA, '').replace(/[.:;\s]+$/, '') + '. ' + o.seInelegivel;
    else return erro; // outra recusa (estado documental, sinal...): já traz a própria orientação.
    return Object.assign(new ContratoServiceError(erro.code, texto, erro.httpStatus, erro.details), { cause: erro });
}
