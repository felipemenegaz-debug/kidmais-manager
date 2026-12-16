import { marcaDaEmpresa, type MarcaContrato } from '../marca-contrato';
import { buscarRevisaoDaVersao, listarItensRevisao, salvarOperacaoPreparada } from '../../fechamentos/repositories/revisao.repository';
import { recusarComercialPreparacao, iniciarPreparacao, snapshotPreparacao, editarPreparacao, aprovarPreparacao, revalidarAgendaRevisao, congelarPreparacao, cancelarPreparacao } from '../../fechamentos/services/revisao-operacional.service';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DbExecutor } from '../../db/contracts';
import { db, withTransaction } from '../../db/postgres';
import { consultarSessao, authError, type SessaoAdmin } from '../../autenticacao/service';
import { registrarAuditoria, registrarEventoHistorico } from '../../clientes/repositories';
import { buscarVersaoPorId, criarContratoVersao, type ContratoVersaoRecord } from '../repositories';
import { hashSnapshotContrato } from './snapshot-core';
import { ContratoServiceError } from './errors';
import { renderizarContratoOficial, gerarPdfContratoOficial, gerarPdfDocumentoContrato } from '../documento';
import { guardarDocumento, lerDocumento } from '../storage/postgres';
import { lerBaseDocumentoContrato } from '../documento/base-documento';
import { diaEHoraBrasilia } from '../documento/datas-brasilia';
import { fonteDoDocumentoContrato, MENSAGEM_SEM_MODELO_EMPRESA, MENSAGEM_SEM_TEMPLATE_OFICIAL } from '../documento/fonte';
import { renderizarModeloEmpresa } from '../modelo-empresa/renderizar';
import { MENSAGEM_MODELO_INCOMPATIVEL_PJ, trechosIncompativeisPj } from '../modelo-empresa/compatibilidade-pj';
import { edicaoFestaSchema } from '../../fechamentos/services/edicao-administrativa-schema';
import { editarFechamentoAdministrativo } from '../../fechamentos/services/edicao-administrativa.service';
import { buscarFechamentoPorIdParaAtualizacao, buscarFechamentoPorId, empresaDoFechamentoSemTrava } from '../../fechamentos/repositories';
import { provarTenant } from '../../saas/provar-tenant';
import { carregarSnapshot, salaoDaEmissao } from './contrato.service';
import { destinoDifereDoDocumento } from './salao-contrato';
import { trocaConfere } from '../../agenda/troca-salao';
import { atualizarClienteInterno } from '../../clientes/services';
import { buscarClientePorId, buscarAniversariantePorId } from '../../clientes/repositories';
import { atualizarAniversarianteInterno } from '../../clientes/services/aniversariante.service';
import { diferencasContratuais } from './alteracoes';
import { ORIENTACAO_SEM_ORIGEM, origemDaRetomada } from '../versao-referencia';
import { destinoDoSnapshotDisponivel,hashDaBaseDoFechamento, exigirVersaoEditavel, fonteDaRevisaoInicial, prepararEdicaoInicial, type RevisaoInicial } from './revisao-inicial';
import { travarConfiguracaoAgenda } from '../../agenda/trava-configuracao';
import { perdaSchema } from '../../oportunidades/modelo';
import { encerrarGarantia } from '../../pre-reserva/destinacao.ts';
import { gravarPerda } from '../../oportunidades/perda';
import { MENSAGEM_CHAVE_JA_USADA, chaveDeAssinaturaJaUsada, repeticaoDaAssinatura } from '../assinatura-repeticao';
import { concluirReservaDaLiberacao, planejarReservaDaLiberacao, renovarReservaNoTx, reservarHorarioNoTx, type VersaoDaReserva } from '../reservas/liberacao';
import { preTravasDaReserva, type ContextoReserva } from '../reservas/pre-travas';
import { encerrarReservaPorCancelamento, encerrarReservaPorDescarte, soltarReservaPeloOperador } from '../reservas/encerrar';
import { MENSAGENS_RESERVA } from '../reservas/classificar';
const uuid=z.string().uuid().transform(value=>value.toLowerCase());
const perdaInformada=z.object({motivo:z.enum(['Preço','Data ocupada','Fechou com outro buffet','Desistiu da festa','Parou de responder','Outro']),observacao:z.string().trim().max(1000).optional()}).strict();
export const acaoContratoSchema = z.discriminatedUnion('acao', [
    edicaoFestaSchema,
    z.object({acao:z.literal('recusar_comercial'),revisao:z.number().int().positive(),motivo:z.string().trim().min(3).max(500),chaveDecisao:uuid}).strict(),
    // S-E restante ("Desistir da troca", P1-3): esperado = o que o card leu; cancela só a troca observada (comparação atômica).
    // F1a: esperadoEdicao = versão, revisão e estado da edição e ponteiro da preparação vistos pela tela (descarte da V2+ sem revisão operacional).
    z.object({ acao: z.literal('cancelar_revisao'), revisao: z.number().int().positive(), motivo: z.string().trim().min(3).max(500),
        esperado: z.object({ revisaoId: uuid, revisaoOperacional: z.number().int().positive(), estado: z.enum(['EM_ELABORACAO', 'CONGELADA']), salaoDestinoId: uuid }).strict().optional(),
        esperadoEdicao: z.object({ versaoId: uuid, revisao: z.number().int().positive(), estado: z.enum(['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE']), versaoEmPreparacaoId: uuid.nullable() }).strict().optional() }).strict(),
    z.object({ acao: z.literal('cancelar_contratacao'), motivo: z.string().trim().min(3).max(500), perda: perdaInformada.optional() }).strict(),
    z.object({ acao: z.literal('revalidar_destino'), revisao: z.number().int().positive() }).strict(),
    z.object({ acao: z.literal('salvar'), revisao: z.number().int().positive(), observacoesDocumentais: z.string().trim().max(2000) }).strict(),
    z.object({ acao: z.literal('gerar_pdf'), revisao: z.number().int().positive(), novo: z.literal(true).optional() }).strict(),
    z.object({ acao: z.literal('revisar'), revisao: z.number().int().positive(), documentoId: uuid }).strict(),
    z.object({ acao: z.literal('assinar'), revisao: z.number().int().positive(), documentoId: uuid, chaveIdempotencia: uuid }).strict(),
    z.object({ acao: z.literal('liberar'), revisao: z.number().int().positive() }).strict(),
    // F3b: assinar pelo buffet e liberar para o cliente no mesmo pedido (mesma transação); vale como "assinar" e como "liberar".
    z.object({ acao: z.literal('assinar_e_liberar'), revisao: z.number().int().positive(), documentoId: uuid, chaveIdempotencia: uuid }).strict(),
    z.object({ acao: z.literal('nova_versao'), tipo: z.enum(['NOVA_VERSAO', 'RETIFICACAO', 'ADITIVO']), motivo: z.string().trim().min(3).max(500), chaveCriacao: uuid.optional() }).strict(),
    z.object({ acao: z.literal('substituir_preparacao'), motivo: z.string().trim().min(3).max(500), chaveCriacao: uuid }).strict(),
    // F4b: reserva do horário vista na tela (linha aberta e a versão dela); "Reservar horário" com a última linha do histórico
    // vista (null = nunca houve) e chave UUID por clique (P3 do Astra: formato fechado).
    z.object({ acao: z.literal('renovar_reserva'), reservaId: uuid, versaoId: uuid }).strict(),
    z.object({ acao: z.literal('soltar_reserva'), reservaId: uuid, versaoId: uuid }).strict(),
    z.object({ acao: z.literal('reservar_horario'), ultimaReservaId: uuid.nullable(), chaveIdempotencia: uuid }).strict(),
]);
/** F1a: ações pelo contrato quando não há versão utilizável; esperado = o que a tela viu (última versão e estado "sem versão"). */
const esperadoSemVersao = z.object({ ultimaVersaoId: uuid, semVersaoUtilizavel: z.literal(true) }).strict();
export const acaoContratoPorContratoSchema = z.discriminatedUnion('acao', [
    z.object({ acao: z.literal('retomar_contratacao'), motivo: z.string().trim().min(3).max(500), chaveCriacao: uuid, esperado: esperadoSemVersao }).strict(),
    z.object({ acao: z.literal('cancelar_contratacao'), motivo: z.string().trim().min(3).max(500), perda: perdaInformada.optional(), esperado: esperadoSemVersao }).strict(),
]);
export type Edicao = {
    contrato_versao_id: string;
    contrato_id: string;
    origem_versao_id: string | null;
    tipo: string;
    estado: string;
    revisao: number;
    documento_revisado_id: string | null;
    revisao_comercial_aprovada: number | null;
    dados_fonte: {
        schemaVersao: 1;
        observacoesDocumentais?: string;
        revisaoInicial?: RevisaoInicial;
    };
};
/** F3a-2: "Gerar PDF de novo" depois de "Confirmar revisão do PDF". */
/** F3a-2 (Astra r4): só o PDF mais recente da revisão pode ser conferido; a tela que mostrava o anterior é relida. */
export const MENSAGEM_PDF_SUBSTITUIDO = 'Há um PDF mais novo desta revisão. A tela foi atualizada: abra o PDF novo e confirme a revisão dele.';
export const MENSAGEM_PDF_JA_CONFERIDO = 'A revisão deste PDF já foi confirmada. Para gerar outro PDF, salve uma nova revisão do contrato.';
/** PDF mais recente (o que a tela mostra) da versão, revisão e snapshot. */
async function ultimoPdfDaRevisao(tx: DbExecutor, versaoId: string, revisao: number, snapshotHash: string) {
    return (await tx.query<{ id: string }>(`SELECT id FROM contrato_documentos WHERE contrato_versao_id=$1 AND categoria='CONTRATO' AND revisao=$2 AND snapshot_hash=$3
 ORDER BY criado_em DESC, id DESC LIMIT 1`, [versaoId, revisao, snapshotHash])).rows[0];
}
export function conflito(message: string): never { throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES', message, 409); }

/**
 * S-E restante ("Desistir da troca", P1-3): com esperado, a troca precisa ser a que o card leu (trocaConfere, com a revisão
 * já travada); qualquer divergência é 409 sem cancelar. O contador da edição (input.revisao) sozinho não detecta a troca
 * com hash v1 nem o congelamento.
 */
const MUDOU_DESDE_A_TELA = 'A revisão mudou desde que você abriu a tela. Confira o salão da festa de novo antes de desistir.';
/** F1a: descarte da V2+ sem revisão operacional com a edição ou o ponteiro diferentes do que a tela viu. */
const VERSAO_MUDOU_DESDE_A_TELA = 'Esta versão mudou desde que você abriu a tela. Atualize a tela antes de descartar.';
/** F1a: a contratação sem versão utilizável ganhou versão ou preparação (ou mudou de estado) depois da leitura da tela. */
const CONTRATACAO_MUDOU = 'A contratação mudou desde que você abriu a tela. Atualize a tela antes de continuar.';
/** F1a (decisão de Felipe, 02/12): retomada recusada quando o fechamento mudou depois do descarte da proposta. */
export const BASE_DO_FECHAMENTO_MUDOU = 'O fechamento mudou depois que a versão foi descartada. Não dá para retomar com os dados antigos. Cancele esta contratação e faça um novo fechamento para este cliente.';
/** F1a (P2-b do Astra r1): contrato antigo sem registro do fluxo de assinatura; a retomada e o cancelamento pelo contrato não o criam. */
export const CONTRATACAO_SEM_FLUXO = 'Este contrato antigo não tem o registro do fluxo de assinatura. Retomar ou cancelar por aqui não é possível; peça ajuda ao suporte para conferir.';
/** P3 do Astra r1: os 409 de estado visto pela tela saem com código próprio (a tela pode atualizar sem ler a mensagem). */
const mudouDesdeATela = (message: string): never => { throw new ContratoServiceError('MUDOU_DESDE_A_TELA', message, 409); };
/** P3 do Astra r2: a contratação foi cancelada (em outra tela) depois da leitura desta. */
export const CONTRATACAO_CANCELADA = 'Esta contratação foi cancelada em outra tela. A tela foi atualizada: o histórico fica disponível só para consulta.';
const contratacaoMudou = (): never => { throw new ContratoServiceError('CONTRATACAO_MUDOU', CONTRATACAO_MUDOU, 409); };

/**
 * Contrato da versão no tenant comprovado, antes de qualquer lock de domínio: prova o tenant da
 * sessão (provarTenant, na transação), localiza versão/contrato por leitura simples e compara com
 * a empresa gravada do fechamento. A empresa nunca é lida do alvo nem do payload. Outra empresa,
 * legado sem empresa ou inexistente respondem igual — e nada do alvo fica travado.
 */
export async function contratoDoTenant(tx: DbExecutor, s: SessaoAdmin, versaoId: string | { contratoId: string }, empresaSolicitada?: string | null) {
    const tenant = await provarTenant(tx, s, empresaSolicitada);
    // F1a: ações pelo contrato (sem versão utilizável) localizam o contrato direto, com a mesma comparação de empresa.
    const contratoId = typeof versaoId === 'string' ? (await buscarVersaoPorId(versaoId, tx))?.contratoId : versaoId.contratoId;
    const contrato = contratoId ? (await tx.query<{ id: string; fechamento_id: string; status: string }>('SELECT id,fechamento_id,status FROM contratos WHERE id=$1', [contratoId])).rows[0] : undefined;
    const empresaFechamento = contrato ? await empresaDoFechamentoSemTrava(contrato.fechamento_id, tx) : undefined;
    if (!contrato || !empresaFechamento || empresaFechamento !== tenant.empresaComprovada) conflito('Versão não encontrada.');
    // 056: o tenant comprovado (membership e papel NESTA empresa) acompanha a autorização das ações.
    return { contrato, empresaAutorizada: tenant.empresaComprovada, tenant };
}
/** Leitura de versão no tenant comprovado (sem lock): outra empresa ou legado responde como inexistente. */
export async function versaoDoTenant(tx: DbExecutor, versaoId: string, empresaAutorizada: string) {
    const versao = await buscarVersaoPorId(versaoId, tx);
    const empresaId = versao ? await empresaDoFechamentoSemTrava(versao.snapshot.fechamento.id, tx) : undefined;
    if (!versao || !empresaId || empresaId !== empresaAutorizada) conflito('Versão não encontrada.');
    return { versao, empresaId };
}
export async function edicaoDaVersao(id: string, tx: DbExecutor = db()) { return (await tx.query<Edicao>('SELECT * FROM contrato_edicoes WHERE contrato_versao_id=$1', [id])).rows[0] ?? null; }
export async function iniciarEdicao(tx: DbExecutor, v: ContratoVersaoRecord, usuarioId: string, origem: string | null = null, tipo = 'INICIAL') {
    const active = (await tx.query('SELECT id FROM usuarios_administrativos WHERE id=$1 AND ativo', [usuarioId])).rows[0];
    if (!active)
        throw authError();
    const source = v.snapshot as ContratoVersaoRecord['snapshot'] & { documental?: { observacoes?: string } };
    const observacoesDocumentais = source.documental?.observacoes ?? '';
    await tx.query(`INSERT INTO contrato_edicoes(contrato_versao_id,contrato_id,origem_versao_id,tipo,estado,dados_fonte,alteracoes,criado_por_usuario_id,atualizado_por_usuario_id)
 VALUES($1,$2,$3,$4,'EM_ELABORACAO',$5,'{}',$6,$6)`, [v.id, v.contratoId, origem, tipo, { schemaVersao: 1, observacoesDocumentais }, usuarioId]);
    await tx.query(`INSERT INTO contrato_fluxos(contrato_id,versao_em_preparacao_id,versao_vigente_id) VALUES($1,$2,$3)
 ON CONFLICT(contrato_id) DO UPDATE SET versao_em_preparacao_id=EXCLUDED.versao_em_preparacao_id`, [v.contratoId, v.id, origem]);
}
async function evento(tx: DbExecutor, v: ContratoVersaoRecord, s: SessaoAdmin, acao: string, detail: Record<string, unknown> = {}) {
    await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: s.usuario_id, acao, entidadeTipo: 'CONTRATO_VERSAO', entidadeId: v.id, clienteId: v.snapshot.contratante.clienteId, origem: 'CONTRATO_ADMIN', dadosDepois: detail }, tx);
    await registrarEventoHistorico({ clienteId: v.snapshot.contratante.clienteId, tipoEvento: acao, origem: 'CONTRATO_ADMIN', entidadeTipo: 'CONTRATO_VERSAO', entidadeId: v.id, usuarioId: s.usuario_id, metadata: detail }, tx);
}
type ContextoAcao = { requestId: string; ip: string | null; userAgent: string | null };
type Fluxo = { versao_vigente_id: string | null; versao_em_preparacao_id: string | null };
/**
 * F1a: ordem comum de travas das ações por versão e por contrato, depois da sessão e do tenant (contratoDoTenant):
 * configuração da agenda → fechamento (no tenant) → contrato (mesmo fechamento) → fluxo.
 */
