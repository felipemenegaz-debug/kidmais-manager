import { destinoConfere, rotuloDestino, type Destino } from './destino.ts';

/**
 * F4b: frase do horário do contrato (21.2, cinco casos; 21.8.2 "Mensagens pelo estado real"; 21.10.10; 21.12.7; D-F5-4).
 * Função pura: o servidor lê as fontes (reserva aberta, sinal válido, ocupante quando vencida) e a tela só mostra.
 * Regras:
 * - O prazo efetivo do destino documentado é o maior entre a garantia válida do sinal no mesmo destino e a reserva válida.
 * - Mensagens de uma reserva existente dependem só da linha (chave ligada ou desligada). A chave e a tabela condicionam
 *   só "Reservar horário", o aviso "liberado antes da reserva automática" e "Renovar" (21.12.7).
 * - `valida_ate = agora` já não ocupa (a comparação no banco é `>`).
 */

// F4b r7 (Astra P2): `salaoNome` é o nome do salão na empresa (sem id), para dizer qual salão quando só ele difere.
export type ReservaDaTela = { id: string; versaoId: string; destino: Destino; validaAte: string; salaoNome?: string | null };
export type SinalDaTela = { destino: Destino; ate: string; salaoNome?: string | null };

export type EntradaHorario = {
    /** Instante da leitura (ISO). */
    agora: string;
    /** Momento do contrato: PREPARACAO (antes de liberar), LIBERADO (aguardando a cliente) ou OUTRO (assinado, cancelado, sem versão). */
    momento: 'PREPARACAO' | 'LIBERADO' | 'OUTRO';
    cliente: string;
    /** D: destino documentado da versão em preparação ou liberada. */
    d: Destino | null;
    /** X: data da contratação (fechamento). "Reservar horário" exige o documento e o sinal em X, como o núcleo (fontesEmX). */
    dataDaContratacao: string;
    /** Rv: datas das revisões abertas do fechamento (como o núcleo, fontesEmX e caso 5 da liberação). */
    revisoes: string[];
    /** Versão em preparação ou liberada (a dos botões). */
    versaoId: string | null;
    /** R: reserva aberta do contrato (vencida também; o banco não fecha por prazo). */
    reserva: ReservaDaTela | null;
    /** Id da última linha do histórico do contrato (aberta ou encerrada); null se nunca houve. */
    ultimaReservaId: string | null;
    /** A versão liberada já teve alguma linha (aberta ou encerrada). */
    versaoParticipou: boolean;
    /** S: garantia válida do sinal. */
    sinal: SinalDaTela | null;
    /** Reserva vencida: quem ocupa agora o destino dela (rótulo já filtrado pela empresa) ou null se livre. */
    ocupanteDepoisDoPrazo: string | null;
    chaveLigada: boolean;
    tabela: boolean;
    /**
     * F4b r8 (Astra P2): data da proposta da versão (revisão inicial); null ou ausente sem proposta. Como a classificação
     * da liberação: com proposta, o documento precisa ter a data dela (caso 2); sem proposta, a data da festa (caso 3).
     */
    dataProposta?: string | null;
};

export type AcoesHorario = {
    renovar?: { reservaId: string; versaoId: string };
    soltar?: { reservaId: string; versaoId: string; aviso: string };
    reservar?: { ultimaReservaId: string | null; versaoId: string };
};

export type TipoHorario = 'RESERVADO' | 'RESERVADO_COM_SINAL' | 'SINAL_OUTRO_DESTINO' | 'VENCIDA_LIVRE' | 'VENCIDA_TOMADA'
    | 'RESERVA_OUTRO_DESTINO' | 'SINAL' | 'LEGADO' | 'TROCA_DE_DATA' | 'DATA_DIVERGENTE' | 'NAO_RESERVADO';

export type SituacaoHorario = {
    tipo: TipoHorario;
    frase: string;
    detalhe: string | null;
    /** F4b r11 (Fable P3): as mesmas partes do detalhe, uma por motivo, para a tela mostrar um parágrafo por motivo. */
    detalhes?: string[];
    alerta: boolean;
    /** Selo de véspera: "Vence hoje" / "Vence amanhã" quando o prazo efetivo cai nas próximas 24 h. */
    selo: string | null;
    /** Prazo efetivo (ISO) quando há garantia valendo. */
    prazo: string | null;
    acoes: AcoesHorario;
};

const FUSO = 'America/Sao_Paulo';
const VINTE_QUATRO_H = 24 * 60 * 60 * 1000;

