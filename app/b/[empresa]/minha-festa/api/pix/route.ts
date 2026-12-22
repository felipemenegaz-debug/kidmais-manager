import type { NextRequest } from "next/server";
import { z } from "zod";
import { lerSessao } from "@/lib/area-familia/acesso";
import {
  areaFamiliaLigada, indisponivelArea, leituraPermitida, lerCorpoJson, limitarAcaoDaSessao, limitarLeituraDaSessao, naoEncontrada,
  origemPublicaValida, pepperIdentidade, responderArea,
} from "@/lib/area-familia/http";
import { raizDaSessao } from "@/lib/area-familia/varias-festas";
import { contratoDaSessao } from "@/lib/area-familia/leitura";
import { CODIGO_EMPRESA_AREA, nomeCookieArea } from "@/lib/area-familia/tokens";
import { db, withTransaction } from "@/lib/db/postgres";
import { registrar } from "@/lib/log/registro";
import { hojeBrasilia } from "@/lib/financeiro/calculos";
import { pixDaParcelaDoContrato } from "@/lib/pagamentos/pix/recebimento";
import { depsPadrao } from "@/lib/pagamentos/pix/parcela/banco";
import { modoPixDaEmpresa, travarEmpresaParaPix } from "@/lib/pagamentos/pix/parcela/conexao";
import { emitirPixDaParcela } from "@/lib/pagamentos/pix/parcela/emissao";
import { MENSAGENS_EMISSAO_FAMILIA, motivoIndisponivelDaEmissao, prepararPixDaFamilia } from "@/lib/pagamentos/pix/parcela/familia";
import { registrarEventoPixParcela } from "@/lib/pagamentos/pix/parcela/log";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pedido = z.object({ parcela: z.string().uuid() }).strict();

const MENSAGENS = {
  PIX_INDISPONIVEL: ["O Pix ainda não está disponível. Fale com o buffet.", 409],
  PIX_NAO_CONFIGURADO: ["O buffet ainda não cadastrou o Pix. Fale com o buffet.", 409],
  PARCELA_NAO_ENCONTRADA: ["Parcela não encontrada.", 404],
  PARCELA_SEM_SALDO: ["Esta parcela já está paga.", 409],
  PIX_EM_ANDAMENTO: ["Esta parcela tem um pagamento Pix em andamento. Aguarde a confirmação.", 409],
  PIX_RECEBIDO_A_CONFIRMAR: ["Recebemos seu Pix. O buffet está confirmando.", 409],
  PIX_PELA_COBRANCA: ["Toque em Pagar com Pix para gerar o código.", 409],
} as const;

const SESSAO_ENCERRADA = () => responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);

/**
 * Pix copia e cola + QR de uma parcela do contrato da SESSÃO (F2). A parcela só é achada entre as do próprio contrato
 * (consulta filtrada pelo contrato); de outro contrato, mesmo da mesma empresa, é "não encontrada". Nada é gravado.
 */
export const GET = rota("/b/[empresa]/minha-festa/api/pix", async function GET(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!leituraPermitida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const pepper = pepperIdentidade();
  if (!pepper) return indisponivelArea("pepper da identidade ausente", { ok: false, erro: "Indisponível agora. Tente mais tarde.", codigo: "INDISPONIVEL" }, 503);
  const dados = pedido.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!dados.success) return responderArea({ ok: false, erro: MENSAGENS.PARCELA_NAO_ENCONTRADA[0], codigo: "PARCELA_NAO_ENCONTRADA" }, 404);
  const token = request.cookies.get(nomeCookieArea(empresa))?.value;
  try {
    // Leitura preliminar sem marcar o uso (como no POST): quem marca é a releitura, já com a empresa travada.
    const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });
    if (!sessao) return responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);
    const limite = await limitarLeituraDaSessao(await raizDaSessao(db(), sessao.sessaoId), pepper);
    if (limite) return limite;
    const r = await withTransaction(async (tx) => {
      await travarEmpresaParaPix(tx, sessao.empresaId); // antes da sessão: ver travarEmpresaParaPix
      const atual = await lerSessao(tx, empresa, token);
      if (!atual || atual.sessaoId !== sessao.sessaoId) return null;
      const alvo = await contratoDaSessao(tx, atual);
      if (!alvo) return { ok: false as const, motivo: "PARCELA_NAO_ENCONTRADA" as const };
      // O modo é decidido sob a trava da empresa: um conectar em curso termina antes de o QR estático ser montado.
      // C2 (D-TL-1): com a conta do Asaas conectada, o QR estático com a chave não é montado; a tela pede a cobrança (POST).
      if (await modoPixDaEmpresa(tx, atual.empresaId, undefined, true) === "ASAAS") return { ok: false as const, motivo: "PIX_PELA_COBRANCA" as const };
      return pixDaParcelaDoContrato(tx, atual.empresaId, alvo.contratoId, dados.data.parcela, hojeBrasilia());
    });
    if (!r) return responderArea({ ok: false, erro: "Sua sessão terminou. Entre de novo.", codigo: "SESSAO_ENCERRADA" }, 401);
    if (!r.ok) {
      const [erro, status] = MENSAGENS[r.motivo];
      return responderArea({ ok: false, erro, codigo: r.motivo }, status);
    }
    return responderArea({
      ok: true, copiaECola: r.copiaECola, qrSvg: r.qrSvg, valorCentavos: r.valorCentavos, parcela: r.parcela,
      recebedor: { nome: r.recebedor.nome, chaveMascarada: r.recebedor.chaveMascarada },
    });
  } catch (error) {
    registrar("[Kidmais Área da família]", "falha ao montar Pix", { erro: error }, "erro");
    return responderArea({ ok: false, erro: "Não foi possível montar o Pix agora. Tente novamente.", codigo: "ERRO_PIX" }, 503);
  }
});

