import type { NextRequest } from "next/server";
import { consultarFinanceiro } from "@/lib/financeiro/http";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { contextoDaRequisicao } from "@/lib/acessos/http";
import { alterarPrazoQuitacao, consultarPrazoQuitacao } from "@/lib/pagamentos/pix/prazo-quitacao-empresa";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Prazo de quitação do Pix parcelado DA EMPRESA comprovada (176). Leitura para qualquer vínculo ativo; alteração só Gestão. */
export const GET = rota("/api/admin/configuracoes/pix/prazo-quitacao", async function GET(request: NextRequest) {
  return consultarFinanceiro(request, (tx, tenant) => consultarPrazoQuitacao(tx, tenant));
});

export const POST = rota("/api/admin/configuracoes/pix/prazo-quitacao", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const json: unknown = await request.json();
    const ctx = contextoDaRequisicao(request);
    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) =>
      alterarPrazoQuitacao(tx, tenant, sessao, json, ctx));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
