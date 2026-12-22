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
  /**
   * r2 (P2-2 do Astra): função que só existe nas vagas abertas da festa, fora da faixa da regra. Exige zero, o rótulo é o da vaga,
   * sem turno e sem entrada; só avisa a sobra (nada é encerrado) e nunca entra na prévia nem na seleção.
   */
  soNaFesta: boolean;
};

export type Sugestao =
  | { ok: true; faixa: { de: number; ate: number }; funcoes: FuncaoSugerida[]; faltam: number; sobram: number; titularesFaltando: number; ajustes: number;
      /** r2 (P2-4 do Astra): vagas que faltam nas funções que pedem ajuste de folga (o lote não as cria; pendência "ajustar folga"). */
      faltamAjuste: number }
  | { ok: false; motivo: MotivoSemSugestao; mensagem: string };

/** Conta as vagas abertas por função normalizada (guarda o rótulo da primeira vaga, para a função que só existe na festa). */
function contarAbertas(vagas: VagaAberta[]) {
  const m = new Map<string, { abertas: number; titulares: number; rotulo: string }>();
  for (const v of vagas) {
    const k = normalizarChave(v.funcao);
    const c = m.get(k) ?? { abertas: 0, titulares: 0, rotulo: v.funcao.trim().replace(/\s+/g, ' ') };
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
      foraDoHorario: foraDoHorario({ inicio: new Date(v.inicio), fim: new Date(v.fim) }, janela), ajuste: null, soNaFesta: false })),
    ...r.ajustes.map((a) => ({ chave: a.chave, rotulo: a.rotulo, ...linha(a.chave, a.quantidade), inicioLocal: a.inicioLocal, fimLocal: a.fimLocal,
      minutosAntes: a.minutosAntes, minutosDepois: a.minutosDepois, entrada: null, foraDoHorario: false, ajuste: { motivo: a.motivo, mensagem: a.mensagem },
      soNaFesta: false })),
  ];
  // r2 (P2-2): união das funções da faixa com as das vagas abertas, pela chave normalizada. A função que só existe na festa
  // aparece com exigência zero e só o aviso de sobra (o rótulo continua o da vaga).
  const daFaixa = new Set(funcoes.map((f) => normalizarChave(f.chave)));
  for (const [chave, c] of contagem) {
    if (daFaixa.has(chave)) continue;
    funcoes.push({ chave, rotulo: c.rotulo, ...linha(chave, 0), inicioLocal: '', fimLocal: '', minutosAntes: 0, minutosDepois: 0, entrada: null,
      foraDoHorario: false, ajuste: null, soNaFesta: true });
  }
  const criaveis = funcoes.filter((f) => !f.ajuste && !f.soNaFesta);
  const comAjuste = funcoes.filter((f) => f.ajuste);
  return {
    ok: true, faixa: r.faixa, funcoes,
    faltam: criaveis.reduce((s, f) => s + f.faltam, 0),
    sobram: funcoes.reduce((s, f) => s + f.sobram, 0),
    titularesFaltando: funcoes.reduce((s, f) => s + f.titularesFaltando, 0),
    ajustes: comAjuste.filter((f) => f.faltam > 0).length,
    faltamAjuste: comAjuste.reduce((s, f) => s + f.faltam, 0),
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
  return s.funcoes.filter((f) => !f.ajuste && !f.soNaFesta).map((f) => ({ chave: f.chave, faltam: f.faltam }));
}

/** A prévia que a tela viu é a de agora? Mesmas funções criáveis com o mesmo "faltam" (a ordem não importa). */
export function mesmaPrevia(vista: Array<{ chave: string; faltam: number }>, agora: Array<{ chave: string; faltam: number }>) {
  if (vista.length !== agora.length) return false;
  const m = new Map(agora.map((p) => [p.chave, p.faltam]));
  return new Set(vista.map((p) => p.chave)).size === vista.length && vista.every((p) => m.get(p.chave) === p.faltam);
}

