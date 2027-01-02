import { erroParaLog } from "../db/erro-seguro.ts";
import { ehMetodoHttp } from "./contexto.ts";

/**
 * Tabela de eventos do logger (observabilidade 6b-2b, 13/12/2026). Cada evento é o par `prefixo + evento` e declara
 * as suas chaves; o nome da chave escolhe o validador, de LISTA FECHADA (não existe validador de texto livre):
 *
 * - `erro`: saída de erroParaLog (lib/db/erro-seguro.ts), nunca a mensagem;
 * - `status`: inteiro; null só nos eventos com `aceitaNulo` (os três da 6b-1), nos demais null vira `[omitido]`;
 * - `codigo`: texto no formato estrito CODIGO (`^[A-Z][A-Z0-9_]{0,59}$`, sem 8 dígitos seguidos);
 * - `motivo`: um dos literais da enumeração `motivos` declarada no próprio evento (6b-2c: também códigos em maiúsculas,
 *   quando o tipo de origem já é uma união de códigos, como `'COMPENSADA' | 'SUBSTITUIDA_POR_PENDENCIA'`).
 *   O aviso `[Venda]` também aceita `SQLSTATE_` seguido de cinco caracteres alfanuméricos maiúsculos;
 * - `gatilho`: somente os quatro códigos que iniciam a verificação automática de venda;
 * - `metodo` e `ms`: só nos eventos que já existiam na 6b-1 (`[Kidmais requisição] lenta` e os funis de
 *   lib/http/erros-do-servidor.ts), que continuam com as quatro chaves de antes (`metodo`, `status`, `ms`, `erro`) e
 *   aceitam null em `metodo`, `status` e `ms` (`aceitaNulo`), como na 6b-1. 6c-1: `ms` também nos dois eventos `[db]`
 *   (consulta lenta e espera por conexão), inteiro e sem null;
 * - 6c-1 (`[db]`): `via` (pool|transacao), `tipo` (SELECT|INSERT|UPDATE|DELETE|WITH|outro), `consulta` (12 hexadecimais
 *   minúsculos do SHA-256 do SQL, `^[0-9a-f]{12}$`) e `resultado` (ok|erro|cancelada), cada um por enumeração/formato
 *   fechado. Nunca o SQL, parâmetros nem mensagem de erro (lib/log/consulta-lenta.ts);
 * - 6b-2d (`[Atendimento WhatsApp]`): `falha`, o motivo já em código do atendimento (motivoSeguro, códigos do aviso à
 *   equipe e do funil, causas da transcrição), no formato FALHA: até 120 caracteres, partes `[A-Z0-9_]+` separadas por
 *   `:` (inclusive SQLSTATE puro) ou `ERRO_<NomeDoErro>`, sem 8 dígitos seguidos; e `quantidade`, inteiro de 0 a 9999.
 * - 6b-2e-1 (`[Kidmais MCP]`): nenhuma chave nova; `motivo` por enumeração (códigos do 503 do canal, nomes das ferramentas
 *   na auditoria e categorias da falha de leitura do OAuth), `codigo`, `status` e `erro` pelos validadores de sempre.
 * - 6b-2e-2 (`[Kidmais IA]` e `[meta]`): nenhuma chave nova; `motivo` por enumeração (rótulo da leitura de documento e
 *   `finish_reason` da resposta sem texto), `codigo` (etapa), `falha` (1º problema ou 1º caminho aparado, em código) e
 *   `quantidade` pelos validadores de sempre.
 *
 * Um evento pode declarar zero chaves (6b-2c: linha sem valor variável, como `[creditos] resultado do estorno não
 * gravado`): sai só com o contexto, como o evento fora da tabela, mas o par fica declarado (a regra dos testes exige).
 *
 * Valor fora do validador sai como `[omitido]`; chave não declarada no evento é descartada; evento fora da tabela sai
 * só com o contexto (`req`, `rota`, `empresa`), sem nenhum campo. `req`, `rota` e `empresa` nunca são chaves de
 * evento: saem só do contexto (lib/log/registro.ts).
 *
 * Prefixos: os prefixos desta tabela formam a lista declarada de prefixos aceitos (PREFIXOS_DECLARADOS), além do
 * formato `[Kidmais …]`. Nenhum prefixo é renomeado: o evento repete o texto que a linha já tinha, sem o valor
 * variável (que passa para `status`, `codigo` ou `motivo`).
 *
 * Evento novo: acrescente a entrada aqui (prefixo e evento literais, chaves na ordem em que devem sair, enumeração se
 * houver `motivo`) e chame `registrar("<prefixo>", "<evento>", { ... })` com os mesmos literais. O teste
 * lib/log/eventos.test.ts reprova chamada com par fora da tabela em qualquer arquivo do servidor (6b-2c; na 6b-2b, só
 * em app/api), e a catraca do console
 * (lib/arquitetura/console-no-servidor.test.ts) reprova `console.*` novo. Como em lib/log/registro.ts, import relativo
 * com `.ts` (os crons carregam fora do Next). Nunca lança.
 */

