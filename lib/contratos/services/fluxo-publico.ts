import { marcaDoContratoNaTransacao } from '../marca-contrato';
import { buscarRevisaoDaVersao } from '../../fechamentos/repositories/revisao.repository';
import { concluirPreparacao } from '../../fechamentos/services/revisao-operacional.service';
import { aplicarRevisaoInicial } from './revisao-inicial';
import { db } from '../../db/postgres';
import type { DbExecutor } from '../../db/contracts';
import type { ContratoVersaoRecord } from '../repositories';
import { edicaoDaVersao, conflito, comprovantePdf } from './administrativo.service';
import { guardarDocumento, lerDocumento } from '../storage/postgres';
import { gerarContratoOficialPdfDaVersao } from './documento.service';
import { hashSnapshotContrato } from './snapshot-core';
import { gravarContratoComAssinaturas } from './contrato-com-assinaturas';
import { randomUUID } from 'node:crypto';
import { detectarPendenciasFinanceiras } from '../../pagamentos/services/pendencias-financeiras.service';
import { reverterCreditoPorAditivo } from '../../pre-reserva/destinacao.ts';
/**
 * D1 — aquisição (consultas, no `tx` do chamador) separada da materialização (só memória). Rotas com Tenant
 * Context adquirem dentro da transação da prova e materializam depois do commit, sem nova consulta e sem
 * segurar a transação durante a renderização.
 */
export type DocumentoAdquirido =
    | { tipo: 'PERSISTIDO'; pdf: Buffer; pdfHash: string; templateVersao: number; modeloCodigo: string }
    | { tipo: 'RENDERIZAR'; versao: ContratoVersaoRecord };
