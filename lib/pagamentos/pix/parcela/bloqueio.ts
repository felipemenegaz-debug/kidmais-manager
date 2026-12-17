/**
 * Bloqueio do QR estático (166): com cobrança dinâmica aberta, cobrança em CONFERIR ainda pagável no provedor ou item a
 * conferir aberto na parcela, nenhum outro QR pagável
 * é mostrado (as duas entradas de lib/pagamentos/pix/recebimento.ts). Sem a 166 instalada: nunca bloqueia (como hoje).
 * Vale mesmo com a emissão desligada ou a conta desconectada, enquanto houver cobrança a drenar.
 */
import type { DbExecutor } from '../../../db/contracts';
import { escopoPix, pixProvedorInstalado } from './banco.ts';

/** Bloqueio comum: a parcela tem cobrança dinâmica aberta ou crédito a conferir (então nenhum outro QR pagável). */
export async function parcelaComPixEmAndamento(tx: DbExecutor, empresaId: string, parcelaId: string) {
  if (!await pixProvedorInstalado(tx)) return false;
  await escopoPix(tx, empresaId);
  const r = await tx.query(
    `SELECT 1 FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid
       AND (estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') OR (estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL))
     UNION ALL
     SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO' LIMIT 1`, [empresaId, parcelaId]);
  return r.rows.length > 0;
}

