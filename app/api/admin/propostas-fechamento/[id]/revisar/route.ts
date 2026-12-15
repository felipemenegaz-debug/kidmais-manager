import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { publicarRevisao } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { entrada, chavePublicacao, estadoEsperado } → revisão publicada (Gestão); o link não muda. */
export const POST = rota("/api/admin/propostas-fechamento/[id]/revisar", async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => publicarRevisao(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
});
