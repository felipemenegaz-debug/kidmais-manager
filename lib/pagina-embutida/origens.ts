/**
 * Origens (até 3) em que o buffet deixou a página dele ser embutida (tabela pagina_embutida_origens, migration 155).
 *
 * Lida pelo proxy a cada pedido de /e/<código>/..., com cache curto por código para não ir ao banco a cada clique.
 * Falha fechada: tabela ausente (155 não aplicada), erro ou demora viram lista vazia = ninguém embute. O erro fica
 * no cache por pouco tempo, para um banco fora do ar não receber uma consulta por pedido.
 * Só leitura; a página continua decidindo sozinha se o buffet atende (exigirEmpresaPublica).
 */
import type { DbExecutor } from "../db/contracts";

export const CACHE_MS = 60_000;
export const CACHE_ERRO_MS = 10_000;
/** A página não espera o banco mais que isto para saber quem pode embuti-la; passou, ninguém embute. */
export const PRAZO_MS = 2_000;
const CAPACIDADE = 2_000;

type Entrada = { ate: number; origens: readonly string[] };
const cache = new Map<string, Entrada>();

export type LerOrigens = (codigo: string) => Promise<readonly string[]>;

/** Consulta do banco. Tabela ausente: lista vazia sem erro. */
export function lerOrigensDoBanco(executor: () => DbExecutor): LerOrigens {
  return async (codigo) => {
    const existe = await executor().query<{ existe: boolean }>(
      "SELECT to_regclass('public.pagina_embutida_origens') IS NOT NULL AS existe",
    );
    if (!existe.rows[0]?.existe) return [];
    const r = await executor().query<{ origem: string }>(
      `SELECT o.origem
         FROM public.pagina_embutida_origens o
         JOIN public.empresas e ON e.id = o.empresa_id
        WHERE e.codigo = $1
        ORDER BY o.posicao
        LIMIT 3`,
      [codigo],
    );
    return r.rows.map((l) => l.origem);
  };
}

export async function origensDaPaginaEmbutida(codigo: string, ler: LerOrigens, agora = Date.now()): Promise<readonly string[]> {
  const guardada = cache.get(codigo);
  if (guardada && guardada.ate > agora) return guardada.origens;
  let origens: readonly string[];
  let validade = CACHE_MS;
  try {
    let prazo: ReturnType<typeof setTimeout> | undefined;
    try {
      origens = await Promise.race([
        ler(codigo),
        new Promise<never>((_, recusar) => { prazo = setTimeout(() => recusar(new Error("PRAZO")), PRAZO_MS); }),
      ]);
    } finally {
      clearTimeout(prazo);
    }
  } catch {
    origens = [];
    validade = CACHE_ERRO_MS;
  }
  cache.delete(codigo);
  cache.set(codigo, { ate: agora + validade, origens });
  if (cache.size > CAPACIDADE) cache.delete(cache.keys().next().value as string);
  return origens;
}

/** Só para testes. */
export function limparCacheDasOrigens() {
  cache.clear();
}
