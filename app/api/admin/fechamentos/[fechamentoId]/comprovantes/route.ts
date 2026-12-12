import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { listarComprovantesNaGestao } from '@/lib/pre-reserva/comprovante';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lista da revisão do pedido. Sem a 145: { disponivel: false }, e a confirmação do sinal continua como hoje.
export const GET = rota("/api/admin/fechamentos/[fechamentoId]/comprovantes", async function GET(request: NextRequest, context: { params: Promise<{ fechamentoId: string }> }) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = z.string().uuid().parse((await context.params).fechamentoId);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) => listarComprovantesNaGestao(tx, tenant, id));
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
});
