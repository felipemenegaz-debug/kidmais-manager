import type { DbExecutor } from '../../db/contracts';
import type { ContratoSnapshot } from '../repositories/models';
import { recebimentosInstalados } from '../../pre-reserva/destinacao';
import { datasDasRevisoesAbertas, destino, destinoConfere, destinoDocumentado, lerFechamentoDaReserva, type Destino } from './fontes';
import { reservaAoLiberarLigada, reservasInstaladas } from './instaladas';
import { resumoDaReserva, situacaoHorario, valeAgora, type ResumoReserva, type EntradaHorario, type ReservaDaTela, type SinalDaTela, type SituacaoHorario } from './situacao';

/**
 * F4b: leituras do horário para as telas, só SELECT e sem trava (nem C, nem `FOR UPDATE` do recebimento, nem a habilitação
 * da unidade): a tela mostra, o serviço confere tudo de novo sob as travas (RESERVA_MUDOU quando a tela está velha).
 * Instantes em ISO UTC (`to_char`) para a frase em horário de Brasília; a comparação exata continua no banco nos serviços.
 */
const ISO = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

type LinhaContrato = {
    agora: string; contrato: string; fechamento_status: string; fechamento_id: string; preparacao: string | null;
    versao_status: string | null; snapshot: ContratoSnapshot | null; edicao: string | null; liberada: boolean;
    data_proposta: string | null;
};

/** Momento do contrato para a frase: o mesmo critério de `exigirPreparacaoLiberada` (liberacao.ts), sem trava. */
function momentoDe(l: LinhaContrato): EntradaHorario['momento'] {
    if (l.contrato === 'CANCELADO' || l.contrato === 'ASSINADO' || l.fechamento_status !== 'AGUARDANDO_CONTRATO') return 'OUTRO';
    if (!l.preparacao || l.versao_status !== 'ATIVA' || !l.snapshot) return 'OUTRO';
    return l.edicao === 'AGUARDANDO_CLIENTE' && l.liberada ? 'LIBERADO' : 'PREPARACAO';
}

/** Exportada também para a prova PG (nome do salão preso à empresa). */
export async function lerReservaAberta(tx: DbExecutor, contratoId: string): Promise<ReservaDaTela | null> {
    const r = (await tx.query<{ id: string; versao: string; data: string; inicio: string; fim: string; cfg: string | null; unidade: string | null; salao: string | null; salao_nome: string | null; valida: string }>(
        `SELECT r.id::text AS id, r.contrato_versao_id::text AS versao, r.data_evento::text AS data, r.horario_inicio::text AS inicio,
                r.horario_fim::text AS fim, r.configuracao_agenda_id::text AS cfg, r.estabelecimento_id::text AS unidade,
                r.salao_id::text AS salao, sa.nome AS salao_nome, ${ISO('r.valida_ate')} AS valida
           FROM contrato_reservas_horario r
           LEFT JOIN agenda_saloes sa ON sa.id = r.salao_id AND sa.empresa_id = r.empresa_id
          WHERE r.contrato_id = $1::uuid AND r.encerramento IS NULL`, [contratoId])).rows[0];
    return r ? { id: r.id, versaoId: r.versao, validaAte: r.valida, salaoNome: r.salao_nome,
        destino: destino({ data: r.data, inicio: r.inicio, fim: r.fim, configuracaoId: r.cfg, unidadeId: r.unidade, salaoId: r.salao }) } : null;
}

/** S sem trava: o mesmo filtro e a mesma configuração (a do fechamento) de `travarSinal` (fontes.ts), só a garantia válida agora. */
export async function lerSinalValido(tx: DbExecutor, empresaId: string, fechamentoId: string, configuracaoId: string): Promise<SinalDaTela | null> {
    if (!(await recebimentosInstalados(tx))) return null;
    const a = (await tx.query<{ data: string; inicio: string; fim: string; unidade: string | null; salao: string | null; salao_nome: string | null; ate: string }>(
        `SELECT (ac.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date::text AS data,
                (ac.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time::text AS inicio,
                (ac.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time::text AS fim,
                ac.estabelecimento_id::text AS unidade, ac.salao_id::text AS salao, sa.nome AS salao_nome, ${ISO('r.garantia_ate')} AS ate
           FROM pre_reserva_recebimentos r
           JOIN pre_reserva_aceites ac ON ac.empresa_id = r.empresa_id AND ac.fechamento_id = r.fechamento_id AND ac.sequencia = r.aceite_sequencia
           LEFT JOIN agenda_saloes sa ON sa.id = ac.salao_id AND sa.empresa_id = r.empresa_id
          WHERE r.empresa_id = $1::uuid AND r.fechamento_id = $2::uuid AND r.sinal_garantido_centavos IS NOT NULL
            AND r.encerramento IS NULL AND r.devolucao_assumida_em IS NULL AND r.garantia_ate > clock_timestamp()
          LIMIT 1`, [empresaId, fechamentoId])).rows[0];
    return a ? { ate: a.ate, salaoNome: a.salao_nome, destino: destino({ data: a.data, inicio: a.inicio, fim: a.fim, configuracaoId, unidadeId: a.unidade, salaoId: a.salao }) } : null;
}