/**
 * C2: Pix da parcela pela cobrança do Asaas do buffet (QR e copia e cola sem a chave, D-TL-1). Mesmas guardas do GET
 * mais origem e limite de AÇÃO (a emissão chama o provedor). A transação relê a sessão, acha o contrato e confere que a
 * parcela é dele; só então, fora dela, pede a cobrança. Sem a conta conectada (modo CHAVE), responde como o GET de hoje.
 */
export const POST = rota("/b/[empresa]/minha-festa/api/pix", async function POST(request: NextRequest, contexto: { params: Promise<{ empresa: string }> }) {
  const { empresa } = await contexto.params;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) return naoEncontrada();
  if (!origemPublicaValida(request)) return responderArea({ ok: false, erro: "Origem recusada.", codigo: "ORIGEM_RECUSADA" }, 403);
  const dados = pedido.safeParse(await lerCorpoJson(request));
  if (!dados.success) return responderArea({ ok: false, erro: MENSAGENS.PARCELA_NAO_ENCONTRADA[0], codigo: "PARCELA_NAO_ENCONTRADA" }, 404);
  const pepper = pepperIdentidade();
  if (!pepper) return indisponivelArea("pepper da identidade ausente", { ok: false, erro: "Indisponível agora. Tente mais tarde.", codigo: "INDISPONIVEL" }, 503);
  const token = request.cookies.get(nomeCookieArea(empresa))?.value;
  try {
    const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });
    if (!sessao || !token) return SESSAO_ENCERRADA();
    const limite = await limitarAcaoDaSessao(await raizDaSessao(db(), sessao.sessaoId), pepper);
    if (limite) return limite;
    const preparo = await withTransaction(async (tx) => {
      await travarEmpresaParaPix(tx, sessao.empresaId); // antes da sessão: ver travarEmpresaParaPix
      const atual = await lerSessao(tx, empresa, token);
      if (!atual || atual.sessaoId !== sessao.sessaoId) return null;
      const alvo = await contratoDaSessao(tx, atual);
      if (!alvo) return { modo: "ASAAS" as const, motivo: "PARCELA_NAO_ENCONTRADA" as const };
      const p = await prepararPixDaFamilia(tx, atual.empresaId, alvo.contratoId, dados.data.parcela);
      if (p.modo === "CHAVE") return { modo: "CHAVE" as const, r: await pixDaParcelaDoContrato(tx, atual.empresaId, alvo.contratoId, dados.data.parcela, hojeBrasilia()) };
      return { ...p, empresaId: atual.empresaId, contratoId: alvo.contratoId };
    });
    if (!preparo) return SESSAO_ENCERRADA();
    if (preparo.modo === "CHAVE") {
      const r = preparo.r;
      if (!r.ok) {
        const [erro, status] = MENSAGENS[r.motivo];
        return responderArea({ ok: false, erro, codigo: r.motivo }, status);
      }
      return responderArea({
        ok: true, modo: "CHAVE", copiaECola: r.copiaECola, qrSvg: r.qrSvg, valorCentavos: r.valorCentavos, parcela: r.parcela,
        recebedor: { nome: r.recebedor.nome, chaveMascarada: r.recebedor.chaveMascarada },
      });
    }
    if ("motivo" in preparo) {
      const [erro, status] = MENSAGENS.PARCELA_NAO_ENCONTRADA;
      return responderArea({ ok: false, erro, codigo: "PARCELA_NAO_ENCONTRADA" }, status);
    }
    // A emissão espera travas e a rede: o acesso (mesma sessão, mesmo contrato) é relido dentro das transações dela.
    const acesso = async (tx: Parameters<typeof lerSessao>[0]) => {
      const agora = await lerSessao(tx, empresa, token, { marcarUso: false });
      return agora?.sessaoId === sessao.sessaoId && (await contratoDaSessao(tx, agora))?.contratoId === preparo.contratoId;
    };
    const e = await emitirPixDaParcela(depsPadrao({ log: registrarEventoPixParcela }), preparo.empresaId, preparo.parcelaId, acesso);
    if (!e.ok) {
      if (e.motivo === "ACESSO_ENCERRADO") return SESSAO_ENCERRADA();
      const [erro, status] = MENSAGENS_EMISSAO_FAMILIA[e.motivo];
      const codigo = e.motivo === "PIX_EM_CONFERENCIA" ? "PIX_RECEBIDO_A_CONFIRMAR" : e.motivo;
      const indisponivel = motivoIndisponivelDaEmissao(e.motivo);
      if (indisponivel) return indisponivelArea(indisponivel, { ok: false, erro, codigo }, status);
      return responderArea({ ok: false, erro, codigo }, status);
    }
    // Sem recebedor nem chave: a família paga pelo QR ou pelo copia e cola da cobrança.
    return responderArea({
      ok: true, modo: "ASAAS", copiaECola: e.copiaECola, qrSvg: e.qrSvg, valorCentavos: e.valorCentavos,
      parcela: { numero: e.parcela.numero, vencimento: e.vencimento },
    });
  } catch (error) {
    registrar("[Kidmais Área da família]", "falha ao gerar Pix da cobrança", { erro: error }, "erro");
    return responderArea({ ok: false, erro: "Não foi possível montar o Pix agora. Tente novamente.", codigo: "ERRO_PIX" }, 503);
  }
});
