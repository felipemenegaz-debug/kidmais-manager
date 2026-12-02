/**
 * Limite de unidades por plano, sem dependência de banco: fonte única para o código (limites-unidades.ts) e para o site
 * (lib/site/catalogo.ts). Premium inclui 3 unidades; acima disso, cada unidade é extra (R$ 147/mês) e entra pela liberação
 * da plataforma (decisão de Felipe, 02/12/2026, que substitui a de 01/12 com unidades ilimitadas).
 */
export const UNIDADES_INCLUIDAS_PREMIUM = 3;
/** Primeira unidade cobrada como extra no Premium. */
export const PRIMEIRA_UNIDADE_EXTRA_PREMIUM = UNIDADES_INCLUIDAS_PREMIUM + 1;

/**
 * Limite do plano (informativo): null = sem limite (só a empresa isenta). O limite não é permissão: criar continua exigindo a
 * liberação ativa da plataforma (pode_criar) e uso < unidades autorizadas.
 */
export const LIMITE_UNIDADES: Readonly<Record<'essencial' | 'profissional' | 'premium', number | null>> =
    Object.freeze({ essencial: 1, profissional: 1, premium: UNIDADES_INCLUIDAS_PREMIUM });
