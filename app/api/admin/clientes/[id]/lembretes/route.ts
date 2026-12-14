import { NextRequest } from "next/server";
import { z } from "zod";
import { lerLembretesDaFicha, registrarPedidoParar } from "@/lib/area-familia/lembrete-painel";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { contextoCrmDaRequest, exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { rota } from "@/lib/log/rota";

type RouteContext = { params: Promise<{ id: string }> };

const corpo = z.object({ autorizacao: z.string().uuid() }).strict();
const naoEncontrado = () => jsonNoStore({ ok: false, erro: "Cliente não encontrado.", codigo: "NAO_ENCONTRADO" }, { status: 404 });

/** Fidelidade 3b (160): lembretes de aniversário autorizados pela família, na ficha do cliente. */
export const GET = rota("/api/admin/clientes/[id]/lembretes", async function GET(request: NextRequest, context: RouteContext) {
  try {
    await exigirApiAdminCrmDisponivel(request);
    const id = z.string().uuid().safeParse((await Promise.resolve(context.params)).id);
    if (!id.success) return jsonNoStore({ ok: false, erro: "ID de Cliente inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    // Astra r3: leitura sem travas do tenant (serviço em lib/area-familia/lembrete-painel.ts).
    const data = await lerLembretesDaFicha(tokenAdmin(request), request.nextUrl.searchParams.get("empresaId"), id.data);
    if (!data) return naoEncontrado();
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

/** Registra o pedido para parar feito pela família à equipe (G-4: o mesmo acesso de quem edita o cliente). */
export const POST = rota("/api/admin/clientes/[id]/lembretes", async function POST(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = z.string().uuid().safeParse((await Promise.resolve(context.params)).id);
    const pedido = corpo.safeParse(await request.json().catch(() => null));
    if (!id.success || !pedido.success) return jsonNoStore({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    const r = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) =>
      registrarPedidoParar(tx, tenant.empresaComprovada, id.data, pedido.data.autorizacao, contextoCrmDaRequest(request)));
    if (r === "OK") return jsonNoStore({ ok: true });
    if (r === "JA_ENCERRADO") return jsonNoStore({ ok: false, erro: "Este lembrete já estava parado. Atualize a página.", codigo: "LEMBRETE_AUSENTE" }, { status: 409 });
    if (r === "INDISPONIVEL") return jsonNoStore({ ok: false, erro: "Lembretes de aniversário indisponíveis no momento.", codigo: "INDISPONIVEL" }, { status: 503 });
    return naoEncontrado();
  } catch (error) {
    return apiErrorResponse(error);
  }
});
