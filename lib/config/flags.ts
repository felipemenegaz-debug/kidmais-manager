/**
 * Registro das flags de ambiente (fatia 3a da análise de arquitetura de 09/12/2026, seção 1.2).
 *
 * Flag = variável de ambiente que liga, desliga ou escolhe um modo. Segredo, URL, identificador e número de ajuste NÃO
 * entram aqui: ficam em "variaveis" de lib/arquitetura/flags-linha-de-base.json.
 *
 * Só dados e tipos: este arquivo não lê o ambiente e não importa nada. Quem lê o valor continua sendo o módulo dono
 * (a leitura única por lib/config é a fatia 3b). O teste lib/arquitetura/flags.test.ts confere que:
 *   - toda variável lida com sufixo de flag (_ENABLED, _DISABLED, _ATIVO/A(S), _MODO...) tem entrada aqui;
 *   - cada entrada é lida por alguém, não se repete, tem revisarEm ISO válido e dono = módulo de lib/ que a lê;
 *   - liberacao-gradual e a-remover têm revisarEm em até 90 dias (revisão vencida só gera aviso).
 *
 * Este registro não afirma o valor em nenhum ambiente: "conferir valor no Render" marca as que dependem disso.
 * Para acrescentar uma flag: uma entrada aqui com nome, tipo, dono, convencao (inclusive o padrão quando ausente) e
 * revisarEm; se o nome estava em "variaveis" da linha de base, rode lib/arquitetura/flags-gerar.ts --gravar.
 */

export type TipoFlag = "trava-de-seguranca" | "liberacao-gradual" | "permanente" | "desenvolvimento" | "a-remover";

export type Flag = {
  readonly nome: string;
  readonly tipo: TipoFlag;
  /** Módulo de lib/ (pasta de primeiro nível) que lê a flag. */
  readonly dono: string;
  /** Como o valor é interpretado, inclusive o padrão quando ausente. */
  readonly convencao: string;
  /** Data ISO (AAAA-MM-DD) da próxima revisão. */
  readonly revisarEm: string;
  readonly nota?: string;
};

const GRADUAL = "2027-03-01";
const LONGA = "2027-06-10";
const RENDER = "conferir valor no Render";

