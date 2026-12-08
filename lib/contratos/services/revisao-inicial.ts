import type { DbExecutor } from '../../db/contracts';
import { db } from '../../db/postgres';
import type { ContratoVersaoRecord } from '../repositories';
import type { Edicao, fontesEdicao } from './administrativo.service';
import type { EdicaoFestaInput } from '../../fechamentos/services/edicao-administrativa-schema';
import { calcularEdicaoFechamento, horarioPersonalizadoLivre } from '../../fechamentos/services/edicao-administrativa.service';
import { persistirEdicaoFechamento } from '../../fechamentos/repositories/edicao.repository';
import { fotografarEstadoFechamento } from '../../fechamentos/services/pacote-snapshot';
import { buscarFechamentoPorId, listarAdicionaisDoFechamento, type FechamentoAdicionalRecord } from '../../fechamentos/repositories';
import { buscarResponsavelPorId, registrarAuditoria } from '../../clientes/repositories';
import { validarCadastroBasicoCliente } from '../../clientes/services/validators';
import { adquirirLockConfirmacaoAgenda } from '../../disponibilidade/repositories';
import { AvailabilityServiceError, consultarDisponibilidadeData, duracaoDoIntervalo } from '../../disponibilidade/services';
import { montarSnapshotContratoV1 } from './contrato.service';
import { escolherSalao, escolherSalaoParaEmissao, escopoPorSalao, salaoServeNoDestino } from '../../agenda/salao-festa.ts';
import { recusarEstadoDocumental } from '../../agenda/estado-documental.ts';
import { referenciaParaCaminho } from './salao-contrato.ts';
import { salaoDoSnapshot, type ContratoSnapshot } from '../repositories/models';
import { hashSnapshotContrato } from './snapshot-core';
import { ContratoServiceError } from './errors';
import { recusaFechamentoNegociado } from '../../fechamentos/propostas/revisar-proposta';
import { excluirPropriasDaConsulta } from '../reservas/proprias';

type Fonte = Awaited<ReturnType<typeof fontesEdicao>>;
export type RevisaoInicial = {
    fechamento: Fonte['fechamento'];
    cliente: NonNullable<Fonte['cliente']>;
    aniversariante: NonNullable<Fonte['aniversariante']>;
    resumo: Awaited<ReturnType<typeof calcularEdicaoFechamento>>['resumo'];
    baseHash: string;
    motivo: string;
    /** Horário fora das opções do período escolhido na correção; na aplicação vale o intervalo exato livre. */
    horarioPersonalizado?: boolean;
};
function recusar(message: string): never {
    throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES', message, 409);
}

export function exigirVersaoEditavel(v: Pick<ContratoVersaoRecord, 'id' | 'contratoId' | 'status'>,
    e: Pick<Edicao, 'contrato_id' | 'contrato_versao_id' | 'estado'> | null, contratoId: string,
    preparacaoId: string | null | undefined, possuiAssinatura: boolean) {
    if (v.contratoId !== contratoId || e?.contrato_id !== contratoId || e.contrato_versao_id !== v.id
        || preparacaoId !== v.id || v.status !== 'ATIVA' || e.estado !== 'EM_ELABORACAO' || possuiAssinatura)
        recusar('Versão assinada, encerrada ou fora da revisão ativa não pode ser editada. Crie uma nova revisão.');
}

/** Estado da proposta pertence à edição; não é ocupação nem revisão operacional 014. */
export async function fonteDaRevisaoInicial(v: ContratoVersaoRecord, fonte: Fonte, tx: DbExecutor = db()): Promise<Fonte> {
    // R2-17 (151): a prévia e a gravação de "Editar festa" recalculam pela tabela; o negociado muda só por "Revisar proposta".
    if (fonte.fechamento.basePreco === 'NEGOCIADA') { const r = await recusaFechamentoNegociado(tx, fonte.fechamento.id); throw new ContratoServiceError('FECHAMENTO_NEGOCIADO', r.mensagem, 409, r.detalhes); }
    const e = (await tx.query<{ dados_fonte: { revisaoInicial?: RevisaoInicial } }>(
        'SELECT dados_fonte FROM contrato_edicoes WHERE contrato_versao_id=$1', [v.id])).rows[0];
    const proposta = e?.dados_fonte.revisaoInicial;
    if (!proposta) return fonte;
    return { fechamento: proposta.fechamento, cliente: proposta.cliente, aniversariante: proposta.aniversariante,
        adicionais: proposta.resumo.adicionais.itens.map(a => ({ codigo: a.codigo, quantidade: a.quantidade })),
        fonteHash: hashSnapshotContrato({ versao: v.id, snapshot: v.snapshotHash, proposta }) };
}

