import { erroParaLog } from "../db/erro-seguro.ts";

/**
 * A linha crua do próprio Next sem dado pessoal (observabilidade 6a-2, 12/12/2026). O Next 16.3.4 imprime o erro cru em
 * cerca de 20 pontos, sempre por `console.*` (orquestracao/loop/observabilidade-6a2-20261212/mapa-next-16.3.4.md), e o
 * formatador de `Error` que ele instala em produção (next/dist/server/patch-error-inspect.js) copia mensagem, `cause` e
 * todas as propriedades enumeráveis: é por ele que o `detail` do pg sai. Aqui, só em produção e só no runtime Node:
 *
 * 1. o formatador de `Error` do processo passa a ser o NOSSO, de LISTA DE PERMISSÃO: `[erro <erroParaLog(erro)>]`;
 * 2. os ouvintes de `unhandledRejection` e `uncaughtException` são trocados por invólucros que chamam o MESMO original
 *    com o valor ajustado: `Error` igual (o formatador cuida dele), postpone do React igual, qualquer outro vira o texto
 *    `[valor não-Error] <erroParaLog(valor)>`. Na fila privada do filtro de rejeições do Next só o ouvinte do próprio
 *    Next é trocado; os de terceiros ficam intactos (resíduo). Nunca acrescenta nem retira ouvinte de vez.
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
 * reinstala o ouvinte se `process.listeners('unhandledRejection')` não contiver o valor desta chave.
 */
const CHAVE_DO_OUVINTE_DO_NEXT = Symbol.for("next.unhandledRejectionListener");
/** Filtro de rejeições do Next (unhandled-rejection.external.js): é `process.listeners(...)[0]` e nunca é trocado. */
const CHAVE_DO_FILTRO_DO_NEXT = Symbol.for("next.unhandledRejectionFilter");
const POSTPONE_DO_REACT = Symbol.for("react.postpone");
export const PREFIXO_VALOR_NAO_ERROR = "[valor não-Error]";
const ILEGIVEL = '{"nome":"ERRO_ILEGIVEL"}';
/** Linha fixa, sem dado variável, quando o formatador não pôde ser instalado. */
export const AVISO_SEM_FORMATADOR = "[Kidmais processo] formatador de erro indisponível: linhas de requisição do Next sem proteção";

export const EVENTOS_DO_PROCESSO = ["unhandledRejection", "uncaughtException"] as const;
type EventoDoProcesso = (typeof EVENTOS_DO_PROCESSO)[number];
type Ouvinte = (...args: unknown[]) => unknown;
type Ambiente = Readonly<Record<string, string | undefined>>;
type EhProxy = (v: unknown) => boolean;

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
 * Valor que chega ao ouvinte original, dado o `$$typeof` já lido UMA vez pelo invólucro. Postpone do React passa igual
 * (os ouvintes do Next o ignoram). `Error` do realm atual que não é Proxy passa igual quando o nosso formatador está
 * instalado; sem ele, vira o texto `[erro <erroParaLog>]`. O resto (objeto, texto, Proxy, Error de outro realm, que
 * não usa o nosso formatador) vira texto pela lista de permissão. Nunca lança.
 */
export function valorParaOuvinte(valor: unknown, tipo: unknown, ehProxy: EhProxy, comFormatador = true): unknown {
  try {
    if (valor !== null && typeof valor === "object") {
      if (tipo === POSTPONE_DO_REACT) return valor;
      if (!ehProxy(valor) && valor instanceof Error) return comFormatador ? valor : `[erro ${erroParaLog(valor)}]`;
    }
    return `${PREFIXO_VALOR_NAO_ERROR} ${erroParaLog(valor)}`;
  } catch {
    return `${PREFIXO_VALOR_NAO_ERROR} ${ILEGIVEL}`;
  }
}

/**
 * Invólucro de um ouvinte: chama o MESMO original, com o mesmo `this` e os demais argumentos, trocando só o primeiro.
 * Lê `$$typeof` do objeto UMA vez, como o isPostpone dos ouvintes do Next faria; se a leitura lançar, essa MESMA exceção
 * sobe e o original não é chamado (no original ela também subiria antes de imprimir): o valor cru nunca é entregue
 * depois de uma leitura que lançou. O que o original lançar continua lançando (vida e morte do processo iguais).
 */
