import { erroParaLog } from "../db/erro-seguro.ts";

/**
 * A linha crua do próprio Next sem dado pessoal (observabilidade 6a-2, 12/12/2026). O Next 16.3.4 imprime o erro cru em
 * cerca de 20 pontos, sempre por `console.*` (orquestracao/loop/observabilidade-6a2-20261212/mapa-next-16.3.4.md), e o
 * formatador de `Error` que ele instala em produção (next/dist/server/patch-error-inspect.js) copia mensagem, `cause` e
 * todas as propriedades enumeráveis: é por ele que o `detail` do pg sai. Aqui, só em produção e só no runtime Node:
 *
 * 1. o formatador de `Error` do processo passa a ser o NOSSO, de LISTA DE PERMISSÃO: `[erro <erroParaLog(erro)>]`;
 * 2. em `unhandledRejection` e `uncaughtException`, cada ouvinte que já existe (menos os nossos) é trocado por um
 *    invólucro que chama o MESMO original com o valor ajustado: `Error` igual, postpone do React igual, qualquer outro
 *    vira o texto `[valor não-Error] <erroParaLog(valor)>`. Mesmo número e ordem de ouvintes.
 *
 * Não embrulha `console` e não mascara texto livre: texto que não é erro (ex.: `Failed to handle request for <url>`)
 * sai como sempre. Resíduo e provas em docs/arquitetura/README.md.
 */

const INSPECIONAR = Symbol.for("nodejs.util.inspect.custom");
/** Marca (no globalThis compartilhado) das funções nossas: formatador, invólucros e o registro de rejeições da 6a-1. */
export const MARCA_DO_PROCESSO = Symbol.for("kidmais.erroDoProcesso");
/** O original guardado no invólucro (para a prova e para não envolver duas vezes). */
export const ORIGINAL_DO_INVOLUCRO = Symbol.for("kidmais.erroDoProcesso.original");
/**
 * Chave do Next (process-error-handlers.js) que guarda o ouvinte de rejeição dele, compartilhada entre as cópias do
 * módulo (servidor e bundles de rota). O manipulador de rota chama `installProcessErrorHandlers` a cada requisição e
 * reinstala o ouvinte se `process.listeners` não contiver o valor desta chave: ao trocar o ouvinte pelo invólucro, a
 * chave passa a apontar para o invólucro, senão o original voltaria (cru e em dobro) na primeira requisição.
 */
const CHAVE_DO_OUVINTE_DO_NEXT = Symbol.for("next.unhandledRejectionListener");
/** Filtro de rejeições do Next (unhandled-rejection.external.js): é `process.listeners(...)[0]` e nunca é trocado. */
const CHAVE_DO_FILTRO_DO_NEXT = Symbol.for("next.unhandledRejectionFilter");
const POSTPONE_DO_REACT = Symbol.for("react.postpone");
export const PREFIXO_VALOR_NAO_ERROR = "[valor não-Error]";
const ILEGIVEL = '{"nome":"ERRO_ILEGIVEL"}';

export const EVENTOS_DO_PROCESSO = ["unhandledRejection", "uncaughtException"] as const;
type EventoDoProcesso = (typeof EVENTOS_DO_PROCESSO)[number];
type Ouvinte = (...args: unknown[]) => unknown;
type Ambiente = Readonly<Record<string, string | undefined>>;

/** Só no `next start`: runtime Node e NODE_ENV=production (nunca `next dev`, nunca testes). */
export function deveInstalar(ambiente: Ambiente): boolean {
  try {
    return ambiente.NEXT_RUNTIME === "nodejs" && ambiente.NODE_ENV === "production";
  } catch {
    return false;
  }
}

function nosso(valor: unknown): boolean {
  try {
    return typeof valor === "function" && (valor as unknown as Record<symbol, unknown>)[MARCA_DO_PROCESSO] === true;
  } catch {
    return false;
  }
}

/** Marca uma função como nossa (não é envolvida). Usado pelo registro de rejeições da 6a-1. Nunca lança. */
export function marcarComoNosso<T extends object>(funcao: T): T {
  try {
    Object.defineProperty(funcao, MARCA_DO_PROCESSO, { value: true });
  } catch {
    // Função congelada: no pior caso ela é envolvida, e o invólucro entrega o mesmo valor a quem já sanitiza.
  }
  return funcao;
}

/** O formatador: `this` é qualquer coisa (chamada direta do método, objeto que herda de Error.prototype). */
const formatarErro = marcarComoNosso(function formatarErroDoKidmais(this: unknown): string {
  try {
    return `[erro ${erroParaLog(this)}]`;
  } catch {
    return `[erro ${ILEGIVEL}]`;
  }
});

