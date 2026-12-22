import { createHash } from 'node:crypto';
import { z } from 'zod';
import { consultarSessao, authError, type SessaoAdmin } from '../../autenticacao/service';
import { withTransaction, withTransacaoLeitura } from '../../db/postgres';
import type { DbExecutor } from '../../db/contracts';
import { buscarClienteCanonicoPorId, buscarClientePorId, listarAniversariantesDoCliente, listarResponsaveisDoCliente,
    registrarAuditoria, registrarEventoHistorico } from '../../clientes/repositories';
import { executarNoTenant, executarNoTenantLeitura, type TenantComprovado, type TenantLido } from '../../saas/provar-tenant';
import { validarCadastroBasicoCliente, camposFaltantesParaContrato } from '../../clientes/services/validators';
import { revalidarHorarioSelecionado } from '../../disponibilidade/services';
import { escopoDaEmpresa } from '../../disponibilidade/escopo';
import { buscarPacoteVigenteDaEmpresaPorCodigo } from '../../comercial/repositories';
import { codigoDoPacoteDoPainel, pacoteComRegrasKidmais } from '../../comercial/pacotes-v1';
import { FORMA_PAGAMENTO_BANCO, moedaParaNumeroServidor, traduzirAdicionais } from '../comercial-input';
import { erroConvidadosEmpresa, erroConvidadosFechamento } from '../convidados';
import { ehDonaDaConfigLegada } from '../../disponibilidade/config-legada';
import { fechamentoAdministrativoSchema } from '../administrativo-schema';
import { periodoDoPedido } from '../comercial-schema';
import { calcularResumoDoFechamento, criarFechamentoComercial } from './fechamento.service';
import { contaDeTabela, pagamentoDaPrevia, revisaoComercial, type ContaTabela, type MotivoRevisao, type PagamentoDaPrevia } from './conta-tabela';
import { lerRegrasPagamento } from '../../comercial/regras-pagamento';
import { valorParaGravar } from './valor-para-gravar';
import { isAvailabilityServiceError } from '../../disponibilidade/services/errors';
import { FechamentoServiceError } from './errors';
import { travarConfiguracaoAgenda } from '../../agenda/trava-configuracao';
import { exigirModeloCompativelNoFechamento, trechosIncompativeisDoContratante } from './modelo-pj';

type Contexto = { token: string; requestId: string; userAgent: string | null; empresaSolicitada?: string | null };
export function exigirPapelFechamento(papel: string) {
    if (!['ADMINISTRATIVO', 'REPRESENTANTE_AUTORIZADO'].includes(papel)) {
        throw authError('Papel não autorizado para iniciar Fechamento.', 403);
    }
}

/**
 * Cliente no tenant comprovado da sessão. Cliente de outra empresa, ou legado sem empresa,
 * responde como inexistente: esta rota não contorna o GET/PATCH principal do cliente.
 */
