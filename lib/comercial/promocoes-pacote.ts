/**
 * Promoção como desconto no pacote (fase 2, migration 154; decisões de Felipe em 07/12/2026).
 *
 * Módulo PURO (sem banco): usado pela cotação do servidor, pela API pública e pelos calendários.
 *
 *   - A promoção tem um percentual no PACOTE, somado ao desconto do dia da semana (15% + 10% = 25%), com teto de 50% na soma.
 *   - Dias da semana (ISO, 1 = segunda … 7 = domingo) sempre da data da FESTA; vazio = todos os dias.
 *   - Base do período: 'festa' (a data da festa cai em [inicio, fim]) ou 'fechamento' (HOJE em America/Sao_Paulo, data do
 *     banco, cai em [inicio, fim]).
 *   - Mais de uma promoção valendo para a mesma festa (uma por data da festa e outra por data do fechamento): vale só a MAIOR.
 *     Empate: a de início mais antigo, depois o id (determinístico).
 *   - O percentual de pagamento (Pix) continua em cascata sobre o valor já com o desconto do pacote; nada disso muda aqui.
 */
import { diaSemanaIso, rotuloDias, TETO_DESCONTO_DIA, textoPercentual } from "./descontos-dia.ts";

export type BasePromocao = "festa" | "fechamento";

export type PromocaoPacotePublica = {
  id: string;
  nome: string;
  /** AAAA-MM-DD, inclusivo. */
  inicio: string;
  /** AAAA-MM-DD, inclusivo. */
  fim: string;
  /** Pontos percentuais no pacote (10 = 10%), de 1 a 50. */
  percentual: number;
  /** Dias ISO em que vale; vazio = todos. */
  dias: number[];
  base: BasePromocao;
};

/** O que a cotação grava/mostra da promoção aplicada. */
export type PromocaoAplicadaPacote = { id: string; nome: string; percentual: number };

