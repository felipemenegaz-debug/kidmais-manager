import type { NextRequest } from "next/server";
import { rotaPublicaDaProposta } from "@/lib/fechamentos/propostas/http-publico";
import { abrirProposta } from "@/lib/fechamentos/propostas/servico-publico";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Abre a proposta negociada pelo token (no corpo). `?empresa=<código>` obrigatório. */
export const POST = rota("/api/propostas/abrir", function POST(request: NextRequest) {
  return rotaPublicaDaProposta(request, "LEITURA", "LEITURA", (tx, empresaId, corpo) => abrirProposta(tx, empresaId, corpo));
});