function partes(iso: string) {
    const p = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso));
    const v = (t: string) => p.find(x => x.type === t)?.value ?? '';
    return { dia: v('day'), mes: v('month'), ano: v('year'), hora: v('hour'), min: v('minute') };
}
/** '2026-12-11T17:30:00.000Z' → '11/12 14:30' (horário de Brasília). */
export function prazoCurto(iso: string) {
    const p = partes(iso);
    return `${p.dia}/${p.mes} ${p.hora}:${p.min}`;
}
/** '2026-12-11T17:30:00.000Z' → '11/12' (horário de Brasília). */
export function diaCurto(iso: string) {
    const p = partes(iso);
    return `${p.dia}/${p.mes}`;
}
const diaSp = (iso: string) => { const p = partes(iso); return `${p.ano}-${p.mes}-${p.dia}`; };

/** Selo de véspera pelo prazo efetivo: só quando vence nas próximas 24 h. */
export function seloVespera(prazo: string | null, agora: string) {
    if (!prazo) return null;
    const falta = Date.parse(prazo) - Date.parse(agora);
    if (!(falta > 0) || falta > VINTE_QUATRO_H) return null;
    return diaSp(prazo) === diaSp(agora) ? 'Vence hoje' : 'Vence amanhã';
}

const maior = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);
export const valeAgora = (iso: string, agora: string) => Date.parse(iso) > Date.parse(agora);

export const TEXTOS_HORARIO = {
    naoReservadoSemChave: 'Horário ainda não reservado. Fica garantido quando a cliente assinar.',
    naoReservadoComChave: 'Horário ainda não reservado. Fica reservado por 3 dias ao liberar para a cliente.',
    legado: 'Horário não reservado (liberado antes da reserva automática).',
    legadoComSinal: 'Sem reserva automática (liberado antes da reserva).',
    vencidaLivre: 'A reserva venceu, mas o horário ainda está livre. Renove para segurar de novo.',
    vencidaLivreSemChave: 'A reserva venceu, mas o horário ainda está livre.',
    vencidaTomada: 'Edite a festa e libere uma nova versão.',
    soltar: 'O horário volta a ficar livre na agenda. O link da cliente continua valendo, mas a assinatura depende de o horário ainda estar livre.',
    soltarTomada: 'Encerra a reserva vencida. O horário continua ocupado na agenda.',
    trocaDeData: 'Horário não reservado: esta versão muda a data da festa. A nova data fica garantida quando a cliente assinar, se ainda estiver livre.',
    revisaoEmOutraData: 'Horário não reservado: há uma revisão da festa em aberto com outra data. A data fica garantida quando a cliente assinar, se ainda estiver livre.',
    propostaEmOutraData: 'Horário não reservado: a data da proposta desta versão é diferente da data da festa. A data fica garantida quando a cliente assinar, se ainda estiver livre.',
    semRenovar: 'Enquanto isso, a reserva não pode ser renovada.',
    naoReservadoComSinalFora: 'O horário desta versão ainda não está reservado. Fica garantido quando a cliente assinar, se ainda estiver livre.',
    sinalForaPreparacao: 'A liberação será recusada enquanto o sinal garantir outro horário ou salão. Ajuste a festa para o horário e o salão do sinal ou espere a garantia vencer.',
    sinalForaLiberado: 'A assinatura da cliente será recusada enquanto o sinal garantir outro horário ou salão. Libere uma versão no horário e no salão do sinal ou espere a garantia vencer.',
    dataSemProposta: 'A liberação será recusada: a data do documento é diferente da data da festa. Revise a data antes de liberar.',
    dataForaDaProposta: 'A liberação será recusada: a data do documento é diferente da data da proposta. Revise a data antes de liberar.',
    aceiteForaDeX: 'A assinatura da cliente será recusada enquanto a data da festa for diferente da data deste documento. Libere uma nova versão com a data atual da festa.',
    aceiteComProposta: 'A assinatura da cliente será recusada enquanto a data da proposta desta versão for diferente da data da festa. Libere uma nova versão com a data atual da festa.',
    aceiteComRevisao: 'A assinatura da cliente será recusada enquanto houver uma revisão da festa em aberto com outra data. Conclua ou descarte a revisão; se a data da festa mudar, libere uma nova versão.',
    sinalForaDoisLugares: 'A assinatura da cliente será recusada enquanto os dois lugares forem diferentes. Libere uma versão no lugar do sinal ou espere a garantia vencer.',
    sinalForaDoisDestinos: 'A assinatura da cliente será recusada enquanto os dois destinos forem diferentes. Libere uma versão no destino do sinal ou espere a garantia vencer.',
    legadoSinalFora: '"Reservar horário" fica indisponível enquanto o sinal garantir outro horário ou salão. A assinatura da cliente garante o horário desta versão se ele ainda estiver livre.',
    legadoSinalTrocaDeData: '"Reservar horário" fica indisponível: a data da festa é diferente da data desta versão. O sinal segue garantindo o horário; para reservar, libere uma nova versão com a data atual da festa.',
    legadoSinalRevisao: '"Reservar horário" fica indisponível: há uma revisão da festa em aberto com outra data. O sinal segue garantindo o horário; conclua ou descarte a revisão.',
    legadoSinalProposta: '"Reservar horário" fica indisponível: a data da proposta desta versão é diferente da data da festa. O sinal segue garantindo o horário; para reservar, libere uma nova versão com a data atual da festa.',
} as const;

