import type { NextRequest } from "next/server";
import { respostaListaSaloes } from "@/lib/agenda/salao-publico-rotas";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** S-D: salões prontos do escopo público para um horário (tela "Conheça os salões"). */
export const GET = rota("/api/publico/saloes", async function GET(request: NextRequest) {
  return respostaListaSaloes(request);
});
