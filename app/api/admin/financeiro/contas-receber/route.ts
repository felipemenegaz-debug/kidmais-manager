import type { NextRequest } from "next/server";
import { z } from "zod";
import { FORMAS } from "@/lib/financeiro/calculos";
import { consultarFinanceiro, hojeIso } from "@/lib/financeiro/http";
import { baixarRecebimentoNoTenant } from "@/lib/financeiro/baixa";
import { criarEntradaManual, listarRecebiveis, resumo, recebidoNoMes } from "@/lib/financeiro/servico";
import { operacoesP2 } from "@/lib/financeiro/escritor-p2";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { contextoCrmDaRequest, exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { pixAConfirmarPorParcela } from "@/lib/pagamentos/pix/parcela/bloqueio";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const criar = z.object({
  acao: z.literal("criar"),
  descricao: z.string().trim().min(1).max(160),
  contraparte: z.string().trim().max(160).optional(),
  festaId: z.string().uuid().optional(),
  valor: z.number().positive(),
  vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  forma: z.enum(FORMAS).optional(),
  status: z.enum(["A receber", "Pago"]),
  recebidoEm: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  taxa: z.number().min(0).optional(),
  observacao: z.string().max(500).optional(),
  chave: z.string().min(8).max(160),
}).strict();

const baixa = z.object({
  parcelaId: z.string().uuid(),
  valor: z.number().positive(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  forma: z.enum(FORMAS),
  taxa: z.number().min(0).optional(),
  observacao: z.string().max(500).optional(),
  chave: z.string().min(8).max(160),
}).strict();

export const GET = rota("/api/admin/financeiro/contas-receber", async function GET(request: NextRequest) {
  const hoje = hojeIso();
  return consultarFinanceiro(request, async (tx, tenant) => {
    const recebiveis = await listarRecebiveis(tx, tenant.empresaComprovada, hoje);
    const recebido = await recebidoNoMes(tx, tenant.empresaComprovada, hoje);
    // C2: o estado do Pix vai junto de cada parcela, para a tabela não depender da paginação da faixa "Pix a confirmar".
    const pix = await pixAConfirmarPorParcela(tx, tenant.empresaComprovada);
    return { recebiveis: recebiveis.map((r) => ({ ...r, pixAConfirmar: pix.get(r.id) ?? null })), resumo: resumo(recebiveis, [], recebido, hoje), operacoes: operacoesP2() };
  });
});

export const POST = rota("/api/admin/financeiro/contas-receber", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const json: unknown = await request.json();
    if (typeof json === "object" && json !== null && "acao" in json && json.acao === "criar") {
      const input = criar.parse(json);
      const data = await withTenantTransaction(sessao, null, (tx, tenant) => criarEntradaManual(
        tx, tenant.empresaComprovada, tenant.usuarioId, hojeIso(), input,
      ));
      return jsonNoStore({ ok: true, data });
    }
    const input = baixa.parse(json);
    const crm = contextoCrmDaRequest(request);
    const data = await withTenantTransaction(sessao, null, (tx, tenant) => baixarRecebimentoNoTenant(tx, tenant, hojeIso(), input, {
      ...crm,
      token: tokenAdmin(request),
      origem: "financeiro",
      requestId: input.chave,
    }));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