export const OMITIDO = "[omitido]";

export type ChaveDoEvento = "erro" | "status" | "codigo" | "motivo" | "metodo" | "ms" | "via" | "tipo" | "consulta" | "resultado" | "falha" | "quantidade" | "gatilho";

/** 6c-1: enumerações fechadas das chaves do `[db]` (as mesmas uniões de lib/db/observador-de-consulta.ts). */
export const VIAS_DA_CONSULTA = ["pool", "transacao"] as const;
export const TIPOS_DE_CONSULTA = ["SELECT", "INSERT", "UPDATE", "DELETE", "WITH", "outro"] as const;
export const RESULTADOS_DA_CONSULTA = ["ok", "erro", "cancelada"] as const;
/** 12 primeiros hexadecimais (minúsculos) do SHA-256 do texto do SQL. */
export const HASH_DA_CONSULTA = /^[0-9a-f]{12}$/;
const pertence = (lista: readonly string[], valor: unknown) => typeof valor === "string" && lista.includes(valor);

export type DeclaracaoDeEvento = Readonly<{
  prefixo: string;
  evento: string;
  /** Chaves aceitas, na ordem em que saem na linha (depois de `req` e `rota`, antes de `empresa`). */
  chaves: readonly ChaveDoEvento[];
  /** Enumeração fechada de `motivo` (obrigatória se, e só se, `motivo` está em `chaves`). */
  motivos?: readonly string[];
  /** Permite um SQLSTATE no campo `motivo`, além dos literais declarados. */
  aceitaSqlstate?: true;
  /** Só nos eventos da 6b-1: `metodo`, `status` e `ms` aceitam null (ex.: status null de rota que lançou). */
  aceitaNulo?: true;
}>;

/** Código de aplicação: maiúsculas, dígitos e `_`, começando por letra; até 60 caracteres. */
export const CODIGO = /^[A-Z][A-Z0-9_]{0,59}$/;

/**
 * 6b-2d: motivo de falha em código, com as formas que o atendimento produz: `ATENDIMENTO_MODELO_INDISPONIVEL:HTTP_4XX`,
 * `SQLSTATE_23505`, `23505` e `ERRO_TypeError` (lib/whatsapp/atendimento/motivo-falha.ts). O tamanho (até 120) e a recusa
 * de 8 dígitos seguidos (telefone, CPF) são conferidos junto, em falhaValida.
 */
export const FALHA = /^(?:[A-Z0-9_]+(?::[A-Z0-9_]+)*|ERRO_[A-Za-z0-9_]+)$/;
export const TAMANHO_MAXIMO_FALHA = 120;
const falhaValida = (valor: unknown) =>
  typeof valor === "string" && valor.length <= TAMANHO_MAXIMO_FALHA && FALHA.test(valor) && !/\d{8}/.test(valor);
/** 6b-2d: teto de `quantidade` (contagem pequena de um lote; número maior não é contagem). */
export const QUANTIDADE_MAXIMA = 9999;

/** Motivos fixos das recusas da disponibilidade (app/api/disponibilidade/route.ts). */
export const MOTIVOS_RECUSA_DISPONIBILIDADE = [
  "fila cheia",
  "pedido cancelado antes da admissão",
  "consulta cancelada pelo cliente",
] as const;

/**
 * 6b-2c: motivos de `indisponivelArea` (lib/area-familia/http.ts, tipo MotivoIndisponivelArea). Os dois da migration
 * eram "ações da família indisponíveis (migration 125 ausente)" e "troca de festa indisponível (migration 156 ausente)":
 * o texto fixo fica, com " - " no lugar dos parênteses (a enumeração não aceita parênteses).
 */
export const MOTIVOS_AREA_FAMILIA_INDISPONIVEL = [
  "pepper da identidade ausente",
  "envio de código indisponível",
  "ações da família indisponíveis - migration 125 ausente",
  "troca de festa indisponível - migration 156 ausente",
  // C2: recusas 503 da emissão da cobrança Pix pela família.
  "EMISSAO_DESLIGADA",
  "EMISSAO_SUSPENSA",
  "PIX_INDISPONIVEL",
  "PIX_NAO_CONECTADO",
  "PROVEDOR_RECUSOU",
] as const;

