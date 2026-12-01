import { NextRequest } from "next/server";
import { z } from "zod";
import { buscarClientesCrm } from "@/lib/clientes/services";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { comTermo, lerConsulta } from "@/lib/http/consulta";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";

// Sem .int(): a mesma fórmula do GET, que aceita fração. Sem termo, a tela usa o GET: aqui o termo é obrigatório.
const consulta = z.object({
  q: z.string().trim().min(1),
  limit: z.number().optional(),
  incluirInativos: z.boolean().optional(),
}).strict();

/** Busca de clientes. POST só de leitura: nome, e-mail, documento e telefone vão no corpo (lib/http/consultas-post.ts). */
export async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const { q, limit: pedido, incluirInativos } = await lerConsulta(request, consulta);
    const limit = Math.min(Math.max(Number(pedido ?? 50) || 50, 1), 200);
    const data = await comTermo("clientes", () => withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) =>
      buscarClientesCrm(q, tenant.empresaComprovada, limit, incluirInativos === true, tx)));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
