import type { NextRequest } from "next/server";
import { respostaWhatsapp, viaDominioConfirmada } from "@/lib/marketing/site/rotas-publicas";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/sd/[host]/whatsapp", async function GET(request: NextRequest, { params }: { params: Promise<{ host: string }> }) {
  const via = viaDominioConfirmada((await params).host, request.headers);
  if (!via) return new Response("Não encontrado.", { status: 404 });
  return respostaWhatsapp(via, request);
});
