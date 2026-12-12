import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { lerSessao } from "@/lib/area-familia/acesso";
import {
  areaFamiliaLigada, HEADERS_AREA, indisponivelArea, lerCorpoJson, limitarTrocaDaSessao, naoEncontrada, origemPublicaValida, pepperIdentidade, responderArea,
} from "@/lib/area-familia/http";
import { CODIGO_EMPRESA_AREA, cookieDaSessao, nomeCookieArea, referenciaDaSessao, rotuloAparelho } from "@/lib/area-familia/tokens";
import { raizDaSessao, recuperarTroca, repetirSeTravaOcupada, trocarFesta, variasFestasDisponivel } from "@/lib/area-familia/varias-festas";
import { db, withTransaction } from "@/lib/db/postgres";
import { erroParaLog } from "@/lib/http/erros-do-servidor";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// chave: sorteada pela tela para esta troca e repetida se a resposta se perder (recuperarTroca). origem: a referência
// opaca da sessão que a tela mostrava (referenciaDaSessao); cookie de outra sessão (troca feita em outra aba, mesmo que
// de volta à mesma festa) recusa sem trocar. soRecuperar: só devolve uma troca já gravada, nunca grava uma nova.
const corpo = z.object({
  festa: z.string().uuid(), chave: z.string().uuid(), origem: z.string().regex(/^[A-Za-z0-9_-]{43}$/), soRecuperar: z.literal(true).optional(),
}).strict();

const TROCA_INDISPONIVEL = () => indisponivelArea("troca de festa indisponível (migration 156 ausente)", { ok: false, erro: "Esta função ainda não está disponível.", codigo: "TROCA_INDISPONIVEL" }, 503);
const FESTA_TROCADA = () => responderArea({ ok: false, erro: "Esta página mostra outra festa. Atualize a página antes de continuar.", codigo: "FESTA_TROCADA" }, 409);
const NADA_A_RECUPERAR = () => responderArea({ ok: false, erro: "Não há troca para recuperar.", codigo: "NADA_A_RECUPERAR" }, 404);
const SESSAO_ENCERRADA = () => responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);

function comCookie(empresa: string, s: { token: string; lembrar: boolean; expiraEm: Date }) {
  const resposta = NextResponse.json({ ok: true }, { headers: HEADERS_AREA });
  resposta.cookies.set(cookieDaSessao(empresa, s.token, s.lembrar, s.expiraEm));
  return resposta;
}

/**
 * Trocar de festa (156): só o contratante, para outra festa aberta do mesmo cadastro no mesmo buffet. Ordem: área ligada →
 * origem do pedido → corpo (zod estrito) → pepper → recuperação da mesma troca já gravada (mesma chave, resposta perdida;
 * recuperarTroca não grava nada, nem a marca de uso, e não conta no limite; vale também com o cookie da filha que ela
 * derrubou; `soRecuperar` para aqui) → sessão lida sem marcar uso (caiu: tenta recuperar mais uma vez, a primeira pode ter
 * confirmado entre as duas leituras) → 156 aplicada (senão 503, sem gastar a cota) → cookie que já é o da festa pedida:
 * ok sem cookie novo → cookie de outra sessão que não a da tela (troca feita em outra aba): 409 FESTA_TROCADA →
 * limite pela raiz (fora da transação) → transação da troca, que pega a trava do cadastro e confere de novo, já com as
 * travas, que a sessão segue ativa (ver trocarFesta). Se a espera curta pelas sessões estourar, a transação inteira se
 * repete (até 3 vezes). O cookie passa a ter o token da sessão nova. Nada de token em log.
 */
export const POST = rota("/b/[empresa]/minha-festa/api/trocar", async function POST(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!origemPublicaValida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const dados = corpo.safeParse(await lerCorpoJson(request));
  if (!dados.success) return responderArea({ ok: false, erro: "Dados inválidos.", codigo: "DADOS_INVALIDOS" }, 400);
  const pepper = pepperIdentidade();
  if (!pepper) return indisponivelArea("pepper da identidade ausente", { ok: false, erro: "Indisponível agora. Tente mais tarde.", codigo: "INDISPONIVEL" }, 503);
  const token = request.cookies.get(nomeCookieArea(empresa))?.value;
  try {
    if (!token) return SESSAO_ENCERRADA();
    const pedido = { token, chave: dados.data.chave, pepper };
    // Recuperar não grava nem conta no limite: devolve a troca que já foi contada quando gravou.
    const recuperada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);
    if (recuperada) return comCookie(empresa, recuperada);
    if (dados.data.soRecuperar) return NADA_A_RECUPERAR();
    const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });
    if (!sessao) {
      // A mesma troca pode ter confirmado entre a recuperação e a leitura (o cookie da filha caiu por ela).
      const confirmada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);
      return confirmada ? comCookie(empresa, confirmada) : SESSAO_ENCERRADA();
    }
    if (!(await variasFestasDisponivel(db()))) return TROCA_INDISPONIVEL();
    // O cookie já é da festa pedida (o navegador guardou o cookie da troca e perdeu o corpo): troca feita, nada a mudar.
    if (sessao.papel === "CONTRATANTE" && sessao.festaId === dados.data.festa.toLowerCase()) {
      return NextResponse.json({ ok: true }, { headers: HEADERS_AREA });
    }
    // O cookie é de outra sessão que não a da tela: outra aba trocou depois. Repetir aqui desfaria aquela troca.
    if (referenciaDaSessao(sessao.sessaoId, pepper) !== dados.data.origem) return FESTA_TROCADA();
    const limite = await limitarTrocaDaSessao(await raizDaSessao(db(), sessao.sessaoId), pepper);
    if (limite) return limite;
    const aparelho = rotuloAparelho(request.headers.get("user-agent"));
    const r = await repetirSeTravaOcupada(() => withTransaction((tx) => trocarFesta(tx, sessao, dados.data.festa, aparelho, pedido)));
    // Recusa por sessão ou por filha já ativa: pode ser a mesma troca, repetida enquanto a primeira gravava (outra aba ou
    // nova tentativa da tela). Se a troca desta chave já está gravada, devolve a dela.
    if (!r.ok && (r.motivo === "SESSAO" || r.motivo === "RECUSADO")) {
      const gravada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);
      if (gravada) return comCookie(empresa, gravada);
    }
    if (!r.ok && r.motivo === "SESSAO") return SESSAO_ENCERRADA();
    if (!r.ok && r.motivo === "INDISPONIVEL") return TROCA_INDISPONIVEL();
    if (!r.ok) return responderArea({ ok: false, erro: "Não foi possível abrir esta festa.", codigo: "FESTA_INDISPONIVEL" }, 404);
    return comCookie(empresa, r);
  } catch (error) {
    console.error("[Kidmais Área da família] falha ao trocar de festa", erroParaLog(error));
    return responderArea({ ok: false, erro: "Não foi possível trocar de festa agora. Tente novamente.", codigo: "ERRO_TROCAR" }, 503);
  }
});