// 6b-2c: enumerações tiradas dos tipos de hoje (uniões de literais no TypeScript), sem acrescentar nem tirar valor.
// Códigos em maiúsculas do domínio também valem como motivo; o validador é igualdade exata com a enumeração.
/** `motivo` de atualizarIntencao (lib/assinatura/cobranca.ts). */
export const MOTIVOS_INTENCAO_COBRANCA = ["CRIACAO_RECUSADA", "CRIACAO_SEM_RESPOSTA"] as const;
/** `motivo` de encerrarSeguro (lib/assinatura/cobranca.ts). */
export const MOTIVOS_ENCERRAR_PENDENCIAS = ["COMPENSADA", "SUBSTITUIDA_POR_PENDENCIA"] as const;
/** MotivoPendencia (lib/assinatura/reconciliacao-contratacao.ts). */
export const MOTIVOS_PENDENCIA_COBRANCA = [
  "CRIACAO_EM_CURSO",
  "CRIACAO_CONFIRMADA_SEM_VINCULO",
  "CRIACAO_SEM_RESPOSTA",
  "COMMIT_INCERTO",
  "COMPENSACAO_FALHOU",
  "VINCULO_DUVIDOSO",
  "COMPENSACAO_PRESERVADA",
  "ASSINATURAS_AMBIGUAS",
] as const;
/** ResultadoRemocao["resultado"] (lib/assinatura/reconciliacao-contratacao.ts). */
export const MOTIVOS_RESULTADO_REMOCAO = ["CONFIRMADA", "AUSENTE", "RECUSADA", "DESCONHECIDA"] as const;
/** SituacaoEmail de envio que não deu certo, como o tipo fica estreitado na linha (lib/assinatura/devolucao-registro.ts). */
export const MOTIVOS_EMAIL_NAO_ENVIADO = ["FALHOU", "NAO_CONFIGURADO"] as const;
/** ResultadoFalhaEntrega nos três casos que viram aviso (lib/assinatura/renovacao-entrega.ts). */
export const MOTIVOS_FALHA_ENTREGA_NAO_APLICADA = ["ESTADO_NAO_ELEGIVEL", "AMBIGUO", "AVISO_NAO_ELEGIVEL"] as const;
/** MotivoTravaFechada (lib/assinatura/trava-cobranca.ts). */
export const MOTIVOS_TRAVA_COBRANCA = [
  "BANCO_DESCONHECIDO",
  "BANCO_PRODUCTION",
  "SERVICO_PRODUCTION",
  "DEPLOY_PRODUCTION",
  "AMBIENTE_NAO_RECONHECIDO",
] as const;

// 6b-2d: motivos do atendimento no WhatsApp, com os literais dos tipos de origem.
/** `motivo` de anomalia (lib/whatsapp/atendimento/multiempresa.ts). */
export const MOTIVOS_STATUS_NAO_APLICADO = ["COLISAO_DETECTADA", "MARCA_VIGENTE", "ECO_COM_ID_DE_SAIDA"] as const;
/** `motivo` de cancelarEntrada e do encaminhamento sem modelo (lib/whatsapp/atendimento/worker.ts). */
export const MOTIVOS_ENTRADA_CANCELADA = ["PORTAO_ANTES_DO_MODELO", "PORTAO_ENCAMINHAMENTO"] as const;
/** ModoEntendimento["motivo"] quando o modo é REGRAS (lib/whatsapp/atendimento/configuracao.ts). */
export const MOTIVOS_MODO_REGRAS = ["PADRAO_REGRAS", "SEM_AUTORIZACAO_R6", "SEM_LISTA_DE_CONTATOS"] as const;

// 6b-2e-1: canal MCP e OAuth (lib/integracoes/mcp/servidor.ts, app/api/mcp/dependencias.ts e lib/integracoes/oauth).
/**
 * `motivo` de indisponivel() (lib/integracoes/mcp/servidor.ts, que recebe esta união): códigos no lugar dos 5 textos de
 * antes, na ordem "canal desligado ou sem URL configurada", "leituras simultâneas no teto", "schema do canal ausente",
 * "verificação do acesso falhou" e "verificação do acesso indisponível".
 */
export const MOTIVOS_MCP_INDISPONIVEL = [
  "CANAL_DESLIGADO",
  "LEITURAS_NO_TETO",
  "SCHEMA_AUSENTE",
  "VERIFICACAO_FALHOU",
  "VERIFICACAO_INDISPONIVEL",
] as const;
/**
 * `motivo` da auditoria não gravada: EventoFerramenta["capacidade"] (lib/integracoes/mcp/ferramentas.ts), união fechada de
 * FERRAMENTAS_MCP, das duas do follow-up e de FERRAMENTAS_CONVERSAO. Não se importa de lá (o logger não carrega o canal);
 * lib/log/eventos.test.ts confere que a lista é igual à do tipo.
 */
