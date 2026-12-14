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
 *   quando o tipo de origem já é uma união de códigos, como `'COMPENSADA' | 'SUBSTITUIDA_POR_PENDENCIA'`);
 * - `ponto`: um dos literais da enumeração `pontos` do próprio evento (6b-2c, só `[trava cobrança] recusa`: os nomes
 *   fixos dos pontos que chamam a trava, como `'iniciarAssinatura'` e `'POST /api/cadastro'`); igualdade exata;
 * - `metodo` e `ms`: só nos eventos que já existiam na 6b-1 (`[Kidmais requisição] lenta` e os funis de
 *   lib/http/erros-do-servidor.ts), que continuam com as quatro chaves de antes (`metodo`, `status`, `ms`, `erro`) e
 *   aceitam null em `metodo`, `status` e `ms` (`aceitaNulo`), como na 6b-1.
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

export type ChaveDoEvento = "erro" | "status" | "codigo" | "motivo" | "ponto" | "metodo" | "ms";

export type DeclaracaoDeEvento = Readonly<{
  prefixo: string;
  evento: string;
  /** Chaves aceitas, na ordem em que saem na linha (depois de `req` e `rota`, antes de `empresa`). */
  chaves: readonly ChaveDoEvento[];
  /** Enumeração fechada de `motivo` (obrigatória se, e só se, `motivo` está em `chaves`). */
  motivos?: readonly string[];
  /** Enumeração fechada de `ponto` (obrigatória se, e só se, `ponto` está em `chaves`). */
  pontos?: readonly string[];
  /** Só nos eventos da 6b-1: `metodo`, `status` e `ms` aceitam null (ex.: status null de rota que lançou). */
  aceitaNulo?: true;
}>;

/** Código de aplicação: maiúsculas, dígitos e `_`, começando por letra; até 60 caracteres. */
export const CODIGO = /^[A-Z][A-Z0-9_]{0,59}$/;

/** Motivos fixos das recusas da disponibilidade (app/api/disponibilidade/route.ts). */
export const MOTIVOS_RECUSA_DISPONIBILIDADE = [
  "fila cheia",
  "pedido cancelado antes da admissão",
  "consulta cancelada pelo cliente",
] as const;

/**
 * 6b-2c: motivos de `indisponivelArea` (lib/area-familia/http.ts, tipo MotivoIndisponivelArea). Os dois da migration
 * eram "ações da família indisponíveis (migration 125 ausente)" e "troca de festa indisponível (migration 156 ausente)":
 * encurtados porque a enumeração não aceita parênteses.
 */