async function carregarCliente(id: string, empresaId: string, tx: DbExecutor, escrita: boolean) {
    const { cliente, seletor } = await comprovarCliente(id, empresaId, tx, escrita);
    return { ...await exigirClienteParaCriar(cliente, tx), redirecionadoDe: cliente.id !== seletor ? seletor : null };
}
/** Trava (na escrita) e comprova o cliente canônico da empresa. F3a-1: basta isso para achar a intenção já criada. */
async function comprovarCliente(id: string, empresaId: string, tx: DbExecutor, escrita: boolean) {
    const seletor = z.string().uuid().parse(id).toLowerCase();
    // Mesma ordem de lock da edição cadastral. Releitura no POST evita usar o GET como autorização.
    if (escrita) await tx.query('SELECT id FROM clientes WHERE id=$1 AND empresa_id=$2::uuid FOR UPDATE', [seletor, empresaId]);
    const original = await buscarClientePorId(seletor, tx);
    const cliente = await buscarClienteCanonicoPorId(seletor, tx);
    if (!original || !cliente || original.empresaId === null || original.empresaId !== empresaId
        || cliente.empresaId === null || cliente.empresaId !== empresaId) {
        throw new FechamentoServiceError('DADOS_INVALIDOS', 'Cliente não encontrado.', 404);
    }
    if (escrita && cliente.id !== seletor) {
        throw new FechamentoServiceError('DADOS_INVALIDOS', 'Cadastro mesclado. Abra e confira o cliente principal antes de concluir.', 409);
    }
    return { cliente, seletor };
}
/** Exigências para iniciar um Fechamento (cliente ativo, cadastro completo) e o que a tela/criação usa do cliente. */
async function exigirClienteParaCriar(cliente: NonNullable<Awaited<ReturnType<typeof buscarClienteCanonicoPorId>>>, tx: DbExecutor) {
    if (cliente.status !== 'ATIVO') throw new FechamentoServiceError('DADOS_INVALIDOS', 'O cliente precisa estar ativo.', 409);
    validarCadastroBasicoCliente(cliente);
    const faltantes = camposFaltantesParaContrato(cliente);
    if (faltantes.length) throw new FechamentoServiceError('CADASTRO_INCOMPLETO', 'Complete o cadastro no CRM antes de iniciar o Fechamento.', 409, { campos: faltantes });
    const aniversariantes = (await listarAniversariantesDoCliente(cliente.id, {}, tx)).filter(a => a.ativo);
    const responsaveis = (await listarResponsaveisDoCliente(cliente.id, {}, tx)).filter(r => r.ativo);
    // R2-2: na revisão a tela mostra o bloqueio (PJ × modelo que qualifica PF); no envio, o servidor recusa.
    const modeloIncompativelPj = await trechosIncompativeisDoContratante(tx, cliente);
    return { cliente, aniversariantes, responsaveis, modeloIncompativelPj };
}

/**
 * Papel NESTA empresa: o da membership comprovada (UX/056), nunca o papel global da identidade. No estágio sem o
 * Tenant Context do UX (FECHAMENTO sozinho), o papel da sessão, como na base.
 */
function papelNestaEmpresa(sessao: SessaoAdmin, tenant: Pick<TenantComprovado | TenantLido, 'papelAtual'>): string {
    let papel: string = sessao.papel;
    papel = tenant.papelAtual; // @pr:UX
    return papel;
}

/**
 * Leitura para PREPARAR um Fechamento (Kidmais), sem gravar e sem lançar por cadastro incompleto: as mesmas regras de
 * `carregarCliente` (cliente da empresa comprovada, ativo, canônico) devolvidas como dados — o que falta vira lista.
 * Outra empresa, legado sem empresa ou inexistente ⇒ null (mesma resposta).
 */
export async function clienteParaPreparacao(id: string, empresaId: string, tx: DbExecutor) {
    const seletor = z.string().uuid().parse(id).toLowerCase();
    const original = await buscarClientePorId(seletor, tx);
    const cliente = await buscarClienteCanonicoPorId(seletor, tx);
    if (!original || !cliente || original.empresaId !== empresaId || cliente.empresaId !== empresaId || cliente.id !== seletor) return null;
    const aniversariantes = (await listarAniversariantesDoCliente(cliente.id, {}, tx)).filter(a => a.ativo);
    return {
        nome: cliente.nomeCompleto,
        ativo: cliente.status === 'ATIVO',
        camposFaltantes: camposFaltantesParaContrato(cliente).map(c => c.label),
        aniversariantes: aniversariantes.map(a => ({ id: a.id, nome: a.nome })),
    };
}

/** Escopo comprovado (empresa, usuário, cliente) para leituras/vínculos de uma preparação externa (ex.: Kidmais). */
export type EscopoPreparacao = { empresaId: string; usuarioId: string; clienteId: string };
/** `reutilizado`: a mesma intenção (F3a-1) já tinha criado este fechamento; nada foi gravado agora. */
export type ResultadoFechamentoAdministrativo = { fechamentoId: string; status: string; clienteId: string; reutilizado?: true };
/**
 * Preparação externa vinculada ao envio OFICIAL: `validar` antes da criação e `concluir` depois, na mesma transação
 * (qualquer falha desfaz tudo). `repetido` ⇒ a preparação já virou este Fechamento: devolve-o, sem criar outro.
 */
export type VinculoPreparacaoFechamento = {
    validar(tx: DbExecutor, ctx: EscopoPreparacao & { input: { pacote: string; convidadosPagantes: number; dataFesta: string; horarioBase: string; configuracaoId?: string } }): Promise<{ repetido: ResultadoFechamentoAdministrativo | null }>;
    concluir(tx: DbExecutor, resultado: ResultadoFechamentoAdministrativo): Promise<void>;
};

