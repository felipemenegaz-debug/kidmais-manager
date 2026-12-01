/** Partículas em faixas laterais: movimento evidente sem atravessar os textos. */
export function particulasMotion(segundos: number, largura: number, altura: number) {
  return Array.from({ length: 20 }, (_, n) => ({
    x: n % 2 ? 26 + Math.sin(segundos * 1.5 + n) * 10 : largura - 26 + Math.sin(segundos * 1.5 + n) * 10,
    y: 20 + ((n * 71 + segundos * (38 + n % 4 * 9)) % (altura - 40)),
    raio: 5 + n % 3,
    angulo: segundos * .7 + n,
  }));
}
