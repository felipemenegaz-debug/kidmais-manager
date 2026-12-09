import { manterDescontoDoDia, preservarPrecoHistorico } from '../revisao-preco';
import { escolherSalaoDestinoRevisao, salaoDoDestinoRevisao } from '../../agenda/salao-festa.ts';
import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../../db/contracts';
import { db } from '../../db/postgres';
import { buscarFechamentoPorId, buscarFechamentoPorIdParaAtualizacao, empresaDoFechamentoComTrava, empresaDoFechamentoSemTrava } from '../repositories';
import type { FechamentoAdicionalRecord, FechamentoRecord } from '../repositories';
import { adicionaisImportadoInconsistentes, buscarRevisaoDaVersao, criarRevisaoOperacionalRegistro, listarItensRevisao, salvarOperacaoPreparada, aplicarOperacaoPreparada, type RevisaoOperacional } from '../repositories/revisao.repository';
import { registrarAuditoria, buscarClientePorId, buscarAniversariantePorId, buscarResponsavelPorId } from '../../clientes/repositories';
import { atualizarClienteInterno } from '../../clientes/services';
import { atualizarAniversarianteInterno, cadastrarAniversarianteInterno } from '../../clientes/services/aniversariante.service';
import { calcularResumoComercial } from '../../comercial/services';
import { validarPretensaoPix, centavosComerciais } from '../../comercial/condicao-pagamento';
import { regraNaRevisao } from '../../comercial/regras-pagamento';

import { listarCodigosInclusos } from '../../comercial/composicao';
import type { EdicaoFestaInput } from './edicao-administrativa-schema';
import { consultarDisponibilidadeData, duracaoDoIntervalo, intervaloSemConflito } from '../../disponibilidade/services';
import { FechamentoServiceError } from './errors';
import { recusaFechamentoNegociado } from '../propostas/revisar-proposta';
import { exigirModeloCompativelNoFechamento } from './modelo-pj';
import { carregarSnapshot } from '../../contratos/services/contrato.service';
import { hashSnapshotContrato } from '../../contratos/services/snapshot-core';
import type { ContratoVersaoRecord } from '../../contratos/repositories';
import { exigirTravaConfiguracao } from '../../agenda/trava-configuracao.ts';
type Contexto = {
    usuarioId: string | null;
    validacaoIdentidadeId?: string;
    requestId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    /** Tenant comprovado da sessão administrativa (provarTenant). Só o chamador define. */
    empresaAutorizada?: string | null;
};
function recusar(message: string): never { throw new FechamentoServiceError('DADOS_INVALIDOS', message, 409); }
async function auditar(tx: DbExecutor, r: RevisaoOperacional, c: Contexto, acao: string, antes: unknown, depois: unknown) { await registrarAuditoria({ atorTipo: c.usuarioId ? 'USUARIO' : c.validacaoIdentidadeId ? 'CLIENTE' : 'SISTEMA', usuarioId: c.usuarioId, clienteId: r.operacao.clienteId, entidadeTipo: 'FECHAMENTO_REVISAO', entidadeId: r.id, origem: 'FECHAMENTO_ADMIN', acao, requestId: c.requestId ?? null, ip: c.ip ?? null, userAgent: c.userAgent ?? null, dadosAntes: antes === null ? null : { estado: antes }, dadosDepois: { resultado: depois, validacaoIdentidadeId: c.validacaoIdentidadeId ?? null } }, tx); }
export async function bloquearDatasRevisao(tx: DbExecutor, r: RevisaoOperacional, destino?: string) { await exigirTravaConfiguracao(tx); const f = (await buscarFechamentoPorIdParaAtualizacao(r.fechamento_id, tx))!; await tx.query('SELECT kidmais_lock_datas_revisao($1::date[])', [[f.dataEvento, r.operacao.dataEvento, ...(destino ? [destino] : [])]]); return f; }
/**
 * Horário histórico preservado: contrato integrado da importação (origem IMPORTACAO_HISTORICA) cuja revisão mantém
 * EXATAMENTE o destino da reserva vigente — mesma data, início, fim (logo, mesma duração) e turno. Empresa e unidade
 * não mudam na revisão. Nada é recalculado nem deslocado: só deixa de exigir que o horário esteja entre os candidatos
 * atuais do turno. Qualquer mudança de destino (data, início, fim ou turno) segue as validações oficiais.
 * Parecer do Astra (23/10): também a reserva NATIVA mantida exatamente no horário configurado que a agenda deixou de
 * oferecer (mudança para o modo livre, horário desativado) — `horarioOferecido` falso; com o horário ainda oferecido,
 * a reserva nativa segue a regra nativa. A ocupação continua conferida (intervaloSemConflito, regra da 094).
 */
