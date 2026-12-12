import type { NextRequest } from "next/server";
import { corpoJson, enderecoDoBuffet, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { obterProposta, salvarRascunho } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → detalhe (vigente congelada, conta conferida, rascunho, versões) e o endereço do buffet (/b/<código>), na origem
 * configurada no servidor, para a tela montar o link da proposta (etapa 3). PUT { entrada, estadoEsperado } → salva o
 * rascunho único. O detalhe devolve o `estado`; toda gravação o reenvia e qualquer diferença = 409 PROPOSTA_ALTERADA (r4).
 */
export const GET = rota("/api/admin/propostas-fechamento/[id]", async function GET(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant) => {
    const detalhe = await obterProposta(tx, tenant, await idDaRota(context));
    return { ...detalhe, enderecoBuffet: await enderecoDoBuffet(tx, tenant.empresaComprovada) };
  });
});

export const PUT = rota("/api/admin/propostas-fechamento/[id]", async function PUT(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => salvarRascunho(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
});
