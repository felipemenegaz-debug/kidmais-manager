import type { NextRequest } from "next/server";
import { notFound } from "next/navigation";
import { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant";
import { exigirLeituraFinanceira } from "@/lib/financeiro/leitura";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { lembretesLigados, listarLembretes } from "@/lib/lembretes/servico";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lembretes (fatia 1a): quem lembrar nos próximos 30 dias e o que impede. Só leitura, em transação READ ONLY; nada é
 * enviado. A lista mostra valores de parcela, então exige a mesma permissão de Contas a receber.
 */
export const GET = rota("/api/admin/lembretes", async function GET(request: NextRequest) {
  if (!lembretesLigados()) notFound();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantLeitura(sessao, tokenAdmin(request), request.nextUrl.searchParams.get("empresaId"), async (tx, tenant) => {
      exigirLeituraFinanceira(tenant);
      return listarLembretes(tx, tenant.empresaComprovada);
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
