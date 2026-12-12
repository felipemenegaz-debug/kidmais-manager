import type { NextRequest } from "next/server";
import { corpoJson, filtrosDaConsulta, rotaNoTenant } from "@/lib/fechamentos/propostas/http";
import { listarPropostas, prepararProposta } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Fechamento negociado por link — painel (Etapa 2). Só a empresa comprovada da sessão.
 * GET  ?situacao=&unidadeId=&data=&busca=&limite=&apos= → lista (EXPIRADA = EMITIDA com validade vencida). Filtro de nome
 *      desconhecido ou repetido → 400. unidadeId: ausente = todas; PRINCIPAL = a principal do regime; UUID = a unidade.
 *      apos = id da última proposta já mostrada: continuação ("Ver mais") na ordem estável criado_em DESC, id DESC.
 * POST { entrada da proposta, chaveIntencao? } → prepara a proposta (RASCUNHO + versão 1 não publicada). Equipe ou Gestão.
 *      A mesma chaveIntencao com a mesma entrada devolve a proposta já criada (repetida: true), sem criar outra.
 */
export const GET = rota("/api/admin/propostas-fechamento", async function GET(request: NextRequest) {
  return rotaNoTenant(request, (tx, tenant) => {
    const f = filtrosDaConsulta(request, ["situacao", "unidadeId", "data", "busca", "limite", "apos"] as const);
    return listarPropostas(tx, tenant, { ...f, limite: f.limite ? Number(f.limite) : 50 });
  });
});

export const POST = rota("/api/admin/propostas-fechamento", async function POST(request: NextRequest) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => prepararProposta(tx, tenant, await corpoJson(request), ctx), 201);
});
