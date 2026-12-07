import type { DbExecutor } from '../../db/contracts';
import type { ContratoSnapshot } from '../repositories/models';
import { salaoDoSnapshot } from '../repositories/models';
import type { RevisaoInicial } from '../services/revisao-inicial';
import { ContratoServiceError } from '../services/errors';
import { persistirEdicaoFechamento } from '../../fechamentos/repositories/edicao.repository';
import { escolherSalao, escolherSalaoDoContrato } from '../../agenda/salao-festa';
import { salaoExigidoOuRecusa } from '../services/salao-contrato';
import { destino, type Destino } from './fontes';

const SAVEPOINT = 'kidmais_f4_simulacao';

export type DestinoSimulado = { destino: Destino; pacoteId: string; convidados: number | null };

function recusar(message: string): never {
    throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES', message, 409);
}

/**
 * E, destino efetivo (21.12.1, 21.14.3, 21.16.1, 21.18.1): roda os MESMOS passos de gravação do aceite dentro de um
 * SAVEPOINT, captura numa só consulta o destino, o pacote e os convidados resultantes e volta (`ROLLBACK TO SAVEPOINT`).
 * - com proposta: `persistirEdicaoFechamento` (B6, limpa o salão se mudou data/horário/configuração) e, com salão na V3,
 *   `escolherSalao` exigido (B1, APLICACAO_REVISAO_INICIAL), como `aplicarRevisaoInicial`;
 * - sem proposta: `salaoExigidoOuRecusa` + `escolherSalaoDoContrato` (FORMALIZACAO_PRE_ASSINATURA), como
 *   `bloquearAgendaFormalizacao`; pede a edição já em AGUARDANDO_CLIENTE (estado documental do caminho).
 * Origem das marcas = ACEITE_PUBLICO: a simulação imita o aceite (tabela B da guarda do salão).
 * Travas de linha da habilitação e do catálogo são pegas ANTES, fora do SAVEPOINT (21.18.2). Qualquer recusa lá dentro
 * volta ao SAVEPOINT e vira recusa da operação com o motivo.
 */
export async function simularDestino(tx: DbExecutor, a: {
    contratoId: string; versaoId: string; fechamentoId: string; snapshot: ContratoSnapshot; proposta: RevisaoInicial | null;
}): Promise<DestinoSimulado> {
    await tx.query(`SAVEPOINT ${SAVEPOINT}`);
    let capturado: DestinoSimulado;
    try {
        if (a.proposta) {
            await persistirEdicaoFechamento(tx, a.proposta.fechamento, a.proposta.resumo, { caminho: 'EDICAO_LIMPA_SALAO', origem: 'ACEITE_PUBLICO' });
            const salao = a.snapshot.schemaVersao === 3 ? salaoDoSnapshot(a.snapshot) : null;
            if (salao && !(await escolherSalao(tx, a.fechamentoId, { caminho: 'APLICACAO_REVISAO_INICIAL', origem: 'ACEITE_PUBLICO', exigido: salao.id })).salao)
                recusar('O salão deste contrato não está disponível no destino da proposta. Ajuste a festa e gere a versão de novo.');
        } else {
            const exigido = await salaoExigidoOuRecusa(tx, a.versaoId, 'FORMALIZACAO_PRE_ASSINATURA');
            await escolherSalaoDoContrato(tx, a.contratoId, exigido
                ? { caminho: 'FORMALIZACAO_PRE_ASSINATURA', origem: 'ACEITE_PUBLICO', exigido: exigido.salaoId, capacidade: !exigido.daBase }
                : { caminho: 'FORMALIZACAO_PRE_ASSINATURA', origem: 'ACEITE_PUBLICO', exigido: null });
        }
        const r = (await tx.query<{ data: string; inicio: string; fim: string; cfg: string; unidade: string | null; salao: string | null; pacote: string; convidados: number | null }>(
            `SELECT f.data_evento::text AS data, f.horario_inicio::text AS inicio, f.horario_fim::text AS fim,
                    f.configuracao_agenda_id::text AS cfg, f.estabelecimento_id::text AS unidade, f.salao_id::text AS salao,
                    f.pacote_id::text AS pacote, f.convidados
               FROM fechamentos f WHERE f.id = $1::uuid`, [a.fechamentoId])).rows[0];
        if (!r) throw new Error('F4a: fechamento ausente na simulação.');
        capturado = { pacoteId: r.pacote, convidados: r.convidados,
            destino: destino({ data: r.data, inicio: r.inicio, fim: r.fim, configuracaoId: r.cfg, unidadeId: r.unidade, salaoId: r.salao }) };
    } catch (erro) {
        await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
        await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
        if (erro instanceof ContratoServiceError) throw erro;
        const e = erro as { code?: string; message?: string };
        // Gatilho da 131 (destino protegido pelo sinal), salão exigido indisponível, horário indisponível: recusa com o motivo.
        if (e?.code === '23514') recusar(e.message || 'O destino da festa não pode ser reservado.');
        throw erro;
    }
    await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return capturado;
}
