import { after } from 'next/server';
import { withTransaction } from '@/lib/db/postgres';
import { erroParaLog } from '@/lib/http/erros-do-servidor';
import { consumirLimite } from '@/lib/autenticacao/service';
import { ipDaRequisicao } from '@/lib/acessos/http';
import { receberWebhookAsaas } from '@/lib/assinatura/webhook-asaas';
import { drenarNotificacoesCreditos, processarEventoAgendado } from '@/lib/assinatura/cobranca-padrao';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Webhook público do Asaas (sandbox). Token em tempo constante, corpo ≤ 64 KB, só ids gravados, 200 rápido. */
export async function POST(request: Request) {
    try {
        return await receberWebhookAsaas(request, {
            env: process.env,
            ip: ipDaRequisicao(request),
            withTransaction,
            consumirLimite,
            // Créditos (095): depois do processamento, os e-mails do outbox (pagamento confirmado) saem em melhor esforço.
            agendar: (id) => after(async () => { await processarEventoAgendado(id); await drenarNotificacoesCreditos(); }),
        });
    }
    catch (error) {
        // Sem 200 o provedor reentrega o mesmo evento (mesmo id): nada se perde.
        console.error('[Asaas webhook] falha ao registrar', erroParaLog(error));
        return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
}
