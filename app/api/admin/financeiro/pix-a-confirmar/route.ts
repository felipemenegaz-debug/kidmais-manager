import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { contextoDaRequisicao } from "@/lib/acessos/http";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { depsPadrao } from "@/lib/pagamentos/pix/parcela/banco";
import { confirmarRecebimentoPix, jaConferi, linhasAbertasPix } from "@/lib/pagamentos/pix/parcela/confirmacao";
import { MENSAGENS_RECUSA } from "@/lib/pagamentos/pix/parcela/mensagens";
import { registrarEventoPixParcela } from "@/lib/pagamentos/pix/parcela/log";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * C2: faixa "Pix a confirmar" do Contas a receber. GET lista as linhas abertas (com nome do cliente e da festa, sem
 * documento). POST resolve uma linha: "confirmar" registra o recebimento (um clique, com o token da sessão) e
 * "ja-conferi" fecha uma linha que precisava de conferência. As regras ficam no serviço; aqui só a forma.
 */
const pedido = z.object({
  acao: z.enum(["confirmar", "ja-conferi"]),
  linhaId: z.string().uuid(),
  revisao: z.number().int().min(1).max(2_147_483_647),
}).strict();


export const GET = rota("/api/admin/financeiro/pix-a-confirmar", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const params = request.nextUrl.searchParams;
    const limiteTexto = params.get("limite");
    const limite = limiteTexto == null ? undefined : Number(limiteTexto);
    const r = await linhasAbertasPix(depsPadrao(), sessao, { limite, depois: params.get("depois"), contratoId: params.get("contrato") });
    if (!r.ok) {
      if (r.motivo === "ASSINATURA_NECESSARIA") throw new PacoteAdminError("ASSINATURA_NECESSARIA", MENSAGENS_RECUSA.ASSINATURA_NECESSARIA, 402);
      if (r.motivo === "PEDIDO_INVALIDO") throw new PacoteAdminError("DADOS_INVALIDOS", "Pedido inválido.", 400);
      return jsonNoStore({ ok: true, data: { linhas: [], proximo: null, disponivel: false } });
    }
    return jsonNoStore({ ok: true, data: { linhas: r.linhas, proximo: r.proximo, disponivel: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/financeiro/pix-a-confirmar", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const lido = pedido.safeParse(await request.json().catch(() => null));
    if (!lido.success) throw new PacoteAdminError("DADOS_INVALIDOS", "Pedido inválido.", 400);
    const deps = depsPadrao({ log: registrarEventoPixParcela });
    const linha = { linhaId: lido.data.linhaId, revisao: lido.data.revisao };
    const r = lido.data.acao === "confirmar"
      ? await confirmarRecebimentoPix(deps, sessao, linha, { token: tokenAdmin(request), ...contextoDaRequisicao(request) })
      : await jaConferi(deps, sessao, linha);
    if (!r.ok) {
      const status = r.motivo === "ASSINATURA_NECESSARIA" ? 402 : r.motivo === "INDISPONIVEL" ? 503 : 409;
      throw new PacoteAdminError(`PIX_${r.motivo}`, MENSAGENS_RECUSA[r.motivo], status);
    }
    return jsonNoStore({ ok: true, data: { resolvida: true, reutilizado: r.reutilizado } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