async function travarContratacao(tx: DbExecutor, c: { id: string; fechamento_id: string }, empresaAutorizada: string) {
    // Liberar agenda com mais de um salão (rev. 3): empresa → configuração da agenda → resto como hoje.
    await travarConfiguracaoAgenda(tx, empresaAutorizada, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    // Primeiro lock já no escopo do tenant: revalida a empresa do fechamento atomicamente.
    const fechamentoTravado = (await tx.query('SELECT id FROM fechamentos WHERE id=$1 AND empresa_id=$2::uuid FOR UPDATE', [c.fechamento_id, empresaAutorizada])).rows[0];
    if (!fechamentoTravado) conflito('Versão não encontrada.');
    const travado = (await tx.query<{ fechamento_id: string }>('SELECT id,fechamento_id FROM contratos WHERE id=$1 FOR UPDATE', [c.id])).rows[0];
    if (travado && travado.fechamento_id !== c.fechamento_id) conflito('Versão não encontrada.');
    return (await tx.query<Fluxo>('SELECT * FROM contrato_fluxos WHERE contrato_id=$1 FOR UPDATE', [c.id])).rows[0] as Fluxo | undefined;
}
/** Cancelamento da contratação antes da formalização; o mesmo corpo pela versão e pelo contrato (sem versão utilizável). */
async function cancelarContratacaoInicial(tx: DbExecutor, a: { c: { id: string; fechamento_id: string }; f: Fluxo | undefined; v: ContratoVersaoRecord; s: SessaoAdmin;
    tenant: { membershipId: string; empresaComprovada: string }; empresaAutorizada: string; statusAtual: string; rc: ContextoAcao & { usuarioId: string };
    context: ContextoAcao; motivo: string; perda: unknown }) {
    const { c, f, v, s, tenant, empresaAutorizada, statusAtual, rc, context } = a;
    // P2 do Astra r3: legado sem contrato_fluxos e sem versão utilizável é recusado pelas duas entradas (versão e contrato);
    // legado sem fluxo com versão ATIVA ou ASSINADA segue cancelável pela versão, como antes.
    if(!f&&!(await tx.query("SELECT 1 FROM contrato_versoes WHERE contrato_id=$1 AND status IN ('ATIVA','ASSINADA') LIMIT 1",[c.id])).rows.length)
        throw new ContratoServiceError('CONTRATACAO_SEM_FLUXO',CONTRATACAO_SEM_FLUXO,409);
    // P2-d do Astra r1: o cliente da perda e do evento vem do snapshot; pelo contrato também só com o hash preservado.
    if (hashSnapshotContrato(v.snapshot) !== v.snapshotHash)
        conflito('O snapshot da versão não corresponde ao hash preservado.');
    if(statusAtual!=='AGUARDANDO_ASSINATURA'||f?.versao_vigente_id)
        conflito('Esta contratação já foi assinada pelas duas partes. Use o fluxo de cancelamento da Festa.');
    // Motivo da perda (Funil) só depois da recusa do contrato assinado: quem está no fluxo errado recebe a orientação certa.
    const perda=perdaSchema.parse(a.perda);
    if(!(await tx.query("SELECT 1 FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2 AND capacidade='FESTA_CORRIGIR' AND revogado_em IS NULL",[tenant.membershipId,tenant.empresaComprovada])).rows.length)
        throw authError('Somente a Gestão pode cancelar a contratação.',403);
    if((await tx.query("SELECT 1 FROM contrato_assinaturas WHERE contrato_versao_id IN (SELECT id FROM contrato_versoes WHERE contrato_id=$1) AND parte='CLIENTE' LIMIT 1",[c.id])).rows.length)
        conflito('Já existe assinatura do cliente. Confira a contratação antes de cancelar.');
    if((await tx.query('SELECT 1 FROM festas WHERE contrato_id=$1 LIMIT 1',[c.id])).rows.length ||
        (await tx.query('SELECT 1 FROM pagamentos p JOIN contrato_versoes cv ON cv.id=p.contrato_versao_id WHERE cv.contrato_id=$1 LIMIT 1',[c.id])).rows.length)
        conflito('Há Festa ou plano financeiro associado. Use o fluxo de cancelamento da Festa.');
    const aberta=f?.versao_em_preparacao_id ? await buscarRevisaoDaVersao(f.versao_em_preparacao_id,tx,true):null;
    if(aberta && ['EM_ELABORACAO','CONGELADA'].includes(aberta.estado))await cancelarPreparacao(tx,aberta,rc,a.motivo);
    await tx.query("UPDATE contratos SET status='CANCELADO',cancelado_em=clock_timestamp() WHERE id=$1",[c.id]);
    await tx.query("UPDATE fechamentos SET status='CANCELADO' WHERE id=$1",[c.fechamento_id]);
    await encerrarGarantia(tx, empresaAutorizada, c.fechamento_id, 'RECUSA');
    // F4a (21.32.7): toda reserva aberta do contrato sai como SOLTA_CANCELAMENTO, na mesma transação; sem trava de data.
    await encerrarReservaPorCancelamento(tx, c.id, s.usuario_id);
    await gravarPerda(tx,empresaAutorizada,s.usuario_id,{tipo:'FECHAMENTO',id:c.fechamento_id},v.snapshot.contratante.clienteId,perda);
    await evento(tx,v,s,'CONTRATO_CANCELADO_ANTES_DA_FORMALIZACAO',{contratoId:c.id,motivo:a.motivo,...context});
    return {cancelada:true};
}
export async function fontesEdicao(fechamentoId:string,tx:DbExecutor=db()) {
    const fechamento=await buscarFechamentoPorId(fechamentoId,tx);
    if(!fechamento) conflito('Fechamento não encontrado.');
    const cliente=fechamento.clienteId ? await buscarClientePorId(fechamento.clienteId,tx):null;
    const aniversariante=fechamento.aniversarianteId ? await buscarAniversariantePorId(fechamento.aniversarianteId,tx):null;
    const adicionais=(await tx.query<{codigo:string;quantidade:number}>(`SELECT a.codigo,fa.quantidade::float AS quantidade FROM fechamento_adicionais fa JOIN adicionais a ON a.id=fa.adicional_id WHERE fa.fechamento_id=$1 ORDER BY a.codigo`,[fechamentoId])).rows;
    return {fechamento,cliente,aniversariante,adicionais,fonteHash:hashSnapshotContrato({fechamento,cliente,aniversariante,adicionais})};
}
async function salvarElaboracao(tx:DbExecutor,v:ContratoVersaoRecord,e:Edicao,s:SessaoAdmin,snapshot:ContratoVersaoRecord['snapshot'],revisaoInicial?:RevisaoInicial) {
    if(hashSnapshotContrato(snapshot)===v.snapshotHash)return {revisao:e.revisao,reutilizado:true};
    const origem=e.origem_versao_id ? await buscarVersaoPorId(e.origem_versao_id,tx):null;
    const alteracoes=diferencasContratuais(origem?.snapshot ?? v.snapshot,snapshot);
    await tx.query('UPDATE contrato_versoes SET snapshot=$2,snapshot_hash=$3 WHERE id=$1',[v.id,snapshot,hashSnapshotContrato(snapshot)]);
    const documental=snapshot as typeof snapshot & {documental?:{observacoes:string}};
    await tx.query(`UPDATE contrato_edicoes SET revisao=revisao+1,dados_fonte=$2,alteracoes=$3,documento_revisado_id=NULL,revisado_por_usuario_id=NULL,revisado_em=NULL,revisao_comercial_aprovada=NULL,aprovado_comercial_por_usuario_id=NULL,aprovado_comercial_em=NULL,atualizado_por_usuario_id=$4 WHERE contrato_versao_id=$1`,[v.id,{...e.dados_fonte,...(revisaoInicial?{revisaoInicial}:{}),observacoesDocumentais:documental.documental?.observacoes ?? ''},{campos:alteracoes},s.usuario_id]);
    await registrarAuditoria({atorTipo:'USUARIO',usuarioId:s.usuario_id,acao:'CONTRATO_EDICAO_SALVA',entidadeTipo:'CONTRATO_VERSAO',entidadeId:v.id,clienteId:v.snapshot.contratante.clienteId,origem:'CONTRATO_ADMIN',dadosAntes:{snapshot:v.snapshot,revisao:e.revisao},dadosDepois:{snapshot,revisao:e.revisao+1},justificativa:revisaoInicial?.motivo},tx);
    return {revisao:e.revisao+1};
}
export function comprovantePdf(input: {
    versao: ContratoVersaoRecord;
    parte: string;
    identidade: Record<string, unknown>;
    instante: string;
    pdfHash: string;
    metodo: string;
    marca: MarcaContrato;
}) {
    return gerarPdfDocumentoContrato({ cabecalhoRotulo: 'COMPROVANTE DE ASSINATURA', templateVersao: 1, homologadoParaProducao: true, titulo: 'Comprovante de assinatura eletrônica', marca: input.marca, linhas: [
            { texto: 'Comprovante de assinatura eletrônica', estilo: 'titulo' },
            { texto: 'Dados da assinatura', estilo: 'secao' },
            ...[`Parte: ${input.parte === 'KIDMAIS' && !input.marca.kidmais ? 'BUFFET' : input.parte}`, `Versão: ${input.versao.numeroVersao} — ${input.versao.id}`, `Nome: ${input.identidade.nome ?? ''}`, `Data/hora: ${diaEHoraBrasilia(input.instante)} (horário de Brasília, UTC-03:00)`, `Método: ${input.metodo}`, `SHA-256 do documento: ${input.pdfHash}`, `SHA-256 do snapshot: ${input.versao.snapshotHash}`].map(texto => ({ texto, estilo: 'corpo' as const })),
            { texto: `Versão documental: ${input.versao.numeroVersao}`, estilo: 'rodape' },
        ] });
}
/**
 * Ação gerar_pdf: o PDF da revisão em preparação, no modelo da empresa ou no oficial da Kidmais. Exportada para o teste
 * com executor falso (plano UX achados Frente C, revisão do código R1); operarContrato a chama depois do tenant, dos locks
 * e das conferências de estado, como antes.
 */
export async function gerarDocumentoDaVersao(tx: DbExecutor, v: ContratoVersaoRecord, e: { revisao: number; dados_fonte: { observacoesDocumentais?: string | null } }, s: SessaoAdmin, empresaAutorizada: string, opcoes: { novo?: boolean } = {}) {
    // 072: empresa com modelo próprio publicado gera no padrão dela (sem a logo da Kidmais). Sem modelo, o texto
    // oficial (com CNPJ, endereço e regras da Kidmais) só vale para a própria Kidmais. Antes da 072, nada muda.
    // A decisão é a mesma função que a tela usa para avisar antes (fonteDoDocumentoContrato).
    const { modeloEmpresa, base } = await lerBaseDocumentoContrato(tx, empresaAutorizada);
    if (fonteDoDocumentoContrato({ ...base, pacoteCodigo: v.snapshot.evento.pacote.codigo }) === 'SEM_MODELO_EMPRESA')
        conflito(MENSAGEM_SEM_MODELO_EMPRESA);
    // R2-2: a versão PJ pode ter sido gerada antes de um modelo legado ser publicado; confere de novo no PDF.
    if (modeloEmpresa && v.snapshot.contratante.tipoPessoa === 'PJ') {
        const trechos = trechosIncompativeisPj(modeloEmpresa.conteudo);
        if (trechos.length) throw new ContratoServiceError('MODELO_INCOMPATIVEL_PJ', MENSAGEM_MODELO_INCOMPATIVEL_PJ, 409, { trechos });
    }
    // Um só instante: o dia impresso no contrato é o mesmo do criado_em do documento (now() da transação no INSERT).
    const geradoEm = new Date((await tx.query<{ t: string }>('SELECT now()::text AS t')).rows[0].t).toISOString();
    const rendered = modeloEmpresa
        ? renderizarModeloEmpresa(modeloEmpresa, { snapshot: v.snapshot, numeroVersao: v.numeroVersao, snapshotHash: v.snapshotHash, geradoEm })
        : renderizarContratoOficial({ snapshot: v.snapshot, numeroVersao: v.numeroVersao, snapshotHash: v.snapshotHash, geradoEm });
    if (!rendered)
        conflito(MENSAGEM_SEM_TEMPLATE_OFICIAL);
    // F3a-2: repetir sem pedir documento novo devolve o PDF já gerado da mesma versão, revisão e snapshot (a tela chama
    // sozinha depois de gerar ou salvar, e recarregar não duplica). `novo` ("Gerar PDF de novo") grava outro.
    // P2 do Astra r1: o reuso vem depois das mesmas recusas da geração (sem modelo, PJ incompatível, sem template oficial).
    if (!opcoes.novo) {
        const existente = await ultimoPdfDaRevisao(tx, v.id, e.revisao, v.snapshotHash);
        if (existente) return { documentoId: existente.id, reutilizado: true as const };
    }
    rendered.observacoes.push(e.dados_fonte.observacoesDocumentais ?? '');
    rendered.integridade.push('Assinaturas eletrônicas: a data e a hora de cada uma constam dos comprovantes desta versão e, depois da última assinatura, do registro das assinaturas.');
    if (modeloEmpresa) rendered.marca = await marcaDaEmpresa(tx, empresaAutorizada);
    const d = await guardarDocumento(tx, { versaoId: v.id, categoria: 'CONTRATO', revisao: e.revisao, snapshotHash: v.snapshotHash, templateCodigo: rendered.modeloCodigo, templateVersao: rendered.templateVersao, usuarioId: s.usuario_id, pdf: gerarPdfContratoOficial(rendered, { logo: !modeloEmpresa }) });
    await evento(tx, v, s, 'CONTRATO_DOCUMENTO_GERADO', { documentoId: d.id });
    return { documentoId: d.id };
}

type Tenant = Awaited<ReturnType<typeof provarTenant>>;
type Preparacao = NonNullable<Awaited<ReturnType<typeof buscarRevisaoDaVersao>>>;
type ContextoRevisao = Parameters<typeof revalidarAgendaRevisao>[2];

/**
 * F3b (13.2, ponto 4, passos 1 e 2): quem assina pela empresa. Vale para "assinar" e "assinar e liberar", inclusive na repetição.
 * Na ação composta, a chave já usada em OUTRA versão dá 409 antes de qualquer retorno por repetição (a regra é global por parte).
 */
async function exigirAssinantePelaEmpresa(tx: DbExecutor, s: SessaoAdmin, tenant: Tenant, chaveEmOutraVersao?: { versaoId: string; chave: string }) {
    // 056: representante NESTA empresa (papel da membership comprovada), não o papel global.
    if (tenant.papelAtual !== 'REPRESENTANTE_AUTORIZADO')
        throw authError('Somente representante autorizado pode assinar.', 403);
    // 057: assinar pela empresa é capability EMPRESARIAL da membership comprovada (CONTRATO_ASSINAR_EMPRESA),
    // nunca o papel global. O banco confere o mesmo no COMMIT (kidmais_057_pode_assinar_pela_empresa).
    const podeAssinar = await tx.query(
        "SELECT 1 FROM empresa_membership_capacidades WHERE membership_id=$1::uuid AND empresa_id=$2::uuid AND capacidade='CONTRATO_ASSINAR_EMPRESA' AND revogado_em IS NULL",
        [tenant.membershipId, tenant.empresaComprovada]);
    if (!podeAssinar.rows.length)
        throw authError('Esta conta não tem permissão para assinar contratos por esta empresa.', 403);
    // Antes da repetição: toda chamada exige senha recente, inclusive a que só devolve a assinatura existente.
    if (Date.now() - new Date(s.autenticado_em).getTime() > 300000)
        throw authError('Confirme sua senha novamente antes de assinar.', 403);
    // Só na ação composta (P2-3 do Astra r1): "assinar" mantém o comportamento anterior, em que a repetição da mesma
    // pessoa e documento devolve a assinatura existente e a chave gasta só é recusada na inserção.
    if (!chaveEmOutraVersao) return;
    const usada = (await tx.query<{ contrato_versao_id: string }>(
        "SELECT contrato_versao_id FROM contrato_assinaturas WHERE parte='KIDMAIS' AND chave_idempotencia=$1", [chaveEmOutraVersao.chave])).rows[0];
    // P2 do Astra r3: a rota aceita o UUID em maiúsculas; o PostgreSQL devolve em minúsculas.
    if (usada && usada.contrato_versao_id.toLowerCase() !== chaveEmOutraVersao.versaoId.toLowerCase()) conflito(MENSAGEM_CHAVE_JA_USADA);
}

/**
 * Conferência da revisão operacional antes de gerar, revisar, assinar ou liberar: cadastro igual ao documento (em elaboração)
 * e destino revalidado sob trava, com o salão escrito no documento.
 */
async function conferirPreparacao(tx: DbExecutor, preparacao: Preparacao, v: ContratoVersaoRecord, rc: ContextoRevisao) {
    if(preparacao.estado==='EM_ELABORACAO'){
        await tx.query('SELECT id FROM clientes WHERE id=$1 FOR UPDATE',[preparacao.operacao.clienteId]);
        await tx.query('SELECT id FROM aniversariantes WHERE id=$1 FOR UPDATE',[preparacao.operacao.aniversarianteId]);
        if(preparacao.operacao.responsavelAdicionalId)await tx.query('SELECT id FROM responsaveis_adicionais WHERE id=$1 FOR UPDATE',[preparacao.operacao.responsavelAdicionalId]);
        const atual=await snapshotPreparacao(tx,preparacao,v);if(hashSnapshotContrato(atual)!==v.snapshotHash)conflito('Cadastro mudou. Salve a revisão e revise o novo documento.');
    }
    // R41-2: se a escolha do salão do destino mudou a revisão (hash v2), o documento conferido acima ficou velho.
    // P1 do Astra (27/10): com hash v1 (antes da 104 ou revisão antiga) trocar B por C não muda o hash; por isso o
    // salão do destino, DEPOIS da revalidação, é conferido contra o salão escrito no documento, em qualquer versão.
    const revalidada=(await revalidarAgendaRevisao(tx,preparacao,rc)).revisao;
    if(revalidada.conteudo_hash!==preparacao.conteudo_hash||await destinoDifereDoDocumento(tx,revalidada.id,v.snapshot))conflito('O salão do destino mudou. Salve a revisão e revise o novo documento.');
}

/** Assinatura do buffet (quem assina já conferido por exigirAssinantePelaEmpresa). Mesma pessoa e documento = repetição. */
async function assinarNoTx(tx: DbExecutor, a: { v: ContratoVersaoRecord; e: Edicao; s: SessaoAdmin; tenant: Tenant; preparacao: Preparacao | null; rc: ContextoRevisao;
    context: ContextoAcao; empresaAutorizada: string; documentoId: string; chave: string; outraPessoa?: string }): Promise<{ assinaturaId: string; reutilizado?: true }> {
    const { v, e, s, tenant, preparacao, rc, context } = a;
    const previous = (await tx.query<{
        id: string;
        documento_id: string;
        usuario_id: string;
        chave_idempotencia: string;
    }>('SELECT * FROM contrato_assinaturas WHERE contrato_versao_id=$1 AND parte=$2', [v.id, 'KIDMAIS'])).rows[0];
    if (previous) {
        // Mesma pessoa e mesmo documento = repetição (duplo clique, nova tentativa, página recarregada com outra chave).
        if (repeticaoDaAssinatura(previous, { usuarioId: s.usuario_id, documentoId: a.documentoId }) === 'CONFLITO')
            conflito(a.outraPessoa ?? 'Versão já assinada por outra operação.');
        return { assinaturaId: previous.id, reutilizado: true };
    }
    if (e.estado !== 'EM_ELABORACAO' || e.documento_revisado_id !== a.documentoId || e.revisao_comercial_aprovada !== e.revisao)
        conflito('Revise e aprove o documento exato antes de assinar.');
    const d = await lerDocumento(a.documentoId, tx);
    if (d.contrato_versao_id !== v.id || d.revisao !== e.revisao || d.snapshot_hash !== v.snapshotHash)
        conflito('Documento não corresponde à revisão.');
    const identity = { schemaVersao: 1, usuarioId: s.usuario_id, nome: s.nome, cargo: s.cargo, papel: tenant.papelAtual };
    const instante = (await tx.query<{
        t: string;
    }>('SELECT clock_timestamp()::text AS t')).rows[0].t;
    const marcaAssinatura = await marcaDaEmpresa(tx, a.empresaAutorizada);
    const proof = await guardarDocumento(tx, { versaoId: v.id, categoria: 'COMPROVANTE_ASSINATURA', revisao: e.revisao, snapshotHash: v.snapshotHash, templateCodigo: 'COMPROVANTE_INTERNO_V1', usuarioId: s.usuario_id, pdf: comprovantePdf({ versao: v, parte: 'KIDMAIS', identidade: identity, instante, pdfHash: d.pdf_hash, metodo: marcaAssinatura.kidmais ? 'Sessão reautenticada — Kidmais Manager' : 'Sessão reautenticada — iA.Fest', marca: marcaAssinatura }) });
    const id = randomUUID();
    try {
        await tx.query(`INSERT INTO contrato_assinaturas(id,contrato_versao_id,parte,documento_id,usuario_id,sessao_id,autenticacao_metodo,autenticado_em,identidade_snapshot,snapshot_hash,pdf_hash,metodo,provider,assinado_em,ip,user_agent,request_id,chave_idempotencia,comprovante_documento_id)
    VALUES($1,$2,'KIDMAIS',$3,$4,$5,'SENHA',$6,$7,$8,$9,'SESSAO_REAUTENTICADA','INTERNAL',$10,$11,$12,$13,$14,$15)`, [id, v.id, d.id, s.usuario_id, s.id, s.autenticado_em, identity, v.snapshotHash, d.pdf_hash, instante, context.ip, context.userAgent, context.requestId, a.chave, proof.id]);
    } catch (erro) {
        // Chave já gasta em outra versão: a transação é desfeita e a pessoa recebe 409 com orientação, não erro interno.
        if (chaveDeAssinaturaJaUsada(erro)) conflito(MENSAGEM_CHAVE_JA_USADA);
        throw erro;
    }
    await tx.query("UPDATE contrato_edicoes SET estado='ASSINADA_KIDMAIS',atualizado_por_usuario_id=$2 WHERE contrato_versao_id=$1", [v.id, s.usuario_id]);
    if(preparacao)await congelarPreparacao(tx,preparacao,v,d.id,rc);
    await evento(tx, v, s, 'CONTRATO_ASSINADO_KIDMAIS', { assinaturaId: id, documentoId: d.id });
    return { assinaturaId: id };
}

/** F4a: a versão como a reserva a conhece (D = snapshot, P = proposta da edição). */
function versaoDaReserva(v: ContratoVersaoRecord, e: Edicao, fechamentoId: string): VersaoDaReserva {
    return { id: v.id, contratoId: v.contratoId, fechamentoId, snapshot: v.snapshot, proposta: e.dados_fonte?.revisaoInicial ?? null };
}
/**
 * Liberação ao cliente: só depois da assinatura do buffet; já liberada devolve sem evento novo (E0, antes de qualquer
 * leitura da F4). F4a (21.30.2, 21.32.2, 21.36.2): só na primeira formalização (`reserva` presente = sem vigente);
 * plano (pré-travas, fontes e casos 1 a 6) ANTES do UPDATE, sem data; caso 7 depois do UPDATE, sob D(X). Chave
 * desligada, tabela ausente ou criação suspensa = liberação de hoje. `ja` = pré-travas já feitas pela composta nativa.
 */
async function liberarNoTx(tx: DbExecutor, v: ContratoVersaoRecord, e: Edicao, s: SessaoAdmin,
    reserva?: { fechamentoId: string; ja?: ContextoReserva }): Promise<{ liberado?: true; reutilizado?: true; reservaId?: string }> {
    if (e.estado === 'AGUARDANDO_CLIENTE')
        return { reutilizado: true };
    if (e.estado !== 'ASSINADA_KIDMAIS')
        conflito('A assinatura do buffet deve existir antes da liberação.');
    const plano = reserva ? await planejarReservaDaLiberacao(tx, versaoDaReserva(v, e, reserva.fechamentoId), s.usuario_id, reserva.ja) : null;
    await tx.query("UPDATE contrato_edicoes SET estado='AGUARDANDO_CLIENTE',liberado_por_usuario_id=$2,liberado_em=clock_timestamp(),atualizado_por_usuario_id=$2 WHERE contrato_versao_id=$1", [v.id, s.usuario_id]);
    const criada = await concluirReservaDaLiberacao(tx, plano, s.usuario_id);
    await evento(tx, v, s, 'CONTRATO_LIBERADO_CLIENTE', criada ? { reservaId: criada } : {});
    return criada ? { liberado: true, reservaId: criada } : { liberado: true };
}

/**
 * F4b (21.2, 21.8.2, 21.10.9): Renovar, Soltar e "Reservar horário", depois de sessão → tenant → empresa → configuração →
 * fechamento → contrato → fluxo (travarContratacao) e da versão travada. Os serviços da F4a conferem a linha vista na tela
 * (RESERVA_MUDOU) e, para criar, pegam C, recebimento, catálogo, habilitação e a data. Soltar roda com a chave ligada ou
 * desligada (só precisa da tabela) e fica auditado como as outras duas (D-F4-7).
 */
type AcaoReserva = Extract<z.infer<typeof acaoContratoSchema>, { acao: 'renovar_reserva' | 'soltar_reserva' | 'reservar_horario' }>;
async function operarReserva(tx: DbExecutor, a: { c: { id: string; fechamento_id: string }; v: ContratoVersaoRecord; s: SessaoAdmin; input: AcaoReserva }) {
    const { c, v, s, input } = a;
    if (input.acao === 'soltar_reserva') {
        // r1 (Astra P2): a versão da URL é a da reserva (a tela manda as duas iguais); a auditoria e o histórico ficam nela.
        if (input.versaoId !== v.id) conflito(MENSAGENS_RESERVA.reservaMudou);
        const solta = await soltarReservaPeloOperador(tx, c.id, { reservaId: input.reservaId, versaoId: input.versaoId }, s.usuario_id);
        await evento(tx, v, s, 'CONTRATO_RESERVA_SOLTA', { reservaId: solta.soltaId, versaoDaReserva: input.versaoId });
        return { soltaId: solta.soltaId };
    }
    const e = await edicaoDaVersao(v.id, tx);
    if (!e) conflito(MENSAGENS_RESERVA.versaoNaoLiberada);
    const alvo = versaoDaReserva(v, e, c.fechamento_id);
    if (input.acao === 'renovar_reserva')
        return { reservaId: await renovarReservaNoTx(tx, alvo, { reservaId: input.reservaId, versaoId: input.versaoId }, s.usuario_id) };
    return reservarHorarioNoTx(tx, alvo, { ultimaReservaId: input.ultimaReservaId, chave: input.chaveIdempotencia }, s.usuario_id);
}

export async function operarContrato(versaoId: string, input: z.infer<typeof acaoContratoSchema>, token: string, context: {
    requestId: string;
    ip: string | null;
    userAgent: string | null;
}, empresaSolicitada?: string | null) {
    input=acaoContratoSchema.parse(input);
    return withTransaction(async (tx) => {
        // Ordem comum com o GET de edição: sessão → tenant → recurso → comparação → locks. Toda ação
        // (edição, salvar, revisar, assinar, cancelar, nova versão...) exige tenant da sessão = empresa
        // do fechamento, independente do payload; tentativa A→B é recusada sem travar nada de B.
        const s = await consultarSessao(token, tx, true);
        const { contrato: c, empresaAutorizada, tenant } = await contratoDoTenant(tx, s, versaoId, empresaSolicitada);
        // F3b (13.2, ponto 4; P2 do Astra r1 e r2): na ação composta, representante, capacidade, senha recente e chave vêm
        // logo depois de sessão e empresa, antes de contratação cancelada, revisão, conferência, repetição ou escrita.
        if(input.acao==='assinar_e_liberar')await exigirAssinantePelaEmpresa(tx,s,tenant,{versaoId,chave:input.chaveIdempotencia});
        const f = (await travarContratacao(tx, c, empresaAutorizada))!;
        const v = (await buscarVersaoPorId(versaoId, tx, { forUpdate: true }))!;
        if (!v || v.contratoId !== c.id) conflito('Versão não encontrada.');
        const statusAtual=(await tx.query<{status:string}>('SELECT status FROM contratos WHERE id=$1',[c.id])).rows[0].status;
        // Mesma família (P3 do Astra r2), pela versão: cancelada em outra tela → a tela recarrega em vez de erro genérico.
        if(statusAtual==='CANCELADO')throw new ContratoServiceError('CONTRATACAO_MUDOU',CONTRATACAO_CANCELADA,409);
        const rc = {...context,usuarioId:s.usuario_id};
        if (hashSnapshotContrato(v.snapshot) !== v.snapshotHash)
            conflito('O snapshot da versão não corresponde ao hash preservado.');
        if(input.acao==='cancelar_contratacao')
            return cancelarContratacaoInicial(tx,{c,f,v,s,tenant,empresaAutorizada,statusAtual,rc,context,motivo:input.motivo,perda:input.perda});
        if(input.acao==='renovar_reserva'||input.acao==='reservar_horario'||input.acao==='soltar_reserva')
            return operarReserva(tx,{c,v,s,input});
        if(input.acao==='substituir_preparacao') {
            const anterior=(await tx.query<{usuario_id:string;dados_depois:{origem:string;motivo:string;versaoId:string}}>(
                "SELECT usuario_id,dados_depois FROM auditoria WHERE acao='CONTRATO_PREPARACAO_SUBSTITUIDA' AND entidade_id=$1 AND dados_depois->>'chaveCriacao'=$2",[v.id,input.chaveCriacao])).rows[0];
            if(anterior){if(anterior.usuario_id!==s.usuario_id||anterior.dados_depois.motivo!==input.motivo)conflito('Chave usada por outro pedido.');return {versaoId:anterior.dados_depois.versaoId,reutilizado:true};}
            const congelada=await edicaoDaVersao(v.id,tx);
            if(v.status!=='ATIVA'||f?.versao_em_preparacao_id!==v.id||!congelada||!['ASSINADA_KIDMAIS','AGUARDANDO_CLIENTE'].includes(congelada.estado))
                conflito('A preparação mudou. Atualize a tela; a versão anterior não pode ser substituída por este pedido.');
            const antiga=await buscarRevisaoDaVersao(v.id,tx,true);
            if(f.versao_vigente_id&&!antiga)conflito('Preparação legada: revisão operacional necessária antes de substituir.');
            const itens=antiga?await listarItensRevisao(antiga.id,tx):[];
            if(antiga)await cancelarPreparacao(tx,antiga,rc,input.motivo);
            else {
                await tx.query("UPDATE contrato_edicoes SET estado='CANCELADA',atualizado_por_usuario_id=$2 WHERE contrato_versao_id=$1",[v.id,s.usuario_id]);
                await tx.query("UPDATE contrato_versoes SET status='CANCELADA' WHERE id=$1",[v.id]);
                await tx.query('UPDATE contrato_fluxos SET versao_em_preparacao_id=NULL WHERE contrato_id=$1',[c.id]);
            }
            const numero=(await tx.query<{n:number}>('SELECT max(numero_versao)+1 AS n FROM contrato_versoes WHERE contrato_id=$1',[c.id])).rows[0].n;
            const base=f.versao_vigente_id?(await buscarVersaoPorId(f.versao_vigente_id,tx))!:v;
            const snapshot=structuredClone(v.snapshot);
            const next=await criarContratoVersao({contratoId:c.id,numeroVersao:numero,snapshot,snapshotHash:hashSnapshotContrato(snapshot),motivoNovaVersao:input.motivo,geradoPorUsuarioId:s.usuario_id},tx);
            await iniciarEdicao(tx,next,s.usuario_id,base.id,'NOVA_VERSAO');
            // Antes da primeira formalização, a proposta fica na edição, sem mudar o fechamento.
            if(congelada.dados_fonte?.revisaoInicial) await tx.query('UPDATE contrato_edicoes SET dados_fonte=$2 WHERE contrato_versao_id=$1',
                [next.id,{schemaVersao:1,observacoesDocumentais:congelada.dados_fonte.observacoesDocumentais ?? '',revisaoInicial:congelada.dados_fonte.revisaoInicial}]);
            if(antiga) {
                const nova=await iniciarPreparacao(tx,base,next,input.motivo,input.chaveCriacao,rc);
                const copiada=(await salvarOperacaoPreparada(tx,nova,antiga.operacao,itens,s.usuario_id,input.motivo,antiga.desconto_titulo ?? null))!;
                // R41-2: o snapshot documenta a revisão relida depois da escolha do salão do destino.
                const revalidada=(await revalidarAgendaRevisao(tx,copiada,rc,{mudouDestino:true})).revisao;
                const preparado=await snapshotPreparacao(tx,revalidada,next);
                await tx.query('UPDATE contrato_versoes SET snapshot=$2,snapshot_hash=$3 WHERE id=$1',[next.id,preparado,hashSnapshotContrato(preparado)]);
            }
            await evento(tx,v,s,'CONTRATO_PREPARACAO_SUBSTITUIDA',{origem:v.id,versaoId:next.id,motivo:input.motivo,chaveCriacao:input.chaveCriacao});
            return {versaoId:next.id};
        }
        if (input.acao === 'nova_versao') {
            if (input.tipo === 'ADITIVO')
                conflito('O template específico de aditivo exige revisão de domínio antes de habilitar esta ação. Nova versão documental e retificação estão disponíveis.');
            const chave=input.chaveCriacao??context.requestId;
            const anterior=(await tx.query<{contrato_versao_id:string;versao_base_id:string;criado_por_usuario_id:string;pedido_motivo:string;tipo:string}>(
                `SELECT r.contrato_versao_id,r.versao_base_id,r.criado_por_usuario_id,a.dados_depois->>'motivo' AS pedido_motivo,a.dados_depois->>'tipo' AS tipo FROM fechamento_revisoes r LEFT JOIN auditoria a ON a.entidade_id=r.contrato_versao_id AND a.acao='CONTRATO_NOVA_VERSAO' WHERE r.chave_criacao=$1`,[chave])).rows[0];
            if(anterior){if(anterior.versao_base_id!==v.id||anterior.criado_por_usuario_id!==s.usuario_id||anterior.pedido_motivo!==input.motivo||anterior.tipo!==input.tipo)conflito('Chave de criação já usada para outro pedido.');return {versaoId:anterior.contrato_versao_id,reutilizado:true};}
            if (c.status !== 'ASSINADO' || v.status !== 'ASSINADA' || (f && f.versao_vigente_id !== v.id))
                conflito('Selecione a versão vigente assinada, sem outra preparação aberta.');
            if(f?.versao_em_preparacao_id) {
                const aberta=await edicaoDaVersao(f.versao_em_preparacao_id,tx);
                if(aberta?.estado!=='EM_ELABORACAO') conflito('A preparação já está congelada para assinatura.');
                return {versaoId:f.versao_em_preparacao_id,reutilizado:true};
            }
            const n = (await tx.query<{
                n: number;
            }>('SELECT max(numero_versao)+1 AS n FROM contrato_versoes WHERE contrato_id=$1', [c.id])).rows[0].n;
            const snapshot = structuredClone(v.snapshot);
            const next = await criarContratoVersao({ contratoId: c.id, numeroVersao: n, snapshot, snapshotHash: hashSnapshotContrato(snapshot), motivoNovaVersao: input.motivo, geradoPorUsuarioId: s.usuario_id }, tx);
            await iniciarEdicao(tx, next, s.usuario_id, v.id, input.tipo);
            const preparacao=await iniciarPreparacao(tx,v,next,input.motivo,input.chaveCriacao??context.requestId,rc);
            // Contratos antigos podem ter cadastro parcial. A elaboração deve abrir para corrigi-lo.
            // Gerar/revisar o PDF e assinar continuam exigindo snapshotPreparacao validado.
            let preparado;
            try { preparado = await snapshotPreparacao(tx,preparacao,next); }
            catch (erro) {
                if (v.snapshot.fechamento.origem !== 'IMPORTACAO_HISTORICA' || !(erro instanceof ContratoServiceError) || !['CADASTRO_CONTRATUAL_INCOMPLETO', 'ANIVERSARIANTE_NAO_VINCULADO'].includes(erro.code)) throw erro;
                preparado = snapshot;
            }
            await tx.query('UPDATE contrato_versoes SET snapshot=$2,snapshot_hash=$3 WHERE id=$1',[next.id,preparado,hashSnapshotContrato(preparado)]);
            await evento(tx, next, s, 'CONTRATO_NOVA_VERSAO', { origem: v.id, tipo: input.tipo, motivo: input.motivo });
            return { versaoId: next.id };
        }
        const e = await edicaoDaVersao(v.id, tx);
        // A revisão precisa ser do mesmo fechamento já confrontado com o tenant: compara na leitura
        // simples e só então trava (e confere de novo o que ficou travado).
        const preparacaoLida=await buscarRevisaoDaVersao(v.id,tx);
        if(preparacaoLida && preparacaoLida.fechamento_id!==c.fechamento_id) conflito('Versão não encontrada.');
        const preparacao=preparacaoLida ? await buscarRevisaoDaVersao(v.id,tx,true) : null;
        if(preparacao && preparacao.fechamento_id!==c.fechamento_id) conflito('Versão não encontrada.');
        if (['editar_festa','salvar'].includes(input.acao)) {
            const assinatura = (await tx.query('SELECT 1 FROM contrato_assinaturas WHERE contrato_versao_id=$1 LIMIT 1',[v.id])).rows.length>0;
            exigirVersaoEditavel(v,e,c.id,f?.versao_em_preparacao_id,assinatura);
        }
        // S-E restante (P1-3): com esperado, a revisão travada precisa ser a mesma que o card leu (identidade revisão/versão),
        // inclusive na repetição de uma desistência já feita (mesmo motivo e autor => reutilizado; outro => recusa).
        if(input.acao==='cancelar_revisao' && input.esperado && (!preparacao || preparacao.id!==input.esperado.revisaoId)) mudouDesdeATela(MUDOU_DESDE_A_TELA);
        if(input.acao==='cancelar_revisao' && preparacao?.estado==='CANCELADA')return cancelarPreparacao(tx,preparacao,rc,input.motivo);
        // F1a: descarte da V2+ antes da primeira formalização compara, já travado, a edição e o ponteiro que a tela viu.
        // P2-c do Astra r1: sem revisão operacional, o estado visto é obrigatório (liberar muda o estado sem mudar a revisão).
        if(input.acao==='cancelar_revisao' && !preparacao && !input.esperadoEdicao) mudouDesdeATela(VERSAO_MUDOU_DESDE_A_TELA);
        if(input.acao==='cancelar_revisao' && input.esperadoEdicao){const x=input.esperadoEdicao;
            if(x.versaoId!==v.id||!e||e.revisao!==x.revisao||e.estado!==x.estado||(f?.versao_em_preparacao_id??null)!==x.versaoEmPreparacaoId)mudouDesdeATela(VERSAO_MUDOU_DESDE_A_TELA);}
        if (!e || e.revisao !== input.revisao)
            conflito('Revisão mudou ou versão legada sem edição. Atualize a tela.');
        if(input.acao==='cancelar_revisao' && input.esperado && !await trocaConfere(tx, preparacao!, input.esperado)) mudouDesdeATela(MUDOU_DESDE_A_TELA);
        if(input.acao==='cancelar_revisao'){if(!preparacao){if(!e.origem_versao_id||!['EM_ELABORACAO','ASSINADA_KIDMAIS','AGUARDANDO_CLIENTE'].includes(e.estado)||f?.versao_em_preparacao_id!==v.id)conflito('Sem proposta legada aberta para cancelar.');await tx.query("UPDATE contrato_edicoes SET estado='CANCELADA',atualizado_por_usuario_id=$2 WHERE contrato_versao_id=$1",[v.id,s.usuario_id]);await tx.query("UPDATE contrato_versoes SET status='CANCELADA' WHERE id=$1",[v.id]);await tx.query('UPDATE contrato_fluxos SET versao_em_preparacao_id=NULL WHERE contrato_id=$1',[c.id]);
            // F4a (D-F4-1): descartar a única versão antes da primeira formalização solta a reserva aberta do contrato.
            if(!f?.versao_vigente_id)await encerrarReservaPorDescarte(tx,c.id,s.usuario_id);
            await evento(tx,v,s,'CONTRATO_PROPOSTA_LEGADA_CANCELADA',{motivo:input.motivo,...context});return {cancelada:true};}return cancelarPreparacao(tx,preparacao,rc,input.motivo);}
        if(input.acao==='recusar_comercial'){if(!preparacao)conflito('Sem preparação operacional.');return recusarComercialPreparacao(tx,preparacao,rc,input.chaveDecisao,input.motivo);}
        if(input.acao==='revalidar_destino'){if(!preparacao||!['EM_ELABORACAO','CONGELADA'].includes(preparacao.estado))conflito('Sem preparação aberta.');const relida=(await revalidarAgendaRevisao(tx,preparacao,rc)).revisao;
            // S-E (R3-E4/R41-2): trocar só o salão do destino muda o hash v2; o documento em elaboração é recomposto (nova conferência e assinatura).
            // P1 do Astra (27/10): com hash v1 a troca não muda o hash; o salão do destino é comparado com o do documento.
            if(relida.estado==='EM_ELABORACAO'&&(relida.conteudo_hash!==preparacao.conteudo_hash||await destinoDifereDoDocumento(tx,relida.id,v.snapshot))){const salvo=await salvarElaboracao(tx,v,e,s,await snapshotPreparacao(tx,relida,v));return {revalidado:true,revisao:relida.revisao,edicao:salvo.revisao};}
            return {revalidado:true,revisao:relida.revisao};}
        // A ação composta confere aqui só como "assinar" (em elaboração). Já assinada, quem assinou é identificado antes
        // (P2-2 do Astra r1) e a preparação congelada é conferida logo antes da primeira liberação.
        const conferePreparacao=['gerar_pdf','revisar','liberar'].includes(input.acao)||((input.acao==='assinar'||input.acao==='assinar_e_liberar')&&e.estado==='EM_ELABORACAO');
        if(preparacao && conferePreparacao)await conferirPreparacao(tx,preparacao,v,rc);
        // F4a (21.36.2, 21.37): primeira formalização = sem vigente. Na composta nativa em elaboração, as pré-travas da
        // reserva vêm ANTES do bloco abaixo, que pega D(X) em salaoDaEmissao; liberarNoTx reaproveita o contexto.
        const reservaDaLiberacao = f?.versao_vigente_id ? undefined : { fechamentoId: c.fechamento_id } as { fechamentoId: string; ja?: ContextoReserva };
        const nativaEmElaboracao = !f?.versao_vigente_id && !preparacao && !e.dados_fonte?.revisaoInicial && e.estado==='EM_ELABORACAO';
        if(reservaDaLiberacao && nativaEmElaboracao && input.acao==='assinar_e_liberar')
            reservaDaLiberacao.ja = await preTravasDaReserva(tx, { fechamentoId: c.fechamento_id, proposta: null });
        if(nativaEmElaboracao && ['gerar_pdf','revisar','assinar','assinar_e_liberar'].includes(input.acao)) {
            await tx.query('SELECT id FROM clientes WHERE id=$1 FOR UPDATE',[v.snapshot.contratante.clienteId]);
            await tx.query('SELECT id FROM aniversariantes WHERE id=$1 FOR UPDATE',[v.snapshot.aniversariante.id]);
            // S-E: a conferência refaz a emissão (o salão do documento fica se ainda serve; se não, o documento está velho).
            const festaAtual=(await buscarFechamentoPorIdParaAtualizacao(c.fechamento_id,tx))!;
            const atual=(await carregarSnapshot(festaAtual,tx,undefined,{salao:await salaoDaEmissao(tx,festaAtual,v.snapshot)})).snapshot;
            const gravado={...v.snapshot} as typeof v.snapshot & {documental?:unknown};
            delete gravado.documental;
            // Mesma família do P1 (Astra r1): na V2+ (com origem) "Salvar" mantém o snapshot; só "Editar festa" relê o fechamento.
            if(hashSnapshotContrato(atual)!==hashSnapshotContrato(gravado)) conflito(e.origem_versao_id
                ? 'Dados de origem mudaram. Abra "Editar festa", confira os dados e salve antes de gerar, revisar ou assinar.'
                : 'Dados de origem mudaram. Salve a revisão para atualizar o documento antes de gerar, revisar ou assinar.');
        }
        if(input.acao==='editar_festa') {
            // empresaAutorizada já foi provada no início, para toda ação e qualquer payload.
            if(preparacao){const nova=await editarPreparacao(tx,preparacao,input,{...rc,empresaAutorizada});return salvarElaboracao(tx,v,e,s,await snapshotPreparacao(tx,nova,v));}
            if(f?.versao_vigente_id || e.estado!=='EM_ELABORACAO' || f?.versao_em_preparacao_id!==v.id) conflito('Preparação documental anterior à revisão operacional. Cancele esta proposta e crie uma nova versão para editar a festa.');
            if(e.origem_versao_id) {
                const fonte=await fonteDaRevisaoInicial(v,await fontesEdicao(c.fechamento_id,tx),tx);
                const {proposta,snapshot}=await prepararEdicaoInicial(tx,v,e,fonte,input);
                return salvarElaboracao(tx,v,e,s,snapshot,proposta);
            }
            // Mesma ordem de lock usada pela edição CRM e pela leitura da fonte.
            await tx.query('SELECT id FROM clientes WHERE id=$1 FOR UPDATE',[v.snapshot.contratante.clienteId]);
            await tx.query('SELECT id FROM aniversariantes WHERE id=$1 FOR UPDATE',[v.snapshot.aniversariante.id]);
            const fonte=await fontesEdicao(c.fechamento_id,tx);
            if(fonte.fonteHash!==input.fonteHash) conflito('Dados de origem mudaram. Reabra a edição para não sobrescrever outra alteração.');
            const fechamento=await editarFechamentoAdministrativo(c.fechamento_id,input,s.usuario_id,context.requestId,tx);
            if(input.cliente)
                await atualizarClienteInterno(v.snapshot.contratante.clienteId,empresaAutorizada,input.cliente,{usuarioId:s.usuario_id,origem:'CRM_INTERNO',...context},tx);
            if(input.aniversariante)
                await atualizarAniversarianteInterno(v.snapshot.aniversariante.id,v.snapshot.contratante.clienteId,empresaAutorizada,input.aniversariante,{usuarioId:s.usuario_id,origem:'CRM_INTERNO',...context},tx);
            const {snapshot}=await carregarSnapshot(fechamento,tx,undefined,{salao:await salaoDaEmissao(tx,fechamento,v.snapshot)});
            return salvarElaboracao(tx,v,e,s,{...snapshot,documental:{observacoes:e.dados_fonte.observacoesDocumentais ?? ''}} as unknown as typeof snapshot);
        }
        if (input.acao === 'assinar') {
            // Mesmo lugar e ordem de antes da F3b (critério 4): preparação conferida, depois quem assina, depois repetição.
            await exigirAssinantePelaEmpresa(tx, s, tenant);
            return assinarNoTx(tx, { v, e, s, tenant, preparacao, rc, context, empresaAutorizada, documentoId: input.documentoId, chave: input.chaveIdempotencia });
        }
        if (input.acao === 'liberar')
            return liberarNoTx(tx, v, e, s, reservaDaLiberacao);
        if (input.acao === 'assinar_e_liberar') {
            // F3b: as duas etapas no mesmo `tx`; erro em qualquer uma desfaz tudo. Mesma pessoa e documento já assinados =
            // repetição (por exemplo depois de "Só assinar"): libera uma vez; já liberada, devolve o que existe sem evento novo.
            const assinatura = await assinarNoTx(tx, { v, e, s, tenant, preparacao, rc, context, empresaAutorizada, documentoId: input.documentoId, chave: input.chaveIdempotencia,
                outraPessoa: 'Esta versão já foi assinada pelo buffet em outra operação. Atualize a tela e use "Liberar para o cliente".' });
            // A edição em memória ainda diz o estado de antes da assinatura: relê do banco.
            const relida = (await edicaoDaVersao(v.id, tx))!;
            const reutilizado = assinatura.reutilizado ? { reutilizado: true as const } : {};
            if (relida.estado === 'AGUARDANDO_CLIENTE')
                return { assinaturaId: assinatura.assinaturaId, liberado: true, ...reutilizado };
            // Primeira liberação: o destino da preparação congelada é revalidado como um "liberar" separado faria,
            // tanto quando assinou agora quanto quando reconheceu a assinatura da mesma pessoa (depois de "Só assinar").
            if (preparacao) {
                const congelada = await buscarRevisaoDaVersao(v.id, tx, true);
                if (congelada) await conferirPreparacao(tx, congelada, v, rc);
            }
            const liberacao = await liberarNoTx(tx, v, relida, s, reservaDaLiberacao);
            return { assinaturaId: assinatura.assinaturaId, liberado: true, ...reutilizado, ...(liberacao.reservaId ? { reservaId: liberacao.reservaId } : {}) };
        }
        if (e.estado !== 'EM_ELABORACAO' || f?.versao_em_preparacao_id !== v.id)
            conflito('Versão congelada. Crie outra versão para alterar conteúdo.');
        if (input.acao === 'salvar') {
            const fonte=preparacao ? await snapshotPreparacao(tx,preparacao,v) : f?.versao_vigente_id || e.origem_versao_id ? v.snapshot : await (async()=>{const festa=(await buscarFechamentoPorIdParaAtualizacao(c.fechamento_id,tx))!;return (await carregarSnapshot(festa,tx,undefined,{salao:await salaoDaEmissao(tx,festa,v.snapshot)})).snapshot;})();
            const snapshot = { ...fonte, documental: { observacoes: input.observacoesDocumentais } };
            return salvarElaboracao(tx,v,e,s,snapshot);
        }
        // P2 do Astra r1: com a revisão já conferida, outro PDF deixaria a assinatura presa ao documento anterior.
        if (input.acao === 'gerar_pdf' && input.novo && e.documento_revisado_id)
            conflito(MENSAGEM_PDF_JA_CONFERIDO);
        if (input.acao === 'gerar_pdf')
            return gerarDocumentoDaVersao(tx, v, e, s, empresaAutorizada, { novo: input.novo });
        const d = await lerDocumento(input.documentoId, tx);
        if (d.contrato_versao_id !== v.id || d.categoria !== 'CONTRATO' || d.revisao !== e.revisao || d.snapshot_hash !== v.snapshotHash)
            conflito('Documento não corresponde à revisão.');
        // P2 do Astra r4: "Gerar PDF de novo" grava outro documento da mesma revisão; conferir o anterior deixaria a
        // assinatura presa a um PDF substituído. A trava do contrato serializa este pedido com a geração.
        if ((await ultimoPdfDaRevisao(tx, v.id, e.revisao, v.snapshotHash))?.id !== d.id)
            mudouDesdeATela(MENSAGEM_PDF_SUBSTITUIDO);
        if(preparacao)await aprovarPreparacao(tx,preparacao,rc,context.requestId);
        await tx.query(`UPDATE contrato_edicoes SET documento_revisado_id=$2,revisado_por_usuario_id=$3,revisado_em=clock_timestamp(),revisao_comercial_aprovada=revisao,
   aprovado_comercial_por_usuario_id=$3,aprovado_comercial_em=clock_timestamp(),atualizado_por_usuario_id=$3 WHERE contrato_versao_id=$1`, [v.id, d.id, s.usuario_id]);
        await evento(tx, v, s, 'CONTRATO_DOCUMENTO_REVISADO', { documentoId: d.id });
        return { revisado: true };
    });
}
/**
 * F1a: ações pelo contrato quando todas as versões foram descartadas antes da primeira formalização (sem versão utilizável).
 * Mesma sessão, tenant e ordem de travas de operarContrato; o estado visto pela tela é comparado sob trava (409 se mudou).
 * retomar_contratacao: nova versão max+1 com o snapshot da maior CANCELADA (sem recalcular preço), edição NOVA_VERSAO com
 * origem e motivo, ponteiro da preparação e contratos.versao_atual; sem revisão operacional; fechamento, revisão comercial e
 * garantia da pré-reserva intactos. A disponibilidade do destino é só informativa (destinoDisponivel).
 */
export async function operarContratoPorContrato(contratoId: string, input: z.infer<typeof acaoContratoPorContratoSchema>, token: string, context: ContextoAcao, empresaSolicitada?: string | null) {
    input=acaoContratoPorContratoSchema.parse(input);
    return withTransaction(async (tx) => {
        const s = await consultarSessao(token, tx, true);
        const { contrato: c, empresaAutorizada, tenant } = await contratoDoTenant(tx, s, { contratoId }, empresaSolicitada);
        // P2-a do Astra r1: a chave da retomada vale dentro da empresa comprovada; pedidos com a mesma (empresa, chave) se
        // serializam ANTES da leitura da chave. É a primeira trava de domínio (vem antes da configuração da agenda).
        if(input.acao==='retomar_contratacao')
            await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:contrato-retomada:' || $1::text || ':' || $2::text, 0))",[empresaAutorizada,input.chaveCriacao]);
        const f = await travarContratacao(tx, c, empresaAutorizada);
        const versoes = (await tx.query<{ id: string; numero_versao: number; status: string }>('SELECT id,numero_versao,status FROM contrato_versoes WHERE contrato_id=$1 ORDER BY numero_versao DESC FOR UPDATE', [c.id])).rows;
        const statusAtual=(await tx.query<{status:string}>('SELECT status FROM contratos WHERE id=$1',[c.id])).rows[0].status;
        const rc = {...context,usuarioId:s.usuario_id};
        // A chave vem antes da recusa por estado: a repetição do mesmo pedido devolve a mesma versão.
        if(input.acao==='retomar_contratacao') {
            // Só eventos de contratos desta empresa (contrato do evento → fechamento → empresa); outra empresa não reaproveita nem recusa.
            const anteriores=(await tx.query<{usuario_id:string;dados_depois:{contratoId:string;ultimaVersaoId:string;motivo:string;versaoId:string;destinoDisponivel:boolean}}>(
                `SELECT a.usuario_id,a.dados_depois FROM auditoria a
                   JOIN contratos ct ON ct.id::text=a.dados_depois->>'contratoId'
                   JOIN fechamentos fe ON fe.id=ct.fechamento_id AND fe.empresa_id=$2::uuid
                  WHERE a.acao='CONTRATO_CONTRATACAO_RETOMADA' AND a.dados_depois->>'chaveCriacao'=$1`,[input.chaveCriacao,empresaAutorizada])).rows;
            if(anteriores.length>1)conflito('Chave usada por outro pedido.');
            const anterior=anteriores[0];
            if(anterior){const d=anterior.dados_depois;if(d.contratoId!==c.id||d.ultimaVersaoId!==input.esperado.ultimaVersaoId||anterior.usuario_id!==s.usuario_id||d.motivo!==input.motivo)conflito('Chave usada por outro pedido.');
                return {versaoId:d.versaoId,reutilizado:true,destinoDisponivel:d.destinoDisponivel};}
        }
        // P3 do Astra r2: cancelada em outra tela depois da leitura desta — código de estado visto (a tela recarrega e
        // mostra o contrato cancelado, sem ações), com mensagem própria do cancelamento.
        if(statusAtual==='CANCELADO')throw new ContratoServiceError('CONTRATACAO_MUDOU',CONTRATACAO_CANCELADA,409);
        // P2-b do Astra r1 (opção conservadora): contrato antigo sem contrato_fluxos não ganha fluxo por aqui.
        if(!f)throw new ContratoServiceError('CONTRATACAO_SEM_FLUXO',CONTRATACAO_SEM_FLUXO,409);
        if(statusAtual!=='AGUARDANDO_ASSINATURA'||f.versao_vigente_id||f.versao_em_preparacao_id||versoes[0]?.id!==input.esperado.ultimaVersaoId
            ||versoes.some(x=>x.status==='ATIVA'||x.status==='ASSINADA'))
            contratacaoMudou();
        if(input.acao==='cancelar_contratacao') {
            const v=(await buscarVersaoPorId(versoes[0].id,tx))!;
            return cancelarContratacaoInicial(tx,{c,f,v,s,tenant,empresaAutorizada,statusAtual,rc,context,motivo:input.motivo,perda:input.perda});
        }
        // P2 do Astra r2: a mesma escolha que a tela, a lista e a fila usam para oferecer a retomada (origemDaRetomada).
        const origemId=origemDaRetomada(versoes)?.id;
        if(!origemId)conflito(ORIENTACAO_SEM_ORIGEM);
        const origem=(await buscarVersaoPorId(origemId,tx))!;
        if(hashSnapshotContrato(origem.snapshot)!==origem.snapshotHash)conflito('O snapshot da versão não corresponde ao hash preservado.');
        const descartada=await edicaoDaVersao(origem.id,tx);
        const proposta=descartada?.dados_fonte?.revisaoInicial;
        // Decisão de Felipe (02/12): base da proposta comparada já com o fechamento travado (travarContratacao). Mudou depois
        // do descarte (fechamento ou adicionais) = retomada recusada, nada escrito; a saída é cancelar e gerar de novo.
        if(proposta && await hashDaBaseDoFechamento(tx,c.fechamento_id)!==proposta.baseHash)
            throw new ContratoServiceError('BASE_DO_FECHAMENTO_MUDOU',BASE_DO_FECHAMENTO_MUDOU,409);
        // P2-e do Astra r1: aviso informativo (sem trava, sem escrita) sobre o destino documentado no snapshot.
        const base=proposta?.fechamento ?? await buscarFechamentoPorId(c.fechamento_id,tx);
        const destinoDisponivel=base ? await destinoDoSnapshotDisponivel(tx,base,origem.snapshot,proposta ? Boolean(proposta.horarioPersonalizado) : 'FORA_DA_GRADE') : false;
        const snapshot=structuredClone(origem.snapshot);
        const next=await criarContratoVersao({contratoId:c.id,numeroVersao:versoes[0].numero_versao+1,snapshot,snapshotHash:hashSnapshotContrato(snapshot),motivoNovaVersao:input.motivo,geradoPorUsuarioId:s.usuario_id},tx);
        await iniciarEdicao(tx,next,s.usuario_id,origem.id,'NOVA_VERSAO');
        await tx.query('UPDATE contrato_edicoes SET dados_fonte=$2 WHERE contrato_versao_id=$1',
            [next.id,{schemaVersao:1,observacoesDocumentais:descartada?.dados_fonte?.observacoesDocumentais ?? '',...(proposta ? {revisaoInicial:proposta} : {})}]);
        await tx.query('UPDATE contratos SET versao_atual=$2 WHERE id=$1',[c.id,next.numeroVersao]);
        await evento(tx,origem,s,'CONTRATO_CONTRATACAO_RETOMADA',{contratoId:c.id,origem:origem.id,ultimaVersaoId:input.esperado.ultimaVersaoId,versaoId:next.id,motivo:input.motivo,chaveCriacao:input.chaveCriacao,destinoDisponivel});
        return {versaoId:next.id,destinoDisponivel};
    });
}
/** D1: todas as consultas no `tx` do chamador (a transação da prova de tenant nas rotas do Admin). */
export async function detalheAdministrativo(contratoId: string, tx: DbExecutor = db()) {
    const contrato = (await tx.query('SELECT * FROM contratos WHERE id=$1', [contratoId])).rows[0];
    if (!contrato)
        conflito('Contrato não encontrado.');
    const versoes = (await tx.query(`SELECT v.*,e.estado AS estado_edicao,e.revisao,e.dados_fonte,e.origem_versao_id,e.alteracoes,e.documento_revisado_id FROM contrato_versoes v LEFT JOIN contrato_edicoes e ON e.contrato_versao_id=v.id WHERE v.contrato_id=$1 ORDER BY numero_versao DESC`, [contratoId])).rows;
    const fluxo = (await tx.query('SELECT * FROM contrato_fluxos WHERE contrato_id=$1', [contratoId])).rows[0] ?? null;
    const documentos = (await tx.query('SELECT id,contrato_versao_id,categoria,revisao,pdf_hash,tamanho_bytes,criado_em FROM contrato_documentos WHERE contrato_versao_id IN (SELECT id FROM contrato_versoes WHERE contrato_id=$1) ORDER BY criado_em DESC, id DESC', [contratoId])).rows;
    const assinaturas = (await tx.query('SELECT * FROM contrato_assinaturas WHERE contrato_versao_id IN (SELECT id FROM contrato_versoes WHERE contrato_id=$1) ORDER BY assinado_em', [contratoId])).rows;
    const revisoesOperacionais=(await tx.query(`SELECT r.id,r.contrato_versao_id,r.estado,r.revisao,r.data_evento::text,r.horario_inicio,r.horario_fim,r.hold_destino_adquirido_em,f.status AS status_fechamento,public.kidmais019_ocupa(f.id) AS ocupa_vigente,f.data_evento::text AS data_vigente,ROW(r.data_evento,r.horario_inicio,r.horario_fim,r.configuracao_agenda_id) IS DISTINCT FROM ROW(f.data_evento,f.horario_inicio,f.horario_fim,f.configuracao_agenda_id) AS slot_alterado FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id WHERE r.contrato_id=$1 ORDER BY r.criado_em`,[contratoId])).rows;
    const financeiro=(await tx.query('SELECT p.id,p.contrato_versao_id,p.valor_total_contratado,p.status FROM pagamentos p JOIN contrato_versoes v ON v.id=p.contrato_versao_id WHERE v.contrato_id=$1',[contratoId])).rows;
    const pendencias=(await tx.query('SELECT id,motivo,versao_nova_id FROM contrato_pendencias_financeiras WHERE contrato_id=$1',[contratoId])).rows;
    return { contrato, fluxo, versoes, documentos, assinaturas, financeiro, pendencias, revisoesOperacionais };
}
