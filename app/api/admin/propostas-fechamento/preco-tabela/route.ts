import type { NextRequest } from "next/server";
import { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant";
import { exigirOpcoes } from "@/lib/fechamentos/propostas/conjunto";
import { empresaSolicitada, fechamentoNegociadoLigado, filtrosDaConsulta, respostaDesligada, respostaErroProposta } from "@/lib/fechamentos/propostas/http";
import { precoDaTabelaNoTenant } from "@/lib/fechamentos/propostas/preco-tabela";
import { exigirPropostasInstaladas } from "@/lib/fechamentos/propostas/servico-admin";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Preço da tabela para o editor do fechamento negociado: o valor que já vem preenchido (e pode ser mudado). Só existe com as duas
 * chaves ligadas; empresa sempre a comprovada pela sessão. A tela consulta enquanto a pessoa digita, uma vez por pacote: transação de
 * leitura, sem as travas de quem salva ou publica.
 * GET ?pacote=&data=&configuracaoId=&convidados=&cobrados= → { ok: true, data: { preco: { modo, centavos } | null } }.
 */
export const GET = rota("/api/admin/propostas-fechamento/preco-tabela", async function GET(request: NextRequest) {
  if (!fechamentoNegociadoLigado()) return respostaDesligada();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantLeitura(sessao, tokenAdmin(request), empresaSolicitada(request), async (tx, tenant) => {
      await exigirPropostasInstaladas(tx);
      await exigirOpcoes(tx);
      return { preco: await precoDaTabelaNoTenant(tx, tenant, filtrosDaConsulta(request, ["pacote", "data", "configuracaoId", "convidados", "cobrados"] as const)) };
    });
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return respostaErroProposta(erro); }
});