export async function prepararEdicaoInicial(tx: DbExecutor, v: ContratoVersaoRecord, e: Edicao, fonte: Fonte, input: EdicaoFestaInput) {
    if (fonte.fonteHash !== input.fonteHash) recusar('A revisão mudou. Reabra a edição antes de salvar.');
    if (!fonte.cliente || !fonte.aniversariante) recusar('Vínculos da revisão incompletos.');
    const { fechamento, resumo } = await calcularEdicaoFechamento(fonte.fechamento, input, tx);
    const cliente = { ...fonte.cliente, ...input.cliente };
    const aniversariante = { ...fonte.aniversariante, ...input.aniversariante };
    validarCadastroBasicoCliente(cliente);
    const adicionais = resumo.adicionais.itens.map(a => ({ adicionalId: a.adicionalId, precoAdicionalId: a.precoRegraId,
        nomeAplicado: a.nome, unidadeCobrancaAplicada: a.unidadeCobranca, quantidade: a.quantidade,
        valorUnitarioAplicado: a.valorUnitarioAplicado, valorTotal: a.valorTotal,
        observacoes: v.snapshot.contratacao.adicionais.find(x => x.adicionalId === a.adicionalId)?.observacoes ?? null } as FechamentoAdicionalRecord));
    const pacote = resumo.pacote.pacote, tabela = resumo.pacote.tabelaPreco;
    const base = montarSnapshotContratoV1({ fechamento, cliente, aniversariante, adicionais,
        responsavelAdicional: fechamento.responsavelAdicionalId ? await buscarResponsavelPorId(fechamento.responsavelAdicionalId, tx) : null,
        referencias: { pacoteId: pacote.id, pacoteCodigo: pacote.codigo, pacoteNome: pacote.nome, pacoteDuracaoMinutos: pacote.duracaoMinutos,
            tabelaPrecoId: tabela.id, tabelaPrecoCodigo: tabela.codigo, tabelaPrecoNome: tabela.nome } });
    // S-E (R3-E2 a): em POR_SALAO a proposta fixa o salão do DESTINO proposto, pela mesma ordem da emissão, só leitura.
    await adquirirLockConfirmacaoAgenda(fechamento.dataEvento, tx);
    const escolha = await escolherSalaoParaEmissao(tx, fechamento.id, salaoDoSnapshot(v.snapshot)?.id ?? null, {
        data: fechamento.dataEvento, inicio: fechamento.horarioInicio, fim: fechamento.horarioFim, configuracaoId: fechamento.configuracaoAgendaId,
        pacoteId: pacote.id, convidados: fechamento.convidados });
    // D-LIB-4 (entrada 2, só leitura): a proposta inicial não é preparada sobre um estado documental inconsistente.
    if (escolha.porSalao) {
        const referencia = await referenciaParaCaminho(tx, { fechamentoId: fechamento.id }, 'EMISSAO');
        if (referencia.recusa) recusarEstadoDocumental(referencia.recusa, 'EMISSAO');
    }
    if (escolha.porSalao && !escolha.salao)
        throw new ContratoServiceError('SALAO_INDISPONIVEL', escolha.motivo === 'ESCOLHIDO_NAO_SERVE'
            ? 'O salão escolhido para a festa não serve no destino proposto. Escolha outro salão antes de salvar.'
            : escolha.motivo === 'PREFERIDO_NAO_SERVE'
                ? 'O salão escolhido pelo cliente não serve no destino proposto. Escolha outro salão antes de salvar.'
                : 'Nenhum salão livre comporta a festa no destino proposto.', 409, { motivo: escolha.motivo });
    const snapshot: ContratoSnapshot = escolha.porSalao
        ? { ...base, schemaVersao: 3, evento: { ...base.evento, configuracaoAgendaId: fechamento.configuracaoAgendaId, salao: escolha.salao } }
        : base;
    const baseHash = e.dados_fonte.revisaoInicial?.baseHash ?? hashSnapshotContrato({
        fechamento: await buscarFechamentoPorId(fechamento.id, tx), adicionais: await listarAdicionaisDoFechamento(fechamento.id, tx) });
    const proposta: RevisaoInicial = { fechamento, cliente, aniversariante, resumo, baseHash, motivo: input.motivo, ...(input.horarioPersonalizado ? { horarioPersonalizado: true } : {}) };
    return { proposta, snapshot: { ...snapshot, documental: { observacoes: e.dados_fonte.observacoesDocumentais ?? '' } } };
}

