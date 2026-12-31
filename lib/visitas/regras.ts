import { adicionarDiasIso } from '../disponibilidade/services/horario.utils.ts';

/**
 * Regras da visita (189), sem banco. Datas e horas são as de Brasília: `Agora` vem do banco, nunca do navegador.
 */
export const TIPOS_VISITA = ['VISITA', 'DEGUSTACAO'] as const;
export type TipoVisita = (typeof TIPOS_VISITA)[number];
/** `epoch` em milissegundos, com a fração do banco: o instante real; data e minutos do dia em Brasília. */
export type Agora = { data: string; minutos: number; epoch: number };
export type Horario = { data: string; inicio: string; fim: string };
/** `id`: a mesma visita pode ocupar dois horários (o atual e a troca pedida) e conta uma vez onde eles se encontram. */
export type Intervalo = { data: string; inicio: number; fim: number; id?: string };
export type Configuracao = {
  duracaoMin: number; folgaMin: number; vagas: number; antecedenciaDias: number; janelaDias: number; festaImpede: boolean; margemFestaMin: number;
  /** Texto puro para todas as famílias, na página do pedido (fatia 3). */
  recado: string | null;
  periodos: ReadonlyArray<{ dia: number; inicio: string; fim: string }>; diasFechados: readonly string[];
};
/** O mesmo limite da 189 (kidmais189_config_recado). */
export const RECADO_HORARIOS_MAX = 200;
export const PADRAO: Configuracao = { duracaoMin: 45, folgaMin: 15, vagas: 1, antecedenciaDias: 1, janelaDias: 30, festaImpede: true, margemFestaMin: 60, recado: null, periodos: [], diasFechados: [] };

const HORA = 3_600_000;
/** D-VI-4: 48 horas, ou 3 horas antes da visita, o que vier primeiro. */
export const PRAZO_RESPOSTA_H = 48;
export const RESPOSTA_ANTES_H = 3;
/** Pedido da família: o buffet precisa de pelo menos uma hora para responder antes do vencimento. */
export const ANTECEDENCIA_MINIMA_H = RESPOSTA_ANTES_H + 1;
export const DIAS_LINK_ABERTO = 30;

/** Minutos do dia; aceita 24:00 (fim de festa à meia-noite). */
export const minutos = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
export const hora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const diaDaSemana = (data: string) => new Date(`${data}T12:00:00Z`).getUTCDay();
const dias = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / (24 * HORA));
/** Instante do horário, contado a partir do minuto do agora do banco (os segundos ficam de fora da conta). */
export const instante = (agora: Agora, data: string, m: number) => agora.epoch - agora.epoch % 60_000 + (dias(agora.data, data) * 1440 + m - agora.minutos) * 60_000;
export const passou = (agora: Agora, h: Pick<Horario, 'data' | 'inicio'>) => instante(agora, h.data, minutos(h.inicio)) <= agora.epoch;
export const prazoDeResposta = (agora: Agora, h: Pick<Horario, 'data' | 'inicio'>) =>
  new Date(Math.min(agora.epoch + PRAZO_RESPOSTA_H * HORA, instante(agora, h.data, minutos(h.inicio)) - RESPOSTA_ANTES_H * HORA));

/** Horários de um dia pela configuração, sem olhar ocupação. */
export function gradeDoDia(c: Configuracao, data: string): Horario[] {
  if (c.diasFechados.includes(data)) return [];
  const dia = diaDaSemana(data), passo = c.duracaoMin + c.folgaMin;
  return c.periodos.filter(p => p.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio)).flatMap(p => {
    const lista: Horario[] = [];
    for (let i = minutos(p.inicio); i + c.duracaoMin <= minutos(p.fim); i += passo) lista.push({ data, inicio: hora(i), fim: hora(i + c.duracaoMin) });
    return lista;
  });
}

