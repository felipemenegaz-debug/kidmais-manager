import { createHash } from 'node:crypto';

// Tipos, identificação, canal, texto canônico e hash dos documentos legais (parte de documentos-legais.ts, separada em 01/12/2026 para cada arquivo caber num bloco do B-14: o texto foi
// movido sem mudar um caractere; o hash do aceite cobre o texto canônico, não o arquivo). Importe sempre de documentos-legais.ts.
export type DocumentoLegal = 'TERMOS_USO' | 'PRIVACIDADE';
/** Documentos publicados. Só os de `DocumentoLegal` têm linha própria em aceites_documentos_legais. */
export type DocumentoPublicado = DocumentoLegal | 'DPA';
type Tabela = { colunas: string[]; linhas: string[][] };
/** `id` é só a âncora da página (fora do hash); a tabela entra no hash, linha a linha, depois dos parágrafos. */
type Secao = { titulo: string; id?: string; paragrafos: string[]; tabela?: Tabela };
export type TextoLegal = { documento: DocumentoPublicado; titulo: string; versao: string; minuta: boolean; rota: string; secoes: Secao[] };

export const CANAL = 'contato@demerzellabs.com.br';
/** Identificação da prestadora (Demerzel Labs), conforme o comprovante de inscrição no CNPJ (Receita Federal, 03/11/2026). Literais: o hash do aceite cobre o texto. O nome da constante segue o usado pelo comprovante da assinatura. */
export const IDENTIFICACAO_KIDMAIS = 'Demerzel Labs Ltda., CNPJ 69.938.612/0001-26, com sede no SCRN 704/705, Bloco D, Loja 12, Asa Norte, Brasília/DF, CEP 70730-640';
export const RESPONSAVEL = IDENTIFICACAO_KIDMAIS;

/** Texto canônico (o que o hash cobre): título, versão e seções, sem formatação de tela. Tabelas: uma linha por linha. */
export function textoCanonico(d: TextoLegal) {
    return [d.titulo, `Versão ${d.versao}`, ...d.secoes.flatMap((s) => [
        s.titulo, ...s.paragrafos, ...(s.tabela ? [s.tabela.colunas, ...s.tabela.linhas].map((l) => l.join(' | ')) : []),
    ])].join('\n');
}
export function hashDocumento(d: TextoLegal) {
    return createHash('sha256').update(textoCanonico(d), 'utf8').digest('hex');
}
