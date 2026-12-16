import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { rota } from "@/lib/log/rota";
import { esquemaTesteEndereco, estadoDosCanais, testarEndereco } from "@/lib/marketing/canais";
import { lerCorpo, rotaMarketing } from "@/lib/marketing/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/api/admin/marketing/canais", async function GET(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_VISUALIZAR" }, async ({ tx, tenant, capacidades }) => ({
    ...await estadoDosCanais(tx, tenant.empresaComprovada),
    capacidades,
  }));
});

/** Teste de um endereço: POST para o endereço colado não ir à busca (nem aos logs de acesso). Não grava nada. */
export const POST = rota("/api/admin/marketing/canais", async function POST(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_VISUALIZAR" }, async ({ tx, tenant }) => {
    const { endereco } = esquemaTesteEndereco.parse(await lerCorpo(request, 4_000));
    return { resultado: await testarEndereco(tx, tenant.empresaComprovada, endereco) };
  });
});
