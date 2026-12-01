/** A festa continua gravada em minutos. A tela só mostra horas e quartos de hora. */
export function formatarDuracaoFesta(total: number | null | undefined) {
    if (total == null || !Number.isInteger(total) || total <= 0)
        return '';
    const horas = Math.floor(total / 60);
    const minutos = total % 60;
    if (minutos === 0)
        return `${horas}h`;
    return `${horas}h${String(minutos).padStart(2, '0')}min`;
}

export function partesDaDuracao(total: number | null | undefined) {
    if (total == null || !Number.isInteger(total) || total <= 0)
        return { horas: '', minutos: '00' };
    return {
        horas: String(Math.floor(total / 60)),
        minutos: String(total % 60).padStart(2, '0'),
    };
}

/** Converte o par da tela de volta para o inteiro que a API já grava. */
export function duracaoEmMinutos(horas: string, minutos: string) {
    const horasTexto = horas.trim();
    if (!horasTexto && (minutos === '' || minutos === '00' || minutos === '0'))
        return null;
    if (horasTexto && !/^\d{1,2}$/.test(horasTexto))
        return null;
    const horasNumero = horasTexto ? Number(horasTexto) : 0;
    if (!/^\d{1,2}$/.test(minutos))
        return null;
    const minutosNumero = Number(minutos);
    if (minutosNumero > 59)
        return null;
    const total = horasNumero * 60 + minutosNumero;
    if (total <= 0 || total > 1440)
        return null;
    return total;
}
