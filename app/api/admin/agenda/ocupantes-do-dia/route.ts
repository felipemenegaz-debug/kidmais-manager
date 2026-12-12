import { NextRequest } from "next/server";
import { z } from "zod";
import { ocupantesDoDia } from "@/lib/agenda/ocupantes-do-dia";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { dataIsoValida } from "@/lib/disponibilidade/services/horario.utils";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Etapa A (fechamento negociado): o que torna indisponível cada horário do dia, só no painel e só da empresa comprovada.
// Dados pessoais só com pertencimento comprovado (lib/agenda/ocupantes-do-dia.ts); nada disso entra no fluxo público.
const consulta = z.object({
  // Data de calendário (2027-02-31 é recusada), como o serviço e o restante da disponibilidade.
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(dataIsoValida),
  unidadeId: z.string().uuid().nullable(),
});

export const GET = rota("/api/admin/agenda/ocupantes-do-dia", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const parametros = request.nextUrl.searchParams;
    const { data, unidadeId } = consulta.parse({ data: parametros.get("data"), unidadeId: parametros.get("unidadeId") || null });
    const ocupantes = await withTenantTransaction(sessao, parametros.get("empresaId"), (tx, tenant) =>
      ocupantesDoDia(tx, tenant.empresaComprovada, unidadeId, data));
    return jsonNoStore({ ok: true, data: ocupantes });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
