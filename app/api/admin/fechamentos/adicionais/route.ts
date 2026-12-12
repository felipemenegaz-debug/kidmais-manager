import { NextRequest, NextResponse } from "next/server";
import { adicionaisDoPacoteNoTenant } from "@/lib/comercial/adicionais-tenant";
import { idDoAdicionalNaTela } from "@/lib/fechamentos/comercial-input";
import { codigoDoPacoteDaTela, codigoDoPacoteDoPainel } from "@/lib/comercial/pacotes-v1";
import { ehDonaDaConfigLegada } from "@/lib/disponibilidade/config-legada";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { apiErrorResponse } from "@/lib/http/api-response";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { withTenantTransaction } from "@/lib/saas/provar-tenant";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/**
 * Adicionais do fechamento administrativo com Tenant Context: sessão → provarTenant → pacote, tabela de
 * preços e adicionais DA empresa comprovada. Somente leitura. Substitui, no admin, a rota pública que
 * está fechada desde a PR-A (catálogo público sem empresa comprovada).
 */
export const GET = rota("/api/admin/fechamentos/adicionais", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const parametros = request.nextUrl.searchParams;
    const pacote = parametros.get("pacote") ?? "";
    // Forma antes de abrir a transação; a dona usa os sete ids V1 e o código dos pacotes extras dela; as demais, o código do pacote.
    if (!codigoDoPacoteDaTela(pacote, true)) return NextResponse.json({ ok: false, erro: "Informe pacote, data e convidados válidos.", codigo: "DADOS_INVALIDOS" }, { status: 400, headers: noStore });
    const adicionais = await withTenantTransaction(sessao, parametros.get("empresaId"), async (tx, tenant) => {
      const pacoteCodigo = codigoDoPacoteDoPainel(pacote, await ehDonaDaConfigLegada(tx, tenant.empresaComprovada));
      if (!pacoteCodigo) throw new PacoteAdminError("DADOS_INVALIDOS", "Informe pacote, data e convidados válidos.", 400);
      return adicionaisDoPacoteNoTenant(tx, {
        empresaId: tenant.empresaComprovada,
        pacoteCodigo,
        data: parametros.get("data") ?? "",
        convidados: Number(parametros.get("convidados")),
      });
    });
    return NextResponse.json({
      adicionais: adicionais.map((a) => ({ id: idDoAdicionalNaTela(a.codigo), ...a })),
    }, { headers: noStore });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
