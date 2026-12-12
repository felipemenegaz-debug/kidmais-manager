import { NextRequest } from "next/server";
import {
  buscarClientesCrm,
  cadastrarClienteInterno,
  listarClientesCrm,
} from "@/lib/clientes/services";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { contextoCrmDaRequest, exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { contarFestasContratadas } from "@/lib/clientes/festas-contratadas";
import { clienteCadastroSchema } from "./schemas";
import { rota } from "@/lib/log/rota";

// `?empresaId=` só escolhe entre memberships ATIVA do próprio usuário (provarTenant).
// Nenhum campo do corpo define ou autoriza empresa.
export const GET = rota("/api/admin/clientes", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const limit = Math.min(Math.max(Number(searchParams.get("limit") ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(searchParams.get("offset") ?? 0) || 0, 0);
    const incluirInativos = searchParams.get("incluirInativos") === "true";

    const data = await withTenantTransaction(sessao, searchParams.get("empresaId"), async (tx, tenant) => {
      const itens = q
        ? await buscarClientesCrm(q, tenant.empresaComprovada, limit, incluirInativos, tx)
        : await listarClientesCrm(tenant.empresaComprovada, { limit, offset, status: incluirInativos ? "CANONICOS" : "ATIVO" }, tx);
      // Cliente recorrente (subfatia 3a): número de festas contratadas de cada cadastro, calculado na leitura.
      const festas = await contarFestasContratadas(tx, tenant.empresaComprovada, itens.map((i) => i.cliente.id));
      return itens.map((i) => ({ ...i, festasContratadas: festas.get(i.cliente.id) ?? 0 }));
    });

    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/clientes", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const body = await request.json();
    const parsed = clienteCadastroSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS", detalhes: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const result = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) =>
      cadastrarClienteInterno(
        { ...parsed.data, empresaId: tenant.empresaComprovada },
        contextoCrmDaRequest(request),
        tx,
      ),
    );
    return jsonNoStore({ ok: true, data: result }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
