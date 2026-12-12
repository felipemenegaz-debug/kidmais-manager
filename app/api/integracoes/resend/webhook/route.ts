import { withTransaction } from '@/lib/db/postgres';
import { erroParaLog } from '@/lib/http/erros-do-servidor';
import { receberWebhookResend } from '@/lib/assinatura/renovacao-entrega';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Webhook público do Resend (G3): falha de entrega do aviso de renovação Fundador → AVISADA → REVISAO.
 * Desligado (503) sem RESEND_WEBHOOK_SECRET; assinatura Svix obrigatória. Regras em lib/assinatura/renovacao-entrega.ts.
 */
export const POST = rota("/api/integracoes/resend/webhook", async function POST(request: Request) {
    try {
        const resposta = await receberWebhookResend(request, { env: process.env, withTransaction });
        // 5xx montado pelo serviço (ex.: 503 sem RESEND_WEBHOOK_SECRET): linha de motivo fixo; a resposta é a mesma.
        if (resposta.status >= 500) console.error(`[Resend webhook] serviço respondeu ${resposta.status}`);
        return resposta;
    }
    catch (error) {
        // Sem 2xx o Resend reentrega o mesmo evento: a transição é idempotente.
        console.error('[Resend webhook] falha ao registrar', erroParaLog(error));
        return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
});