/**
 * F4b r4 (Astra P3): dois lugares com o mesmo rótulo (mesma data e faixa) diferem no salão, na unidade ou na agenda.
 * Null quando o rótulo já os distingue.
 */
const LUGARES = { salao: ['um salão', 'outro salão', 'o salão'], unidade: ['uma unidade', 'outra unidade', 'a unidade'], agenda: ['uma agenda', 'outra agenda', 'a agenda'] } as const;
type Lugar = keyof typeof LUGARES;
function mesmoRotulo(a: Destino, b: Destino): Lugar | null {
    if (rotuloDestino(a) !== rotuloDestino(b)) return null;
    return a.salaoId !== b.salaoId ? 'salao' : a.unidadeId !== b.unidadeId ? 'unidade' : 'agenda';
}
/**
 * F4b r7 (Astra P2): o lugar dito na frase. Com o nome do salão, "o salão "Salão B"" (ou "no salão "Salão B""); sem ele,
 * o genérico (0 = um, 1 = outro, 2 = o). `em` pede a forma com preposição.
 */
function lugarNaFrase(l: Lugar, forma: 0 | 1 | 2, nome?: string | null, em = false) {
    if (l === 'salao' && nome) return `${em ? 'no' : 'o'} salão "${nome}"`;
    return `${em ? 'em ' : ''}${LUGARES[l][forma]}`;
}

/** F4b: resumo da reserva aberta na lista de contratos e na ficha da cliente (só o prazo da reserva; o sinal fica na tela do contrato). */
export type ResumoReserva = { texto: string; selo: string | null; vencida: boolean };
export function resumoDaReserva(validaAte: string, agora: string): ResumoReserva {
    if (!valeAgora(validaAte, agora)) return { texto: `Reserva vencida em ${prazoCurto(validaAte)}`, selo: null, vencida: true };
    return { texto: `Horário reservado até ${prazoCurto(validaAte)}`, selo: seloVespera(validaAte, agora), vencida: false };
}

/**
 * Frase do horário para o topo do contrato, a lista e a ficha da cliente. Null quando não se aplica (assinado, cancelado).
 * F4b r10 (reorganização pedida por Felipe depois da r9): a situação é montada em duas partes independentes.
 * - Garantia (`garantiaDoHorario`): tipo, frase, prazo, selo e ações, pelo que garante o horário (reserva e/ou sinal) ou
 *   "não reservado". Não depende dos impedimentos.
 * - Impedimentos (`impedimentosDoHorario`): o que a liberação ou a assinatura vão recusar. Vão no detalhe, depois da
 *   informação da garantia, e acendem o alerta. Um impedimento nunca apaga a garantia, e a garantia nunca esconde um
 *   impedimento.
 */
export function situacaoHorario(e: EntradaHorario): SituacaoHorario | null {
    if (e.momento === 'OUTRO' || !e.d) return null;
    const c = contextoDoHorario(e, e.d);
    const g = garantiaDoHorario(e, e.d, c);
    const impedimentos = impedimentosDoHorario(e, c).filter(t => t !== g.detalhe);
    const detalhes = [...(g.detalhes ?? (g.detalhe ? [g.detalhe] : [])), ...impedimentos];
    return { ...g, detalhe: juntarTextos(detalhes), detalhes, alerta: g.alerta || impedimentos.length > 0 };
}