/**
 * Reserva vencida: o destino dela está tomado agora? Mesma consulta de conflito do aceite (`kidmais094_conflito_ocupacao`,
 * STABLE, exclui o próprio fechamento) e os bloqueios da agenda; sem a habilitação, que trava. Sem titular (21.2: o
 * ocupante pode ser de outra unidade; a agenda mostra o detalhe a quem tem pertencimento).
 */
async function ocupanteDoDestino(tx: DbExecutor, empresaId: string, fechamentoId: string, d: Destino): Promise<string | null> {
    const r = (await tx.query<{ conflito: boolean; bloqueio: boolean }>(
        `SELECT public.kidmais094_conflito_ocupacao($1::uuid, $2::date, $3::time, $4::time, $5::uuid, $6::uuid, $7::uuid, $8::uuid) AS conflito,
                EXISTS (SELECT 1 FROM bloqueios_agenda b WHERE b.ativo AND b.data = $2::date
                          AND kidmais062_bloqueio_aplica(b.empresa_id, b.estabelecimento_id, $5::uuid, $6::uuid)
                          AND (b.dia_inteiro OR b.horario_inicio IS NULL OR b.horario_fim IS NULL OR (b.horario_inicio < $4::time AND b.horario_fim > $3::time))) AS bloqueio`,
        [fechamentoId, d.data, d.inicio, d.fim, empresaId, d.unidadeId, d.configuracaoId, d.salaoId])).rows[0];
    if (r?.conflito) return 'outra festa ou reserva';
    if (r?.bloqueio) return 'um bloqueio da agenda';
    return null;
}

/** Criação habilitada para a tela: chave ligada, tabela presente e controle sem suspensão (sem a trava C). */
async function criacaoAtiva(tx: DbExecutor) {
    if (!reservaAoLiberarLigada()) return false;
    const r = (await tx.query<{ ativa: boolean }>(
        'SELECT criacao_suspensa_em IS NULL AS ativa FROM contrato_reservas_controle WHERE id')).rows[0];
    return r?.ativa === true;
}

/**
 * Frase do horário do contrato (topo da tela), presa à empresa comprovada. Null quando não se aplica (assinado,
 * cancelado, sem versão em preparação) ou o contrato não é da empresa.
 */
export async function horarioDoContrato(tx: DbExecutor, contratoId: string, empresaId: string): Promise<SituacaoHorario | null> {
    const l = (await tx.query<LinhaContrato>(
        `SELECT ${ISO('clock_timestamp()')} AS agora, c.status AS contrato, f.status AS fechamento_status, f.id::text AS fechamento_id,
                cf.versao_em_preparacao_id::text AS preparacao, cv.status AS versao_status, cv.snapshot, e.estado AS edicao,
                (e.liberado_em IS NOT NULL) AS liberada,
                -- F4b r8 (Astra P2): data da proposta como dataDaProposta (D-F4-12); null sem proposta.
                CASE WHEN e.dados_fonte->'revisaoInicial' IS NOT NULL
                     THEN left(e.dados_fonte->'revisaoInicial'->'fechamento'->>'dataEvento', 10) END AS data_proposta
           FROM contratos c
           JOIN fechamentos f ON f.id = c.fechamento_id AND f.empresa_id = $2::uuid
           LEFT JOIN contrato_fluxos cf ON cf.contrato_id = c.id
           LEFT JOIN contrato_versoes cv ON cv.id = cf.versao_em_preparacao_id AND cv.contrato_id = c.id
           LEFT JOIN contrato_edicoes e ON e.contrato_versao_id = cv.id
          WHERE c.id = $1::uuid`, [contratoId, empresaId])).rows[0];
    if (!l) return null;
    const momento = momentoDe(l);
    if (momento === 'OUTRO') return null;
    const f = await lerFechamentoDaReserva(tx, l.fechamento_id);
    const d = destinoDocumentado(l.snapshot!, f);
    const tabela = await reservasInstaladas(tx);
    const reserva = tabela ? await lerReservaAberta(tx, contratoId) : null;
    const hist = tabela ? (await tx.query<{ ultima: string | null; participou: boolean }>(
        `SELECT (SELECT id::text FROM contrato_reservas_horario WHERE contrato_id = $1::uuid ORDER BY reservada_em DESC, id DESC LIMIT 1) AS ultima,
                EXISTS (SELECT 1 FROM contrato_reservas_horario WHERE contrato_versao_id = $2::uuid) AS participou`,
        [contratoId, l.preparacao])).rows[0] : null;
    const sinal = await lerSinalValido(tx, empresaId, f.id, f.configuracaoId);
    const vencida = reserva && !valeAgora(reserva.validaAte, l.agora);
    return situacaoHorario({
        agora: l.agora, momento, cliente: l.snapshot!.contratante.nomeCompleto, d, dataDaContratacao: f.data,
        revisoes: await datasDasRevisoesAbertas(tx, f.id), versaoId: l.preparacao,
        reserva, ultimaReservaId: hist?.ultima ?? null, versaoParticipou: hist?.participou ?? false, sinal,
        ocupanteDepoisDoPrazo: vencida ? await ocupanteDoDestino(tx, empresaId, f.id, reserva.destino) : null,
        chaveLigada: tabela && await criacaoAtiva(tx), tabela, dataProposta: l.data_proposta,
    });
}

