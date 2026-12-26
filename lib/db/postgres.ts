import { Pool, type PoolClient } from "pg";
import type { DbExecutor, DbQueryResult } from "./contracts";
import { conexaoDescartavelDoPoolPg, type ConexaoDescartavel } from "./transacao-com-prazo.ts";
import { erroParaLog, erroSeguro } from "./erro-seguro.ts";
import { medirConsulta, medirEsperaPorConexao, type ViaDaConsulta } from "./observador-de-consulta.ts";

/** 6c-1: limiar da consulta lenta (lib/db/observador-de-consulta.ts); só registra, nunca cancela. */
export { LIMIAR_CONSULTA_LENTA_MS } from "./observador-de-consulta.ts";

type GlobalComPool = typeof globalThis & {
  __kidmaisPgPool?: Pool;
};

function sslConfig() {
  if (process.env.DATABASE_SSL !== "true") return undefined;

  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false",
  };
}

function criarPool() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      "DATABASE_URL não configurada. Defina a conexão PostgreSQL antes de acessar o banco.",
    );
  }

  return observarErrosDoPool(new Pool({ connectionString, ssl: sslConfig(), ...opcoesDaConexaoWeb(process.env) }), avisarQuedaNoPoolPrincipal);
}

/**
 * B-14 (plano rev. 8.1, §5): o web se identifica em `pg_stat_activity`, para que a prova de drenagem distinga as sessões
 * do web das ferramentas e crons (que já definem o próprio `application_name`).
 */
export const NOME_APLICACAO_WEB = "kidmais-web";
export function opcoesDaConexaoWeb(env: Record<string, string | undefined>) {
  return { application_name: NOME_APLICACAO_WEB, ...opcoesDoPool(env) };
}

/**
 * Tamanho do pool (docs/LOGIN_LIMITE_ORIGEM_POOL_20261022.md). O Postgres do Render no plano 0.1c-256mb aceita
 * cerca de 100 conexões (algumas reservadas ao superusuário). No deploy sem interrupção, a instância antiga e a nova
 * coexistem: 2 × 30 = 60, e sobram ~35 para os crons (3 cada), migrations, psql e o monitoramento do Render.
 * Mais conexões não trazem CPU: com a CPU saturada, a espera só muda de lugar (do pool para o processador).
 * Valor inválido no ambiente cai no padrão, e o máximo nunca passa do teto seguro.
 */
export const POOL_PADRAO = { max: 30, teto: 40, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 } as const;
export function opcoesDoPool(env: Record<string, string | undefined>) {
  const inteiro = (valor: string | undefined, padrao: number) => (valor && /^[1-9]\d{0,8}$/.test(valor) ? Number(valor) : padrao);
  return {
    max: Math.min(inteiro(env.DATABASE_POOL_MAX, POOL_PADRAO.max), POOL_PADRAO.teto),
    idleTimeoutMillis: inteiro(env.DATABASE_IDLE_TIMEOUT_MS, POOL_PADRAO.idleTimeoutMillis),
    connectionTimeoutMillis: inteiro(env.DATABASE_CONNECTION_TIMEOUT_MS, POOL_PADRAO.connectionTimeoutMillis),
  };
}

/**
 * Pool PRÓPRIO da lista de origens da página embutida (proxy, só em /e/...). Separado para que um pico de /e nunca
 * ocupe nem descarte conexões das demais páginas: com o pool cheio, o pedido sai da fila em `connectionTimeoutMillis`
 * (abaixo do prazo de 2 s da leitura, lib/pagina-embutida/origens.ts), e a conexão que vencer o prazo é descartada
 * aqui, não no pool principal. Soma 2 conexões por instância ao orçamento de POOL_PADRAO (2 × 32 no deploy sem interrupção).
 */
export const POOL_ORIGENS = { max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 1_500 } as const;
type GlobalComPoolDasOrigens = typeof globalThis & { __kidmaisPgPoolOrigens?: Pool };
function getPoolDasOrigens(): Pool {
  const globalRef = globalThis as GlobalComPoolDasOrigens;
  if (globalRef.__kidmaisPgPoolOrigens) return globalRef.__kidmaisPgPoolOrigens;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL não configurada.");
  return (globalRef.__kidmaisPgPoolOrigens = observarErrosDoPool(new Pool({ connectionString, ssl: sslConfig(), application_name: NOME_APLICACAO_WEB, ...POOL_ORIGENS })));
}
/**
 * Conexão parada que o PostgreSQL derruba vira evento `error` no pool (o pg-pool já a tira do pool). Sem quem escute,
 * o Node trata como exceção não capturada e derruba o processo web inteiro. Só o código do erro vai para o log.
 * O pool principal usa o mesmo ouvinte com o aviso dele (observabilidade 6a): o erro sanitizado, nunca o objeto cru.
 */
