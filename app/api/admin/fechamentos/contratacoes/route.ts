import { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { jsonNoStore, apiErrorResponse } from '@/lib/http/api-response';
import { listarContratacoes } from '@/lib/fechamentos/contratacoes';
import { podeCancelarFechamentoNaEmpresa } from '@/lib/oportunidades/cancelar-fechamento';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { reservasDaLista } from '@/lib/contratos/reservas/leitura-tela';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = rota("/api/admin/fechamentos/contratacoes", async function GET(request: NextRequest) {
    try {
        const sessao = await exigirApiAdminCrmDisponivel(request);
        const raw = request.nextUrl.searchParams.get('clienteId');
        const clienteId = raw === null ? undefined : z.string().uuid().parse(raw).toLowerCase();
        // podeCancelarFechamento: condição por empresa da revisão, calculada uma vez por resposta (o DTO dos itens não muda).
        const { itens, podeCancelarFechamento } = await withTenantTransaction(sessao, request.nextUrl.searchParams.get('empresaId'),
            async (tx, tenant) => {
                const lidos = await listarContratacoes(tx, tenant.empresaComprovada, clienteId);
                // F4b (21.5): prazo da reserva aberta do horário, quando há contrato com reserva (só leitura).
                const reservas = await reservasDaLista(tx, tenant.empresaComprovada, lidos.flatMap((i) => i.contratoId ? [i.contratoId] : []));
                const itens = lidos.map((i) => { const r = i.contratoId ? reservas.get(i.contratoId) : undefined; return r ? { ...i, reserva: r } : i; });
                const candidato = itens.some((i) => i.status === 'AGUARDANDO_CONTRATO' && i.contratoId === null && i.clienteId);
                return { itens, podeCancelarFechamento: candidato && await podeCancelarFechamentoNaEmpresa(tx, tenant) };
            });
        return jsonNoStore({ ok: true, data: { itens, total: itens.length, podeCancelarFechamento } });
    } catch (error) { return apiErrorResponse(error); }
});
