import { transporteMcp } from "./dependencias";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Canal MCP externo (Streamable HTTP, stateless). Só POST; GET/DELETE respondem 405 pelo próprio transporte.
 * MCP_ENABLED desligado ⇒ 503 antes de autenticar ou abrir banco. Identidade: Bearer da concessão OAuth (105).
 */
async function atender(request: Request) {
  return transporteMcp()(request);
}

export const POST = rota("/api/mcp", atender);
export const GET = rota("/api/mcp", atender);
export const DELETE = rota("/api/mcp", atender);
export const PUT = rota("/api/mcp", atender);
export const PATCH = rota("/api/mcp", atender);
export const OPTIONS = rota("/api/mcp", atender);
