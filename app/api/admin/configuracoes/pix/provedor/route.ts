import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { contextoDaRequisicao } from "@/lib/acessos/http";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { depsPadrao } from "@/lib/pagamentos/pix/parcela/banco";
import { conectarProvedorPix, desconectarProvedorPix, estadoConexaoPix } from "@/lib/pagamentos/pix/parcela/conexao";
import { simuladorEscolhido } from "@/lib/pagamentos/pix/provedor/falso";
import { registrarEventoPixParcela } from "@/lib/pagamentos/pix/parcela/log";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * C2: conexão da conta do Asaas do buffet (166). GET devolve só o estado (nenhuma coluna de credencial). POST conecta ou
 * desconecta; as regras (Gestão, reautenticação recente, situação comercial, sessão vigente) ficam no serviço. A guarda
 * comercial deixa este caminho passar em qualquer situação (paywall.ts): desconectar é segurança; conectar o serviço recusa.
 * A chave de API chega só no corpo do POST, nunca é registrada em log nem devolvida. A resposta do conectar NÃO leva o
 * código nem o token do webhook: na C2 o aviso não é cadastrado no Asaas (decisão de Felipe, 21/12/2026); a conferência
 * periódica acompanha as cobranças.
 */
const pedido = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("conectar"), credencial: z.string().trim().min(10).max(400) }).strict(),
  z.object({ acao: z.literal("desconectar"), versao: z.number().int().min(1).max(2_147_483_647) }).strict(),
]);

export const GET = rota("/api/admin/configuracoes/pix/provedor", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const estado = await estadoConexaoPix(depsPadrao(), sessao, request.nextUrl.searchParams.get("empresaId"));
    if (!estado.ok) throw new PacoteAdminError("ASSINATURA_NECESSARIA", "A situação da assinatura não permite esta leitura.", 402);
    return jsonNoStore({ ok: true, data: estado });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/configuracoes/pix/provedor", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const lido = pedido.safeParse(await request.json().catch(() => null));
    if (!lido.success) throw new PacoteAdminError("DADOS_INVALIDOS", "Confira os dados e tente de novo.", 400);
    const ctx = contextoDaRequisicao(request);
    const empresa = request.nextUrl.searchParams.get("empresaId");
    const deps = depsPadrao({ log: registrarEventoPixParcela });
    if (lido.data.acao === "desconectar") {
      const r = await desconectarProvedorPix(deps, sessao, empresa, ctx, lido.data.versao);
      return jsonNoStore({ ok: true, data: { desconectada: true, cobrancasAposentadas: r.cobrancasParaCancelar, cobrancasAntigas: r.cobrancasAntigas } });
    }
    // Ensaio local: o simulador só entra por configuração explícita do servidor (nunca pelo pedido nem num deploy).
    const provedor = simuladorEscolhido(deps.env) ? "FALSO" as const : "ASAAS" as const;
    const r = await conectarProvedorPix(deps, sessao, empresa, { credencial: lido.data.credencial, provedor }, ctx);
    return jsonNoStore({ ok: true, data: { conectada: true, ambiente: r.ambiente } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
