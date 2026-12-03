import type { NextRequest } from 'next/server';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { lerConfiguracaoMeta, salvarConfiguracaoMeta } from '@/lib/marketing/meta/configuracao';
import { painelMeta } from '@/lib/marketing/meta/fila';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Configurações → Meta: leitura (sem o token) com o painel de status; gravação com senha e versão. Só a Gestão. */
export async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantTransaction(sessao, null, async (tx, tenant) => {
      const config = await lerConfiguracaoMeta(tx, tenant);
      const painel = config.instalada ? await painelMeta(tx, tenant.empresaComprovada) : null;
      return { ...config, empresaId: tenant.empresaComprovada, painel };
    });
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
}

export async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const entrada: unknown = await request.json();
    const data = await withTenantTransaction(sessao, null, async (tx, tenant) => {
      const config = await salvarConfiguracaoMeta(tx, tenant, sessao, entrada);
      return { ...config, empresaId: tenant.empresaComprovada, painel: await painelMeta(tx, tenant.empresaComprovada) };
    });
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
}
