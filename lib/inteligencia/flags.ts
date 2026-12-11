import { flagLigada } from "../config/ler.ts";
import type { GrupoFlag } from "./contratos.ts";

/**
 * Feature flags do Kidmais Intelligence. Único lugar que lê as flags da IA.
 *
 * Todas falham fechadas: só o texto exato "true" liga. Ausente, vazio, "1", "TRUE" ⇒ desligado. O valor é lido pelo leitor
 * único (flagLigada de lib/config/ler.ts, convenção na ficha de lib/config/flags.ts); a regra entre as flags fica aqui.
 *
 * - INTELIGENCIA_ENABLED: chave-mestra. Desligada, nenhuma rota da IA abre sessão ou banco.
 * - AI_READ_ENABLED: novas capacidades READ e perguntas em texto livre.
 * - AI_ADMIN_ACTIONS_ENABLED: capacidades CONFIRM (Human Gate) de cadastros administrativos.
 * - AI_CONTRACT_IMPORT_ENABLED: upload, extração e importação de contratos históricos.
 * - AI_TENANT_ALLOWLIST: opcional. Lista de empresas (uuid, separadas por vírgula) liberadas para os
 *   grupos READ, ADMIN_ACTIONS e CONTRACT_IMPORT. Definida e inválida ⇒ nenhuma empresa liberada.
 *
 * - AI_JEV_ENABLED: classificador auxiliar (JEV). Só sugere rota; desligado, o roteamento segue normal.
 *
 * `atencao_hoje` (grupo FUNDACAO) continua dependendo só de INTELIGENCIA_ENABLED, como na V1.
 */
export type Ambiente = Readonly<Record<string, string | undefined>>;

const VARIAVEL = {
  READ: "AI_READ_ENABLED",
  ADMIN_ACTIONS: "AI_ADMIN_ACTIONS_ENABLED",
  CONTRACT_IMPORT: "AI_CONTRACT_IMPORT_ENABLED",
} as const satisfies Readonly<Record<Exclude<GrupoFlag, "FUNDACAO">, string>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function inteligenciaAtiva(env: Ambiente) {
  return flagLigada("INTELIGENCIA_ENABLED", env);
}

/** Checagem global, antes de sessão e banco. */
export function grupoAtivo(env: Ambiente, grupo: GrupoFlag) {
  if (!inteligenciaAtiva(env)) return false;
  if (grupo === "FUNDACAO") return true;
  return flagLigada(VARIAVEL[grupo], env);
}

/**
 * Checagem por empresa, depois do Tenant Context. Sem allowlist, vale a flag global.
 * Com allowlist, só as empresas listadas; qualquer entrada inválida invalida a lista inteira.
 */
export function grupoAtivoParaEmpresa(env: Ambiente, grupo: GrupoFlag, empresaId: string) {
  if (!grupoAtivo(env, grupo)) return false;
  if (grupo === "FUNDACAO") return true;
  const bruto = env.AI_TENANT_ALLOWLIST;
  if (bruto === undefined || bruto.trim() === "") return true;
  const lista = bruto.split(",").map((valor) => valor.trim().toLowerCase());
  if (lista.some((valor) => !UUID.test(valor))) return false;
  return lista.includes(empresaId.toLowerCase());
}

/** Documento real só vai a provedor externo com autorização explícita do ambiente (Human Gate operacional). */
export function envioDocumentoExternoAutorizado(env: Ambiente) {
  return flagLigada("AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED", env);
}

/** Classificador auxiliar (JEV): só com a chave-mestra ligada. Fail-safe: desligado não muda nada. */
export function jevAtivo(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_JEV_ENABLED", env);
}

/**
 * JEV V1 pode consultar um modelo ECONOMY quando as regras não têm confiança (AI_JEV_MODEL_ENABLED). Exige o JEV
 * ligado. Mesmo ligado, sem provedor, orçamento aplicável ou pricing, o JEV segue só com regras (fail-closed).
 */
export function jevModeloAtivo(env: Ambiente) {
  return jevAtivo(env) && flagLigada("AI_JEV_MODEL_ENABLED", env);
}

/**
 * Orquestradora (Demerzel) no lugar do roteamento direto da conversa (AI_DEMERZEL_ENABLED). Exige a chave-mestra e
 * AI_READ_ENABLED (a conversa já exige). Desligada, a conversa segue o caminho da Foundation, sem mudança.
 */
export function demerzelAtivo(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_DEMERZEL_ENABLED", env);
}

/**
 * Copiloto pode pedir a um modelo uma explicação dos dados já lidos (AI_COPILOTO_MODEL_ENABLED). O modelo só vê o
 * contexto minimizado do Context Builder e a saída é validada contra os dados; sem a flag, sem provedor ou sem
 * orçamento aplicável, o Copiloto responde só com os dados e a próxima ação sugerida.
 */
