import { after } from 'next/server';
import { receiveGupshupWebhook } from '@/lib/integracoes/gupshup/webhook';
import { entradaGupshup } from '@/lib/whatsapp/atendimento/core';
import { receberEntrada, receberStatus } from '@/lib/whatsapp/atendimento/service';
import { recepcaoAtiva } from '@/lib/whatsapp/atendimento/configuracao';
import { opcoesRecepcaoAtendimento } from '@/app/api/admin/inteligencia/whatsapp/automacao';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';

export const POST = rota("/api/integracoes/gupshup/webhook", async function POST(request: Request) {
    return receiveGupshupWebhook(request, {
        GUPSHUP_WEBHOOK_SECRET: process.env.GUPSHUP_WEBHOOK_SECRET,
        KIDMAIS_DEPLOY_ENV: process.env.KIDMAIS_DEPLOY_ENV,
        RENDER: process.env.RENDER,
    }, (event) => {
        after(() => { console.info('[Gupshup webhook]', JSON.stringify(event)); });
    }, recepcaoAtiva() ? async (raw, event) => {
        // Formato fora do contrato (outro app, versão ou campos): retry não corrige; confirma sem persistir.
        // Estado da chave global da IA vem da composition root da IA (o Core e este adaptador não leem a chave):
        // desligada, a entrada já nasce com a equipe e não espera resposta automática para depois de religar.
        if (event.eventType === 'message') { const entrada = entradaGupshup(raw); if (entrada) await receberEntrada({ ...entrada, numeroDestino: process.env.GUPSHUP_SOURCE }, opcoesRecepcaoAtendimento()); }
        else await receberStatus(raw);
    } : undefined);
});
