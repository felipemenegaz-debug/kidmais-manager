import { isPromise } from "node:util/types";

/**
 * Medição de consulta lenta do web (observabilidade 6c-1, 15/12/2026). Só observa: não cancela, não muda prazo, consulta,
 * resultado nem erro. Serve para escolher depois o valor do `statement_timeout` (6c-2).
 *
 * - lib/db/postgres.ts mede cada `query` do executor (`db()`: via `pool`, que inclui a espera por conexão do próprio
 *   pool; cliente de withTransaction e withTransacaoLeitura: via `transacao`) e a obtenção da conexão de withTransaction,
 *   withTransacaoLeitura e conexaoDescartavelDoPool (`getPool().connect()`).
 * - A partir de LIMIAR_CONSULTA_LENTA_MS (comparação com a duração bruta), chama o observador instalado. Abaixo dele, e
 *   sem observador, nada acontece além de ler o relógio duas vezes.
 * - O observador mora no globalThis (`__kidmaisObservadorDeConsulta`): instrumentation e rotas são pacotes separados no
 *   build do Next, cada um com a sua cópia deste módulo. Quem instala é lib/log/consulta-lenta.ts (pelo
 *   instrumentation.ts); lib/db não importa lib/log.
 * - Exceção do observador (ou do relógio) é engolida: nunca chega a quem consultou. Se o observador for async, a rejeição
 *   também é engolida, sem que a consulta espere por ele. Erro da consulta é relançado
 *   intacto (o mesmo objeto), depois de observado.
 */

/** Limiar da consulta lenta e da espera por conexão (constante de código, sem variável de ambiente nem flag). */
export const LIMIAR_CONSULTA_LENTA_MS = 500;

export type ViaDaConsulta = "pool" | "transacao";
export type ResultadoDaConsulta = "ok" | "erro" | "cancelada";

/** O SQL vai só para o observador (que calcula tipo e hash); nunca parâmetros nem mensagem de erro. */
export type ConsultaLenta = Readonly<{ ms: number; via: ViaDaConsulta; sql: string; resultado: ResultadoDaConsulta }>;
export type EsperaPorConexao = Readonly<{ ms: number; via: "transacao" }>;

export type ObservadorDeConsulta = Readonly<{
  consultaLenta?: (consulta: ConsultaLenta) => void;
  esperaPorConexao?: (espera: EsperaPorConexao) => void;
}>;

const CHAVE = "__kidmaisObservadorDeConsulta";
type GlobalComObservador = typeof globalThis & { [CHAVE]?: ObservadorDeConsulta };

/** Instala (ou, com undefined, remove) o observador do processo. Nunca lança. */
export function definirObservadorDeConsulta(observador: ObservadorDeConsulta | undefined): void {
  try {
    const global = globalThis as GlobalComObservador;
    if (observador) global[CHAVE] = observador;
    else delete global[CHAVE];
  } catch {
    // Sem observador, o banco segue igual.
  }
}

/** O observador instalado, ou undefined. Nunca lança. */
export function observadorDeConsulta(): ObservadorDeConsulta | undefined {
  try {
    return (globalThis as GlobalComObservador)[CHAVE];
  } catch {
    return undefined;
  }
}

export type Relogio = () => number;

/** Lido no momento do uso (o teste pode trocar performance.now). */
const relogioPadrao: Relogio = () => performance.now();

function ler(relogio: Relogio): number {
  try {
    const t = relogio();
    return typeof t === "number" ? t : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

/** `cancelada` só para SQLSTATE 57014 (query_canceled: statement_timeout ou cancelamento); o resto é `erro`. */
export function resultadoDoErro(erro: unknown): ResultadoDaConsulta {
  try {
    return erro !== null && typeof erro === "object" && (erro as { code?: unknown }).code === "57014" ? "cancelada" : "erro";
  } catch {
    return "erro";
  }
}

const ignorar = () => undefined;

/**
 * Contém a rejeição de um observador async, sem aguardá-lo. Só promessas nativas (isPromise olha o tipo interno): elas é
 * que gerariam unhandledRejection. Outro objeto com `then` não é lido nem chamado, então não tem como lançar nem rejeitar.
 */
function conterRejeicao(retorno: unknown): void {
  if (isPromise(retorno)) Promise.prototype.then.call(retorno, undefined, ignorar);
}

function avisarConsulta(ms: number, via: ViaDaConsulta, sql: string, resultado: ResultadoDaConsulta): void {
  try {
    if (!(ms >= LIMIAR_CONSULTA_LENTA_MS)) return;
    conterRejeicao(observadorDeConsulta()?.consultaLenta?.({ ms, via, sql: typeof sql === "string" ? sql : "", resultado }));
  } catch {
    // O observador nunca muda a consulta.
  }
}

function avisarEspera(ms: number): void {
  try {
    if (!(ms >= LIMIAR_CONSULTA_LENTA_MS)) return;
    conterRejeicao(observadorDeConsulta()?.esperaPorConexao?.({ ms, via: "transacao" }));
  } catch {
    // O observador nunca muda a obtenção da conexão.
  }
}

/** Mede `executar` (a consulta) e devolve o MESMO resultado; em erro, observa e relança o MESMO objeto. */
export async function medirConsulta<T>(via: ViaDaConsulta, sql: string, executar: () => Promise<T>, relogio: Relogio = relogioPadrao): Promise<T> {
  const inicio = ler(relogio);
  let resultado: T;
  try {
    resultado = await executar();
  } catch (erro) {
    avisarConsulta(ler(relogio) - inicio, via, sql, resultadoDoErro(erro));
    throw erro;
  }
  avisarConsulta(ler(relogio) - inicio, via, sql, "ok");
  return resultado;
}

/** Mede a obtenção da conexão de uma transação (sucesso ou falha) e devolve/relança o mesmo valor ou erro. */
export async function medirEsperaPorConexao<T>(obter: () => Promise<T>, relogio: Relogio = relogioPadrao): Promise<T> {
  const inicio = ler(relogio);
  try {
    return await obter();
  } finally {
    avisarEspera(ler(relogio) - inicio);
  }
}
