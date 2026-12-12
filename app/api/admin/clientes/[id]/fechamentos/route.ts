import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { criarFechamentoAdministrativo, obterContextoFechamentoAdministrativo } from '@/lib/fechamentos/services/fechamento-administrativo.service';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };
async function autorizar(request: NextRequest, context: Context) {
    // Autenticar antes de ler cliente ou body (o helper verifica origem e CSRF nas escritas). O papel é o DESTA
    // empresa, conferido pelo serviço dentro da prova de tenant (nunca o papel global da identidade).
    await exigirApiAdminCrmDisponivel(request);
    // `?empresaId=` só escolhe entre memberships ATIVA do próprio usuário; o serviço prova o tenant.
    return { id: z.string().uuid().parse((await context.params).id).toLowerCase(),
        credencial: { token: tokenAdmin(request), requestId: randomUUID(), userAgent: request.headers.get('user-agent')?.slice(0, 1000) ?? null,
            empresaSolicitada: request.nextUrl?.searchParams.get('empresaId') ?? null } };
}
export const GET = rota("/api/admin/clientes/[id]/fechamentos", async function GET(request: NextRequest, context: Context) {
    try {
        const { id, credencial } = await autorizar(request, context);
        return jsonNoStore({ ok: true, data: await obterContextoFechamentoAdministrativo(id, credencial) });
    } catch (error) { return apiErrorResponse(error); }
});
export const POST = rota("/api/admin/clientes/[id]/fechamentos", async function POST(request: NextRequest, context: Context) {
    try {
        const { id, credencial } = await autorizar(request, context);
        const data = await criarFechamentoAdministrativo(id, await request.json(), credencial);
        // F3a-1: a mesma intenção repetida devolve o fechamento já criado (200, `reutilizado`), sem criar outro.
        return jsonNoStore({ ok: true, data }, { status: data.reutilizado ? 200 : 201 });
    } catch (error) { return apiErrorResponse(error); }
});
