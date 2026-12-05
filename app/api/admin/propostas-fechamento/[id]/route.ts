import type { NextRequest } from "next/server";
import { corpoJson, enderecoDoBuffet, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { obterProposta, salvarRascunho } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → detalhe (vigente congelada, conta conferida, rascunho, versões) e o endereço do buffet (/b/<código>), na origem
 * configurada no servidor, para a tela montar o link da proposta (etapa 3). PUT { entrada, estadoEsperado } → salva o
 * rascunho único. O detalhe devolve o `estado`; toda gravação o reenvia e qualquer diferença = 409 PROPOSTA_ALTERADA (r4).
 */
export async function GET(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant) => {
    const detalhe = await obterProposta(tx, tenant, await idDaRota(context));
    return { ...detalhe, enderecoBuffet: await enderecoDoBuffet(tx, tenant.empresaComprovada) };
  });
}

export async function PUT(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => salvarRascunho(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
