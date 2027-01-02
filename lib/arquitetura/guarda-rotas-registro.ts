import type { Guarda, MetodoHttp, Primitiva } from "./guarda-rotas-analise.ts";

/**
 * Registro fechado das guardas de rota. Lido por lib/arquitetura/guarda-rotas.test.ts.
 *
 * Mexer aqui pede revisão de classe A: acrescentar guarda, primitiva ou rota isenta muda o que o teste aceita como
 * "rota protegida". Remover entrada que deixou de ser usada é sempre permitido (e o teste exige).
 */

/**
 * Primitivas: as funções que de fato leem a credencial e decidem. Toda guarda registrada precisa chegar, no próprio
 * código, a uma delas ou a outra guarda registrada.
 */
export const PRIMITIVAS: readonly Primitiva[] = [
  {
    ref: "lib/autenticacao/service#consultarSessao",
    motivo: "Lê a sessão administrativa pelo hash do token (não revogada, não expirada, usuário ativo, inatividade, senha trocada).",
  },
  {
    ref: "lib/area-familia/acesso#lerSessao",
    motivo: "Lê a sessão da Área da família pelo hash do token, com a empresa ATIVA e o acesso à festa aberto.",
  },
  {
    ref: "lib/equipe-app/sessao#lerSessaoApp",
    motivo: "Lê a sessão do aplicativo do freelancer pelo hash do cookie (não encerrada e no prazo de 30 dias).",
  },
  {
    ref: "lib/pre-reserva/acesso-pedido#abrirSessaoMeuPedido",
    motivo: "Abre o token assinado (HMAC com pepper) da sessão do Meu pedido, por empresa e prazo.",
  },
  {
    ref: "lib/pre-reserva/acesso-pedido#exigirSessaoMeuPedido",
    motivo: "Recusa (401) sessão do Meu pedido ausente, de outra empresa ou vencida.",
  },
  {
    ref: "lib/integracoes/oauth/servico#verificarAcesso",
    motivo: "Confere o Bearer da concessão OAuth do canal MCP (token, concessão ativa, escopos, empresa).",
  },
  {
    ref: "node:crypto#timingSafeEqual",
    motivo: "Comparação em tempo constante de segredo, token ou HMAC (webhooks, cron, links públicos com token).",
  },
];

const SESSAO = "lib/autenticacao/service#consultarSessao";
const ADMIN = "lib/http/admin-crm-api#exigirApiAdminCrmDisponivel";
const TEMPO_CONSTANTE = "node:crypto#timingSafeEqual";
const GATEWAY_IA = "app/api/admin/inteligencia/dependencias#dependenciasGateway";

/**
 * Guardas aceitas. A rota só conta como protegida se, dentro do handler (ou da expressão que o define), houver CHAMADA
 * a um identificador importado do módulo registrado — importar sem chamar não conta; função local homônima não conta.
 */
