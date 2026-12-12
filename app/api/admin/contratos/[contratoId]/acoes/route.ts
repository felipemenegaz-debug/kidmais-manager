import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { acaoContratoPorContratoSchema, operarContratoPorContrato } from '@/lib/contratos/services/administrativo.service';
import { apiErrorResponse } from '@/lib/http/api-response';
import { rota } from "@/lib/log/rota";
/** F1a: ações pelo contrato quando não há versão utilizável (retomar ou cancelar a contratação). */
export const POST = rota("/api/admin/contratos/[contratoId]/acoes", async function POST(request: NextRequest, context: {
    params: Promise<{
        contratoId: string;
    }>;
}) {
    try {
        await exigirApiAdminCrmDisponivel(request);
        const id = z.string().uuid().parse((await context.params).contratoId), parsed = acaoContratoPorContratoSchema.safeParse(await request.json());
        if (!parsed.success)
            return NextResponse.json({ ok: false, erro: 'Dados inválidos ou campos não permitidos para esta ação.', detalhes: parsed.error.flatten() }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
        const data = await operarContratoPorContrato(id, parsed.data, tokenAdmin(request), { requestId: randomUUID(), ip: null, userAgent: request.headers.get('user-agent')?.slice(0, 1000) ?? null }, request.nextUrl.searchParams.get('empresaId'));
        return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    }
    catch (e) {
        return apiErrorResponse(e);
    }
});
