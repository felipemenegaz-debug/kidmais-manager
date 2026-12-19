import type { DbExecutor } from '../db/contracts';
import { ambienteDoDeploy } from './ambiente.ts';

// Parâmetros são expressões SQL fixas dos chamadores, nunca entrada da requisição.
export const sqlEscopoVenda = (empresa: string, fechamento: string, ambiente: string) => `NOT EXISTS (
  SELECT 1 FROM marketing_contatos k
  JOIN whatsapp_atendimento_oportunidades o ON o.contato_id=k.id AND o.empresa_id=k.empresa_id
  WHERE k.empresa_id=${empresa} AND k.fechamento_id=${fechamento}
    AND o.ambiente IS DISTINCT FROM ${ambiente}::text
)`;

export async function vendaNoAmbiente(tx: DbExecutor, alvo: { empresaId: string; fechamentoId: string }) {
  if (!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok) return true;
  return (await tx.query<{ ok: boolean }>(`SELECT ${sqlEscopoVenda('$1::uuid', '$2::uuid', '$3')} AS ok`,
    [alvo.empresaId, alvo.fechamentoId, ambienteDoDeploy()])).rows[0]?.ok === true;
}
