/**
 * Consulta da agenda do mês (08/12/2026, disponibilidade sem derrubar o banco): ao trocar de mês, espera `esperaMs`
 * antes de consultar e cancela o pedido anterior com AbortController. Pedido cancelado não vira erro nem encerra o
 * "carregando" do pedido novo: só o último chama os retornos.
 */
export const ESPERA_TROCA_DE_MES_MS = 300;

/** O que define a consulta do mês na tela. */
export type ChaveConsulta = { ano: number; mes: number; empresa: string | null; convidados: number };

export function mudaDeMes(antes: { ano: number; mes: number }, depois: { ano: number; mes: number }) {
  return antes.ano !== depois.ano || antes.mes !== depois.mes;
}

/**
 * Espera antes de consultar, derivada no efeito (vale para qualquer origem da troca: setas, "voltar ao mês atual",
 * datas próximas): só ano/mês mudaram desde a última consulta = troca de mês (300 ms); primeira carga, outra empresa
 * ou outro número de convidados = na hora.
 */
export function esperaDaConsulta(anterior: ChaveConsulta | null, atual: ChaveConsulta) {
  const trocaDeMes = anterior !== null && anterior.empresa === atual.empresa && anterior.convidados === atual.convidados
    && mudaDeMes(anterior, atual);
  return trocaDeMes ? ESPERA_TROCA_DE_MES_MS : 0;
}

/**
 * Mensagem do servidor que a tela mostra como veio: agenda pública sem contexto (AGENDA_PUBLICA_*) e agenda ocupada
 * (DISPONIBILIDADE_OCUPADA, 503 do limite de consultas). Outras falhas: null (a tela usa a mensagem genérica).
 */
export function mensagemDoServidor(codigo: unknown, erro: unknown): string | null {
  const c = String(codigo ?? "");
  return (c.startsWith("AGENDA_PUBLICA_") || c === "DISPONIBILIDADE_OCUPADA") && typeof erro === "string" && erro ? erro : null;
}

type Relogio = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};

const relogioPadrao: Relogio = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Agenda a consulta; a função devolvida a cancela (limpa a espera e aborta o pedido em andamento). */
export function agendarConsulta<T>(
  buscar: (signal: AbortSignal) => Promise<T>,
  retornos: { esperaMs: number; aoResultado(valor: T): void; aoErro(falha: unknown): void; aoFim(): void },
  relogio: Relogio = relogioPadrao,
): () => void {
  const controle = new AbortController();
  const executar = async () => {
    try {
      const valor = await buscar(controle.signal);
      if (!controle.signal.aborted) retornos.aoResultado(valor);
    } catch (falha) {
      if (!controle.signal.aborted) retornos.aoErro(falha);
    } finally {
      if (!controle.signal.aborted) retornos.aoFim();
    }
  };
  const espera = relogio.setTimeout(() => void executar(), Math.max(0, retornos.esperaMs));
  return () => {
    relogio.clearTimeout(espera);
    controle.abort();
  };
}
