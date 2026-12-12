import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { lerSessao, sair, sairDeTodos } from "@/lib/area-familia/acesso";
import { areaFamiliaLigada, HEADERS_AREA, lerCorpoJson, naoEncontrada, origemPublicaValida, responderArea } from "@/lib/area-familia/http";
import { CODIGO_EMPRESA_AREA, cookieApagado, nomeCookieArea } from "@/lib/area-familia/tokens";
import { cadastroDaSessao, repetirSeTravaOcupada, sairDesteAparelho, sairDeTodosDoCadastro } from "@/lib/area-familia/varias-festas";
import { db, withTransaction } from "@/lib/db/postgres";
import { erroParaLog } from "@/lib/http/erros-do-servidor";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const corpo = z.object({ todos: z.boolean().default(false) }).strict();

/**
 * Sair deste aparelho, ou de todos os aparelhos desta pessoa. Sempre apaga o cookie. A sessão do cookie é autenticada
 * primeiro (ativa e no prazo), fora da transação. Com a 156, o contratante sai pelo cadastro autenticado, na trava do
 * cadastro (a mesma da troca de festa): "deste aparelho" derruba a raiz do aparelho e, com ela, a filha que uma troca
 * tenha acabado de criar; "de todos" derruba o cadastro inteiro no buffet. Se a espera curta pelas sessões estourar, a
 * transação inteira se repete (até 3 vezes).
 */
export const POST = rota("/b/[empresa]/minha-festa/api/sair", async function POST(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!origemPublicaValida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const dados = corpo.safeParse(await lerCorpoJson(request));
  if (!dados.success) return responderArea({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, 400);
  try {
    const token = request.cookies.get(nomeCookieArea(empresa))?.value;
    const sessao = await lerSessao(db(), empresa, token);
    if (sessao) {
      const cadastro = await cadastroDaSessao(db(), sessao);
      await repetirSeTravaOcupada(() => withTransaction(async (tx) => {
        if (cadastro && dados.data.todos) await sairDeTodosDoCadastro(tx, sessao, cadastro);
        else if (cadastro) await sairDesteAparelho(tx, sessao, cadastro);
        else if (dados.data.todos) await sairDeTodos(tx, sessao);
        else await sair(tx, sessao);
      }));
    }
    const resposta = NextResponse.json({ ok: true }, { headers: HEADERS_AREA });
    resposta.cookies.set(cookieApagado(empresa));
    return resposta;
  } catch (error) {
    console.error("[Kidmais Área da família] falha ao sair", erroParaLog(error));
    return responderArea({ ok: false, erro: "Não foi possível sair agora. Tente novamente.", codigo: "ERRO_SAIR" }, 503);
  }
});
