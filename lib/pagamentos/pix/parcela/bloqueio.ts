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

export type FatoPix = { origem: 'CONFERENCIA' | 'COBRANCA'; id: string };
export type PixSemDesfecho = 'SEM_RESPOSTA' | 'DESCONECTADO' | 'CONFERIDO_SEM_BAIXA';
const origemDoFato = (peso: number) => (peso === 3 ? 'CONFERENCIA' as const : 'COBRANCA' as const);
/** Cobrança e conferência são de tabelas diferentes: o id sozinho não diz qual é o fato. */
export const chaveDoFato = (f: FatoPix) => `${f.origem}:${f.id}`;

/**
 * Lembretes (29/12/2026): Pix da parcela que ainda não virou baixa e NÃO está na lista aberta. Só leitura.
 *  - SEM_RESPOSTA: emissão sem desfecho (CRIANDO, INCERTA: o provedor pode ter recebido o pedido) ou ATIVA cuja última
 *    consulta não concluiu;
 *  - DESCONECTADO: havia QR aberto quando a conta foi desligada. Vale também depois de reconectar: a releitura da cobrança
 *    encerrada não deixa prova de que concluiu (consultado_em avança antes da consulta), então segura até uma pessoa resolver;
 *  - CONFERIDO_SEM_BAIXA: a equipe clicou em "Já conferi" (que nunca grava dinheiro) e nenhum recebimento da parcela
 *    foi confirmado depois (vale a hora da confirmação, não a do registro). Prevalece: já houve uma pessoa olhando.
 * `liberados` (188): os fatos (chaveDoFato) que uma pessoa já conferiu e liberou; um fato novo, de id novo, volta a segurar.
 * `fatos`: os que ainda seguram e que uma pessoa pode liberar. SEM_RESPOSTA não é liberável: o sistema ainda está tentando.
 * `semResposta`: há uma dessas na parcela, mesmo que a situação seja outra.
 * Não prova que a parcela não foi paga: quem for enviar precisa consultar o provedor e reler o saldo na hora.
 */
export async function pixSemDesfechoPorParcela(tx: DbExecutor, empresaId: string, liberados: ReadonlySet<string> = new Set()): Promise<Map<string, { situacao: PixSemDesfecho; fatos: FatoPix[]; semResposta: boolean }>> {
  if (!await pixProvedorInstalado(tx)) return new Map();
  await escopoPix(tx, empresaId);
  const r = await tx.query<{ parcela_id: string; id: string; peso: number }>(
    `SELECT parcela_id::text, id::text, peso::int FROM (
       SELECT parcela_id, id, 1 AS peso FROM parcela_cobrancas_pix
        WHERE empresa_id = $1::uuid AND (estado IN ('CRIANDO', 'INCERTA') OR (estado = 'ATIVA' AND sem_conclusao_desde IS NOT NULL))
       UNION ALL
       SELECT parcela_id, id, 2 FROM parcela_cobrancas_pix
        WHERE empresa_id = $1::uuid AND estado = 'CANCELADA' AND motivo_cancelamento = 'DESCONECTADA'
       UNION ALL
       SELECT l.parcela_id, l.id, 3 FROM pix_a_conferir l
        WHERE l.empresa_id = $1::uuid AND l.estado = 'RESOLVIDO' AND l.resolucao = 'VISTO'
          AND NOT EXISTS (SELECT 1 FROM pagamento_recebimento_alocacoes a JOIN pagamento_recebimentos rec ON rec.id = a.recebimento_id
                           WHERE a.parcela_id = l.parcela_id AND rec.status = 'CONFIRMADO' AND coalesce(rec.confirmado_em, rec.criado_em) > l.resolvido_em)
     ) x ORDER BY parcela_id, peso, id`, [empresaId]);
  const mapa = new Map<string, { situacao: PixSemDesfecho; fatos: FatoPix[]; semResposta: boolean }>();
  // Em ordem de peso: a última linha de cada parcela decide a situação.
  for (const l of r.rows) {
    const peso = Number(l.peso);
    if (peso > 1 && liberados.has(chaveDoFato({ origem: origemDoFato(peso), id: l.id }))) continue;
    const p = mapa.get(l.parcela_id) ?? { situacao: 'SEM_RESPOSTA' as PixSemDesfecho, fatos: [], semResposta: false };
    if (peso === 1) p.semResposta = true;
    p.situacao = (['SEM_RESPOSTA', 'DESCONECTADO', 'CONFERIDO_SEM_BAIXA'] as const)[peso - 1];
    if (peso > 1) p.fatos.push({ origem: origemDoFato(peso), id: l.id });
    mapa.set(l.parcela_id, p);
  }
  return mapa;
}

/** Há conta do Asaas conectada agora? A conciliação segue com ela mesmo com a emissão de novos QRs desligada. Só leitura. */
export async function contaPixConectada(tx: DbExecutor, empresaId: string): Promise<boolean> {
  if (!await pixProvedorInstalado(tx)) return false;
  await escopoPix(tx, empresaId);
  return (await tx.query(`SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA' LIMIT 1`, [empresaId])).rows.length > 0;
}
