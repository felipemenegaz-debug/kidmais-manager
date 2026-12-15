import type { NextRequest } from "next/server";
import { respostaCliqueCampanha } from "@/lib/marketing/site/rotas-publicas";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/s/[slug]/c/[codigo]", async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; codigo: string }> }) {
  const { slug, codigo } = await params;
  return respostaCliqueCampanha({ tipo: "PLATAFORMA", slug }, codigo, request);
});
