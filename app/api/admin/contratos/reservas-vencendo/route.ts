import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { withTransacaoLeitura } from '@/lib/db/postgres';
import { consultarSessao } from '@/lib/autenticacao/service';
import { executarNoTenantLeitura } from '@/lib/saas/provar-tenant';
import { reservasQueVencemEm24h } from '@/lib/contratos/reservas/leitura-tela';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// F4b (21.5): contagem "Reservas que vencem em 24 h" do início do painel. Só leitura, presa à empresa comprovada;
// sem a 146 a contagem é zero e o aviso não aparece. r1 (Astra P2): transação de leitura e prova do tenant sem trava.
export const GET = rota("/api/admin/contratos/reservas-vencendo", async function GET(request: NextRequest) {
  try {
    await exigirApiAdminCrmDisponivel(request);
    const token = tokenAdmin(request);
    const quantidade = await withTransacaoLeitura(async (tx) => {
      const sessao = await consultarSessao(token, tx);
      return executarNoTenantLeitura(tx, sessao, null, (t, tenant) => reservasQueVencemEm24h(t, tenant.empresaComprovada));
    });
    return jsonNoStore({ ok: true, data: { quantidade } });
  } catch (erro) { return apiErrorResponse(erro); }
});