/**
 * Data/horário da proposta livre no destino: a mesma regra da aplicação após a segunda assinatura. Só leitura (sem trava
 * de agenda); F1a usa como aviso informativo na retomada da contratação. `excluirProprio` (só o aviso da F1a): a ocupação
 * da própria contratação (ex.: PRE_RESERVA da garantia ativa, na kidmais094_ocupacoes) não conta contra ela mesma; a
 * aplicação após a segunda assinatura chama sem ele e segue exatamente como antes.
 */
export async function horarioDaPropostaLivre(tx: DbExecutor, f: Fonte['fechamento'], horarioPersonalizado: boolean | 'FORA_DA_GRADE', excluirProprio = false,
    excluirProprias: { fechamentoId: string; origens: readonly string[] } | null = null) {
    // Horário livre: duração do próprio intervalo da proposta (parecer do Astra, P2).
    // F4a (21.14.5): o aceite com proposta exclui só as próprias por origem (RESERVA_CONTRATO; PRE_RESERVA se participou).
    const disponibilidade = await consultarDisponibilidadeData(f.dataEvento, tx, excluirProprio ? f.id : undefined, { fechamentoId: f.id },
        { duracaoMinutos: duracaoDoIntervalo(f.horarioInicio, f.horarioFim), incluirCombinados: true, excluirProprias });
    const periodo = disponibilidade.periodos.find(p => p.configuracaoId === f.configuracaoAgendaId);
    const mesmoIntervalo = (h: { inicio: string; fim: string }) => h.inicio === f.horarioInicio.slice(0, 5) && h.fim === f.horarioFim.slice(0, 5);
    const oficial = periodo?.horarios.some(h => h.status === 'DISPONIVEL' && mesmoIntervalo(h)) === true;
    // F1a (P2-e do Astra r1): sem proposta, a regra do horário personalizado só vale quando o intervalo não é uma opção da grade.
    const personalizado = horarioPersonalizado === 'FORA_DA_GRADE' ? !(periodo?.horarios.some(mesmoIntervalo) === true) : horarioPersonalizado;
    return oficial || (personalizado && await horarioPersonalizadoLivre(tx, f.id, f, Boolean(periodo)));
}
/**
 * F1a: só informativa; data recusada pela consulta (passada, fora do período) conta como indisponível. A própria
 * contratação nunca conta contra si mesma (excluída das ocupações da consulta oficial, como já era no horário personalizado).
 */
