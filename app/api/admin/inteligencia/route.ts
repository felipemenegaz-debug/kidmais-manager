import type { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/http/api-response";
import { atenderInteligencia } from "@/lib/inteligencia/gateway";
import { dependenciasGateway } from "./dependencias";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST para exigir origem e CSRF do guard administrativo, embora as capacidades aqui sejam somente leitura. */
export const POST = rota("/api/admin/inteligencia", async function POST(request: NextRequest) {
  const { status, corpo } = await atenderInteligencia(
    {
      lerCorpo: () => request.json(),
      empresaSolicitada: request.nextUrl.searchParams.get("empresaId"),
      estabelecimentoSolicitado: request.nextUrl.searchParams.get("estabelecimentoId"),
    },
    dependenciasGateway(request),
  );
  return jsonNoStore(corpo, { status });
});
