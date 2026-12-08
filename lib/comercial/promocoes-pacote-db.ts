import type { DbExecutor } from "../db/contracts.ts";
import { promocaoPublicaDaLinha, promocoesPublicas, type PromocaoPacotePublica, type PromocoesPublicas } from "./promocoes-pacote.ts";

/**
 * Leitura das promoções de pacote da empresa (migration 154). Sem a 154 ou sem empresa: lista vazia, e a cotação continua
 * exatamente como antes. `hoje` é a data do BANCO em America/Sao_Paulo (a mesma em toda a transação), nunca a do cliente.
 * Linhas do modelo antigo da 153 (só Pix/cartão, pacote 0) não entram.
 *
 * A detecção é uma sondagem de catálogo no formato exato de `lib/db/sondagens-catalogo.ts`: dentro de uma requisição com
 * `comSondagensDeCatalogoReutilizadas` ela vai ao banco uma vez só. Sem a 154, nenhuma outra consulta é feita.
 */
export const SONDAGEM_154 = "SELECT to_regprocedure('public.kidmais154_promocao_sem_sobreposicao()') IS NOT NULL AS instalada";

export async function promocoesPacoteInstaladas(tx: DbExecutor): Promise<boolean> {
  return (await tx.query<{ instalada: boolean }>(SONDAGEM_154)).rows[0]?.instalada === true;
}

export async function hojeSaoPaulo(tx: DbExecutor): Promise<string> {
  return (await tx.query<{ hoje: string }>("SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date)::text AS hoje")).rows[0]!.hoje;
}

/**
 * Promoções de pacote ATIVAS da empresa que ainda podem valer (fim >= hoje), com a data de hoje, numa consulta só. Na cotação,
 * `dataFesta` também traz as de base festa já encerradas cujo período cobre a festa (Astra r2 P2: recotar festa passada);
 * `promocaoDoDia` decide pela base de cada uma.
 * Sem a 154 ou sem empresa: `{ hoje: null, promocoes: [] }` (sem promoção, a data de hoje não é usada).
 */
export async function lerPromocoesPacote(tx: DbExecutor, empresaId: string | null | undefined, dataFesta?: string | null): Promise<{ hoje: string | null; promocoes: PromocaoPacotePublica[] }> {
  if (!empresaId || !await promocoesPacoteInstaladas(tx)) return { hoje: null, promocoes: [] };
  const linhas = (await tx.query<{ hoje: string; id: string | null; nome: string; inicio: string; fim: string; pacote_percentual: number; dias_semana: number[]; base: string }>(
    `WITH h AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d)
     SELECT h.d::text AS hoje, p.id::text AS id, p.nome, p.inicio::text AS inicio, p.fim::text AS fim, p.pacote_percentual,
            p.dias_semana::int[] AS dias_semana, p.base
       FROM h LEFT JOIN public.empresa_promocoes_pagamento p
         ON p.empresa_id = $1::uuid AND p.ativa AND p.pacote_percentual > 0
        AND p.fim >= LEAST(h.d, coalesce($2::date, h.d))
      ORDER BY p.inicio, p.id`, [empresaId, dataFesta ?? null])).rows;
  const hoje = linhas[0]?.hoje ?? null;
  return { hoje, promocoes: hoje ? linhas.filter((l) => l.id).map((l) => promocaoPublicaDaLinha({ ...l, id: l.id! })) : [] };
}

/** Para os calendários (API pública e agenda do painel): só as que ainda podem valer; nenhuma = null (resposta igual à de antes). */
export async function promocoesPublicasDaEmpresa(tx: DbExecutor, empresaId: string | null | undefined): Promise<PromocoesPublicas | null> {
  const { hoje, promocoes } = await lerPromocoesPacote(tx, empresaId);
  if (!hoje) return null;
  const lista = promocoesPublicas(promocoes, hoje);
  return lista.length ? { hoje, lista } : null;
}
