import type { NextRequest } from "next/server";
import { corpoJson, filtrosDaConsulta, rotaNoTenant } from "@/lib/fechamentos/propostas/http";
import { listarPropostas, prepararProposta } from "@/lib/fechamentos/propostas/servico-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Fechamento negociado por link — painel (Etapa 2). Só a empresa comprovada da sessão.
 * GET  ?situacao=&unidadeId=&data=&busca=&limite= → lista (EXPIRADA = EMITIDA com validade vencida). Filtro de nome
 *      desconhecido ou repetido → 400. unidadeId: ausente = todas; PRINCIPAL = a principal do regime; UUID = a unidade.
 * POST { entrada da proposta } → prepara a proposta (RASCUNHO + versão 1 não publicada). Equipe ou Gestão.
 */
export async function GET(request: NextRequest) {
  return rotaNoTenant(request, (tx, tenant) => {
    const f = filtrosDaConsulta(request, ["situacao", "unidadeId", "data", "busca", "limite"] as const);
    return listarPropostas(tx, tenant, { ...f, limite: f.limite ? Number(f.limite) : 50 });
  });
}

export async function POST(request: NextRequest) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => prepararProposta(tx, tenant, await corpoJson(request), ctx), 201);
}