export async function destinoDaPropostaDisponivel(tx: DbExecutor, f: Fonte['fechamento'], horarioPersonalizado: boolean | 'FORA_DA_GRADE') {
    try { return await horarioDaPropostaLivre(tx, f, horarioPersonalizado, true); }
    catch (erro) { if (erro instanceof AvailabilityServiceError) return false; throw erro; }
}
/**
 * F1a (P2-e do Astra r1): aviso da retomada sobre o destino que o SNAPSHOT documenta (data, horário, configuração e salão),
 * não sobre o fechamento atual. `base` é a proposta da versão descartada ou, sem ela, o fechamento (id, empresa e demais
 * campos usados pela consulta). Com proposta vale a regra de horário dela; sem proposta, a personalizada só fora da grade.
 * Salão fixado no snapshot (V3) e escopo ainda POR_SALAO: a regra estrita da emissão, sem contar a própria contratação.
 * Só leitura e informativa: nenhuma trava de agenda; recusa da consulta conta como indisponível.
 */
export async function destinoDoSnapshotDisponivel(tx: DbExecutor, base: Fonte['fechamento'], snapshot: ContratoSnapshot,
    horarioPersonalizado: boolean | 'FORA_DA_GRADE') {
    const ev = snapshot.evento;
    const f = { ...base, dataEvento: ev.data, horarioInicio: ev.horarioInicio, horarioFim: ev.horarioFim, pacoteId: ev.pacote.id,
        convidados: ev.convidados, configuracaoAgendaId: snapshot.schemaVersao === 3 ? snapshot.evento.configuracaoAgendaId : base.configuracaoAgendaId };
    if (!(await destinoDaPropostaDisponivel(tx, f, horarioPersonalizado))) return false;
    const salao = salaoDoSnapshot(snapshot);
    if (!salao) return true;
    const escopo = (await tx.query<{ empresa: string; unidade: string | null }>(
        'SELECT empresa_id::text AS empresa, estabelecimento_id::text AS unidade FROM fechamentos WHERE id=$1', [base.id])).rows[0];
    if (!escopo || !(await escopoPorSalao(tx, escopo.empresa, escopo.unidade))) return true;
    return salaoServeNoDestino(tx, { fechamentoId: base.id, data: f.dataEvento, inicio: f.horarioInicio, fim: f.horarioFim,
        configuracaoId: f.configuracaoAgendaId, pacoteId: f.pacoteId, empresaId: escopo.empresa, estabelecimentoId: escopo.unidade,
        convidados: f.convidados }, salao.id);
}
/**
 * Base da proposta: fechamento e adicionais gravados agora, na mesma fórmula de prepararEdicaoInicial e da checagem
 * de baseHash em aplicarRevisaoInicial. F1a: a retomada recusa quando difere de proposta.baseHash.
 */
export async function hashDaBaseDoFechamento(tx: DbExecutor, fechamentoId: string) {
    return hashSnapshotContrato({ fechamento: await buscarFechamentoPorId(fechamentoId, tx), adicionais: await listarAdicionaisDoFechamento(fechamentoId, tx) });
}

/**
 * F4a (21.14.4, 21.30.3): vínculos e `baseHash` da proposta contra o fechamento travado. Comum ao aceite real, à liberação,
 * à renovação e a "Reservar horário" com proposta. As condições só do aceite (fluxo, assinaturas, dupla prova, sem
 * vigência) ficam em aplicarRevisaoInicial. `mensagens` muda só o texto (a liberação usa o da F4).
 */
export async function conferirBaseDaProposta(tx: DbExecutor, fechamentoId: string, proposta: RevisaoInicial,
    mensagens: { vinculos: string; base: string } = {
        vinculos: 'Vínculos da proposta divergentes.',
        base: 'O fechamento mudou durante a preparação. Revise a proposta antes de formalizar.' }) {
    const atual = await buscarFechamentoPorId(fechamentoId, tx);
    if (!atual || proposta.fechamento.id !== atual.id || atual.clienteId !== proposta.fechamento.clienteId
        || atual.aniversarianteId !== proposta.fechamento.aniversarianteId) recusar(mensagens.vinculos);
    if (hashSnapshotContrato({ fechamento: atual, adicionais: await listarAdicionaisDoFechamento(atual.id, tx) }) !== proposta.baseHash)
        recusar(mensagens.base);
    return atual;
}

