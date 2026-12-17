import type { NextRequest } from "next/server";
import { lerSessao } from "@/lib/area-familia/acesso";
import { agirComSessao, type AcaoFamilia } from "@/lib/area-familia/acoes";
import { corpoAcaoFamilia, MENSAGENS_ACAO } from "@/lib/area-familia/acoes-http";
import {
  areaFamiliaLigada, indisponivelArea, lerCorpoJson, limitarAcaoDaSessao, naoEncontrada, origemPublicaValida, pepperIdentidade, responderArea,
  segredoLinkEmUso,
} from "@/lib/area-familia/http";
import { raizDaSessao } from "@/lib/area-familia/varias-festas";
import { CODIGO_EMPRESA_AREA, nomeCookieArea } from "@/lib/area-familia/tokens";
import { db, withTransaction } from "@/lib/db/postgres";
import { registrar } from "@/lib/log/registro";
import { hojeBrasilia } from "@/lib/financeiro/calculos";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSAO_ENCERRADA = () => responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);

/**
 * Ações da família (F3, 125): "Já paguei", "Feito" numa pendência, convidar / novo link / remover o segundo responsável.
 * Ordem: área ligada → origem → corpo (zod estrito) → pepper → sessão (lida sem marcar uso) → festa da tela diferente da
 * da sessão: 409 FESTA_TROCADA, sem gastar a cota → limite por sessão (fora da transação) →
 * transação que trava a festa, relê e prende a MESMA sessão (agirComSessao) e executa. Sem a 125: 503, nada gravado. Nada de CPF, telefone ou token em log.
 */
export const POST = rota("/b/[empresa]/minha-festa/api/acao", async function POST(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!origemPublicaValida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const dados = corpoAcaoFamilia.safeParse(await lerCorpoJson(request));
  if (!dados.success) return responderArea({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, 400);
  const pepper = pepperIdentidade();
  if (!pepper) return indisponivelArea("pepper da identidade ausente", { ok: false, erro: "Indisponível agora. Tente mais tarde.", codigo: "INDISPONIVEL" }, 503);
  const token = request.cookies.get(nomeCookieArea(empresa))?.value;
  try {
    const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });
    if (!sessao || !token) return SESSAO_ENCERRADA();
    const { festa, ...acao } = dados.data;
    // A tela mostra outra festa (troca feita em outra aba): recusa antes da cota; a transação confere de novo, presa.
    if (festa.toLowerCase() !== sessao.festaId) {
      const [erro, status] = MENSAGENS_ACAO.FESTA_TROCADA;
      return responderArea({ ok: false, erro, codigo: "FESTA_TROCADA" }, status);
    }
    const limite = await limitarAcaoDaSessao(await raizDaSessao(db(), sessao.sessaoId), pepper);
    if (limite) return limite;
    const r = await withTransaction((tx) => agirComSessao(tx, empresa, token, sessao, festa, acao as AcaoFamilia, { pepper, hoje: hojeBrasilia(), segredoLink: segredoLinkEmUso() }));
    if (r === "SESSAO") return SESSAO_ENCERRADA();
    if (r === "INDISPONIVEL") return indisponivelArea("ações da família indisponíveis - migration 125 ausente", { ok: false, erro: "Esta função ainda não está disponível.", codigo: "ACOES_INDISPONIVEIS" }, 503);
    if (!r.ok) {
      const [erro, status] = MENSAGENS_ACAO[r.motivo];
      return responderArea({ ok: false, erro, codigo: r.motivo }, status);
    }
    return responderArea(r);
  } catch (error) {
    registrar("[Kidmais Área da família]", "falha na ação", { erro: error }, "erro");
    return responderArea({ ok: false, erro: "Não foi possível concluir agora. Tente novamente.", codigo: "ERRO_ACAO" }, 503);
  }
});
