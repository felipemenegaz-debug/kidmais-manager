/**
 * Motivo da liberação de unidades (U1, migration 138): UMA regra de aparar e de medir, a mesma no CHECK SQL, no serviço e
 * no formulário da ficha. Módulo puro (sem banco), para a ficha (cliente) importar sem levar o resolvedor.
 *
 * Bordas: exatamente o que o String.prototype.trim() do JavaScript remove (espaço, tab, quebras de linha, VT, FF, NBSP,
 * BOM, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000). A expressão abaixo é copiada, byte a byte, no
 * CHECK kidmais_138_motivo_ck (regexp_replace do PostgreSQL, que entende \uXXXX dentro de colchetes); um teste confere
 * o texto da migration e outro confere, ponto a ponto do plano básico, que a classe é igual ao trim().
 */
export const BORDA_MOTIVO = '[\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]';
/** Padrão completo usado nos dois lados: bordas no início OU no fim (com a flag g). */
export const APARAR_MOTIVO = `^${BORDA_MOTIVO}+|${BORDA_MOTIVO}+$`;
const aparar = new RegExp(APARAR_MOTIVO, 'g');

export const MOTIVO_MIN = 5;
/**
 * Máximo em pontos de código: 250 é decisão do coordenador da U1 (30/11/2026) para a auditoria nunca cortar o motivo.
 * 250 e não 500: a auditoria do painel (sanitizarAuditoria, lib/desenvolvedor/auditoria.ts)
 * corta strings acima de 500 unidades UTF-16, e um ponto de código ocupa no máximo 2 unidades. Com 250 pontos, o motivo
 * tem no máximo 500 unidades e chega INTEIRO à justificativa auditada (o histórico não perde o motivo da ação anterior).
 */
export const MOTIVO_MAX = 250;
/** Limite da auditoria em unidades UTF-16 que o MOTIVO_MAX respeita por construção (2 × MOTIVO_MAX). */
export const MOTIVO_MAX_UTF16 = 500;
export const normalizarMotivo = (motivo: string) => motivo.replace(aparar, '');
/** Tamanho em pontos de código (o char_length do PostgreSQL), não em unidades UTF-16. */
export const tamanhoEmPontos = (texto: string) => [...texto].length;
export const motivoValido = (motivo: string) => {
    // U+0000 não cabe numa coluna text do PostgreSQL: recusado aqui, na validação, e não na gravação (dentro da transação).
    if (motivo.includes('\u0000')) return false;
    const normalizado = normalizarMotivo(motivo);
    const n = tamanhoEmPontos(normalizado);
    // O teto UTF-16 decorre do MOTIVO_MAX (≤ 2 unidades por ponto); conferido também aqui, de forma explícita.
    return n >= MOTIVO_MIN && n <= MOTIVO_MAX && normalizado.length <= MOTIVO_MAX_UTF16;
};