export const MOTIVOS_AREA_FAMILIA_INDISPONIVEL = [
  "pepper da identidade ausente",
  "envio de código indisponível",
  "migration 125 ausente",
  "migration 156 ausente",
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
/** PontoTravaCobranca (lib/assinatura/trava-cobranca.ts): os literais que os chamadores passam hoje. */
export const PONTOS_TRAVA_COBRANCA = [
  "registrarArrependimento",
  "iniciarAssinatura",
  "cancelarAssinatura",
  "solicitarEncerramento",
  "webhook Resend",
  "webhook Asaas",
  "POST /api/cadastro",
  "processarPedidoCadastro",
  "cadastrarEmpresa",
  "criarPedido",
  "solicitarDevolucao",
  "sincronizarCobrancaEmpresa",
  "liberarIntencaoCobranca",
  "operarComercial",
  "operarCreditos",
] as const;
/** Rótulo do que não foi gravado no pedido (fecho `gravar` de lib/assinatura/devolucao.ts). */
export const MOTIVOS_NAO_GRAVADO_NO_PEDIDO = ["resultado do cancelamento", "registro prévio do estorno", "resultado do estorno"] as const;

const SO_ERRO: readonly ChaveDoEvento[] = ["erro"];
/** 6b-2c: linha sem valor variável; sai só com o contexto, mas o par fica declarado. */
const SEM_CHAVES: readonly ChaveDoEvento[] = [];
const CHAVES_6B1: readonly ChaveDoEvento[] = ["metodo", "status", "ms", "erro"];

/** A tabela. A ordem é a do arquivo de origem; o par `prefixo + evento` não se repete. */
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
  { prefixo: "[Atendimento WhatsApp]", evento: "processador falhou", chaves: ["codigo", "erro"] },
  { prefixo: "[Atendimento WhatsApp]", evento: "retenção falhou", chaves: ["codigo"] },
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
  { prefixo: "[Kidmais Área da família]", evento: "falha ao sair", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao trocar de festa", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao listar as festas", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler as festas anteriores", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler a festa anterior", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "falha ao ler a festa", chaves: SO_ERRO },
  {
    prefixo: "[Kidmais Área da família]",
    evento: "indisponível",
    chaves: ["motivo", "status"],
    motivos: MOTIVOS_AREA_FAMILIA_INDISPONIVEL,
  },
  { prefixo: "[limite no banco]", evento: "falha ao contar", chaves: SO_ERRO },

  // 6b-2c: assinatura, cobrança e créditos (24 linhas em lib/assinatura e lib/creditos). O evento é o texto de antes sem
  // o complemento entre parênteses ou depois de `;`/`:` (o formato do evento não aceita esses sinais).
  { prefixo: "[assinatura]", evento: "situação do e-mail de arrependimento não gravada", chaves: SO_ERRO },
  { prefixo: "[assinatura]", evento: "e-mail de conclusão do arrependimento não registrado", chaves: SO_ERRO },
  { prefixo: "[avisos da assinatura]", evento: "envio adiado para o job diário", chaves: SO_ERRO },
  { prefixo: "[avisos da assinatura]", evento: "intenção não registrada", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "variável CREDITOS_ASAAS_CONTA inválida", chaves: SEM_CHAVES },
  { prefixo: "[Asaas webhook]", evento: "evento não processado agora", chaves: SEM_CHAVES },
  { prefixo: "[Asaas webhook]", evento: "falha ao processar evento", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "envio de notificações adiado", chaves: SO_ERRO },
  {
    prefixo: "[cobrança]",
    evento: "intenção de criação não atualizada",
    chaves: ["motivo", "erro"],
    motivos: MOTIVOS_INTENCAO_COBRANCA,
  },
  { prefixo: "[cobrança]", evento: "id confirmado NÃO gravado", chaves: SO_ERRO },
  {
    prefixo: "[cobrança]",
    evento: "pendências da operação não encerradas",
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
  { prefixo: "[cobrança]", evento: "resultado da exclusão não gravado", chaves: ["motivo"], motivos: MOTIVOS_RESULTADO_REMOCAO },
  {
    prefixo: "[assinatura]",
    evento: "e-mail de confirmação do pedido não enviado",
    chaves: ["motivo"],
    motivos: MOTIVOS_EMAIL_NAO_ENVIADO,
  },
  { prefixo: "[assinatura]", evento: "situação do e-mail não gravada", chaves: SO_ERRO },
  { prefixo: "[assinatura]", evento: "aviso interno do pedido não enviado", chaves: ["motivo"], motivos: MOTIVOS_EMAIL_NAO_ENVIADO },
  { prefixo: "[assinatura]", evento: "situação do aviso interno não gravada", chaves: SO_ERRO },
  {
    prefixo: "[assinatura]",
    evento: "não gravado no pedido",
    chaves: ["motivo", "erro"],
    motivos: MOTIVOS_NAO_GRAVADO_NO_PEDIDO,
  },
  {
    prefixo: "[Resend webhook]",
    evento: "falha de entrega de aviso não aplicada",
    chaves: ["motivo"],
    motivos: MOTIVOS_FALHA_ENTREGA_NAO_APLICADA,
  },
  {
    prefixo: "[trava cobrança]",
    evento: "recusa",
    chaves: ["motivo", "ponto"],
    motivos: MOTIVOS_TRAVA_COBRANCA,
    pontos: PONTOS_TRAVA_COBRANCA,
  },
  { prefixo: "[creditos]", evento: "resultado da criação da cobrança não gravado", chaves: SO_ERRO },
  { prefixo: "[creditos]", evento: "resultado do estorno não gravado", chaves: SEM_CHAVES },
  { prefixo: "[franquias]", evento: "pendência não registrada", chaves: SO_ERRO },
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
      return typeof valor === "string" && (declaracao.motivos ?? []).includes(valor) ? valor : OMITIDO;
    case "ponto":
      return typeof valor === "string" && (declaracao.pontos ?? []).includes(valor) ? valor : OMITIDO;
    default:
      return OMITIDO;
  }
}