export const FLAGS: readonly Flag[] = [
  // ---- Inteligência (IA) ----
  { nome: "INTELIGENCIA_ENABLED", tipo: "permanente", dono: "inteligencia", convencao: '"true" liga; ausente desliga toda a IA', revisarEm: LONGA, nota: RENDER },
  { nome: "AI_READ_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_ADMIN_ACTIONS_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_CONTRACT_IMPORT_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "AI_COPILOTO_MODEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_DEMERZEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_JEV_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_JEV_MODEL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige AI_JEV_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_OPERACIONAL_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_SKILLS_EMPRESA_ENABLED", tipo: "liberacao-gradual", dono: "inteligencia", convencao: '"true" liga (exige INTELIGENCIA_ENABLED); ausente desliga', revisarEm: GRADUAL },
  { nome: "AI_FALLBACK_ENABLED", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: '"true" permite cair para outro provedor; ausente desliga (fail-closed)', revisarEm: LONGA },
  { nome: "AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: '"true" autoriza enviar documento a provedor externo; ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "IMPORTACAO_COTA_DISPENSADA", tipo: "trava-de-seguranca", dono: "inteligencia", convencao: "dispensa só com valor igual ao RENDER_SERVICE_ID, RENDER=true e serviço da lista de staging; ausente = cota obrigatória", revisarEm: LONGA },
  { nome: "AI_TRANSCRIPTION_PROVIDER", tipo: "permanente", dono: "inteligencia", convencao: "modo: nome do provedor de transcrição, em maiúsculas; ausente = OPENAI", revisarEm: LONGA },
  { nome: "IMPORTACAO_RETENCAO_EMBUTIDA", tipo: "liberacao-gradual", dono: "importacao-contrato", convencao: '"on" liga; ausente desliga', revisarEm: GRADUAL },

  // ---- Assinatura e créditos ----
  { nome: "ASAAS_AMBIENTE", tipo: "permanente", dono: "assinatura", convencao: 'modo: "sandbox" ou "producao"; ausente ou outro valor desliga a cobrança', revisarEm: LONGA, nota: RENDER },
  { nome: "ASSINATURA_CAMPANHA_FUNDADOR_ATIVA", tipo: "permanente", dono: "assinatura", convencao: '"true" liga; ausente desliga', revisarEm: LONGA },
  { nome: "ASSINATURA_CONTINUIDADE_ATIVA", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "ASSINATURA_CPF_ATIVO", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "ASSINATURA_ESTORNO_ATIVO", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "ASSINATURA_PLANOS_ATIVOS", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga, se ASAAS_AMBIENTE válido; ausente desliga', revisarEm: GRADUAL },
  { nome: "UNIDADES_MULTIPLAS", tipo: "liberacao-gradual", dono: "assinatura", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CREDITOS_CATALOGO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },
  { nome: "CREDITOS_COMPRA_ATIVA", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },
  { nome: "CREDITOS_CONVITES_CONSUMO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },
  { nome: "CREDITOS_ESTORNO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },
  { nome: "CREDITOS_FRANQUIA_PLANO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },
  { nome: "CREDITOS_WALLE_CONSUMO_ATIVO", tipo: "liberacao-gradual", dono: "creditos", convencao: "ligada() de lib/creditos/config.ts; ausente desliga", revisarEm: GRADUAL },

  // ---- Financeiro, contratos e fechamentos ----
  { nome: "FINANCEIRO_ABERTURA_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "FINANCEIRO_LIQUIDACAO_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "FINANCEIRO_REVERSAO_ATIVA", tipo: "liberacao-gradual", dono: "financeiro", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "PLANO_FINANCEIRO_AUTOMATICO_ENABLED", tipo: "liberacao-gradual", dono: "pagamentos", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONTRACT_IMPORT_INTEGRATION_ENABLED", tipo: "liberacao-gradual", dono: "contratos", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONTRATO_RESERVA_AO_LIBERAR", tipo: "liberacao-gradual", dono: "contratos", convencao: '"on" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONTRATO_ACEITE_DEV_ENABLED", tipo: "desenvolvimento", dono: "contratos", convencao: '"true" liga o aceite de desenvolvimento; ausente desliga', revisarEm: LONGA },
  { nome: "FECHAMENTO_NEGOCIADO_ENABLED", tipo: "liberacao-gradual", dono: "fechamentos", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },

  // ---- Comercial, agenda, site, cadastro e pré-reserva ----
  { nome: "COTACAO_PUBLICA_POR_EMPRESA", tipo: "liberacao-gradual", dono: "comercial", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "AGENDA_MAIS_DE_UM_SALAO", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "SALOES_PUBLICOS", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "SALOES_COMBINADOS_PUBLICOS", tipo: "liberacao-gradual", dono: "agenda", convencao: '"true" liga (exige SALOES_PUBLICOS); ausente desliga', revisarEm: GRADUAL },
  { nome: "SITE_PRECOS_PUBLICADOS", tipo: "permanente", dono: "site", convencao: '"true" liga; ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "PRE_RESERVA_COMPROVANTE", tipo: "liberacao-gradual", dono: "pre-reserva", convencao: '"on" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO", tipo: "liberacao-gradual", dono: "pre-reserva", convencao: '"on" liga (exige PRE_RESERVA_COMPROVANTE); ausente desliga', revisarEm: GRADUAL },
  { nome: "AREA_FAMILIA_ENABLED", tipo: "liberacao-gradual", dono: "area-familia", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CADASTRO_PUBLICO_ATIVO", tipo: "permanente", dono: "cadastro", convencao: '"true" (trim, minúsculas) liga; ausente desliga', revisarEm: LONGA, nota: RENDER },

  // ---- Endereços ----
  { nome: "ENDERECOS_MODO", tipo: "permanente", dono: "enderecos", convencao: "modo: um de MODOS_ENDERECOS (lib/enderecos/roteamento.ts); ausente = DESLIGADO; valor desconhecido = configuração inválida", revisarEm: LONGA, nota: RENDER },
  { nome: "ENDERECOS_KIDMAIS_EM_N", tipo: "liberacao-gradual", dono: "enderecos", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "ENDERECOS_CONTAGEM", tipo: "permanente", dono: "enderecos", convencao: 'lógica invertida: ligada por padrão; só "false" desliga', revisarEm: LONGA, nota: "botão de desligar a contagem do proxy sem deploy; ausente nos webs do Render em 10/12/2026" },
  { nome: "CONSULTA_CEP_EXTERNA", tipo: "permanente", dono: "endereco", convencao: 'ligada por padrão; "desligada" (trim, minúsculas) desliga', revisarEm: LONGA },

  // ---- Convites ----
  { nome: "CONVITES_ENABLED", tipo: "liberacao-gradual", dono: "convites", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONVITES_IA_ENABLED", tipo: "liberacao-gradual", dono: "convites", convencao: '"true" liga (com provedor e chave); ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "CONVITES_IA_PROVIDER", tipo: "permanente", dono: "convites", convencao: 'modo: "gemini" ou "openai"; ausente = gemini', revisarEm: LONGA, nota: RENDER },
  { nome: "CONVITE_LOGO_AUTO", tipo: "liberacao-gradual", dono: "convites", convencao: '"1" liga; ausente desliga', revisarEm: GRADUAL },

  // ---- Identidade, acessos, autenticação e borda ----
  { nome: "IDENTIDADE_OTP_PROVIDER", tipo: "permanente", dono: "identidade", convencao: "modo: provedor do OTP (whatsapp_cloud, gupshup, disabled...); console recusado em produção", revisarEm: LONGA, nota: RENDER },
  { nome: "GUPSHUP_OTP_ENABLED", tipo: "trava-de-seguranca", dono: "identidade", convencao: '"true" ou "false"; outro valor é erro; em production com provedor gupshup exige "true"', revisarEm: LONGA },
  { nome: "KIDMAIS_STAGING_OTP_DISABLED", tipo: "trava-de-seguranca", dono: "identidade", convencao: '"SIM" confirma OTP desligado em staging; ausente recusa o provedor disabled', revisarEm: LONGA },
  { nome: "IDENTIDADE_OTP_EMAIL_RESERVA", tipo: "liberacao-gradual", dono: "identidade", convencao: '"ligado" liga; ausente ou "desligado" desliga; outro valor é erro', revisarEm: GRADUAL },
  { nome: "EMAIL_PROVIDER", tipo: "permanente", dono: "acessos", convencao: 'modo: provedor de e-mail ("arquivo" só local); ausente = desativado', revisarEm: LONGA, nota: RENDER },
  { nome: "RECUPERACAO_SENHA_ATIVA", tipo: "permanente", dono: "acessos", convencao: '"true" liga (com e-mail configurado); ausente desliga', revisarEm: LONGA },
  { nome: "USUARIOS_CRIACAO_DIRETA", tipo: "permanente", dono: "autenticacao", convencao: 'ligada por padrão; "desativada" (trim, minúsculas) desliga', revisarEm: LONGA },
  { nome: "ORIGEM_CLIENTE_BORDA", tipo: "trava-de-seguranca", dono: "http", convencao: 'só "render-cloudflare-sobrescreve" com RENDER=true confia no IP da borda; ausente não confia', revisarEm: LONGA, nota: RENDER },

  // ---- Banco ----
  { nome: "DATABASE_SSL", tipo: "permanente", dono: "db", convencao: '"true" liga SSL; ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "DATABASE_SSL_REJECT_UNAUTHORIZED", tipo: "trava-de-seguranca", dono: "db", convencao: 'ligada por padrão; só "false" desliga a verificação do certificado', revisarEm: LONGA, nota: RENDER },

  // ---- Marketing e Meta ----
  { nome: "MARKETING_AUTOMACOES_ENABLED", tipo: "permanente", dono: "marketing", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "MARKETING_TRANSPORTE", tipo: "permanente", dono: "marketing", convencao: 'modo: só "simulado" existe; ausente = simulado; outro valor recusa', revisarEm: LONGA },
  { nome: "MARKETING_SITES_PUBLICOS", tipo: "liberacao-gradual", dono: "marketing", convencao: '"true" (com trim) liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "MARKETING_DOMINIOS_PERSONALIZADOS", tipo: "liberacao-gradual", dono: "marketing", convencao: '"true" (com trim) liga (exige sites públicos); ausente desliga', revisarEm: GRADUAL },
  { nome: "MARKETING_DOMINIO_PROVEDOR", tipo: "permanente", dono: "marketing", convencao: 'modo: só "simulado" existe; ausente = simulado; outro valor recusa', revisarEm: LONGA },
  { nome: "MARKETING_DOMINIO_SIMULADO_SERVIR", tipo: "desenvolvimento", dono: "marketing", convencao: '"true" (com trim) serve domínio simulado; ausente desliga', revisarEm: LONGA },
  { nome: "META_CAPI_EMBUTIDO", tipo: "liberacao-gradual", dono: "marketing", convencao: '"on" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "META_CAPI_ENVIO", tipo: "trava-de-seguranca", dono: "marketing", convencao: 'modo: "real" envia; ausente ou outro valor = SIMULADO', revisarEm: LONGA, nota: RENDER },

  // ---- Satisfação e MCP ----
  { nome: "SATISFACAO_PESQUISA_ENABLED", tipo: "liberacao-gradual", dono: "satisfacao", convencao: '"true" liga (exige MARKETING_AUTOMACOES_ENABLED); ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "SATISFACAO_EMAIL_TRANSPORTE", tipo: "permanente", dono: "satisfacao", convencao: "modo: ausente = simulado", revisarEm: LONGA },
  { nome: "MCP_ENABLED", tipo: "permanente", dono: "integracoes", convencao: '"true" liga; ausente desliga', revisarEm: LONGA, nota: RENDER },

  // ---- WhatsApp ----
  { nome: "WHATSAPP_ATENDIMENTO_ENABLED", tipo: "permanente", dono: "whatsapp", convencao: '"true" liga (exige receptor do número); ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED", tipo: "permanente", dono: "whatsapp", convencao: '"true" liga (exige receptor do número); ausente desliga', revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEPTOR", tipo: "trava-de-seguranca", dono: "whatsapp", convencao: '"staging" ou "production", igual a KIDMAIS_DEPLOY_ENV; ausente ou divergente desliga o atendimento', revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_CANAL_ENVIO", tipo: "permanente", dono: "whatsapp", convencao: 'modo: "gupshup" ou "meta"; ausente = gupshup; outro valor é inválido', revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_RECEPCAO_META", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" processa; ausente só confere a assinatura e responde 200', revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_ECOS_META", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL },
  { nome: "WHATSAPP_ATENDIMENTO_AUDIO", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" liga; ausente desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_MULTIEMPRESA", tipo: "liberacao-gradual", dono: "whatsapp", convencao: '"true" liga; ausente ou "false" = piloto; outro valor é inválido e desliga', revisarEm: GRADUAL, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO", tipo: "permanente", dono: "whatsapp", convencao: 'modo: "modelo" usa o modelo (com autorização); ausente = regras', revisarEm: LONGA, nota: RENDER },
  { nome: "WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO", tipo: "trava-de-seguranca", dono: "whatsapp", convencao: "precisa casar FORMATO_AUTORIZACAO_IA para o modo modelo; ausente = regras", revisarEm: LONGA },
  { nome: "META_DEMO_ATIVOS_TESTE", tipo: "desenvolvimento", dono: "whatsapp", convencao: '"true" libera a demo de ativos de teste; ausente desliga', revisarEm: LONGA },

  // ---- Desenvolvimento e a remover ----
  { nome: "KIDMAIS_DIAGNOSTICO_PG", tipo: "desenvolvimento", dono: "comercial", convencao: '"1" liga o diagnóstico do 57014 nos testes; ausente desliga', revisarEm: LONGA },
  { nome: "FESTA_ENABLED", tipo: "a-remover", dono: "festas", convencao: '"true" liga o módulo Festa; ausente desliga', revisarEm: GRADUAL, nota: 'render.yaml declara "true"; conferir valor no Render antes de remover' },
  { nome: "KIDMAIS_PREVIEW_UX", tipo: "desenvolvimento", dono: "site", convencao: '"1" mostra as vitrines /preview-ux; ausente = 404', revisarEm: LONGA, nota: "lida só em app/preview-ux; ligada por scripts locais de navegador (scripts/*.navegador.cjs, ux-contratos-perfil.test.cjs); dono provisório" },
  { nome: "KIDMAIS_FESTA_ISOLADO", tipo: "desenvolvimento", dono: "festas", convencao: '"true" troca o distDir do Next para .next-festa*; ausente = padrão', revisarEm: LONGA, nota: "lida só em next.config.ts; ligada pelos scripts locais festa-016-*, festa-navegacao-ui e assinatura-*; dono provisório" },
  { nome: "KIDMAIS_FESTA_AMBIENTE", tipo: "desenvolvimento", dono: "festas", convencao: 'modo: "manual" ou "automated" escolhe o distDir junto com KIDMAIS_FESTA_ISOLADO; ausente = .next-festa', revisarEm: LONGA, nota: "acompanha KIDMAIS_FESTA_ISOLADO; lida só em next.config.ts" },
];
