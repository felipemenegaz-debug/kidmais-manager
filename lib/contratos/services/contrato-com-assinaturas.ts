import type { DbExecutor } from '../../db/contracts';
import { registrar } from '../../log/registro';
import type { MarcaContrato } from '../marca-contrato';
import { anexarRegistroAssinaturas, REGISTRO_ASSINATURAS_CODIGO } from '../documento/oficial/registro-assinaturas-pdf';
import { guardarDocumento, type DocumentoPersistido } from '../storage/postgres';

/**
 * 164: o contrato com a página das assinaturas pode ser gravado nesta base? Código novo sobre schema anterior segue como
 * antes (contrato e comprovantes separados). Coluna pelo catálogo: citar a coluna ausente derrubaria a transação.
 */
export async function contratoComAssinaturasInstalado(tx: DbExecutor): Promise<boolean> {
  return (await tx.query<{ ok: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.contrato_documentos')
       AND attname='documento_origem_id' AND NOT attisdropped) AS ok`,
  )).rows[0]?.ok === true;
}

type AssinaturaGravada = {
  parte: string; documento_id: string; pdf_hash: string; snapshot_hash: string; metodo: string;
  assinado_em: Date; identidade_snapshot: { nome?: string | null };
};

const METODOS: Record<string, string> = {
  SESSAO_REAUTENTICADA: 'Assinatura eletrônica no sistema, com a senha confirmada na hora.',
  OTP: 'Assinatura eletrônica com código de verificação enviado ao cliente.',
};

/**
 * Depois da última assinatura eletrônica, grava uma vez o contrato aceito com a página das datas. Chamada dentro da
 * transação do aceite, em SAVEPOINT: se só este arquivo falhar, a assinatura continua valendo e o erro vai para o log.
 * Só usa assinaturas do MESMO documento, versão e hash; o banco repete a conferência (trigger da 164).
 */
export async function gravarContratoComAssinaturas(
  tx: DbExecutor,
  versao: { id: string; numeroVersao: number; snapshotHash: string },
  original: Pick<DocumentoPersistido, 'id' | 'contrato_versao_id' | 'categoria' | 'revisao' | 'snapshot_hash' | 'pdf_hash' | 'conteudo_pdf'>,
  marca: MarcaContrato,
): Promise<string | null> {
  if (!await contratoComAssinaturasInstalado(tx)) return null;
  await tx.query('SAVEPOINT contrato_com_assinaturas');
  try {
    const assinaturas = (await tx.query<AssinaturaGravada>(
      `SELECT parte,documento_id,pdf_hash,snapshot_hash,metodo,assinado_em,identidade_snapshot
         FROM contrato_assinaturas WHERE contrato_versao_id=$1 ORDER BY assinado_em`, [versao.id])).rows;
    const criadoEm = (await tx.query<{ criado_em: Date }>('SELECT criado_em FROM contrato_documentos WHERE id=$1', [original.id])).rows[0]?.criado_em;
    const mesmas = assinaturas.every((a) => a.documento_id === original.id && a.pdf_hash === original.pdf_hash && a.snapshot_hash === versao.snapshotHash);
    const partes = assinaturas.map((a) => a.parte).sort().join();
    if (!criadoEm || original.contrato_versao_id !== versao.id || original.categoria !== 'CONTRATO' || !mesmas || partes !== 'CLIENTE,KIDMAIS')
      throw new Error('Assinaturas não correspondem ao documento aceito.');
    const pdf = anexarRegistroAssinaturas(original.conteudo_pdf, {
      numeroVersao: versao.numeroVersao,
      criadoEm,
      marca,
      assinaturas: assinaturas.map((a) => {
        const nome = a.identidade_snapshot.nome?.trim();
        const metodo = METODOS[a.metodo];
        if (!nome || !metodo) throw new Error('Assinatura sem nome ou método conhecido.');
        return { parte: a.parte === 'CLIENTE' ? 'CONTRATANTE' : 'CONTRATADA', nome, assinadoEm: a.assinado_em, metodo };
      }),
    });
    const d = await guardarDocumento(tx, {
      versaoId: versao.id, categoria: 'CONTRATO_ASSINADO', revisao: original.revisao, snapshotHash: versao.snapshotHash,
      templateCodigo: REGISTRO_ASSINATURAS_CODIGO, usuarioId: null, pdf, origemId: original.id,
    });
    await tx.query('RELEASE SAVEPOINT contrato_com_assinaturas');
    return d.id;
  } catch (erro) {
    await tx.query('ROLLBACK TO SAVEPOINT contrato_com_assinaturas');
    await tx.query('RELEASE SAVEPOINT contrato_com_assinaturas');
    registrar('[Kidmais contratos]', 'contrato com assinaturas não gravado', { erro }, 'erro');
    return null;
  }
}

/** O arquivo único desta versão, se existir. Não cita a coluna nova: vale também antes da 164 (aí nunca há linha). */
export async function contratoComAssinaturasDaVersao(tx: DbExecutor, versaoId: string): Promise<string | null> {
  return (await tx.query<{ id: string }>(
    "SELECT id::text AS id FROM contrato_documentos WHERE contrato_versao_id=$1::uuid AND categoria='CONTRATO_ASSINADO'", [versaoId])).rows[0]?.id ?? null;
}
