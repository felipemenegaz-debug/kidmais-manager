import type { DbExecutor } from '../../db/contracts';
import type { ContratoSnapshot } from '../repositories/models';
import { salaoDoSnapshot } from '../repositories/models';
import type { RevisaoInicial } from '../services/revisao-inicial';
import { ContratoServiceError } from '../services/errors';
import { edicaoSoltaSalao } from '../../fechamentos/repositories/edicao.repository';
import { escopoPorSalao, salaoServeNoDestino } from '../../agenda/salao-festa';
import { adquirirLockConfirmacaoAgenda } from '../../disponibilidade/repositories';
import { fontesEmX, MENSAGENS_RESERVA } from './classificar';
import {
    dataDaProposta, datasDasRevisoesAbertas, destino, destinoDocumentado, destinoDoFechamento, lerFechamentoDaReserva,
    mesmoDestino, reservaAbertaDoContrato, reservaDaVersao, travarCatalogo, travarSinal, type Destino, type FechamentoDaReserva,
    type ReservaLinha,
} from './fontes';
import { conferirDestinoReservavel, encerrarReserva } from './gravar';
import { reservasInstaladas } from './instaladas';
import { registrarAuditoria } from '../../clientes/repositories/auditoria.repository';

function naoCorresponde(): never {
    throw new ContratoServiceError('RESERVA_NAO_CORRESPONDE', MENSAGENS_RESERVA.aceiteNaoCorresponde, 409);
}

export type VersaoDoAceite = { id: string; contratoId: string; fechamentoId: string; snapshot: ContratoSnapshot; proposta: RevisaoInicial | null };

/** Participante: a versão tem linha própria (aberta ou encerrada) na 146. Vale com a chave ligada ou desligada (21.30.4). */
export type AceiteDaReserva = { participante: ReservaLinha; f: FechamentoDaReserva } | null;

/**
 * A1 (21.34.3), antes da primeira chamada à 019 e antes de consumir a prova: sem C e sem data. Para o participante,
 * trava recebimento e catálogo e exige todas as fontes da D-F4-12 em X; senão 409 antes de consumir a prova.
 * Devolve null para a versão sem linha própria (aceite legado, D-F4-9) ou sem a tabela.
 */
export async function lerFontesDoAceite(tx: DbExecutor, v: VersaoDoAceite): Promise<AceiteDaReserva> {
    if (!(await reservasInstaladas(tx))) return null;
    const participante = await reservaDaVersao(tx, v.id);
    if (!participante) return null;
    // Fluxo FOR UPDATE "se ainda não" (21.30.4): no papel já está travado (reentrante); no OTP é a primeira vez.
    await tx.query('SELECT 1 FROM contrato_fluxos WHERE contrato_id=$1 FOR UPDATE', [v.contratoId]);
    const f = await lerFechamentoDaReserva(tx, v.fechamentoId);
    const sinal = await travarSinal(tx, f);
    await travarCatalogo(tx, f, v.proposta);
    const aberta = await reservaAbertaDoContrato(tx, v.contratoId);
    const emX = fontesEmX({ x: f.data, d: destinoDocumentado(v.snapshot, f), dataProposta: v.proposta ? dataDaProposta(v.proposta) : null,
        sinal: sinal?.valida ? sinal.destino : null, revisoes: await datasDasRevisoesAbertas(tx, f.id),
        reserva: aberta ? { data: aberta.destino.data } : null });
    if (!emX || participante.destino.data !== f.data) naoCorresponde();
    // Habilitação da unidade antes de D(X) (mesma ordem da criação; f4a-r1 P2-1): a 019 nunca espera por ela segurando a data.
    if (f.unidadeId) await tx.query('SELECT public.kidmais062_travar_habilitacao($1::uuid)', [f.unidadeId]);
    return { participante, f };
}

