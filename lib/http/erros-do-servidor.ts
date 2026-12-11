import { copiaSeguraDoErro, erroParaLog, erroSeguro, mascararTexto, mascararTextoLivre } from "../db/erro-seguro.ts";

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

const METODOS_PROTEGIDOS =["error", "warn", "log", "info", "debug"] as const;
type ConsoleProtegivel = Partial<Record<(typeof METODOS_PROTEGIDOS)[number], (...args: unknown[]) => void>>;
const CHAVE_CONSOLE = Symbol.for("kidmais.consoleSemErroCru");
/** Marcador fixo quando o argumento não pôde ser lido com segurança (getter que lança, Proxy hostil, limite de tamanho). */
export const ARGUMENTO_OMITIDO = "[omitido]";
/** Chaves que o pg (e quem copia o erro dele) usa para valores de coluna e SQL: saem de todo objeto simples. */
const CHAVES_PERIGOSAS = new Set(["detail", "where", "hint", "query", "parameters", "internalQuery"]);
const PROFUNDIDADE_DO_CONSOLE = 5;
const LIMITE_DE_NOS = 1_000;

function pareceErro(o: object): boolean {
  return "detail" in o || "where" in o || "internalQuery" in o || "severity" in o || ("message" in o && ("code" in o || "stack" in o || "name" in o));
}

/**
 * Argumento do console em forma segura, qualquer que seja o tipo:
 * - texto (inclusive a string de formato com %s/%o, que fica): máscara de texto livre (e-mail, 8+ dígitos, URL com
 *   query ou credencial), sem cortar nem juntar linhas;
 * - Error: copiaSeguraDoErro;
 * - objeto que parece erro (detail, where, internalQuery, severity, ou message com code/stack/name): o resumo
 *   seguro (erroSeguro), venha simples ou de classe;
 * - objeto simples e array: cópia rasa recursiva (até 5 níveis e 1.000 nós) com textos mascarados e sem as chaves
 *   perigosas; referência repetida vira "[circular]", passar dos limites vira o marcador;
 * - número, booleano, função e instância de outra classe (Map, Date, URL, Buffer...): passam iguais.
 * O original nunca é mutado.
 */
function argumentoSeguro(valor: unknown, profundidade: number, estado: { nos: number; vistos: WeakSet<object> }): unknown {
  if (typeof valor === "string") return mascararTextoLivre(valor);
  if (valor === null || typeof valor !== "object") return valor;
  if (valor instanceof Error) return copiaSeguraDoErro(valor);
  const prototipo = Object.getPrototypeOf(valor);
  const simples = prototipo === Object.prototype || prototipo === null;
  const lista = Array.isArray(valor);
  if (!lista && pareceErro(valor)) return erroSeguro(valor);
  if (!simples && !lista) return valor;
  if (estado.vistos.has(valor)) return "[circular]";
  if (profundidade <= 0 || ++estado.nos > LIMITE_DE_NOS) return ARGUMENTO_OMITIDO;
  estado.vistos.add(valor);
  if (lista) return (valor as unknown[]).map((item) => argumentoSeguro(item, profundidade - 1, estado));
  const copia: Record<string, unknown> = prototipo === null ? Object.create(null) : {};
  for (const chave of Object.keys(valor)) {
    if (!CHAVES_PERIGOSAS.has(chave)) copia[chave] = argumentoSeguro((valor as Record<string, unknown>)[chave], profundidade - 1, estado);
  }
  return copia;
}

/** Os argumentos de uma chamada do console, cada um protegido sozinho: o que falhar vira o marcador, nunca o original. */
export function argumentosSegurosDoConsole(args: readonly unknown[]): unknown[] {
  const estado = { nos: 0, vistos: new WeakSet<object>() };
  return args.map((arg) => {
    try {
      return argumentoSeguro(arg, PROFUNDIDADE_DO_CONSOLE, estado);
    } catch {
      return ARGUMENTO_OMITIDO;
    }
  });
}

/**
 * O Next 16.3.4 imprime o erro inteiro com `console.error(erro)` (via `_log.error` de next/dist/build/output/log, que
 * procura o método no console a cada chamada) na rejeição não tratada
 * (server/node-environment-extensions/process-error-handlers.js), na exceção não capturada (o mesmo arquivo e
 * server/lib/router-server.js) e no erro de requisição ANTES de chamar o onRequestError
 * (server/route-modules/route-module.js, `onRequestError`; e base-server/next-server `logError`). O formatador do
 * Node mostra as propriedades extras do erro (`detail`, `where` do pg, com valores de coluna).
 *
 * Em vez de mexer nos ouvintes do processo (o filtro do Next em unhandled-rejection.external.js e a vida do processo
 * ficam intactos), todo argumento de console.error/warn/log/info/debug passa por `argumentosSegurosDoConsole` antes
 * de chegar ao método original (rejeição com objeto simples `{code, detail}` ou com texto também chega aqui): mesma
 * linha do Next, mesmo prefixo, sem o dado. Uma vez por console. Nunca lança: argumento que falha vira o marcador
 * fixo; se a própria proteção falhar, a chamada sai só com o marcador. Devolve se instalou.
 */
export function protegerConsoleDeErros(alvo: ConsoleProtegivel = console as unknown as ConsoleProtegivel): boolean {
  try {
    const marcado = alvo as unknown as Record<symbol, unknown>;
    if (marcado[CHAVE_CONSOLE]) return false;
    for (const metodo of METODOS_PROTEGIDOS) {
      const original = alvo[metodo];
      if (typeof original !== "function") continue;
      alvo[metodo] = function consoleSemErroCru(this: unknown, ...args: unknown[]) {
        let seguros: unknown[];
        try {
          seguros = argumentosSegurosDoConsole(args);
        } catch {
          seguros = [ARGUMENTO_OMITIDO];
        }
        return original.apply(this, seguros);
      };
    }
    Object.defineProperty(marcado, CHAVE_CONSOLE, { value: true, enumerable: false });
    return true;
  } catch {
    return false;
  }
}
