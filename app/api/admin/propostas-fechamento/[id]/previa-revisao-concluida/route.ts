import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { jsonNoStore } from "@/lib/http/api-response";
import { withTransacaoLeitura } from "@/lib/db/postgres";
import { consultarSessao } from "@/lib/autenticacao/service";
import { executarNoTenantLeitura } from "@/lib/saas/provar-tenant";
import {
  corpoJson, empresaSolicitada, fechamentoNegociadoLigado, idDaRota, respostaDesligada, respostaErroProposta, type ContextoRotaId,
} from "@/lib/fechamentos/propostas/http";
import { previaRevisaoConcluidaNoTenant } from "@/lib/fechamentos/propostas/servico-pos-conclusao";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Etapa 5 r2. POST { entrada da proposta } → prévia SÓ LEITURA da revisão de uma proposta CONCLUIDA, no contexto dela (o
 * mesmo critério de mudança física e o mesmo salão efetivo da aplicação), na transação REPEATABLE READ READ ONLY com a
 * prova de tenant sem trava. Horário ocupado com o físico mudando → { horario: { situacao: "OCUPADO" } }.
 */
export const POST = rota("/api/admin/propostas-fechamento/[id]/previa-revisao-concluida", async function POST(request: NextRequest, context: ContextoRotaId) {
  if (!fechamentoNegociadoLigado()) return respostaDesligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    const id = await idDaRota(context);
    const raw = await corpoJson(request);
    const token = tokenAdmin(request);
    const empresa = empresaSolicitada(request);
    const data = await withTransacaoLeitura(async (tx) => {
      const sessao = await consultarSessao(token, tx);
      return executarNoTenantLeitura(tx, sessao, empresa, (t, tenant) => previaRevisaoConcluidaNoTenant(t, tenant, id, raw));
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return respostaErroProposta(error);
  }
});
