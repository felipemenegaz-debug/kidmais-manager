/**
 * Rodada única do ciclo embutido (166): uma rodada por vez, mas nunca presa para sempre. Se a anterior passar do teto
 * (uma promessa que nunca termina, por exemplo), a trava é considerada vencida, o fato é registrado e a próxima roda.
 * O fim tardio da rodada vencida não libera a trava da que a substituiu.
 */
export function criarRodadaUnica(executar: () => Promise<void>, opcoes: { tetoMs: number; agoraMs?: () => number; aoVencer?: () => void }) {
  const agoraMs = opcoes.agoraMs ?? (() => Date.now());
  let atual: { desde: number; marca: symbol } | null = null;
  return async function rodar(): Promise<'RODOU' | 'OCUPADA'> {
    if (atual && agoraMs() - atual.desde < opcoes.tetoMs) return 'OCUPADA';
    if (atual) opcoes.aoVencer?.();
    const minha = { desde: agoraMs(), marca: Symbol('rodada') };
    atual = minha;
    try {
      await executar();
    } finally {
      if (atual?.marca === minha.marca) atual = null;
    }
    return 'RODOU';
  };
}
