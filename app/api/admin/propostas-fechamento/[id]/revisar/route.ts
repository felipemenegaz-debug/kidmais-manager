import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { publicarRevisao } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { entrada, chavePublicacao, versaoBaseEsperada: <vigente> } → revisão publicada (Gestão); o link não muda. */
export async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => publicarRevisao(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
