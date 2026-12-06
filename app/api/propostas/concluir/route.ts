import type { NextRequest } from "next/server";
import { rotaPublicaDaProposta } from "@/lib/fechamentos/propostas/http-publico";
import { concluirProposta } from "@/lib/fechamentos/propostas/servico-publico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Conclui a proposta negociada (cria o fechamento pela versão publicada). `?empresa=<código>` obrigatório. */
export function POST(request: NextRequest) {
  return rotaPublicaDaProposta(request, "PEDIDO", "ESCRITA", (tx, empresaId, corpo, ctx) => concluirProposta(tx, empresaId, corpo, ctx));
}