/** Uma parte fica como está; com mais de uma, cada uma termina em ponto ("Sinal garante até 11/12 12:00. A assinatura ..."). */
function juntarTextos(partes: string[]) {
    return partes.length === 0 ? null : partes.length === 1 ? partes[0] : partes.map(t => (/[.!?]$/.test(t) ? t : `${t}.`)).join(' ');
}

type ContextoHorario = ReturnType<typeof contextoDoHorario>;

function contextoDoHorario(e: EntradaHorario, d: Destino) {
    const r = e.reserva, s = e.sinal;
    const sinalNoDestino = s && destinoConfere(d, s.destino) ? s : null;
    // F4b r2/r3 (Astra P2): fontes fora de X como o núcleo (fontesEmX; casos 4 e 5): documento em outra data ou revisão
    // aberta em outra data. Nesses casos a liberação não cria reserva e "Reservar horário" e "Renovar" são recusados.
    const foraDeX = d.data !== e.dataDaContratacao ? TEXTOS_HORARIO.trocaDeData
        : e.revisoes.some(dia => dia !== e.dataDaContratacao) ? TEXTOS_HORARIO.revisaoEmOutraData
        // F4b r12 (Astra P2): proposta em outra data que a festa; o núcleo recusa "Reservar horário", Renovar e o aceite.
        : e.dataProposta != null && e.dataProposta !== e.dataDaContratacao ? TEXTOS_HORARIO.propostaEmOutraData : null;
    const ativa = e.chaveLigada && e.tabela;
    // F4b r5 (Astra P2): sinal válido em outro horário ou salão que o da versão.
    const sinalFora = s && !sinalNoDestino ? s : null;
    // F4b r8 (Astra P2): a versão liberada que já teve reserva passa pela conferência da assinatura (todas as fontes na
    // data da festa), com a chave ligada, desligada ou suspensa. A versão legada (sem linha) não é conferida.
    const conferidaNoAceite = e.momento === 'LIBERADO' && e.versaoParticipou && e.tabela;
    // A reserva aberta é desta versão e do documento dela.
    const reservaDaVersao = !!r && destinoConfere(d, r.destino, 'DOCUMENTO') && r.versaoId === e.versaoId;
    const podeRenovar = ativa && e.momento === 'LIBERADO' && reservaDaVersao;
    // F4b r12 (Fable P3): a garantia ofereceria Renovar se a data estivesse certa (reserva válida, ou vencida com o
    // horário livre e sem o sinal cobrindo; sem sinal em outro destino). Só aí faz sentido dizer que não pode renovar.
    const sinalCobreReserva = !!r && !!sinalNoDestino && destinoConfere(r.destino, sinalNoDestino.destino);
    const renovariaSemData = podeRenovar && !(s && !sinalNoDestino)
        && (valeAgora(r!.validaAte, e.agora) || (!sinalCobreReserva && !e.ocupanteDepoisDoPrazo));
    // F4b r8 (Astra P2): em preparação, a data que a liberação recusa (casos 2 e 3).
    const recusaDaData = !ativa || e.momento !== 'PREPARACAO' ? null
        : e.dataProposta != null ? (d.data !== e.dataProposta ? TEXTOS_HORARIO.dataForaDaProposta : null)
        : d.data !== e.dataDaContratacao ? TEXTOS_HORARIO.dataSemProposta : null;
    return { sinalNoDestino, foraDeX, ativa, sinalFora, conferidaNoAceite, reservaDaVersao, podeRenovar, renovariaSemData, recusaDaData,
        // F4b r3 (Astra P3): em preparação, a versão dos botões ainda não foi liberada.
        qualVersao: e.momento === 'PREPARACAO' ? 'versão em preparação' : 'versão liberada' };
}

