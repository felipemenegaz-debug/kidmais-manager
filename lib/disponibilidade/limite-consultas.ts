import type { DbExecutor } from "../db/contracts.ts";

/**
 * Limite de conexões da disponibilidade pública (08/12/2026: o Postgres de production, 256 MB, morreu por memória com
 * 10 conexões ativas). Um GET faz leituras em paralelo; o limite é por CONSULTA e compartilhado por todos os pedidos do
 * processo: no máximo `consultas` em voo ao mesmo tempo, as demais esperam em fila. Acima de `pedidos` pedidos
 * admitidos, a rota responde 503 sem tocar o banco. Cada consulta é um `query` avulso do pool (sem transação nem
 * conexão segurada), então esperar na fila nunca prende uma conexão: não há impasse.
 */
export const LIMITE_CONSULTAS_DISPONIBILIDADE = { consultas: 4, pedidos: 20 } as const;

/** Pedido abortado pelo cliente ou já encerrado: a consulta não chega ao banco. Não é falha do servidor. */
export class ConsultaCancelada extends Error {
  constructor() {
    super("Pedido cancelado ou encerrado: consulta não feita.");
    this.name = "ConsultaCancelada";
  }
}

export function consultaCancelada(erro: unknown): erro is ConsultaCancelada {
  return erro instanceof ConsultaCancelada;
}

/** Um pedido admitido: as consultas dele passam pelo limite; encerrar() recusa consultas novas. */
export type PedidoLimitado = {
  executor(base: DbExecutor, signal?: AbortSignal): DbExecutor;
  /**
   * Encerra o pedido (idempotente): consultas novas são recusadas e a vaga de pedido volta só quando as consultas já
   * iniciadas por ele terminarem (um ramo do Promise.all que ainda esteja consultando continua contando).
   */
  encerrar(): void;
};

export function criarLimiteConsultas(limites: { consultas: number; pedidos: number } = LIMITE_CONSULTAS_DISPONIBILIDADE) {
  let emVoo = 0;
  let pedidos = 0;
  const fila: Array<() => void> = [];

  /** Vaga livre ou lugar na fila; abortado enquanto espera, sai da fila na hora (ConsultaCancelada, sem vaga a devolver). */
  function ocuparVaga(signal?: AbortSignal): Promise<void> {
    if (emVoo < limites.consultas) {
      emVoo += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const entrar = () => {
        signal?.removeEventListener("abort", sair);
        resolve();
      };
      const sair = () => {
        const posicao = fila.indexOf(entrar);
        if (posicao >= 0) fila.splice(posicao, 1);
        reject(new ConsultaCancelada());
      };
      fila.push(entrar);
      signal?.addEventListener("abort", sair, { once: true });
    });
  }

  function liberarVaga() {
    // A vaga passa direto para o próximo da fila (emVoo não muda); sem fila, ela volta a ficar livre.
    const proximo = fila.shift();
    if (proximo) proximo();
    else emVoo -= 1;
  }

  return {
    /** Admite um pedido; null = fila cheia (responder 503 sem consultar). */
    entrarPedido(): PedidoLimitado | null {
      if (pedidos >= limites.pedidos) return null;
      pedidos += 1;
      let encerrado = false;
      let liberado = false;
      let ativas = 0;
      const devolverPedido = () => {
        if (liberado || !encerrado || ativas > 0) return;
        liberado = true;
        pedidos -= 1;
      };
      return {
        executor(base, signal) {
          return {
            async query<Row extends object>(sql: string, params?: readonly unknown[]) {
              if (encerrado || signal?.aborted) throw new ConsultaCancelada();
              ativas += 1;
              try {
                await ocuparVaga(signal);
                try {
                  if (encerrado || signal?.aborted) throw new ConsultaCancelada();
                  return await base.query<Row>(sql, params);
                } finally {
                  liberarVaga();
                }
              } finally {
                ativas -= 1;
                devolverPedido();
              }
            },
          };
        },
        encerrar() {
          encerrado = true;
          devolverPedido();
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
