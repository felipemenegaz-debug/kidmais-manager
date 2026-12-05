import type { NextRequest } from "next/server";
import { rotaPublicaDaProposta } from "@/lib/fechamentos/propostas/http-publico";
import { abrirProposta } from "@/lib/fechamentos/propostas/servico-publico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Abre a proposta negociada pelo token (no corpo). `?empresa=<código>` obrigatório. */
export function POST(request: NextRequest) {
  return rotaPublicaDaProposta(request, "LEITURA", "LEITURA", (tx, empresaId, corpo) => abrirProposta(tx, empresaId, corpo));
}
