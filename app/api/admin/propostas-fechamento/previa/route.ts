import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { jsonNoStore } from "@/lib/http/api-response";
import { corpoJson, empresaSolicitada, fechamentoNegociadoLigado, respostaDesligada, respostaErroProposta } from "@/lib/fechamentos/propostas/http";
import { previaProposta } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { entrada da proposta } → prévia SÓ LEITURA (mesmas validações e a mesma conta da publicação), na transação
 * REPEATABLE READ READ ONLY com a prova de tenant sem trava. Horário ocupado → { horario: { situacao: "OCUPADO" } }.
 */
export const POST = rota("/api/admin/propostas-fechamento/previa", async function POST(request: NextRequest) {
  if (!fechamentoNegociadoLigado()) return respostaDesligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    const data = await previaProposta(await corpoJson(request), { token: tokenAdmin(request), empresaSolicitada: empresaSolicitada(request) });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return respostaErroProposta(error);
  }
});