/**
 * Tamanho em bytes de `dados::text` no PostgreSQL (a saída do jsonb: ", " e ": " como separadores, UTF-8 cru, aspas e barra
 * escapadas, \b \f \n \r \t com dois caracteres e os demais controles como \u00XX). É o que o CHECK da 167 mede
 * (octet_length(dados::text) <= 8000). Chaves repetidas não existem nos objetos daqui; a ordem das chaves não muda o tamanho.
 */
export function tamanhoJsonbTexto(v: unknown): number {
  if (v === null || v === undefined) return 4;
  if (typeof v === 'boolean') return v ? 4 : 5;
  if (typeof v === 'number') return String(v).length;
  if (typeof v === 'string') return 2 + bytesDoTexto(v);
  if (Array.isArray(v)) return 2 + v.reduce((s: number, x) => s + tamanhoJsonbTexto(x), 0) + 2 * Math.max(0, v.length - 1);
  const pares = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  return 2 + pares.reduce((s, [k, x]) => s + 2 + bytesDoTexto(k) + 2 + tamanhoJsonbTexto(x), 0) + 2 * Math.max(0, pares.length - 1);
}
function bytesDoTexto(t: string) {
  let n = 0;
  for (const ch of t) {
    const c = ch.codePointAt(0)!;
    if (c === 0x22 || c === 0x5c || c === 0x08 || c === 0x0c || c === 0x0a || c === 0x0d || c === 0x09) n += 2;
    else if (c < 0x20) n += 6;
    else if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c < 0x10000) n += 3; // inclui surrogate sozinho (o driver manda U+FFFD, 3 bytes)
    else n += 4;
  }
  return n;
}

/** CHECK da 167 em festa_equipe_eventos.dados, com folga para não encostar no limite. */
export const LIMITE_RECIBO_BYTES = 8000;
const ALVO_RECIBO_BYTES = 7900;

/** Corta o rótulo (por caractere, nunca no meio de um) até caber em `bytes` com reticências; inteiro quando já cabe. */
function rotuloNoLimite(rotulo: string, bytes: number) {
  if (2 + bytesDoTexto(rotulo) <= bytes) return rotulo;
  const chars = [...rotulo];
  while (chars.length && 2 + bytesDoTexto(chars.join('')) + 3 > bytes) chars.pop();
  return `${chars.join('')}…`;
}

const semCaixa = (c: string) => c.toLocaleLowerCase('pt-BR');
/** Quantos caracteres iniciais todos os rótulos têm em comum (maiúsculas não contam, como na chave da função). */
function comecoComum(rotulos: string[][]) {
  const [base, ...outros] = rotulos;
  let n = 0;
  while (n < base.length && outros.every((r) => n < r.length && semCaixa(r[n]) === semCaixa(base[n]))) n++;
  return n;
}
/** "começo…trecho" (ou "começo…trecho…"): o trecho nasce no primeiro caractere que distingue o rótulo; o começo ocupa o resto. */
function rotuloPeloTrecho(rotulo: string, em: number, bytes: number) {
  const chars = [...rotulo];
  if (em >= chars.length) return rotuloNoLimite(rotulo, bytes);
  const livre = bytes - 2 - 3; // aspas e a reticência do meio
  let trecho = chars.slice(em).join('');
  if (bytesDoTexto(trecho) > livre / 2) {
    const parte: string[] = [];
    for (const c of chars.slice(em)) { if (parte.length && bytesDoTexto(parte.join('') + c) + 3 > livre / 2) break; parte.push(c); }
    trecho = `${parte.join('')}…`;
  }
  const comeco: string[] = [];
  for (const c of chars.slice(0, em)) { if (bytesDoTexto(comeco.join('') + c) + bytesDoTexto(trecho) > livre) break; comeco.push(c); }
  return `${comeco.join('')}…${trecho}`;
}
/**
 * Rótulos abreviados para caber em `bytes` cada um, sem que duas funções fiquem com o mesmo nome (M02-F1c.3, P3-1 do Astra r12).
 * Primeiro o corte simples; os que ficarem iguais entre si são refeitos mostrando o trecho em que diferem, grupo a grupo. Se
 * ainda sobrar repetido (rótulos montados para isso), um número no fim distingue.
 */