export const MOTIVOS_CAPACIDADE_MCP = [
  "kidmais_consultar_agenda",
  "kidmais_consultar_recebiveis_resumo",
  "kidmais_buscar_conhecimento",
  "kidmais_obter_trecho",
  "kidmais_consultar_agenda_periodo",
  "kidmais_consultar_datas_livres",
  "kidmais_consultar_contratos_pendentes",
  "kidmais_consultar_recebiveis_familias",
  "kidmais_consultar_festa",
  "iafest_atualizar_followup",
  "iafest_listar_followup",
  "iafest_consultar_conversao_campanhas",
  "iafest_detalhar_conversao_campanhas",
] as const;
/**
 * As 6 categorias de categoriaDaFalhaDeLeitura (lib/integracoes/oauth/conexoes.ts, que deriva o tipo de retorno daqui).
 * Ficam aqui, e não em conexoes.ts, porque conexoes.ts importa o logger: o contrário faria um ciclo.
 */
export const CATEGORIAS_FALHA_DE_LEITURA = [
  "PRAZO_DA_APLICACAO",
  "VAGA_OCUPADA",
  "SCHEMA_AUSENTE",
  "CONSULTA_CANCELADA",
  "TRAVA_INDISPONIVEL",
  "OUTRA",
] as const;

// 6b-2e-2: leitura de documentos pela IA, resposta sem texto do provedor e lead do pedido público.
/**
 * `motivo` da leitura de documento: os rótulos de validarLeitura (lib/inteligencia/documentos/validar-leitura.ts, que
 * deriva daqui o tipo do parâmetro `rotulo`), passados por documentos/modelo-contrato.ts e documentos/tabela-precos.ts.
 */
export const ROTULOS_LEITURA_DOCUMENTO = ["modelo de contrato", "tabela de preços"] as const;
/**
 * `motivo` da resposta sem texto (lib/inteligencia/modelos/openai-compativel.ts): os valores de `finish_reason` do Chat
 * Completions. Outro valor, ou ausente, vira `[omitido]`.
 */
export const MOTIVOS_RESPOSTA_SEM_TEXTO = ["stop", "length", "content_filter", "tool_calls", "function_call"] as const;

const SO_ERRO: readonly ChaveDoEvento[] = ["erro"];
/** 6b-2c: linha sem valor variável; sai só com o contexto, mas o par fica declarado. */
const SEM_CHAVES: readonly ChaveDoEvento[] = [];
const GATILHOS_VERIFICACAO_VENDA = ["ASSINATURA_OTP", "ASSINATURA_PAPEL_CLIENTE", "ALTERACAO_FINANCEIRA", "CRONOGRAMA_REPROGRAMADO"] as const;
const SQLSTATE = /^SQLSTATE_[0-9A-Z]{5}$/;

const SO_FALHA: readonly ChaveDoEvento[] = ["falha"];
const CHAVES_6B1: readonly ChaveDoEvento[] = ["metodo", "status", "ms", "erro"];

/** A tabela. A ordem é a do arquivo de origem; o par `prefixo + evento` não se repete. */
/** Limpeza por prazo dos profissionais: uma linha por resultado do ciclo, só com a contagem (lib/equipe/limpeza-prazo-embutida.ts). */
export const RESULTADOS_LIMPEZA_EQUIPE = ["ANALISADOS", "EMPRESAS", "FALHAS", "NO_PRAZO", "ESCALADO", "CONVITE_ABERTO", "NO_APLICATIVO", "NUNCA_TRABALHOU", "TRABALHOU"] as const;

