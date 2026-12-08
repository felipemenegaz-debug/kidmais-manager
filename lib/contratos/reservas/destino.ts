/**
 * Destino de agenda sem dependências (F4b): usado pelo servidor (`fontes.ts`) e pela frase do horário (`situacao.ts`),
 * que roda também nos testes unitários sem banco. O que a reserva grava e o que a ocupação compara (data `YYYY-MM-DD`,
 * horas `HH:MM:SS`).
 */
export type Destino = {
    data: string; inicio: string; fim: string;
    configuracaoId: string | null; unidadeId: string | null; salaoId: string | null;
};

/** Igualdade com nulo tratado como valor (IS NOT DISTINCT FROM): ocupação, R x E e E* x R (21.32.3). */
export function mesmoDestino(a: Destino, b: Destino) {
    return a.data === b.data && a.inicio === b.inicio && a.fim === b.fim && a.configuracaoId === b.configuracaoId
        && a.unidadeId === b.unidadeId && a.salaoId === b.salaoId;
}

/**
 * Comparação documental. `AMBOS` (S x D, 21.12.2; dúvida 14.10, padrão): salão nulo de qualquer lado é curinga.
 * `DOCUMENTO` (D x E, 21.12.1): só o salão nulo do documento é curinga; documento com salão exige E igual.
 */
export function destinoConfere(documento: Destino, outro: Destino, curinga: 'AMBOS' | 'DOCUMENTO' = 'AMBOS') {
    return documento.data === outro.data && documento.inicio === outro.inicio && documento.fim === outro.fim
        && documento.configuracaoId === outro.configuracaoId && documento.unidadeId === outro.unidadeId
        && (documento.salaoId === null || (curinga === 'AMBOS' && outro.salaoId === null) || documento.salaoId === outro.salaoId);
}

export function rotuloDestino(d: Destino) {
    const [a, m, dia] = d.data.split('-');
    return `${dia}/${m}/${a}, ${d.inicio.slice(0, 5)} às ${d.fim.slice(0, 5)}`;
}
