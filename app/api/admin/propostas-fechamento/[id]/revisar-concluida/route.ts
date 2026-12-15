import type { NextRequest } from "next/server";
import { corpoJson, idDaRota, rotaNoTenant, type ContextoRotaId } from "@/lib/fechamentos/propostas/http";
import { revisarPropostaConcluida } from "@/lib/fechamentos/propostas/servico-pos-conclusao";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Etapa 5. POST { entrada, chavePublicacao, estadoEsperado } → revisão das condições de uma proposta CONCLUIDA (Gestão):
 * nova versão publicada, vigente trocada e fechamento (AGUARDANDO_CONTRATO, sem contrato nem pré-reserva) atualizado na
 * mesma transação. Bloqueada: 409 REVISAO_POS_CONCLUSAO_BLOQUEADA com a situação do fechamento.
 */
export const POST = rota("/api/admin/propostas-fechamento/[id]/revisar-concluida", async function POST(request: NextRequest, context: ContextoRotaId) {
  return rotaNoTenant(request, async (tx, tenant, ctx) => revisarPropostaConcluida(tx, tenant, await idDaRota(context), await corpoJson(request), ctx));
});
