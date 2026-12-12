import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { CAMPOS_CONTRATO, CAMPOS_IDENTIFICACAO, CAMPOS_OBRIGATORIOS } from "@/lib/contratos/modelo-empresa/campos";
import { semModeloProprioDaEmpresa } from "@/lib/contratos/documento/base-documento";
import { contratadaEfetiva } from "@/lib/contratos/modelo-empresa/contratada";
import { acaoModeloEmUsoSchema } from "@/lib/contratos/modelo-empresa/rota-schemas";
import { corrigirModeloEmUso, criarModeloDoZero, desativarModeloContrato, painelModeloContrato, pdfDoModeloEmUso } from "@/lib/contratos/modelo-empresa/servico";
import { marcaDaEmpresa } from "@/lib/contratos/marca-contrato";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Modelo de contrato da empresa comprovada: ativo, versões, rascunhos e a lista fechada de campos. O conteúdo
 * publicado (com a contratada congelada) é lido por todo o tenant, como antes; a versão ATUAL do perfil, que serve
 * só para o aviso "o perfil mudou", vai apenas para a Gestão (plano modelo de contrato v3, 1.2).
 */
export const GET = rota("/api/admin/configuracoes/modelo-contrato", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const painel = await withTenantTransaction(sessao, request.nextUrl.searchParams.get("empresaId"), async (tx, tenant) => {
      const dados = await painelModeloContrato(tx, tenant.empresaComprovada);
      const gestao = tenant.papelAtual === "REPRESENTANTE_AUTORIZADO";
      const atual = gestao && dados.ativo ? await contratadaEfetiva(tx, tenant.empresaComprovada, dados.ativo.conteudo) : null;
      // Sem modelo próprio: a tela diz a verdade sobre os próximos contratos (mesma regra do gerar_pdf, fonte.ts).
      const semModelo = await semModeloProprioDaEmpresa(tx, tenant.empresaComprovada);
      return { ...dados, perfilVersaoAtual: atual && atual.estado !== "ERRO" ? atual.perfilVersao : null, semModeloProprio: semModelo };
    });
    return jsonNoStore({
      ok: true,
      data: {
        ...painel,
        campos: CAMPOS_CONTRATO.map(({ chave, rotulo, grupo, exemplo }) => ({ chave, rotulo, grupo, exemplo })),
        obrigatorios: CAMPOS_OBRIGATORIOS,
        identificacao: CAMPOS_IDENTIFICACAO,
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

/**
 * Área Documentos, contrato do buffet: editar (abre rascunho com o texto ativo), deixar de usar e criar do zero (abre
 * rascunho com o esqueleto) são só Gestão (conferida no serviço); "ver" devolve o PDF da versão em uso com dados
 * fictícios, só leitura, para quem já lê o painel.
 */
export const POST = rota("/api/admin/configuracoes/modelo-contrato", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const pedido = acaoModeloEmUsoSchema.parse(await request.json());
    if (pedido.acao === "ver") {
      const visto = await withTenantTransaction(sessao, pedido.empresaId ?? null, async (tx, tenant) =>
        pdfDoModeloEmUso(tx, tenant.empresaComprovada, pedido.modeloId, await marcaDaEmpresa(tx, tenant.empresaComprovada)));
      return new Response(new Uint8Array(visto.pdf), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="contrato-versao-${visto.versao}.pdf"`, "Cache-Control": "no-store" },
      });
    }
    const data = await withTenantTransaction(sessao, pedido.empresaId ?? null, async (tx, tenant) => {
      const autor = { usuarioId: sessao.usuario_id, requestId: randomUUID() };
      if (pedido.acao === "criar") return criarModeloDoZero(tx, tenant, autor);
      return pedido.acao === "corrigir"
        ? corrigirModeloEmUso(tx, tenant, autor, pedido.modeloId)
        : desativarModeloContrato(tx, tenant, autor, pedido.modeloId);
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
