const ESPERA_PADRAO_MS = 15_000;
const ESPERA_MAXIMA_MS = 60_000;

function esperaDaSondagem(retryAfter: string | null): number {
    const valor = retryAfter?.trim() ?? '';
    if (/^\d+$/.test(valor)) return Math.min(Number(valor) * 1000, ESPERA_MAXIMA_MS);
    if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*(?:,| )/.test(valor)) {
        // O formato HTTP asctime representa UTC mesmo sem indicar o fuso.
        const dataHttp = valor.replace(
            /^(\w{3}) (\w{3}) ( \d|\d{2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/,
            (_, semana, mes, dia: string, hora, ano) => `${semana}, ${dia.trim().padStart(2, '0')} ${mes} ${ano} ${hora} GMT`,
        );
        const data = Date.parse(dataHttp);
        if (Number.isFinite(data)) return Math.min(Math.max(data - Date.now(), 0), ESPERA_MAXIMA_MS);
    }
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
        novaSondagem = setTimeout(sondar, esperaDaSondagem(resposta?.headers.get('Retry-After') ?? null));
    }

    void sondar();
    return () => {
        controle.abort();
        clearTimeout(novaSondagem);
    };
}
