import type { NextRequest } from "next/server";
import { z } from "zod";
import { AreaFamiliaError } from "@/lib/area-familia/admin";
import { areaFamiliaLigada, linkClienteLigado, segredoLinkArea } from "@/lib/area-familia/http";
import { estadoLinkCliente, executarAcaoLinkCliente } from "@/lib/area-familia/link-cliente";
import { repetirSeTravaOcupada } from "@/lib/area-familia/varias-festas";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { exigirGestaoNoTenant, withTenantTransaction } from "@/lib/saas/provar-tenant";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const corpo = z.object({ acao: z.enum(["GERAR", "MOSTRAR", "COPIAR_LINK", "COPIAR_MENSAGEM", "GERAR_NOVO"]) }).strict();

function erro(error: unknown) {
  if (error instanceof AreaFamiliaError) {
    registrarFalhaDeServico("[Kidmais Área da Família API]", error, error.httpStatus);
    return jsonNoStore({ ok: false, erro: error.message, codigo: error.code }, { status: error.httpStatus });
  }
  return apiErrorResponse(error);
}

const desligada = () => jsonNoStore({ ok: false, erro: "Recurso indisponível.", codigo: "AREA_FAMILIA_DESLIGADA" }, { status: 404 });
const invalido = () => jsonNoStore({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, { status: 400 });

/** Estado do link do cliente (161), sem token: se pode ser mostrado de novo e quais festas estão abertas. Só Gestão. */
export const GET = rota("/api/admin/clientes/[id]/area-familia", async function GET(request: NextRequest, context: RouteContext) {
  if (!areaFamiliaLigada()) return desligada();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = z.string().uuid().safeParse((await context.params).id);
    if (!id.success) return invalido();
    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Só a gestão do buffet vê o acesso da família.");
      return estadoLinkCliente(tx, { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId }, id.data,
        { ligado: linkClienteLigado(), segredo: segredoLinkArea() });
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return erro(error);
  }
});

/**
 * Gerar, mostrar, copiar ou trocar o link do cliente. É POST mesmo para mostrar: cada vez fica registrada. A resposta só sai
 * depois do COMMIT (withTenantTransaction), então nenhum link é entregue sem o registro.
 */
export const POST = rota("/api/admin/clientes/[id]/area-familia", async function POST(request: NextRequest, context: RouteContext) {
  if (!areaFamiliaLigada() || !linkClienteLigado()) return desligada();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = z.string().uuid().safeParse((await context.params).id);
    const pedido = corpo.safeParse(await request.json().catch(() => null));
    if (!id.success || !pedido.success) return invalido();
    const segredo = segredoLinkArea();
    if (!segredo) {
      // Segredo dos links ausente ou fraco (D-LC-7): só o código fixo vai ao log, nunca o valor.
      registrar("[Kidmais Área da família]", "configuração ausente", { status: 503, codigo: "CONFIGURACAO_INDISPONIVEL" }, "erro");
      return jsonNoStore({ ok: false, erro: "Indisponível agora.", codigo: "CONFIGURACAO_INDISPONIVEL" }, { status: 503 });
    }
    // "Gerar link novo" desiste de uma trava ocupada em vez de esperar (travarSessoes): repete a transação inteira.
    const data = await repetirSeTravaOcupada(() => withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Só a gestão do buffet gerencia o acesso da família.");
      return executarAcaoLinkCliente(tx, { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId }, id.data, pedido.data.acao, segredo);
    }));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return erro(error);
  }
});
