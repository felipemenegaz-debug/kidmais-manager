import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { reservasQueVencemEm24h } from '@/lib/contratos/reservas/leitura-tela';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// F4b (21.5): contagem "Reservas que vencem em 24 h" do início do painel. Só leitura, presa à empresa comprovada;
// sem a 146 a contagem é zero e o aviso não aparece.
export async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const quantidade = await withTenantTransaction(sessao, null, (tx, tenant) => reservasQueVencemEm24h(tx, tenant.empresaComprovada));
    return jsonNoStore({ ok: true, data: { quantidade } });
  } catch (erro) { return apiErrorResponse(erro); }
}