export const GUARDAS: readonly Guarda[] = [
  // ---- Sessão administrativa ---------------------------------------------------------------------------------------
  {
    nome: "exigirApiAdminCrmDisponivel", modulo: "lib/http/admin-crm-api", tipo: "SESSAO_ADMIN", liga: [SESSAO], aceitaComoArgumento: true,
    motivo: "Guarda administrativa padrão: sessão, empresa da página, origem + CSRF fora de GET/HEAD, situação comercial.",
  },
  // `consultarSessao` NÃO é guarda (só primitiva): lê a sessão, mas não confere origem + CSRF nem a situação comercial.
  // Rotas que a chamam direto precisam chamar também exigirApiAdminCrmDisponivel.
  {
    nome: "rotaDesenvolvedor", modulo: "lib/desenvolvedor/http", tipo: "SESSAO_ADMIN", liga: [ADMIN],
    motivo: "Painel do desenvolvedor: guarda administrativa + concessão de desenvolvedor + auditoria.",
  },
  {
    nome: "rotaNoTenant", modulo: "lib/fechamentos/propostas/http", tipo: "SESSAO_ADMIN", liga: [ADMIN],
    motivo: "Propostas de fechamento: guarda administrativa + transação de tenant.",
  },
  {
    nome: "consultarFinanceiro", modulo: "lib/financeiro/http", tipo: "SESSAO_ADMIN", liga: [ADMIN],
    motivo: "Financeiro: guarda administrativa + tenant + papel de leitura financeira + plano.",
  },
  {
    nome: "rotaMarketing", modulo: "lib/marketing/http", tipo: "SESSAO_ADMIN", liga: ["lib/marketing/http#rotaMarketingDepois"], argumentoGuarda: 1,
    motivo: "Marketing: recebe a guarda administrativa por parâmetro (índice 1) e repassa a rotaMarketingDepois.",
  },
  {
    nome: "rotaMarketingDepois", modulo: "lib/marketing/http", tipo: "SESSAO_ADMIN", liga: [], argumentoGuarda: 1,
    motivo: "Marketing em duas fases: chama a guarda recebida (índice 1), tenant, plano e capacidade.",
  },
  {
    nome: "rotaMarketingLeitura", modulo: "lib/marketing/http", tipo: "SESSAO_ADMIN", liga: [], argumentoGuarda: 1,
    motivo: "Marketing só leitura (GET/HEAD): chama a guarda recebida (índice 1); tenant sem travas, plano e capacidade.",
  },
  {
    nome: "rotaSatisfacaoAdmin", modulo: "lib/satisfacao/admin-http", tipo: "SESSAO_ADMIN", liga: [], argumentoGuarda: 1,
    motivo: "Pesquisa de satisfação (admin): chama a guarda recebida (índice 1), tenant e plano.",
  },
  // IA: a rota monta as dependências (que carregam `autenticar: () => exigirApiAdminCrmDisponivel(request)`) e as entrega
  // ao `atender*` da camada de IA, que chama `deps.autenticar()` antes de tudo. Regra: a rota precisa chamar a fábrica de
  // dependências E o consumidor; a fábrica precisa chegar à guarda administrativa; o consumidor precisa chamar o método.
  {
    nome: "dependenciasGateway", modulo: "app/api/admin/inteligencia/dependencias", tipo: "SESSAO_ADMIN", liga: [ADMIN],
    consumidor: { ref: "lib/inteligencia/gateway#atenderInteligencia", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (gateway): autenticar = exigirApiAdminCrmDisponivel(request), chamado por atenderInteligencia.",
  },
  {
    nome: "dependenciasCustos", modulo: "app/api/admin/inteligencia/dependencias", tipo: "SESSAO_ADMIN", liga: [GATEWAY_IA],
    consumidor: { ref: "lib/inteligencia/custos#atenderCustos", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (custos): herda autenticar de dependenciasGateway.",
  },
  {
    nome: "dependenciasConversa", modulo: "app/api/admin/inteligencia/dependencias", tipo: "SESSAO_ADMIN", liga: [GATEWAY_IA],
    consumidor: { ref: "lib/inteligencia/conversa#atenderConversa", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (conversa): herda autenticar de dependenciasGateway.",
  },
  {
    nome: "dependenciasDocumento", modulo: "app/api/admin/inteligencia/documentos/composicao", tipo: "SESSAO_ADMIN", liga: [GATEWAY_IA],
    consumidor: { ref: "lib/inteligencia/documentos/upload#atenderDocumento", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (documentos): herda autenticar de dependenciasGateway.",
  },
  {
    nome: "dependenciasImportacao", modulo: "app/api/admin/inteligencia/importacoes/composicao", tipo: "SESSAO_ADMIN", liga: [GATEWAY_IA],
    consumidor: { ref: "lib/inteligencia/importacao/revisao#atenderImportacao", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (importações): herda autenticar de dependenciasGateway.",
  },
  {
    nome: "dependenciasOperacao", modulo: "app/api/admin/inteligencia/operacoes/composicao", tipo: "SESSAO_ADMIN", liga: [GATEWAY_IA],
    consumidor: { ref: "lib/inteligencia/acoes/operacoes#atenderOperacao", parametro: 1, propriedades: ["autenticar"] },
    motivo: "IA (operações): herda autenticar de dependenciasGateway.",
  },
  {
    nome: "dependenciasPreparacao", modulo: "app/api/admin/inteligencia/operacoes/composicao", tipo: "SESSAO_ADMIN", liga: [ADMIN],
    consumidor: { ref: "lib/inteligencia/acoes/preparacoes#atenderPreparacao", parametro: 1, propriedades: ["noEscopo", "concluir"] },
    motivo: "IA (preparação): noEscopo e concluir chamam exigirApiAdminCrmDisponivel; atenderPreparacao só age por eles.",
  },
  // ---- Sessão da família ---------------------------------------------------------------------------------------------
  {
    nome: "lerSessao", modulo: "lib/area-familia/acesso", tipo: "SESSAO_FAMILIA", liga: [],
    motivo: "Primitiva chamada direto pelas rotas da Área da família (cookie da sessão da festa).",
  },
  {
    nome: "abrirSessaoDaRequisicao", modulo: "lib/pre-reserva/http-familia", tipo: "SESSAO_FAMILIA",
    liga: ["lib/pre-reserva/acesso-pedido#abrirSessaoMeuPedido", "lib/pre-reserva/acesso-pedido#exigirSessaoMeuPedido"],
    motivo: "Meu pedido: abre o token assinado do cookie e recusa sessão ausente, vencida ou de outra empresa.",
  },
  // ---- Sessão do aplicativo do freelancer (M02-F5a) --------------------------------------------------------------------
  {
    nome: "exigirSessaoApp", modulo: "lib/equipe-app/sessao", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#lerSessaoApp"],
    motivo: "Recusa (401) sessão do aplicativo ausente, encerrada ou vencida.",
  },
  {
    nome: "consultarApp", modulo: "lib/equipe-app/leitura", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#exigirSessaoApp"],
    motivo: "Leitura do aplicativo: exige a sessão e só devolve o que os vínculos abertos nela alcançam.",
  },
  {
    nome: "atualizarDadosDoApp", modulo: "lib/equipe-app/conta", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#exigirSessaoApp"],
    motivo: "Correção dos próprios dados: exige a sessão, travada, e só muda a pessoa dela.",
  },
  {
    nome: "consultarHistoricoDoApp", modulo: "lib/equipe-app/historico", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#exigirSessaoApp"],
    motivo: "Histórico e notas do aplicativo: exige a sessão e só devolve os buffets abertos nela.",
  },
  {
    nome: "comandarHistoricoDoApp", modulo: "lib/equipe-app/historico", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#exigirSessaoApp"],
    motivo: "Registro e contestação pela pessoa: exige a sessão, travada, e só alcança escalas dos vínculos abertos nela.",
  },
  {
    nome: "responderConvitePeloApp", modulo: "lib/equipe-app/convite", tipo: "SESSAO_EQUIPE", liga: ["lib/equipe-app/sessao#lerSessaoApp"],
    motivo: "Convite pela conta do aplicativo (tela B, B1b): lê a sessão sem travar (ordem prestador → pessoa), recusa (401) ausente ou vencida, só alcança convites dos vínculos abertos nela e revalida a sessão travada antes de gravar.",
  },
  // ---- Webhooks com assinatura e chamadas agendadas com segredo ------------------------------------------------------
  {
    nome: "receberWebhookAsaas", modulo: "lib/assinatura/webhook-asaas", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Asaas: token do webhook conferido em tempo constante.",
  },
  {
    nome: "receberWebhookPix", modulo: "lib/pagamentos/pix/parcela/webhook", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Pix das parcelas (166): código da conexão por hash e token do webhook da conta do buffet conferido em tempo constante.",
  },
  {
    nome: "receberWebhookMeta", modulo: "lib/integracoes/meta/webhook", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Meta: HMAC-SHA256 do corpo (X-Hub-Signature-256) em tempo constante.",
  },
  {
    nome: "verificarWebhookMeta", modulo: "lib/integracoes/meta/webhook", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Meta (GET de verificação): verify_token em tempo constante.",
  },
  {
    nome: "receiveGupshupWebhook", modulo: "lib/integracoes/gupshup/webhook", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Gupshup: segredo do webhook em tempo constante.",
  },
  {
    nome: "receberWebhookResend", modulo: "lib/assinatura/renovacao-entrega", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Resend: assinatura Svix (HMAC-SHA256) em tempo constante.",
  },
  {
    nome: "assinaturaConfere", modulo: "lib/marketing/automacoes/transporte", tipo: "WEBHOOK_ASSINATURA", liga: [TEMPO_CONSTANTE],
    motivo: "Retorno do transporte simulado de automações: HMAC em tempo constante.",
  },
  {
    nome: "secretMatches", modulo: "lib/integracoes/gupshup/webhook", tipo: "CRON_SEGREDO", liga: [TEMPO_CONSTANTE],
    motivo: "Chamadas agendadas (cron do Render): segredo do cabeçalho comparado em tempo constante.",
  },
  // ---- Links públicos com token conferido em tempo constante ---------------------------------------------------------
  {
    nome: "lerArquivoPublico", modulo: "lib/whatsapp/atendimento/arquivos-publico", tipo: "TOKEN_PUBLICO", liga: [TEMPO_CONSTANTE],
    motivo: "Arquivo do atendimento para o provedor baixar: id + token de 32 bytes em tempo constante.",
  },
  // ---- MCP (Bearer OAuth) ----------------------------------------------------------------------------------------------
  {
    nome: "transporteMcp", modulo: "app/api/mcp/dependencias", tipo: "OAUTH_BEARER", liga: ["lib/integracoes/mcp/servidor#criarTransporteMcp"],
    motivo: "Canal MCP: monta o transporte que confere o Bearer a cada pedido.",
  },
  {
    nome: "criarTransporteMcp", modulo: "lib/integracoes/mcp/servidor", tipo: "OAUTH_BEARER", liga: ["lib/integracoes/oauth/servico#verificarAcesso"],
    motivo: "Transporte MCP: verificarAcesso (Bearer) antes de qualquer ferramenta.",
  },
];

/** Categorias fechadas das rotas sem guarda de sessão nem outra guarda registrada. */
export const CATEGORIAS_ISENTAS = {
  PUBLICO_POR_DESENHO: "Página ou API pública por desenho do produto (site, cotação, agenda pública), sem dado de outra pessoa.",
  FLUXO_DE_ENTRADA: "Etapa que cria a credencial (login, cadastro, convite, recuperação, desafio de identidade); não tem sessão ainda.",
  PUBLICO_POR_TOKEN: "Acesso por token/código conferido dentro do serviço, mais de um nível abaixo da rota (não verificável por este teste).",
  OAUTH_PUBLICO: "Pontas públicas do protocolo OAuth (metadados, authorize, token) e as respostas 405 dos demais métodos.",
  SAUDE: "Saúde e diagnóstico, sem dado de negócio.",
} as const;
export type CategoriaIsenta = keyof typeof CATEGORIAS_ISENTAS;

export type Isenta = { arquivo: string; metodo: MetodoHttp; categoria: CategoriaIsenta; motivo: string };

/**
 * Handlers sem guarda registrada. Só pode DIMINUIR: o teste falha se uma entrada aponta para handler inexistente ou que
 * já chama uma guarda registrada. Acrescentar pede revisão de classe A.
 */
const OAUTH_405 = "Responde 405 pelo agregado A10 do OAuth; não lê nem grava dado.";

export const ISENTAS: readonly Isenta[] = [
  // ---- OAuth público (canal MCP) ----
  { arquivo: "app/.well-known/oauth-authorization-server/route.ts", metodo: "GET", categoria: "OAUTH_PUBLICO", motivo: "Metadados do servidor OAuth (RFC 8414), estáticos." },
  { arquivo: "app/.well-known/oauth-protected-resource/[[...caminho]]/route.ts", metodo: "GET", categoria: "OAUTH_PUBLICO", motivo: "Metadados do recurso protegido (RFC 9728), estáticos." },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "GET", categoria: "OAUTH_PUBLICO", motivo: "Início da autorização: público pelo protocolo; canal desligado ⇒ 503; limites por origem e cliente." },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "POST", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "PUT", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "PATCH", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "DELETE", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/authorize/route.ts", metodo: "OPTIONS", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "POST", categoria: "OAUTH_PUBLICO", motivo: "Token endpoint: público pelo protocolo; prova é o código + PKCE conferidos no serviço OAuth." },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "GET", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "PUT", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "PATCH", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "DELETE", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  { arquivo: "app/api/mcp/oauth/token/route.ts", metodo: "OPTIONS", categoria: "OAUTH_PUBLICO", motivo: OAUTH_405 },
  // ---- Fluxos de entrada (criam a credencial) ----
  { arquivo: "app/api/acesso/convite/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Aceite de convite de acesso: token do convite + origem; limite por origem no serviço." },
  { arquivo: "app/api/acesso/recuperacao/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Pedido de recuperação de senha: origem + chave de recuperação pública ligada; limites no serviço." },
  { arquivo: "app/api/acesso/redefinir/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Nova senha com o token de recuperação; origem conferida." },
  { arquivo: "app/api/acesso/equipe/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Convite da equipe (M02-F2): segredo do link no corpo, conferido pelo hash no serviço; chave EQUIPE_ENABLED antes de tudo, origem e limite por origem." },
  { arquivo: "app/equipe-app/api/entrada/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Entrada no aplicativo do freelancer (M02-F5a): segredo do link pessoal no corpo, conferido pelo hash no serviço; chave EQUIPE_APP_ENABLED, origem e limite." },
  { arquivo: "app/equipe-app/api/pedido/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Pedido de cadastro do freelancer (M02-F5b): código divulgado pelo buffet no corpo; só devolve o nome do buffet e não cria conta nem acesso; origem e limite conferidos; chave EQUIPE_APP_ENABLED." },
  { arquivo: "app/equipe-app/api/sair/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Saída do aplicativo do freelancer: encerra a sessão do próprio cookie e o apaga; sem sessão válida só apaga o cookie; origem conferida." },
  { arquivo: "app/equipe-app/api/conta/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Prévia e exclusão da própria conta do aplicativo do freelancer: a sessão do cookie decide a pessoa (comandarConta → lerSessaoApp; sem sessão válida, 401); origem conferida, limite por origem e por conta; só com a conta inteira aberta no aparelho e a data de nascimento." },
  { arquivo: "app/equipe-app/manifest.webmanifest/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Manifesto do aplicativo do freelancer: estático, sem dado pessoal; chave EQUIPE_APP_ENABLED." },
  { arquivo: "app/equipe-app/sw.js/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Service worker do aplicativo do freelancer: só a tela sem conexão, sem dado pessoal nem cache; chave EQUIPE_APP_ENABLED." },
  { arquivo: "app/api/cadastro/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Situação do cadastro público, preço e versão dos documentos legais; sem dado pessoal." },
  { arquivo: "app/api/cadastro/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Pedido de cadastro de empresa: origem, cadastro ligado e trava de pedidos no serviço." },
  { arquivo: "app/api/cadastro/confirmar/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Confirmação do cadastro pelo código enviado; origem conferida." },
  { arquivo: "app/api/identidade/consultar-cpf/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Início da prova de identidade da família (CPF); limite público e escopo da empresa." },
  { arquivo: "app/api/identidade/iniciar-desafio/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Envio do código de identidade; limite público e escopo da empresa." },
  { arquivo: "app/api/identidade/confirmar-codigo/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Confirmação do código de identidade; limite no banco por origem." },
  { arquivo: "app/api/identidade/receber-por-email/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Reenvio do código por e-mail; limite público e no banco." },
  { arquivo: "app/api/identidade/solicitar-recuperacao/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Recuperação do contato da identidade; limite público e escopo da empresa." },
  { arquivo: "app/api/meu-pedido/entrada/iniciar/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Entrada no Meu pedido (envio do código); origem e limite por rotaMeuPedido." },
  { arquivo: "app/api/meu-pedido/entrada/confirmar/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Confirmação do código do Meu pedido; origem e limite de identidade por rotaMeuPedido." },
  { arquivo: "app/api/meu-pedido/sair/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Saída do Meu pedido: só apaga o cookie; origem conferida por rotaMeuPedido." },
  { arquivo: "app/b/[empresa]/minha-festa/api/iniciar/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Entrada na Área da família (envio do código); origem, chave ligada e limite." },
  { arquivo: "app/b/[empresa]/minha-festa/api/confirmar/route.ts", metodo: "POST", categoria: "FLUXO_DE_ENTRADA", motivo: "Confirmação do código da Área da família; origem, chave ligada e limite." },
  // ---- Acesso por token/código conferido no serviço ----
  { arquivo: "app/api/identidade/contexto/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Dados do cliente comprovado pelo provaToken (identidade), conferido no serviço de identidade." },
  { arquivo: "app/api/contratos/[contratoId]/acesso/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Contrato público: token de acesso do link + documento, conferidos no serviço do contrato." },
  { arquivo: "app/api/contratos/[contratoId]/contexto/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Contrato público: provaToken + acessoToken conferidos no serviço." },
  { arquivo: "app/api/contratos/[contratoId]/aceite/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Assinatura do contrato pela família: provaToken + acessoToken conferidos no serviço." },
  { arquivo: "app/api/contratos/[contratoId]/comprovante/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Comprovante de assinatura: tokens conferidos no serviço." },
  { arquivo: "app/api/contratos/[contratoId]/pdf/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "PDF do contrato: provaToken + acessoToken conferidos no serviço." },
  { arquivo: "app/api/contratos/[contratoId]/resumo/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Resumo do contrato: provaToken + acessoToken conferidos no serviço." },
  { arquivo: "app/api/contratos/[contratoId]/identidade/iniciar/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Desafio de identidade do contrato: token de acesso + limite no banco." },
  { arquivo: "app/api/contratos/[contratoId]/identidade/receber-por-email/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Código do contrato por e-mail: token de acesso + limites público e no banco." },
  { arquivo: "app/api/convites/cliente/route.ts", metodo: "GET", categoria: "PUBLICO_POR_TOKEN", motivo: "Editor de convite da família: Bearer do editor conferido no serviço de convites." },
  { arquivo: "app/api/convites/cliente/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Editor de convite da família: Bearer conferido antes do limite e da escrita; origem conferida." },
  { arquivo: "app/api/convites/publico/[token]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_TOKEN", motivo: "Convite publicado: token público do convite no caminho." },
  { arquivo: "app/api/convites/publico/[token]/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Confirmação de presença: token público do convite, origem e limite." },
  { arquivo: "app/api/propostas/abrir/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Proposta de fechamento: código da proposta no endereço, chave ligada e limite público." },
  { arquivo: "app/api/propostas/concluir/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Conclusão da proposta: código reconferido sob trava, chave ligada e limite público." },
  { arquivo: "app/api/satisfacao/abrir/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Pesquisa de satisfação: token com HMAC conferido no serviço, origem e limite por origem." },
  { arquivo: "app/api/satisfacao/responder/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Resposta da pesquisa: token com HMAC conferido no serviço, origem e limite." },
  { arquivo: "app/api/satisfacao/sair/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Descadastro das pesquisas: token com HMAC conferido no serviço, origem e limite." },
  // ---- Público por desenho ----
  { arquivo: "app/api/disponibilidade/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Agenda pública da empresa do endereço; limite público e de consultas simultâneas." },
  { arquivo: "app/api/fechamentos/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Pedido público de reserva (site do buffet); limite público, revalidação da agenda e identidade." },
  { arquivo: "app/api/fechamentos/adicionais/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Adicionais do pacote na cotação pública; limite público." },
  { arquivo: "app/api/fechamentos/catalogo/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Cardápio do pacote na cotação pública; limite público." },
  { arquivo: "app/api/fechamentos/cotacao/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Cálculo da cotação pública (sem gravação); limite público." },
  { arquivo: "app/api/fechamentos/pacotes/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Pacotes e preços públicos do dia; limite público." },
  { arquivo: "app/api/fechamentos/tabela-pacotes/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "PDF público da tabela de pacotes da instalação." },
  { arquivo: "app/api/fechamentos/tabela-pacotes/route.ts", metodo: "HEAD", categoria: "PUBLICO_POR_DESENHO", motivo: "Existência do PDF público da tabela de pacotes." },
  { arquivo: "app/b/[empresa]/cardapio/[[...categoria]]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Cardápio público da empresa (HTML); limite público." },
  { arquivo: "app/api/publico/visitas/horarios/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Horários livres para visitar o buffet, sem dado de outra pessoa; chave VISITAS_ENABLED e limite público." },
  { arquivo: "app/api/publico/visitas/pedir/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Pedido de visita da família; chave VISITAS_ENABLED, limite próprio, horário reconferido sob trava." },
  { arquivo: "app/api/publico/visitas/pedido/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Situação do pedido de visita: token do link no corpo, conferido pelo hash e pela empresa do endereço." },
  { arquivo: "app/api/publico/visitas/responder/route.ts", metodo: "POST", categoria: "PUBLICO_POR_TOKEN", motivo: "Aceitar, trocar ou cancelar a visita: token do link no corpo, conferido pelo hash e pela empresa; limite próprio." },
  { arquivo: "app/api/publico/saloes/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Lista pública de salões da empresa do endereço." },
  { arquivo: "app/api/publico/saloes/[salaoId]/fotos/[fotoId]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Foto pública de salão." },
  { arquivo: "app/api/publico/marketing/[slug]/contato/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Formulário de contato do site publicado; origem e limite por site." },
  { arquivo: "app/api/publico/marketing/site-kidmais/evento/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Clique de campanha do site institucional; limite de ingestão." },
  { arquivo: "app/api/endereco/consultar-cep/route.ts", metodo: "POST", categoria: "PUBLICO_POR_DESENHO", motivo: "Consulta de CEP no ViaCEP para formulários públicos; atrás de chave de ambiente." },
  { arquivo: "app/s/[slug]/c/[codigo]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Clique de campanha do site publicado (redireciona)." },
  { arquivo: "app/s/[slug]/imagens/[imagemId]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Imagem do site publicado." },
  { arquivo: "app/s/[slug]/sitemap.xml/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Sitemap do site publicado." },
  { arquivo: "app/s/[slug]/whatsapp/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Botão de WhatsApp do site publicado (redireciona)." },
  { arquivo: "app/sd/[host]/c/[codigo]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Clique de campanha via domínio próprio confirmado." },
  { arquivo: "app/sd/[host]/imagens/[imagemId]/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Imagem do site via domínio próprio confirmado." },
  { arquivo: "app/sd/[host]/robots.txt/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "robots.txt do domínio próprio confirmado." },
  { arquivo: "app/sd/[host]/sitemap.xml/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Sitemap do domínio próprio confirmado." },
  { arquivo: "app/sd/[host]/whatsapp/route.ts", metodo: "GET", categoria: "PUBLICO_POR_DESENHO", motivo: "Botão de WhatsApp via domínio próprio confirmado." },
  // ---- Saúde ----
  { arquivo: "app/api/health/route.ts", metodo: "GET", categoria: "SAUDE", motivo: "Health check do Render (prontidão do banco e do ambiente), sem dado de negócio." },
  { arquivo: "app/api/endereco-atual/route.ts", metodo: "GET", categoria: "SAUDE", motivo: "Diagnóstico da troca de host, sem banco, cookies nem valor de variável." },
];
