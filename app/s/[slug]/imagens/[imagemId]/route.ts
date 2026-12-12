import { respostaImagem } from "@/lib/marketing/site/rotas-publicas";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/s/[slug]/imagens/[imagemId]", async function GET(_request: Request, { params }: { params: Promise<{ slug: string; imagemId: string }> }) {
  const { slug, imagemId } = await params;
  return respostaImagem({ tipo: "PLATAFORMA", slug }, imagemId);
});