/** Executada após a segunda assinatura, dentro da transação que cria a Festa. */
export async function aplicarRevisaoInicial(tx: DbExecutor, v: ContratoVersaoRecord, proposta: RevisaoInicial) {
    const fluxo = (await tx.query<{ versao_vigente_id: string | null; versao_em_preparacao_id: string | null }>(
        'SELECT versao_vigente_id,versao_em_preparacao_id FROM contrato_fluxos WHERE contrato_id=$1 FOR UPDATE', [v.contratoId])).rows[0];
    const provas = (await tx.query('SELECT parte FROM contrato_assinaturas WHERE contrato_versao_id=$1', [v.id])).rows;
    if (fluxo?.versao_vigente_id || fluxo?.versao_em_preparacao_id !== v.id || v.status !== 'ASSINADA'
        || provas.length !== 2 || !provas.some(p => p.parte === 'KIDMAIS') || !provas.some(p => p.parte === 'CLIENTE'))
        recusar('A proposta inicial exige dupla assinatura e nenhuma vigência anterior.');
    const atual = await conferirBaseDaProposta(tx, v.snapshot.fechamento.id, proposta);
    for (const dia of [...new Set([atual.dataEvento, proposta.fechamento.dataEvento])].sort()) await adquirirLockConfirmacaoAgenda(dia, tx);
    const f = proposta.fechamento;
    if (!(await horarioDaPropostaLivre(tx, f, Boolean(proposta.horarioPersonalizado), false, await excluirPropriasDaConsulta(tx, f.id, v.id))))
        recusar('Data/horário da proposta indisponível. Nenhuma alteração foi aplicada.');
    // D-LIB-4 (entrada 3): estado documental exigido antes de qualquer escrita (dupla prova nativa, sem vigente).
    const referencia = await referenciaParaCaminho(tx, { fechamentoId: f.id, versaoId: v.id }, 'APLICACAO_REVISAO_INICIAL');
    if (referencia.recusa) recusarEstadoDocumental(referencia.recusa, 'APLICACAO_REVISAO_INICIAL');
    // Entrada 14: a edição solta o salão (B6) quando muda data, horário ou configuração; depois, B1 se houver salão.
    await persistirEdicaoFechamento(tx, f, proposta.resumo, { caminho: 'EDICAO_LIMPA_SALAO', origem: 'ACEITE_PUBLICO' });
    // S-E (R3-E2 a): o salão fixado na proposta assinada é EXIGIDO no destino, depois das travas das datas (em ordem, acima),
    // e gravado na festa na mesma transação; indisponível = recusa e rollback da assinatura, da prova e da versão.
    // D-LIB-4: a origem é o snapshot da PRÓPRIA versão candidata (não fechamento_revisoes). Proposta sem salão (preparada
    // antes da ida): não grava; a festa fica nula e o curinga vale (validação acima e kidmais019_validar_destino).
    const salao = v.snapshot.schemaVersao === 3 ? salaoDoSnapshot(v.snapshot) : null;
    if (salao && !(await escolherSalao(tx, f.id, { caminho: 'APLICACAO_REVISAO_INICIAL', origem: 'ACEITE_PUBLICO', exigido: salao.id })).salao)
        recusar('O salão deste contrato não está mais disponível; o buffet vai enviar uma nova versão.');
    const fotografia = await fotografarEstadoFechamento(tx, f.id, { motivo: proposta.motivo, atorUsuarioId: null, ...(proposta.resumo?.pacote?.desconto && !proposta.resumo.pacote.desconto.origemGravada ? { tituloDesconto: proposta.resumo.pacote.desconto.titulo ?? null } : {}) });
    await registrarAuditoria({ clienteId: f.clienteId, atorTipo: 'SISTEMA', acao: 'CONTRATO_REVISAO_INICIAL_APLICADA',
        entidadeTipo: 'CONTRATO_VERSAO', entidadeId: v.id, origem: 'CONTRATO_PUBLICO', dadosAntes: atual,
        dadosDepois: { fechamento: f, snapshotHash: v.snapshotHash, pacoteSnapshotId: fotografia?.id ?? null, empresaId: fotografia?.empresaId ?? null }, justificativa: proposta.motivo }, tx);
}