export async function adquirirDocumentoParaLeitura(v: ContratoVersaoRecord, tx: DbExecutor = db()): Promise<DocumentoAdquirido> {
    const e = await edicaoDaVersao(v.id, tx);
    if (!e) {
        if (v.status === 'ASSINADA')
            conflito('Documento legado preservado no checkpoint. Importação para BYTEA ainda não autorizada.');
        return { tipo: 'RENDERIZAR', versao: v };
    }
    if (!e.documento_revisado_id)
        conflito('Documento ainda não revisado.');
    const d = await lerDocumento(e.documento_revisado_id, tx);
    if (d.contrato_versao_id !== v.id || d.snapshot_hash !== v.snapshotHash || hashSnapshotContrato(v.snapshot) !== v.snapshotHash)
        conflito('Documento ou snapshot divergente.');
    return { tipo: 'PERSISTIDO', pdf: d.conteudo_pdf, pdfHash: d.pdf_hash, templateVersao: d.template_versao, modeloCodigo: d.template_codigo };
}
/** Só memória: devolve o PDF persistido ou renderiza o modelo oficial da versão. Nenhuma consulta. */
export function materializarDocumento(a: DocumentoAdquirido) {
    if (a.tipo === 'RENDERIZAR')
        return gerarContratoOficialPdfDaVersao(a.versao);
    return { pdf: a.pdf, pdfHash: a.pdfHash, templateVersao: a.templateVersao, modeloCodigo: a.modeloCodigo, documento: { homologadoParaProducao: true } };
}
export async function documentoParaLeitura(v: ContratoVersaoRecord, tx: DbExecutor = db()) {
    return materializarDocumento(await adquirirDocumentoParaLeitura(v, tx));
}
export async function versaoPublicaId(contratoId: string, tx: DbExecutor = db()) {
    const f = (await tx.query<{
        versao_em_preparacao_id: string | null;
        versao_vigente_id: string | null;
    }>('SELECT * FROM contrato_fluxos WHERE contrato_id=$1', [contratoId])).rows[0];
    if (!f)
        return null;
    if (f.versao_em_preparacao_id) {
        const e = await edicaoDaVersao(f.versao_em_preparacao_id, tx);
        if (e?.estado === 'AGUARDANDO_CLIENTE')
            return f.versao_em_preparacao_id;
    }
    if (f.versao_vigente_id)
        return f.versao_vigente_id;
    conflito('Contrato ainda não liberado pelo buffet.');
}
export async function registrarPendenciasDaVigencia(tx: DbExecutor, v: ContratoVersaoRecord, anterior: string | null) {
    return detectarPendenciasFinanceiras(tx,v,anterior);
}
export async function concluirFluxoCliente(tx: DbExecutor, v: ContratoVersaoRecord, validacaoId: string, context: {
    requestId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
}) {
    if((await tx.query<{status:string}>('SELECT status FROM contratos WHERE id=$1 FOR UPDATE',[v.contratoId])).rows[0]?.status==='CANCELADO')conflito('Contratação cancelada: aceite não permitido.');
    const e = await edicaoDaVersao(v.id, tx);
    if (!e || e.estado !== 'AGUARDANDO_CLIENTE' || !e.documento_revisado_id)
        conflito('Versão não liberada para aceite.');
    const d = await lerDocumento(e.documento_revisado_id, tx);
    const identity = { schemaVersao: 1, clienteId: v.snapshot.contratante.clienteId, nome: v.snapshot.contratante.nomeCompleto };
    const marca = await marcaDoContratoNaTransacao(tx, v.contratoId);
    const proof = await guardarDocumento(tx, { versaoId: v.id, categoria: 'COMPROVANTE_ASSINATURA', revisao: e.revisao, snapshotHash: v.snapshotHash, templateCodigo: 'COMPROVANTE_INTERNO_V1', usuarioId: null, pdf: comprovantePdf({ versao: v, parte: 'CLIENTE', identidade: identity, instante: v.assinadoEm!, pdfHash: d.pdf_hash, metodo: 'OTP', marca }) });
    await tx.query(`INSERT INTO contrato_assinaturas(contrato_versao_id,parte,documento_id,validacao_identidade_id,identidade_snapshot,snapshot_hash,pdf_hash,metodo,provider,assinado_em,ip,user_agent,request_id,chave_idempotencia,comprovante_documento_id)
  VALUES($1,'CLIENTE',$2,$3,$4,$5,$6,'OTP','INTERNAL',$7,$8,$9,$10,$11,$12)`, [v.id, d.id, validacaoId, identity, v.snapshotHash, d.pdf_hash, v.assinadoEm, context.ip ?? null, context.userAgent ?? null, context.requestId ?? randomUUID(), validacaoId, proof.id]);
    await gravarContratoComAssinaturas(tx, v, d, marca);
    const f = (await tx.query<{
        versao_vigente_id: string | null;
    }>('SELECT versao_vigente_id FROM contrato_fluxos WHERE contrato_id=$1 FOR UPDATE', [v.contratoId])).rows[0];
    const preparacao=await buscarRevisaoDaVersao(v.id,tx,true);
    if(preparacao)await concluirPreparacao(tx,preparacao,{...context,usuarioId:null,validacaoIdentidadeId:validacaoId});
    else if(e.dados_fonte.revisaoInicial)await aplicarRevisaoInicial(tx,v,e.dados_fonte.revisaoInicial);
    await promoverVigencia(tx, v, f.versao_vigente_id);
}
/** Promove a versão assinada a vigente (OTP e, na 124, papel do cliente): pendências, edição, fluxo e contrato. */
export async function promoverVigencia(tx: DbExecutor, v: ContratoVersaoRecord, anteriorVigente: string | null, usuarioId?: string) {
    await registrarPendenciasDaVigencia(tx, v, anteriorVigente);
    await tx.query("UPDATE contrato_edicoes SET estado='CONCLUIDA' WHERE contrato_versao_id=$1", [v.id]);
    await tx.query('UPDATE contrato_fluxos SET versao_vigente_id=$2,versao_em_preparacao_id=NULL WHERE contrato_id=$1', [v.contratoId, v.id]);
    await tx.query("UPDATE contratos SET status='ASSINADO',versao_atual=$2,assinado_em=COALESCE(assinado_em,$3::timestamptz) WHERE id=$1", [v.contratoId, v.numeroVersao, v.assinadoEm]);
    if (anteriorVigente) await reverterCreditoPorAditivo(tx, v.contratoId, v.id,
        usuarioId ? { usuarioId } : { clienteId: v.snapshot.contratante.clienteId });
}
