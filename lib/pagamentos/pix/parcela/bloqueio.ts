/**
 * Bloqueio do QR estático (166): com cobrança dinâmica aberta, cobrança em CONFERIR ainda pagável no provedor (sem
 * encerrada_no_provedor_em) ou pendência ABERTA na parcela, nenhum outro QR pagável
 * é mostrado (as duas entradas de lib/pagamentos/pix/recebimento.ts). Sem a 166 instalada: nunca bloqueia (como hoje).
 * Vale mesmo com a emissão desligada ou a conta desconectada, enquanto houver cobrança a drenar.
 */
import type { DbExecutor } from '../../../db/contracts';
import { travarConfiguracaoAgenda } from '../../../agenda/trava-configuracao';
import { escopoPix, pixProvedorInstalado } from './banco.ts';
import { cadeiaDaParcela } from './elegibilidade.ts';

/**
 * Bloqueio comum: a parcela tem cobrança dinâmica aberta ou crédito a conferir (então nenhum outro QR pagável). Decidido
 * sob a trava do pagamento, na ordem única (configuração compartilhada → pagamento FOR SHARE: QRs estáticos não se
 * esperam; a reserva da emissão e a baixa, FOR UPDATE, sim):
 * uma CRIANDO gravada no meio já está confirmada quando a leitura acontece, então estático e dinâmico nunca saem juntos.
 */
export async function parcelaComPixEmAndamento(tx: DbExecutor, empresaId: string, parcelaId: string) {
  if (!await pixProvedorInstalado(tx)) return false;
  const cadeia = await cadeiaDaParcela(tx, empresaId, parcelaId);
  if (cadeia) {
    await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
    await tx.query(`SELECT 1 FROM pagamentos WHERE id = $1::uuid FOR SHARE`, [cadeia.pagamento_id]);
  }
  await escopoPix(tx, empresaId);
  const r = await tx.query(
    `SELECT 1 FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid
       AND (estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') OR (estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL))
     UNION ALL
     SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO' LIMIT 1`, [empresaId, parcelaId]);
  return r.rows.length > 0;
}
