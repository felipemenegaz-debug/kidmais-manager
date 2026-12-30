import type { Regra } from './domain.ts';

/** Textos da porta, sem valores e sem a palavra "convidado pagante" fora da contagem. */
const FUSO = 'America/Sao_Paulo';
export const contado = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
export function gente(adultos: number, criancas: number) {
  return [adultos ? contado(adultos, 'adulto', 'adultos') : '', criancas ? contado(criancas, 'criança', 'crianças') : ''].filter(Boolean).join(' e ') || 'ninguém';
}
/** 71 meses completos = "5 anos e 11 meses". */
export function idadeEscrita(meses: number) {
  const anos = Math.floor(meses / 12), resto = meses % 12;
  return [anos ? contado(anos, 'ano', 'anos') : '', resto ? contado(resto, 'mês', 'meses') : ''].filter(Boolean).join(' e ');
}
export function contaDaCasa(r: Regra) {
  if (r.aniversariantePaga === r.familiaPaga) return r.familiaPaga ? 'Entram na conta dos pagantes' : 'Não entram na conta dos pagantes';
  return r.aniversariantePaga ? 'Só aniversariante entra na conta' : 'Só pais e irmãos entram na conta';
}
export const horaDe = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
export const diaDe = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });
const horaCurta = (h: string) => h.replace(/^0/, '').replace(':00', 'h').replace(':', 'h');
/** "Sábado, 16/01, 15h às 19h, Salão Jardim". */
export function quandoEOnde(f: { data: string | null; inicio: string | null; fim: string | null; salao: string | null }) {
  const dia = f.data ? new Date(`${f.data}T12:00:00Z`) : null;
  const semana = dia?.toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' }).replace('-feira', '');
  return [semana ? semana[0].toUpperCase() + semana.slice(1) : '', f.data ? f.data.slice(5).split('-').reverse().join('/') : 'Data não informada',
    f.inicio ? horaCurta(f.inicio) + (f.fim ? ` às ${horaCurta(f.fim)}` : '') : '', f.salao ?? ''].filter(Boolean).join(', ');
}
export const MOTIVOS = [['CONTEI_ERRADO', 'Contei errado'], ['FAMILIA_ERRADA', 'Família errada'], ['MARCACAO_REPETIDA', 'Marcação repetida']] as const;
export const motivoEscrito = (m: string | null) => MOTIVOS.find(([id]) => id === m)?.[1].toLowerCase() ?? 'na hora';