/**
 * Troca o formatador de `Error.prototype` (o do Next foi instalado antes, ao carregar node-environment) pelo nosso.
 * Idempotente; nunca lança. Não toca em `Error.prepareStackTrace`. Devolve se o nosso está instalado.
 */
export function instalarFormatadorDeErro(prototipo: object = Error.prototype): boolean {
  try {
    const alvo = prototipo as Record<symbol, unknown>;
    if (nosso(alvo[INSPECIONAR])) return true;
    alvo[INSPECIONAR] = formatarErro;
    return alvo[INSPECIONAR] === formatarErro;
  } catch {
    return false;
  }
}

/** Lê sem deixar getter ou Proxy lançar. */
function ler(alvo: unknown, chave: PropertyKey): unknown {
  try {
    return (alvo as Record<PropertyKey, unknown>)[chave];
  } catch {
    return undefined;
  }
}

/**
 * Valor que chega ao ouvinte original. `Error` (do realm atual, que não é Proxy) passa igual: o formatador acima cuida
 * dele. Postpone do React passa igual (os ouvintes do Next o ignoram). O resto (objeto, texto, Proxy, Error de outro
 * realm, que não usa o nosso formatador) vira texto pela lista de permissão. Nunca lança.
 *
 * Exceção, pela vida e morte do processo: objeto cujo `$$typeof` não se deixa ler (getter ou Proxy que lança) passa
 * igual. Os ouvintes do Next leem `$$typeof` (isPostpone) antes de imprimir; com esse valor eles lançam ali, sem
 * imprimir, e no `uncaughtException` isso derruba o processo. Trocar o valor por texto faria o processo sobreviver onde
 * hoje morre.
 */
export function valorParaOuvinte(valor: unknown, ehProxy: (v: unknown) => boolean): unknown {
  try {
    if (valor !== null && typeof valor === "object") {
      let tipo: unknown;
      try {
        tipo = (valor as { $$typeof?: unknown }).$$typeof;
      } catch {
        return valor;
      }
      if (tipo === POSTPONE_DO_REACT) return valor;
      if (ehProxy(valor)) return `${PREFIXO_VALOR_NAO_ERROR} ${erroParaLog(valor)}`;
      if (valor instanceof Error) return valor;
    }
    return `${PREFIXO_VALOR_NAO_ERROR} ${erroParaLog(valor)}`;
  } catch {
    return `${PREFIXO_VALOR_NAO_ERROR} ${ILEGIVEL}`;
  }
}

/**
 * Invólucro de um ouvinte: chama o MESMO original, com o mesmo `this` e os demais argumentos, trocando só o primeiro.
 * O ajuste nunca lança; o que o original lançar continua lançando (vida e morte do processo iguais).
 */
function envolver(original: Ouvinte, ehProxy: (v: unknown) => boolean): Ouvinte {
  const involucro = function (this: unknown, valor: unknown, ...resto: unknown[]) {
    return Reflect.apply(original, this, [valorParaOuvinte(valor, ehProxy), ...resto]);
  };
  marcarComoNosso(involucro);
  Object.defineProperty(involucro, ORIGINAL_DO_INVOLUCRO, { value: original });
  return involucro;
}

/** O mínimo do `process` usado aqui (os elementos das listas são sempre funções). */
type ProcessoComOuvintes = {
  listeners(evento: EventoDoProcesso): readonly unknown[];
  rawListeners(evento: EventoDoProcesso): readonly unknown[];
  on(evento: EventoDoProcesso, ouvinte: Ouvinte): unknown;
  once(evento: EventoDoProcesso, ouvinte: Ouvinte): unknown;
  removeListener(evento: EventoDoProcesso, ouvinte: Ouvinte): unknown;
};

type Troca = { original: Ouvinte; novo: Ouvinte; once: boolean };

function filtroDoNext(evento: EventoDoProcesso, primeiro: unknown): boolean {
  return evento === "unhandledRejection" && (globalThis as Record<symbol, unknown>)[CHAVE_DO_FILTRO_DO_NEXT] === true &&
    typeof primeiro === "function" && primeiro.name === "filteringUnhandledRejectionHandler";
}

function reinstalar(processo: ProcessoComOuvintes, evento: EventoDoProcesso, tirar: readonly Ouvinte[], por: ReadonlyArray<{ ouvinte: Ouvinte; once: boolean }>) {
  for (let i = tirar.length - 1; i >= 0; i--) processo.removeListener(evento, tirar[i]);
  for (const { ouvinte, once } of por) {
    if (once) processo.once(evento, ouvinte);
    else processo.on(evento, ouvinte);
  }
}

