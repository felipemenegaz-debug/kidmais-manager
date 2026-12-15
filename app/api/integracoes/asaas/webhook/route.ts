import { after } from 'next/server';
import { withTransaction } from '@/lib/db/postgres';
import { consumirLimite } from '@/lib/autenticacao/service';
import { ipDaRequisicao } from '@/lib/acessos/http';
import { receberWebhookAsaas } from '@/lib/assinatura/webhook-asaas';
import { drenarNotificacoesCreditos, processarEventoAgendado } from '@/lib/assinatura/cobranca-padrao';
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Webhook público do Asaas (sandbox). Token em tempo constante, corpo ≤ 64 KB, só ids gravados, 200 rápido. */
export const POST = rota("/api/integracoes/asaas/webhook", async function POST(request: Request) {
    try {
        const resposta = await receberWebhookAsaas(request, {
            env: process.env,
            ip: ipDaRequisicao(request),
            withTransaction,
            consumirLimite,
            // Créditos (095): depois do processamento, os e-mails do outbox (pagamento confirmado) saem em melhor esforço.
            agendar: (id) => after(async () => { await processarEventoAgendado(id); await drenarNotificacoesCreditos(); }),
        });
        // 5xx montado pelo serviço (ex.: 503 sem configuração): linha de motivo fixo; a resposta é a mesma.
        if (resposta.status >= 500) registrar("[Asaas webhook]", "serviço respondeu", { status: resposta.status }, "erro");
        return resposta;
    }
    catch (error) {
        // Sem 200 o provedor reentrega o mesmo evento (mesmo id): nada se perde.
        registrar("[Asaas webhook]", "falha ao registrar", { erro: error }, "erro");
        return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
});