/**
 * E*, destino previsto do aceite (21.32.4, 21.34.1), sem gravar. Passo 1, salão que sobra (S1): com proposta, nulo se
 * a edição solta o salão (mesma regra de persistirEdicaoFechamento), senão o atual; sem proposta, o atual. Passo 2,
 * escolha estrita como `escolherSalao`: fora do regime por salão ou sem salão na V3, fica S1; com salão A na V3, S1
 * diferente de A → sem destino (recusa); senão A se servir (`salaoServeNoDestino`), senão recusa.
 * Devolve null quando o aceite seria recusado pelo salão. Com `disponibilidade: false` (papel, f4a-r3a nº 3) devolve só a
 * IDENTIDADE do destino (A, sem perguntar se A está livre e serve): a disponibilidade fica para a conferência física.
 */
export async function destinoPrevistoDoAceite(tx: DbExecutor, f: FechamentoDaReserva, snapshot: ContratoSnapshot,
    proposta: RevisaoInicial | null, opcoes: { capacidade: boolean; disponibilidade?: boolean } = { capacidade: true }): Promise<Destino | null> {
    const p = proposta?.fechamento;
    const alvo = p
        ? { data: p.dataEvento, inicio: p.horarioInicio, fim: p.horarioFim, configuracaoId: p.configuracaoAgendaId, pacoteId: p.pacoteId, convidados: p.convidados }
        : { data: f.data, inicio: f.inicio, fim: f.fim, configuracaoId: f.configuracaoId, pacoteId: f.pacoteId, convidados: f.convidados };
    const s1 = p && edicaoSoltaSalao(
        { dataEvento: f.data, horarioInicio: f.inicio, horarioFim: f.fim, configuracaoAgendaId: f.configuracaoId },
        { dataEvento: p.dataEvento, horarioInicio: p.horarioInicio, horarioFim: p.horarioFim, configuracaoAgendaId: p.configuracaoAgendaId })
        ? null : f.salaoId;
    const previsto = (salaoId: string | null) => destino({ data: alvo.data, inicio: alvo.inicio, fim: alvo.fim,
        configuracaoId: alvo.configuracaoId, unidadeId: f.unidadeId, salaoId });
    const a = snapshot.schemaVersao === 3 ? salaoDoSnapshot(snapshot) : null;
    if (!a || !(await escopoPorSalao(tx, f.empresaId, f.unidadeId))) return previsto(s1);
    if (s1 && s1 !== a.id) return null;
    const d = previsto(a.id);
    if (opcoes.disponibilidade === false) return d;
    const serve = await salaoServeNoDestino(tx, { fechamentoId: f.id, data: d.data, inicio: d.inicio, fim: d.fim,
        configuracaoId: alvo.configuracaoId, pacoteId: alvo.pacoteId, empresaId: f.empresaId, estabelecimentoId: f.unidadeId,
        convidados: opcoes.capacidade ? alvo.convidados : null }, a.id);
    return serve ? d : null;
}

/**
 * A2 (21.34.1, 21.34.3): D(X) (a mesma chave que o aceite pega depois), E* e comparação com R em todos os campos, nulo
 * como valor. Diferente → 409 antes de consumir a prova; nada gravado; R e histórico intactos.
 */
