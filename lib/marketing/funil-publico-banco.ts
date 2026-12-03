import type { DbExecutor } from "../db/contracts.ts";
import type { ContagensBanco, EmpresaFunil, PeriodoFunil } from "./funil-publico.ts";

/**
 * Contagens do banco (fonte de verdade) para o funil público. Sempre filtradas pela empresa da sessão ($1) e pela
 * mesma população: pedidos nascidos na página pública (origem_fechamento = 'CLIENTE'). Período em dias civis de
 * São Paulo: início inclusivo, próxima meia-noite exclusiva. Tabela ausente (sem a 130/145) = null, nunca erro.
 */
const INICIO = `($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')`;
const FIM = `(($3::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')`;

export const SQL_PEDIDOS = `SELECT count(*)::int AS n FROM fechamentos f
  WHERE f.empresa_id = $1 AND f.origem_fechamento = 'CLIENTE' AND f.iniciado_em >= ${INICIO} AND f.iniciado_em < ${FIM}`;

/** 1º aceite da família, só de pedido público da mesma empresa, pela data do aceite. */
export const SQL_ACEITES = `SELECT count(*)::int AS n FROM pre_reserva_aceites a
  JOIN fechamentos f ON f.empresa_id = a.empresa_id AND f.id = a.fechamento_id
  WHERE a.empresa_id = $1 AND f.empresa_id = $1 AND f.origem_fechamento = 'CLIENTE' AND a.sequencia = 1
    AND a.aceito_em >= ${INICIO} AND a.aceito_em < ${FIM}`;

/** Pedidos públicos cujo PRIMEIRO comprovante caiu no período (reenvio em outro mês não conta de novo). */
export const SQL_COMPROVANTES = `SELECT count(*)::int AS n FROM (
    SELECT c.fechamento_id, min(c.enviado_em) AS primeiro FROM pre_reserva_comprovantes c
    JOIN fechamentos f ON f.empresa_id = c.empresa_id AND f.id = c.fechamento_id
    WHERE c.empresa_id = $1 AND f.empresa_id = $1 AND f.origem_fechamento = 'CLIENTE'
    GROUP BY c.fechamento_id
  ) p WHERE p.primeiro >= ${INICIO} AND p.primeiro < ${FIM}`;

export async function empresaDoFunil(tx: DbExecutor, empresaId: string): Promise<EmpresaFunil> {
  const { rows: [r] } = await tx.query<{ codigo: string | null; status: string | null }>(
    "SELECT codigo, status FROM empresas WHERE id = $1", [empresaId]);
  return { id: empresaId, codigo: r?.codigo ?? null, status: r?.status ?? null };
}

export async function contagensBanco(tx: DbExecutor, empresaId: string, periodo: PeriodoFunil): Promise<ContagensBanco> {
  const { rows: [t] } = await tx.query<{ aceites: boolean; comprovantes: boolean }>(
    `SELECT to_regclass('public.pre_reserva_aceites') IS NOT NULL AS aceites,
            to_regclass('public.pre_reserva_comprovantes') IS NOT NULL AS comprovantes`);
  const p = [empresaId, periodo.de, periodo.ate];
  const contar = async (sql: string) => (await tx.query<{ n: number }>(sql, p)).rows[0]?.n ?? 0;
  return {
    pedidos: await contar(SQL_PEDIDOS),
    aceites: t?.aceites ? await contar(SQL_ACEITES) : null,
    comprovantes: t?.aceites && t?.comprovantes ? await contar(SQL_COMPROVANTES) : null,
  };
}
