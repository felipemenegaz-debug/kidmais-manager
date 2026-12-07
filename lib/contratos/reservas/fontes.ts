import type { DbExecutor } from '../../db/contracts';
import type { ContratoSnapshot } from '../repositories/models';
import { salaoDoSnapshot } from '../repositories/models';
import type { RevisaoInicial } from '../services/revisao-inicial';
import { horaCanonica } from '../../fechamentos/repositories/edicao.repository';
import { recebimentosInstalados } from '../../pre-reserva/destinacao';

/** Destino de agenda: o que a reserva grava e o que a ocupação compara (data `YYYY-MM-DD`, horas `HH:MM:SS`). */
export type Destino = {
    data: string; inicio: string; fim: string;
    configuracaoId: string | null; unidadeId: string | null; salaoId: string | null;
};

export function destino(d: { data: string; inicio: string; fim: string; configuracaoId: string | null; unidadeId: string | null; salaoId: string | null }): Destino {
    return { data: d.data.slice(0, 10), inicio: horaCanonica(d.inicio), fim: horaCanonica(d.fim),
        configuracaoId: d.configuracaoId ?? null, unidadeId: d.unidadeId ?? null, salaoId: d.salaoId ?? null };
}

/** Igualdade com nulo tratado como valor (IS NOT DISTINCT FROM): ocupação, R x E e E* x R (21.32.3). */
export function mesmoDestino(a: Destino, b: Destino) {
    return a.data === b.data && a.inicio === b.inicio && a.fim === b.fim && a.configuracaoId === b.configuracaoId
        && a.unidadeId === b.unidadeId && a.salaoId === b.salaoId;
}

/**
 * Comparação documental. `AMBOS` (S x D, 21.12.2; dúvida 14.10, padrão): salão nulo de qualquer lado é curinga.
 * `DOCUMENTO` (D x E, 21.12.1): só o salão nulo do documento é curinga; documento com salão exige E igual.
 */
export function destinoConfere(documento: Destino, outro: Destino, curinga: 'AMBOS' | 'DOCUMENTO' = 'AMBOS') {
    return documento.data === outro.data && documento.inicio === outro.inicio && documento.fim === outro.fim
        && documento.configuracaoId === outro.configuracaoId && documento.unidadeId === outro.unidadeId
        && (documento.salaoId === null || (curinga === 'AMBOS' && outro.salaoId === null) || documento.salaoId === outro.salaoId);
}

export function rotuloDestino(d: Destino) {
    const [a, m, dia] = d.data.split('-');
    return `${dia}/${m}/${a}, ${d.inicio.slice(0, 5)} às ${d.fim.slice(0, 5)}`;
}

/** Fechamento travado, lido como a 019 o lê (colunas próprias; sem a revisão operacional, fora da F4). */
export type FechamentoDaReserva = {
    id: string; empresaId: string; clienteId: string; unidadeId: string | null; salaoId: string | null;
    data: string; inicio: string; fim: string; configuracaoId: string; pacoteId: string; convidados: number | null;
    tabelaPrecoId: string; precoPacoteId: string; regraDescontoPacoteId: string | null;
};

export async function lerFechamentoDaReserva(tx: DbExecutor, fechamentoId: string): Promise<FechamentoDaReserva> {
    const { rows } = await tx.query<FechamentoDaReserva>(
        `SELECT f.id::text AS id, f.empresa_id::text AS "empresaId", f.cliente_id::text AS "clienteId",
                f.estabelecimento_id::text AS "unidadeId", f.salao_id::text AS "salaoId", f.data_evento::text AS data,
                f.horario_inicio::text AS inicio, f.horario_fim::text AS fim, f.configuracao_agenda_id::text AS "configuracaoId",
                f.pacote_id::text AS "pacoteId", f.convidados, f.tabela_preco_id::text AS "tabelaPrecoId",
                f.preco_pacote_id::text AS "precoPacoteId", f.regra_desconto_pacote_id::text AS "regraDescontoPacoteId"
           FROM fechamentos f WHERE f.id = $1::uuid`, [fechamentoId]);
    if (!rows[0]) throw new Error('F4a: fechamento da reserva ausente.');
    return rows[0];
}

export function destinoDoFechamento(f: FechamentoDaReserva): Destino {
    return destino({ data: f.data, inicio: f.inicio, fim: f.fim, configuracaoId: f.configuracaoId, unidadeId: f.unidadeId, salaoId: f.salaoId });
}

/**
 * D, destino documentado (21.12.1): `snapshot.evento`; configuração da V3 ou, antes dela, a do fechamento; unidade do
 * fechamento; salão só o fixado na V3 (nulo = curinga). Nunca entra na consulta física de conflito.
 */
