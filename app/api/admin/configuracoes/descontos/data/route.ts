import { NextRequest } from "next/server";
import { lerDescontosDataAdmin, salvarDescontoDataAdmin } from "@/lib/comercial/descontos-data-admin";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Desconto de uma data (Agenda e Configurações › Descontos). Só a Gestão, sempre na empresa ativa da sessão. */
export const GET = rota("/api/admin/configuracoes/descontos/data", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) => lerDescontosDataAdmin(tx, tenant));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/configuracoes/descontos/data", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const bruto: unknown = await request.json();
    // O corpo não escolhe empresa: recusado antes de abrir a transação, como no desconto por dia.
    if (bruto && typeof bruto === "object" && !Array.isArray(bruto) && Object.hasOwn(bruto, "empresaId"))
      throw new PacoteAdminError("DADOS_INVALIDOS", "Dados inválidos.", 400);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) =>
      salvarDescontoDataAdmin(tx, tenant, bruto, { requestId: crypto.randomUUID() }));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
