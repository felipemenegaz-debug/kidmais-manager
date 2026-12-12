import { NextRequest } from "next/server";
import { z } from "zod";
import { atualizarClienteInterno, obterClienteBase } from "@/lib/clientes/services";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { contextoCrmDaRequest, exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { contarFestasContratadas } from "@/lib/clientes/festas-contratadas";
import { clientePatchSchema } from "../schemas";
import { rota } from "@/lib/log/rota";

type RouteContext = { params: Promise<{ id: string }> };

async function getParams(context: RouteContext) {
  const params = await Promise.resolve(context.params);
  const id = z.string().uuid().safeParse(params.id);
  if (!id.success) return null;
  return { id: id.data };
}

export const GET = rota("/api/admin/clientes/[id]", async function GET(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const params = await getParams(context);
    if (!params) {
      return jsonNoStore({ ok: false, erro: "ID de Cliente inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    }
    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), async (tx, tenant) => {
      const base = await obterClienteBase(params.id, tenant.empresaComprovada, tx);
      const festas = await contarFestasContratadas(tx, tenant.empresaComprovada, [base.cliente.id]);
      return { ...base, festasContratadas: festas.get(base.cliente.id) ?? 0 };
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const PATCH = rota("/api/admin/clientes/[id]", async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const params = await getParams(context);
    if (!params) {
      return jsonNoStore({ ok: false, erro: "ID de Cliente inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    }
    const body = await request.json();
    const parsed = clientePatchSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS", detalhes: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) =>
      atualizarClienteInterno(params.id, tenant.empresaComprovada, parsed.data, contextoCrmDaRequest(request), tx));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
