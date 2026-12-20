import { dataValida, entradaDoTurno, horaValida, intervaloLocal, localSaoPaulo, TURNO_MAX_MINUTOS, turnoVazio, type EntradaTurno } from './domain.ts';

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
  /** Entrada do comando de vaga da F1 (data local do início e horas) que reproduz exatamente este turno. */
  entrada: EntradaTurno;
};

/**
 * r2 (P2-1 do Astra): função cujo turno, depois da folga, o comando de vaga da F1 não representa (24 h ou mais, horas
 * iguais, mudança de fuso). NÃO é vaga válida: fica fora de `vagas`, com a quantidade preservada e o pedido de ajuste.
 */
export type MotivoAjuste = 'TURNO_LONGO' | 'TURNO_NAO_REPRESENTAVEL';
export type AjusteFolga = {
  chave: string; rotulo: string; quantidade: number; inicioLocal: string; fimLocal: string;
  minutosAntes: number; minutosDepois: number; motivo: MotivoAjuste; mensagem: string;
};

export type MotivoSemSugestao = 'PACOTE_NAO_IDENTIFICADO' | 'SEM_REGRA' | 'CONVIDADOS_NAO_INFORMADOS' | 'FORA_DAS_FAIXAS' | 'HORARIO_NAO_INFORMADO'
  | 'HORARIO_SEM_DURACAO';

export type ResultadoCalculo =
  | { ok: true; faixa: { de: number; ate: number }; vagas: VagaSugerida[]; ajustes: AjusteFolga[] }
  | { ok: false; motivo: MotivoSemSugestao; mensagem: string };

export const MENSAGENS_MOTIVO: Record<MotivoSemSugestao, string> = {
  PACOTE_NAO_IDENTIFICADO: 'Pacote da festa não identificado: não há sugestão de equipe.',
  SEM_REGRA: 'Este pacote ainda não tem regra de equipe.',
  CONVIDADOS_NAO_INFORMADOS: 'Número de convidados não informado: não há sugestão de equipe.',
  FORA_DAS_FAIXAS: 'O número de convidados não está em nenhuma faixa da regra deste pacote.',
  HORARIO_NAO_INFORMADO: 'Data ou horário da festa não informado: não há sugestão de equipe.',
  HORARIO_SEM_DURACAO: 'A festa começa e termina no mesmo horário: confira o início e o fim.',
};

/** "YYYY-MM-DDTHH:MM" → "DD/MM". */
export const diaMes = (local: string) => local.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
const horaMin = (local: string) => local.slice(11, 16);
function duracaoTexto(minutos: number) {
  const h = Math.floor(minutos / 60), m = minutos % 60;
  return m ? `${h} h ${m} min` : `${h} horas`;
}

/**
 * Horário de um turno sugerido para a tela, relativo ao dia da festa: avisa quando começa na véspera (folga antes de uma
 * festa depois da meia-noite) e quando termina noutro dia (r2, P3-4 do QA).
 */
export function descreverTurno(inicioLocal: string, fimLocal: string, dataFesta: string) {
  const comeca = inicioLocal.slice(0, 10) < dataFesta ? ` (começa na véspera, ${diaMes(inicioLocal)})` : '';
  const termina = fimLocal.slice(0, 10) !== dataFesta ? ` (termina ${diaMes(fimLocal)})` : '';
  return `${horaMin(inicioLocal)}${comeca} às ${horaMin(fimLocal)}${termina}`;
}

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
  if (!e.data || !e.horaInicio || !e.horaFim || !dataValida(e.data) || !horaValida(e.horaInicio) || !horaValida(e.horaFim)) {
    return sem('HORARIO_NAO_INFORMADO');
  }
  if (turnoVazio(e.horaInicio, e.horaFim)) return sem('HORARIO_SEM_DURACAO');
  const festa = intervaloLocal(e.data, e.horaInicio, e.horaFim);
  const porChave = new Map(e.regra.funcoes.map((f, i) => [f.chave, { f, i }]));
  const vagas: VagaSugerida[] = [];
  const ajustes: AjusteFolga[] = [];
  for (const q of faixa.quantidades) {
    const achada = porChave.get(q.chave);
    if (!achada || q.quantidade <= 0) continue;
    const { f } = achada;
    const inicio = new Date(festa.inicio.getTime() - f.minutosAntes * 60_000);
    const fim = new Date(festa.fim.getTime() + f.minutosDepois * 60_000);
    const inicioLocal = localSaoPaulo(inicio), fimLocal = localSaoPaulo(fim);
    // Mesma regra do comando de vaga da F1 (turnoLocal + CHECK da 167): o que ele não grava não é vaga sugerida.
    const entrada = entradaDoTurno({ inicio, fim });
    if (!entrada) {
      const minutos = Math.round((fim.getTime() - inicio.getTime()) / 60_000);
      const motivo: MotivoAjuste = minutos >= TURNO_MAX_MINUTOS ? 'TURNO_LONGO' : 'TURNO_NAO_REPRESENTAVEL';
      const quando = `das ${horaMin(inicioLocal)} de ${diaMes(inicioLocal)} às ${horaMin(fimLocal)} de ${diaMes(fimLocal)}`;
      const folga = `com ${f.minutosAntes} min antes e ${f.minutosDepois} min depois`;
      const mensagem = motivo === 'TURNO_LONGO'
        ? `${f.rotulo}: ${folga}, o turno iria ${quando} (${duracaoTexto(minutos)}). Uma vaga precisa durar menos de 24 horas: diminua a folga desta função.`
        : `${f.rotulo}: ${folga}, o turno iria ${quando}, um horário que a equipe da festa não consegue registrar. Ajuste a folga desta função.`;
      ajustes.push({ chave: f.chave, rotulo: f.rotulo, quantidade: q.quantidade, inicioLocal, fimLocal, minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, motivo, mensagem });
      continue;
    }
    vagas.push({
      chave: f.chave, rotulo: f.rotulo, quantidade: q.quantidade,
      inicio: inicio.toISOString(), fim: fim.toISOString(), inicioLocal, fimLocal,
      minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, valorCentavos: f.valorCentavos, entrada,
    });
  }
  // Ordem estável: a ordem das funções na regra.
  const ordem = (a: { chave: string }, b: { chave: string }) => porChave.get(a.chave)!.i - porChave.get(b.chave)!.i;
  vagas.sort(ordem); ajustes.sort(ordem);
  return { ok: true, faixa: { de: faixa.de, ate: faixa.ate }, vagas, ajustes };
}

/** Chave normalizada da função a partir do rótulo ou da chave digitada: sem espaços nas pontas, espaços únicos, minúsculas. */
export function normalizarChave(texto: string) { return texto.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'); }
