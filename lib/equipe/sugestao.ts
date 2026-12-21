import { calcularEquipe, normalizarChave, type Regra, type ResultadoCalculo, type MotivoSemSugestao, type MotivoAjuste } from './regra-calculo.ts';
import { foraDoHorario, janelaDaFesta, refDoSnapshot, type EntradaTurno } from './domain.ts';
import { LIMITES_REGRA } from './regra-schema.ts';

/**
 * Equipe sugerida na festa (M02-F1c.2) — regras PURAS, sem banco: a MESMA função na tela da festa (detalhe), na página
 * Equipes (lista) e na confirmação em lote (aplicar_sugestao), para as três contarem igual.
 *
 * - Entrada pela versão vigente do contrato: evento.pacote.id (UUID canônico; outro texto = pacote não identificado),
 *   evento.convidados (NUNCA convidadosFaturados; inteiro >= 0, senão "não informados"), data e horários do evento.
 * - Comparação por função NORMALIZADA (normalizarChave: espaços e maiúsculas não contam; o rótulo da regra continua o que
 *   aparece): quantidade da regra × TODAS as vagas abertas da festa com aquela função (manuais ou não; vaga com reserva,
 *   oferta ou aceite conta uma vez, porque é uma vaga). Faltam N (pode criar), sobram N (só aviso; nada é encerrado), iguais.
 * - Titular é outra conta: dois Monitores pedidos com duas vagas e um titular = nada a criar e um titular faltando.
 * - Função em "ajustes" (turno de 24 h ou mais, ou que a equipe não registra) nunca é criada: aparece com o motivo.
 */

export const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Teto de vagas de uma confirmação: o mesmo teto da soma de uma faixa (LIMITES_REGRA.vagasPorFaixa). */
export const MAX_VAGAS_LOTE = LIMITES_REGRA.vagasPorFaixa;

export const MSG_SUGESTAO_MUDOU = 'A equipe sugerida mudou desde que a tela foi aberta (outra tela criou vagas, a regra mudou ou a festa mudou). Atualize a tela.';
export const MSG_SUGESTAO_INDISPONIVEL = 'Criar as vagas sugeridas ainda não está disponível.';
export const MSG_SELECAO_INVALIDA = 'Escolha quantas vagas criar, no máximo o que falta em cada função.';

export type EntradaDaFesta = { pacoteId: string | null; convidados: number | null; data: string | null; horaInicio: string | null; horaFim: string | null };

/** Campos da versão vigente que a sugestão usa (pacote, convidados, data e horários); nada de valores. */
export function entradaDoSnapshot(snapshot: unknown): EntradaDaFesta {
  const e = (snapshot as { evento?: { pacote?: { id?: unknown } | null; convidados?: unknown } } | null)?.evento;
  const id = e?.pacote && typeof e.pacote === 'object' ? e.pacote.id : null;
  const ref = refDoSnapshot(snapshot);
  return { pacoteId: typeof id === 'string' && UUID_CANONICO.test(id) ? id.toLowerCase() : null, convidados: inteiroConvidados(e?.convidados),
    data: ref.data, horaInicio: ref.inicio, horaFim: ref.fim };
}

/** Convidados: inteiro >= 0 (número ou texto só de dígitos, até 6). Qualquer outra coisa é "não informado". */
export function inteiroConvidados(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 999999 ? v : null;
  if (typeof v === 'string' && /^\d{1,6}$/.test(v.trim())) return Number(v.trim());
  return null;
}

/** Vaga aberta como as três leituras a conhecem: só a função e se há titular vigente. */
export type VagaAberta = { funcao: string; temTitular: boolean };

export type FuncaoSugerida = {
  chave: string; rotulo: string; exigidas: number; abertas: number; faltam: number; sobram: number; titularesFaltando: number;
  /** Turno local de São Paulo e a entrada que o comando da F1 grava. Null nas funções que pedem ajuste. */
  inicioLocal: string; fimLocal: string; minutosAntes: number; minutosDepois: number; entrada: EntradaTurno | null;
  foraDoHorario: boolean;
  /** Só nas funções que não podem ser criadas (turno longo ou não registrável). */
  ajuste: null | { motivo: MotivoAjuste; mensagem: string };
};

export type Sugestao =
  | { ok: true; faixa: { de: number; ate: number }; funcoes: FuncaoSugerida[]; faltam: number; sobram: number; titularesFaltando: number; ajustes: number }
  | { ok: false; motivo: MotivoSemSugestao; mensagem: string };

/** Conta as vagas abertas por função normalizada. */
function contarAbertas(vagas: VagaAberta[]) {
  const m = new Map<string, { abertas: number; titulares: number }>();
  for (const v of vagas) {
    const k = normalizarChave(v.funcao);
    const c = m.get(k) ?? { abertas: 0, titulares: 0 };
    c.abertas++; if (v.temTitular) c.titulares++;
    m.set(k, c);
  }
  return m;
}

