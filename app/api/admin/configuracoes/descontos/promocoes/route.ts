import { NextRequest } from "next/server";
import { lerPromocoesAdmin, salvarPromocaoAdmin } from "@/lib/comercial/promocoes-pagamento-admin";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Promoções no pacote (migrations 153 e 154) da PRÓPRIA empresa. Só a Gestão lê e grava (revalidado no serviço). */
// GET e POST: empresa ativa da sessão; nenhum parâmetro do pedido escolhe empresa.
export const GET = rota("/api/admin/configuracoes/descontos/promocoes", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) => lerPromocoesAdmin(tx, tenant));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/configuracoes/descontos/promocoes", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const bruto: unknown = await request.json();
    // empresaId no JSON é recusado antes de abrir a transação (validarPedidoPromocao também recusa campo extra).
    if (bruto && typeof bruto === "object" && !Array.isArray(bruto) && Object.hasOwn(bruto, "empresaId"))
      throw new PacoteAdminError("DADOS_INVALIDOS", "Dados inválidos.", 400);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) =>
      salvarPromocaoAdmin(tx, tenant, bruto, { requestId: crypto.randomUUID() }));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
