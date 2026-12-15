import type { NextRequest } from "next/server";
import { corpoJson, enderecoDoBuffet, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { gerarNovoLink } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { estadoEsperado } → novo token do link (Gestão, proposta EMITIDA), devolvido uma vez; o anterior deixa de valer. Com o token vai
 * o endereço do buffet (etapa 3 r3).
 */
export const POST = rota("/api/admin/propostas-fechamento/[id]/novo-link", async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => {
    const link = await gerarNovoLink(tx, tenant, await idDaRota(context), await corpoJson(request), ctx);
    return { ...link, enderecoBuffet: await enderecoDoBuffet(tx, tenant.empresaComprovada) };
  });
});
