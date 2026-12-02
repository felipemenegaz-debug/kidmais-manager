/**
 * Termos de uso, aviso de privacidade e Acordo de Tratamento de Dados com VERSÃO registrada (E6/E10). O aceite grava
 * documento, versão e o SHA-256 do texto exato exibido (aceites_documentos_legais, 069): trocar uma vírgula muda o hash
 * e exige nova versão.
 *
 * Versão definitiva de 03/11/2026 (R-5): parte da v2 (parecer da Astra de 21/10/2026), com as decisões de Felipe de
 * 21/10 e 03/11 e a Demerzel Labs Ltda. como responsável. Sem parecer jurídico, com risco assumido por Felipe. Os
 * controles ainda não automatizados estão descritos como procedimento operacional; `marcadoresPendentes` garante que
 * nenhum marcador entre colchetes volte ao texto publicado.
 *
 * DPA: o Acordo de Tratamento de Dados é um documento versionado próprio, publicado em /acordo-de-tratamento, mas NÃO
 * tem linha própria de aceite: a tabela 069 só aceita TERMOS_USO e PRIVACIDADE (CHECK aceites_documento_check). Ele é
 * incorporado por referência aos Termos, que citam a versão e o SHA-256 completo do DPA; assim o hash do aceite dos
 * Termos (gravado com a empresa no cadastro da empresa) identifica exatamente qual DPA foi aceito. Mudar o DPA muda o
 * texto dos Termos e exige nova versão dos dois (o teste confere).
 */
import { hashDocumento, textoCanonico, type DocumentoLegal, type DocumentoPublicado, type TextoLegal } from './documentos-legais-comum.ts';
import { DPA } from './documentos-legais-dpa.ts';
import { PRIVACIDADE } from './documentos-legais-privacidade.ts';
import { TERMOS } from './documentos-legais-termos.ts';

// Os textos ficam um por arquivo (documentos-legais-dpa/-termos/-privacidade.ts) e as partes comuns em
// documentos-legais-comum.ts, para cada arquivo caber num bloco do B-14 (01/12/2026). A API pública continua aqui.
export type { DocumentoLegal, DocumentoPublicado, TextoLegal } from './documentos-legais-comum.ts';
export { IDENTIFICACAO_KIDMAIS, hashDocumento, textoCanonico } from './documentos-legais-comum.ts';

/** Tipos de marcador usados nas minutas (o texto entre colchetes começa por um destes prefixos). */
export const MARCADORES = {
    DECISAO: '[DECISÃO PENDENTE:',
    CONSENTIMENTO: '[DEPENDE DA IMPLEMENTAÇÃO DO CONSENTIMENTO]',
    CONTROLE: '[CONTROLE AINDA NÃO IMPLEMENTADO:',
    EVIDENCIA: '[EVIDÊNCIA PENDENTE:',
    AVALIACAO: '[AVALIAÇÃO JURÍDICA PENDENTE:',
} as const;

export const DOCUMENTOS: Record<DocumentoPublicado, TextoLegal> = { TERMOS_USO: TERMOS, PRIVACIDADE, DPA };
/** Documentos com linha própria de aceite (CHECK da 069). O DPA é aceito por incorporação aos Termos. */
export const DOCUMENTOS_COM_ACEITE: readonly DocumentoLegal[] = ['TERMOS_USO', 'PRIVACIDADE'];

export function versaoVigente(documento: DocumentoPublicado) {
    const d = DOCUMENTOS[documento];
    return { documento, versao: d.versao, hash: hashDocumento(d) };
}
/** Marcadores entre colchetes ainda presentes no texto, na ordem da primeira ocorrência e sem repetição. */
export function marcadoresPendentes(d: TextoLegal) {
    return [...new Set(textoCanonico(d).match(/\[[^\]\n]+\]/g) ?? [])];
}
