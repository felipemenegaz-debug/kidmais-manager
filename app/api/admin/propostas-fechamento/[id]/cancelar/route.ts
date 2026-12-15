import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { cancelarProposta } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { motivo, estadoEsperado } → cancela (terminal). Rascunho: Equipe ou Gestão; proposta publicada: só Gestão. */
export const POST = rota("/api/admin/propostas-fechamento/[id]/cancelar", async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => cancelarProposta(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
});