export const TETO_PROMOCAO_PACOTE = 50;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Normaliza os dias: só 1–7, sem repetição, em ordem. Sete dias marcados = todos (lista vazia). */
export function normalizarDias(dias: readonly number[]): number[] {
  const lista = [...new Set(dias.map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort((a, b) => a - b);
  return lista.length === 7 ? [] : lista;
}

/** A promoção vale para uma festa nesta data, fechada hoje? (hoje = data do banco em America/Sao_Paulo). */
export function promocaoValeNaData(p: PromocaoPacotePublica, dataFesta: string, hoje: string): boolean {
  if (!DATA.test(dataFesta) || !DATA.test(hoje) || !(p.percentual > 0)) return false;
  const referencia = p.base === "festa" ? dataFesta : hoje;
  if (referencia < p.inicio || referencia > p.fim) return false;
  return p.dias.length === 0 || p.dias.includes(diaSemanaIso(dataFesta));
}

/** A maior promoção que vale para a festa nesta data (empate: início mais antigo, depois id); nenhuma = null. */
export function promocaoDoDia(promocoes: readonly PromocaoPacotePublica[], dataFesta: string, hoje: string): PromocaoPacotePublica | null {
  const validas = promocoes.filter((p) => promocaoValeNaData(p, dataFesta, hoje));
  validas.sort((a, b) => b.percentual - a.percentual || (a.inicio < b.inicio ? -1 : a.inicio > b.inicio ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return validas[0] ?? null;
}

/**
 * Soma do desconto do dia com o da promoção, com teto de 50% na soma. A promoção nunca REDUZ o desconto: sem promoção, ou
 * com uma regra do dia antiga acima de 50% (a tabela de regras aceita até 100%), vale o desconto do dia como antes.
 */
export function somarDescontos(percentualDia: number, percentualPromocao: number): number {
  const dia = Math.max(0, percentualDia);
  const promocao = Math.max(0, percentualPromocao);
  if (promocao === 0) return dia;
  const soma = Math.min(TETO_DESCONTO_DIA, Math.round((dia + promocao) * 100) / 100);
  return Math.max(dia, soma);
}

/** "01/12" de "2026-12-01". */
export function dataCurta(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** Dias no plural para a frase da promoção: "quintas, sextas e sábados"; "de segunda a quinta". */
function diasNoPlural(dias: readonly number[]): string {
  if (dias.length === 0) return "";
  const rotulo = rotuloDias(dias);
  if (rotulo.startsWith("de ")) return rotulo;
  return rotulo.replace(/(segunda|terça|quarta|quinta|sexta)/g, "$1s").replace(/sábado/g, "sábados").replace(/domingo/g, "domingos");
}

/**
 * Frase da promoção para o cliente:
 *   festa      → "Natal Kids: 10% para festas de 01/12 a 31/12 (quintas, sextas e sábados)"
 *   fechamento → "Natal Kids: 10% fechando até 31/12"
 */
export function descricaoPromocao(p: PromocaoPacotePublica): string {
  const dias = diasNoPlural(p.dias);
  const pct = `${textoPercentual(p.percentual)}%`;
  if (p.base === "festa") return `${p.nome}: ${pct} para festas de ${dataCurta(p.inicio)} a ${dataCurta(p.fim)}${dias ? ` (${dias})` : ""}`;
  return `${p.nome}: ${pct} fechando até ${dataCurta(p.fim)}${dias ? ` (festas em ${dias})` : ""}`;
}

/** Título gravado na cotação: "15% de desconto de segunda a quinta + Natal Kids (10%)"; só promoção: "Natal Kids (10%)". */
export function tituloComPromocao(tituloDia: string | null, percentualDia: number, promocao: PromocaoAplicadaPacote | null): string | null {
  if (!promocao) return tituloDia;
  const parte = `${promocao.nome} (${textoPercentual(promocao.percentual)}%)`;
  if (!(percentualDia > 0)) return parte;
  // Regra do dia sem título: ainda assim a origem dos dois percentuais fica escrita ("15% do dia + Natal Kids (10%)").
  return `${tituloDia?.trim() || `${textoPercentual(percentualDia)}% do dia`} + ${parte}`;
}

/** Linha do banco (date/smallint[] em texto ou array) → formato público. */
export function promocaoPublicaDaLinha(l: { id: string; nome: string; inicio: string; fim: string; pacote_percentual: number | string; dias_semana: readonly (number | string)[] | string | null; base: string }): PromocaoPacotePublica {
  const brutos = Array.isArray(l.dias_semana)
    ? l.dias_semana
    : typeof l.dias_semana === "string" ? l.dias_semana.replace(/[{}]/g, "").split(",").filter(Boolean) : [];
  return {
    id: l.id, nome: l.nome, inicio: l.inicio, fim: l.fim, percentual: Number(l.pacote_percentual),
    dias: normalizarDias(brutos.map(Number)), base: l.base === "festa" ? "festa" : "fechamento",
  };
}

/** Promoções que ainda podem valer para alguma festa de hoje em diante (API pública): base festa com fim >= hoje; base
 * fechamento só a vigente hoje. */
export function promocoesPublicas(promocoes: readonly PromocaoPacotePublica[], hoje: string): PromocaoPacotePublica[] {
  return promocoes.filter((p) => p.percentual > 0 && (p.base === "festa" ? p.fim >= hoje : p.inicio <= hoje && hoje <= p.fim));
}

/** O que a API pública devolve em `comercial.promocoes`: a data de hoje do servidor (São Paulo) e as promoções. */
export type PromocoesPublicas = { hoje: string; lista: PromocaoPacotePublica[] };

/** `comercial.promocoes` da API, validado; ausente ou sem formato = null (calendário sem promoção). */
export function promocoesPublicasDoJson(valor: unknown): PromocoesPublicas | null {
  if (!valor || typeof valor !== "object") return null;
  const o = valor as Record<string, unknown>;
  if (typeof o.hoje !== "string" || !DATA.test(o.hoje)) return null;
  const lista = promocoesDoJson(o.lista);
  return lista.length ? { hoje: o.hoje, lista } : null;
}

/** Para espalhar na config da tela: `{ promocoes }` só quando há promoção válida (valida o JSON uma vez). */
export function campoPromocoes(valor: unknown): { promocoes?: PromocoesPublicas } {
  const promocoes = promocoesPublicasDoJson(valor);
  return promocoes ? { promocoes } : {};
}

/** Validação do formato público (a tela não confia no JSON). */
export function promocoesDoJson(valor: unknown): PromocaoPacotePublica[] {
  if (!Array.isArray(valor)) return [];
  const saida: PromocaoPacotePublica[] = [];
  for (const v of valor) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.nome !== "string" || typeof o.inicio !== "string" || typeof o.fim !== "string") continue;
    if (!DATA.test(o.inicio) || !DATA.test(o.fim) || typeof o.percentual !== "number" || !(o.percentual > 0) || o.percentual > TETO_PROMOCAO_PACOTE) continue;
    if (o.base !== "festa" && o.base !== "fechamento") continue;
    saida.push({ id: o.id, nome: o.nome, inicio: o.inicio, fim: o.fim, percentual: o.percentual, dias: normalizarDias(Array.isArray(o.dias) ? o.dias.map(Number) : []), base: o.base });
  }
  return saida;
}