/** O que a liberação ou a assinatura vão recusar, na ordem do núcleo. Independe de haver garantia. */
function impedimentosDoHorario(e: EntradaHorario, c: ContextoHorario): string[] {
    const lista: string[] = [];
    if (e.momento === 'PREPARACAO' && c.ativa) {
        // Classificação da liberação: caso 1 (sinal em outro destino), casos 2 e 3 (data do documento).
        if (c.sinalFora) lista.push(TEXTOS_HORARIO.sinalForaPreparacao);
        if (c.recusaDaData) lista.push(c.recusaDaData);
    }
    if (c.conferidaNoAceite) {
        // Conferência da assinatura: sinal no destino da versão e todas as fontes na data da festa.
        if (c.sinalFora) lista.push(!c.reservaDaVersao ? TEXTOS_HORARIO.sinalForaLiberado
            : mesmoRotulo(c.sinalFora.destino, e.reserva!.destino) ? TEXTOS_HORARIO.sinalForaDoisLugares : TEXTOS_HORARIO.sinalForaDoisDestinos);
        // F4b r11 (Astra P2 e Fable P3): a recusa da assinatura aparece com a chave ligada ou desligada; quando o Renovar
        // some pela mesma razão (r4, Fable P3), diz isso em seguida.
        if (c.foraDeX) {
            lista.push(c.foraDeX === TEXTOS_HORARIO.revisaoEmOutraData ? TEXTOS_HORARIO.aceiteComRevisao
                : c.foraDeX === TEXTOS_HORARIO.propostaEmOutraData ? TEXTOS_HORARIO.aceiteComProposta : TEXTOS_HORARIO.aceiteForaDeX);
            if (c.renovariaSemData) lista.push(TEXTOS_HORARIO.semRenovar);
        }
    }
    return lista;
}

