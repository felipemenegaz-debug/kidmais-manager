import { NextRequest } from "next/server";
import { z } from "zod";
import { lerSalaoDaFesta, trocarSalaoDaFesta } from "@/lib/agenda/troca-salao";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { travarConfiguracaoAgenda } from "@/lib/agenda/trava-configuracao";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 094: a equipe da empresa (qualquer membro) troca o salão da festa. O isolamento vem do tenant comprovado e da
// conferência da empresa do fechamento no serviço.
const uuid = z.string().uuid();
const trocar = z.object({ empresaId: z.string().optional(), fechamentoId: uuid, salaoId: uuid }).strict();

export const GET = rota("/api/admin/agenda/salao", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const parametros = request.nextUrl.searchParams;
    const fechamentoId = uuid.parse(parametros.get("fechamentoId"));
    const data = await withTenantTransaction(sessao, parametros.get("empresaId"), (tx, tenant) =>
      lerSalaoDaFesta(tx, tenant.empresaComprovada, fechamentoId));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/agenda/salao", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const input = trocar.parse(await request.json());
    const data = await withTenantTransaction(sessao, input.empresaId, async (tx, tenant) => {
      // Liberar agenda com mais de um salão (rev. 3): empresa (FOR UPDATE do tenant) → configuração → resto como hoje.
      await travarConfiguracaoAgenda(tx, tenant.empresaComprovada, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
      return trocarSalaoDaFesta(
        tx,
        { empresaId: tenant.empresaComprovada, usuarioId: sessao.usuario_id, requestId: crypto.randomUUID() },
        input.fechamentoId,
        input.salaoId,
      );
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
