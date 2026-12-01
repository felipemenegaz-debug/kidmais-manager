const CODIGO = /^[A-Z][A-Z0-9_]+$/;

/** Código técnico derivado do nome. O usuário não digita este campo. */
export function codigoDeNome(nome: string, usados: readonly string[] = []) {
    const semAcento = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    let base = semAcento.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_+/g, '_');
    base = base.replace(/^[^A-Z]+/, '');
    if (base.length < 2 || !CODIGO.test(base))
        base = 'PACOTE';
    base = base.slice(0, 50);
    const ocupados = new Set(usados);
    if (!ocupados.has(base))
        return base;
    for (let indice = 2; indice < 1000; indice += 1) {
        const sufixo = `_${indice}`;
        const candidato = `${base.slice(0, 50 - sufixo.length)}${sufixo}`;
        if (CODIGO.test(candidato) && !ocupados.has(candidato))
            return candidato;
    }
    return 'PACOTE_NOVO';
}
