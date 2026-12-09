import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { lerSessao } from "@/lib/area-familia/acesso";
import {
  areaFamiliaLigada, HEADERS_AREA, lerCorpoJson, limitarTrocaDaSessao, naoEncontrada, origemPublicaValida, pepperIdentidade, responderArea,
} from "@/lib/area-familia/http";
import { CODIGO_EMPRESA_AREA, cookieDaSessao, nomeCookieArea, rotuloAparelho } from "@/lib/area-familia/tokens";
import { raizDaSessao, repetirTrocaSeTravada, travarTrocaDaRaiz, trocarFesta, variasFestasDisponivel } from "@/lib/area-familia/varias-festas";
import { db, withTransaction } from "@/lib/db/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const corpo = z.object({ festa: z.string().uuid() }).strict();

const TROCA_INDISPONIVEL = () => responderArea({ ok: false, erro: "Esta função ainda não está disponível.", codigo: "TROCA_INDISPONIVEL" }, 503);
const SESSAO_ENCERRADA = () => responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);

/**
 * Trocar de festa (156): só o contratante, para outra festa aberta do mesmo cadastro no mesmo buffet. Ordem: área ligada →
 * origem → corpo (zod estrito) → pepper → sessão → 156 aplicada (senão 503, sem gastar a cota) → limite pela raiz (fora
 * da transação) → transação que entra na fila da raiz (travarTrocaDaRaiz), relê e prende a MESMA sessão (lerSessao com
 * travar) e troca. A troca espera pouco por trava (ver travarTrocaDaRaiz): se desistir, a transação inteira se repete com a
 * sessão relida (até 3 vezes). O cookie passa a ter o token da sessão nova. Nada de token em log.
 */
export async function POST(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!origemPublicaValida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const dados = corpo.safeParse(await lerCorpoJson(request));
  if (!dados.success) return responderArea({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, 400);
  const pepper = pepperIdentidade();
  if (!pepper) return responderArea({ ok: false, erro: "Indisponível agora. Tente mais tarde.", codigo: "INDISPONIVEL" }, 503);
  const token = request.cookies.get(nomeCookieArea(empresa))?.value;
  try {
    const sessao = await lerSessao(db(), empresa, token);
    if (!sessao || !token) return SESSAO_ENCERRADA();
    if (!(await variasFestasDisponivel(db()))) return TROCA_INDISPONIVEL();
    const limite = await limitarTrocaDaSessao(await raizDaSessao(db(), sessao.sessaoId), pepper);
    if (limite) return limite;
    const r = await repetirTrocaSeTravada(() => withTransaction(async (tx) => {
      await travarTrocaDaRaiz(tx, sessao.sessaoId);
      const presa = await lerSessao(tx, empresa, token, { travar: true });
      if (!presa || presa.sessaoId !== sessao.sessaoId) return "SESSAO" as const;
      return trocarFesta(tx, presa, dados.data.festa, rotuloAparelho(request.headers.get("user-agent")));
    }));
    if (r === "SESSAO") return SESSAO_ENCERRADA();
    if (!r.ok && r.motivo === "INDISPONIVEL") return TROCA_INDISPONIVEL();
    if (!r.ok) return responderArea({ ok: false, erro: "Não foi possível abrir esta festa.", codigo: "FESTA_INDISPONIVEL" }, 404);
    const resposta = NextResponse.json({ ok: true }, { headers: HEADERS_AREA });
    resposta.cookies.set(cookieDaSessao(empresa, r.token, r.lembrar, r.expiraEm));
    return resposta;
  } catch (error) {
    console.error("[Kidmais Área da família] falha ao trocar de festa", error instanceof Error ? error.name : "erro");
    return responderArea({ ok: false, erro: "Não foi possível trocar de festa agora. Tente novamente.", codigo: "ERRO_TROCAR" }, 503);
  }
}
