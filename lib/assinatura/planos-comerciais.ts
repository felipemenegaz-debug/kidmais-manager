/**
 * Oferta aprovada para novos contratos. Compartilhada com a vitrine, sem banco ou efeitos.
 * Não substitui o preço do legado UNICO nem habilita checkout/recursos por si só.
 * Condição Fundador só poderá ser usada pelo checkout após concessão persistida no servidor.
 */
export const condicoesComerciais = {
    versao: '2026-10-20',
    testeDias: 15,
    multiplicadorAnual: 10,
    /**
     * Decisão de Felipe (01/12/2026): 40% nos 12 primeiros meses e, do 13º em diante, 20% enquanto a assinatura continuar
     * ativa sem interrupção (`descontoContinuidadePercentual`).
     */
    fundador: { descontoPercentual: 40, meses: 12, vagas: 20, descontoContinuidadePercentual: 20 },
} as const;

export const planosComerciais = {
    essencial: { nome: 'Essencial', mensalCentavos: 19700, limiteUsuarios: 3 },
    profissional: { nome: 'Profissional', mensalCentavos: 39700, limiteUsuarios: 10 },
    premium: { nome: 'Premium', mensalCentavos: 69700, limiteUsuarios: null },
} as const;

export type PlanoComercialId = keyof typeof planosComerciais;
export type CicloComercial = 'mensal' | 'anual';

export function planoComercialValido(valor: unknown): valor is PlanoComercialId {
    return typeof valor === 'string' && Object.hasOwn(planosComerciais, valor);
}

/** Cálculo, não autorização de desconto. Não receber a condição diretamente do navegador. */
export function valorComercial(plano: PlanoComercialId, ciclo: CicloComercial, fundador = false): number {
    if (!planoComercialValido(plano) || (ciclo !== 'mensal' && ciclo !== 'anual'))
        throw new Error('Plano ou ciclo comercial inválido.');
    if (typeof fundador !== 'boolean')
        throw new Error('Condição comercial inválida.');
    const base = planosComerciais[plano].mensalCentavos * (ciclo === 'anual' ? condicoesComerciais.multiplicadorAnual : 1);
    return Math.round(base * (fundador ? 100 - condicoesComerciais.fundador.descontoPercentual : 100) / 100);
}

/**
 * Valor do Fundador do 13º mês em diante, sobre o valor cheio GRAVADO na contratação (nunca recalculado pelo catálogo atual).
 * Conta fixa e determinística, com o mesmo arredondamento do CHECK da 074a.
 */
export function valorContinuidadeFundador(valorRegularCentavos: number): number {
    if (!Number.isSafeInteger(valorRegularCentavos) || valorRegularCentavos <= 0)
        throw new Error('Valor regular inválido.');
    return Math.round(valorRegularCentavos * (100 - condicoesComerciais.fundador.descontoContinuidadePercentual) / 100);
}

/**
 * Valor do Fundador depois dos 12 meses: 20% sobre o cheio gravado; na recontratação depois de uma interrupção
 * (recontratacao-fundador.ts), o cheio gravado.
 */
export function valorPosBeneficioFundador(valorRegularCentavos: number, recontratada = false): number {
    if (typeof recontratada !== 'boolean') throw new Error('Sinal de recontratação inválido.');
    const continuidade = valorContinuidadeFundador(valorRegularCentavos); // também valida o valor cheio
    return recontratada ? valorRegularCentavos : continuidade;
}
