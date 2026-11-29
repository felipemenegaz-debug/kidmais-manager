import type { DbExecutor } from "../db/contracts.ts";
import { dataCivilSql } from "./data-civil.ts";

/**
 * Sinais Pix da pré-reserva já conferidos pela Gestão que ainda não estão no caixa realizado. O sinal só entra no caixa
 * quando vira baixa no plano de pagamento do contrato (chave `PRE_RESERVA:<contrato>`, com a data do Pix). Até lá,
 * aparece como previsto, sem somar no saldo. Sinal a devolver ou devolvido não aparece: sai pela fila de devolução e
 * nunca entra no caixa.
 */
export type SinalPreReservaPrevisto = { data: string; descricao: string; entrada: number; saida: 0; tipo: "previsto" };

type Linha = { data: string; valor_centavos: string; dinheiro: string; cliente: string | null };

export const SITUACOES_SINAL_PREVISTO = ["EM_GARANTIA", "CREDITO_CONTRATO"] as const;

export function linhaSinalPrevisto(linha: Linha): SinalPreReservaPrevisto {
  const situacao = linha.dinheiro === "CREDITO_CONTRATO" ? "crédito no contrato" : "aguardando contrato";
  return {
    data: linha.data,
    descricao: `Sinal da pré-reserva — ${linha.cliente || "Cliente"} (${situacao})`,
    entrada: Number(linha.valor_centavos),
    saida: 0,
    tipo: "previsto",
  };
}

export async function sinaisPreReservaPrevistos(tx: DbExecutor, empresaId: string, inicio: string, fim: string): Promise<SinalPreReservaPrevisto[]> {
  const { rows: [instalada] } = await tx.query<{ ok: boolean }>("SELECT to_regclass('public.pre_reserva_situacoes') IS NOT NULL AS ok");
  if (!instalada?.ok) return [];
  // Mesma regra do realizado: a baixa PRE_RESERVA grava este instante em `recebido_em`, e o sinal não pode trocar de dia
  // (nem de mês) ao sair do previsto e entrar no realizado.
  const data = dataCivilSql("r.confirmado_em");
  const { rows } = await tx.query<Linha>(
    `SELECT ${data}::text AS data, r.valor_centavos::text AS valor_centavos, s.dinheiro, cliente.nome_completo AS cliente
       FROM pre_reserva_situacoes s
       JOIN pre_reserva_recebimentos r USING (empresa_id, end_to_end_id)
       JOIN fechamentos f ON f.empresa_id = r.empresa_id AND f.id = r.fechamento_id
       LEFT JOIN clientes cliente ON cliente.id = f.cliente_id AND cliente.empresa_id = $1::uuid
      WHERE s.empresa_id = $1::uuid AND s.dinheiro = ANY($4::text[])
        AND ${data} >= $2::date AND ${data} <= $3::date
        AND NOT EXISTS (SELECT FROM pagamento_recebimentos baixa
          JOIN pagamentos p ON p.id = baixa.pagamento_id JOIN contrato_versoes v ON v.id = p.contrato_versao_id
          WHERE r.contrato_id IS NOT NULL AND v.contrato_id = r.contrato_id AND baixa.chave_idempotencia = 'PRE_RESERVA:' || r.contrato_id::text)
      ORDER BY r.confirmado_em, r.end_to_end_id`,
    [empresaId, inicio, fim, [...SITUACOES_SINAL_PREVISTO]],
  );
  return rows.map(linhaSinalPrevisto);
}