/** Troca os ouvintes de um evento; devolve quantos foram envolvidos. Lança só para o chamador restaurar. */
function trocarOuvintes(processo: ProcessoComOuvintes, evento: EventoDoProcesso, ehProxy: (v: unknown) => boolean): number {
  const antes = Array.from(processo.listeners(evento)) as Ouvinte[];
  const inicio = antes.length > 0 && filtroDoNext(evento, antes[0]) ? 1 : 0;
  const crus = Array.from(processo.rawListeners(evento)) as Ouvinte[];
  // `once` só é visível quando rawListeners mostra a mesma fila (fora do filtro do Next): o invólucro de `once` do Node
  // guarda o ouvinte em `.listener`. Na fila privada do filtro não há como saber; o Next não usa `once` ali.
  const mesmaFila = crus.length === antes.length;
  const trocas: Troca[] = antes.slice(inicio).map((original, i) => ({
    original,
    novo: nosso(original) ? original : envolver(original, ehProxy),
    once: mesmaFila && crus[inicio + i] !== original && ler(crus[inicio + i], "listener") === original,
  }));
  const envolvidos = trocas.filter((t) => t.novo !== t.original).length;
  if (envolvidos === 0) return 0;
  const global = globalThis as Record<symbol, unknown>;
  const chaveAntes = global[CHAVE_DO_OUVINTE_DO_NEXT];
  try {
    reinstalar(processo, evento, trocas.map((t) => t.original), trocas.map((t) => ({ ouvinte: t.novo, once: t.once })));
    const depois = Array.from(processo.listeners(evento)) as Ouvinte[];
    if (depois.length !== antes.length || trocas.some((t, i) => depois[inicio + i] !== t.novo)) throw new Error("TROCA_DIVERGENTE");
    if (evento === "unhandledRejection") {
      const doNext = trocas.find((t) => t.original === chaveAntes);
      if (doNext) global[CHAVE_DO_OUVINTE_DO_NEXT] = doNext.novo;
    }
    return envolvidos;
  } catch (falha) {
    // Volta ao que era: tira o que estiver depois do filtro e põe os originais na ordem de antes.
    try {
      const atuais = (Array.from(processo.listeners(evento)) as Ouvinte[]).slice(inicio);
      reinstalar(processo, evento, atuais, trocas.map((t) => ({ ouvinte: t.original, once: t.once })));
      global[CHAVE_DO_OUVINTE_DO_NEXT] = chaveAntes;
    } catch {
      // Restauração impossível: nada mais a fazer sem arriscar o processo.
    }
    throw falha;
  }
}

/**
 * Para cada evento de processo, envolve os ouvintes que já existem (menos os nossos). Idempotente; nunca lança; não
 * acrescenta nem retira ouvinte. Devolve quantos foram envolvidos em cada evento (-1 se a troca falhou e foi desfeita).
 */
export function ajustarOuvintesDoProcesso(processo: ProcessoComOuvintes, ehProxy: (v: unknown) => boolean): Record<EventoDoProcesso, number> {
  const resultado = { unhandledRejection: 0, uncaughtException: 0 };
  for (const evento of EVENTOS_DO_PROCESSO) {
    try {
      resultado[evento] = trocarOuvintes(processo, evento, ehProxy);
    } catch {
      resultado[evento] = -1;
    }
  }
  return resultado;
}

/**
 * O que o `register()` chama. Só com NEXT_RUNTIME=nodejs e NODE_ENV=production; nunca lança. `ehProxy` vem de
 * `node:util` (types.isProxy), importado pelo instrumentation.ts só no runtime Node.
 *
 * `depois` agenda uma segunda passada dos invólucros (o instrumentation.ts usa setImmediate). No `next start` do
 * 16.3.4 o `register()` corre numa cadeia de promessas que o construtor do NextNodeServer dispara, em paralelo com a
 * cadeia que termina instalando o ouvinte `uncaughtException` do router-server (`logError`, router-server.js ~l.650),
 * também só de microtarefas. Quem chega primeiro depende da contagem de microtarefas; a segunda passada, numa tarefa
 * seguinte, sempre encontra esse ouvinte já instalado e o envolve. A passada é idempotente: o que já é invólucro ou
 * nosso fica como está.
 */
export function instalarErrosDoProcesso(
  ambiente: Ambiente,
  processo: ProcessoComOuvintes,
  ehProxy: (v: unknown) => boolean,
  depois?: (passada: () => void) => void,
) {
  try {
    if (!deveInstalar(ambiente)) return null;
    const resultado = { formatador: instalarFormatadorDeErro(), ouvintes: ajustarOuvintesDoProcesso(processo, ehProxy) };
    try {
      depois?.(() => {
        ajustarOuvintesDoProcesso(processo, ehProxy);
      });
    } catch {
      // Sem segunda passada: o ouvinte que chegar depois fica no resíduo documentado.
    }
    return resultado;
  } catch {
    return null;
  }
}
