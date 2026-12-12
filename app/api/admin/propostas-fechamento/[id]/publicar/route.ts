import type { NextRequest } from "next/server";
import { corpoJson, enderecoDoBuffet, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { publicarProposta } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { entrada, chavePublicacao, estadoEsperado } → primeira publicação (Gestão). Devolve o token do link
 * UMA vez; repetir com a mesma chave e as mesmas entradas devolve a mesma versão, sem token. Com o token vai o endereço
 * do buffet, para a tela mostrar o link mesmo sem reler o detalhe (etapa 3 r3).
 */
export const POST = rota("/api/admin/propostas-fechamento/[id]/publicar", async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => {
    const publicada = await publicarProposta(tx, tenant, await idDaRota(context), await corpoJson(request), ctx);
    return { ...publicada, enderecoBuffet: await enderecoDoBuffet(tx, tenant.empresaComprovada) };
  });
});
