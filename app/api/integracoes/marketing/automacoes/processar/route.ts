import { NextResponse, type NextRequest } from "next/server";
import { db, withTransaction } from "@/lib/db/postgres";
import { erroParaLog } from "@/lib/http/erros-do-servidor";
import { secretMatches } from "@/lib/integracoes/gupshup/webhook";
import { executarCiclo } from "@/lib/marketing/automacoes/motor";
import { automacoesHabilitadas, transporteDoAmbiente } from "@/lib/marketing/automacoes/transporte";
import { contextoPesquisaDoAmbiente } from "@/lib/satisfacao/despacho";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responder = (corpo: unknown, status = 200) => NextResponse.json(corpo, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

/**
 * Ciclo das automações para o processador local (scripts/marketing-automacoes-worker.mjs). Exige segredo próprio
 * (MARKETING_AUTOMACOES_WORKER_SECRET, comparação em tempo constante) e o interruptor MARKETING_AUTOMACOES_ENABLED=true.
 * Transporte: só o simulado. Com SATISFACAO_PESQUISA_ENABLED=true, o ciclo também cria e despacha a pesquisa de satisfação. Log com código fixo, sem dado pessoal.
 */
export const POST = rota("/api/integracoes/marketing/automacoes/processar", async function POST(request: NextRequest) {
  const segredo = process.env.MARKETING_AUTOMACOES_WORKER_SECRET;
  if (!segredo || segredo.length < 32 || !secretMatches(request.headers.get("x-kidmais-worker-secret") ?? "", segredo)) {
    return responder({ ok: false, codigo: "NAO_AUTORIZADO" }, 401);
  }
  if (!automacoesHabilitadas()) return responder({ ok: false, codigo: "AUTOMACOES_DESLIGADAS" }, 409);
  try {
    const resultado = await executarCiclo({ transacao: withTransaction }, transporteDoAmbiente(db), new Date(), { limite: 100, pesquisa: contextoPesquisaDoAmbiente(db) });
    return responder({ ok: true, data: resultado });
  } catch (error) {
    console.error("[marketing-automacoes] ciclo falhou", erroParaLog(error));
    return responder({ ok: false, codigo: "CICLO_FALHOU" }, 500);
  }
});
