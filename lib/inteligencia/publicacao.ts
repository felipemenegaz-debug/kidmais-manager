import type { Workload } from "./contratos.ts";
import { envioDocumentoExternoAutorizado, importacaoContratosAtiva, type Ambiente } from "./flags.ts";
import { orcamentoDoAmbiente } from "./modelos/orcamento.ts";
import { ordemProvedores, politicaDoAmbiente } from "./modelos/roteador.ts";
import { baseDaTranscricaoOpenAI, provedorDeTranscricao } from "./modelos/transcricao.ts";

/**
 * Estado da IA do atendimento pelo WhatsApp para a conferência pré-publicação dos textos legais (D-OF-1). O Core não
 * importa a IA: o script de conferência calcula isto e entrega só booleanos (nenhum valor do ambiente sai daqui).
 *
 * - provedorOpenAi: todo workload do atendimento (Wall-e e fase B) só pode chamar a OpenAI, a única descrita nos textos.
 *   Fallback ligado inclui o DeepSeek e reprova.
 * - tetoEmpresa / tetoCapacidade: AI_BUDGET_JSON válido com um limite MENSAL positivo (custoMensal ou tokensMensal) em
 *   `porEmpresa` e em `porCapacidade.whatsapp_atendimento` (a capacidade usada pelo atendimento). Os Termos prometem
 *   "um teto mensal de processamento" (Astra r3, P2-3): limite só diário não basta.
 */
export const WORKLOADS_WHATSAPP_ATENDIMENTO: readonly Workload[] = ["INTERPRETAR_CONVERSA", "FAQ"];
export const CAPACIDADE_WHATSAPP_ATENDIMENTO = "whatsapp_atendimento";

type Limites = { custoDiario?: number; custoMensal?: number; tokensDiario?: number; tokensMensal?: number } | undefined;
const temLimiteMensal = (l: Limites) => !!l && [l.custoMensal, l.tokensMensal].some((v) => v !== undefined && v > 0);

export function estadoWhatsappIaParaPublicacao(env: Ambiente) {
  const politica = politicaDoAmbiente(env);
  const provedorOpenAi = WORKLOADS_WHATSAPP_ATENDIMENTO.every((w) => {
    const ordem = ordemProvedores(politica, w);
    return ordem.length > 0 && ordem.every((id) => id === "OPENAI");
  });
  const orcamento = orcamentoDoAmbiente(env);
  const valido = typeof orcamento !== "string";
  return {
    provedorOpenAi,
    tetoEmpresa: valido && temLimiteMensal(orcamento.porEmpresa),
    tetoCapacidade: valido && temLimiteMensal(orcamento.porCapacidade?.[CAPACIDADE_WHATSAPP_ATENDIMENTO]),
  };
}

/** Origem oficial da API da OpenAI (a mesma da base padrão do runtime, https://api.openai.com/v1). */
export const ORIGEM_OFICIAL_OPENAI = "https://api.openai.com";

/**
 * Textos legais 2026-12-02: a transcrição das mensagens de voz do atendimento (WHATSAPP_ATENDIMENTO_AUDIO) usa o
 * provedor de AI_TRANSCRIPTION_PROVIDER (ausente = OPENAI). Os textos só nomeiam a OpenAI; outro provedor reprova.
 * Textos r2 (Astra r1, P1): o adaptador OPENAI envia o áudio inteiro para a base de AI_OPENAI_BASE_URL, e o runtime
 * aceita qualquer origem HTTPS. `origemOficial` lê a base pela mesma função do transcritor e só aprova a origem
 * oficial da API (esquema https, host api.openai.com, porta padrão, sem usuário ou senha na URL). Base inválida ou
 * sem HTTPS (o runtime não transcreve) também reprova: a conferência não aprova configuração que não entende.
 */
export function estadoTranscricaoParaPublicacao(env: Ambiente) {
  const base = baseDaTranscricaoOpenAI(env);
  let origemOficial = false;
  if (base !== null) {
    const url = new URL(base);
    origemOficial = url.origin === ORIGEM_OFICIAL_OPENAI && url.username === "" && url.password === "";
  }
  return { provedorOpenAi: provedorDeTranscricao(env) === "OPENAI", origemOficial };
}

/**
 * Textos legais 2026-12-10 (A3 do plano A): a importação de contratos e a leitura do modelo de contrato usam o workload
 * EXTRACAO_CONTRATO, sem filtros: do contrato importado em PDF vai o texto nativo (até 60 mil caracteres), da imagem vai a
 * imagem inteira; na leitura do modelo de contrato e da tabela de preços (configuração) vai o PDF inteiro. Os textos só
 * nomeiam a OpenAI.
 * - ligada: grupo CONTRACT_IMPORT ligado (flags.ts).
 * - envioExterno: AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED (sem ele, nenhum documento sai).
 * - provedorOpenAi: a ordem de provedores do workload só tem a OpenAI (fallback com outro provedor reprova).
 * - origemOficial: o adaptador OPENAI usa AI_OPENAI_BASE_URL, a mesma base lida pela transcrição; só a origem oficial aprova.
 */
export function estadoImportacaoParaPublicacao(env: Ambiente) {
  const ordem = ordemProvedores(politicaDoAmbiente(env), "EXTRACAO_CONTRATO");
  return {
    ligada: importacaoContratosAtiva(env),
    envioExterno: envioDocumentoExternoAutorizado(env),
    provedorOpenAi: ordem.length > 0 && ordem.every((id) => id === "OPENAI"),
    origemOficial: estadoTranscricaoParaPublicacao(env).origemOficial,
  };
}
