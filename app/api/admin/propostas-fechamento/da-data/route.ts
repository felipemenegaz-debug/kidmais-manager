import type { NextRequest } from "next/server";
import { filtrosDaConsulta, rotaNoTenant } from "@/lib/fechamentos/propostas/http";
import { propostasDaData } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?data=AAAA-MM-DD&unidadeId= → propostas em aberto da data (rascunho e emitidas; vencidas = EXPIRADA), para a Agenda.
 * unidadeId: ausente = todas; PRINCIPAL = a principal do regime; UUID = a unidade. Filtro desconhecido ou repetido → 400.
 */
export const GET = rota("/api/admin/propostas-fechamento/da-data", async function GET(request: NextRequest) {
  return rotaNoTenant(request, (tx, tenant) => {
    const f = filtrosDaConsulta(request, ["data", "unidadeId"] as const);
    return propostasDaData(tx, tenant, { data: f.data ?? "", unidadeId: f.unidadeId });
  });
});
