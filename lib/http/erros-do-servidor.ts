import { erroParaLog, mascararTexto } from "../db/erro-seguro.ts";

/**
 * Erros do servidor no log, sem objeto cru (observabilidade 6a, 11/12/2026). O sanitizador mora em lib/db/erro-seguro.ts;
 * este arquivo o reexporta para app/ (que não pode importar lib/db/**) e junta os dois registros de processo: o
 * `onRequestError` do instrumentation.ts e a linha das rejeições não tratadas.
 */
export { erroParaLog, erroSeguro } from "../db/erro-seguro.ts";

export const PREFIXO_ERRO_DA_REQUISICAO = "[Kidmais requisição] erro não tratado";
export const PREFIXO_REJEICAO = "[Kidmais processo] rejeição não tratada";

type PedidoComErro = Readonly<{ path?: unknown; method?: unknown }>;
type ContextoDoErro = Readonly<{ routePath?: unknown; routeType?: unknown }>;

/**
 * Caminho sem query nem fragmento. Segmento longo (token de convite, de arquivo público etc.) vira <segmento>: o caminho
 * concreto pode carregar link de acesso. Dígitos longos caem pela máscara comum.
 */
function caminhoSeguro(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const semQuery = valor.split(/[?#]/, 1)[0].slice(0, 300);
  return semQuery.split("/").map((s) => (s.length >= 20 ? "<segmento>" : mascararTexto(s, 60))).join("/");
}

/** Linha do onRequestError: digest, método, caminho sem query, rota (modelo do arquivo), tipo e o erro sanitizado. */
export function linhaDoErroDaRequisicao(erro: unknown, pedido: PedidoComErro, contexto: ContextoDoErro): string {
  try {
    let digest: unknown;
    try {
      digest = typeof erro === "object" && erro !== null ? (erro as { digest?: unknown }).digest : undefined;
    } catch {
      digest = undefined;
    }
    const dados = {
      digest: typeof digest === "string" && /^[\w-]{1,64}$/.test(digest) ? digest : null,
      metodo: typeof pedido?.method === "string" && /^[A-Z]{1,10}$/.test(pedido.method) ? pedido.method : null,
      caminho: caminhoSeguro(pedido?.path),
      rota: typeof contexto?.routePath === "string" ? mascararTexto(contexto.routePath, 200) : null,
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
