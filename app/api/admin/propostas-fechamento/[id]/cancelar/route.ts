import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { cancelarProposta } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { motivo, estadoEsperado } → cancela (terminal). Rascunho: Equipe ou Gestão; proposta publicada: só Gestão. */
export async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => cancelarProposta(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
