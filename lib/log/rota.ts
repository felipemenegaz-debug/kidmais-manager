import {
  CABECALHO_REQUISICAO,
  comContexto,
  contextoAtual,
  ehIdDeRequisicao,
  ehMetodoHttp,
  ehModeloDeRota,
  gerarIdDeRequisicao,
  type ContextoDaRequisicao,
} from "./contexto.ts";
import { registrar } from "./registro.ts";

/**
 * Invólucro das rotas (observabilidade 6b-1, 12/12/2026): `export const GET = rota("/api/x/[id]", async function GET(...) {...})`.
 * Transparente: chama o handler com os MESMOS argumentos (inclusive o segundo, com `params`) e o mesmo `this`, devolve
 * EXATAMENTE o mesmo valor (a mesma promessa, que resolve na mesma resposta) e relança o MESMO erro. Não lê corpo nem
 * mexe em cabeçalho de resposta. Só faz três coisas:
 *
 * 1. abre o contexto da requisição (lib/log/contexto.ts) com o id do cabeçalho de pedido `x-kidmais-requisicao` (posto
 *    pelo proxy.ts) quando ele tem o formato exato, senão um id novo; o modelo literal da rota e o método;
 * 2. mede o tempo até a resposta ser devolvida ou o erro lançado;
 * 3. a partir de LIMIAR_LENTA_MS emite uma linha `[Kidmais requisição] lenta {req, rota, metodo, status, ms, empresa}`.
 *    Requisição normal não gera linha.
 *
 * O modelo é escrito pelo scripts/aplicar-rota-observada.mjs e conferido contra o caminho do arquivo em
 * lib/arquitetura/guarda-rotas.test.ts. Chamada já dentro de um contexto (um handler chamando outro do mesmo arquivo)
 * passa direto, sem contexto nem linha novos. Qualquer falha do log é engolida: nunca derruba a rota.
 */

/** Limiar da linha de requisição lenta (constante de código, sem variável de ambiente). */
export const LIMIAR_LENTA_MS = 1000;
export const PREFIXO_REQUISICAO = "[Kidmais requisição]";
export const EVENTO_LENTA = "lenta";

type Opcoes = Readonly<{ relogio?: () => number; saida?: (linha: string) => void }>;

function relogioPadrao(): number {
  return typeof performance === "object" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function ler(alvo: unknown, chave: string): unknown {
  if (alvo === null || (typeof alvo !== "object" && typeof alvo !== "function")) return undefined;
  try {
    return (alvo as Record<string, unknown>)[chave];
  } catch {
    return undefined;
  }
}

/** Id do cabeçalho de pedido, só no formato exato. Nunca lança. */
export function idDoPedido(pedido: unknown): string | null {
  try {
    const cabecalhos = ler(pedido, "headers") as { get?: unknown } | undefined;
    if (!cabecalhos || typeof cabecalhos.get !== "function") return null;
    const valor = (cabecalhos.get as (nome: string) => unknown).call(cabecalhos, CABECALHO_REQUISICAO);
    return ehIdDeRequisicao(valor) ? valor : null;
  } catch {
    return null;
  }
}

function abrir(modelo: string, pedido: unknown): ContextoDaRequisicao | null {
  try {
    if (contextoAtual()) return null;
    const req = idDoPedido(pedido) ?? gerarIdDeRequisicao();
    if (!req) return null;
    const metodo = ler(pedido, "method");
    return { req, rota: ehModeloDeRota(modelo) ? modelo : "<sem modelo>", metodo: ehMetodoHttp(metodo) ? metodo : null };
  } catch {
    return null;
  }
}

function medir(contexto: ContextoDaRequisicao, inicio: number, resultado: unknown, opcoes: Opcoes | undefined) {
  try {
    // O limiar compara a duração BRUTA; só o valor do JSON é arredondado (999,6 ms não vira linha de 1000 ms).
    const duracao = (opcoes?.relogio ?? relogioPadrao)() - inicio;
    if (!(duracao >= LIMIAR_LENTA_MS)) return;
    const status = ler(resultado, "status");
    // `req`, `rota` e `empresa` saem do contexto capturado por este invólucro, passado explicitamente ao logger (o
    // `then` lateral pode rodar fora do fluxo do handler); o evento só informa as chaves dele.
    registrar(
      PREFIXO_REQUISICAO,
      EVENTO_LENTA,
      { metodo: contexto.metodo, status: Number.isSafeInteger(status) ? status : null, ms: Math.round(duracao) },
      "aviso",
      opcoes?.saida,
      contexto,
    );
  } catch {
    // O log nunca muda a resposta.
  }
}

function ehThenable(valor: unknown): valor is PromiseLike<unknown> {
  try {
    return valor !== null && (typeof valor === "object" || typeof valor === "function") && typeof (valor as { then?: unknown }).then === "function";
  } catch {
    return false;
  }
}

export function rota<H extends (...args: never[]) => unknown>(modelo: string, handler: H, opcoes?: Opcoes): H {
  const envolto = function (this: unknown, ...args: unknown[]): unknown {
    const contexto = abrir(modelo, args[0]);
    if (!contexto) return Reflect.apply(handler, this, args);
    let inicio = 0;
    try {
      inicio = (opcoes?.relogio ?? relogioPadrao)();
    } catch {
      inicio = 0;
    }
    let resultado: unknown;
    try {
      resultado = comContexto(contexto, () => Reflect.apply(handler, this, args));
    } catch (erro) {
      medir(contexto, inicio, undefined, opcoes);
      throw erro;
    }
    if (ehThenable(resultado)) {
      try {
        // Ramo lateral só para medir: a promessa devolvida é a própria do handler, e a rejeição continua sendo do Next.
        resultado.then(
          (valor) => medir(contexto, inicio, valor, opcoes),
          () => medir(contexto, inicio, undefined, opcoes),
        );
      } catch {
        // `then` que lança: sem medida.
      }
    } else {
      medir(contexto, inicio, resultado, opcoes);
    }
    return resultado;
  };
  return envolto as unknown as H;
}
