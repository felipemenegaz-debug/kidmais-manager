import { erroParaLog, mascararTexto } from "../db/erro-seguro.ts";

/**
 * Erros do servidor no log, sem objeto cru (observabilidade 6a, 11/12/2026). O sanitizador mora em lib/db/erro-seguro.ts;
 * este arquivo o reexporta para app/ (que não pode importar lib/db/**) e junta os dois registros de processo: o
 * `onRequestError` do instrumentation.ts e a linha das rejeições não tratadas. Só funis explícitos (6a-1): o console
 * não é interceptado, e a linha crua que o próprio Next imprime continua (fatia 6a-2, docs/arquitetura/README.md).
 */
export { erroParaLog, erroSeguro } from "../db/erro-seguro.ts";

export const PREFIXO_ERRO_DA_REQUISICAO = "[Kidmais requisição] erro não tratado";
export const PREFIXO_REJEICAO = "[Kidmais processo] rejeição não tratada";
/** Sem modelo de rota (o Next nem sempre manda): marcador fixo, nunca o caminho concreto. */
export const ROTA_SEM_MODELO = "<sem modelo>";

type PedidoComErro = Readonly<{ path?: unknown; method?: unknown }>;
type ContextoDoErro = Readonly<{ routePath?: unknown; routeType?: unknown }>;

/**
 * Linha do onRequestError: digest, método, MODELO da rota (`/api/convites/publico/[token]`, nunca o caminho concreto,
 * que pode levar token, e-mail ou id na URL), tipo e o erro sanitizado.
 */
export function linhaDoErroDaRequisicao(erro: unknown, pedido: PedidoComErro, contexto: ContextoDoErro): string {
  try {
    let digest: unknown;
    try {
      digest = typeof erro === "object" && erro !== null ? (erro as { digest?: unknown }).digest : undefined;
    } catch {
      digest = undefined;
    }
    const modelo = contexto?.routePath;
    const dados = {
      digest: typeof digest === "string" && /^[\w-]{1,64}$/.test(digest) ? digest : null,
      metodo: typeof pedido?.method === "string" && /^[A-Z]{1,10}$/.test(pedido.method) ? pedido.method : null,
      rota: typeof modelo === "string" && modelo.startsWith("/") ? mascararTexto(modelo.split(/[?#]/, 1)[0], 200) : ROTA_SEM_MODELO,
      tipo: typeof contexto?.routeType === "string" && /^[a-z]{1,20}$/.test(contexto.routeType) ? contexto.routeType : null,
    };
    return `${PREFIXO_ERRO_DA_REQUISICAO} ${JSON.stringify(dados).slice(0, -1)},"erro":${erroParaLog(erro)}}`;
  } catch {
    return `${PREFIXO_ERRO_DA_REQUISICAO} {"erro":${erroParaLog(erro)}}`;
  }
}

export function registrarErroDaRequisicao(erro: unknown, pedido: PedidoComErro, contexto: ContextoDoErro, log: (linha: string) => void = console.error) {
  try {
    log(linhaDoErroDaRequisicao(erro, pedido, contexto));
  } catch {
    // O registro nunca pode virar um segundo erro da requisição.
  }
}

/**
 * Erro de serviço reconhecido que vira resposta 5xx (ex.: FALHA_ENVIO_OTP, 503): a resposta continua a de sempre, mas
 * a falha não pode sumir do log (a rota devolveu resposta, então o onRequestError nem a vê). 4xx é recusa de negócio
 * e não vira linha. Nunca lança.
 */
export function registrarFalhaDeServico(prefixo: string, erro: unknown, status: unknown) {
  try {
    if (typeof status === "number" && status >= 500) console.error(prefixo + " falha de serviço (status " + status + ")", erroParaLog(erro));
  } catch {
    // O registro nunca muda a resposta.
  }
}

/**
 * Linha de recusa sem erro (motivo FIXO, nunca dado do pedido) que pode se repetir em rajada, como a fila cheia sob
 * carga: no máximo uma linha por motivo a cada `intervaloMs`; as recusas do intervalo são contadas e saem na próxima
 * linha daquele motivo. Sem timer (nada segura o processo); o relógio é injetável para teste. Nunca lança.
 */
export function criarRegistroLimitado(prefixo: string, intervaloMs = 10_000, agora: () => number = Date.now, log: (linha: string) => void = console.warn) {
  const ultimas = new Map<string, { em: number; suprimidas: number }>();
  return (motivo: string) => {
    try {
      const instante = agora();
      const ultima = ultimas.get(motivo);
      if (ultima && instante - ultima.em < intervaloMs) {
        ultima.suprimidas += 1;
        return;
      }
      ultimas.set(motivo, { em: instante, suprimidas: 0 });
      log(`${prefixo} ${motivo}${ultima?.suprimidas ? ` (+${ultima.suprimidas} suprimidas desde a linha anterior)` : ""}`);
    } catch {
      // O registro nunca muda a resposta.
    }
  };
}

type ProcessoComEventos = {
  on(evento: "unhandledRejection", ouvinte: (motivo: unknown) => void): unknown;
  listenerCount(evento: "unhandledRejection"): number;
};
const CHAVE_REJEICOES = Symbol.for("kidmais.registroDeRejeicoes");

/**
 * Linha sanitizada para cada rejeição não tratada, uma única vez por processo (a chave no globalThis sobrevive a hot
 * reload e a cópias do módulo em pacotes diferentes). Sem ouvinte nenhum, o Node derruba o processo na rejeição;
 * acrescentar um mudaria isso. Por isso só registra quando já existe ouvinte: no `next start`/`next dev` o Next 16 já
 * instalou o dele (node_modules/next/dist/server/node-environment-extensions/process-error-handlers.js, chamado no
 * construtor de next-server.js antes do register()), que só registra e mantém o processo vivo. Devolve se instalou.
 */
export function instalarRegistroDeRejeicoes(processo: ProcessoComEventos, log: (linha: string) => void = console.error): boolean {
  try {
    const global = globalThis as Record<symbol, unknown>;
    if (global[CHAVE_REJEICOES]) return false;
    if (processo.listenerCount("unhandledRejection") === 0) return false;
    global[CHAVE_REJEICOES] = true;
    processo.on("unhandledRejection", (motivo) => {
      try {
        log(`${PREFIXO_REJEICAO} ${erroParaLog(motivo)}`);
      } catch {
        // Ouvinte que lança vira exceção não capturada no filtro do Next: nunca lançar daqui.
      }
    });
    return true;
  } catch {
    return false;
  }
}