export function copilotoModeloAtivo(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_COPILOTO_MODEL_ENABLED", env);
}

/**
 * Camadas de skill da EMPRESA e do ESTABELECIMENTO (AI_SKILLS_EMPRESA_ENABLED) sobre a base da plataforma. Desligada:
 * só a plataforma (a Policy nega as outras camadas). Ligada: ainda respeita a allowlist por empresa do grupo READ e,
 * para a camada da unidade, exige unidade COMPROVADA no Tenant Context.
 */
export function skillsEmpresaAtivas(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_SKILLS_EMPRESA_ENABLED", env);
}

/**
 * IA operacional (AI_OPERACIONAL_ENABLED): coordenação de rascunhos (consultar/corrigir/retomar sem perder o rascunho),
 * contexto operacional da festa e cálculo de consumo, preparação da contratação e proposta de parâmetro de consumo.
 * Exige a chave-mestra. Desligada, a conversa segue exatamente como antes (rollback por flag, sem apagar dados).
 */
export function operacionalAtivo(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_OPERACIONAL_ENABLED", env);
}

/**
 * Copiloto como suporte (AI_COPILOTO_AJUDA_ENABLED): dúvidas de USO do sistema ("como faço", "onde fica", "como
 * funciona") respondidas a partir dos artigos APROVADOS da ajuda (`conhecimento/`), com a fonte. Exige a chave-mestra.
 * Desligada, a consulta `consultar_ajuda` sai do catálogo e o gateway a recusa: a conversa segue como antes.
 */
export function ajudaCopilotoAtiva(env: Ambiente) {
  return inteligenciaAtiva(env) && flagLigada("AI_COPILOTO_AJUDA_ENABLED", env);
}

/**
 * Ajuda pelo índice (AI_COPILOTO_AJUDA_INDICE_ENABLED, F1c): quando a busca por palavras não responde, o modelo indica
 * seções pelo índice de títulos e a seleção de sempre confirma sobre o texto. Exige a ajuda do Copiloto ligada.
 * Desligada, a dúvida sem resposta segue para o suporte, exatamente como antes.
 */
export function ajudaIndiceAtiva(env: Ambiente) {
  return ajudaCopilotoAtiva(env) && flagLigada("AI_COPILOTO_AJUDA_INDICE_ENABLED", env);
}

/** Serviços web de STAGING que podem dispensar a cota de importação (lista fechada no código; plano rev. 2, R2-2). */
export const SERVICOS_DISPENSA_COTA_IMPORTACAO: readonly string[] = Object.freeze(["srv-daif418ae00c73e8k2gg"]);

/**
 * A cota de leitura de documentos (L2, migration 118) é obrigatória por padrão: sem as tabelas, a leitura é recusada com
 * COTA_INDISPONIVEL antes de qualquer trabalho caro. A única dispensa é IMPORTACAO_COTA_DISPENSADA com valor IGUAL ao
 * RENDER_SERVICE_ID (que o Render injeta), num serviço da lista de staging acima e com RENDER=true. Copiada para outro serviço,
 * não vale. NODE_ENV não é consultado. A dispensa só cobre a AUSÊNCIA das tabelas: com a 118 presente, a cota vale sempre.
 */
export function cotaImportacaoDispensada(env: Ambiente) {
  const servico = env.RENDER_SERVICE_ID?.trim();
  return env.RENDER === "true" && !!servico && env.IMPORTACAO_COTA_DISPENSADA === servico && SERVICOS_DISPENSA_COTA_IMPORTACAO.includes(servico);
}

/**
 * R-5 (textos legais): o texto publicado afirma que assistente administrativo, operacional e Demerzel estão fora da
 * contratação. A conferência pré-publicação (scripts/conferir-publicacao-textos-legais.mjs) pergunta aqui, para que só
 * este arquivo leia as flags da IA. Textos 2026-12-10 (A3 do plano A): a importação de contratos por IA passou a ser
 * descrita nos textos e saiu desta lista; ela tem conferência própria (importacaoContratosAtiva).
 */
export function capacidadeForaDaContratacaoAtiva(env: Ambiente) {
  return grupoAtivo(env, "READ") || grupoAtivo(env, "ADMIN_ACTIONS")
    || operacionalAtivo(env) || demerzelAtivo(env);
}

/**
 * Textos 2026-12-10 (A3): a importação de contratos por IA está ligada no ambiente (chave-mestra e grupo
 * CONTRACT_IMPORT). Conservador: não olha a AI_TENANT_ALLOWLIST; ligada para qualquer empresa já exige a conferência.
 */
export function importacaoContratosAtiva(env: Ambiente) {
  return grupoAtivo(env, "CONTRACT_IMPORT");
}
