import type { DbExecutor } from '../db/contracts';
import { versaoVigente } from '../cadastro/documentos-legais.ts';
import { origemConviteInstalada, type VersoesAceitas } from '../cadastro/aceites-legais.ts';
import { mascararDocumento } from './validacao.ts';

/**
 * Aceite dos Termos de Uso e do Aviso de Privacidade EM NOME DA EMPRESA no convite da Gestão (F1, 149).
 *
 * Quem aceita: só o primeiro representante, isto é, convite do papel REPRESENTANTE_AUTORIZADO (criado pelo Painel do
 * Desenvolvedor) numa empresa que ainda não tem nenhum representante ATIVO. O servidor recalcula isso a cada consulta
 * e, no aceite, depois das travas da empresa e do convite; nada vem do navegador. Convite comum de equipe não pede o
 * aceite. Sem a 149 instalada, nunca pede (o convite funciona como antes).
 *
 * O DPA entra por incorporação aos Termos (o texto dos Termos cita a versão e o SHA-256 do DPA).
 */
export type DocumentoExibido = { rotulo: 'CNPJ' | 'CPF'; texto: string };
export type AceiteEmpresaExigido = {
    razaoSocial: string | null;
    documento: DocumentoExibido | null;
    /** Preenchido quando o aceite não pode ser feito agora (dados da empresa incompletos). */
    bloqueio: string | null;
};
export type AceiteEmpresaTela = AceiteEmpresaExigido & { termos: { versao: string }; privacidade: { versao: string } };

export const MENSAGEM_EMPRESA_INCOMPLETA = 'Os dados da empresa estão incompletos (razão social ou CNPJ). Fale com a equipe iA.Fest para concluir o cadastro antes de aceitar.';

/** CNPJ aparece inteiro e formatado (dado público da empresa); CPF de titular pessoa física aparece mascarado. */
export function documentoParaExibir(documento: string | null): DocumentoExibido | null {
    if (!documento) return null;
    if (/^\d{11}$/.test(documento)) return { rotulo: 'CPF', texto: mascararDocumento(documento)! };
    if (documento.length === 14) return { rotulo: 'CNPJ', texto: documento.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5') };
    return { rotulo: 'CNPJ', texto: documento };
}

/** Texto exato da caixa (D-AC-4, recomendação do agente; decisão de Felipe). */
export function textoDaCaixa(a: AceiteEmpresaTela) {
    const doc = a.documento ? `, ${a.documento.rotulo} ${a.documento.texto}` : '';
    return `Li e aceito os Termos de Uso (versão ${a.termos.versao}) e o Aviso de Privacidade (versão ${a.privacidade.versao}), em nome de ${a.razaoSocial ?? '—'}${doc}.`;
}

/**
 * Decide se este convite pede o aceite pela empresa. `null` = não pede. Leitura só; no aceite, o chamador já travou a
 * empresa (FOR UPDATE), o que serializa dois representantes convidados ao mesmo tempo.
 */
export async function avaliarAceiteEmpresa(tx: Pick<DbExecutor, 'query'>, convite: { empresa_id: string; papel: string }): Promise<AceiteEmpresaExigido | null> {
    if (convite.papel !== 'REPRESENTANTE_AUTORIZADO')
        return null;
    if (!await origemConviteInstalada(tx))
        return null;
    const r = (await tx.query<{ ja_tem: boolean; nome_empresarial: string | null; documento_fiscal: string | null }>(
        `SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.empresa_id = $1::uuid AND m.status = 'ATIVA' AND m.papel = 'REPRESENTANTE_AUTORIZADO') AS ja_tem,
                c.nome_empresarial, c.documento_fiscal
           FROM (SELECT 1) x LEFT JOIN plataforma_empresas_cadastro c ON c.empresa_id = $1::uuid`, [convite.empresa_id])).rows[0];
    if (!r || r.ja_tem)
        return null;
    const documento = documentoParaExibir(r.documento_fiscal);
    return {
        razaoSocial: r.nome_empresarial,
        documento,
        bloqueio: r.nome_empresarial && documento ? null : MENSAGEM_EMPRESA_INCOMPLETA,
    };
}

export function paraTela(a: AceiteEmpresaExigido): AceiteEmpresaTela {
    return { ...a, termos: { versao: versaoVigente('TERMOS_USO').versao }, privacidade: { versao: versaoVigente('PRIVACIDADE').versao } };
}

/** O que vai para a auditoria do aceite (sem CPF inteiro; CNPJ é dado da empresa). */
export function declaracaoAuditada(a: AceiteEmpresaExigido, versoes: VersoesAceitas) {
    const dpa = versaoVigente('DPA');
    return {
        origem: 'CONVITE_GESTAO' as const,
        razaoSocial: a.razaoSocial,
        documento: a.documento ? `${a.documento.rotulo} ${a.documento.texto}` : null,
        termos: versoes.TERMOS_USO,
        privacidade: versoes.PRIVACIDADE,
        acordoTratamento: { versao: dpa.versao, hash: dpa.hash, por: 'incorporação aos Termos' },
    };
}