export function observarErrosDoPool<T extends { on(evento: "error", ouvinte: (erro: Error) => void): unknown }>(pool: T, avisar: (erro: Error) => void = avisarQuedaNoPoolDasOrigens): T {
  pool.on("error", (erro) => {
    try {
      avisar(erro);
    } catch {
      // O aviso nunca derruba o processo.
    }
  });
  return pool;
}
function avisarQuedaNoPoolDasOrigens(erro: Error) {
  // Código validado pelo sanitizador (lista de permissão); fora do formato, "sem código".
  console.warn(`[pagina-embutida] conexão parada do pool das origens caiu (${erroSeguro(erro).codigo ?? "sem código"})`);
}
export function avisarQuedaNoPoolPrincipal(erro: Error) {
  console.warn("[db] conexão parada do pool principal caiu", erroParaLog(erro));
}
export async function conexaoDescartavelDoPoolDasOrigens(registrar?: (conexao: ConexaoDescartavel) => void): Promise<ConexaoDescartavel> {
  return conexaoDescartavelDoPoolPg(getPoolDasOrigens() as unknown as Parameters<typeof conexaoDescartavelDoPoolPg>[0], registrar);
}

function getPool(): Pool {
  const globalRef = globalThis as GlobalComPool;

  if (process.env.NODE_ENV === "production") {
    return globalRef.__kidmaisPgPool ?? (globalRef.__kidmaisPgPool = criarPool());
  }

  // Em desenvolvimento, preserva o pool entre hot reloads do Next.js.
  return globalRef.__kidmaisPgPool ?? (globalRef.__kidmaisPgPool = criarPool());
}

/**
 * 6c-1: cada consulta é medida (lib/db/observador-de-consulta.ts). `via` diz de onde vem: `pool` (db(), inclui a espera
 * por conexão do próprio pool) ou `transacao` (cliente de withTransaction/withTransacaoLeitura). Mesmo resultado, mesmo erro.
 */
function executorFrom(client: Pool | PoolClient, via: ViaDaConsulta): DbExecutor {
  return {
    async query<Row extends object>(
      text: string,
      values: readonly unknown[] = [],
    ): Promise<DbQueryResult<Row>> {
      const result = await medirConsulta(via, text, () => client.query(text, [...values]));
      return {
        rows: result.rows as Row[],
        rowCount: result.rowCount,
      };
    },
  };
}

/** Marca o executor do pool, que não garante a mesma conexão entre consultas. Lida por quem precisa de UMA transação. */
const DO_POOL = Symbol.for("kidmais.executor-do-pool");

export function db(): DbExecutor {
  return Object.assign(executorFrom(getPool(), "pool"), { [DO_POOL]: true });
}

export async function withTransaction<T>(
  work: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  const client = await medirEsperaPorConexao(() => getPool().connect());

  try {
    await client.query("BEGIN");
    const result = await work(executorFrom(client, "transacao"));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Início da transação de leitura: um instantâneo para a transação inteira (desde a 1ª consulta) e nenhuma escrita. */
export const INICIO_TRANSACAO_LEITURA = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

/**
 * Irmã de withTransaction SÓ PARA LEITURA (prévias): REPEATABLE READ + READ ONLY. Autorização e dados vêm do mesmo
 * instantâneo, e o próprio banco recusa INSERT/UPDATE/DELETE e SELECT ... FOR UPDATE/SHARE (25006). withTransaction não muda.
 */
export async function withTransacaoLeitura<T>(
  work: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  const client = await medirEsperaPorConexao(() => getPool().connect());
  // Se o ROLLBACK falhar, a conexão tem estado incerto: vai para release(erro), e o pool a descarta. O erro original sobe.
  let descartar: Error | undefined;

  try {
    await client.query(INICIO_TRANSACAO_LEITURA);
    const result = await work(executorFrom(client, "transacao"));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (falhaDoRollback) {
      descartar = falhaDoRollback instanceof Error ? falhaDoRollback : new Error(String(falhaDoRollback));
    }
    throw error;
  } finally {
    if (descartar) client.release(descartar);
    else client.release();
  }
}

/**
 * Conexão do pool para uma transação com prazo do lado da aplicação (lib/db/transacao-com-prazo.ts): no prazo vencido,
 * é descartada (soquete destruído, removida do pool) em vez de voltar ao pool com estado incerto.
 */
export async function conexaoDescartavelDoPool(registrar?: (conexao: ConexaoDescartavel) => void): Promise<ConexaoDescartavel> {
  // 6c-1: só a obtenção da conexão é medida (o pool é embrulhado aqui, sem mexer em transacao-com-prazo.ts); as consultas
  // desta conexão não passam pelo executor e ficam fora da medição.
  const pool = getPool();
  const medido = { connect: () => medirEsperaPorConexao(() => pool.connect()) };
  return conexaoDescartavelDoPoolPg(medido as unknown as Parameters<typeof conexaoDescartavelDoPoolPg>[0], registrar);
}

export async function databaseHealthCheck() {
  const result = await db().query<{ ok: number }>("SELECT 1 AS ok");
  return result.rows[0]?.ok === 1;
}

export async function closeDatabasePool() {
  const globalRef = globalThis as GlobalComPool & GlobalComPoolDasOrigens;
  const origens = globalRef.__kidmaisPgPoolOrigens;
  if (origens) {
    delete globalRef.__kidmaisPgPoolOrigens;
    await origens.end();
  }
  const pool = globalRef.__kidmaisPgPool;
  if (!pool) return;
  await pool.end();
  delete globalRef.__kidmaisPgPool;
}
