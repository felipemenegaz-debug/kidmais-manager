import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { DbExecutor } from "../../db/contracts.ts";
import { withTransaction, withTransacaoLeitura } from "../../db/postgres.ts";
import { jsonNoStore } from "../../http/api-response.ts";
import { registrarFalhaDeServico } from "../../http/erros-do-servidor.ts";
import { limitarPublico } from "../../http/limite-publico.ts";
import { ipDaRequisicao } from "../../acessos/http.ts";
import { isIdentityServiceError } from "../../identidade/services/index.ts";
import { codigoDaPropostaNoPedido, empresaDaPropostaParaEscrita, empresaDaPropostaPublica } from "./empresa-publica.ts";
import { corpoJson, fechamentoNegociadoLigado, respostaDesligada, respostaErroProposta } from "./http.ts";
import type { ContextoPublico } from "./servico-publico.ts";

/**
 * Apoio das duas rotas PÚBLICAS da proposta (Etapa 4). Ordem: chave desligada = 404 → limite público → corpo → empresa
 * pelo código (ausente ou vazio = recusa antes de qualquer leitura, R3-1) → serviço. Token só no corpo, nunca na URL.
 */
export async function rotaPublicaDaProposta<T>(
  request: NextRequest,
  grupo: "LEITURA" | "PEDIDO",
  modo: "LEITURA" | "ESCRITA",
  executar: (tx: DbExecutor, empresaId: string, corpo: unknown, ctx: ContextoPublico) => Promise<T>,
) {
  if (!fechamentoNegociadoLigado()) return respostaDesligada();
  const limite = await limitarPublico(request, grupo);
  if (limite) return limite;
  try {
    // `request.url`: vale para NextRequest e para o Request padrão (as suítes chamam a rota com um Request real).
    const codigo = codigoDaPropostaNoPedido(request.url);
    const corpo = await corpoJson(request);
    const ctx: ContextoPublico = {
      requestId: randomUUID(),
      // Mesma origem confiável do limitador (penúltimo X-Forwarded-For no Render, conferido); sem origem = null (P2-7).
      ip: ipDaRequisicao(request),
      userAgent: request.headers.get("user-agent")?.slice(0, 1000) ?? null,
    };
    const resultado = modo === "LEITURA"
      ? await withTransacaoLeitura(async (tx) => executar(tx, await empresaDaPropostaPublica(tx, codigo), corpo, ctx))
      // Escrita: código, situação e acesso reconferidos SOB a trava da empresa (P1-4).
      : await withTransaction(async (tx) => executar(tx, await empresaDaPropostaParaEscrita(tx, codigo), corpo, ctx));
    // 201 só na criação; repetição válida = 200 com o protocolo e `repetida` (P2-5).
    const repetida = (resultado as { repetida?: unknown } | null)?.repetida === true;
    return jsonNoStore({ ok: true, ...resultado }, { status: modo === "ESCRITA" && !repetida ? 201 : 200 });
  } catch (error) {
    if (isIdentityServiceError(error)) {
      registrarFalhaDeServico("[Kidmais Proposta Pública API]", error, error.httpStatus);
      return jsonNoStore({ ok: false, codigo: error.code, erro: error.message, detalhes: null }, { status: error.httpStatus });
    }
    return respostaErroProposta(error);
  }
}
