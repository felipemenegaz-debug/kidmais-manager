/** C2: regras puras da faixa e da tabela "Pix a confirmar" (sem React, para testar o comportamento). */
export type EstadoPix = 'PRONTO' | 'CONFERIR';

/** Uma parcela pode ter linhas de duas cobranças: PRONTO vence, em qualquer ordem (como pixAConfirmarPorParcela no servidor). */
export function estadoPorParcela(linhas: ReadonlyArray<{ parcelaId: string; tipo: EstadoPix; sugestao: unknown }>) {
  const mapa = new Map<string, EstadoPix>();
  for (const l of linhas) {
    if (l.tipo === 'PRONTO' && l.sugestao) mapa.set(l.parcelaId, 'PRONTO');
    else if (!mapa.has(l.parcelaId)) mapa.set(l.parcelaId, 'CONFERIR');
  }
  return mapa;
}

/** Basta uma das duas leituras dizer PRONTO para a baixa manual ficar travada. */
export const pixProntoNaParcela = (naFaixa: EstadoPix | undefined, naParcela: EstadoPix | null | undefined) => naFaixa === 'PRONTO' || naParcela === 'PRONTO';

/** Só a leitura mais recente vale: `comecar()` devolve quem responde se aquela leitura ainda é a última. */
export function criarUltimaLeitura() {
  let ultima = 0;
  return { comecar() { const vez = ++ultima; return () => vez === ultima; } };
}
