import { withTransaction } from '@/lib/db/postgres';
import { receberWebhookResend } from '@/lib/assinatura/renovacao-entrega';
import { registrar } from "@/lib/log/registro";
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
        if (resposta.status >= 500) registrar("[Resend webhook]", "serviço respondeu", { status: resposta.status }, "erro");
        return resposta;
    }
    catch (error) {
        // Sem 2xx o Resend reentrega o mesmo evento: a transição é idempotente.
        registrar("[Resend webhook]", "falha ao registrar", { erro: error }, "erro");
        return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
});
