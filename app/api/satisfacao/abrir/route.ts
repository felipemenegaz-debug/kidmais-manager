import type { NextRequest } from "next/server";
import { rotaPublica } from "@/lib/satisfacao/http";
import { abrirPesquisa } from "@/lib/satisfacao/publico";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Abre a pesquisa: primeiro nome, buffet, unidade e data (ou já respondida). Token só no corpo (vem do fragmento do link). */
export const POST = rota("/api/satisfacao/abrir", async function POST(request: NextRequest) {
  return rotaPublica(request, (corpo, ctx) => abrirPesquisa(corpo, ctx));
});