export async function obterContextoFechamentoAdministrativo<P = never>(id: string, contexto: Contexto, preparacao?: (tx: DbExecutor, escopo: EscopoPreparacao) => Promise<P>) {
    return withTransaction(async tx => {
        const sessao = await consultarSessao(contexto.token, tx);
        return executarNoTenant(tx, sessao, contexto.empresaSolicitada, async (t, tenant) => {
            exigirPapelFechamento(papelNestaEmpresa(sessao, tenant));
            const base: Awaited<ReturnType<typeof carregarCliente>> & { preparacao?: P } = await carregarCliente(id, tenant.empresaComprovada, t, false);
            // Só LEITURA da preparação, no mesmo Tenant Context: abrir a revisão nunca grava nada.
            if (preparacao) base.preparacao = await preparacao(t, { empresaId: tenant.empresaComprovada, usuarioId: sessao.usuario_id, clienteId: base.cliente.id });
            return base;
        });
    });
}

export async function criarFechamentoAdministrativo(id: string, raw: unknown, contexto: Contexto, vinculo?: VinculoPreparacaoFechamento) {
    return withTransaction(async tx => {
        const sessao = await consultarSessao(contexto.token, tx, true);
        return executarNoTenant(tx, sessao, contexto.empresaSolicitada, (t, tenant) => {
            exigirPapelFechamento(papelNestaEmpresa(sessao, tenant));
            return criarNoTenant(id, raw, contexto, sessao, tenant.empresaComprovada, t, vinculo);
        });
    });
}

