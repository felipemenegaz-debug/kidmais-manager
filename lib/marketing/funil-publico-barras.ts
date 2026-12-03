// Parte pura das barras do funil público, separada para o componente cliente não carregar SQL nem regras do servidor.
/**
 * Barras proporcionais à 1ª etapa (plano r2; Astra r3 P3). Sem 1ª etapa positiva, a referência passa a ser o maior
 * valor conhecido. Volume acima da referência fica em 100%. Zero e "—" não desenham barra (null = sem barra).
 */
export function larguraBarra(valor: number | null, referencia: number): number | null {
  if (valor === null || valor <= 0 || referencia <= 0) return null;
  return Math.min(100, (valor / referencia) * 100);
}
export function referenciaDasBarras(etapas: readonly { site: number | null; banco: number | null }[]): number {
  const primeira = etapas[0]?.site ?? null;
  if (primeira !== null && primeira > 0) return primeira;
  return Math.max(0, ...etapas.flatMap((e) => [e.site ?? 0, e.banco ?? 0]));
}