/** Prazo da reserva aberta por contrato (lista e ficha da cliente), presos à empresa. Inclui a vencida (resumo diz qual). */
export async function reservasDaLista(tx: DbExecutor, empresaId: string, contratoIds: string[]): Promise<Map<string, ResumoReserva>> {
    const ids = [...new Set(contratoIds)];
    if (!ids.length || !(await reservasInstaladas(tx))) return new Map();
    const r = await tx.query<{ contrato: string; valida: string; agora: string }>(
        `SELECT r.contrato_id::text AS contrato, ${ISO('r.valida_ate')} AS valida, ${ISO('clock_timestamp()')} AS agora
           FROM contrato_reservas_horario r
          WHERE r.empresa_id = $1::uuid AND r.contrato_id = ANY($2::uuid[]) AND r.encerramento IS NULL`, [empresaId, ids]);
    return new Map(r.rows.map(x => [x.contrato, resumoDaReserva(x.valida, x.agora)]));
}

/** Início do painel: reservas abertas da empresa que vencem nas próximas 24 h (ainda valendo). */
export async function reservasQueVencemEm24h(tx: DbExecutor, empresaId: string): Promise<number> {
    if (!(await reservasInstaladas(tx))) return 0;
    const r = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM contrato_reservas_horario r
          WHERE r.empresa_id = $1::uuid AND r.encerramento IS NULL
            AND r.valida_ate > clock_timestamp() AND r.valida_ate <= clock_timestamp() + interval '24 hours'`, [empresaId]);
    return Number(r.rows[0]?.n ?? 0);
}

/** Página da cliente (D-F4-5): só o prazo da reserva da versão liberada e o da garantia do sinal; nada de ids. */
export async function prazosParaCliente(tx: DbExecutor, contratoId: string, versaoId: string): Promise<{ reservaValidaAte: string | null; sinalAte: string | null; agora: string }> {
    const agora = (await tx.query<{ agora: string }>(`SELECT ${ISO('clock_timestamp()')} AS agora`)).rows[0]!.agora;
    if (!(await reservasInstaladas(tx))) return { reservaValidaAte: null, sinalAte: null, agora };
    // r1 (Astra P2): prazo, destino e fechamento num SELECT só, preso à versão (sem reler a reserva só pelo contrato).
    const r = (await tx.query<{ empresa: string; fechamento: string; cfg: string; data: string; inicio: string; fim: string;
        rcfg: string | null; unidade: string | null; salao: string | null; valida: string }>(
        `SELECT r.empresa_id::text AS empresa, r.fechamento_id::text AS fechamento, f.configuracao_agenda_id::text AS cfg,
                r.data_evento::text AS data, r.horario_inicio::text AS inicio, r.horario_fim::text AS fim,
                r.configuracao_agenda_id::text AS rcfg, r.estabelecimento_id::text AS unidade, r.salao_id::text AS salao,
                ${ISO('r.valida_ate')} AS valida
           FROM contrato_reservas_horario r JOIN fechamentos f ON f.id = r.fechamento_id AND f.empresa_id = r.empresa_id
          WHERE r.contrato_id = $1::uuid AND r.contrato_versao_id = $2::uuid AND r.encerramento IS NULL`, [contratoId, versaoId])).rows[0];
    if (!r) return { reservaValidaAte: null, sinalAte: null, agora };
    const lugar = destino({ data: r.data, inicio: r.inicio, fim: r.fim, configuracaoId: r.rcfg, unidadeId: r.unidade, salaoId: r.salao });
    // Só a garantia no mesmo destino estende o prazo (21.2, linha 2); em outro destino a assinatura é recusada.
    const s = await lerSinalValido(tx, r.empresa, r.fechamento, r.cfg);
    return { reservaValidaAte: r.valida, sinalAte: s && destinoConfere(lugar, s.destino) ? s.ate : null, agora };
}
