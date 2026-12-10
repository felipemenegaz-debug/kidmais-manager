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
 */
export const FONTE_AJUDA = "kidmais.ajuda";
export const LIMITE_CONSULTA_AJUDA = 300;
const LIMITE_TRECHO = 1500;
const LIMITE_RESUMO = 700;

const parametros = z.object({ consulta: z.string().trim().min(1).max(LIMITE_CONSULTA_AJUDA) }).strict();

const cortar = (texto: string, max: number) => (texto.length > max ? `${texto.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : texto);

function nomeDoTrecho(t: TrechoAjuda) {
  return t.tituloSecao && t.tituloSecao !== t.titulo ? `${t.titulo} › ${t.tituloSecao}` : t.titulo;
}

type Referencia = Pick<ContextoFerramenta, "hoje" | "geradoEm">;

/** "Não sei": nada inventado, e o caminho até uma pessoa (canais e código de suporte ficam na Central de Ajuda). */
export function respostaSemAjuda(contexto: Referencia, rotaSuporte: string | null): RespostaLeitura {
  return montarResposta("consultar_ajuda", contexto as ContextoFerramenta, {
    estado: "sem_dados",
    resumo: "Não encontrei isso na ajuda do sistema e prefiro não responder sem ter certeza. Fale com o suporte: na Ajuda estão os canais de atendimento e o seu código de suporte.",
    fatos: [ausencia("Nenhum artigo aprovado da ajuda responde a esta pergunta.", FONTE_AJUDA)],
    itens: rotaSuporte ? [{ id: "ajuda:suporte", prioridade: "media", titulo: "Falar com o suporte", detalhe: "Canais de atendimento e código de suporte", destino: rotaSuporte }] : [],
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
      const trechos = porta?.buscar(consulta, contexto.hoje) ?? null;
      if (!trechos?.length) return respostaSemAjuda(contexto, porta?.rotaSuporte ?? null);
      const artigos = new Map<string, TrechoAjuda>();
      for (const t of trechos) if (!artigos.has(t.destino)) artigos.set(t.destino, t);
      const suporte = porta?.rotaSuporte ? [{ id: "ajuda:suporte", prioridade: "baixa" as const, titulo: "Falar com o suporte", detalhe: "Canais de atendimento e código de suporte", destino: porta.rotaSuporte }] : [];
      return montarResposta("consultar_ajuda", contexto, {
        estado: "informativo",
        // Sem a seleção extrativa (sem modelo, sem orçamento, seleção inválida), a busca textual NÃO confirma que o trecho
        // responde à pergunta: ele sai como sugestão, com a incerteza dita antes e o suporte sempre à mão.
        resumo: cortar(`Não tenho certeza de que isto responde à sua pergunta. Se não for isso, fale com o suporte. O mais próximo que encontrei na ajuda está em ${nomeDoTrecho(trechos[0])}:\n${trechos[0].texto}`, LIMITE_RESUMO),
        // "Artigo › Seção:" na primeira linha e o texto nas seguintes: a seleção extrativa divide o texto em unidades.
        fatos: trechos.map((t) => fato(cortar(`${nomeDoTrecho(t)}:\n${t.texto}`, LIMITE_TRECHO), FONTE_AJUDA)),
        itens: [...artigos.values()].map((t) => ({ id: `ajuda:${t.artigoId}:${t.secao}`.slice(0, 80), prioridade: "baixa" as const, titulo: nomeDoTrecho(t), detalhe: "Abrir o artigo na Ajuda", destino: t.destino })).concat(suporte),
        fontes: [FONTE_AJUDA],
      });
    };
  },
};
