import type { DbExecutor } from '../../db/contracts';
import type { ContratoSnapshot } from '../repositories/models';
import { ContratoServiceError } from '../services/errors';
import { conferirBaseDaProposta, type RevisaoInicial } from '../services/revisao-inicial';
import { adquirirLockConfirmacaoAgenda } from '../../disponibilidade/repositories';
import { classificarLiberacao, fontesEmX, MENSAGENS_RESERVA, type Classificacao } from './classificar';
import {
    dataDaProposta, datasDasRevisoesAbertas, destinoConfere, destinoDocumentado, mesmoDestino, reservaAbertaDoContrato,
    rotuloDestino, ultimaReservaDoContrato, type Destino, type ReservaLinha,
} from './fontes';
import { aindaValida, conferirDestinoReservavel, criarReserva, encerrarReserva, lerInstante, sucederReserva } from './gravar';
import { preTravasDaReserva, travarFontesDaCriacao, type ContextoReserva } from './pre-travas';
import { simularDestino } from './simular';
import { orientarRecusa, type OrientacaoDaRecusa } from './recusa';
import { lerControleCriacao, reservaAoLiberarLigada, reservasInstaladas } from './instaladas';
import { registrarAuditoria } from '../../clientes/repositories/auditoria.repository';

function conflito(message: string): never {
    throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES', message, 409);
}
function reservaMudou(): never {
    throw new ContratoServiceError('RESERVA_MUDOU', MENSAGENS_RESERVA.reservaMudou, 409);
}

const CHAVE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O que a operação conhece da versão: snapshot (D), proposta (P) e as chaves. */
export type VersaoDaReserva = { id: string; contratoId: string; fechamentoId: string; snapshot: ContratoSnapshot; proposta: RevisaoInicial | null };

/** Vínculos e `baseHash` com os textos da F4 (21.30.3); devolve a mensagem da falha em vez de lançar. */
async function falhaDaBase(tx: DbExecutor, v: VersaoDaReserva) {
    if (!v.proposta) return null;
    try {
        await conferirBaseDaProposta(tx, v.fechamentoId, v.proposta,
            { vinculos: MENSAGENS_RESERVA.documentoNaoCorresponde, base: MENSAGENS_RESERVA.baseMudou });
        return null;
    } catch (erro) {
        if (erro instanceof ContratoServiceError) return erro.message;
        throw erro;
    }
}

type Fontes = { d: Destino; reserva: ReservaLinha | null; revisoes: string[] };
async function lerFontes(tx: DbExecutor, ctx: Extract<ContextoReserva, { modo: 'HABILITADA' }>, v: VersaoDaReserva): Promise<Fontes> {
    return { d: destinoDocumentado(v.snapshot, ctx.f), reserva: await reservaAbertaDoContrato(tx, v.contratoId),
        revisoes: await datasDasRevisoesAbertas(tx, ctx.f.id) };
}

/**
 * Plano da liberação, antes do UPDATE da edição e sem nenhuma trava de data (E4, 21.30.2): lê as fontes, classifica
 * pelos casos 1 a 7 e aplica a regra de R dos casos 4 a 6 (TROCA_DE_DATA, sem sucessora, só tira ocupação).
 * Devolve null fora de E4 (liberação de hoje).
 */
export type PlanoDaLiberacao = { ctx: Extract<ContextoReserva, { modo: 'HABILITADA' }>; v: VersaoDaReserva; fontes: Fontes; classificacao: Classificacao };

export async function planejarReservaDaLiberacao(tx: DbExecutor, v: VersaoDaReserva, autorId: string, ja?: ContextoReserva): Promise<PlanoDaLiberacao | null> {
    const ctx = await preTravasDaReserva(tx, { fechamentoId: v.fechamentoId, proposta: v.proposta }, ja);
    if (ctx.modo !== 'HABILITADA') return null;
    const fontes = await lerFontes(tx, ctx, v);
    const classificacao = classificarLiberacao({
        x: ctx.f.data, d: fontes.d, dataProposta: v.proposta ? dataDaProposta(v.proposta) : null,
        falhaDaBase: await falhaDaBase(tx, v), sinal: ctx.sinal?.valida ? ctx.sinal.destino : null,
        revisoes: fontes.revisoes, reserva: fontes.reserva ? { data: fontes.reserva.destino.data } : null,
    });
    if (classificacao.tipo === 'RECUSA') conflito(classificacao.mensagem);
    if (classificacao.tipo === 'SEM_RESERVA' && classificacao.trocaDeData && fontes.reserva)
        await encerrarReserva(tx, fontes.reserva.id, 'TROCA_DE_DATA', autorId);
    return { ctx, v, fontes, classificacao };
}

