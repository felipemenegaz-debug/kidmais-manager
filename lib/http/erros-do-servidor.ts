import { copiaSeguraDoErro, erroParaLog, mascararTexto } from "../db/erro-seguro.ts";

/**
 * Erros do servidor no log, sem objeto cru (observabilidade 6a, 11/12/2026). O sanitizador mora em lib/db/erro-seguro.ts;
 * este arquivo o reexporta para app/ (que não pode importar lib/db/**) e junta os dois registros de processo: o
 * `onRequestError` do instrumentation.ts e a proteção do console.
 */
export { copiaSeguraDoErro, erroParaLog, erroSeguro } from "../db/erro-seguro.ts";

export const PREFIXO_ERRO_DA_REQUISICAO = "[Kidmais requisição] erro não tratado";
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

const METODOS_PROTEGIDOS =["error", "warn", "log", "info"] as const;
type ConsoleProtegivel = Record<(typeof METODOS_PROTEGIDOS)[number], (...args: unknown[]) => void>;
const CHAVE_CONSOLE = Symbol.for("kidmais.consoleSemErroCru");

/**
 * O Next 16.3.4 imprime o erro inteiro com `console.error(erro)` (via `_log.error` de next/dist/build/output/log, que
 * procura o método no console a cada chamada) na rejeição não tratada
 * (server/node-environment-extensions/process-error-handlers.js), na exceção não capturada (o mesmo arquivo e
 * server/lib/router-server.js) e no erro de requisição ANTES de chamar o onRequestError
 * (server/route-modules/route-module.js, `onRequestError`; e base-server/next-server `logError`). O formatador do
 * Node mostra as propriedades extras do erro (`detail`, `where` do pg, com valores de coluna).
 *
 * Em vez de mexer nos ouvintes do processo (o filtro do Next em unhandled-rejection.external.js e a vida do processo
 * ficam intactos), cada argumento Error de console.error/warn/log/info vira `copiaSeguraDoErro` antes de chegar ao
 * método original: mesma linha do Next, mesmo prefixo, sem o dado. Texto que não é Error passa igual. Uma vez por
 * console. Nunca lança: se a cópia falhar, o argumento vira "[erro omitido]" (nunca o original). Devolve se instalou.
 */
export function protegerConsoleDeErros(alvo: ConsoleProtegivel = console as unknown as ConsoleProtegivel): boolean {
  try {
    const marcado = alvo as unknown as Record<symbol, unknown>;
    if (marcado[CHAVE_CONSOLE]) return false;
    for (const metodo of METODOS_PROTEGIDOS) {
      const original = alvo[metodo];
      if (typeof original !== "function") continue;
      alvo[metodo] = function consoleSemErroCru(this: unknown, ...args: unknown[]) {
        const seguros = args.map((arg) => {
          try {
            return arg instanceof Error ? copiaSeguraDoErro(arg) : arg;
          } catch {
            // Nem o instanceof funcionou (Proxy hostil): o argumento não sai, nem como texto.
            return "[erro omitido]";
          }
        });
        return original.apply(this, seguros);
      };
    }
    Object.defineProperty(marcado, CHAVE_CONSOLE, { value: true, enumerable: false });
    return true;
  } catch {
    return false;
  }
}