export function horarioHistoricoPreservado(
    vigente: Pick<FechamentoRecord, 'origemFechamento' | 'dataEvento' | 'horarioInicio' | 'horarioFim' | 'configuracaoAgendaId'>,
    destino: Pick<FechamentoRecord, 'dataEvento' | 'horarioInicio' | 'horarioFim' | 'configuracaoAgendaId'>,
    horarioOferecido = true,
) {
    return (vigente.origemFechamento === 'IMPORTACAO_HISTORICA' || !horarioOferecido)
        && vigente.dataEvento === destino.dataEvento
        && vigente.horarioInicio.slice(0, 5) === destino.horarioInicio.slice(0, 5)
        && vigente.horarioFim.slice(0, 5) === destino.horarioFim.slice(0, 5)
        && vigente.configuracaoAgendaId === destino.configuracaoAgendaId;
}
/**
 * S-E (plano rev. 4.1, R41-2): devolve também a revisão RELIDA quando a escolha do salão do destino a alterou (hash,
 * número e aprovações podem ter mudado, R41-1); sem escrita, a mesma. Quem segue para aprovação, snapshot ou conferência
 * usa a devolvida, inclusive no retorno tolerante a conflito.
 */
export async function revalidarAgendaRevisao(tx: DbExecutor, r: RevisaoOperacional, c: Contexto, options: {
    naoFalharPorConflito?: boolean;
    mudouDestino?: boolean;
} = {}): Promise<{ livre: boolean; revisao: RevisaoOperacional }> {
    const f = await bloquearDatasRevisao(tx, r), op = r.operacao;
    // Horário livre: os candidatos dependem da duração; a do destino é a do próprio intervalo (parecer do Astra, P2).
    const disponibilidade = await consultarDisponibilidadeData(op.dataEvento, tx, r.fechamento_id, undefined,
        { duracaoMinutos: duracaoDoIntervalo(op.horarioInicio, op.horarioFim), incluirCombinados: true });
    const candidatoOficial = disponibilidade.periodos.find(p => p.configuracaoId === op.configuracaoAgendaId)?.horarios.some(h => h.status === 'DISPONIVEL' && h.inicio === op.horarioInicio.slice(0, 5) && h.fim === op.horarioFim.slice(0, 5)) === true;
    // Contrato histórico no próprio horário original (fora dos turnos atuais): o mesmo intervalo, sem conflito com outras
    // reservas e bloqueios do recurso. Não vale para destino novo.
    const horarioOferecido = disponibilidade.periodos.some(p => p.configuracaoId === op.configuracaoAgendaId);
    const historicoPreservado = !candidatoOficial && horarioHistoricoPreservado(f, op, horarioOferecido)
        && await intervaloSemConflito(op.dataEvento, op.horarioInicio, op.horarioFim, tx, r.fechamento_id, op.configuracaoAgendaId);
    // Parecer do Astra (P1): com capacidade por salão, o destino precisa de salão elegível livre (horário × pacote ×
    // salão ativo); o salão da festa só fica se servir no destino.
    const salaoDestino = (candidatoOficial || historicoPreservado) ? await escolherSalaoDestinoRevisao(tx, r.id, 'PREPARACAO_REVISAO', 'EQUIPE') : null;
    const livre = (candidatoOficial || historicoPreservado) && !(salaoDestino?.exigido && !salaoDestino.salao);
    const revisao = salaoDestino?.gravou ? (await buscarRevisaoDaVersao(r.contrato_versao_id, tx))! : r;
    if (!livre) {
        if (options.naoFalharPorConflito) {
            await auditar(tx, r, c, 'REVISAO_DESTINO_EM_CONFLITO', null, { data: op.dataEvento, horarioInicio: op.horarioInicio, horarioFim: op.horarioFim, reservaVigente: f.status });
            return { livre: false, revisao };
        }
        recusar('Destino da revisão indisponível. A reserva vigente e os recebimentos permanecem preservados.');
    }
    if ((await tx.query<{ ocupa: boolean }>('SELECT public.kidmais019_ocupa($1::uuid) AS ocupa', [f.id])).rows[0].ocupa && (!r.hold_destino_adquirido_em || options.mudouDestino)) {
        await tx.query('UPDATE fechamento_revisoes SET hold_destino_adquirido_em=clock_timestamp() WHERE id=$1', [r.id]);
        await auditar(tx, r, c, options.mudouDestino ? 'RESERVA_REVISAO_MOVIDA' : 'RESERVA_REVISAO_ADQUIRIDA', { hold: r.hold_destino_adquirido_em }, { data: op.dataEvento, inicio: op.horarioInicio, fim: op.horarioFim, horarioHistoricoPreservado: historicoPreservado });
    }
    return { livre: true, revisao };
}
export async function revisaoAbertaDoFechamento(fid: string, tx: DbExecutor, lock = false) { const row = (await tx.query<{
    contrato_versao_id: string;
}>(`SELECT contrato_versao_id FROM fechamento_revisoes WHERE fechamento_id=$1 AND estado IN ('EM_ELABORACAO','CONGELADA') ${lock ? 'FOR UPDATE' : ''}`, [fid])).rows[0]; return row ? buscarRevisaoDaVersao(row.contrato_versao_id, tx) : null; }
export async function iniciarPreparacao(tx: DbExecutor, base: ContratoVersaoRecord, v: ContratoVersaoRecord, motivo: string, chave: string, c: Contexto) {
    if (!c.usuarioId)
        recusar('A preparação exige usuário administrativo real.');
    // R2-17 (151): a preparação recalcula pela tabela; o fechamento negociado muda só por "Revisar proposta".
    // Lido do snapshot da versão base (contrato.service grava comercial.basePreco), sem consulta nova. Sem preparação aberta,
    // editarPreparacao não alcança o fechamento negociado.
    if (base.snapshot.comercial.basePreco === 'NEGOCIADA') {
        const r = await recusaFechamentoNegociado(tx, base.snapshot.fechamento.id);
        throw new FechamentoServiceError('FECHAMENTO_NEGOCIADO', r.mensagem, 409, r.detalhes);
    }
    // Plano "importados com adicionais" (R2-1): caso misto ou diferença negativa num contrato histórico não é reclassificado.
    if (await adicionaisImportadoInconsistentes(tx, base.snapshot.fechamento.id))
        throw new FechamentoServiceError('REVISAO_IMPORTADO_INCONSISTENTE', 'Os adicionais deste contrato histórico não correspondem aos itens lançados. Corrija pelo suporte antes de abrir uma nova versão.', 409);
    await criarRevisaoOperacionalRegistro(tx, { id: randomUUID(), fechamentoId: base.snapshot.fechamento.id, contratoId: v.contratoId, versaoId: v.id, baseId: base.id, baseHash: base.snapshotHash, motivo, chave, usuarioId: c.usuarioId });
    let r = (await buscarRevisaoDaVersao(v.id, tx))!;
    // A formalização contratual também protege base/destino antes do pagamento.
    const f = (await buscarFechamentoPorId(r.fechamento_id, tx))!;
    if ((await tx.query<{ ocupa: boolean }>('SELECT public.kidmais019_ocupa($1::uuid) AS ocupa', [f.id])).rows[0].ocupa)
        r = (await revalidarAgendaRevisao(tx, r, c)).revisao;
    await auditar(tx, r, c, 'REVISAO_OPERACIONAL_CRIADA', null, { ...r, chaveCriacao: chave });
    return r;
}
export async function fontesPreparacao(vid: string, tx: DbExecutor = db()) {
    const r = await buscarRevisaoDaVersao(vid, tx);
    if (!r)
        return null;
    const cliente = r.operacao.clienteId ? await buscarClientePorId(r.operacao.clienteId, tx) : null;
    const aniversariante = r.operacao.aniversarianteId ? await buscarAniversariantePorId(r.operacao.aniversarianteId, tx) : null;
    const adicionais = (await tx.query<{
        codigo: string;
        quantidade: number;
    }>('SELECT a.codigo,ra.quantidade::float quantidade FROM fechamento_revisao_adicionais ra JOIN adicionais a ON a.id=ra.adicional_id WHERE ra.fechamento_revisao_id=$1 ORDER BY a.codigo', [r.id])).rows;
    return { fechamento: r.operacao, cliente, aniversariante, adicionais, fonteHash: hashSnapshotContrato({ revisao: r.revisao, conteudo: r.conteudo_hash, cliente, aniversariante }), revisaoOperacional: r };
}
export async function snapshotPreparacao(tx: DbExecutor, r: RevisaoOperacional, v: ContratoVersaoRecord) {
    // S-E: em POR_SALAO o documento da revisão sai V3 com o salão do destino (o que a aplicação vai gravar na festa).
    const { snapshot } = await carregarSnapshot(r.operacao, tx, { id: r.id, adicionais: await listarItensRevisao(r.id, tx) }, { salao: await salaoDoDestinoRevisao(tx, r.id) });
    // Mudança financeira legítima não altera o conteúdo do documento em elaboração.
    snapshot.fechamento.status = v.snapshot.fechamento.status;
    return { ...snapshot, revisaoOperacional: { id: r.id, revisao: r.revisao, conteudoHash: r.conteudo_hash, versaoBaseId: r.versao_base_id }, documental: (v.snapshot as typeof snapshot & {
            documental?: {
                observacoes: string;
            };
        }).documental ?? { observacoes: '' } };
}
export async function aprovarPreparacao(tx: DbExecutor, r: RevisaoOperacional, c: Contexto, chave: string) {
    if (!c.usuarioId)
        recusar('Aprovação exige usuário administrativo.');
    const anterior = (await tx.query<{
        id: string;
        fechamento_revisao_id: string;
        fechamento_revisao_hash: string;
        fechamento_revisao_numero: number;
        status: string;
        aprovado_por_usuario_id: string;
    }>('SELECT * FROM aprovacoes_negociacao WHERE chave_decisao=$1', [chave])).rows[0];
    if (anterior) {
        if (anterior.fechamento_revisao_id !== r.id || anterior.fechamento_revisao_hash !== r.conteudo_hash || anterior.fechamento_revisao_numero !== r.revisao || anterior.status !== 'APROVADO' || anterior.aprovado_por_usuario_id !== c.usuarioId)
            recusar('Chave de aprovação já usada para outro conteúdo.');
        return anterior.id;
    }
    if (r.revisao_comercial_aprovada === r.revisao)
        return null;
    const f = r.operacao;
    // R2-2 (Entrega B): aprovar a preparação leva à nova versão do contrato; contratante PJ com modelo ativo que o
    // qualifica como PF é recusado aqui, antes de qualquer escrita, como na revisão comercial do fechamento.
    if (f.clienteId) {
        const cliente = await buscarClientePorId(f.clienteId, tx);
        if (cliente) await exigirModeloCompativelNoFechamento(tx, cliente);
    }
    const a = (await tx.query<{
        id: string;
    }>(`INSERT INTO aprovacoes_negociacao(fechamento_id,valor_informado,valor_aprovado,status,motivo,aprovado_por_usuario_id,condicao_pagamento,fechamento_revisao_id,fechamento_revisao_numero,fechamento_revisao_hash,chave_decisao)
 VALUES($1,$2,$3,'APROVADO',$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [r.fechamento_id, f.valorTabela, f.valorAprovado ?? f.valorTabela, r.motivo, c.usuarioId, f.condicaoPagamento, r.id, r.revisao, r.conteudo_hash, chave])).rows[0];
    await tx.query('UPDATE fechamento_revisoes SET revisao_comercial_aprovada=revisao,aprovacao_negociacao_id=$2,aprovado_comercial_por_usuario_id=$3,aprovado_comercial_em=clock_timestamp() WHERE id=$1', [r.id, a.id, c.usuarioId]);
    await auditar(tx, r, c, 'REVISAO_COMERCIAL_APROVADA', null, { aprovacaoId: a.id, revisao: r.revisao, hash: r.conteudo_hash });
    return a.id;
}
export async function editarPreparacao(tx: DbExecutor, r: RevisaoOperacional, input: EdicaoFestaInput, c: Contexto) {
    if (r.estado !== 'EM_ELABORACAO' || !c.usuarioId)
        recusar('Preparação congelada ou usuário inválido.');
    // Horário fora do padrão vale só na correção antes da assinatura; a remarcação de contrato assinado segue os horários oficiais.
    if (input.horarioPersonalizado)
        recusar('Horário fora do padrão não vale para alteração de contrato assinado. Escolha um horário do período.');
    // Qualquer edição (data, pacote, comercial, cadastro, vínculo): tenant comprovado pelo
    // chamador = empresa do fechamento da revisão, antes de ler ou alterar qualquer campo. Não
    // depende do payload. Fechamento legado sem empresa falha fechado.
    const empresaAutorizada = c.empresaAutorizada ?? null;
    if (!empresaAutorizada)
        recusar('Editar a preparação exige empresa administrativa comprovada.');
    const empresaDaRevisao = await empresaDoFechamentoSemTrava(r.fechamento_id, tx);
    if (!empresaDaRevisao || empresaDaRevisao !== empresaAutorizada)
        recusar('Editar a preparação exige empresa administrativa comprovada.');
    const fonte = (await fontesPreparacao(r.contrato_versao_id, tx))!;
    if (fonte.fonteHash !== input.fonteHash)
        recusar('A preparação ou o cadastro mudou. Reabra a edição.');
    const f = { ...r.operacao };
    if (input.vinculos) {
        const cliente = await buscarClientePorId(input.vinculos.clienteId, tx);
        if (!cliente || cliente.status === 'MESCLADO' || cliente.empresaId === null || cliente.empresaId !== empresaAutorizada)
            recusar('Selecione um cliente canônico válido.');
        const child = await buscarAniversariantePorId(input.vinculos.aniversarianteId, tx);
        if (!child || !child.ativo || child.clienteId !== cliente.id)
            recusar('Aniversariante deve pertencer ao contratante proposto.');
        if (input.vinculos.responsavelAdicionalId) {
            const resp = await buscarResponsavelPorId(input.vinculos.responsavelAdicionalId, tx);
            if (!resp || !resp.ativo || resp.clienteId !== cliente.id)
                recusar('Responsável não pertence ao contratante proposto.');
        }
        f.clienteId = cliente.id;
        f.aniversarianteId = child.id;
        f.responsavelAdicionalId = input.vinculos.responsavelAdicionalId;
    }
    // R2-2: alteração comercial aprova a preparação no fim; o modelo incompatível com PJ recusa antes da primeira escrita.
    if (input.comercial && f.clienteId) {
        const contratante = await buscarClientePorId(f.clienteId, tx);
        if (contratante) await exigirModeloCompativelNoFechamento(tx, contratante);
    }
    await tx.query('SELECT id FROM clientes WHERE id=$1 FOR UPDATE', [f.clienteId]);
    await tx.query('SELECT id FROM aniversariantes WHERE id=$1 FOR UPDATE', [f.aniversarianteId]);
    if (input.cliente)
        await atualizarClienteInterno(f.clienteId!, empresaAutorizada!, input.cliente, { ...c, usuarioId: c.usuarioId, origem: 'CRM_INTERNO' }, tx);
    if (input.aniversariante && !f.aniversarianteId) {
        const criado = await cadastrarAniversarianteInterno(f.clienteId!, empresaAutorizada, input.aniversariante, { ...c, usuarioId: c.usuarioId, origem: 'CRM_INTERNO' }, tx);
        f.aniversarianteId = criado.id;
    } else if (input.aniversariante)
        await atualizarAniversarianteInterno(f.aniversarianteId!, f.clienteId!, empresaAutorizada!, input.aniversariante, { ...c, usuarioId: c.usuarioId, origem: 'CRM_INTERNO' }, tx);
    // A empresa vem do fechamento gravado; o pacote do pedido não pode trocá-la.
    const empresaEsperada = await empresaDoFechamentoComTrava(r.fechamento_id, tx);
    if (empresaEsperada === undefined)
        recusar('Fechamento não encontrado.');
    const preservarHistorico = preservarPrecoHistorico(f, input, fonte.adicionais, input.adicionais, !!input.comercial);
    const resumo = preservarHistorico ? null : manterDescontoDoDia(await calcularResumoComercial({ data: input.dataEvento, configuracaoAgendaId: input.configuracaoAgendaId, pacoteId: input.pacoteId, convidados: input.convidados, adicionais: input.adicionais, empresaEsperada }, tx), f, input);
    if (resumo && input.convidados < (resumo.pacote.pacote.convidadosMinimos ?? 1))
        recusar('Quantidade abaixo do mínimo do pacote.');
    const inclusos = resumo ? await listarCodigosInclusos(tx, resumo.pacote.pacote.id, empresaEsperada) : [];
    if (resumo && resumo.adicionais.itens.some(a => inclusos.includes(a.codigo)))
        recusar('Remova adicionais/combos que já estão incluídos no pacote.');
    const pacoteMudou = f.pacoteId !== input.pacoteId;
    if (pacoteMudou && input.buffetStatus !== 'PENDENTE')
        recusar('Troca de pacote exige revisão do buffet: selecione Pendente.');
    if (input.aniversariante?.dataNascimento && input.aniversariante.dataNascimento > input.dataEvento)
        recusar('Nascimento posterior à data do evento.');
    for (const k of ['dataEvento', 'horarioInicio', 'horarioFim', 'configuracaoAgendaId', 'pacoteId', 'convidados', 'idadeAniversarianteEvento', 'temaFesta', 'buffetStatus', 'buffetSalgados', 'buffetBebidas', 'buffetDoces', 'buffetBolo', 'buffetOutros', 'buffetLembrancinha', 'buffetEmpratado', 'buffetBombom', 'observacoesEquipe'] as const)
        if(input[k] !== undefined) Object.assign(f, { [k]: input[k] });
    if (resumo) Object.assign(f, { tabelaPrecoId: resumo.pacote.tabelaPreco.id, precoPacoteId: resumo.pacote.precoRegra.id, regraDescontoPacoteId: resumo.pacote.desconto.regraId, categoriaHorario: resumo.pacote.categoriaHorario, categoriaPrecoAplicada: resumo.pacote.precoRegra.categoriaHorario, convidadosFaturados: resumo.pacote.convidadosFaturados, valorPacoteBase: resumo.valorTabelaPacoteBase, descontoPercentual: resumo.pacote.desconto.percentual, valorDescontoPacote: resumo.valorDescontoPacote, valorPacoteAplicado: resumo.valorTabelaPacoteAplicado, valorAdicionais: resumo.valorAdicionais, valorTabela: resumo.valorTotalTabela });
    if (pacoteMudou)
        for (const k of ['buffetSalgados', 'buffetBebidas', 'buffetDoces', 'buffetBolo', 'buffetOutros', 'buffetLembrancinha', 'buffetEmpratado', 'buffetBombom'] as const)
            f[k] = null;
    if (input.comercial) {
        const com = input.comercial, base = com.baseNegociada === null ? f.valorTabela : centavosComerciais(com.baseNegociada) / 100;
        const condicao = validarPretensaoPix(com.condicaoPix);
        if ((com.forma === 'PIX_PARCELADO') !== (condicao !== null))
            recusar('Condição PIX incompatível com a forma escolhida.');
        f.valorNegociado = base === f.valorTabela ? null : base;
        f.valorAprovado = f.valorNegociado;
        f.motivoNegociacao = input.motivo;
        f.formaPagamentoPretendida = com.forma;
        f.condicaoPagamento = { schemaVersao: 1, forma: com.forma, pretendida: null, aprovada: condicao, revisaoStatus: 'APROVADA', ...(await regraNaRevisao(tx, empresaAutorizada, com.forma, r.operacao.condicaoPagamento, r.operacao.formaPagamentoPretendida)) };
    }
    else if (f.valorTabela !== r.operacao.valorTabela && (r.operacao.valorNegociado !== null || r.operacao.formaPagamentoPretendida === 'PIX_PARCELADO'))
        recusar('O novo preço exige revisão comercial explícita nesta edição.');
    const previousItems = await listarItensRevisao(r.id, tx);
    const itens = resumo ? resumo.adicionais.itens.map(a => ({ adicionalId: a.adicionalId, precoAdicionalId: a.precoRegraId, nomeAplicado: a.nome, unidadeCobrancaAplicada: a.unidadeCobranca, quantidade: a.quantidade, valorUnitarioAplicado: a.valorUnitarioAplicado, valorTotal: a.valorTotal, observacoes: previousItems.find(x => x.adicionalId === a.adicionalId)?.observacoes ?? null } as FechamentoAdicionalRecord)) : previousItems;
    const mudouDestino = f.dataEvento !== r.operacao.dataEvento || f.horarioInicio.slice(0, 5) !== r.operacao.horarioInicio.slice(0, 5) || f.horarioFim.slice(0, 5) !== r.operacao.horarioFim.slice(0, 5);
    await bloquearDatasRevisao(tx, r, f.dataEvento);
    // 154: só a cotação nova tem título próprio. O desconto mantido (origemGravada) e o preço histórico preservado (sem recotação)
    // vêm da própria preparação (f = r.operacao): o título dela fica. Nulo nela = desconto da festa fechada, e a aplicação
    // reaproveita o da fotografia vigente (Astra r5 P2: um segundo salvamento não apaga o título da cotação do primeiro).
    const tituloDesconto = resumo && !resumo.pacote.desconto.origemGravada ? resumo.pacote.desconto.titulo ?? null : r.desconto_titulo ?? null;
    const salvo = (await salvarOperacaoPreparada(tx, r, f, itens, c.usuarioId, input.motivo, tituloDesconto))!;
    // R41-2: aprovação e auditoria usam a revisão depois da escolha do salão do destino (hash final).
    const novo = (await revalidarAgendaRevisao(tx, salvo, c, { mudouDestino })).revisao;
    if (input.comercial)
        await aprovarPreparacao(tx, novo, c, c.requestId ?? randomUUID());
    await auditar(tx, novo, c, 'REVISAO_OPERACIONAL_ALTERADA', { operacao: r.operacao, itens: previousItems, revisao: r.revisao }, { operacao: f, itens, revisao: novo.revisao, motivo: input.motivo });
    return (await buscarRevisaoDaVersao(r.contrato_versao_id, tx))!;
}
export async function congelarPreparacao(tx: DbExecutor, r: RevisaoOperacional, v: ContratoVersaoRecord, documentoId: string, c: Contexto) { await tx.query("UPDATE fechamento_revisoes SET estado='CONGELADA',congelado_snapshot_hash=$2,congelado_documento_id=$3,congelado_em=clock_timestamp(),congelado_por_usuario_id=$4 WHERE id=$1", [r.id, v.snapshotHash, documentoId, c.usuarioId]); await auditar(tx, r, c, 'REVISAO_OPERACIONAL_CONGELADA', r.estado, { documentoId, snapshotHash: v.snapshotHash }); }
export async function concluirPreparacao(tx: DbExecutor, r: RevisaoOperacional, c: Contexto) { await revalidarAgendaRevisao(tx, r, c); const antes = await buscarFechamentoPorId(r.fechamento_id, tx); const pacoteSnapshotId = await aplicarOperacaoPreparada(tx, r, c.usuarioId); await auditar(tx, r, c, 'REVISAO_OPERACIONAL_APLICADA', antes, { operacao: r.operacao, versao: r.contrato_versao_id, pacoteSnapshotId }); }
export async function cancelarPreparacao(tx: DbExecutor, r: RevisaoOperacional, c: Contexto, motivo: string) {
    if (r.estado === 'CANCELADA') {
        const terminal = (await tx.query<{
            motivo_cancelamento: string;
            cancelado_por_usuario_id: string;
        }>('SELECT motivo_cancelamento,cancelado_por_usuario_id FROM fechamento_revisoes WHERE id=$1', [r.id])).rows[0];
        if (terminal.motivo_cancelamento !== motivo || terminal.cancelado_por_usuario_id !== c.usuarioId)
            recusar('Cancelamento anterior corresponde a outra intenção ou autor.');
        return { reutilizado: true };
    }
    if (r.estado === 'APLICADA')
        recusar('Revisão já aplicada não pode ser cancelada.');
    await bloquearDatasRevisao(tx, r);
    await tx.query("UPDATE contrato_edicoes SET estado='CANCELADA',atualizado_por_usuario_id=$2 WHERE contrato_versao_id=$1", [r.contrato_versao_id, c.usuarioId]);
    await tx.query("UPDATE contrato_versoes SET status='CANCELADA' WHERE id=$1", [r.contrato_versao_id]);
    await tx.query('UPDATE contrato_fluxos SET versao_em_preparacao_id=NULL WHERE contrato_id=$1 AND versao_em_preparacao_id=$2', [r.contrato_id, r.contrato_versao_id]);
    await tx.query("UPDATE fechamento_revisoes SET estado='CANCELADA',cancelado_em=clock_timestamp(),cancelado_por_usuario_id=$2,motivo_cancelamento=$3 WHERE id=$1", [r.id, c.usuarioId, motivo]);
    await auditar(tx, r, c, 'REVISAO_OPERACIONAL_CANCELADA', { estado: r.estado, hold: r.hold_destino_adquirido_em }, { motivo });
    return { cancelada: true };
}
export async function recusarComercialPreparacao(tx: DbExecutor, r: RevisaoOperacional, c: Contexto, chave: string, motivo: string) {
    if (!c.usuarioId || r.estado !== 'EM_ELABORACAO')
        recusar('Recusa exige preparação editável e usuário real.');
    const anterior = (await tx.query<{
        id: string;
        status: string;
        aprovado_por_usuario_id: string;
        fechamento_revisao_id: string;
        fechamento_revisao_numero: number;
        fechamento_revisao_hash: string;
        motivo: string;
    }>('SELECT * FROM aprovacoes_negociacao WHERE chave_decisao=$1', [chave])).rows[0];
    if (anterior) {
        if (anterior.status !== 'RECUSADO' || anterior.aprovado_por_usuario_id !== c.usuarioId || anterior.fechamento_revisao_id !== r.id || anterior.fechamento_revisao_numero !== r.revisao || anterior.fechamento_revisao_hash !== r.conteudo_hash || anterior.motivo !== motivo)
            recusar('Chave de decisão já usada para outra intenção.');
        return { decisaoId: anterior.id, reutilizado: true };
    }
    const a = (await tx.query<{
        id: string;
    }>(`INSERT INTO aprovacoes_negociacao(fechamento_id,valor_informado,valor_aprovado,status,motivo,aprovado_por_usuario_id,condicao_pagamento,fechamento_revisao_id,fechamento_revisao_numero,fechamento_revisao_hash,chave_decisao) VALUES($1,$2,NULL,'RECUSADO',$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [r.fechamento_id, r.operacao.valorTabela, motivo, c.usuarioId, r.operacao.condicaoPagamento, r.id, r.revisao, r.conteudo_hash, chave])).rows[0];
    await tx.query('UPDATE fechamento_revisoes SET revisao_comercial_aprovada=NULL,aprovacao_negociacao_id=NULL,aprovado_comercial_por_usuario_id=NULL,aprovado_comercial_em=NULL WHERE id=$1', [r.id]);
    await tx.query('UPDATE contrato_edicoes SET documento_revisado_id=NULL,revisado_por_usuario_id=NULL,revisado_em=NULL,revisao_comercial_aprovada=NULL,aprovado_comercial_por_usuario_id=NULL,aprovado_comercial_em=NULL WHERE contrato_versao_id=$1', [r.contrato_versao_id]);
    await auditar(tx, r, c, 'REVISAO_COMERCIAL_RECUSADA', null, { decisaoId: a.id, motivo });
    return { decisaoId: a.id };
}
