import type { DbExecutor } from "../db/contracts.ts";

/**
 * Cliente recorrente (fidelidade, subfatia 3a, 12/12/2026). SÓ LEITURA, sem migration: conta as festas contratadas de
 * cada cadastro com a mesma regra da guarda (lib/guarda/marcos.ts, `lerMarcosDoCliente`):
 *   - festa do Core = fechamento com contrato assinado; festa cancelada (contrato cancelado ou fechamento CANCELADO) não conta;
 *   - contrato histórico importado (ia_importacoes IMPORTADA) e ainda não integrado conta como festa;
 *   - mescla: o cadastro MESCLADO conta pelo principal, e o principal soma os mesclados nele.
 * Nada é gravado: o número é calculado na leitura (o buffet não mantém contador).
 */

/** A partir de quantas festas o cadastro é "cliente recorrente". */
export const FESTAS_PARA_RECORRENTE = 2;

export function ehRecorrente(festas: number | null | undefined): boolean {
  return typeof festas === "number" && festas >= FESTAS_PARA_RECORRENTE;
}

/** Texto curto do selo ("Cliente recorrente · 3 festas"); null quando o cadastro não é recorrente. */
export function seloRecorrente(festas: number | null | undefined): string | null {
  return ehRecorrente(festas) ? `Cliente recorrente · ${festas} festas` : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function tabelasImportacao(tx: DbExecutor) {
  const r = await tx.query<{ importacoes: boolean; integracao: boolean }>(
    `/* clientes:festas-tabelas */
     SELECT to_regclass('public.ia_importacoes') IS NOT NULL AS importacoes,
            to_regclass('public.contrato_importacoes') IS NOT NULL AS integracao`);
  return r.rows[0] ?? { importacoes: false, integracao: false };
}

/**
 * Festas contratadas por cadastro, para vários cadastros da MESMA empresa de uma vez (lista de clientes, até 200).
 * Cadastro de outra empresa ou inexistente fica fora do mapa. `excetoFechamentoId` tira uma negociação da conta (a
 * negociação aberta na tela: "outras festas deste cliente").
 */
export async function contarFestasContratadas(
  tx: DbExecutor, empresaId: string, clienteIds: readonly string[], excetoFechamentoId: string | null = null,
): Promise<Map<string, number>> {
  const ids = [...new Set(clienteIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return new Map();
  if (excetoFechamentoId !== null && !UUID.test(excetoFechamentoId)) throw new Error("fechamento inválido");
  const t = await tabelasImportacao(tx);
  const naoIntegrada = t.integracao
    ? " AND NOT EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.importacao_id = i.id AND ci.empresa_id = i.empresa_id)" : "";
  const importadas = t.importacoes
    ? `(SELECT count(*) FROM ia_importacoes i
         WHERE i.empresa_id = $1::uuid AND i.status = 'IMPORTADA'
           AND i.cliente_id IN (SELECT g.membro FROM grupo g WHERE g.pedido = a.pedido)${naoIntegrada})`
    : "0";
  const r = await tx.query<{ cliente_id: string; festas: number }>(
    `/* clientes:festas-contratadas */
     WITH alvo AS (
       SELECT c.id AS pedido, COALESCE(CASE WHEN c.status = 'MESCLADO' THEN c.cliente_principal_id END, c.id) AS principal
         FROM clientes c
        WHERE c.empresa_id = $1::uuid AND c.id = ANY($2::uuid[])
     ), grupo AS (
       SELECT a.pedido, m.id AS membro
         FROM alvo a
         JOIN clientes m ON m.empresa_id = $1::uuid
          AND (m.id = a.principal OR (m.status = 'MESCLADO' AND m.cliente_principal_id = a.principal))
     )
     SELECT a.pedido::text AS cliente_id,
            ((SELECT count(DISTINCT f.id)
                FROM fechamentos f
               WHERE f.cliente_id IN (SELECT g.membro FROM grupo g WHERE g.pedido = a.pedido)
                 AND f.status IS DISTINCT FROM 'CANCELADO'
                 AND ($3::uuid IS NULL OR f.id <> $3::uuid)
                 AND EXISTS (SELECT 1 FROM contratos k
                              WHERE k.fechamento_id = f.id AND k.assinado_em IS NOT NULL AND k.cancelado_em IS NULL))
             + ${importadas})::int AS festas
       FROM alvo a`,
    [empresaId, ids, excetoFechamentoId]);
  return new Map(r.rows.map((l) => [l.cliente_id, Number(l.festas)]));
}

/** Festas contratadas do cliente de uma negociação, sem contar a própria negociação. null se a negociação não é da empresa. */
export async function outrasFestasDoClienteDaNegociacao(tx: DbExecutor, empresaId: string, fechamentoId: string): Promise<number | null> {
  if (!UUID.test(fechamentoId)) return null;
  const f = (await tx.query<{ cliente_id: string | null }>(
    `/* clientes:festas-negociacao */
     SELECT cliente_id::text FROM fechamentos WHERE id = $1::uuid AND empresa_id = $2::uuid`, [fechamentoId, empresaId])).rows[0];
  if (!f?.cliente_id) return null;
  return (await contarFestasContratadas(tx, empresaId, [f.cliente_id], fechamentoId)).get(f.cliente_id) ?? 0;
}