export function destinoDocumentado(snapshot: ContratoSnapshot, f: FechamentoDaReserva): Destino {
    const ev = snapshot.evento;
    return destino({ data: ev.data, inicio: ev.horarioInicio, fim: ev.horarioFim,
        configuracaoId: snapshot.schemaVersao === 3 ? snapshot.evento.configuracaoAgendaId : f.configuracaoId,
        unidadeId: f.unidadeId, salaoId: salaoDoSnapshot(snapshot)?.id ?? null });
}

/** Data da proposta (D-F4-12: `dados_fonte->'revisaoInicial'->'fechamento'->>'dataEvento'`). */
export function dataDaProposta(p: RevisaoInicial) { return p.fechamento.dataEvento.slice(0, 10); }

/** Garantia do sinal travada: chave da linha e, só se válida, S (21.12.2, 21.32.1). */
export type SinalTravado = { empresaId: string; endToEndId: string; valida: boolean; destino: Destino };

/**
 * Item 7 do passo 1: instrução A trava o recebimento com o filtro exato de `destinarSinalFormalizado` (vencido também
 * entra); instrução B, separada, com a linha travada, lê a validade pelo relógio. Sem a 130, não há sinal.
 */
export async function travarSinal(tx: DbExecutor, f: FechamentoDaReserva): Promise<SinalTravado | null> {
    if (!(await recebimentosInstalados(tx))) return null;
    const a = (await tx.query<{ e2e: string; data: string; inicio: string; fim: string; unidade: string | null; salao: string | null }>(
        `SELECT r.end_to_end_id AS e2e, (ac.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date::text AS data,
                (ac.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time::text AS inicio,
                (ac.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time::text AS fim,
                ac.estabelecimento_id::text AS unidade, ac.salao_id::text AS salao
           FROM pre_reserva_recebimentos r
           JOIN pre_reserva_aceites ac ON ac.empresa_id = r.empresa_id AND ac.fechamento_id = r.fechamento_id AND ac.sequencia = r.aceite_sequencia
          WHERE r.empresa_id = $1::uuid AND r.fechamento_id = $2::uuid AND r.sinal_garantido_centavos IS NOT NULL
            AND r.encerramento IS NULL AND r.devolucao_assumida_em IS NULL
          FOR UPDATE OF r`, [f.empresaId, f.id])).rows[0];
    if (!a) return null;
    const b = (await tx.query<{ valida: boolean }>(
        'SELECT garantia_ate > clock_timestamp() AS valida FROM pre_reserva_recebimentos WHERE empresa_id = $1::uuid AND end_to_end_id = $2',
        [f.empresaId, a.e2e])).rows[0];
    return { empresaId: f.empresaId, endToEndId: a.e2e, valida: b?.valida === true,
        destino: destino({ data: a.data, inicio: a.inicio, fim: a.fim, configuracaoId: f.configuracaoId, unidadeId: a.unidade, salaoId: a.salao }) };
}

/**
 * Item 8 do passo 1 (21.30.6): catálogo `FOR KEY SHARE`, tudo o que as escritas depois de X referenciam, do fechamento
 * atual e da proposta. Ordem fixa por tabela e por id; nenhum editor de catálogo espera data segurando a linha (inventário
 * do teste estático). Linhas de composição: adicionais do pacote, categorias e itens do buffet (`pacote-snapshot.ts`).
 */
export async function travarCatalogo(tx: DbExecutor, f: FechamentoDaReserva, proposta: RevisaoInicial | null) {
    const p = proposta?.fechamento;
    const ids = (...v: (string | null | undefined)[]) => [...new Set(v.filter((x): x is string => Boolean(x)))].sort();
    const pacotes = ids(f.pacoteId, p?.pacoteId);
    const itens = proposta?.resumo.adicionais.itens ?? [];
    const atuais = (await tx.query<{ adicional: string; preco: string }>(
        'SELECT adicional_id::text AS adicional, preco_adicional_id::text AS preco FROM fechamento_adicionais WHERE fechamento_id = $1::uuid',
        [f.id])).rows;
    const share = async (tabela: string, lista: string[]) => {
        if (lista.length) await tx.query(`SELECT 1 FROM ${tabela} WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE`, [lista]);
    };
    await share('pacotes', pacotes);
    await share('tabelas_preco', ids(f.tabelaPrecoId, p?.tabelaPrecoId));
    await share('precos_pacote', ids(f.precoPacoteId, p?.precoPacoteId));
    await share('regras_desconto_pacote', ids(f.regraDescontoPacoteId, p?.regraDescontoPacoteId));
    await share('configuracao_agenda', ids(f.configuracaoId, p?.configuracaoAgendaId));
    const doPacote = (await tx.query<{ id: string }>(
        'SELECT adicional_id::text AS id FROM pacote_adicionais WHERE pacote_id = ANY($1::uuid[])', [pacotes])).rows.map(r => r.id);
    await share('adicionais', ids(...atuais.map(a => a.adicional), ...itens.map(i => i.adicionalId), ...doPacote));
    await share('precos_adicional', ids(...atuais.map(a => a.preco), ...itens.map(i => i.precoRegraId)));
    // Categorias do pacote e as que chegam só pelos itens específicos (fotografarEstadoFechamento copia
    // buffet_itens.categoria_id para fechamento_pacote_itens_especificos; f4a-r1 P2-2).
    await share('buffet_categorias', (await tx.query<{ id: string }>(
        `SELECT categoria_id::text AS id FROM pacote_buffet_categorias WHERE pacote_id = ANY($1::uuid[])
         UNION SELECT i.categoria_id::text FROM pacote_itens_especificos e JOIN buffet_itens i ON i.id = e.item_id
          WHERE e.pacote_id = ANY($1::uuid[]) AND i.categoria_id IS NOT NULL ORDER BY 1`, [pacotes])).rows.map(r => r.id));
    await share('buffet_itens', (await tx.query<{ id: string }>(
        'SELECT DISTINCT item_id::text AS id FROM pacote_itens_especificos WHERE pacote_id = ANY($1::uuid[]) ORDER BY 1', [pacotes])).rows.map(r => r.id));
}

