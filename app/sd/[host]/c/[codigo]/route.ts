import type { NextRequest } from "next/server";
import { respostaCliqueCampanha, viaDominioConfirmada } from "@/lib/marketing/site/rotas-publicas";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/sd/[host]/c/[codigo]", async function GET(request: NextRequest, { params }: { params: Promise<{ host: string; codigo: string }> }) {
  const { host, codigo } = await params;
  const via = viaDominioConfirmada(host, request.headers);
  if (!via) return new Response("Não encontrado.", { status: 404 });
  return respostaCliqueCampanha(via, codigo, request);
});
