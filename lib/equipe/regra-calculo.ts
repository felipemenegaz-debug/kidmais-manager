import { dataValida, horaValida, intervaloLocal, localSaoPaulo, turnoVazio } from './domain.ts';

/**
 * Regra de equipe por pacote (M02-F1c.1): cálculo PURO, sem banco e sem relógio, reutilizado pela tela (prévia) e pela
 * sugestão na festa (F1c.2). Entrada: pacote da festa, convidados, data e horários locais (America/Sao_Paulo) e a regra
 * do pacote. Saída: as vagas sugeridas (função, quantidade, início − folga, fim + folga, valor padrão) ou um motivo.
 *
 * - Faixas inclusivas nas duas pontas (1–50 inclui 1 e 50). Fora de todas as faixas não há sugestão: NUNCA a mais próxima.
 * - Convidados nulos são "não informados", não zero. Zero só cai numa faixa que comece em 0.
 * - Horário da festa que vira o dia (22:00–02:00) termina no dia seguinte; a folga é somada sobre os instantes reais, então
 *   também atravessa a meia-noite e a mudança de fuso quando houver.
 */

export type FuncaoRegra = { chave: string; rotulo: string; minutosAntes: number; minutosDepois: number; valorCentavos: number | null };
export type FaixaRegra = { de: number; ate: number; quantidades: Array<{ chave: string; quantidade: number }> };
export type Regra = { pacoteId: string; funcoes: FuncaoRegra[]; faixas: FaixaRegra[] };

export type EntradaCalculo = {
  pacoteId: string | null;
  convidados: number | null;
  data: string | null;
  horaInicio: string | null;
  horaFim: string | null;
  regra: Regra | null;
};

export type VagaSugerida = {
  chave: string; rotulo: string; quantidade: number;
  /** Instantes reais (ISO UTC) e o horário local de São Paulo ("YYYY-MM-DDTHH:MM") para mostrar. */
  inicio: string; fim: string; inicioLocal: string; fimLocal: string;
  minutosAntes: number; minutosDepois: number; valorCentavos: number | null;
};

export type MotivoSemSugestao = 'PACOTE_NAO_IDENTIFICADO' | 'SEM_REGRA' | 'CONVIDADOS_NAO_INFORMADOS' | 'FORA_DAS_FAIXAS' | 'HORARIO_NAO_INFORMADO';

export type ResultadoCalculo =
  | { ok: true; faixa: { de: number; ate: number }; vagas: VagaSugerida[] }
  | { ok: false; motivo: MotivoSemSugestao; mensagem: string };

export const MENSAGENS_MOTIVO: Record<MotivoSemSugestao, string> = {
  PACOTE_NAO_IDENTIFICADO: 'Pacote da festa não identificado: não há sugestão de equipe.',
  SEM_REGRA: 'Este pacote ainda não tem regra de equipe.',
  CONVIDADOS_NAO_INFORMADOS: 'Número de convidados não informado: não há sugestão de equipe.',
  FORA_DAS_FAIXAS: 'O número de convidados não está em nenhuma faixa da regra deste pacote.',
  HORARIO_NAO_INFORMADO: 'Data ou horário da festa não informado: não há sugestão de equipe.',
};

const sem = (motivo: MotivoSemSugestao): ResultadoCalculo => ({ ok: false, motivo, mensagem: MENSAGENS_MOTIVO[motivo] });

/** Faixa que contém os convidados (inclusiva), ou null. Com faixas sem sobreposição (garantido no banco) há no máximo uma. */
export function faixaDe(faixas: FaixaRegra[], convidados: number) {
  return faixas.find((f) => f.de <= convidados && convidados <= f.ate) ?? null;
}

export function calcularEquipe(e: EntradaCalculo): ResultadoCalculo {
  if (!e.pacoteId) return sem('PACOTE_NAO_IDENTIFICADO');
  if (!e.regra || e.regra.pacoteId !== e.pacoteId) return sem('SEM_REGRA');
  if (e.convidados === null || e.convidados === undefined || !Number.isInteger(e.convidados) || e.convidados < 0) return sem('CONVIDADOS_NAO_INFORMADOS');
  const faixa = faixaDe(e.regra.faixas, e.convidados);
  if (!faixa) return sem('FORA_DAS_FAIXAS');
  if (!e.data || !e.horaInicio || !e.horaFim || !dataValida(e.data) || !horaValida(e.horaInicio) || !horaValida(e.horaFim) || turnoVazio(e.horaInicio, e.horaFim)) {
    return sem('HORARIO_NAO_INFORMADO');
  }
  const festa = intervaloLocal(e.data, e.horaInicio, e.horaFim);
  const porChave = new Map(e.regra.funcoes.map((f, i) => [f.chave, { f, i }]));
  const vagas: VagaSugerida[] = [];
  for (const q of faixa.quantidades) {
    const achada = porChave.get(q.chave);
    if (!achada || q.quantidade <= 0) continue;
    const { f } = achada;
    const inicio = new Date(festa.inicio.getTime() - f.minutosAntes * 60_000);
    const fim = new Date(festa.fim.getTime() + f.minutosDepois * 60_000);
    vagas.push({
      chave: f.chave, rotulo: f.rotulo, quantidade: q.quantidade,
      inicio: inicio.toISOString(), fim: fim.toISOString(), inicioLocal: localSaoPaulo(inicio), fimLocal: localSaoPaulo(fim),
      minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, valorCentavos: f.valorCentavos,
    });
  }
  // Ordem estável: a ordem das funções na regra.
  vagas.sort((a, b) => porChave.get(a.chave)!.i - porChave.get(b.chave)!.i);
  return { ok: true, faixa: { de: faixa.de, ate: faixa.ate }, vagas };
}

/** Chave normalizada da função a partir do rótulo ou da chave digitada: sem espaços nas pontas, espaços únicos, minúsculas. */
export function normalizarChave(texto: string) { return texto.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'); }