export function abreviarRotulos(rotulos: string[], bytes: number): string[] {
  const saida = rotulos.map((r) => rotuloNoLimite(r, bytes));
  const repetidos = (indices: number[]) => {
    const grupos = new Map<string, number[]>();
    for (const i of indices) { const k = normalizarChave(saida[i]); grupos.set(k, [...(grupos.get(k) ?? []), i]); }
    return [...grupos.values()].filter((g) => g.length > 1);
  };
  const distinguir = (grupo: number[]) => {
    const em = comecoComum(grupo.map((i) => [...rotulos[i]]));
    for (const i of grupo) saida[i] = rotuloPeloTrecho(rotulos[i], em, bytes);
    for (const menor of repetidos(grupo)) if (menor.length < grupo.length) distinguir(menor);
  };
  const todos = rotulos.map((_, i) => i);
  for (const g of repetidos(todos)) distinguir(g);
  for (let volta = 0; volta < rotulos.length; volta++) {
    const sobra = repetidos(todos);
    if (!sobra.length) break;
    for (const i of sobra.flatMap((g) => g.slice(1))) {
      const marca = ` (${i + 1})`;
      saida[i] = `${rotuloNoLimite(`${rotulos[i]}…`, bytes - bytesDoTexto(marca))}${marca}`;
    }
  }
  return saida;
}

/**
 * Recibo SUGESTAO_APLICADA (r2, P2-1 do Astra): cada função UMA vez, com as duas quantidades (faltavam e pedidas), o rótulo da
 * regra e o resultado que a repetição devolve (vagaIds e criadas). Dimensionado pelo pior caso em bytes: se o lote máximo
 * (60 vagas, 20 funções) com rótulos longos multibyte passar do alvo, os rótulos do recibo são abreviados no mesmo limite, sem
 * dois iguais (abreviarRotulos; o recibo guarda o resumo; o rótulo inteiro fica em cada vaga criada). Nunca corta ids nem quantidades.
 * regraId + regraRevisao dizem qual regra gerou o lote (M02-F1c.4 r2); recibos anteriores só têm a revisão.
 */
export function reciboDoLote(r: { regraId: string; regraRevisao: number; faixa: { de: number; ate: number }; convidados: number | null;
  funcoes: Array<{ rotulo: string; faltavam: number; pedidas: number }>; avisos: string[]; vagaIds: string[] }) {
  const montar = (rotulos: string[]) => ({ regraId: r.regraId, regraRevisao: r.regraRevisao, faixa: r.faixa, convidados: r.convidados,
    funcoes: r.funcoes.map((f, i) => ({ funcao: rotulos[i], faltavam: f.faltavam, pedidas: f.pedidas })),
    avisos: r.avisos, resultado: { vagaIds: r.vagaIds, criadas: r.vagaIds.length } });
  const inteiro = montar(r.funcoes.map((f) => f.rotulo));
  if (tamanhoJsonbTexto(inteiro) <= ALVO_RECIBO_BYTES || !r.funcoes.length) return inteiro;
  const fixo = tamanhoJsonbTexto(montar(r.funcoes.map(() => '')));
  const porRotulo = Math.max(5, Math.floor((ALVO_RECIBO_BYTES - fixo) / r.funcoes.length) + 2);
  return montar(abreviarRotulos(r.funcoes.map((f) => f.rotulo), porRotulo));
}

/**
 * Seleção da pessoa conferida contra a sugestão de agora: só funções criáveis, cada uma no máximo o que falta, sem chave
 * repetida, soma no máximo MAX_VAGAS_LOTE. Zero é permitido (registra o recibo sem criar). Devolve null se inválida.
 */
export function conferirSelecao(s: Sugestao, selecao: Array<{ chave: string; quantidade: number }>) {
  if (!s.ok) return null;
  const porChave = new Map(s.funcoes.filter((f) => !f.ajuste && !f.soNaFesta).map((f) => [f.chave, f]));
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