export async function conferirDestinoDoAceite(tx: DbExecutor, aceite: AceiteDaReserva, v: VersaoDoAceite,
    opcoes?: { capacidade?: boolean; fisica?: boolean }) {
    if (!aceite) return;
    await adquirirLockConfirmacaoAgenda(aceite.f.data, tx);
    // Papel (f4a-r3a nº 3): identidade e disponibilidade separadas. A identidade compara com R (divergência → RESERVA_NAO_CORRESPONDE);
    // salão ocupado ou que não serve fica para a conferência física abaixo (→ FORMALIZACAO_AGENDA_RECUSADA). OTP: como antes.
    const previsto = await destinoPrevistoDoAceite(tx, aceite.f, v.snapshot, v.proposta,
        { capacidade: opcoes?.capacidade ?? true, disponibilidade: opcoes?.fisica ? false : undefined });
    if (!previsto || !mesmoDestino(previsto, aceite.participante.destino)) naoCorresponde();
    // Papel (f4a-r1 P2-3): conferência física ainda sob D(X) e ANTES do INSERT da prova. Reserva vencida ou solta com o
    // horário tomado para aqui; a validação final da 019 na formalização continua. Exclui o próprio fechamento.
    // f4a-r2 P2 nº 3: a recusa física do papel é a mesma da formalização (409 FORMALIZACAO_AGENDA_RECUSADA, §21.39.3);
    // RESERVA_NAO_CORRESPONDE continua só para a divergência entre o destino previsto e o reservado (acima).
    if (opcoes?.fisica) {
        try {
            // Pacote e convidados do alvo (os da proposta quando houver), os mesmos que o destino previsto usava para "serve".
            const p = v.proposta?.fechamento;
            await conferirDestinoReservavel(tx, aceite.f, { destino: previsto, pacoteId: p ? p.pacoteId : aceite.f.pacoteId,
                convidados: (opcoes?.capacidade ?? true) ? (p ? p.convidados : aceite.f.convidados) : null });
        } catch (falha) {
            if (falha instanceof ContratoServiceError && falha.code === 'DADOS_CONTRATUAIS_INCONSISTENTES')
                throw new ContratoServiceError('FORMALIZACAO_AGENDA_RECUSADA', `A agenda recusou a formalização: ${falha.message}`, 409);
            throw falha;
        }
    }
}

/**
 * Depois da formalização e antes do COMMIT (21.30.4, 21.32.3, 21.28.2), com a chave ligada ou desligada:
 * - participante: o destino gravado precisa ser o da linha mais recente da própria versão; senão erro interno e a
 *   transação inteira volta (inclusive a prova). Linha aberta → CONVERTIDA (vencida inclusive: a 019 já conferiu o
 *   horário livre sob as travas); linha já solta mantém o encerramento histórico;
 * - linha aberta de OUTRA versão: CONVERTIDA se R = E, SOLTA_DESTINO_DIFERENTE se diferente. Nunca sobre a própria.
 */
export async function resolverReservaNoAceite(tx: DbExecutor, v: { id: string; contratoId: string; fechamentoId: string }) {
    if (!(await reservasInstaladas(tx))) return null;
    const gravado = destinoDoFechamento(await lerFechamentoDaReserva(tx, v.fechamentoId));
    const propria = await reservaDaVersao(tx, v.id);
    if (propria && !mesmoDestino(propria.destino, gravado))
        throw new ContratoServiceError('INCONSISTENCIA_DESTINO_RESERVA', 'Inconsistência interna no destino da reserva.', 500);
    const aberta = await reservaAbertaDoContrato(tx, v.contratoId);
    if (!aberta) return null;
    if (aberta.versaoId === v.id) {
        await encerrarReserva(tx, aberta.id, 'CONVERTIDA', null);
        return 'CONVERTIDA' as const;
    }
    const motivo = mesmoDestino(aberta.destino, gravado) ? 'CONVERTIDA' as const : 'SOLTA_DESTINO_DIFERENTE' as const;
    await encerrarReserva(tx, aberta.id, motivo, null);
    // Auditoria na mesma transação (D-F4-7; f4a-r1 P2-6): o destino reservado e o formalizado juntos.
    if (motivo === 'SOLTA_DESTINO_DIFERENTE') {
        const f = await lerFechamentoDaReserva(tx, v.fechamentoId);
        await registrarAuditoria({ atorTipo: 'SISTEMA', acao: 'CONTRATO_RESERVA_SOLTA_DESTINO_DIFERENTE', entidadeTipo: 'CONTRATO_VERSAO',
            entidadeId: aberta.versaoId, clienteId: f.clienteId, origem: 'CONTRATO_RESERVA',
            dadosAntes: { reservaId: aberta.id, destinoReservado: aberta.destino },
            dadosDepois: { contratoId: v.contratoId, versaoAceitaId: v.id, destinoFormalizado: gravado } }, tx);
    }
    return motivo;
}