/** Rv: datas das revisões abertas do fechamento (as que a 019 e a 094 leem). */
export async function datasDasRevisoesAbertas(tx: DbExecutor, fechamentoId: string) {
    return (await tx.query<{ data: string }>(
        "SELECT DISTINCT data_evento::text AS data FROM fechamento_revisoes WHERE fechamento_id = $1::uuid AND estado IN ('EM_ELABORACAO','CONGELADA')",
        [fechamentoId])).rows.map(r => r.data);
}

/** Linha da tabela 146 com o destino canônico; `validaAte` fica em texto (21.18.3: nunca vira Date). */
export type ReservaLinha = {
    id: string; contratoId: string; versaoId: string; destino: Destino; validaAte: string; encerramento: string | null;
};

const COLUNAS_RESERVA = `r.id::text AS id, r.contrato_id::text AS "contratoId", r.contrato_versao_id::text AS "versaoId",
    r.data_evento::text AS data, r.horario_inicio::text AS inicio, r.horario_fim::text AS fim,
    r.configuracao_agenda_id::text AS cfg, r.estabelecimento_id::text AS unidade, r.salao_id::text AS salao,
    r.valida_ate::text AS "validaAte", r.encerramento`;

type LinhaBruta = Omit<ReservaLinha, 'destino'> & { data: string; inicio: string; fim: string; cfg: string; unidade: string | null; salao: string | null };
function reserva(r: LinhaBruta): ReservaLinha {
    return { id: r.id, contratoId: r.contratoId, versaoId: r.versaoId, validaAte: r.validaAte, encerramento: r.encerramento,
        destino: destino({ data: r.data, inicio: r.inicio, fim: r.fim, configuracaoId: r.cfg, unidadeId: r.unidade, salaoId: r.salao }) };
}

/** R: a reserva aberta do contrato (no máximo uma, índice único da 146). Serializada pelo `FOR UPDATE` do contrato. */
export async function reservaAbertaDoContrato(tx: DbExecutor, contratoId: string): Promise<ReservaLinha | null> {
    const r = (await tx.query<LinhaBruta>(
        `SELECT ${COLUNAS_RESERVA} FROM contrato_reservas_horario r WHERE r.contrato_id = $1::uuid AND r.encerramento IS NULL`,
        [contratoId])).rows[0];
    return r ? reserva(r) : null;
}

/** Linha mais recente da própria versão (aberta ou encerrada): participação no aceite (21.30.4, 21.12.4). */
export async function reservaDaVersao(tx: DbExecutor, versaoId: string): Promise<ReservaLinha | null> {
    const r = (await tx.query<LinhaBruta>(
        `SELECT ${COLUNAS_RESERVA} FROM contrato_reservas_horario r WHERE r.contrato_versao_id = $1::uuid
          ORDER BY r.reservada_em DESC, r.id DESC LIMIT 1`, [versaoId])).rows[0];
    return r ? reserva(r) : null;
}

/** Última linha do histórico do contrato (aberta ou encerrada): conferência de "Reservar horário" (21.10.9). */
export async function ultimaReservaDoContrato(tx: DbExecutor, contratoId: string): Promise<ReservaLinha | null> {
    const r = (await tx.query<LinhaBruta>(
        `SELECT ${COLUNAS_RESERVA} FROM contrato_reservas_horario r WHERE r.contrato_id = $1::uuid
          ORDER BY r.reservada_em DESC, r.id DESC LIMIT 1`, [contratoId])).rows[0];
    return r ? reserva(r) : null;
}
