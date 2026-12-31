/**
 * Registro das flags de ambiente (fatia 3a da análise de arquitetura de 09/12/2026, seção 1.2).
 *
 * Flag = variável de ambiente que liga, desliga ou escolhe um modo. Segredo, URL, identificador e número de ajuste NÃO
 * entram aqui: ficam em "variaveis" de lib/arquitetura/flags-linha-de-base.json.
 *
 * Só dados e tipos: este arquivo não lê o ambiente e não importa nada. O valor é lido pelo leitor único
 * (lib/config/ler.ts: flagLigada e modoDaFlag), que interpreta pelo campo `leitura` da ficha; o módulo dono continua
 * dono da regra (dependência entre flags, combinação com outra variável) e chama o leitor. Flag ainda não migrada é
 * lida direto pelo dono, do mesmo jeito que `leitura` descreve, e fica na lista "flagsLidasDireto" da linha de base
 * (lib/arquitetura/flags-linha-de-base.json), que só diminui. Na subida, instrumentation.ts confere os valores
 * definidos contra `leitura` e só avisa no log (nome e motivo, nunca o valor).
 *
 * O teste lib/arquitetura/flags.test.ts confere que:
 *   - toda variável lida com sufixo de flag (_ENABLED, _DISABLED, _ATIVO/A(S), _MODO...) tem entrada aqui;
 *   - cada entrada é lida por alguém, não se repete, tem revisarEm ISO válido e dono = módulo de lib/ que a lê;
 *   - liberacao-gradual e a-remover têm revisarEm em até 90 dias (revisão vencida só gera aviso);
 *   - flag fora de "flagsLidasDireto" só é lida pelo leitor único (flag nova já nasce nele).
 *
 * `leitura` descreve exatamente o código de hoje, inclusive o que parece estranho (sem trim, maiúsculas, vazio):
 *   - liga(valor): só `valor` liga, outro valor desliga; `trim` e `caixa` dizem a normalização antes de comparar;
 *     ligaOuErro(valor): igual, mas o dono trata valor fora de `valor`/`desligado` como erro ou configuração inválida;
 *   - invertida(desliga): ligada por padrão; só `desliga` desliga;
 *   - modo(valores, padrao): um de `valores`; ausente ou valor desconhecido = `padrao` (null = sem modo);
 *     modoOuErro(valores, padrao): igual, mas valor desconhecido é erro ou configuração inválida no dono;
 *   - propria(motivo): comparada com outra variável ou com uma expressão (não com um texto fixo). Não passa pelo leitor
 *     único nem pela conferência da subida. Comparação com um texto fixo, mesmo guardado numa constante do dono, é
 *     liga(texto): a conferência acusa grafia errada; as condições extras (outra variável, ambiente) ficam no dono.
 *   `vazio: "outro"` = o dono trata "" como valor (inválido), não como ausente; o padrão é tratar "" como ausente.
 * Convenção sem "(com trim)" ou "(trim, minúsculas)" = comparação exata, sem trim, diferenciando maiúsculas.
 *
 * Este registro não afirma o valor em nenhum ambiente: "conferir valor no Render" marca as que dependem disso.
 * Para acrescentar uma flag: uma entrada aqui com nome, tipo, dono, convencao (inclusive o padrão quando ausente),
 * leitura e revisarEm, e leia pelo leitor único; se o nome estava em "variaveis" da linha de base, rode
 * lib/arquitetura/flags-gerar.ts --gravar.
 */

export type TipoFlag = "trava-de-seguranca" | "liberacao-gradual" | "permanente" | "desenvolvimento" | "a-remover";

/** Normalização de maiúsculas antes de comparar. */
export type CaixaFlag = "exata" | "minusculas" | "maiusculas";
/** Como o dono trata "" (ou só espaços, quando há trim): como ausente ou como um valor qualquer. */
export type VazioFlag = "ausente" | "outro";

