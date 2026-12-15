import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { conversaoDoPainel } from "@/lib/marketing/conversao-canais";
import { rotaMarketing } from "@/lib/marketing/http";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Conversão por campanha (detalhe): a lista que reproduz um número do resumo, com os mesmos filtros e permissões. */
export const GET = rota("/api/admin/marketing/conversao/detalhe", async function GET(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_VISUALIZAR" }, ({ tx, tenant }) =>
    conversaoDoPainel(tx, tenant, request.nextUrl.searchParams, true));
});