export type Ocupacao = { festas: readonly Intervalo[]; bloqueios: readonly Intervalo[]; visitas: readonly Intervalo[] };
export type Impedimento = 'FESTA' | 'BLOQUEIO' | 'LOTADO';
/** Minutos contínuos: a festa que acaba à meia-noite ainda alcança, com a margem, a madrugada seguinte. */
const cruza = (o: Intervalo, data: string, inicio: number, fim: number, margem = 0) => {
  const desvio = dias(data, o.data) * 1440;
  return o.inicio + desvio - margem < fim && o.fim + desvio + margem > inicio;
};

/** A festa, com a margem do buffet, alcança o horário (regra 7). */
export const festaNoHorario = (c: Pick<Configuracao, 'festaImpede' | 'margemFestaMin'>, h: Horario, festas: readonly Intervalo[]) =>
  c.festaImpede && festas.some(f => cruza(f, h.data, minutos(h.inicio), minutos(h.fim), c.margemFestaMin));

/** O que impede o horário; null = livre. A família nunca recebe o motivo (regra 9). */
export function impedimento(c: Configuracao, h: Horario, o: Ocupacao): Impedimento | null {
  const inicio = minutos(h.inicio), fim = minutos(h.fim);
  if (o.bloqueios.some(b => cruza(b, h.data, inicio, fim))) return 'BLOQUEIO';
  if (festaNoHorario(c, h, o.festas)) return 'FESTA';
  return new Set(o.visitas.filter(v => cruza(v, h.data, inicio, fim, c.folgaMin)).map(v => v.id ?? v)).size >= c.vagas ? 'LOTADO' : null;
}

export const janela = (c: Configuracao, agora: Agora) => ({ de: adicionarDiasIso(agora.data, c.antecedenciaDias), ate: adicionarDiasIso(agora.data, c.janelaDias) });

/** `equipe`: quem marca pelo painel não depende da antecedência, só de o horário ainda não ter começado. A família pode pedir com 4 horas exatas. */
export function horariosLivres(c: Configuracao, agora: Agora, o: Ocupacao, equipe = false): Horario[] {
  const { de, ate } = janela(c, agora), lista: Horario[] = [];
  const cabe = (t: number) => equipe ? t > agora.epoch : t >= agora.epoch + ANTECEDENCIA_MINIMA_H * HORA;
  for (let data = equipe ? agora.data : de; data <= ate; data = adicionarDiasIso(data, 1))
    for (const h of gradeDoDia(c, data)) if (cabe(instante(agora, data, minutos(h.inicio))) && !impedimento(c, h, o)) lista.push(h);
  return lista;
}

export type SituacaoGravada = 'PEDIDA' | 'CONFIRMADA' | 'RECUSADA' | 'CANCELADA' | 'REALIZADA' | 'FALTOU';
export type SituacaoReal = 'AGUARDANDO' | 'OUTRO_HORARIO' | 'CONFIRMADA' | 'TROCA_PEDIDA' | 'NAO_MARCADA' | 'RECUSADA' | 'CANCELADA' | 'REALIZADA' | 'FALTOU';
/**
 * A situação que vale agora. O vencimento é lido, nunca gravado, e nunca aprova (regra 20). NAO_MARCADA: venceu, ou o cartão saiu do funil
 * (spam, arquivado, perdido) antes da visita.
 */
export function situacaoReal(v: { situacao: SituacaoGravada; venceEm: Date | null; novaPor: 'BUFFET' | 'FAMILIA' | null; novaVenceEm: Date | null; cartaoAberto: boolean }, agora: Agora): SituacaoReal {
  if (v.situacao !== 'PEDIDA' && v.situacao !== 'CONFIRMADA') return v.situacao;
  if (!v.cartaoAberto) return 'NAO_MARCADA';
  const novaVale = v.novaPor !== null && v.novaVenceEm!.getTime() > agora.epoch;
  if (v.situacao === 'CONFIRMADA') return novaVale ? (v.novaPor === 'BUFFET' ? 'OUTRO_HORARIO' : 'TROCA_PEDIDA') : 'CONFIRMADA';
  if (v.novaPor === 'BUFFET') return novaVale ? 'OUTRO_HORARIO' : 'NAO_MARCADA';
  return v.venceEm!.getTime() > agora.epoch ? 'AGUARDANDO' : 'NAO_MARCADA';
}
