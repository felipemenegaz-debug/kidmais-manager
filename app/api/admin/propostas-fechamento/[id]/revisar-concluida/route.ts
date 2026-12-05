import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { revisarPropostaConcluida } from "@/lib/fechamentos/propostas/servico-pos-conclusao";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Etapa 5. POST { entrada, chavePublicacao, estadoEsperado } → revisão das condições de uma proposta CONCLUIDA (Gestão):
 * nova versão publicada, vigente trocada e fechamento (AGUARDANDO_CONTRATO, sem contrato nem pré-reserva) atualizado na
 * mesma transação. Bloqueada: 409 REVISAO_POS_CONCLUSAO_BLOQUEADA com a situação do fechamento.
 */
export async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => revisarPropostaConcluida(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
}
