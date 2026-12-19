import type { NextRequest } from 'next/server';
import { withTenantLeitura } from '@/lib/autenticacao/leitura-do-tenant';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { exigirGestaoNaLeitura } from '@/lib/saas/provar-tenant';
import { listarSinaisAguardando } from '@/lib/pre-reserva/comprovante-avisos';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Selo "Sinal aguardando conferência" (plano r3.1, S2): pedidos da empresa com comprovante pendente, só para a Gestão.
// Sem a 145, lista vazia. Equipe recebe 403 e o selo simplesmente não aparece.
export const GET = rota("/api/admin/pre-reserva/sinais-aguardando", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantLeitura(sessao, tokenAdmin(request), null, async (tx, tenant) => {
      exigirGestaoNaLeitura(tenant, 'Apenas a Gestão confere o sinal.');
      return listarSinaisAguardando(tx, tenant.empresaComprovada);
    });
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
});
