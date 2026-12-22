import type { Lado, Nota, Situacao, Tipo } from './nota.ts';

/** Textos do histórico e da nota, iguais na ficha do buffet e no aplicativo. Sem dependência de servidor. */
const COMUNS = { FESTA_CANCELADA: 'Festa cancelada', EM_REVISAO: 'Horário em revisão', SEM_REGISTRO: 'Antes do histórico', SAIU: 'Saiu da escala', ENTROU_DEPOIS: 'Entrou depois da festa', AGUARDANDO: 'Aguardando', MARCADA: 'Marcada' };
const NOMES: Record<Lado, Record<Situacao, string>> = {
  PESSOA: { ...COMUNS, CUMPRIU: 'Você cumpriu', FALTA_SEM_AVISO: 'Falta sem aviso', DESISTIU: 'Você desistiu', DISPENSADO_PELO_BUFFET: 'O buffet dispensou você', MOTIVO_ACEITO: 'Motivo aceito' },
  BUFFET: { ...COMUNS, CUMPRIU: 'Cumpriu', FALTA_SEM_AVISO: 'Faltou sem avisar', DESISTIU: 'Desistiu', DISPENSADO_PELO_BUFFET: 'O buffet dispensou', MOTIVO_ACEITO: 'Não foi, com motivo aceito' },
};
export const nomeDaSituacao = (s: Situacao, quemVe: Lado) => NOMES[quemVe][s];
export const comAviso = (t: Tipo) => t === 'DESISTIU' || t === 'DISPENSADO_PELO_BUFFET';

/** Por que uma festa sem registro está assim. Null: o nome já diz tudo. */
export function explicacao(s: Situacao): string | null {
  if (s === 'CUMPRIU') return 'Ninguém registrou nada em 3 dias, então conta como cumprida.';
  if (s === 'AGUARDANDO') return 'Se ninguém registrar nada até 3 dias depois da festa, conta como cumprida.';
  if (s === 'SAIU') return 'Saiu da escala antes do fim da festa. Sem registro do motivo, não entra na nota.';
  if (s === 'ENTROU_DEPOIS') return 'Entrou na escala depois do fim da festa. Só conta se o buffet registrar que cumpriu.';
  if (s === 'SEM_REGISTRO') return 'Festa de antes de o histórico começar. Não entra na nota.';
  if (s === 'EM_REVISAO') return 'A festa mudou e a escala ainda não foi revista. Não entra na nota.';
  return null;
}
export const notaEscrita = (n: number) => n.toFixed(1).replace('.', ',');
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Os fatos que ficam ao lado da nota. Com mais de uma escala na mesma festa, começa pela base: "13 escalas em 5 festas: ...". O contestado fica em frase à parte, porque não entra na base. */
export function fatosDaNota(n: Nota, lado: Lado): string {
  const f = n.fatos, repete = n.escalas > n.festas, r = [repete ? plural(f.cumpridas, 'cumprida', 'cumpridas') : plural(f.cumpridas, 'festa cumprida', 'festas cumpridas')];
  if (f.faltas) r.push(plural(f.faltas, 'falta sem aviso', 'faltas sem aviso'));
  if (f.cancelamentos) r.push((lado === 'PESSOA' ? plural(f.cancelamentos, 'desistência', 'desistências') : plural(f.cancelamentos, 'dispensa', 'dispensas')) + (f.emCimaDaHora ? ` (${f.emCimaDaHora} com menos de 48 horas)` : ''));
  return (repete ? `${n.escalas} escalas em ${plural(n.festas, 'festa', 'festas')}: ` : '') + r.join(', ') + '.' + (f.contestadas ? ` ${plural(f.contestadas, 'contestação sem resposta', 'contestações sem resposta')}, fora da conta.` : '');
}
export const REGRA_DA_NOTA = [
  'Festa cumprida vale 5. Cancelar entre 7 dias e 48 horas antes vale 3, e com menos de 48 horas vale 1.',
  'Falta sem aviso ou dispensa na hora vale 0. Cancelar com mais de 7 dias, ou com motivo aceito, não conta.',
  'A nota é a média dos últimos 12 meses e aparece a partir de 5 festas diferentes. A regra é a mesma para quem trabalha e para o buffet.',
  'Festa sem registro conta como cumprida 3 dias depois. Registro contestado não conta até quem registrou responder.',
];

const ACOES = { REGISTRADO: 'registrou', CORRIGIDO: 'corrigiu para', CONTESTADO: 'contestou', MANTIDO: 'respondeu e manteve', RETIRADO: 'retirou' };
export type AcaoDoRegistro = keyof typeof ACOES;
/** Uma linha do histórico do registro: "Você contestou: Falta sem aviso". */
export const linhaDaVersao = (acao: AcaoDoRegistro, autor: Lado, tipo: Tipo, quemVe: Lado) =>
  `${autor === 'BUFFET' ? 'O buffet' : quemVe === 'PESSOA' ? 'Você' : 'A pessoa'} ${ACOES[acao]}: ${nomeDaSituacao(tipo, quemVe)}`;
