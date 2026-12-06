import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { publicarProposta } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { entrada, chavePublicacao, versaoBaseEsperada: null } → primeira publicação (Gestão). Devolve o token do link
 * UMA vez; repetir com a mesma chave e as mesmas entradas devolve a mesma versão, sem token.
 */
export async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => publicarProposta(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
