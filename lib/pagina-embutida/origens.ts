/**
 * Origens (até 3) em que o buffet deixou a página dele ser embutida (tabela pagina_embutida_origens, migration 155).
 *
 * Lida pelo proxy a cada pedido de /e/<código>/..., com cache curto por código para não ir ao banco a cada clique.
 * Falha fechada: tabela ausente (155 não aplicada), erro ou demora viram lista vazia = ninguém embute. O erro fica
 * no cache por pouco tempo, para um banco fora do ar não receber uma consulta por pedido.
 * A leitura não pode prender o pool compartilhado: um prazo único (transacaoComPrazo) cobre a fila do pool, a conexão e
 * as consultas; vencido, a conexão é descartada (não volta ao pool) e o servidor ainda corta a consulta pelo
 * statement_timeout/lock_timeout. Pedidos simultâneos do mesmo código esperam a mesma leitura em andamento.
 * Só leitura; a página continua decidindo sozinha se o buffet atende (exigirEmpresaPublica).
 */
import { transacaoComPrazo, type AbrirConexao } from "../db/transacao-com-prazo.ts";

export const CACHE_MS = 60_000;
export const CACHE_ERRO_MS = 10_000;
/** A página não espera o banco mais que isto para saber quem pode embuti-la; passou, ninguém embute. */
export const PRAZO_MS = 2_000;
const CAPACIDADE = 2_000;

type Entrada = { ate: number; origens: readonly string[] };
const cache = new Map<string, Entrada>();
const emAndamento = new Map<string, Promise<readonly string[]>>();

export type LerOrigens = (codigo: string) => Promise<readonly string[]>;

/** Consulta do banco, numa transação só de leitura com prazo. Tabela ausente: lista vazia sem erro. */
export function lerOrigensDoBanco(abrir: AbrirConexao, prazoMs = PRAZO_MS): LerOrigens {
  const transacao = transacaoComPrazo(abrir, prazoMs);
  return (codigo) => transacao(async (tx) => {
    await tx.query("SET TRANSACTION READ ONLY");
    await tx.query(`SET LOCAL statement_timeout = ${prazoMs}`);
    await tx.query(`SET LOCAL lock_timeout = ${prazoMs}`);
    const existe = await tx.query<{ existe: boolean }>(
      "SELECT to_regclass('public.pagina_embutida_origens') IS NOT NULL AS existe",
    );
    if (!existe.rows[0]?.existe) return [];
    const r = await tx.query<{ origem: string }>(
      `SELECT o.origem
         FROM public.pagina_embutida_origens o
         JOIN public.empresas e ON e.id = o.empresa_id
        WHERE e.codigo = $1
        ORDER BY o.posicao
        LIMIT 3`,
      [codigo],
    );
    return r.rows.map((l) => l.origem);
  });
}

export async function origensDaPaginaEmbutida(codigo: string, ler: LerOrigens, agora = Date.now()): Promise<readonly string[]> {
  const guardada = cache.get(codigo);
  if (guardada && guardada.ate > agora) return guardada.origens;
  const andamento = emAndamento.get(codigo);
  if (andamento) return andamento;
  const leitura = lerEGuardar(codigo, ler, agora).finally(() => emAndamento.delete(codigo));
  emAndamento.set(codigo, leitura);
  return leitura;
}

async function lerEGuardar(codigo: string, ler: LerOrigens, agora: number): Promise<readonly string[]> {
  let origens: readonly string[];
  let validade = CACHE_MS;
  try {
    let prazo: ReturnType<typeof setTimeout> | undefined;
    try {
      // Segunda guarda, para qualquer leitor: a página nunca espera mais que o prazo.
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
  emAndamento.clear();
}
