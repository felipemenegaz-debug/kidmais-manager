import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Contexto da requisição para o log (observabilidade 6b-1, 12/12/2026). Um só por processo: rota, proxy e
 * instrumentation são pacotes separados no build do Next, cada um com a sua cópia deste módulo, então a instância do
 * AsyncLocalStorage mora no globalThis sob Symbol.for (mesmo padrão de lib/http/erros-do-servidor.ts). O contexto só
 * guarda valores já em formato estrito: id da requisição, modelo da rota, método, início e a empresa comprovada.
 * Nada aqui lança para quem chama.
 */

export type ContextoDaRequisicao = {
  readonly req: string;
  readonly rota: string;
  readonly metodo: string | null;
  empresa?: string;
};

/** Cabeçalho de PEDIDO que o proxy.ts preenche (sempre sobrescrevendo o do cliente). Nunca vai na resposta. */
export const CABECALHO_REQUISICAO = "x-kidmais-requisicao";

/** Id da requisição: UUID v4 em minúsculas, exatamente o formato de crypto.randomUUID(). */
const ID_DE_REQUISICAO = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Empresa: UUID estrito (qualquer versão), minúsculas. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Modelo de rota: segmentos, [parametro], (grupo); nunca 8 dígitos seguidos (o caminho concreto não passa). */
const MODELO_DE_ROTA = /^\/[A-Za-z0-9_./()[\]-]{0,199}$/;
/** Métodos HTTP aceitos no log (lista fechada). */
export const METODOS_HTTP: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export const ehIdDeRequisicao = (valor: unknown): valor is string => typeof valor === "string" && ID_DE_REQUISICAO.test(valor);
export const ehUuid = (valor: unknown): valor is string => typeof valor === "string" && UUID.test(valor);
export const ehModeloDeRota = (valor: unknown): valor is string =>
  typeof valor === "string" && MODELO_DE_ROTA.test(valor) && !/\d{8}/.test(valor);
export const ehMetodoHttp = (valor: unknown): valor is string => typeof valor === "string" && METODOS_HTTP.has(valor);

/** Id novo pelo crypto global (sem import). Sem crypto (não acontece no Node 22), null. */
export function gerarIdDeRequisicao(): string | null {
  try {
    const id = globalThis.crypto?.randomUUID?.();
    return ehIdDeRequisicao(id) ? id : null;
  } catch {
    return null;
  }
}

const CHAVE = Symbol.for("kidmais.contextoDaRequisicao");

function armazem(): AsyncLocalStorage<ContextoDaRequisicao> | null {
  try {
    const global = globalThis as Record<symbol, unknown>;
    let atual = global[CHAVE];
    if (!(atual instanceof AsyncLocalStorage)) {
      atual = new AsyncLocalStorage<ContextoDaRequisicao>();
      global[CHAVE] = atual;
    }
    return atual as AsyncLocalStorage<ContextoDaRequisicao>;
  } catch {
    return null;
  }
}

/** Contexto aberto neste fluxo assíncrono, ou undefined. Nunca lança. */
export function contextoAtual(): ContextoDaRequisicao | undefined {
  try {
    return armazem()?.getStore();
  } catch {
    return undefined;
  }
}

/**
 * Roda `fn` dentro do contexto. Sem armazém (não deveria acontecer), roda sem contexto: o contexto nunca impede a
 * execução. O valor e o erro de `fn` passam intactos.
 */
export function comContexto<T>(contexto: ContextoDaRequisicao, fn: () => T): T {
  const als = armazem();
  return als ? als.run(contexto, fn) : fn();
}

/** Anota a empresa comprovada no contexto aberto. Sem contexto ou fora do formato, não faz nada. Nunca lança. */
export function anotarEmpresa(empresa: unknown): void {
  try {
    const contexto = contextoAtual();
    if (contexto && ehUuid(empresa)) contexto.empresa = empresa;
  } catch {
    // O log nunca muda o fluxo.
  }
}

/** Campos do contexto para uma linha de log: só os presentes, já em formato estrito. */
export function camposDoContexto(contexto: ContextoDaRequisicao | undefined = contextoAtual()): Record<string, string> | null {
  try {
    if (!contexto) return null;
    const campos: Record<string, string> = {};
    if (ehIdDeRequisicao(contexto.req)) campos.req = contexto.req;
    if (ehModeloDeRota(contexto.rota)) campos.rota = contexto.rota;
    if (ehUuid(contexto.empresa)) campos.empresa = contexto.empresa;
    return campos;
  } catch {
    return null;
  }
}