/** Tipo, frase, prazo, selo e ações pelo que garante o horário. O detalhe aqui é só informação da garantia. */
function garantiaDoHorario(e: EntradaHorario, d: Destino, c: ContextoHorario): SituacaoHorario {
    // Na garantia, `detalhes` (quando vem) são as partes informativas, uma por parágrafo.
    const r = e.reserva, s = e.sinal;
    const { sinalNoDestino, foraDeX, ativa, sinalFora, qualVersao } = c;
    const base = { detalhe: null, alerta: false, selo: null, prazo: null, acoes: {} as AcoesHorario };
    // F4b r5 (Astra P2): o sinal que garante o horário desta versão, dito junto da reserva de outra versão.
    const fraseSinalAqui = sinalNoDestino ? ` O sinal garante o horário desta versão até ${prazoCurto(sinalNoDestino.ate)}.` : '';
    // F4b r7 (Fable P3 e Astra P2): o que o sinal fora garante, com o nome do salão quando só ele difere.
    const lugarSinalFora = sinalFora ? mesmoRotulo(sinalFora.destino, d) : null;
    const garantiaSinalFora = !sinalFora ? '' : lugarSinalFora
        ? `O sinal garante ${lugarNaFrase(lugarSinalFora, 1, sinalFora.salaoNome)} no mesmo horário (${rotuloDestino(d)}) até ${prazoCurto(sinalFora.ate)}`
        : `O sinal garante o horário de ${rotuloDestino(sinalFora.destino)}, até ${prazoCurto(sinalFora.ate)}`;

    if (r) {
        const valida = valeAgora(r.validaAte, e.agora);
        // F4b r1 (Astra P2): com o documento sem salão, o sinal só soma prazo se garantir o mesmo lugar que a reserva ocupa.
        const sinalNaReserva = sinalNoDestino && destinoConfere(r.destino, sinalNoDestino.destino) ? sinalNoDestino : null;
        // F4b r2 (Astra P2): o aviso de Soltar compara o sinal com o lugar da própria reserva, mesmo que o documento atual seja outro.
        const sinalGuardaReserva = s && destinoConfere(r.destino, s.destino) ? s : null;
        const avisoSoltar = sinalGuardaReserva ? `O horário continua garantido pelo sinal até ${prazoCurto(sinalGuardaReserva.ate)}.`
            : !valida && e.ocupanteDepoisDoPrazo ? TEXTOS_HORARIO.soltarTomada : TEXTOS_HORARIO.soltar;
        const soltar = { reservaId: r.id, versaoId: r.versaoId, aviso: avisoSoltar };
        const renovar = c.podeRenovar && !foraDeX ? { renovar: { reservaId: r.id, versaoId: r.versaoId } } : {};
        // F4b r11 (Astra P2): documento sem salão e sinal em outro salão que o da reserva: prazo e selo seguem a reserva,
        // e o detalhe diz qual salão o sinal garante e até quando.
        const lugarDoSinal = sinalNoDestino && !sinalNaReserva ? mesmoRotulo(sinalNoDestino.destino, r.destino) : null;
        const sinalEmOutroLugar = !sinalNoDestino || sinalNaReserva ? null : lugarDoSinal
            ? `O sinal garante ${lugarNaFrase(lugarDoSinal, 1, sinalNoDestino.salaoNome)} no mesmo horário até ${prazoCurto(sinalNoDestino.ate)}.`
            : `O sinal garante o horário até ${prazoCurto(sinalNoDestino.ate)}.`;
        if (!c.reservaDaVersao) {
            // 21.12.7: reserva de outra versão ou outro destino (por ex. chave desligada com V2 liberada).
            // F4b r2 (Astra P3): mesmo lugar e outra versão (por ex. só os convidados mudaram) tem frase própria.
            const mesmoLugar = destinoConfere(d, r.destino, 'DOCUMENTO');
            const quando = valida ? `até ${prazoCurto(r.validaAte)}` : `vencida em ${prazoCurto(r.validaAte)}`;
            if (mesmoLugar) {
                // F4b r4 (Astra P2): o horário é o mesmo; prazo e selo pelas garantias válidas dele (reserva e sinal no mesmo lugar).
                const prazo = valida ? (sinalNaReserva ? maior(sinalNaReserva.ate, r.validaAte) : r.validaAte) : (sinalNoDestino?.ate ?? null);
                // F4b r7 (Fable P3): a frase usa o mesmo sinal do prazo. Com a reserva válida e o sinal em outro salão do
                // documento sem salão, a frase diz qual salão o sinal garante (o prazo segue o da reserva).
                // F4b r12 (Astra P3): também com a reserva vencida, o sinal em outro salão diz qual (prazo e selo pelo sinal).
                const lugarSinal = sinalNoDestino && !sinalNaReserva ? mesmoRotulo(sinalNoDestino.destino, r.destino) : null;
                const sinalDaFrase = valida ? sinalNaReserva : lugarSinal ? null : sinalNoDestino;
                const fraseSinal = sinalDaFrase ? ` O sinal garante o horário até ${prazoCurto(sinalDaFrase.ate)}.`
                    : sinalNoDestino && lugarSinal ? ` O sinal garante ${lugarNaFrase(lugarSinal, 1, sinalNoDestino.salaoNome)} no mesmo horário até ${prazoCurto(sinalNoDestino.ate)}.`
                    : sinalNoDestino ? ` O sinal garante o horário até ${prazoCurto(sinalNoDestino.ate)}.` : '';
                return { ...base, tipo: 'RESERVA_OUTRO_DESTINO', alerta: true, prazo, selo: seloVespera(prazo, e.agora),
                    frase: `Reserva da versão anterior, no mesmo horário, ${quando}.${fraseSinal}${garantiaSinalFora ? ` ${garantiaSinalFora}.` : ''} A versão atual ainda não tem reserva própria.`,
                    acoes: { soltar } };
            }
            const lugar = mesmoRotulo(d, r.destino);
            // F4b r4 (Astra P2): a reserva que vence nas próximas 24 h mantém o selo, como na lista e no início.
            // F4b r5 (Astra P2): com o sinal garantindo o horário desta versão, prazo e selo são os dele.
            const prazo = sinalNoDestino ? sinalNoDestino.ate : valida ? r.validaAte : null;
            return { ...base, tipo: 'RESERVA_OUTRO_DESTINO', alerta: true, prazo, selo: seloVespera(prazo, e.agora),
                frase: (lugar ? `Reserva de ${rotuloDestino(r.destino)} ${lugarNaFrase(lugar, 1, r.salaoNome, true)} ${quando} (não é ${LUGARES[lugar][2]} da ${qualVersao}).`
                    : `Reserva de ${rotuloDestino(r.destino)} ${quando} (não é o destino da ${qualVersao}).`) + fraseSinalAqui
                    + (garantiaSinalFora ? ` ${garantiaSinalFora}.` : ''),
                acoes: { soltar } };
        }
        if (sinalFora) {
            // Linha 3 da 21.2 (D-F4-3 revista): sinal confirmado depois da liberação, em outro destino. A recusa da
            // assinatura vem dos impedimentos. Renovar é recusado pelo núcleo enquanto o sinal garante outro destino: só Soltar.
            // F4b r4 (Astra P3): mesmo rótulo (por ex. outro salão no mesmo horário): a frase diz o que difere.
            const lugar = mesmoRotulo(sinalFora.destino, r.destino);
            const ocupacao = `o horário ${e.ocupanteDepoisDoPrazo ? `está ocupado por ${e.ocupanteDepoisDoPrazo}` : 'ainda está livre'}`;
            // F4b r3 (Astra P3): o selo de véspera segue o prazo da reserva válida, como na lista e no início.
            const prazo = valida ? r.validaAte : null;
            if (lugar) return { ...base, tipo: 'SINAL_OUTRO_DESTINO', alerta: true, prazo, selo: seloVespera(prazo, e.agora), acoes: { soltar },
                frase: valida ? `O sinal garante ${lugarNaFrase(lugar, 0, sinalFora.salaoNome)} e a ${qualVersao} reserva ${lugarNaFrase(lugar, 1, r.salaoNome)}, no mesmo horário (${rotuloDestino(r.destino)}): sinal até ${prazoCurto(sinalFora.ate)}, reserva até ${prazoCurto(r.validaAte)}.`
                    : `O sinal garante ${lugarNaFrase(lugar, 0, sinalFora.salaoNome)} e a reserva era ${lugar === 'salao' && r.salaoNome ? `do salão "${r.salaoNome}"` : `de ${LUGARES[lugar][1]}`}, no mesmo horário (${rotuloDestino(r.destino)}): sinal até ${prazoCurto(sinalFora.ate)}; a reserva venceu em ${prazoCurto(r.validaAte)} e ${ocupacao}.` };
            // F4b r2 (Astra P2): com a reserva vencida, diz o vencimento e se o horário dela está livre ou ocupado.
            return { ...base, tipo: 'SINAL_OUTRO_DESTINO', alerta: true, prazo, selo: seloVespera(prazo, e.agora), acoes: { soltar },
                frase: valida ? `O sinal garante o horário de ${rotuloDestino(sinalFora.destino)}, até ${prazoCurto(sinalFora.ate)}; a ${qualVersao} reserva ${rotuloDestino(r.destino)}, até ${prazoCurto(r.validaAte)}.`
                    : `O sinal garante o horário de ${rotuloDestino(sinalFora.destino)}, até ${prazoCurto(sinalFora.ate)}; a reserva de ${rotuloDestino(r.destino)} venceu em ${prazoCurto(r.validaAte)} e ${ocupacao}.` };
        }
        if (valida) {
            const prazo = sinalNaReserva ? maior(sinalNaReserva.ate, r.validaAte) : r.validaAte;
            return { ...base, tipo: sinalNaReserva ? 'RESERVADO_COM_SINAL' : 'RESERVADO', prazo, selo: seloVespera(prazo, e.agora),
                frase: sinalNaReserva ? `Horário reservado até ${prazoCurto(prazo)}` : `Horário reservado para ${e.cliente} até ${prazoCurto(prazo)}`,
                detalhe: sinalNaReserva ? `Sinal garante até ${prazoCurto(sinalNaReserva.ate)}` : sinalEmOutroLugar,
                acoes: { soltar, ...renovar } };
        }
        if (sinalNaReserva) {
            // Reserva vencida com o sinal ainda garantindo: sem "Renovar" como urgência (21.8.2).
            return { ...base, tipo: 'RESERVADO_COM_SINAL', prazo: sinalNaReserva.ate, selo: seloVespera(sinalNaReserva.ate, e.agora),
                frase: `Reserva vencida em ${prazoCurto(r.validaAte)}`, detalhe: `O sinal garante até ${prazoCurto(sinalNaReserva.ate)}`, acoes: { soltar } };
        }
        if (e.ocupanteDepoisDoPrazo)
            return { ...base, tipo: 'VENCIDA_TOMADA', alerta: true,
                frase: `Reserva vencida; horário ocupado por ${e.ocupanteDepoisDoPrazo}.`, acoes: { soltar },
                ...comPartes([TEXTOS_HORARIO.vencidaTomada, sinalEmOutroLugar]) };
        return { ...base, tipo: 'VENCIDA_LIVRE', alerta: true, frase: `Reserva vencida em ${prazoCurto(r.validaAte)}`,
            acoes: { soltar, ...renovar }, ...comPartes([renovar.renovar ? TEXTOS_HORARIO.vencidaLivre : TEXTOS_HORARIO.vencidaLivreSemChave, sinalEmOutroLugar]) };
    }

    // Sem reserva aberta. D-F4-11 e 21.10.10: versão liberada antes da reserva automática (sem linha), com a criação habilitada.
    const legadaAtiva = e.momento === 'LIBERADO' && ativa && !e.versaoParticipou && !!e.versaoId;
    const reservar = legadaAtiva && !foraDeX && e.versaoId ? { reservar: { ultimaReservaId: e.ultimaReservaId, versaoId: e.versaoId } } : null;
    if (sinalNoDestino) {
        const sinal = { ...base, tipo: 'SINAL' as const, prazo: sinalNoDestino.ate, selo: seloVespera(sinalNoDestino.ate, e.agora) };
        if (reservar) return { ...sinal, frase: `Sinal garante até ${prazoCurto(sinalNoDestino.ate)}`, detalhe: TEXTOS_HORARIO.legadoComSinal, acoes: reservar };
        // F4b ajustes (Astra r12 P3): versão legada com a data fora (proposta, revisão ou troca): o sinal segue garantindo,
        // e o detalhe diz por que "Reservar horário" não aparece.
        const semReservar = !legadaAtiva || !foraDeX ? null
            : foraDeX === TEXTOS_HORARIO.propostaEmOutraData ? TEXTOS_HORARIO.legadoSinalProposta
            : foraDeX === TEXTOS_HORARIO.revisaoEmOutraData ? TEXTOS_HORARIO.legadoSinalRevisao : TEXTOS_HORARIO.legadoSinalTrocaDeData;
        return { ...sinal, frase: `Horário garantido pelo sinal até ${prazoCurto(sinalNoDestino.ate)}`, ...(semReservar ? { detalhe: semReservar } : {}) };
    }
    if (sinalFora) {
        // F4b r9/r10 (Astra P2 e Fable P3): o que o sinal garante aparece com a chave ligada ou desligada, em preparação ou
        // liberada, mesmo quando a versão muda a data. O detalhe diz o que acontece com esta versão, quando não há impedimento.
        const detalhe = c.conferidaNoAceite || (ativa && e.momento === 'PREPARACAO') ? null
            : ativa && e.momento === 'LIBERADO' ? TEXTOS_HORARIO.legadoSinalFora : TEXTOS_HORARIO.naoReservadoComSinalFora;
        return { ...base, tipo: 'SINAL_OUTRO_DESTINO', alerta: true, detalhe,
            frase: `${garantiaSinalFora}, e não ${lugarSinalFora ? LUGARES[lugarSinalFora][2] : 'o horário'} da ${qualVersao}.` };
    }
    if (c.recusaDaData) return { ...base, tipo: 'DATA_DIVERGENTE',
        frase: e.dataProposta != null ? 'Horário não reservado: a data do documento é diferente da data da proposta.' : 'Horário não reservado: a data do documento é diferente da data da festa.' };
    if (c.conferidaNoAceite && foraDeX) return { ...base, tipo: 'TROCA_DE_DATA',
        frase: foraDeX === TEXTOS_HORARIO.revisaoEmOutraData ? 'Horário não reservado: há uma revisão da festa em aberto com outra data.'
            : foraDeX === TEXTOS_HORARIO.propostaEmOutraData ? 'Horário não reservado: a data da proposta desta versão é diferente da data da festa.'
            : 'Horário não reservado: a data da festa é diferente da data desta versão.' };
    // F4b r1 (Astra P2): versão sem linha porque muda a data (casos 4 a 6): o núcleo recusa "Reservar horário".
    if (foraDeX && (legadaAtiva || (ativa && e.momento === 'PREPARACAO'))) return { ...base, tipo: 'TROCA_DE_DATA', frase: foraDeX };
    if (reservar) return { ...base, tipo: 'LEGADO', alerta: true, frase: TEXTOS_HORARIO.legado, acoes: reservar };
    return { ...base, tipo: 'NAO_RESERVADO',
        frase: ativa && e.momento === 'PREPARACAO' ? TEXTOS_HORARIO.naoReservadoComChave : TEXTOS_HORARIO.naoReservadoSemChave };
}

/** Detalhe e partes da garantia, sem as vazias. */
function comPartes(partes: Array<string | null>) {
    const detalhes = partes.filter((t): t is string => !!t);
    return { detalhe: juntarTextos(detalhes), detalhes };
}

/** O que a cliente vê na página do contrato (D-F4-5): só com reserva da versão dela; data, hora e "horário de Brasília". */
export function horarioParaCliente(e: { agora: string; reservaValidaAte: string | null; sinalAte: string | null }) {
    if (!e.reservaValidaAte) return null;
    const prazo = e.sinalAte && valeAgora(e.sinalAte, e.agora) ? maior(e.sinalAte, e.reservaValidaAte) : e.reservaValidaAte;
    if (!valeAgora(prazo, e.agora)) return { vencida: true, texto: 'O prazo de reserva venceu. A assinatura depende de o horário ainda estar livre.' };
    const p = partes(prazo);
    return { vencida: false, texto: `Seu horário está reservado até ${p.dia}/${p.mes} às ${p.hora}:${p.min} (horário de Brasília). Assine até lá.` };
}
