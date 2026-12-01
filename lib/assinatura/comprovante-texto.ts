/**
 * Texto do comprovante da contratação (grupo B, 096): sem dependências de servidor, usado na tela, na impressão e no
 * e-mail. Só dados do próprio contratante (documento mascarado) e da oferta.
 */
export type DocumentoComprovante = 'TERMOS_USO' | 'PRIVACIDADE' | 'DPA';
export type Contratante = { tipo: 'PF' | 'PJ'; nome: string | null; nomeComercial: string | null; documento: string | null };
export type Comprovante = {
    contratacaoId: string; registradoEm: string; contratante: Contratante;
    condicoes: { ofertaId: string; plano: string; ciclo: string; catalogoVersao: string; valorRegularCentavos: number; descontoPercentual: number; valorFinalCentavos: number;
        fundador: { reservada: boolean; pagueAte: string | null } | null };
    documentos: { documento: DocumentoComprovante; versao: string; hash: string }[];
    fornecedora: string; emailEnviadoEm: string | null; emailFalhouEm: string | null;
};

const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHoraBrasilia = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
export const TITULO_DOCUMENTO: Record<DocumentoComprovante, string> = { TERMOS_USO: 'Termos de uso', PRIVACIDADE: 'Aviso de privacidade', DPA: 'Acordo de Tratamento de Dados' };
/** Aceite dos Termos (com o Acordo incorporado) e ciência do Aviso: papéis distintos (revisão 00cecac, P2-B1). */
export const PAPEL_DOCUMENTO: Record<DocumentoComprovante, string> = { TERMOS_USO: 'aceito', DPA: 'aceito, integra os Termos de uso', PRIVACIDADE: 'ciência' };
/** Página pública com o texto integral arquivado de uma versão (096). */
export const linkVersao = (d: { documento: DocumentoComprovante; versao: string }) => `/documentos/${d.documento.toLowerCase()}/${d.versao}`;

export function linhaContratante(c: Contratante) {
    const doc = c.documento ? `, ${c.tipo === 'PF' ? 'CPF' : 'CNPJ'} ${c.documento}` : '';
    const buffet = c.nomeComercial && c.nomeComercial !== c.nome ? ` (buffet ${c.nomeComercial})` : '';
    return `${c.nome ?? '—'}${doc}${buffet}${c.tipo === 'PF' ? ', pessoa física em nome próprio' : ''}`;
}

/**
 * Termos a partir dos quais o comprovante cita os 20% do 13º mês em diante (decisão de Felipe, 01/12/2026). Comprovante de
 * aceite anterior continua com o texto da época: ele é retrato do que foi aceito.
 */
export const TERMOS_FUNDADOR_CONTINUIDADE = '2026-12-01-termos';
export const LINHA_FUNDADOR_CONTINUIDADE = 'Depois dos 12 meses com 40% de desconto, vale a regra dos Termos de uso: 20% de desconto sobre o preço vigente do plano enquanto a assinatura continuar ativa, sem interrupção; quem contratar de novo depois de uma interrupção paga o preço do plano depois dos 12 meses originais.';

export function linhasComprovante(c: Comprovante) {
    const k = c.condicoes;
    const linhas = [
        `Recebemos sua confirmação em ${dataHoraBrasilia(c.registradoEm)} (horário de Brasília).`,
        `Prestadora: ${c.fornecedora}.`,
        `Contratante: ${linhaContratante(c.contratante)}.`,
        `Oferta ${k.ofertaId}: plano ${k.plano.toLowerCase()}, ${k.ciclo === 'ANUAL' ? 'anual' : 'mensal'}, ${reais(k.valorFinalCentavos)}${k.ciclo === 'ANUAL' ? ' por ano' : ' por mês'}${k.descontoPercentual ? ` (${k.descontoPercentual}% de desconto Fundador sobre ${reais(k.valorRegularCentavos)})` : ''}. A assinatura renova ao fim de cada ciclo até ser cancelada.`,
    ];
    const termos = c.documentos.find(d => d.documento === 'TERMOS_USO');
    // Versões no formato AAAA-MM-DD-sufixo: a comparação de texto segue a data.
    if (k.descontoPercentual > 0 && termos && termos.versao >= TERMOS_FUNDADOR_CONTINUIDADE) linhas.push(LINHA_FUNDADOR_CONTINUIDADE);
    if (k.fundador?.reservada)
        linhas.push(k.fundador.pagueAte
            ? `A condição Fundador está reservada: pague até ${k.fundador.pagueAte.split('-').reverse().join('/')}, fim do dia (23h59, horário de Brasília). O benefício começa com a confirmação do pagamento.`
            : 'A condição Fundador está reservada; o benefício começa com a confirmação do pagamento.');
    for (const d of c.documentos)
        linhas.push(`${TITULO_DOCUMENTO[d.documento]} (${PAPEL_DOCUMENTO[d.documento]}): versão ${d.versao}, impressão digital ${d.hash} (texto integral em ${linkVersao(d)}).`);
    linhas.push('Cancelamento, devolução e seus direitos legais: Termos de uso, seção “Cancelamento e devolução”.');
    return linhas;
}
