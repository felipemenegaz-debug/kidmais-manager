const ESPERA_MINIMA_MS = 5_000;
const ESPERA_PADRAO_MS = 15_000;
const ESPERA_MAXIMA_MS = 60_000;

function esperaDaSondagem(retryAfter: string | null): number {
    if (retryAfter !== null && /^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
    return ESPERA_PADRAO_MS;
}

export function iniciarSondagemVisitas(
    sondarDisponibilidade: (signal: AbortSignal) => Promise<Response>,
    atualizarDisponibilidade: (disponivel: boolean) => void,
): () => void {
    const controle = new AbortController();
    let novaSondagem: ReturnType<typeof setTimeout> | undefined;

    async function sondar() {
        let resposta: Response | null;
        try {
            resposta = await sondarDisponibilidade(controle.signal);
        } catch {
            resposta = null;
        }
        if (controle.signal.aborted) return;
        atualizarDisponibilidade(resposta?.status === 204);
        if (resposta && resposta.status < 500 && resposta.status !== 408 && resposta.status !== 429) return;
        const espera = esperaDaSondagem(resposta?.headers.get('Retry-After') ?? null);
        if (espera > ESPERA_MAXIMA_MS) return;
        novaSondagem = setTimeout(sondar, Math.max(espera, ESPERA_MINIMA_MS));
    }

    void sondar();
    return () => {
        controle.abort();
        clearTimeout(novaSondagem);
    };
}
