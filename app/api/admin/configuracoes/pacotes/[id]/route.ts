import { NextRequest } from "next/server";
import { z } from "zod";
import { DURACAO_MAXIMA_MINUTOS, DURACAO_MINIMA_MINUTOS } from "@/lib/disponibilidade/services/horario.utils";
import { motivoDaSituacao, motivoOu, MOTIVOS_PACOTE } from "@/lib/comercial/motivos-pacote";
import { painelPacoteAdmin } from "@/lib/comercial/pacote-comercial";
import { alterarSituacaoPacoteAdmin, criarRevisaoPacoteAdmin, editarPacoteNaoUtilizado, excluirPacoteArquivadoAdmin } from "@/lib/comercial/pacotes-admin";
import { exigirGestaoNoTenant, withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { travarConfiguracaoAgenda } from "@/lib/agenda/trava-configuracao";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const nome = z.string().trim().min(1).max(160);
const texto = z.string().trim().max(2000).nullable();
// Limite único de duração (parecer do Astra, P2-2): o mesmo da agenda — 5 min a 23h59.
const duracao = z.number().int().min(DURACAO_MINIMA_MINUTOS).max(DURACAO_MAXIMA_MINUTOS).nullable();
const motivo = z.string().trim().min(3).max(500).optional();
const capacidade = {
  convidadosMinimos: z.number().int().positive().max(10000).nullable().optional(),
  convidadosMaximos: z.number().int().positive().max(10000).nullable().optional(),
};
const editar = z.object({ acao: z.literal("editar"), empresaId: uuid, nome, descricao: texto, duracaoMinutos: duracao, motivo, ...capacidade }).strict();
const revisar = z.object({ acao: z.literal("revisar"), empresaId: uuid, nome, descricao: texto, duracaoMinutos: duracao, motivo, ...capacidade }).strict();
const situacao = z.object({ acao: z.enum(["ativar", "desativar", "arquivar"]), empresaId: uuid, motivo }).strict();
const corpo = z.discriminatedUnion("acao", [editar, revisar, situacao]);
type RouteContext = { params: Promise<{ id: string }> };

export const GET = rota("/api/admin/configuracoes/pacotes/[id]", async function GET(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = uuid.safeParse((await context.params).id);
    if (!id.success) return jsonNoStore({ ok: false, erro: "Pacote inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), async (tx, tenant) => {
      return painelPacoteAdmin(tx, tenant.empresaComprovada, id.data);
    });
    if (!data) return jsonNoStore({ ok: false, erro: "Pacote não encontrado nesta empresa.", codigo: "NAO_ENCONTRADO" }, { status: 404 });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const PATCH = rota("/api/admin/configuracoes/pacotes/[id]", async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = uuid.safeParse((await context.params).id);
    if (!id.success) return jsonNoStore({ ok: false, erro: "Pacote inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    const bruto = await request.json();
    const pedido = z.object({ empresaId: z.string().optional() }).passthrough().parse(bruto);
    const data = await withTenantTransaction(sessao, pedido.empresaId, async (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Apenas o proprietário pode editar pacotes.");
      // Liberar agenda com mais de um salão (rev. 3): empresa → configuração da agenda → resto como hoje.
      await travarConfiguracaoAgenda(tx, tenant.empresaComprovada, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
      const input = corpo.parse({ ...bruto, empresaId: tenant.empresaComprovada });
      const ctx = {
        empresaId: tenant.empresaComprovada,
        usuarioId: sessao.usuario_id,
        requestId: crypto.randomUUID(),
        motivo: input.acao === "ativar" || input.acao === "desativar" || input.acao === "arquivar"
          ? motivoDaSituacao(input.acao, input.motivo)
          : motivoOu(input.motivo, MOTIVOS_PACOTE.editado),
      };
      if (input.acao === "editar") return editarPacoteNaoUtilizado(tx, id.data, input, ctx);
      if (input.acao === "revisar") return criarRevisaoPacoteAdmin(tx, id.data, input, ctx);
      return alterarSituacaoPacoteAdmin(tx, id.data, input.acao, ctx);
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const DELETE = rota("/api/admin/configuracoes/pacotes/[id]", async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const id = uuid.safeParse((await context.params).id);
    if (!id.success) return jsonNoStore({ ok: false, erro: "Pacote inválido.", codigo: "DADOS_INVALIDOS" }, { status: 400 });
    await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), async (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Apenas o proprietário pode excluir pacotes.");
      await excluirPacoteArquivadoAdmin(tx, id.data, {
        empresaId: tenant.empresaComprovada,
        usuarioId: sessao.usuario_id,
        requestId: crypto.randomUUID(),
        motivo: MOTIVOS_PACOTE.excluido,
      });
    });
    return jsonNoStore({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