/** Compara o resultado do cálculo da regra com as vagas abertas da festa. */
export function compararSugestao(r: ResultadoCalculo, vagas: VagaAberta[], ref?: { data: string | null; inicio: string | null; fim: string | null }): Sugestao {
  if (!r.ok) return r;
  const contagem = contarAbertas(vagas);
  const janela = ref ? janelaDaFesta(ref) : null;
  const linha = (chave: string, exigidas: number) => {
    const c = contagem.get(normalizarChave(chave)) ?? { abertas: 0, titulares: 0 };
    return { exigidas, abertas: c.abertas, faltam: Math.max(0, exigidas - c.abertas), sobram: Math.max(0, c.abertas - exigidas),
      titularesFaltando: Math.max(0, Math.min(exigidas, c.abertas) - c.titulares) };
  };
  const funcoes: FuncaoSugerida[] = [
    ...r.vagas.map((v) => ({ chave: v.chave, rotulo: v.rotulo, ...linha(v.chave, v.quantidade), inicioLocal: v.inicioLocal, fimLocal: v.fimLocal,
      minutosAntes: v.minutosAntes, minutosDepois: v.minutosDepois, entrada: v.entrada,
      foraDoHorario: foraDoHorario({ inicio: new Date(v.inicio), fim: new Date(v.fim) }, janela), ajuste: null })),
    ...r.ajustes.map((a) => ({ chave: a.chave, rotulo: a.rotulo, ...linha(a.chave, a.quantidade), inicioLocal: a.inicioLocal, fimLocal: a.fimLocal,
      minutosAntes: a.minutosAntes, minutosDepois: a.minutosDepois, entrada: null, foraDoHorario: false, ajuste: { motivo: a.motivo, mensagem: a.mensagem } })),
  ];
  const criaveis = funcoes.filter((f) => !f.ajuste);
  return {
    ok: true, faixa: r.faixa, funcoes,
    faltam: criaveis.reduce((s, f) => s + f.faltam, 0),
    sobram: funcoes.reduce((s, f) => s + f.sobram, 0),
    titularesFaltando: funcoes.reduce((s, f) => s + f.titularesFaltando, 0),
    ajustes: funcoes.filter((f) => f.ajuste && f.faltam > 0).length,
  };
}

/** Atalho das três leituras: calcula pela regra e compara com as vagas abertas. */
export function sugestaoDaFesta(entrada: EntradaDaFesta, regra: Regra | null, vagas: VagaAberta[]): Sugestao {
  const r = calcularEquipe({ ...entrada, regra });
  return compararSugestao(r, vagas, { data: entrada.data, inicio: entrada.horaInicio, fim: entrada.horaFim });
}

/** O que falta por função criável (chave → faltam), a "prévia" que a tela mostra e devolve ao confirmar. */
export function previaDe(s: Sugestao): Array<{ chave: string; faltam: number }> {
  if (!s.ok) return [];
  return s.funcoes.filter((f) => !f.ajuste).map((f) => ({ chave: f.chave, faltam: f.faltam }));
}

/** A prévia que a tela viu é a de agora? Mesmas funções criáveis com o mesmo "faltam" (a ordem não importa). */
export function mesmaPrevia(vista: Array<{ chave: string; faltam: number }>, agora: Array<{ chave: string; faltam: number }>) {
  if (vista.length !== agora.length) return false;
  const m = new Map(agora.map((p) => [p.chave, p.faltam]));
  return new Set(vista.map((p) => p.chave)).size === vista.length && vista.every((p) => m.get(p.chave) === p.faltam);
}

/**
 * Seleção da pessoa conferida contra a sugestão de agora: só funções criáveis, cada uma no máximo o que falta, sem chave
 * repetida, soma no máximo MAX_VAGAS_LOTE. Zero é permitido (registra o recibo sem criar). Devolve null se inválida.
 */
export function conferirSelecao(s: Sugestao, selecao: Array<{ chave: string; quantidade: number }>) {
  if (!s.ok) return null;
  const porChave = new Map(s.funcoes.filter((f) => !f.ajuste).map((f) => [f.chave, f]));
  if (new Set(selecao.map((x) => x.chave)).size !== selecao.length) return null;
  let total = 0;
  const itens: Array<{ funcao: FuncaoSugerida; quantidade: number }> = [];
  for (const x of selecao) {
    const f = porChave.get(x.chave);
    if (!f || !Number.isInteger(x.quantidade) || x.quantidade < 0 || x.quantidade > f.faltam) return null;
    total += x.quantidade;
    if (x.quantidade > 0) itens.push({ funcao: f, quantidade: x.quantidade });
  }
  if (total > MAX_VAGAS_LOTE) return null;
  return { itens, total };
}