export type LeituraLiga = {
  readonly forma: "liga";
  readonly valor: string;
  /** Grafia reconhecida de desligado (a conferência da subida aceita `valor` e `desligado`). */
  readonly desligado: string;
  readonly trim: boolean;
  readonly caixa: CaixaFlag;
  readonly outroValor: "desliga" | "erro";
  readonly vazio: VazioFlag;
};
export type LeituraInvertida = {
  readonly forma: "invertida";
  readonly desliga: string;
  /** Grafia reconhecida de ligado (além de ausente). */
  readonly ligado: string;
  readonly trim: boolean;
  readonly caixa: CaixaFlag;
};
export type LeituraModo = {
  readonly forma: "modo";
  readonly valores: readonly string[];
  /** Ausente = este modo; null = sem modo (o dono desliga ou recusa). */
  readonly padrao: string | null;
  readonly trim: boolean;
  readonly caixa: CaixaFlag;
  readonly outroValor: "padrao" | "erro";
  readonly vazio: VazioFlag;
};
export type LeituraPropria = { readonly forma: "propria"; readonly motivo: string };
export type LeituraFlag = LeituraLiga | LeituraInvertida | LeituraModo | LeituraPropria;

export type Flag = {
  readonly nome: string;
  readonly tipo: TipoFlag;
  /** Módulo de lib/ (pasta de primeiro nível) que lê a flag. */
  readonly dono: string;
  /** Como o valor é interpretado, inclusive o padrão quando ausente (texto para gente). */
  readonly convencao: string;
  /** A mesma interpretação, estruturada (usada pelo leitor único e pela conferência da subida). */
  readonly leitura: LeituraFlag;
  /** Data ISO (AAAA-MM-DD) da próxima revisão. */
  readonly revisarEm: string;
  readonly nota?: string;
};

type Normalizacao = { readonly trim?: boolean; readonly caixa?: CaixaFlag };
const DESLIGADO_DE: Readonly<Record<string, string>> = { true: "false", on: "off", "1": "0", ligado: "desligado" };
const LIGADO_DE: Readonly<Record<string, string>> = { false: "true", desligada: "ligada", desativada: "ativada" };

type Vazio = { readonly vazio?: VazioFlag };

/** Só `valor` liga; qualquer outro valor desliga. */
function liga(valor: string, o: Normalizacao = {}): LeituraLiga & { readonly outroValor: "desliga" } {
  return { forma: "liga", valor, desligado: DESLIGADO_DE[valor] ?? "", trim: o.trim ?? false, caixa: o.caixa ?? "exata", outroValor: "desliga", vazio: "ausente" };
}
/** Só `valor` liga; o dono trata valor fora de `valor`/`desligado` como erro ou configuração inválida. */
function ligaOuErro(valor: string, o: Normalizacao & Vazio = {}): LeituraLiga & { readonly outroValor: "erro" } {
  return { ...liga(valor, o), outroValor: "erro", vazio: o.vazio ?? "ausente" };
}
function invertida(desliga: string, o: Normalizacao = {}): LeituraInvertida {
  return { forma: "invertida", desliga, ligado: LIGADO_DE[desliga] ?? "", trim: o.trim ?? false, caixa: o.caixa ?? "exata" };
}
/** Um de `valores`; ausente ou valor desconhecido = `padrao`. */
function modo(valores: readonly string[], padrao: string | null, o: Normalizacao = {}): LeituraModo & { readonly outroValor: "padrao" } {
  return { forma: "modo", valores, padrao, trim: o.trim ?? false, caixa: o.caixa ?? "exata", outroValor: "padrao", vazio: "ausente" };
}
/** Um de `valores`; ausente = `padrao`; valor desconhecido é erro ou configuração inválida no dono. */
function modoOuErro(valores: readonly string[], padrao: string | null, o: Normalizacao & Vazio = {}): LeituraModo & { readonly outroValor: "erro" } {
  return { ...modo(valores, padrao, o), outroValor: "erro", vazio: o.vazio ?? "ausente" };
}
function propria(motivo: string): LeituraPropria {
  return { forma: "propria", motivo };
}

/** Formas mais comuns: "true" exato (sem trim), "true" com trim, "on" exato e "1" exato. */
const TRUE = liga("true");
const TRUE_TRIM = liga("true", { trim: true });
const ON = liga("on");
const UM = liga("1");
const SIMULADO = modoOuErro(["simulado"], "simulado", { trim: true, caixa: "minusculas", vazio: "outro" });