/**
 * Simulação, conferências e `t` sob D(X), a única trava de data. Usada pela liberação (caso 7), renovação e
 * "Reservar horário". `esperado` (renovação): E precisa ser igual a R.
 */
async function destinoConferido(tx: DbExecutor, ctx: Extract<ContextoReserva, { modo: 'HABILITADA' }>, v: VersaoDaReserva, d: Destino,
    esperado?: Destino, orientacao?: OrientacaoDaRecusa) {
    await adquirirLockConfirmacaoAgenda(ctx.f.data, tx);
    const simulado = await simularDestino(tx, { contratoId: v.contratoId, versaoId: v.id, fechamentoId: v.fechamentoId, snapshot: v.snapshot, proposta: v.proposta })
        .catch((erro: unknown) => { throw orientarRecusa(erro, orientacao); });
    const e = simulado.destino;
    if (e.data !== ctx.f.data)
        throw new ContratoServiceError('INCONSISTENCIA_DESTINO_RESERVA', 'Inconsistência interna no destino da reserva.', 500);
    if (esperado && !mesmoDestino(esperado, e)) conflito(MENSAGENS_RESERVA.festaMudou);
    if (!destinoConfere(d, e, 'DOCUMENTO'))
        conflito(`O documento mostra ${rotuloDestino(d)}, mas a festa ficaria em ${rotuloDestino(e)}. Gere a versão de novo.`);
    await conferirDestinoReservavel(tx, ctx.f, simulado, orientacao);
    return e;
}

/**
 * Caso 7, depois do UPDATE da edição para AGUARDANDO_CLIENTE (a simulação sem proposta exige esse estado documental):
 * (a) sem R: cria com `t + 3 dias`; (b) R de destino idêntico: SUBSTITUIDA, mantendo o prazo se `valida_ate > t`;
 * (c) R de outro destino em X: SUBSTITUIDA com prazo novo (dúvida 14.5, padrão).
 */
export async function concluirReservaDaLiberacao(tx: DbExecutor, plano: PlanoDaLiberacao | null, autorId: string) {
    if (!plano || plano.classificacao.tipo !== 'RESERVAR') return null;
    const { ctx, v, fontes } = plano;
    const e = await destinoConferido(tx, ctx, v, fontes.d);
    const t = await lerInstante(tx);
    const r = fontes.reserva;
    if (!r) return criarReserva(tx, { f: ctx.f, contratoId: v.contratoId, versaoId: v.id, destino: e, autorId, t });
    const manterPrazo = mesmoDestino(r.destino, e) && await aindaValida(tx, r, t);
    return sucederReserva(tx, { anterior: r, motivo: 'SUBSTITUIDA', t, autorId, versaoId: v.id, destino: e, manterPrazo });
}

/**
 * Renovar e "Reservar horário" só na preparação liberada atual (f4a-r1 P2-5), sob as travas do chamador (contrato e fluxo
 * FOR UPDATE): contratação nem cancelada nem assinada, fechamento aguardando o contrato, a versão é a preparação do fluxo,
 * versão ATIVA e edição liberada à cliente (AGUARDANDO_CLIENTE com liberado_em).
 */
