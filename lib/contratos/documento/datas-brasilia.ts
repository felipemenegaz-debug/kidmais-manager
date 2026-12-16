const FUSO = 'America/Sao_Paulo';

function instanteValido(instante: string | Date): Date {
  const data = typeof instante === 'string' ? new Date(instante) : instante;
  if (!Number.isFinite(data.getTime())) throw new Error('Data do contrato inválida.');
  return data;
}

/** Dia civil de Brasília em AAAA-MM-DD: às 22h de Brasília o dia em UTC já é o seguinte. */
export function diaBrasiliaIso(instante: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instanteValido(instante));
}

/** DD/MM/AAAA no dia de Brasília. */
export function diaBrasilia(instante: string | Date): string {
  const [ano, mes, dia] = diaBrasiliaIso(instante).split('-');
  return `${dia}/${mes}/${ano}`;
}

/** "DD/MM/AAAA às HH:MM:SS" no horário de Brasília. */
export function diaEHoraBrasilia(instante: string | Date): string {
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(instanteValido(instante));
  return `${diaBrasilia(instante)} às ${hora}`;
}

/** "DD/MM/AAAA às HH:MM" para telas. Data ilegível devolve null: a tela omite a linha em vez de cair. */
export function momentoBrasilia(instante: string | Date): string | null {
  return Number.isFinite(new Date(instante).getTime()) ? diaEHoraBrasilia(instante).slice(0, -3) : null;
}

/** O horário de verão foi extinto em 2019: desde então Brasília é sempre UTC-03:00. */
export const ROTULO_FUSO_BRASILIA = 'Horários de Brasília (UTC-03:00)';
