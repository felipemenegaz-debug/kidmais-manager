import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { marcarComprovanteConferido } from '@/lib/pre-reserva/comprovante';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Rota = { params: Promise<{ fechamentoId: string; comprovanteId: string }> };

// Tira o comprovante da fila. Não confirma o sinal nem mexe em dinheiro.
export const POST = rota("/api/admin/fechamentos/[fechamentoId]/comprovantes/[comprovanteId]/conferido", async function POST(request: NextRequest, context: Rota) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const params = await context.params;
    const fechamentoId = z.string().uuid().parse(params.fechamentoId);
    const comprovanteId = z.string().uuid().parse(params.comprovanteId);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) =>
      marcarComprovanteConferido(tx, tenant, fechamentoId, comprovanteId));
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
});
