import { createHash } from 'node:crypto';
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
    /**
     * Selo opaco emitido pelo servidor: SHA-256 do convite, da razão social e do documento como estão no banco e das
     * versões e hashes vigentes dos Termos, do Aviso de Privacidade e do DPA incorporado aos Termos (tudo o que vai para a
     * declaração). A tela devolve o selo que recebeu; no aceite o servidor recalcula sob trava e, se a
     * identidade fiscal ou os textos mudaram desde a consulta, recusa (409) e exige nova marcação.
     */
    selo: string;
};
export type AceiteEmpresaTela = AceiteEmpresaExigido & { termos: { versao: string }; privacidade: { versao: string } };

export const MENSAGEM_EMPRESA_INCOMPLETA = 'Os dados da empresa estão incompletos (razão social ou CNPJ). Fale com a equipe iA.Fest para concluir o cadastro antes de aceitar.';
export const MENSAGEM_EXIGENCIA_MUDOU = 'As condições deste convite mudaram desde que você abriu a página. Recarregue a página e confira as informações.';
export const MENSAGEM_DADOS_MUDARAM = 'Os dados da empresa ou os textos legais mudaram desde que você abriu o convite. Confira as informações atualizadas e marque a caixa de novo.';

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

/** Selo do que a tela mostra (ver `AceiteEmpresaExigido.selo`). Não carrega dado legível: só o hash. */
export function seloDoAceite(conviteId: string, empresaNome: string, nomeEmpresarial: string | null, documentoFiscal: string | null) {
    const termos = versaoVigente('TERMOS_USO'), privacidade = versaoVigente('PRIVACIDADE'), dpa = versaoVigente('DPA');
    const base = JSON.stringify(['aceite-convite-gestao/v3', conviteId, empresaNome, nomeEmpresarial, documentoFiscal, termos.versao, termos.hash, privacidade.versao, privacidade.hash, dpa.versao, dpa.hash]);
    return createHash('sha256').update(base).digest('base64url');
}

/**
 * Decide se este convite pede o aceite pela empresa. `null` = não pede. Na consulta é só leitura. No aceite
 * (`travar`), o chamador já travou a empresa (FOR UPDATE), o que serializa dois representantes convidados ao mesmo
 * tempo, e aqui o cadastro fica em FOR SHARE: razão social e documento não mudam até o commit do aceite.
 */
export async function avaliarAceiteEmpresa(tx: Pick<DbExecutor, 'query'>, convite: { id: string; empresa_id: string; papel: string; empresa_nome: string }, opcoes: { travar?: boolean } = {}): Promise<AceiteEmpresaExigido | null> {
    if (convite.papel !== 'REPRESENTANTE_AUTORIZADO')
        return null;
    if (!await origemConviteInstalada(tx))
        return null;
    const jaTem = (await tx.query<{ ja_tem: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.empresa_id = $1::uuid AND m.status = 'ATIVA' AND m.papel = 'REPRESENTANTE_AUTORIZADO') AS ja_tem`,
        [convite.empresa_id])).rows[0]?.ja_tem === true;
    if (jaTem)
        return null;
    const c = (await tx.query<{ nome_empresarial: string | null; documento_fiscal: string | null }>(
        `SELECT nome_empresarial, documento_fiscal FROM plataforma_empresas_cadastro WHERE empresa_id = $1::uuid${opcoes.travar ? ' FOR SHARE' : ''}`,
        [convite.empresa_id])).rows[0];
    const nome = c?.nome_empresarial ?? null, fiscal = c?.documento_fiscal ?? null;
    const documento = documentoParaExibir(fiscal);
    return {
        razaoSocial: nome,
        documento,
        bloqueio: nome && documento ? null : MENSAGEM_EMPRESA_INCOMPLETA,
        selo: seloDoAceite(convite.id, convite.empresa_nome, nome, fiscal),
    };
}

export function paraTela(a: AceiteEmpresaExigido): AceiteEmpresaTela {
    return { ...a, termos: { versao: versaoVigente('TERMOS_USO').versao }, privacidade: { versao: versaoVigente('PRIVACIDADE').versao } };
}

/**
 * O que vai para a auditoria do aceite (sem CPF inteiro; CNPJ é dado da empresa). Também é a ÚNICA fonte do
 * comprovante: o nome da empresa e o instante gravados aqui, na transação do aceite, são os que o reenvio usa.
 */
export function declaracaoAuditada(a: AceiteEmpresaExigido, versoes: VersoesAceitas, gravado: { empresa: string; aceitoEm: string }) {
    const dpa = versaoVigente('DPA');
    return {
        origem: 'CONVITE_GESTAO' as const,
        selo: a.selo,
        empresa: gravado.empresa,
        aceitoEm: gravado.aceitoEm,
        razaoSocial: a.razaoSocial,
        documento: a.documento ? `${a.documento.rotulo} ${a.documento.texto}` : null,
        termos: versoes.TERMOS_USO,
        privacidade: versoes.PRIVACIDADE,
        acordoTratamento: { versao: dpa.versao, hash: dpa.hash, por: 'incorporação aos Termos' },
    };
}
export type DeclaracaoAuditada = ReturnType<typeof declaracaoAuditada>;