export const EVENTOS: readonly DeclaracaoDeEvento[] = [
  // 6b-1: eventos que já existiam (lib/log/rota.ts e os funis de lib/http/erros-do-servidor.ts).
  { prefixo: "[Kidmais requisição]", evento: "lenta", chaves: CHAVES_6B1, aceitaNulo: true },
  { prefixo: "[Kidmais requisição]", evento: "erro não tratado", chaves: CHAVES_6B1, aceitaNulo: true },
  { prefixo: "[Kidmais processo]", evento: "rejeição não tratada", chaves: CHAVES_6B1, aceitaNulo: true },

  // 6b-2b: lote piloto de app/api (33 linhas em 27 arquivos).
  { prefixo: "[PerfilEmpresa]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[UsuariosAdmin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contratos PDF Admin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Resumo Contratação PDF Admin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contratos API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Revisão comercial]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Festa]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "configuração ausente", chaves: ["status", "codigo"] },
  { prefixo: "[Kidmais IA]", evento: "leitura do contrato indisponível", chaves: ["status", "erro"] },
  { prefixo: "[Kidmais IA]", evento: "leitura do contrato falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais IA]", evento: "leitura da tabela indisponível", chaves: ["status", "erro"] },
  { prefixo: "[Kidmais IA]", evento: "leitura da tabela falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contrato Público]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais contratos]", evento: "contrato com assinaturas não gravado", chaves: SO_ERRO },
  {
    prefixo: "[Kidmais Disponibilidade API]",
    evento: "recusa",
    chaves: ["motivo", "status", "codigo"],
    motivos: MOTIVOS_RECUSA_DISPONIBILIDADE,
  },
  { prefixo: "[Kidmais Disponibilidade API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Endereço API]", evento: "erro ao consultar CEP", chaves: SO_ERRO },
  { prefixo: "[Kidmais Fechamentos API]", evento: "diagnóstico da preferência falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais Fechamentos API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao confirmar código", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro ao carregar contexto validado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao iniciar desafio", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao enviar o código por e-mail", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro ao solicitar recuperação", chaves: SO_ERRO },
  { prefixo: "[Asaas webhook]", evento: "serviço respondeu", chaves: ["status"] },
  { prefixo: "[Asaas webhook]", evento: "falha ao registrar", chaves: SO_ERRO },
  // Pix das parcelas pela conta Asaas do buffet (166): lib/pagamentos/pix/parcela/log.ts e app/api/integracoes/pix/asaas/[codigo].
  { prefixo: "[Pix parcelas]", evento: "recebimento confirmado pela equipe", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "confirmação recusada - vai para conferir", chaves: ["codigo"] },
  { prefixo: "[Pix parcelas]", evento: "emissão falhou", chaves: ["codigo"] },
  { prefixo: "[Pix parcelas]", evento: "pendência aberta - vai para conferir", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "conciliação falhou", chaves: ["codigo"] },
  { prefixo: "[Pix parcelas]", evento: "ciclo falhou", chaves: ["codigo"] },
  { prefixo: "[Pix parcelas]", evento: "aviso falhou", chaves: ["codigo"] },
  { prefixo: "[Pix parcelas]", evento: "empresa no limite de tempo da rodada", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "rodada anterior vencida", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "evento sem linha própria", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "conciliação embutida ligada", chaves: SEM_CHAVES },
  { prefixo: "[Pix parcelas]", evento: "conciliação após aviso falhou", chaves: SO_ERRO },
  { prefixo: "[Pix parcelas]", evento: "falha ao registrar aviso", chaves: SO_ERRO },
  { prefixo: "[Atendimento WhatsApp]", evento: "processador falhou", chaves: ["codigo", "erro"] },
  { prefixo: "[Atendimento WhatsApp]", evento: "retenção falhou", chaves: ["codigo"] },
  // Atribuição de anúncios (162): lib/whatsapp/atendimento/origem-chegada.ts.
  { prefixo: "[Atendimento WhatsApp]", evento: "origem da mensagem não aplicada", chaves: SO_ERRO },
  { prefixo: "[marketing-automacoes]", evento: "ciclo falhou", chaves: SO_ERRO },
  { prefixo: "[marketing-simulado]", evento: "configuração ausente", chaves: ["status", "codigo"] },
  { prefixo: "[Resend webhook]", evento: "serviço respondeu", chaves: ["status"] },
  { prefixo: "[Resend webhook]", evento: "falha ao registrar", chaves: SO_ERRO },
  { prefixo: "[marketing]", evento: "falha ao registrar pedido do site", chaves: SO_ERRO },

  // 6b-2c: Área da família (13 linhas em app/b/[empresa]/minha-festa e lib/area-familia/http.ts).
  { prefixo: "[Kidmais Área da família]", evento: "falha na ação", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao confirmar entrada", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao abrir documento", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao iniciar entrada", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao montar Pix", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao gerar Pix da cobrança", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao sair", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao trocar de festa", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao listar as festas", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler as festas anteriores", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler a festa anterior", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler a festa", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler o lembrete", chaves: SO_ERRO },
  {
    prefixo: "[Kidmais Área da família]",
    evento: "indisponível",
    chaves: ["motivo", "status"],
    motivos: MOTIVOS_AREA_FAMILIA_INDISPONIVEL,
  },
  { prefixo: "[limite no banco]", evento: "falha ao contar", chaves: SO_ERRO },

  // 6b-2c: assinatura, cobrança e créditos (24 linhas em lib/assinatura e lib/creditos). O evento é o texto fixo de antes,
  // com " - " no lugar de parênteses, `;` e `:` (o formato do evento não aceita esses sinais) e sem o valor variável.
  // Quatro não cabem inteiros nos 60 caracteres do formato: `[creditos] eventos não processados - CREDITOS_ASAAS_CONTA
  // inválida` (era `CREDITOS_ASAAS_CONTA inválida: eventos de créditos não processados.`), `[Asaas webhook] evento não
  // processado agora fica FALHOU para nova tentativa` (sem o `;`), `[creditos] resultado da criação da cobrança não gravado`
  // (sem `reconciliação procura pela referência`) e `[creditos] resultado do estorno não gravado - fica EM_CURSO` (sem
  // `para conferência manual`).
  { prefixo: "[assinatura]", evento: "situação do e-mail de arrependimento não gravada", chaves: SO_ERRO },
  { prefixo: "[assinatura]", evento: "e-mail de conclusão do arrependimento não registrado", chaves: SO_ERRO },
  { prefixo: "[avisos da assinatura]", evento: "envio adiado para o job diário", chaves: SO_ERRO },
  { prefixo: "[avisos da assinatura]", evento: "intenção não registrada - a sincronização segue", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "eventos não processados - CREDITOS_ASAAS_CONTA inválida", chaves: SEM_CHAVES },
  { prefixo: "[Asaas webhook]", evento: "evento não processado agora fica FALHOU para nova tentativa", chaves: SEM_CHAVES },
  { prefixo: "[Asaas webhook]", evento: "falha ao processar evento", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "envio de notificações adiado", chaves: SO_ERRO },
  {
    prefixo: "[cobrança]",
    evento: "intenção de criação não atualizada - continua aberta",
    chaves: ["motivo", "erro"],
    motivos: MOTIVOS_INTENCAO_COBRANCA,
  },
  { prefixo: "[cobrança]", evento: "id confirmado NÃO gravado - a intenção continua aberta", chaves: SO_ERRO },
  {
    prefixo: "[cobrança]",
    evento: "pendências da operação não encerradas - continuam abertas",
    chaves: ["motivo", "erro"],
    motivos: MOTIVOS_ENCERRAR_PENDENCIAS,
  },
  {
    prefixo: "[cobrança]",
    evento: "pendência de reconciliação NÃO registrada",
    chaves: ["motivo", "erro"],
    motivos: MOTIVOS_PENDENCIA_COBRANCA,
  },
  { prefixo: "[cobrança]", evento: "falha ao gravar o vínculo da assinatura", chaves: SO_ERRO },
  { prefixo: "[cobrança]", evento: "resultado da exclusão não gravado - marcador continua aberto", chaves: ["motivo"], motivos: MOTIVOS_RESULTADO_REMOCAO },
  {
    prefixo: "[assinatura]",
    evento: "e-mail de confirmação do pedido não enviado",
    chaves: ["motivo"],
    motivos: MOTIVOS_EMAIL_NAO_ENVIADO,
  },
  { prefixo: "[assinatura]", evento: "situação do e-mail não gravada", chaves: SO_ERRO },
  { prefixo: "[assinatura]", evento: "aviso interno do pedido não enviado", chaves: ["motivo"], motivos: MOTIVOS_EMAIL_NAO_ENVIADO },
  { prefixo: "[assinatura]", evento: "situação do aviso interno não gravada", chaves: SO_ERRO },
  { prefixo: "[assinatura]", evento: "não gravado no pedido - fica para conferência manual", chaves: SO_ERRO },
  {
    prefixo: "[Resend webhook]",
    evento: "falha de entrega de aviso não aplicada",
    chaves: ["motivo"],
    motivos: MOTIVOS_FALHA_ENTREGA_NAO_APLICADA,
  },
  { prefixo: "[trava cobrança]", evento: "recusa", chaves: ["motivo"], motivos: MOTIVOS_TRAVA_COBRANCA },
  { prefixo: "[creditos]", evento: "resultado da criação da cobrança não gravado", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "resultado do estorno não gravado - fica EM_CURSO", chaves: SEM_CHAVES },
  { prefixo: "[franquias]", evento: "pendência não registrada - a sincronização segue", chaves: SO_ERRO },

  // 6b-2d: atendimento no WhatsApp (21 linhas em lib/whatsapp/atendimento e app/api/admin/inteligencia/whatsapp).
  { prefixo: "[Atendimento WhatsApp]", evento: "falha na rota do painel", chaves: SO_ERRO },
  { prefixo: "[Atendimento WhatsApp]", evento: "chave multiempresa inválida - tratada como desligada", chaves: SEM_CHAVES },
  { prefixo: "[Atendimento WhatsApp]", evento: "multiempresa sem a migration 117 - modo piloto", chaves: SEM_CHAVES },
  { prefixo: "[Atendimento WhatsApp]", evento: "status não aplicado", chaves: ["motivo"], motivos: MOTIVOS_STATUS_NAO_APLICADO },
  { prefixo: "[Atendimento WhatsApp]", evento: "modelo do Wall-e falhou - seguindo pelas regras", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "teste do Wall-e falhou", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "aviso à equipe não enviado", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "aviso do limite do mês não enviado", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "cartão do funil não gravado", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "campanha do site não atribuída", chaves: ["quantidade"] },
  { prefixo: "[Atendimento WhatsApp]", evento: "notas de voz sem direito não encaminhadas", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "interpretação falhou", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "saída cancelada - contagem mensal indisponível", chaves: SEM_CHAVES },
  { prefixo: "[Atendimento WhatsApp]", evento: "entrada cancelada pelo portão", chaves: ["motivo"], motivos: MOTIVOS_ENTRADA_CANCELADA },
  { prefixo: "[Atendimento WhatsApp]", evento: "áudio não transcrito", chaves: SO_FALHA },
  { prefixo: "[Atendimento WhatsApp]", evento: "resposta do Wall-e falhou", chaves: SO_FALHA },
  {
    prefixo: "[Atendimento WhatsApp]",
    evento: "modo modelo pedido - modo efetivo em regras",
    chaves: ["motivo"],
    motivos: MOTIVOS_MODO_REGRAS,
  },
  { prefixo: "[Atendimento WhatsApp]", evento: "uso da transcrição não registrado", chaves: SO_FALHA },

  // 6b-2e-1: canal MCP e OAuth (6 linhas em 4 arquivos). O evento do 503 troca os parênteses de "(503)" por " - " (o formato
  // do evento não aceita parênteses).
  { prefixo: "[Kidmais MCP]", evento: "canal indisponível - 503", chaves: ["motivo", "erro"], motivos: MOTIVOS_MCP_INDISPONIVEL },
  { prefixo: "[Kidmais MCP]", evento: "transporte respondeu", chaves: ["status"] },
  { prefixo: "[Kidmais MCP]", evento: "auditoria não gravada", chaves: ["motivo", "codigo"], motivos: MOTIVOS_CAPACIDADE_MCP },
  { prefixo: "[Kidmais MCP]", evento: "falhas registradas indisponíveis", chaves: ["motivo"], motivos: CATEGORIAS_FALHA_DE_LEITURA },
  { prefixo: "[Kidmais MCP]", evento: "identidade indisponível", chaves: ["motivo"], motivos: CATEGORIAS_FALHA_DE_LEITURA },

  // 6b-2e-2: leitura de documentos pela IA (4 linhas em lib/inteligencia/documentos/validar-leitura.ts; o rótulo saiu do
  // texto do evento e entrou como `motivo`), resposta sem texto (lib/inteligencia/modelos/openai-compativel.ts) e lead do
  // pedido público (padrão do `log` de lib/marketing/meta/lead-publico.ts, sem chaves; o evento começa em minúscula).
  {
    prefixo: "[Kidmais IA]",
    evento: "leitura fora do formato",
    chaves: ["motivo", "codigo", "falha", "quantidade"],
    motivos: ROTULOS_LEITURA_DOCUMENTO,
  },
  { prefixo: "[Kidmais IA]", evento: "leitura aparada ao limite", chaves: ["motivo", "falha", "quantidade"], motivos: ROTULOS_LEITURA_DOCUMENTO },
  { prefixo: "[Kidmais IA]", evento: "resposta sem texto", chaves: ["motivo", "quantidade"], motivos: MOTIVOS_RESPOSTA_SEM_TEXTO },
  { prefixo: "[meta]", evento: "lead do pedido público não registrado", chaves: SEM_CHAVES },
  // Visita marcada pela família (189): e-mail de aviso à equipe, depois do COMMIT. Só o total que não saiu ou o erro; nunca o destinatário.
  { prefixo: "[visitas]", evento: "aviso à equipe não saiu", chaves: ["quantidade"] },
  { prefixo: "[visitas]", evento: "aviso à equipe falhou", chaves: ["erro"] },

  {
    prefixo: "[Venda]",
    evento: "falha da verificação automática sem auditoria",
    chaves: ["gatilho", "motivo"],
    motivos: ["ERRO_INTERNO", "TRAVA_CONFIGURACAO_AUSENTE"],
    aceitaSqlstate: true,
  },

  // Limpeza por prazo dos profissionais (D-EF-8). Nunca nome, id de pessoa ou de empresa.
  { prefixo: "[Kidmais equipe]", evento: "limpeza por prazo ligada", chaves: ["motivo"], motivos: ["contar", "apagar"] },
  { prefixo: "[Kidmais equipe]", evento: "limpeza por prazo contada", chaves: ["motivo", "quantidade"], motivos: RESULTADOS_LIMPEZA_EQUIPE },
  { prefixo: "[Kidmais equipe]", evento: "limpeza por prazo feita", chaves: ["motivo", "quantidade"], motivos: RESULTADOS_LIMPEZA_EQUIPE },
  { prefixo: "[Kidmais equipe]", evento: "falha na limpeza por prazo", chaves: ["falha"] },
  { prefixo: "[Kidmais equipe]", evento: "limpeza por prazo sem a migration no banco", chaves: ["motivo"], motivos: ["contar", "apagar"] },
  { prefixo: "[Kidmais equipe]", evento: "ciclo da limpeza por prazo falhou", chaves: ["falha"] },

  // 6c-1: consulta lenta do web (lib/log/consulta-lenta.ts, pelo observador de lib/db/observador-de-consulta.ts).
  { prefixo: "[db]", evento: "consulta lenta", chaves: ["ms", "via", "tipo", "consulta", "resultado"] },
  { prefixo: "[db]", evento: "espera por conexão", chaves: ["ms", "via"] },
];

const chaveDoPar = (prefixo: string, evento: string) => `${prefixo}\u0000${evento}`;
const POR_PAR: ReadonlyMap<string, DeclaracaoDeEvento> = new Map(EVENTOS.map((e) => [chaveDoPar(e.prefixo, e.evento), e]));

/** Prefixos aceitos por lista (literais da tabela), além do formato `[Kidmais …]`. */
export const PREFIXOS_DECLARADOS: ReadonlySet<string> = new Set(EVENTOS.map((e) => e.prefixo));

/** A declaração do par, ou undefined (evento fora da tabela). Nunca lança. */
export function declaracaoDoEvento(prefixo: unknown, evento: unknown): DeclaracaoDeEvento | undefined {
  try {
    return typeof prefixo === "string" && typeof evento === "string" ? POR_PAR.get(chaveDoPar(prefixo, evento)) : undefined;
  } catch {
    return undefined;
  }
}

/** null só passa nos eventos com `aceitaNulo` (6b-1); nos demais vira `[omitido]`. */
const nulo = (declaracao: DeclaracaoDeEvento) => (declaracao.aceitaNulo === true ? null : OMITIDO);

/** O validador de cada chave, pela finalidade. Pode lançar (getter hostil): quem chama transforma em `[omitido]`. */
export function validarChave(chave: ChaveDoEvento, valor: unknown, declaracao: DeclaracaoDeEvento): unknown {
  switch (chave) {
    case "erro":
      return JSON.parse(erroParaLog(valor));
    case "status":
    case "ms":
      return Number.isSafeInteger(valor) ? valor : valor === null ? nulo(declaracao) : OMITIDO;
    case "metodo":
      return ehMetodoHttp(valor) ? valor : valor === null ? nulo(declaracao) : OMITIDO;
    case "codigo":
      return typeof valor === "string" && CODIGO.test(valor) && !/\d{8}/.test(valor) ? valor : OMITIDO;
    case "motivo":
      return pertence(declaracao.motivos ?? [], valor) ||
        (declaracao.aceitaSqlstate === true && typeof valor === "string" && SQLSTATE.test(valor)) ? valor : OMITIDO;
    case "gatilho":
      return pertence(GATILHOS_VERIFICACAO_VENDA, valor) ? valor : OMITIDO;
    case "via":
      return pertence(VIAS_DA_CONSULTA, valor) ? valor : OMITIDO;
    case "tipo":
      return pertence(TIPOS_DE_CONSULTA, valor) ? valor : OMITIDO;
    case "resultado":
      return pertence(RESULTADOS_DA_CONSULTA, valor) ? valor : OMITIDO;
    case "consulta":
      return typeof valor === "string" && HASH_DA_CONSULTA.test(valor) ? valor : OMITIDO;
    case "falha":
      return falhaValida(valor) ? valor : OMITIDO;
    case "quantidade":
      return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor <= QUANTIDADE_MAXIMA ? valor : OMITIDO;
    default:
      return OMITIDO;
  }
}