async function exigirPreparacaoLiberada(tx: DbExecutor, v: VersaoDaReserva) {
    const r = (await tx.query<{ contrato: string; fechamento: string; preparacao: string | null; versao: string; estado: string | null; liberada: boolean }>(
        `SELECT c.status AS contrato, f.status AS fechamento, cf.versao_em_preparacao_id::text AS preparacao, cv.status AS versao,
                e.estado, (e.liberado_em IS NOT NULL) AS liberada
           FROM contratos c
           JOIN fechamentos f ON f.id = c.fechamento_id
           JOIN contrato_versoes cv ON cv.id = $2::uuid AND cv.contrato_id = c.id
           LEFT JOIN contrato_fluxos cf ON cf.contrato_id = c.id
           LEFT JOIN contrato_edicoes e ON e.contrato_versao_id = cv.id
          WHERE c.id = $1::uuid AND c.fechamento_id = $3::uuid`, [v.contratoId, v.id, v.fechamentoId])).rows[0];
    if (!r || r.contrato === 'CANCELADO' || r.contrato === 'ASSINADO' || r.fechamento !== 'AGUARDANDO_CONTRATO'
        || r.preparacao !== v.id || r.versao !== 'ATIVA' || r.estado !== 'AGUARDANDO_CLIENTE' || !r.liberada)
        conflito(MENSAGENS_RESERVA.versaoNaoLiberada);
}

/** Auditoria das ações de reserva, na mesma transação da mudança (D-F4-7; f4a-r1 P2-6). */
async function auditarReserva(tx: DbExecutor, v: VersaoDaReserva, autorId: string, acao: string,
    antes: Record<string, unknown> | null, depois: Record<string, unknown>) {
    await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: autorId, acao, entidadeTipo: 'CONTRATO_VERSAO', entidadeId: v.id,
        clienteId: v.snapshot.contratante.clienteId, origem: 'CONTRATO_ADMIN', dadosAntes: antes,
        dadosDepois: { contratoId: v.contratoId, ...depois } }, tx);
}

async function prazoDe(tx: DbExecutor, reservaId: string) {
    return (await tx.query<{ v: string }>('SELECT valida_ate::text AS v FROM contrato_reservas_horario WHERE id = $1::uuid', [reservaId])).rows[0]!.v;
}

/** Renovar e "Reservar horário": só com a criação habilitada (chave ligada, tabela, controle sem suspensão). */
async function criacaoHabilitada(tx: DbExecutor, v: VersaoDaReserva) {
    if (!reservaAoLiberarLigada() || !(await reservasInstaladas(tx)))
        conflito('A reserva automática de horário não está ativa.');
    if ((await lerControleCriacao(tx)) === 'SUSPENSA') conflito('A reserva de horário está suspensa no momento.');
    const ctx = await travarFontesDaCriacao(tx, { fechamentoId: v.fechamentoId, proposta: v.proposta });
    const fontes = await lerFontes(tx, ctx, v);
    const base = await falhaDaBase(tx, v);
    if (base) conflito(base);
    const sinal = ctx.sinal?.valida ? ctx.sinal.destino : null;
    if (!fontesEmX({ x: ctx.f.data, d: fontes.d, dataProposta: v.proposta ? dataDaProposta(v.proposta) : null, sinal,
        revisoes: fontes.revisoes, reserva: fontes.reserva ? { data: fontes.reserva.destino.data } : null }))
        conflito(MENSAGENS_RESERVA.fontesForaDeX);
    if (sinal && !destinoConfere(fontes.d, sinal)) conflito(MENSAGENS_RESERVA.sinalDiferente);
    return { ctx, fontes };
}

/**
 * Renovação (21.2, 21.8.2, 21.14.3, 21.28.2): o chamador já travou empresa → G → fechamento → contrato → fluxo.
 * Pedido com `reservaId` e `versaoId` vistos na tela; a linha aberta precisa ser essa. E simulada = R; prazo novo.
 */
