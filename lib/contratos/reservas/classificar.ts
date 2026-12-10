import { destinoConfere, type Destino } from './fontes';

/**
 * Tabela de casos 1 a 7 da liberação (21.30.2 com 21.30.3 e 21.32.1), avaliada em ordem; a primeira que casa decide.
 * Função pura: as fontes já foram lidas sob o passo 1 (sem trava de data). A conferência de vínculos e `baseHash` da
 * proposta (parte do caso 2) roda antes, no banco, e chega aqui como `baseConfere`.
 */
export type FontesDaLiberacao = {
    /** X: data do fechamento travado. */
    x: string;
    /** D: destino documentado (snapshot). */
    d: Destino;
    /** Data da proposta P, se houver. */
    dataProposta: string | null;
    /** Mensagem da falha de vínculos/baseHash da proposta; null quando confere ou não há proposta. */
    falhaDaBase: string | null;
    /** S: destino da garantia do sinal, só quando válida. */
    sinal: Destino | null;
    /** Datas das revisões abertas. */
    revisoes: string[];
    /** R: reserva aberta do contrato. */
    reserva: { data: string } | null;
};

export const MENSAGENS_RESERVA = {
    sinalDiferente: 'O sinal garante outra data/horário. Ajuste antes de liberar.',
    documentoNaoCorresponde: 'O documento não corresponde à proposta.',
    outraData: 'O documento tem outra data. Revise antes de liberar.',
    baseMudou: 'O fechamento mudou depois da preparação. Gere a versão de novo.',
    fontesForaDeX: 'A festa tem outra data no documento ou no sinal; libere uma nova versão',
    festaMudou: 'A festa mudou; libere uma nova versão.',
    reservaMudou: 'A reserva mudou. Atualize a tela.',
    versaoNaoLiberada: 'Esta versão não é a liberada à cliente agora. Atualize a tela.',
    aceiteNaoCorresponde: 'O horário reservado não corresponde ao contrato. O buffet vai enviar uma nova versão.',
    // F4b ajustes (roteiro de 09/12): depois de 'O horário de ... está ocupado.' no Reservar horário e no Renovar.
    ocupadoAoReservar: 'A reserva não foi feita. Para outro horário, edite a festa e libere uma nova versão.',
    ocupadoAoRenovar: 'A reserva não foi renovada. Para outro horário, edite a festa e libere uma nova versão.',
    // P3 da Fable (#752): unidade ou salão fora, no Reservar horário e no Renovar, com a mesma orientação.
    inelegivelAoReservar: 'A reserva não foi feita. Edite a festa e libere uma nova versão.',
    inelegivelAoRenovar: 'A reserva não foi renovada. Edite a festa e libere uma nova versão.',
    unidadeAoReservar: 'A reserva não foi feita. Habilite a unidade em Disponibilidade e tente de novo, ou edite a festa e libere uma nova versão.',
    unidadeAoRenovar: 'A reserva não foi renovada. Habilite a unidade em Disponibilidade e tente de novo, ou edite a festa e libere uma nova versão.',
} as const;

export type Classificacao =
    | { caso: 1 | 2 | 3; tipo: 'RECUSA'; mensagem: string }
    | { caso: 4 | 5 | 6; tipo: 'SEM_RESERVA'; trocaDeData: boolean }
    | { caso: 7; tipo: 'RESERVAR' };

export function classificarLiberacao(fx: FontesDaLiberacao): Classificacao {
    if (fx.sinal && !destinoConfere(fx.d, fx.sinal))
        return { caso: 1, tipo: 'RECUSA', mensagem: MENSAGENS_RESERVA.sinalDiferente };
    if (fx.dataProposta !== null) {
        if (fx.falhaDaBase) return { caso: 2, tipo: 'RECUSA', mensagem: fx.falhaDaBase };
        if (fx.d.data !== fx.dataProposta) return { caso: 2, tipo: 'RECUSA', mensagem: MENSAGENS_RESERVA.documentoNaoCorresponde };
    } else if (fx.d.data !== fx.x) {
        return { caso: 3, tipo: 'RECUSA', mensagem: MENSAGENS_RESERVA.outraData };
    }
    // Regra de R nos casos 4 a 6: criação habilitada (estamos em E4) e data de R diferente da de D -> TROCA_DE_DATA.
    const trocaDeData = fx.reserva !== null && fx.reserva.data !== fx.d.data;
    if (fx.d.data !== fx.x) return { caso: 4, tipo: 'SEM_RESERVA', trocaDeData };
    if (fx.revisoes.some(dia => dia !== fx.x)) return { caso: 5, tipo: 'SEM_RESERVA', trocaDeData };
    if (fx.reserva && fx.reserva.data !== fx.x) return { caso: 6, tipo: 'SEM_RESERVA', trocaDeData };
    return { caso: 7, tipo: 'RESERVAR' };
}

/**
 * Renovar, "Reservar horário" e aceite do participante (D-F4-12, 21.28.2): todas as fontes de data em X, sem caminho
 * "sem reserva". Devolve false quando alguma fonte está fora de X.
 */
export function fontesEmX(fx: Omit<FontesDaLiberacao, 'falhaDaBase'>) {
    return fx.d.data === fx.x && (fx.dataProposta === null || fx.dataProposta === fx.x)
        && (!fx.sinal || fx.sinal.data === fx.x) && fx.revisoes.every(dia => dia === fx.x)
        && (!fx.reserva || fx.reserva.data === fx.x);
}
