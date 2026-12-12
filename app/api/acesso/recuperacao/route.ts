import { after, type NextRequest } from 'next/server';
import { verificarOrigem } from '@/lib/http/admin-crm-api';
import { erroParaLog } from '@/lib/http/erros-do-servidor';
import { contextoDaRequisicao, falhar, lerJson, responder } from '@/lib/acessos/http';
import { MENSAGEM_PEDIDO_PUBLICO, processarPedidoPublico, validarPedidoPublico } from '@/lib/acessos/recuperacao';
import { exigirRecuperacaoPublicaAtiva } from '@/lib/acessos/disponibilidade';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Pedido público de recuperação. A resposta é a MESMA para qualquer e-mail válido e sai antes do processamento
 * (`after`): nem o conteúdo nem o tempo de resposta revelam se a conta existe.
 */
export const POST = rota("/api/acesso/recuperacao", async function POST(request: NextRequest) {
    try {
        verificarOrigem(request);
        const input = validarPedidoPublico(await lerJson(request));
        exigirRecuperacaoPublicaAtiva();
        const ctx = contextoDaRequisicao(request);
        after(async () => {
            try {
                await processarPedidoPublico(input, ctx);
            }
            catch (error) {
                console.error('[acessos] falha ao processar pedido de recuperação', erroParaLog(error));
            }
        });
        return responder({ ok: true, data: { mensagem: MENSAGEM_PEDIDO_PUBLICO } }, 202);
    }
    catch (error) {
        return falhar(error);
    }
});
