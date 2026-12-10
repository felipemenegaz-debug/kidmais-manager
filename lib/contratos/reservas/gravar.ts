import type { DbExecutor } from '../../db/contracts';
import { ContratoServiceError } from '../services/errors';
import { escopoPorSalao, salaoServeNoDestino } from '../../agenda/salao-festa';
import { rotuloSalao } from '../repositories/models';
import { rotuloDestino, type Destino, type FechamentoDaReserva, type ReservaLinha } from './fontes';
import type { DestinoSimulado } from './simular';

function recusar(message: string): never {
    throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES', message, 409);
}

/**
 * Conflito, elegibilidade e bloqueio pela E (21.8.2, 12.3), com o destino por parâmetro; exclui o próprio fechamento.
 * Depois, passo 7 do salão concreto da E (21.16.1, 21.18.1): no regime por salão, o salão serve à festa simulada
 * (pacote e convidados capturados no SAVEPOINT). Mensagens de ocupado sem titular (F4b detalha o texto, 21.2).
 * `orientacao`: o que dizer depois do motivo. Na liberação e no aceite, "gere a versão de novo"; no "Reservar horário"
 * e no "Renovar" (`seOcupado` e `seInelegivel`), que a reserva não foi feita/renovada e como seguir.
 */
export async function conferirDestinoReservavel(tx: DbExecutor, f: FechamentoDaReserva, simulado: DestinoSimulado,
    orientacao: { seOcupado?: string; seInelegivel?: string } = {}) {
    const seOcupado = orientacao.seOcupado ?? 'Ajuste a festa e gere a versão de novo.';
    const seInelegivel = orientacao.seInelegivel ?? 'Ajuste a festa e gere a versão de novo.';
    const e = simulado.destino;
    const motivo = (await tx.query<{ motivo: string | null }>(
        `SELECT public.kidmais146_destino_reservavel($1::uuid, $2::date, $3::time, $4::time, $5::uuid, $6::uuid, $7::uuid, $8::uuid) AS motivo`,
        [f.id, e.data, e.inicio, e.fim, f.empresaId, e.unidadeId, e.configuracaoId, e.salaoId])).rows[0]?.motivo ?? null;
    if (motivo === 'UNIDADE_SEM_HABILITACAO') recusar('A unidade desta festa não está habilitada para a agenda. ' + seInelegivel);
    if (motivo === 'SALAO_INELEGIVEL') recusar('O salão desta festa não está disponível para reserva. ' + seInelegivel);
    if (motivo === 'CONFLITO' || motivo === 'BLOQUEIO') recusar(`O horário de ${rotuloDestino(e)} está ocupado. ${seOcupado}`);
    if (motivo !== null) throw new Error(`F4a: motivo desconhecido de kidmais146_destino_reservavel: ${motivo}`);
    if (e.salaoId && e.configuracaoId && await escopoPorSalao(tx, f.empresaId, e.unidadeId)) {
        const serve = await salaoServeNoDestino(tx, { fechamentoId: f.id, data: e.data, inicio: e.inicio, fim: e.fim,
            configuracaoId: e.configuracaoId, pacoteId: simulado.pacoteId, empresaId: f.empresaId, estabelecimentoId: e.unidadeId,
            convidados: simulado.convidados }, e.salaoId);
        if (!serve) {
            const nome = (await tx.query<{ nome: string }>('SELECT nome FROM agenda_saloes WHERE id = $1::uuid', [e.salaoId])).rows[0]?.nome ?? '';
            recusar(`O ${rotuloSalao(nome)} não serve a esta festa (convidados, pacote ou horário). ` + seInelegivel);
        }
    }
}

/**
 * Instante `t` (21.16.3, 21.18.2, 21.18.3): lido UMA vez, por último, depois de todas as travas, da simulação e das
 * conferências. Fica em texto (sem `Date`) e volta como `$n::timestamptz`.
 */
export async function lerInstante(tx: DbExecutor): Promise<string> {
    return (await tx.query<{ t: string }>('SELECT clock_timestamp()::text AS t')).rows[0]!.t;
}

/** Primeira reserva (sem predecessora aberta): prazo `t + 3 dias`. */
export async function criarReserva(tx: DbExecutor, a: {
    f: FechamentoDaReserva; contratoId: string; versaoId: string; destino: Destino; autorId: string; t: string; chave?: string | null;
}) {
    const d = a.destino;
    return (await tx.query<{ id: string }>(
        `INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento,
                horario_inicio, horario_fim, estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id,
                chave_idempotencia)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, $7::time, $8::time, $9::uuid, $10::uuid, $11::uuid,
                 $12::timestamptz, $12::timestamptz + interval '3 days', $13::uuid, $14)
         RETURNING id::text AS id`,
        [a.f.empresaId, a.f.id, a.f.clienteId, a.contratoId, a.versaoId, d.data, d.inicio, d.fim, d.unidadeId, d.configuracaoId,
            d.salaoId, a.t, a.autorId, a.chave ?? null])).rows[0]!.id;
}

/**
 * Sucessão (`kidmais146_suceder`): encerra a aberta com o motivo no instante `t` e cria a sucessora no mesmo `t`.
 * `validaAte` em texto: o prazo mantido (substituição de mesmo destino ainda válido) ou o novo, `t + 3 dias`.
 */
export async function sucederReserva(tx: DbExecutor, a: {
    anterior: ReservaLinha; motivo: 'RENOVADA' | 'SUBSTITUIDA'; t: string; autorId: string; versaoId: string; destino: Destino;
    manterPrazo: boolean;
}) {
    const d = a.destino;
    return (await tx.query<{ id: string }>(
        `SELECT public.kidmais146_suceder($1::uuid, $2, $3::timestamptz, $4::uuid, $5::uuid, $6::date, $7::time, $8::time, $9::uuid,
                $10::uuid, $11::uuid, CASE WHEN $12::boolean THEN $13::timestamptz ELSE $3::timestamptz + interval '3 days' END)::text AS id`,
        [a.anterior.id, a.motivo, a.t, a.autorId, a.versaoId, d.data, d.inicio, d.fim, d.unidadeId, d.configuracaoId, d.salaoId,
            a.manterPrazo, a.anterior.validaAte])).rows[0]!.id;
}

/** A reserva aberta ainda vale no instante `t` (`valida_ate > t`), comparado no banco, sem converter para Date. */
export async function aindaValida(tx: DbExecutor, r: ReservaLinha, t: string) {
    return (await tx.query<{ vale: boolean }>('SELECT $1::timestamptz > $2::timestamptz AS vale', [r.validaAte, t])).rows[0]?.vale === true;
}

export type MotivoEncerramento = 'CONVERTIDA' | 'SOLTA_OPERADOR' | 'SOLTA_DESCARTE' | 'SOLTA_CANCELAMENTO' | 'SOLTA_DESLIGAMENTO'
    | 'SOLTA_DESTINO_DIFERENTE' | 'TROCA_DE_DATA';

/** Encerramento sem sucessora; não pega trava de data (só tira ocupação). `por` nulo quando quem age é a cliente. */
export async function encerrarReserva(tx: DbExecutor, reservaId: string, motivo: MotivoEncerramento, por: string | null) {
    const r = await tx.query(
        `UPDATE contrato_reservas_horario SET encerramento = $2, encerrada_em = clock_timestamp(), encerrada_por = $3::uuid
          WHERE id = $1::uuid AND encerramento IS NULL`, [reservaId, motivo, por]);
    return (r.rowCount ?? 0) > 0;
}
