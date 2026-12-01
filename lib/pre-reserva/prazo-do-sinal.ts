// Prazo informativo do sinal para a família (plano r3.1, S2, §5.2). Módulo puro: nada expira e nada é renovado.

const HORA = 3_600_000;

/** prazo = min(aceito_em + 24 h, inicio_evento − 24 h), calculado no servidor. */
export function prazoDoSinal(aceitoEm: Date, inicioEvento: Date): Date {
  return new Date(Math.min(aceitoEm.getTime() + 24 * HORA, inicioEvento.getTime() - 24 * HORA));
}

const FORMATO_SP = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function diaHoraSP(instante: Date) {
  const p = Object.fromEntries(FORMATO_SP.formatToParts(instante).map(x => [x.type, x.value]));
  return `${p.day}/${p.month} às ${p.hour}:${p.minute}`;
}

export const TEXTO_PRAZO_PASSADO = 'O horário sugerido para o pagamento já passou. O buffet ainda pode confirmar se a data estiver livre e faltarem pelo menos 24 horas para a festa. Se não der, o valor é devolvido em até 2 dias úteis. Se você já pagou, envie o comprovante aqui.';

/** Texto do prazo (§5.2). Não promete devolução por atraso nem garantia por pagar no prazo. */
export function textoDoPrazo(prazo: Date, agora: Date): { vencido: boolean; texto: string } {
  if (prazo.getTime() <= agora.getTime()) return { vencido: true, texto: TEXTO_PRAZO_PASSADO };
  return {
    vencido: false,
    texto: `Pague o sinal até ${diaHoraSP(prazo)} e envie o comprovante aqui. O sinal só segura a data quando o buffet confirma o pagamento com a data ainda livre e com pelo menos 24 horas de antecedência da festa. Se isso não acontecer, o valor é devolvido em até 2 dias úteis.`,
  };
}
