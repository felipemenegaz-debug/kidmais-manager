/**
 * Nota de 0 a 5 do freelancer e do buffet (M02-F5b, fatia 2). Regra aprovada por Felipe em 22/12/2026, igual para os dois lados:
 * cumpriu 5; cancelou entre 7 dias e 48 horas antes 3; com menos de 48 horas 1; falta sem aviso ou dispensa na hora 0; mais de 7 dias
 * antes, ou motivo aceito, não conta. Média dos últimos 12 meses, só a partir de 5 festas. Contestado não conta até ter resposta. Escala
 * sem registro conta como cumprida 3 dias depois do fim. Escala anterior ao começo do registro aparece e não conta.
 * Funções puras, sem banco: a nota nunca é gravada, sai dos fatos a cada leitura. Ela não corta convite nem tira ninguém da lista.
 */
export const TIPOS = ['CUMPRIU', 'FALTA_SEM_AVISO', 'DESISTIU', 'DISPENSADO_PELO_BUFFET', 'MOTIVO_ACEITO'] as const;
export type Tipo = (typeof TIPOS)[number];
export type Lado = 'PESSOA' | 'BUFFET';
export type EscalaDaNota = {
  inicio: Date; fim: Date; saiuEm: Date | null; cancelada: boolean; emRevisao: boolean; antiga: boolean;
  fato: { tipo: Tipo; avisadoEm: Date | null; contestado: boolean } | null;
};
export type Situacao = Tipo | 'FESTA_CANCELADA' | 'EM_REVISAO' | 'SEM_REGISTRO' | 'SAIU' | 'AGUARDANDO' | 'MARCADA';

const HORA = 3_600_000, DIA = 24 * HORA;
export const DIAS_SEM_REGISTRO = 3, MINIMO_DE_FESTAS = 5, MESES_DA_NOTA = 12;

/** Um ano antes, no mesmo dia; de 29 de fevereiro, 1º de março. */
export function desdeQuando(agora: Date) { const d = new Date(agora); d.setUTCMonth(d.getUTCMonth() - MESES_DA_NOTA); return d; }

/** O que aconteceu na escala. Sem fato registrado, sai do que o sistema já sabe. */
export function situacaoDa(e: EscalaDaNota, agora: Date): Situacao {
  if (e.fato) return e.fato.tipo;
  if (e.cancelada) return 'FESTA_CANCELADA';
  if (e.antiga) return e.fim <= agora || e.saiuEm ? 'SEM_REGISTRO' : 'MARCADA';
  if (e.saiuEm && e.saiuEm < e.fim) return 'SAIU';
  if (e.fim > agora) return 'MARCADA';
  if (e.emRevisao) return 'EM_REVISAO';
  return agora.getTime() - e.fim.getTime() >= DIAS_SEM_REGISTRO * DIA ? 'CUMPRIU' : 'AGUARDANDO';
}

function porAntecedencia(inicio: Date, avisadoEm: Date | null) {
  if (!avisadoEm) return null;
  const antes = inicio.getTime() - avisadoEm.getTime();
  return antes > 7 * DIA ? null : antes >= 48 * HORA ? 3 : antes > 0 ? 1 : 0;
}

/** Pontos da escala para um dos lados. Null: não entra na nota dele. */
export function pontosDa(e: EscalaDaNota, lado: Lado, agora: Date): number | null {
  if (e.fato?.contestado) return null;
  const s = situacaoDa(e, agora);
  if (s === 'CUMPRIU') return 5;
  if (s === 'FALTA_SEM_AVISO') return lado === 'PESSOA' ? 0 : null;
  if (s === 'DESISTIU') return lado === 'PESSOA' ? porAntecedencia(e.inicio, e.fato!.avisadoEm) : null;
  if (s === 'DISPENSADO_PELO_BUFFET') return lado === 'BUFFET' ? porAntecedencia(e.inicio, e.fato!.avisadoEm) : null;
  return null;
}

export type Nota = { nota: number | null; festas: number; fatos: { cumpridas: number; faltas: number; cancelamentos: number; emCimaDaHora: number; contestadas: number } };

/**
 * Nota e fatos de um lado nos últimos 12 meses. `festas` são as que entram na conta. Cancelamentos são os do próprio lado que contam
 * pontos; `emCimaDaHora`, os de menos de 48 horas. Contestadas são as deste lado à espera de resposta.
 */
export function notaDe(escalas: EscalaDaNota[], lado: Lado, agora: Date): Nota {
  const desde = desdeQuando(agora), cancelou = lado === 'PESSOA' ? 'DESISTIU' : 'DISPENSADO_PELO_BUFFET';
  const fatos = { cumpridas: 0, faltas: 0, cancelamentos: 0, emCimaDaHora: 0, contestadas: 0 };
  let soma = 0, festas = 0;
  for (const e of escalas) {
    if (e.inicio < desde) continue;
    const s = situacaoDa(e, agora);
    if (e.fato?.contestado) { if (s === cancelou || s === 'CUMPRIU' || (lado === 'PESSOA' && s === 'FALTA_SEM_AVISO')) fatos.contestadas += 1; continue; }
    const p = pontosDa(e, lado, agora);
    if (p === null) continue;
    soma += p; festas += 1;
    if (s === 'CUMPRIU') fatos.cumpridas += 1;
    else if (s === 'FALTA_SEM_AVISO') fatos.faltas += 1;
    else { fatos.cancelamentos += 1; if (p < 3) fatos.emCimaDaHora += 1; }
  }
  return { nota: festas >= MINIMO_DE_FESTAS ? Math.round(soma / festas * 10) / 10 : null, festas, fatos };
}
