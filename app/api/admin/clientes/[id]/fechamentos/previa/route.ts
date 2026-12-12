import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { previaFechamentoAdministrativo } from '@/lib/fechamentos/services/fechamento-administrativo.service';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

/**
 * Prévia da revisão do fechamento do painel (só leitura): conta de tabela, valor combinado, revisão comercial e
 * situação do horário, pelo mesmo cálculo da criação. POST só para levar o formulário; nada do fechamento é gravado:
 * a única escrita é a da autenticação (ultima_atividade_em da sessão, em exigirApiAdminCrmDisponivel).
 * Mesma autenticação, origem/CSRF e prova de empresa (só leitura, sem trava) da rota de criação ao lado.
 */
export const POST = rota("/api/admin/clientes/[id]/fechamentos/previa", async function POST(request: NextRequest, context: Context) {
    try {
        await exigirApiAdminCrmDisponivel(request);
        const id = z.string().uuid().parse((await context.params).id).toLowerCase();
        const credencial = { token: tokenAdmin(request), requestId: randomUUID(), userAgent: request.headers.get('user-agent')?.slice(0, 1000) ?? null,
            empresaSolicitada: request.nextUrl?.searchParams.get('empresaId') ?? null };
        return jsonNoStore({ ok: true, data: await previaFechamentoAdministrativo(id, await request.json(), credencial) });
    } catch (error) { return apiErrorResponse(error); }
});