async function criarNoTenant(id: string, raw: unknown, contexto: Contexto, sessao: SessaoAdmin, empresaId: string, tx: DbExecutor, vinculo?: VinculoPreparacaoFechamento): Promise<ResultadoFechamentoAdministrativo> {
        const input = fechamentoAdministrativoSchema.parse(raw);
        // Liberar agenda com mais de um salão (rev. 3): empresa (FOR UPDATE do tenant) → configuração → resto como hoje.
        await travarConfiguracaoAgenda(tx, empresaId, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
        const { cliente: comprovado } = await comprovarCliente(id, empresaId, tx, true);
        // F3a-1: com o cliente travado e comprovado, a mesma intenção (chave da tela) já criada devolve o fechamento, antes
        // das exigências de criação (ativo, cadastro, modelo, horário, preço). Só no envio direto do painel; a preparação
        // Kidmais tem a dela.
        const intencao = input.chaveIntencao && !vinculo ? { chave: input.chaveIntencao.toLowerCase(), resumo: resumoDoPedido(input) } : null;
        if (intencao) {
            const repetido = await fechamentoDaIntencao(tx, empresaId, comprovado.id, sessao.usuario_id, intencao);
            if (repetido) return repetido;
        }
        const { cliente, aniversariantes, responsaveis } = await exigirClienteParaCriar(comprovado, tx);
        await exigirModeloCompativelNoFechamento(tx, cliente);
        // Preparação vinculada (Kidmais): conferida e travada AQUI; reenvio da mesma preparação devolve o já criado.
        if (vinculo) {
            const conferido = await vinculo.validar(tx, { empresaId, usuarioId: sessao.usuario_id, clienteId: cliente.id,
                input: { pacote: input.pacote, convidadosPagantes: input.convidadosPagantes, dataFesta: input.dataFesta, horarioBase: input.horarioBase ?? '', configuracaoId: input.configuracaoId } });
            if (conferido.repetido) return conferido.repetido;
        }
        // Evita alteração concorrente dos vínculos entre a conferência e a gravação.
        await tx.query('SELECT id FROM aniversariantes WHERE id=$1 FOR UPDATE', [input.aniversarianteId]);
        const atualizados = (await listarAniversariantesDoCliente(cliente.id, {}, tx));
        const aniversariante = atualizados.find(a => a.id === input.aniversarianteId && a.ativo && a.clienteId === cliente.id);
        if (!aniversariantes.some(a => a.id === input.aniversarianteId) || !aniversariante) {
            throw new FechamentoServiceError('ANIVERSARIANTE_INVALIDO', 'Selecione um aniversariante ativo deste cliente.', 409);
        }
        if (input.responsavelAdicionalId) {
            await tx.query('SELECT id FROM responsaveis_adicionais WHERE id=$1 FOR UPDATE', [input.responsavelAdicionalId]);
            const atuais = await listarResponsaveisDoCliente(cliente.id, {}, tx);
            if (!responsaveis.some(r => r.id === input.responsavelAdicionalId) || !atuais.some(r => r.id === input.responsavelAdicionalId && r.ativo && r.clienteId === cliente.id)) {
                throw new FechamentoServiceError('DADOS_INVALIDOS', 'Selecione um responsável ativo deste cliente.', 409);
            }
        }
        const { pacote, escopo, horario, valorProposto, adicionais } = await pedidoComercialDoPainel(input, empresaId, tx);
        const resultado = await criarFechamentoComercial({
            clienteId: cliente.id, aniversarianteId: aniversariante.id,
            responsavelAdicionalId: input.responsavelAdicionalId,
            origemFechamento: 'ATENDIMENTO_KIDMAIS', iniciadoPorUsuarioId: sessao.usuario_id, usuarioResponsavelId: sessao.usuario_id,
            dataEvento: input.dataFesta, horarioInicio: horario.candidato.inicio, horarioFim: horario.candidato.fim,
            configuracaoAgendaId: horario.periodo.configuracaoId, pacoteId: pacote.id,
            estabelecimentoId: escopo.estabelecimentoId,
            convidados: input.convidadosPagantes, valorProposto,
            adicionais: adicionais.itens,
            idadeAniversarianteEvento: input.idadeAniversariante === '' ? null : input.idadeAniversariante,
            temaFesta: input.temaFesta, alteracoesPacote: input.alteracoesPacote,
            observacoesCliente: input.observacoesCliente, observacoesEquipe: input.observacoesEquipe,
            formaPagamentoPretendida: FORMA_PAGAMENTO_BANCO[input.formaPagamento], condicaoPixPretendida: input.condicaoPixPretendida,
            buffetStatus: input.buffetDefinicao === 'agora' ? 'DEFINIDO' : 'PENDENTE',
            buffetSalgados: input.buffetSalgados, buffetBebidas: input.buffetBebidas, buffetDoces: input.buffetDoces,
            buffetBolo: input.buffetBolo, buffetOutros: input.buffetOutros, buffetLembrancinha: input.buffetLembrancinha,
            buffetEmpratado: input.buffetEmpratado, buffetBombom: input.buffetBombom,
            totalTabelaVistoCentavos: input.totalTabelaVistoCentavos,
            // F2b: o percentual da forma que a revisão mostrou; diferente da regra vigente = 409 REGRAS_PAGAMENTO_MUDARAM.
            descontoFormaPagamentoExibido: input.descontoFormaPagamentoExibido,
            somaDescontoDiaExibida: input.somaDescontoDiaExibida,
            valorFinalExibidoCentavos: input.valorFinalExibidoCentavos,
        }, tx);
        const evento = { clienteId: cliente.id, usuarioId: sessao.usuario_id,
            entidadeTipo: 'FECHAMENTO', entidadeId: resultado.fechamento.id, origem: 'ATENDIMENTO_KIDMAIS' };
        await registrarEventoHistorico({ ...evento, clienteOrigemId: cliente.id, tipoEvento: 'FECHAMENTO_CRIADO',
            detalhe: 'Fechamento criado pela equipe autenticada.', metadata: { requestId: contexto.requestId, aniversarianteId: aniversariante.id } }, tx);
        await registrarAuditoria({ ...evento, atorTipo: 'USUARIO', acao: 'FECHAMENTO_CRIADO', requestId: contexto.requestId,
            userAgent: contexto.userAgent, dadosDepois: { status: resultado.fechamento.status, aniversarianteId: aniversariante.id,
                ...(intencao ? { chaveIntencao: intencao.chave, resumoPedido: intencao.resumo } : {}) } }, tx);
        const saida = { fechamentoId: resultado.fechamento.id, status: resultado.fechamento.status, clienteId: cliente.id };
        if (vinculo) await vinculo.concluir(tx, saida);
        return saida;
}

/** JSON com chaves em ordem, sem `undefined`: o mesmo pedido dá sempre o mesmo texto. */
function serializacaoEstavel(valor: unknown): string {
    if (Array.isArray(valor)) return `[${valor.map(v => serializacaoEstavel(v === undefined ? null : v)).join(',')}]`;
    if (valor && typeof valor === 'object') {
        const pares = Object.keys(valor as Record<string, unknown>).sort()
            .filter(k => (valor as Record<string, unknown>)[k] !== undefined)
            .map(k => `${JSON.stringify(k)}:${serializacaoEstavel((valor as Record<string, unknown>)[k])}`);
        return `{${pares.join(',')}}`;
    }
    return JSON.stringify(valor) ?? 'null';
}

/**
 * Resumo (sha256) do pedido validado, sem o total visto, sem o percentual visto (F2b) e sem a própria chave: repetir depois de mudar a tabela é o
 * MESMO pedido (devolve o já criado); mudar qualquer campo do pedido é outro.
 */
export function resumoDoPedido(input: PedidoPainel): string {
    const pedido: Record<string, unknown> = { ...input };
    delete pedido.totalTabelaVistoCentavos;
    delete pedido.descontoFormaPagamentoExibido;
    delete pedido.somaDescontoDiaExibida;
    delete pedido.valorFinalExibidoCentavos;
    delete pedido.chaveIntencao;
    return createHash('sha256').update(serializacaoEstavel(pedido)).digest('hex');
}

/**
 * Fechamento já criado com esta intenção no cliente (auditoria FECHAMENTO_CRIADO). Mesmo autor e mesmo pedido ⇒ o
 * fechamento com o estado ATUAL e `reutilizado`, sem gravar nada; qualquer divergência ⇒ 409, nunca outro fechamento.
 */
async function fechamentoDaIntencao(tx: DbExecutor, empresaId: string, clienteId: string, usuarioId: string,
    intencao: { chave: string; resumo: string }): Promise<ResultadoFechamentoAdministrativo | null> {
    const { rows } = await tx.query<{ entidade_id: string | null; usuario_id: string | null; resumo: string | null }>(
        `SELECT entidade_id::text AS entidade_id, usuario_id::text AS usuario_id, dados_depois->>'resumoPedido' AS resumo
           FROM auditoria WHERE cliente_id=$1 AND acao='FECHAMENTO_CRIADO' AND dados_depois->>'chaveIntencao'=$2`,
        [clienteId, intencao.chave]);
    if (!rows.length) return null;
    const usada = () => new FechamentoServiceError('INTENCAO_JA_USADA', 'Esta confirmação já foi usada em outro pedido.', 409);
    const [linha] = rows;
    if (rows.length > 1 || !linha.entidade_id || linha.usuario_id !== usuarioId || linha.resumo !== intencao.resumo) throw usada();
    const atual = await tx.query<{ status: string }>(
        'SELECT status FROM fechamentos WHERE id=$1 AND empresa_id=$2::uuid AND cliente_id=$3', [linha.entidade_id, empresaId, clienteId]);
    if (!atual.rows[0]) throw usada();
    return { fechamentoId: linha.entidade_id, status: atual.rows[0].status, clienteId, reutilizado: true };
}

type PedidoPainel = ReturnType<typeof fechamentoAdministrativoSchema.parse>;

/** Pacote (empresa comprovada), convidados e unidade: as mesmas conferências na criação e na prévia. */
async function pacoteDoPainel(input: PedidoPainel, empresaId: string, tx: DbExecutor) {
    // Dona da agenda pública: os sete ids V1 com as regras da Kidmais (Pizza Party sob consulta, Compacta com 40), como
    // antes, e os pacotes extras dela (P_…) como os de qualquer empresa. Demais empresas: o código do pacote delas
    // (POCKET, P_…), com só o mínimo e o máximo cadastrados.
    const dona = await ehDonaDaConfigLegada(tx, empresaId);
    const codigoPacote = codigoDoPacoteDoPainel(input.pacote, dona);
    if (!codigoPacote) throw new FechamentoServiceError('PACOTE_FORA_ESCOPO_V1', 'Pacote fora do escopo V1.', 409);
    if (dona && input.pacote === 'pizza_party_scienza') throw new FechamentoServiceError('DADOS_INVALIDOS', 'O Pizza Party está sob consulta. Confirme com a equipe antes de continuar.', 409);
    // Pacote da empresa COMPROVADA (Tenant Context), nunca do catálogo público sem tenant (que continua recusado).
    const pacote = await buscarPacoteVigenteDaEmpresaPorCodigo(empresaId, codigoPacote, tx);
    if (!pacote) throw new FechamentoServiceError('DADOS_INVALIDOS', 'Pacote não disponível.', 404);
    const erroConvidados = pacoteComRegrasKidmais(input.pacote, dona)
        ? erroConvidadosFechamento(input.convidadosPagantes, {
            id: input.pacote, nome: pacote.nome, minPagantes: pacote.convidadosMinimos ?? 1, maxPagantes: pacote.convidadosMaximos ?? 150,
        })
        : erroConvidadosEmpresa(input.convidadosPagantes, {
            nome: pacote.nome, minPagantes: pacote.convidadosMinimos ?? 1, maxPagantes: pacote.convidadosMaximos ?? 150,
            limiteCadastrado: pacote.convidadosMaximos !== null,
        });
    if (erroConvidados) throw new FechamentoServiceError('DADOS_INVALIDOS', erroConvidados);
    // Recurso de agenda (062): unidade da empresa comprovada; com mais de uma, a escolha é obrigatória.
    const escopo = await escopoDaEmpresa(tx, empresaId, input.estabelecimentoId, { exigirUnidade: true });
    const valorProposto = moedaParaNumeroServidor(input.valorCombinado);
    if (valorProposto === null) throw new FechamentoServiceError('VALOR_PROPOSTO_INVALIDO', 'Informe um valor combinado válido.');
    const adicionais = traduzirAdicionais(input.adicionaisSelecionados, input.adicionaisQuantidades, input.adicionaisEscolhas);
    if (!adicionais.ok) throw new FechamentoServiceError('DADOS_INVALIDOS', adicionais.erro, 409);
    return { codigoPacote, pacote, escopo, valorProposto, adicionais };
}

/**
 * Horário escolhido: a MESMA revalidação da criação (agenda da empresa comprovada, combinados incluídos), com os convidados
 * pagantes — como o fluxo público: com capacidade por salão, um horário cujo único salão livre não comporta o pedido é
 * SEM_SALAO_PARA_CONVIDADOS (409) antes de gravar, em vez de um fechamento que só falharia na emissão do contrato.
 */
function horarioDoPainel(input: PedidoPainel, codigoPacote: string, escopo: Awaited<ReturnType<typeof escopoDaEmpresa>>, tx: DbExecutor) {
    return revalidarHorarioSelecionado({ data: input.dataFesta,
        ...periodoDoPedido(input), pacoteCodigo: codigoPacote,
        inicio: input.horarioInicio, fim: input.horarioFim, ajusteMinutos: Number(input.ajusteHorario), incluirCombinados: true,
        convidados: input.convidadosPagantes }, tx, escopo);
}

async function pedidoComercialDoPainel(input: PedidoPainel, empresaId: string, tx: DbExecutor) {
    const base = await pacoteDoPainel(input, empresaId, tx);
    return { ...base, horario: await horarioDoPainel(input, base.codigoPacote, base.escopo, tx) };
}

export type PreviaFechamentoAdministrativo = {
    horario: { situacao: 'LIVRE' | 'OCUPADO'; mensagem: string | null };
    /** Conta de tabela (centavos); null quando o horário não está livre (a criação seria recusada). */
    conta: ContaTabela | null;
    valorPropostoCentavos: number | null;
    /** Valor combinado − total de tabela, em centavos (negativo = abaixo da tabela). */
    diferencaCentavos: number | null;
    revisaoComercial: 'DISPENSADA' | 'EXIGIDA' | null;
    motivosRevisao: MotivoRevisao[];
    /** F2b: desconto da forma de pagamento e valor do contrato (centavos); null quando o horário não está livre. */
    pagamento: PagamentoDaPrevia | null;
};

/** Recusas de horário que a revisão mostra como "ocupado"; o resto (agenda sem configuração, pacote inválido...) é erro. */
const HORARIO_INDISPONIVEL = new Set(['HORARIO_NAO_DISPONIVEL', 'SEM_SALAO_PARA_CONVIDADOS']);

/**
 * Prévia da revisão do painel, SÓ LEITURA: mesma sessão, papel e empresa comprovada da criação; mesmas conferências de
 * pacote, unidade e horário; o mesmo cálculo de tabela (`calcularResumoDoFechamento`) e a mesma regra de revisão.
 * Prova de tenant SÓ PARA LEITURA (executarNoTenantLeitura): nenhum FOR UPDATE/SHARE em usuário, empresa ou membership, então
 * abrir a revisão não faz uma criação da mesma empresa esperar. Não trava agenda, não grava fechamento, histórico nem auditoria.
 * Tudo numa transação REPEATABLE READ READ ONLY aberta ANTES de consultar a sessão (withTransacaoLeitura): sessão, tenant,
 * pacote, agenda e preços saem do mesmo instantâneo (uma troca de empresa confirmada no meio não mistura A com dados lidos
 * depois), e o banco recusa qualquer escrita ou trava neste caminho (25006).
 * A única escrita da rota é a da autenticação (exigirApiAdminCrmDisponivel: ultima_atividade_em da sessão, em outra conexão).
 */
export async function previaFechamentoAdministrativo(id: string, raw: unknown, contexto: Contexto): Promise<PreviaFechamentoAdministrativo> {
    return withTransacaoLeitura(async tx => {
        const sessao = await consultarSessao(contexto.token, tx);
        return executarNoTenantLeitura(tx, sessao, contexto.empresaSolicitada, async (t, tenant) => {
            exigirPapelFechamento(papelNestaEmpresa(sessao, tenant));
            const input = fechamentoAdministrativoSchema.parse(raw);
            await carregarCliente(id, tenant.empresaComprovada, t, false);
            const { codigoPacote, pacote, escopo, valorProposto, adicionais } = await pacoteDoPainel(input, tenant.empresaComprovada, t);
            let horario: Awaited<ReturnType<typeof horarioDoPainel>>;
            try { horario = await horarioDoPainel(input, codigoPacote, escopo, t); }
            catch (erro) {
                if (!isAvailabilityServiceError(erro) || !HORARIO_INDISPONIVEL.has(erro.code)) throw erro;
                return { horario: { situacao: 'OCUPADO', mensagem: erro.message }, conta: null, valorPropostoCentavos: null, diferencaCentavos: null, revisaoComercial: null, motivosRevisao: [], pagamento: null };
            }
            const resumo = await calcularResumoDoFechamento({ dataEvento: input.dataFesta, configuracaoAgendaId: horario.periodo.configuracaoId,
                pacoteId: pacote.id, convidados: input.convidadosPagantes, adicionais: adicionais.itens }, t);
            const conta = contaDeTabela(resumo);
            const valorTabela = conta.totalTabelaCentavos / 100;
            // Mesma normalização e mesma regra da criação (origem do painel = ATENDIMENTO_KIDMAIS).
            const gravado = valorParaGravar('ATENDIMENTO_KIDMAIS', valorTabela, valorProposto);
            const forma = FORMA_PAGAMENTO_BANCO[input.formaPagamento];
            const revisao = revisaoComercial(valorTabela, gravado, forma);
            const propostoCentavos = Math.round(gravado * 100);
            // F2b: mesma regra (empresa do pacote) e mesma conta do contrato, sobre o valor que será gravado.
            const pagamento = pagamentoDaPrevia(gravado, forma, await lerRegrasPagamento(t, resumo.pacote.pacote.empresaId ?? null),
                { valorPacoteBase: conta.valorBaseCentavos / 100, valorDescontoPacote: conta.descontoCentavos / 100, valorAdicionais: conta.adicionaisCentavos / 100 });
            return { horario: { situacao: 'LIVRE', mensagem: null }, conta, valorPropostoCentavos: propostoCentavos,
                diferencaCentavos: propostoCentavos - conta.totalTabelaCentavos, revisaoComercial: revisao.exigida ? 'EXIGIDA' : 'DISPENSADA', motivosRevisao: revisao.motivos, pagamento };
        });
    });
}
