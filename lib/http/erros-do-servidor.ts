import { erroParaLog } from "../db/erro-seguro.ts";
import { CABECALHO_REQUISICAO, camposDoContexto, ehIdDeRequisicao, ehModeloDeRota } from "../log/contexto.ts";

/**
 * Erros do servidor no log, sem objeto cru (observabilidade 6a, 11/12/2026). O sanitizador mora em lib/db/erro-seguro.ts;
 * este arquivo o reexporta para app/ (que não pode importar lib/db/**) e junta os dois registros de processo: o
 * `onRequestError` do instrumentation.ts e a linha das rejeições não tratadas. Só funis explícitos (6a-1): o console
 * não é interceptado. A linha que o próprio Next imprime passa, desde a 6a-2, pelo formatador de `Error` de lista de
 * permissão (lib/http/erros-do-processo.ts); valor não-Error continua cru (resíduo em docs/arquitetura/README.md).
 */
export { erroParaLog, erroSeguro } from "../db/erro-seguro.ts";

export const PREFIXO_ERRO_DA_REQUISICAO = "[Kidmais requisição] erro não tratado";
export const PREFIXO_REJEICAO = "[Kidmais processo] rejeição não tratada";
/** Sem modelo de rota (o Next nem sempre manda): marcador fixo, nunca o caminho concreto. */
export const ROTA_SEM_MODELO = "<sem modelo>";

type PedidoComErro = Readonly<{ path?: unknown; method?: unknown; headers?: unknown }>;
type ContextoDoErro = Readonly<{ routePath?: unknown; routeType?: unknown }>;

/** Cabeçalho do pedido do onRequestError: o Next manda objeto simples (IncomingHttpHeaders); Headers também serve. */
function idNoPedido(pedido: PedidoComErro): string | undefined {
  try {
    const cabecalhos = pedido?.headers;
    if (!cabecalhos || typeof cabecalhos !== "object") return undefined;
    const get = (cabecalhos as { get?: unknown }).get;
    const valor = typeof get === "function" ? get.call(cabecalhos, CABECALHO_REQUISICAO) : (cabecalhos as Record<string, unknown>)[CABECALHO_REQUISICAO];
    return ehIdDeRequisicao(valor) ? valor : undefined;
  } catch {
    return undefined;
  }
}

/** `req` (contexto aberto ou cabeçalho do pedido) e `empresa` (contexto), só os presentes. A `rota` é escolhida à parte. */
function camposDaRequisicao(pedido: PedidoComErro): Record<string, string> {
  const campos: Record<string, string> = {};
  const contexto = camposDoContexto();
  const req = contexto?.req ?? idNoPedido(pedido);
  if (req) campos.req = req;
  if (contexto?.empresa) campos.empresa = contexto.empresa;
  return campos;
}

/**
 * Campos do contexto aberto (`req`, `rota`, `empresa`) como TERCEIRO argumento das linhas de dois argumentos (falha de
 * serviço, erro não tratado do apiErrorResponse). Sem contexto, undefined: quem chama não passa o argumento e a linha
 * fica idêntica à da 6a.
 */
export function contextoParaLog(): string | undefined {
  try {
    const campos = camposDoContexto();
    return campos && Object.keys(campos).length > 0 ? JSON.stringify(campos) : undefined;
  } catch {
    return undefined;
  }
}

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
    // Fonte da rota (6b-1): o modelo do contexto aberto (o literal do invólucro rota(), ex. `/api/x/[id]`); senão o
    // routePath do Next em formato estrito (que pode terminar em `/route`, ex. `/api/x/[id]/route`); o marcador fixo só
    // se os dois faltarem. Não normaliza: só escolhe a fonte.
    let modeloDoContexto: string | undefined;
    try {
      modeloDoContexto = camposDoContexto()?.rota;
    } catch {
      modeloDoContexto = undefined;
    }
    const dados: Record<string, unknown> = {
      digest: typeof digest === "string" && /^[\w-]{1,64}$/.test(digest) ? digest : null,
      metodo: typeof pedido?.method === "string" && /^[A-Z]{1,10}$/.test(pedido.method) ? pedido.method : null,
      // Modelo de rota em formato estrito (segmentos, [parametro], (grupo)); qualquer outra coisa vira o marcador fixo.
      rota: modeloDoContexto ?? (ehModeloDeRota(modelo) ? modelo : ROTA_SEM_MODELO),
      tipo: typeof contexto?.routeType === "string" && /^[a-z]{1,20}$/.test(contexto.routeType) ? contexto.routeType : null,
    };
    // 6b-1: id da requisição (cabeçalho de pedido do proxy, só no formato exato) e, havendo contexto aberto, a empresa.
    // Sem id nem contexto, a linha é idêntica à da 6a.
    Object.assign(dados, camposDaRequisicao(pedido));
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
    if (typeof status === "number" && status >= 500) {
      const contexto = contextoParaLog();
      if (contexto === undefined) console.error(prefixo + " falha de serviço (status " + status + ")", erroParaLog(erro));
      else console.error(prefixo + " falha de serviço (status " + status + ")", erroParaLog(erro), contexto);
    }
  } catch {
    // O registro nunca muda a resposta.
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
