export type Navegar = (destino: string) => void;

/**
 * Troca de tela das páginas públicas. Na página embutida, cada troca carrega o documento de novo
 * (location.assign/replace) em vez da navegação cliente do App Router: o navegador só confere a permissão de iframe
 * (frame-ancestors) ao carregar um documento. Se o buffet tirar o site da lista, a próxima tela já é recusada. Fora do
 * iframe segue o router, sem recarregar.
 */
export function navegacaoPublica(embutida: boolean, router: { push: Navegar; replace: Navegar }): { push: Navegar; replace: Navegar } {
  if (!embutida) return { push: (d) => router.push(d), replace: (d) => router.replace(d) };
  return { push: (d) => window.location.assign(d), replace: (d) => window.location.replace(d) };
}