const GRADUAL = "2027-03-01";
const LONGA = "2027-06-10";
const RENDER = "conferir valor no Render";

export const FLAGS = [
  // ---- Inteligência (IA) ----
  { nome: "INTELIGENCIA_ENABLED", tipo: "permanente", dono: "inteligencia", convencao: '"true" liga; ausente desliga toda a IA', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "AI_READ_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_ADMIN_ACTIONS_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_CONTRACT_IMPORT_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_COPILOTO_MODEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_COPILOTO_AJUDA_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_COPILOTO_AJUDA_INDICE_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige AI_COPILOTO_AJUDA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_DEMERZEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_JEV_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_JEV_MODEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige AI_JEV_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_OPERACIONAL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_SKILLS_EMPRESA_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "AI_FALLBACK_ENABLED", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: '"true" permite cair para outro provedor; ausente desliga (fail-closed)', leitura: TRUE, revisarEm: LONGA },
  { nome: "AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: '"true" autoriza enviar documento a provedor externo; ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "IMPORTACAO_COTA_DISPENSADA", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: "dispensa só com valor igual ao RENDER_SERVICE_ID, RENDER=true e serviço da lista de staging; ausente = cota obrigatória", leitura: propria("comparada com RENDER_SERVICE_ID, junto com RENDER e a lista de serviços de staging"), revisarEm: LONGA },
  { nome: "AI_TRANSCRIPTION_PROVIDER", tipo: "permanente", dono: "inteligencia", convencao: "modo: nome do provedor de transcrição (com trim, levado a maiúsculas); ausente = OPENAI; provedor sem adaptador = transcrição indisponível", leitura: modoOuErro(["OPENAI"], "OPENAI", { trim: true, caixa: "maiusculas", vazio: "outro" }), revisarEm: LONGA },
  { nome: "IMPORTACAO_RETENCAO_EMBUTIDA", tipo: "liberacao-gradual", dono: "importacao-contrato", convencao: '"on" liga; ausente desliga', leitura: ON, revisarEm: GRADUAL },

  // ---- Assinatura e créditos ----
  { nome: "ASAAS_AMBIENTE", tipo: "permanente", dono: "assinatura", convencao: 'modo: "sandbox" ou "producao" (com trim); ausente ou outro valor desliga a cobrança', leitura: modoOuErro(["sandbox", "producao"], null, { trim: true }), revisarEm: LONGA, nota: RENDER },
  { nome: "ASSINATURA_CAMPANHA_FUNDADOR_ATIVA", tipo: "permanente", dono: "assinatura", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: LONGA },
  { nome: "ASSINATURA_CONTINUIDADE_ATIVA", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "ASSINATURA_CPF_ATIVO", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "ASSINATURA_ESTORNO_ATIVO", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "ASSINATURA_PLANOS_ATIVOS", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga, se ASAAS_AMBIENTE válido; ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "UNIDADES_MULTIPLAS", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "CREDITOS_CATALOGO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "CREDITOS_COMPRA_ATIVA", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "CREDITOS_CONVITES_CONSUMO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "CREDITOS_ESTORNO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "CREDITOS_FRANQUIA_PLANO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "CREDITOS_WALLE_CONSUMO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },

  // ---- Financeiro, contratos e fechamentos ----
  { nome: "FINANCEIRO_ABERTURA_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "FINANCEIRO_LIQUIDACAO_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "FINANCEIRO_REVERSAO_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "PLANO_FINANCEIRO_AUTOMATICO_ENABLED", tipo: "liberacao-gradual", dono: "pagamentos", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "PIX_PARCELA_PROVEDOR_ENABLED", tipo: "liberacao-gradual", dono: "pagamentos", convencao: '"on" liga a EMISSÃO de cobrança Pix pela conta Asaas do buffet (166); ausente desliga só a emissão (webhook, conciliação e bloqueio do QR estático seguem enquanto houver cobrança aberta)', leitura: ON, revisarEm: GRADUAL },
  { nome: "CONTRACT_IMPORT_INTEGRATION_ENABLED", tipo: "liberacao-gradual", dono: "contratos", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONTRATO_RESERVA_AO_LIBERAR", tipo: "liberacao-gradual", dono: "contratos", convencao: '"on" liga; ausente desliga', leitura: ON, revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONTRATO_ACEITE_DEV_ENABLED", tipo: "desenvolvimento", dono: "contratos", convencao: '"true" liga o aceite de desenvolvimento; ausente desliga', leitura: TRUE, revisarEm: LONGA },
  { nome: "FECHAMENTO_NEGOCIADO_ENABLED", tipo: "liberacao-gradual", dono: "fechamentos", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "ORCAMENTO_OPCOES_ENABLED", tipo: "liberacao-gradual", dono: "fechamentos", convencao: '"true" liga montar e publicar orçamento com 2 ou 3 opções (exige a 186 e FECHAMENTO_NEGOCIADO_ENABLED); ausente desliga; link já publicado continua abrindo', leitura: TRUE, revisarEm: GRADUAL },

  // ---- Comercial, agenda, site, cadastro e pré-reserva ----
  { nome: "COTACAO_PUBLICA_POR_EMPRESA", tipo: "liberacao-gradual", dono: "comercial", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL, nota: RENDER },
  { nome: "AGENDA_MAIS_DE_UM_SALAO", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "SALOES_PUBLICOS", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "SALOES_COMBINADOS_PUBLICOS", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" (com trim) liga (exige SALOES_PUBLICOS); ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "SITE_PRECOS_PUBLICADOS", tipo: "permanente", dono: "site", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "PRE_RESERVA_COMPROVANTE", tipo: "liberacao-gradual", dono: "pre-reserva", convencao: '"on" liga; ausente desliga', leitura: ON, revisarEm: GRADUAL, nota: RENDER },
  { nome: "PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO", tipo: "liberacao-gradual", dono: "pre-reserva", convencao: '"on" liga (exige PRE_RESERVA_COMPROVANTE); ausente desliga', leitura: ON, revisarEm: GRADUAL },
  { nome: "AREA_FAMILIA_LINK_CLIENTE_ENABLED", tipo: "liberacao-gradual", dono: "area-familia", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "AREA_FAMILIA_ENABLED", tipo: "liberacao-gradual", dono: "area-familia", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "PORTA_FESTA_ENABLED", tipo: "liberacao-gradual", dono: "porta", convencao: '"true" liga a chegada dos convidados (exige a 187); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "VISITAS_ENABLED", tipo: "liberacao-gradual", dono: "visitas", convencao: '"true" liga a visita e a degustação marcadas pelo cliente (exige a 189); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "LEMBRETES_ENABLED", tipo: "liberacao-gradual", dono: "lembretes", convencao: '"true" liga a lista de lembretes (só leitura; não envia nada); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "EQUIPE_ENABLED", tipo: "liberacao-gradual", dono: "equipe", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "EQUIPE_LIMPEZA_PRAZO", tipo: "trava-de-seguranca", dono: "equipe", convencao: 'modo: "contar" só conta e escreve no log; "apagar" remove (não tem volta; exige a 185); ausente ou outro valor = desligada', leitura: modo(["contar", "apagar"], null), revisarEm: LONGA },
  { nome: "EQUIPE_APP_ENABLED", tipo: "liberacao-gradual", dono: "equipe", convencao: '"true" liga (só com EQUIPE_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "CADASTRO_PUBLICO_ATIVO", tipo: "permanente", dono: "cadastro", convencao: '"true" (trim, minúsculas) liga; ausente desliga', leitura: liga("true", { trim: true, caixa: "minusculas" }), revisarEm: LONGA, nota: RENDER },

  // ---- Endereços ----
  { nome: "ENDERECOS_MODO", tipo: "permanente", dono: "enderecos", convencao: "modo: um de MODOS_ENDERECOS (lib/enderecos/roteamento.ts), com trim e em maiúsculas exatas; ausente = DESLIGADO; valor desconhecido = configuração inválida", leitura: modoOuErro(["DESLIGADO", "PREPARACAO", "ATIVA", "REVERSAO"], "DESLIGADO", { trim: true }), revisarEm: LONGA, nota: RENDER },
  { nome: "ENDERECOS_KIDMAIS_EM_N", tipo: "liberacao-gradual", dono: "enderecos", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL, nota: RENDER },
  { nome: "ENDERECOS_CONTAGEM", tipo: "permanente", dono: "enderecos", convencao: 'lógica invertida: ligada por padrão; só "false" desliga', leitura: invertida("false"), revisarEm: LONGA, nota: "botão de desligar a contagem do proxy sem deploy; ausente nos webs do Render em 10/12/2026" },
  { nome: "CONSULTA_CEP_EXTERNA", tipo: "permanente", dono: "endereco", convencao: 'ligada por padrão; "desligada" (trim, minúsculas) desliga', leitura: invertida("desligada", { trim: true, caixa: "minusculas" }), revisarEm: LONGA },

  // ---- Convites ----
  { nome: "CONVITES_ENABLED", tipo: "liberacao-gradual", dono: "convites", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONVITES_IA_ENABLED", tipo: "liberacao-gradual", dono: "convites", convencao: '"true" liga (com provedor e chave); ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONVITES_IA_PROVIDER", tipo: "permanente", dono: "convites", convencao: 'modo: "gemini" ou "openai" (exato); ausente = gemini; outro valor deixa a IA do convite indisponível', leitura: modoOuErro(["gemini", "openai"], "gemini", { vazio: "outro" }), revisarEm: LONGA, nota: RENDER },
  { nome: "CONVITE_LOGO_AUTO", tipo: "liberacao-gradual", dono: "convites", convencao: '"1" liga; ausente desliga', leitura: UM, revisarEm: GRADUAL },

  // ---- Identidade, acessos, autenticação e borda ----
  { nome: "IDENTIDADE_OTP_PROVIDER", tipo: "permanente", dono: "identidade", convencao: "modo: provedor do OTP (console, whatsapp_cloud, gupshup ou disabled; trim, minúsculas); console recusado em produção; ausente, vazio ou outro valor: modoOtpAmbiente lança erro em qualquer ambiente, inclusive o local", leitura: modoOuErro(["console", "whatsapp_cloud", "gupshup", "disabled"], null, { trim: true, caixa: "minusculas", vazio: "outro" }), revisarEm: LONGA, nota: RENDER },
  { nome: "GUPSHUP_OTP_ENABLED", tipo: "trava-de-seguranca", dono: "identidade", convencao: '"true" ou "false"; outro valor é erro; em production com provedor gupshup exige "true"', leitura: ligaOuErro("true", { vazio: "outro" }), revisarEm: LONGA },
  { nome: "KIDMAIS_STAGING_OTP_DISABLED", tipo: "trava-de-seguranca", dono: "identidade", convencao: '"SIM" (exato, sem trim) confirma OTP desligado em staging, junto com o provedor disabled e o staging; ausente ou outro valor não confirma (recusa o provedor disabled)', leitura: liga("SIM"), revisarEm: LONGA },
  { nome: "IDENTIDADE_OTP_EMAIL_RESERVA", tipo: "liberacao-gradual", dono: "identidade", convencao: '"ligado" (trim, minúsculas) liga; ausente, vazio ou "desligado" desliga; outro valor é erro', leitura: ligaOuErro("ligado", { trim: true, caixa: "minusculas" }), revisarEm: GRADUAL },
  { nome: "EMAIL_PROVIDER", tipo: "permanente", dono: "acessos", convencao: 'modo: "arquivo" (só local) ou "resend" (trim, minúsculas); ausente ou vazio = desativado; outro valor = e-mail não configurado', leitura: modoOuErro(["arquivo", "resend"], "desativado", { trim: true, caixa: "minusculas" }), revisarEm: LONGA, nota: RENDER },
  { nome: "RECUPERACAO_SENHA_ATIVA", tipo: "permanente", dono: "acessos", convencao: '"true" liga (com e-mail configurado); ausente desliga', leitura: TRUE, revisarEm: LONGA },
  { nome: "USUARIOS_CRIACAO_DIRETA", tipo: "permanente", dono: "autenticacao", convencao: 'ligada por padrão; "desativada" (trim, minúsculas) desliga', leitura: invertida("desativada", { trim: true, caixa: "minusculas" }), revisarEm: LONGA },
  { nome: "ORIGEM_CLIENTE_BORDA", tipo: "trava-de-seguranca", dono: "http", convencao: 'só "render-cloudflare-sobrescreve" (exato, sem trim, constante BORDA_CONFIRMADA) com RENDER=true confia no IP da borda; ausente ou outro valor não confia', leitura: liga("render-cloudflare-sobrescreve"), revisarEm: LONGA, nota: RENDER },

  // ---- Banco ----
  { nome: "DATABASE_SSL", tipo: "permanente", dono: "db", convencao: '"true" liga SSL; ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "DATABASE_SSL_REJECT_UNAUTHORIZED", tipo: "trava-de-seguranca", dono: "db", convencao: 'ligada por padrão; só "false" desliga a verificação do certificado', leitura: invertida("false"), revisarEm: LONGA, nota: RENDER },

  // ---- Marketing e Meta ----
  { nome: "MARKETING_AUTOMACOES_ENABLED", tipo: "permanente", dono: "marketing", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: LONGA, nota: RENDER },
  { nome: "MARKETING_TRANSPORTE", tipo: "permanente", dono: "marketing", convencao: 'modo: só "simulado" existe (trim, minúsculas); ausente = simulado; outro valor recusa', leitura: SIMULADO, revisarEm: LONGA },
  { nome: "MARKETING_SITES_PUBLICOS", tipo: "liberacao-gradual", dono: "marketing", convencao: '"true" (com trim) liga; ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL, nota: RENDER },
  { nome: "MARKETING_DOMINIOS_PERSONALIZADOS", tipo: "liberacao-gradual", dono: "marketing", convencao: '"true" (com trim) liga (exige sites públicos); ausente desliga', leitura: TRUE_TRIM, revisarEm: GRADUAL },
  { nome: "MARKETING_DOMINIO_PROVEDOR", tipo: "permanente", dono: "marketing", convencao: 'modo: só "simulado" existe (trim, minúsculas); ausente = simulado; outro valor recusa', leitura: SIMULADO, revisarEm: LONGA },
  { nome: "MARKETING_DOMINIO_SIMULADO_SERVIR", tipo: "desenvolvimento", dono: "marketing", convencao: '"true" (com trim) serve domínio simulado; ausente desliga', leitura: TRUE_TRIM, revisarEm: LONGA },
  { nome: "META_CAPI_EMBUTIDO", tipo: "liberacao-gradual", dono: "marketing", convencao: '"on" liga; ausente desliga', leitura: ON, revisarEm: GRADUAL, nota: RENDER },
  { nome: "META_CAPI_ENVIO", tipo: "trava-de-seguranca", dono: "marketing", convencao: 'modo: "real" envia; ausente ou outro valor = SIMULADO', leitura: modo(["real"], "simulado"), revisarEm: LONGA, nota: RENDER },

  // ---- Satisfação e MCP ----
  { nome: "SATISFACAO_PESQUISA_ENABLED", tipo: "liberacao-gradual", dono: "satisfacao", convencao: '"true" liga (exige MARKETING_AUTOMACOES_ENABLED); ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "SATISFACAO_EMAIL_TRANSPORTE", tipo: "permanente", dono: "satisfacao", convencao: 'modo: só "simulado" existe (trim, minúsculas); ausente = simulado; outro valor recusa', leitura: SIMULADO, revisarEm: LONGA },
  { nome: "MCP_ENABLED", tipo: "permanente", dono: "integracoes", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },

  // ---- WhatsApp ----
  { nome: "WHATSAPP_ATENDIMENTO_ENABLED", tipo: "permanente", dono: "whatsapp", convencao: '"true" liga (exige receptor do número); ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED", tipo: "permanente", dono: "whatsapp", convencao: '"true" liga (exige receptor do número); ausente desliga', leitura: TRUE, revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEPTOR", tipo: "trava-de-seguranca", dono: "whatsapp", convencao: '"staging" ou "production", igual a KIDMAIS_DEPLOY_ENV; ausente ou divergente desliga o atendimento', leitura: propria("comparada com KIDMAIS_DEPLOY_ENV (staging ou production)"), revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_CANAL_ENVIO", tipo: "permanente", dono: "whatsapp", convencao: 'modo: "gupshup" ou "meta" (exato); ausente = gupshup; outro valor (inclusive vazio) é inválido', leitura: modoOuErro(["gupshup", "meta"], "gupshup", { vazio: "outro" }), revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEPCAO_META", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" processa; ausente só confere a assinatura e responde 200', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_ECOS_META", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL },
  { nome: "WHATSAPP_ATENDIMENTO_AUDIO", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" liga; ausente desliga', leitura: TRUE, revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_MULTIEMPRESA", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" (exato) liga; ausente ou "false" = piloto; outro valor (inclusive vazio) é inválido e desliga', leitura: ligaOuErro("true", { vazio: "outro" }), revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO", tipo: "permanente", dono: "whatsapp", convencao: 'modo: "modelo" usa o modelo (com autorização); ausente = regras', leitura: modo(["modelo"], "regras"), revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO", tipo: "trava-de-seguranca", dono: "whatsapp", convencao: "precisa casar FORMATO_AUTORIZACAO_IA para o modo modelo; ausente = regras", leitura: propria("conferida pela expressão FORMATO_AUTORIZACAO_IA"), revisarEm: LONGA },
  { nome: "META_DEMO_ATIVOS_TESTE", tipo: "desenvolvimento", dono: "whatsapp", convencao: '"true" libera a demo de ativos de teste; ausente desliga', leitura: TRUE, revisarEm: LONGA },

  // ---- Desenvolvimento e a remover ----
  { nome: "KIDMAIS_DIAGNOSTICO_PG", tipo: "desenvolvimento", dono: "comercial", convencao: '"1" liga o diagnóstico do 57014 nos testes; ausente desliga', leitura: UM, revisarEm: LONGA },
  { nome: "KIDMAIS_PREVIEW_UX", tipo: "desenvolvimento", dono: "site", convencao: '"1" mostra as vitrines /preview-ux; ausente = 404', leitura: UM, revisarEm: LONGA, nota: "lida só em app/preview-ux; ligada por scripts locais de navegador (scripts/*.navegador.cjs, ux-contratos-perfil.test.cjs); dono provisório" },
  { nome: "KIDMAIS_FESTA_ISOLADO", tipo: "desenvolvimento", dono: "festas", convencao: '"true" troca o distDir do Next para .next-festa*; ausente = padrão', leitura: TRUE, revisarEm: LONGA, nota: "lida só em next.config.ts; ligada pelos scripts locais festa-016-*, festa-navegacao-ui e assinatura-*; dono provisório" },
  { nome: "KIDMAIS_FESTA_AMBIENTE", tipo: "desenvolvimento", dono: "festas", convencao: 'modo, só com KIDMAIS_FESTA_ISOLADO="true" (sem ela, o distDir padrão): com NODE_ENV="production" é sempre .next-festa, qualquer que seja o modo; fora de production, "manual" = .next-festa-manual, "automated" = .next-festa-auto, ausente ou outro valor = .next-festa-dev', leitura: modo(["manual", "automated"], null), revisarEm: LONGA, nota: "acompanha KIDMAIS_FESTA_ISOLADO; lida só em next.config.ts" },
] as const satisfies readonly Flag[];

/** Ficha de uma flag do registro, com nome e leitura literais. */
type Ficha = (typeof FLAGS)[number];
/** Flags que o leitor único devolve como ligada/desligada (flagLigada): liga sem erro em outro valor, ou invertida. */
export type NomeFlagLigavel = Extract<Ficha, { readonly leitura: { readonly forma: "liga"; readonly outroValor: "desliga" } } | { readonly leitura: { readonly forma: "invertida" } }>["nome"];
/** Flags de modo que o leitor único devolve como texto (modoDaFlag): valor desconhecido vira o padrão. */
export type NomeFlagModo = Extract<Ficha, { readonly leitura: { readonly forma: "modo"; readonly outroValor: "padrao" } }>["nome"];
export type NomeFlag = Ficha["nome"];