function envolver(original: Ouvinte, ehProxy: EhProxy, comFormatador: boolean): Ouvinte {
  const involucro = function (this: unknown, valor: unknown, ...resto: unknown[]) {
    const tipo = valor !== null && typeof valor === "object" ? (valor as { $$typeof?: unknown }).$$typeof : undefined;
    return Reflect.apply(original, this, [valorParaOuvinte(valor, tipo, ehProxy, comFormatador), ...resto]);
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

type Opcoes = { ehProxy: EhProxy; comFormatador: boolean };

function filtroDoNext(evento: EventoDoProcesso, primeiro: unknown): boolean {
  return evento === "unhandledRejection" && (globalThis as Record<symbol, unknown>)[CHAVE_DO_FILTRO_DO_NEXT] === true &&
    typeof primeiro === "function" && primeiro.name === "filteringUnhandledRejectionHandler";
}

function lista(processo: ProcessoComOuvintes, evento: EventoDoProcesso): Ouvinte[] {
  return Array.from(processo.listeners(evento)) as Ouvinte[];
}

/**
 * Fila privada do filtro do Next (`process.listeners` devolve `[filtro, ...fila]`; `on` acrescenta ao fim e
 * `removeListener` tira a última ocorrência; `once` fica num registro interno que não se vê de fora). Só o ouvinte do
 * próprio Next (o da chave global, que ele registra com `on`) é trocado, e só quando depois dele na fila não há ouvinte
 * de terceiro: o invólucro entra no fim, então ele só pode passar à frente dos NOSSOS. Terceiro depois dele: nada muda
 * (resíduo). Ordem: o invólucro entra ANTES de o original sair; se entrar falhar, nada mudou; se algo falhar depois, o
 * original volta antes de o invólucro sair, e se ele não puder voltar o invólucro fica (a fila nunca diminui).
 */
function trocarNaFilaDoFiltro(processo: ProcessoComOuvintes, opcoes: Opcoes): number {
  const evento = "unhandledRejection";
  const global = globalThis as Record<symbol, unknown>;
  const doNext = global[CHAVE_DO_OUVINTE_DO_NEXT];
  if (typeof doNext !== "function" || nosso(doNext)) return 0;
  const fila = lista(processo, evento).slice(1);
  const posicao = fila.lastIndexOf(doNext as Ouvinte);
  if (posicao < 0 || fila.indexOf(doNext as Ouvinte) !== posicao) return 0;
  if (fila.slice(posicao + 1).some((o) => !nosso(o))) return 0;
  const novo = envolver(doNext as Ouvinte, opcoes.ehProxy, opcoes.comFormatador);
  processo.on(evento, novo);
  try {
    processo.removeListener(evento, doNext as Ouvinte);
    const depois = lista(processo, evento).slice(1);
    const esperado = [...fila.slice(0, posicao), ...fila.slice(posicao + 1), novo];
    if (depois.length !== esperado.length || esperado.some((o, i) => depois[i] !== o)) throw new Error("TROCA_DIVERGENTE");
    global[CHAVE_DO_OUVINTE_DO_NEXT] = novo;
    return 1;
  } catch (falha) {
    try {
      if (!lista(processo, evento).includes(doNext as Ouvinte)) processo.on(evento, doNext as Ouvinte);
      processo.removeListener(evento, novo);
    } catch {
      // O original não voltou: o invólucro fica no lugar dele, e a chave aponta para quem está na fila.
      if (lista(processo, evento).includes(novo)) global[CHAVE_DO_OUVINTE_DO_NEXT] = novo;
    }
    throw falha;
  }
}

type TrocaNativa = { original: Ouvinte; novo: Ouvinte; once: boolean };

/**
 * Evento nativo (`uncaughtException`, ou `unhandledRejection` sem o filtro do Next). Lê pela lista crua
 * (`rawListeners`): `listeners()` desembrulha `.listener`, inclusive o dos nossos invólucros. `once` é o invólucro do
 * Node (`bound onceWrapper`, com o original em `.listener`) e continua `once`. Ordem: TODOS os invólucros entram antes
 * de qualquer original sair (se um não entrar, saem só os que entraram); depois saem os originais; só então cada
 * invólucro ganha `.listener = original`, para `process.removeListener(evento, original)` de quem registrou continuar
 * achando o seu ouvinte (`removeListener` varre do fim e casa `.listener`: antes da saída do original, ele casaria com
 * o invólucro). Os nossos que já estavam ficam onde estão; os invólucros entram depois deles.
 */
function trocarNativos(processo: ProcessoComOuvintes, evento: EventoDoProcesso, opcoes: Opcoes): number {
  const trocas: TrocaNativa[] = [];
  for (const cru of Array.from(processo.rawListeners(evento))) {
    const interno = ler(cru, "listener");
    if (nosso(cru) || nosso(interno)) continue;
    const once = typeof cru === "function" && cru.name === "bound onceWrapper" && typeof interno === "function";
    const original = (once ? interno : cru) as Ouvinte;
    trocas.push({ original, novo: envolver(original, opcoes.ehProxy, opcoes.comFormatador), once });
  }
  if (trocas.length === 0) return 0;
  const adicionados: TrocaNativa[] = [];
  try {
    for (const troca of trocas) {
      if (troca.once) processo.once(evento, troca.novo);
      else processo.on(evento, troca.novo);
      adicionados.push(troca);
    }
  } catch (falha) {
    for (let i = adicionados.length - 1; i >= 0; i--) {
      try {
        processo.removeListener(evento, adicionados[i].novo);
      } catch {
        // Fica um invólucro a mais: a fila nunca diminui.
      }
    }
    throw falha;
  }
  let falhou: unknown;
  for (let i = trocas.length - 1; i >= 0; i--) {
    try {
      processo.removeListener(evento, trocas[i].original);
    } catch (falha) {
      falhou ??= falha;
    }
  }
  const crus = Array.from(processo.rawListeners(evento));
  // Quantas ocorrências de cada original ficaram, contadas antes de qualquer `.listener` ser definido (senão um invólucro
  // já marcado contaria como original). Original registrado duas vezes: cada ocorrência que ficou segura um invólucro.
  const restantes = new Map<Ouvinte, number>();
  for (const troca of trocas) {
    if (!restantes.has(troca.original)) {
      restantes.set(troca.original, crus.filter((c) => c === troca.original || ler(c, "listener") === troca.original).length);
    }
  }
  for (const troca of trocas) {
    const ficou = restantes.get(troca.original) ?? 0;
    // O original não saiu: tira o invólucro dele (fica o original). Saiu: o invólucro passa a responder por ele.
    if (ficou > 0) {
      restantes.set(troca.original, ficou - 1);
      try {
        processo.removeListener(evento, troca.novo);
      } catch {
        // Original e invólucro juntos: nunca menos ouvintes do que antes.
      }
    } else {
      Object.defineProperty(troca.novo, "listener", { value: troca.original });
    }
  }
  if (falhou !== undefined) throw falhou;
  return trocas.length;
}

function trocarOuvintes(processo: ProcessoComOuvintes, evento: EventoDoProcesso, opcoes: Opcoes): number {
  const atuais = lista(processo, evento);
  if (atuais.length > 0 && filtroDoNext(evento, atuais[0])) return trocarNaFilaDoFiltro(processo, opcoes);
  // Sem o filtro, a chave do Next continua no original: `process.listeners` desembrulha o invólucro (`.listener`) e o
  // `registerUnhandledRejectionListener` do Next segue achando o dele.
  return trocarNativos(processo, evento, opcoes);
}

/**
 * Para cada evento de processo, envolve os ouvintes que já existem (menos os nossos e, na fila do filtro do Next, menos
 * os de terceiros). Idempotente; nunca lança; nunca termina com menos ouvintes. Devolve quantos foram envolvidos em cada
 * evento (-1 se a troca falhou).
 */
export function ajustarOuvintesDoProcesso(processo: ProcessoComOuvintes, ehProxy: EhProxy, comFormatador = true): Record<EventoDoProcesso, number> {
  const resultado = { unhandledRejection: 0, uncaughtException: 0 };
  for (const evento of EVENTOS_DO_PROCESSO) {
    try {
      resultado[evento] = trocarOuvintes(processo, evento, { ehProxy, comFormatador });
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
 * Sem o formatador (descritor não gravável, por exemplo), os invólucros entregam também o `Error` como texto seguro e
 * sai uma linha fixa de aviso (`AVISO_SEM_FORMATADOR`): as linhas que o Next imprime fora dos ouvintes ficam sem
 * proteção.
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
  ehProxy: EhProxy,
  depois?: (passada: () => void) => void,
  aviso: (linha: string) => void = console.error,
) {
  try {
    if (!deveInstalar(ambiente)) return null;
    const formatador = instalarFormatadorDeErro();
    if (!formatador) {
      try {
        aviso(AVISO_SEM_FORMATADOR);
      } catch {
        // Sem aviso: os invólucros seguem entregando texto seguro.
      }
    }
    const resultado = { formatador, ouvintes: ajustarOuvintesDoProcesso(processo, ehProxy, formatador) };
    try {
      depois?.(() => {
        ajustarOuvintesDoProcesso(processo, ehProxy, formatador);
      });
    } catch {
      // Sem segunda passada: o ouvinte que chegar depois fica no resíduo documentado.
    }
    return resultado;
  } catch {
    return null;
  }
}
