import { after } from 'next/server';
import { consumirLimite } from '@/lib/autenticacao/service';
import { ipDaRequisicao } from '@/lib/acessos/http';
import { depsPadrao, transacaoPix } from '@/lib/pagamentos/pix/parcela/banco';
import { conciliarEmpresaReservada } from '@/lib/pagamentos/pix/parcela/conciliacao';
import { receberWebhookPix } from '@/lib/pagamentos/pix/parcela/webhook';
import { registrar } from "@/lib/log/registro";
import { registrarEventoPixParcela } from "@/lib/pagamentos/pix/parcela/log";
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Webhook da conta Asaas do BUFFET para o Pix das parcelas (166). Código por conexão na URL, token por hash em tempo
 * constante, corpo ≤ 64 KB, só ids gravados, 200 rápido; a conciliação (reconsulta ao provedor) roda depois da resposta,
 * uma por empresa por vez (reserva no banco): rajada de avisos vira um pedido para a rodada em curso, não N rodadas.
 * A flag PIX_PARCELA_PROVEDOR_ENABLED desliga só a emissão: os avisos continuam enquanto houver cobrança a drenar.
 */
export const POST = rota("/api/integracoes/pix/asaas/[codigo]", async function POST(request: Request, context: { params: Promise<{ codigo: string }> }) {
  try {
    const { codigo } = await context.params;
    return await receberWebhookPix(request, codigo, {
      ip: ipDaRequisicao(request),
      transacao: transacaoPix,
      consumirLimite,
      agendar: (empresaId) => after(async () => {
        try {
          await conciliarEmpresaReservada(depsPadrao({ log: registrarEventoPixParcela }), empresaId);
        } catch (error) {
          registrar('[Pix parcelas]', 'conciliação após aviso falhou', { erro: error }, 'erro');
        }
      }),
    });
  } catch (error) {
    // Sem 200 o provedor reentrega o mesmo evento (mesmo id): nada se perde.
    registrar('[Pix parcelas]', 'falha ao registrar aviso', { erro: error }, 'erro');
    return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
});
