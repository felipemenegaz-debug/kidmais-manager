import type { NextRequest } from "next/server";
import { rotaPublicaDaProposta } from "@/lib/fechamentos/propostas/http-publico";
import { concluirProposta } from "@/lib/fechamentos/propostas/servico-publico";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Conclui a proposta negociada (cria o fechamento pela versão publicada). `?empresa=<código>` obrigatório. */
export const POST = rota("/api/propostas/concluir", function POST(request: NextRequest) {
  return rotaPublicaDaProposta(request, "PEDIDO", "ESCRITA", (tx, empresaId, corpo, ctx) => concluirProposta(tx, empresaId, corpo, ctx));
});
