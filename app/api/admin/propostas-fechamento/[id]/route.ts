import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { obterProposta, salvarRascunho } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → detalhe (vigente congelada, conta conferida, rascunho, versões). PUT { entrada } → salva o rascunho único. */
export async function GET(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant) => obterProposta(tx, tenant, await idDaRota(context)));
}

export async function PUT(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => salvarRascunho(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
