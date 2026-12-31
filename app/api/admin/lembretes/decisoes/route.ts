import type { NextRequest } from "next/server";
import { notFound } from "next/navigation";
import { contextoDaRequisicao } from "@/lib/acessos/http";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { decidirLembrete, pedidoLembrete } from "@/lib/lembretes/pausas";
import { lembretesLigados } from "@/lib/lembretes/servico";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lembretes (fatia 1b): pausar, voltar para a lista e liberar uma parcela presa. Nada é enviado. Devolve a lista já atualizada. */
export const POST = rota("/api/admin/lembretes/decisoes", async function POST(request: NextRequest) {
  if (!lembretesLigados()) notFound();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const lido = pedidoLembrete.safeParse(await request.json().catch(() => null));
    if (!lido.success) throw new PacoteAdminError("DADOS_INVALIDOS", "Pedido inválido.", 400);
    const data = await decidirLembrete(sessao, request.nextUrl.searchParams.get("empresaId"), lido.data, contextoDaRequisicao(request));
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
