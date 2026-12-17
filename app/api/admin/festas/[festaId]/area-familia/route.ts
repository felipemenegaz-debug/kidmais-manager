import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  AreaFamiliaError, cadastrarSegundo, configurarPendenciaFamilia, desconectarTodos, devolverPendenciaFamilia, gerarLinkArea, removerSegundo,
  resumoAreaFamilia, salvarAvisoFixo, tratarAvisoPagamento,
} from "@/lib/area-familia/admin";
import { areaFamiliaLigada, pepperIdentidade, segredoLinkEmUso } from "@/lib/area-familia/http";
import { gerarLinkPelaFesta, MENSAGEM_MOSTRAR_INDISPONIVEL, mostrarLinkDoSegundo } from "@/lib/area-familia/link-cliente";
import { repetirSeTravaOcupada } from "@/lib/area-familia/varias-festas";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { exigirGestaoNoTenant, withTenantTransaction } from "@/lib/saas/provar-tenant";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const acao = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("GERAR_LINK"), papel: z.enum(["CONTRATANTE", "SEGUNDO_RESPONSAVEL"]) }).strict(),
  // 161: mostra de novo o link do segundo responsável (o do contratante fica em /api/admin/clientes/[id]/area-familia).
  z.object({ acao: z.literal("MOSTRAR_LINK_SEGUNDO"), motivo: z.enum(["MOSTRAR", "COPIAR_LINK", "COPIAR_MENSAGEM"]) }).strict(),
  z.object({ acao: z.literal("DESCONECTAR_TODOS") }).strict(),
  z.object({
    acao: z.literal("CADASTRAR_SEGUNDO"),
    nome: z.string().trim().min(2).max(120),
    whatsapp: z.string().trim().min(10).max(20),
    email: z.string().trim().email().max(254).optional().nullable(),
    documento: z.string().trim().max(20).optional().nullable(),
  }).strict(),
  z.object({ acao: z.literal("REMOVER_SEGUNDO"), pessoaId: z.string().uuid() }).strict(),
  // F3 (125)
  z.object({ acao: z.literal("TRATAR_AVISO_PAGAMENTO"), avisoId: z.string().uuid(), decisao: z.enum(["CONFERIDO", "DESCARTADO"]) }).strict(),
  z.object({ acao: z.literal("PENDENCIA_FAMILIA"), pendenciaId: z.string().uuid(), visivel: z.boolean(), texto: z.string().max(280) }).strict(),
  z.object({ acao: z.literal("DEVOLVER_PENDENCIA"), pendenciaId: z.string().uuid() }).strict(),
  z.object({ acao: z.literal("AVISO_FIXO"), texto: z.string().max(500).nullable() }).strict(),
]);

function erro(error: unknown) {
  if (error instanceof AreaFamiliaError) {
    registrarFalhaDeServico("[Kidmais Área da Família API]", error, error.httpStatus);
    return jsonNoStore({ ok: false, erro: error.message, codigo: error.code }, { status: error.httpStatus });
  }
  return apiErrorResponse(error);
}

const desligada = () => jsonNoStore({ ok: false, erro: "Recurso indisponível.", codigo: "AREA_FAMILIA_DESLIGADA" }, { status: 404 });

/** Painel: pessoas, validade dos links e aparelhos conectados (sem token, CPF nem telefone completo). Só Gestão (AF-R3). */
export const GET = rota("/api/admin/festas/[festaId]/area-familia", async function GET(request: NextRequest, contexto: { params: Promise<{ festaId: string }> }) {
  if (!areaFamiliaLigada()) return desligada();
  try {
    const { festaId } = await contexto.params;
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Só a gestão do buffet vê o acesso da família.");
      return resumoAreaFamilia(tx, { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId }, festaId);
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return erro(error);
  }
});

/**
 * Ações do buffet: só Gestão da empresa. O banco guarda só o hash do link: ele volta uma única vez, salvo com a chave do link
 * do cliente (161) ligada, quando é calculado e pode ser mostrado de novo, com registro.
 */
export const POST = rota("/api/admin/festas/[festaId]/area-familia", async function POST(request: NextRequest, contexto: { params: Promise<{ festaId: string }> }) {
  if (!areaFamiliaLigada()) return desligada();
  try {
    const { festaId } = await contexto.params;
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const input = acao.parse(await request.json());
    const pepper = pepperIdentidade();
    if (!pepper) {
      // Configuração ausente (pepper da identidade): só o código fixo vai ao log, nunca o valor.
      registrar("[Kidmais Área da família]", "configuração ausente", { status: 503, codigo: "CONFIGURACAO_INDISPONIVEL" }, "erro");
      return jsonNoStore({ ok: false, erro: "Indisponível agora.", codigo: "CONFIGURACAO_INDISPONIVEL" }, { status: 503 });
    }
    const segredo = segredoLinkEmUso();
    if (input.acao === "MOSTRAR_LINK_SEGUNDO" && !segredo) {
      return jsonNoStore({ ok: false, erro: MENSAGEM_MOSTRAR_INDISPONIVEL, codigo: "LINK_CLIENTE_INDISPONIVEL" }, { status: 503 });
    }
    // "Desconectar todos" e "Gerar link" desistem de uma trava ocupada em vez de esperar (ver travarCadastro): repetem a transação inteira.
    const executar = () => withTenantTransaction(sessao, null, async (tx, tenant) => {
      exigirGestaoNoTenant(tenant, "Só a gestão do buffet gerencia o acesso da família.");
      const ctx = { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId };
      switch (input.acao) {
        case "GERAR_LINK": {
          // D-LC-4: com a chave ligada, o contratante recebe o link do cliente (gerado ou o mesmo de antes).
          const doCliente = segredo && input.papel === "CONTRATANTE" ? await gerarLinkPelaFesta(tx, ctx, festaId, segredo) : null;
          return doCliente ?? gerarLinkArea(tx, ctx, festaId, input.papel, segredo);
        }
        case "MOSTRAR_LINK_SEGUNDO": return mostrarLinkDoSegundo(tx, ctx, festaId, input.motivo, segredo as Buffer);
        case "DESCONECTAR_TODOS": return desconectarTodos(tx, ctx, festaId);
        case "CADASTRAR_SEGUNDO": return cadastrarSegundo(tx, ctx, festaId, input, pepper);
        case "REMOVER_SEGUNDO": return removerSegundo(tx, ctx, festaId, input.pessoaId);
        case "TRATAR_AVISO_PAGAMENTO": return tratarAvisoPagamento(tx, ctx, festaId, input.avisoId, input.decisao);
        case "PENDENCIA_FAMILIA": return configurarPendenciaFamilia(tx, ctx, festaId, input.pendenciaId, input);
        case "DEVOLVER_PENDENCIA": return devolverPendenciaFamilia(tx, ctx, festaId, input.pendenciaId);
        case "AVISO_FIXO": return salvarAvisoFixo(tx, ctx, festaId, input.texto);
      }
    });
    const data = input.acao === "DESCONECTAR_TODOS" || input.acao === "GERAR_LINK" ? await repetirSeTravaOcupada(executar) : await executar();
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return erro(error);
  }
});
