import { atenderMetodoNaoPermitido, atenderToken } from "@/lib/integracoes/oauth/rotas";
import { dependenciasRotasOAuth } from "../../dependencias";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Token endpoint (RFC 6749): canal e limites antes do corpo; corpo form-urlencoded lido com teto de 8 KiB e prazo. */
export const POST = rota("/api/mcp/oauth/token", async function POST(request: Request) {
  return atenderToken(request, dependenciasRotasOAuth());
});

/** Todos os outros métodos entram no agregado A10 (nunca o 405 automático do framework). HEAD é atendido pelo GET. */
const naoPermitido = async () => atenderMetodoNaoPermitido("TOKEN", "POST", dependenciasRotasOAuth());
export const GET = rota("/api/mcp/oauth/token", naoPermitido);
export const PUT = rota("/api/mcp/oauth/token", naoPermitido);
export const PATCH = rota("/api/mcp/oauth/token", naoPermitido);
export const DELETE = rota("/api/mcp/oauth/token", naoPermitido);
export const OPTIONS = rota("/api/mcp/oauth/token", naoPermitido);
