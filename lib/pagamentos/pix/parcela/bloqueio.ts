/**
 * Bloqueio do QR estático (166): com cobrança dinâmica aberta (CRIANDO, INCERTA, ATIVA) ou linha ABERTA na lista
 * pix_a_conferir da parcela, nenhum outro QR pagável é mostrado (as duas entradas de lib/pagamentos/pix/recebimento.ts).
 * Com linha aberta, a família recebe "Recebemos seu Pix. O buffet está confirmando." no lugar de qualquer QR.
 * Sem a 166 instalada: nunca bloqueia (como hoje). Vale mesmo com a emissão desligada ou a conta desconectada.
 */
import type { DbExecutor } from '../../../db/contracts';
import { travarConfiguracaoAgenda } from '../../../agenda/trava-configuracao';
import { escopoPix, pixProvedorInstalado } from './banco.ts';
import { cadeiaDaParcela } from './elegibilidade.ts';

export type BloqueioPix = 'LIVRE' | 'PIX_EM_ANDAMENTO' | 'PIX_RECEBIDO_A_CONFIRMAR';

/**
 * Bloqueio comum, decidido sob a trava do pagamento, na ordem única (configuração compartilhada → pagamento FOR SHARE:
 * QRs estáticos não se esperam; a reserva da emissão e o clique, FOR UPDATE, sim): uma CRIANDO gravada no meio já está
 * confirmada quando a leitura acontece, então estático e dinâmico nunca saem juntos. A linha aberta prevalece.
 */
export async function bloqueioPixDaParcela(tx: DbExecutor, empresaId: string, parcelaId: string): Promise<BloqueioPix> {
  if (!await pixProvedorInstalado(tx)) return 'LIVRE';
  const cadeia = await cadeiaDaParcela(tx, empresaId, parcelaId);
  if (cadeia) {
    await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
    await tx.query(`SELECT 1 FROM pagamentos WHERE id = $1::uuid FOR SHARE`, [cadeia.pagamento_id]);
  }
  await escopoPix(tx, empresaId);
  const r = (await tx.query<{ linha: boolean; cobranca: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO') AS linha,
            EXISTS (SELECT 1 FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid
                      AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA')) AS cobranca`, [empresaId, parcelaId])).rows[0];
  return r.linha ? 'PIX_RECEBIDO_A_CONFIRMAR' : r.cobranca ? 'PIX_EM_ANDAMENTO' : 'LIVRE';
}

/**
 * C2: estado da lista "Pix a confirmar" por parcela, para as contas a receber (todas as linhas abertas da empresa, sem
 * paginação). PRONTO só com a sugestão completa, como em linhasAbertasPix; o resto é CONFERIR. Só leitura.
 */
export async function pixAConfirmarPorParcela(tx: DbExecutor, empresaId: string): Promise<Map<string, 'PRONTO' | 'CONFERIR'>> {
  if (!await pixProvedorInstalado(tx)) return new Map();
  await escopoPix(tx, empresaId);
  const r = await tx.query<{ parcela_id: string; pronto: boolean }>(
    `SELECT parcela_id::text, bool_or(tipo = 'PRONTO' AND sugestao_pagamento_id IS NOT NULL AND sugestao_valor_centavos IS NOT NULL
              AND sugestao_taxa_centavos IS NOT NULL AND sugestao_pago_em IS NOT NULL) AS pronto
       FROM pix_a_conferir WHERE empresa_id = $1::uuid AND estado = 'ABERTO' GROUP BY parcela_id`, [empresaId]);
  return new Map(r.rows.map((l) => [l.parcela_id, l.pronto ? 'PRONTO' : 'CONFERIR'] as const));
}

/** Compatível com as chamadas antigas: qualquer bloqueio. */
export async function parcelaComPixEmAndamento(tx: DbExecutor, empresaId: string, parcelaId: string) {
  return (await bloqueioPixDaParcela(tx, empresaId, parcelaId)) !== 'LIVRE';
}
