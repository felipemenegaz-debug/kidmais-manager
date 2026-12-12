import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { lerCorpo, rotaMarketing } from "@/lib/marketing/http";
import { origemPlataforma } from "@/lib/marketing/site/seo";
import { esquemaSalvarOrigens, lerCadastro, salvarCadastro } from "@/lib/pagina-embutida/cadastro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sites em que o buffet mostra a agenda (E2). Ler: quem vê o Marketing. Salvar: quem edita o site do buffet (D-E2-3).
 * A lista é da empresa (todas as unidades); o endereço da plataforma vem do servidor para o código de colar.
 */
export const GET = rota("/api/admin/marketing/site-embutido", async function GET(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_VISUALIZAR" }, async ({ tx, tenant }) => ({
    ...(await lerCadastro(tx, tenant.empresaComprovada)),
    plataforma: origemPlataforma(),
  }));
});

export const POST = rota("/api/admin/marketing/site-embutido", async function POST(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_SITE_EDITAR" }, async ({ tx, tenant }) => {
    const pedido = esquemaSalvarOrigens.parse(await lerCorpo(request));
    return { ...(await salvarCadastro(tx, tenant.empresaComprovada, pedido)), plataforma: origemPlataforma() };
  });
});