export async function renovarReservaNoTx(tx: DbExecutor, v: VersaoDaReserva, pedido: { reservaId: string; versaoId: string }, autorId: string) {
    const aberta = (await reservasInstaladas(tx)) ? await reservaAbertaDoContrato(tx, v.contratoId) : null;
    if (!aberta || aberta.id !== pedido.reservaId || aberta.versaoId !== pedido.versaoId || v.id !== pedido.versaoId) reservaMudou();
    await exigirPreparacaoLiberada(tx, v);
    const { ctx, fontes } = await criacaoHabilitada(tx, v);
    const e = await destinoConferido(tx, ctx, v, fontes.d, aberta.destino,
        { seOcupado: MENSAGENS_RESERVA.ocupadoAoRenovar, seInelegivel: MENSAGENS_RESERVA.inelegivelAoRenovar, seUnidade: MENSAGENS_RESERVA.unidadeAoRenovar });
    const t = await lerInstante(tx);
    const nova = await sucederReserva(tx, { anterior: aberta, motivo: 'RENOVADA', t, autorId, versaoId: v.id, destino: e, manterPrazo: false });
    await auditarReserva(tx, v, autorId, 'CONTRATO_RESERVA_RENOVADA', { reservaId: aberta.id, validaAte: aberta.validaAte },
        { reservaId: nova, anteriorId: aberta.id, validaAte: await prazoDe(tx, nova), renovadaEm: t });
    return nova;
}

/**
 * "Reservar horário" (21.10.9, 21.10.10, §4.3): contrato liberado antes da reserva automática e sem reserva aberta.
 * `ultimaReservaId` é a última linha do histórico vista na tela (nulo só se nunca houve linha). `chave` é a chave de
 * idempotência do pedido (UUID): sob as travas do chamador e ANTES de comparar a tela, a mesma chave devolve a linha já gravada
 * (repetição depois de resposta perdida); a mesma chave com outra versão é 409. Chave e resultado na mesma transação.
 */
export async function reservarHorarioNoTx(tx: DbExecutor, v: VersaoDaReserva, pedido: { ultimaReservaId: string | null; chave: string },
    autorId: string): Promise<{ reservaId: string; reutilizado: boolean }> {
    // F4b (P3 do Astra): formato fechado, um UUID gerado pela tela a cada clique; minúsculo para a comparação no banco.
    const chave = pedido.chave?.trim().toLowerCase() ?? '';
    if (!CHAVE_UUID.test(chave)) throw new ContratoServiceError('CHAVE_IDEMPOTENCIA_INVALIDA', 'Pedido sem chave de idempotência válida.', 422);
    const instalada = await reservasInstaladas(tx);
    if (instalada) {
        const ja = (await tx.query<{ id: string; versao: string }>(
            `SELECT r.id::text AS id, r.contrato_versao_id::text AS versao FROM contrato_reservas_horario r
              JOIN fechamentos f ON f.id = r.fechamento_id AND f.empresa_id = r.empresa_id
             WHERE r.contrato_id = $1::uuid AND f.id = $2::uuid AND r.chave_idempotencia = $3`, [v.contratoId, v.fechamentoId, chave])).rows[0];
        if (ja) {
            if (ja.versao !== v.id) throw new ContratoServiceError('CHAVE_IDEMPOTENCIA_REUTILIZADA', 'A chave deste pedido já foi usada em outra versão.', 409);
            return { reservaId: ja.id, reutilizado: true };
        }
    }
    const ultima = instalada ? await ultimaReservaDoContrato(tx, v.contratoId) : null;
    if ((ultima?.id ?? null) !== pedido.ultimaReservaId || (ultima && ultima.encerramento === null)) reservaMudou();
    await exigirPreparacaoLiberada(tx, v);
    const { ctx, fontes } = await criacaoHabilitada(tx, v);
    const e = await destinoConferido(tx, ctx, v, fontes.d, undefined,
        { seOcupado: MENSAGENS_RESERVA.ocupadoAoReservar, seInelegivel: MENSAGENS_RESERVA.inelegivelAoReservar, seUnidade: MENSAGENS_RESERVA.unidadeAoReservar });
    const t = await lerInstante(tx);
    const reservaId = await criarReserva(tx, { f: ctx.f, contratoId: v.contratoId, versaoId: v.id, destino: e, autorId, t, chave });
    await auditarReserva(tx, v, autorId, 'CONTRATO_RESERVA_CRIADA_MANUAL', null,
        { reservaId, anteriorId: ultima?.id ?? null, validaAte: await prazoDe(tx, reservaId), reservadaEm: t, destino: e });
    return { reservaId, reutilizado: false };
}
