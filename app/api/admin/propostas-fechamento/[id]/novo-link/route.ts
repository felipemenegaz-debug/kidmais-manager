import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { gerarNovoLink } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST {} → novo token do link (Gestão, proposta EMITIDA), devolvido uma vez; o anterior deixa de valer. */
export async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => gerarNovoLink(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
