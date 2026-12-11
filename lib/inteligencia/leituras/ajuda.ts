import { z } from "zod";
import type { RespostaLeitura } from "../contratos.ts";
import type { ContextoFerramenta, Ferramenta, TrechoAjuda } from "../ferramentas.ts";
import { PAPEIS_ADMIN, ausencia, fato, montarResposta } from "./comum.ts";

/**
 * `consultar_ajuda` (Copiloto como suporte, F1): dúvidas de USO do sistema — "como faço uma pré-reserva?", "como
 * funciona a tela X?", "onde configuro Y?". Responde só com trechos dos artigos APROVADOS da ajuda e aponta o artigo.
 *
 * - Não lê dado de negócio nem de empresa; mesmo assim passa pelo caminho único do gateway (flag, Policy, tenant).
 * - A consulta é o TEXTO DO USUÁRIO, posto pelo servidor: o modelo escolhe a consulta, nunca o parâmetro.
 * - Sem trecho suficiente (ou corpus indisponível): ausência + encaminhamento ao suporte. Nunca resposta genérica.
 * - Cada seção sai INTEIRA ou não sai: seção maior que o limite vira um aviso que aponta o artigo (nunca texto cortado).
 */
export const FONTE_AJUDA = "kidmais.ajuda";
export const LIMITE_CONSULTA_AJUDA = 300;
/** Maior seção mostrada na conversa. Hoje a maior seção aprovada tem cerca de 1.250 caracteres. */
export const LIMITE_SECAO_AJUDA = 1400;
const LIMITE_SECOES = 3;
const SECAO_LONGA = "Esta parte da ajuda é longa demais para mostrar aqui. Ela está completa no artigo: abra pelo link abaixo.";

const parametros = z.object({ consulta: z.string().trim().min(1).max(LIMITE_CONSULTA_AJUDA) }).strict();

function nomeDoTrecho(t: TrechoAjuda) {
  return t.tituloSecao && t.tituloSecao !== t.titulo ? `${t.titulo} › ${t.tituloSecao}` : t.titulo;
}

/** "Artigo › Seção:" na primeira linha e a seção inteira nas seguintes (ou o aviso de seção longa). */
function textoDaSecao(t: TrechoAjuda) {
  const texto = t.texto.trim();
  return `${nomeDoTrecho(t)}:\n${texto.length > LIMITE_SECAO_AJUDA ? SECAO_LONGA : texto}`;
}

/** Detalhe do item de uma seção longa: o texto dela não foi mostrado nem conferido na conversa, só o link. */
export const DETALHE_SECAO_LONGA = "Artigo longo: abrir completo na Ajuda";
type ItemAjuda = RespostaLeitura["itens"][number];

type Referencia = Pick<ContextoFerramenta, "hoje" | "geradoEm">;

/** "Não sei": nada inventado, e o caminho até uma pessoa (canais e código de suporte ficam na Central de Ajuda). */
/**
 * `naoConferidos`: itens de seções longas oferecidas (o texto delas não cabe na conversa, então ninguém conferiu se
 * respondem). O link delas fica, dito como tal; o texto continua sendo "não encontrei".
 */
export function respostaSemAjuda(contexto: Referencia, rotaSuporte: string | null, naoConferidos: readonly ItemAjuda[] = []): RespostaLeitura {
  const longos = naoConferidos.filter((i) => i.detalhe === DETALHE_SECAO_LONGA);
  return montarResposta("consultar_ajuda", contexto as ContextoFerramenta, {
    estado: "sem_dados",
    resumo: `Não encontrei isso na ajuda do sistema e prefiro não responder sem ter certeza. Fale com o suporte: na Ajuda estão os canais de atendimento e o seu código de suporte.${longos.length ? " Há também um artigo longo que não consegui conferir aqui: o link está abaixo." : ""}`,
    fatos: [ausencia("Nenhum artigo aprovado da ajuda responde a esta pergunta.", FONTE_AJUDA)],
    itens: [...longos, ...(rotaSuporte ? [{ id: "ajuda:suporte", prioridade: "media" as const, titulo: "Falar com o suporte", detalhe: "Canais de atendimento e código de suporte", destino: rotaSuporte }] : [])],
    fontes: [FONTE_AJUDA],
  });
}

export const consultarAjuda: Ferramenta<RespostaLeitura> = {
  nome: "kidmais.ajuda.consultar",
  capacidade: "consultar_ajuda",
  classe: "READ",
  grupo: "READ",
  entrada: parametros,
  papeis: PAPEIS_ADMIN,
  descricao: "Como usar o sistema: passo a passo, onde fica e como funciona cada tela, cadastro ou regra (dúvida de uso, não dados da empresa).",
  preparar(bruto) {
    const { consulta } = parametros.parse(bruto);
    return async (_tx, _tenant, contexto) => {
      const porta = contexto.portas.ajuda ?? null;
      const trechos = porta?.buscar(consulta, contexto.hoje)?.filter((t) => t.texto.trim()).slice(0, LIMITE_SECOES) ?? null;
      if (!trechos?.length) return respostaSemAjuda(contexto, porta?.rotaSuporte ?? null);
      const artigos = new Map<string, TrechoAjuda>();
      for (const t of trechos) if (!artigos.has(t.destino)) artigos.set(t.destino, t);
      const suporte = porta?.rotaSuporte ? [{ id: "ajuda:suporte", prioridade: "baixa" as const, titulo: "Falar com o suporte", detalhe: "Canais de atendimento e código de suporte", destino: porta.rotaSuporte }] : [];
      return montarResposta("consultar_ajuda", contexto, {
        estado: "informativo",
        // Sem a escolha do modelo (sem modelo, sem orçamento, escolha inválida), a busca textual NÃO confirma que a seção
        // responde à pergunta: ela sai como sugestão, com a incerteza dita antes e o suporte sempre à mão.
        resumo: `Não tenho certeza de que isto responde à sua pergunta. Se não for isso, fale com o suporte. O mais próximo que encontrei na ajuda foi:\n\n${textoDaSecao(trechos[0])}`,
        // Um fato por seção, inteira. A Luna só escolhe qual delas responde; o texto mostrado é exatamente o do fato.
        fatos: trechos.map((t) => fato(textoDaSecao(t), FONTE_AJUDA)),
        itens: [...artigos.values()].map((t) => ({ id: `ajuda:${t.artigoId}:${t.secao}`.slice(0, 80), prioridade: "baixa" as const, titulo: nomeDoTrecho(t), detalhe: t.texto.trim().length > LIMITE_SECAO_AJUDA ? DETALHE_SECAO_LONGA : "Abrir o artigo na Ajuda", destino: t.destino })).concat(suporte),
        fontes: [FONTE_AJUDA],
      });
    };
  },
};
