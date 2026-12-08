import type { DbExecutor } from "../db/contracts.ts";

/**
 * Limite de conexões da disponibilidade pública (08/12/2026: o Postgres de production, 256 MB, morreu por memória com
 * 10 conexões ativas). Um GET faz leituras em paralelo; o limite é por CONSULTA e compartilhado por todos os pedidos do
 * processo: no máximo `consultas` em voo ao mesmo tempo, as demais esperam em fila. Acima de `pedidos` pedidos
 * pendentes, a rota responde 503 sem tocar o banco. Cada consulta é um `query` avulso do pool (sem transação nem
 * conexão segurada), então esperar na fila nunca prende uma conexão: não há impasse.
 */
export const LIMITE_CONSULTAS_DISPONIBILIDADE = { consultas: 4, pedidos: 20 } as const;

/** Pedido abortado pelo cliente: a consulta seguinte não chega ao banco. Não é falha do servidor. */
export class ConsultaCancelada extends Error {
  constructor() {
    super("Pedido cancelado pelo cliente.");
    this.name = "ConsultaCancelada";
  }
}

export function consultaCancelada(erro: unknown): erro is ConsultaCancelada {
  return erro instanceof ConsultaCancelada;
}

export function criarLimiteConsultas(limites: { consultas: number; pedidos: number } = LIMITE_CONSULTAS_DISPONIBILIDADE) {
  let emVoo = 0;
  let pedidos = 0;
  const fila: Array<() => void> = [];

  async function ocuparVaga() {
    if (emVoo < limites.consultas) {
      emVoo += 1;
      return;
    }
    await new Promise<void>((resolve) => fila.push(resolve));
  }

  function liberarVaga() {
    // A vaga passa direto para o próximo da fila (emVoo não muda); sem fila, ela volta a ficar livre.
    const proximo = fila.shift();
    if (proximo) proximo();
    else emVoo -= 1;
  }

  return {
    /** Registra um pedido pendente; null = fila cheia (responder 503). A função devolvida encerra o pedido (idempotente). */
    entrarPedido(): (() => void) | null {
      if (pedidos >= limites.pedidos) return null;
      pedidos += 1;
      let saiu = false;
      return () => {
        if (saiu) return;
        saiu = true;
        pedidos -= 1;
      };
    },
    /** Executor que passa pelo limite. Com o pedido já abortado, a consulta não é feita. */
    executor(base: DbExecutor, signal?: AbortSignal): DbExecutor {
      return {
        async query<Row extends object>(sql: string, params?: readonly unknown[]) {
          if (signal?.aborted) throw new ConsultaCancelada();
          await ocuparVaga();
          try {
            if (signal?.aborted) throw new ConsultaCancelada();
            return await base.query<Row>(sql, params);
          } finally {
            liberarVaga();
          }
        },
      };
    },
    /** Só para testes e diagnóstico. */
    estado() {
      return { emVoo, naFila: fila.length, pedidos };
    },
  };
}

/** Instância única do processo, usada pelo GET /api/disponibilidade. */
export const limiteDaDisponibilidade = criarLimiteConsultas();
