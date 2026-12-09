/**
 * Umami nas páginas públicas dos buffets (as que as famílias abrem): disponibilidade, salões, pedido de orçamento,
 * Meu pedido (pré-reserva e sinal), convite e Minha festa. Sem cookies. O site de venda (/conheca, /planos) usa outro
 * arquivo (lib/analytics/umami.ts) e outro website ID.
 *
 * Guarda dos dados das famílias (LGPD):
 *   - Várias dessas URLs levam token no caminho (/convite/<token>), no fragmento (#familia=…, #<token> da Minha festa) ou
 *     na busca. Nada da URL real vai ao Umami: o caminho vira um nome de rota fixo (`/convite`, `/orcamento`…), e a
 *     busca e o fragmento são sempre descartados. Caminho fora da lista vira `/outra`. Nenhum trecho da URL é copiado.
 *   - O envio automático do Umami fica desligado (data-auto-track="false"): sem page view automático, sem ganchos no
 *     histórico e sem leitura de cliques. Toda chamada passa pelo `data-before-send` (antesDeEnviarPublico), que limpa
 *     url, referrer e título de qualquer carga, descarta o id de visitante e só deixa passar eventos da lista fechada,
 *     com propriedades e valores da lista. Erros, performance e identify nunca saem.
 *   - A `tag` de visitas e eventos é o código público do buffet do contexto, incluindo `_global` nas rotas legadas.
 *     Sem empresa no contexto, a carga sai sem `tag`.
 *   - O referrer externo só inclui origens da lista do site de venda. Da própria origem, sai o nome de rota limpo.
 *   - Nome, telefone, e-mail, CPF, valores e datas da festa nunca entram em evento: as propriedades aceitas são o código
 *     público do buffet (`empresa`, o mesmo de /b/<código>) e valores de listas fechadas.
 * Sem as duas variáveis públicas (endereço do script e website ID), nada é carregado.
 */
import { ORIGENS_REFERRER } from "./umami.ts";

export type AmbienteUmami = Record<string, string | undefined>;
export type ConfiguracaoUmamiPublico = { src: string; websiteId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Endereço do script (http/https, sem usuário e senha) e website ID (UUID). Qualquer coisa fora disso desliga o Umami. */
export function configuracaoUmamiPublico(env: AmbienteUmami): ConfiguracaoUmamiPublico | null {
  const websiteId = env.NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID?.trim() ?? "";
  const endereco = env.NEXT_PUBLIC_UMAMI_SCRIPT_URL?.trim() ?? "";
  if (!UUID.test(websiteId) || !endereco) return null;
  try {
    const url = new URL(endereco);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return { src: url.href, websiteId: websiteId.toLowerCase() };
  } catch {
    return null;
  }
}

// O Next substitui os acessos literais na compilação do cliente.
const CONFIG = configuracaoUmamiPublico({
  NEXT_PUBLIC_UMAMI_SCRIPT_URL: process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL,
  NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: process.env.NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID,
});

/** Nomes de rota que vão ao Umami (no lugar da URL real). */
export const ROTAS_PUBLICAS = ["/buffet", "/disponibilidade", "/saloes", "/orcamento", "/meu-pedido", "/minha-festa", "/convite"] as const;
export type RotaPublica = (typeof ROTAS_PUBLICAS)[number];
export const ROTA_DESCONHECIDA = "/outra";

/** Página do buffet (/b/<código>/<página>) ou rota global equivalente → nome de rota. */
const PAGINAS: Record<string, RotaPublica> = {
  disponibilidade: "/disponibilidade",
  saloes: "/saloes",
  orcamento: "/orcamento",
  fechamento: "/orcamento",
  "meu-pedido": "/meu-pedido",
  "minha-festa": "/minha-festa",
};
/** Telas que existem em /e/<código>/... (app/e/[empresa]); o resto de /e não é tela. */
const TELAS_EMBUTIDAS = new Set(["disponibilidade", "saloes", "orcamento"]);

/**
 * Caminho real (ou URL inteira) → nome de rota genérico. Nunca devolve trecho do caminho recebido: só um valor de
 * ROTAS_PUBLICAS ou `/outra`. Busca e fragmento são descartados. Aplicar de novo sobre o resultado dá o mesmo valor.
 */
export function rotaPublicaDoCaminho(entrada: unknown): RotaPublica | typeof ROTA_DESCONHECIDA {
  if (typeof entrada !== "string" || !entrada) return ROTA_DESCONHECIDA;
  let caminho: string;
  try {
    caminho = new URL(entrada, "http://rota.invalid").pathname;
  } catch {
    return ROTA_DESCONHECIDA;
  }
  const partes = caminho.split("/").filter(Boolean).map((p) => p.toLowerCase());
  const [primeira, segunda, terceira] = partes;
  if (primeira === "b") {
    if (!segunda || partes.length > 3) return ROTA_DESCONHECIDA;
    if (!terceira) return "/buffet";
    return Object.hasOwn(PAGINAS, terceira) ? PAGINAS[terceira] : ROTA_DESCONHECIDA;
  }
  // Página embutida no site do buffet (/e/<código>/...): só as três telas que existem lá, sem página inicial.
  if (primeira === "e") {
    if (!segunda || !terceira || partes.length > 3) return ROTA_DESCONHECIDA;
    return TELAS_EMBUTIDAS.has(terceira) ? PAGINAS[terceira] : ROTA_DESCONHECIDA;
  }
  if (primeira === "convite") return partes.length <= 2 ? "/convite" : ROTA_DESCONHECIDA;
  if (partes.length !== 1) return ROTA_DESCONHECIDA;
  if (primeira === "buffet") return "/buffet";
  return Object.hasOwn(PAGINAS, primeira) ? PAGINAS[primeira] : ROTA_DESCONHECIDA;
}

/**
 * Referrer para o Umami: vazio continua vazio; caminho da própria origem (o tracker já tira a origem) vira o nome de
 * rota; endereço externo http/https vira só a origem HTTPS se o host for conhecido e vier sem porta ou credenciais.
 */
export function referrerLimpo(entrada: unknown, origem?: string): string {
  if (typeof entrada !== "string") return "";
  const valor = entrada.trim();
  // URL ignora controles ASCII iniciais que trim preserva, como U+0000.
  if (!valor || valor.charCodeAt(0) < 32) return "";
  if (valor.startsWith("/") && !valor.startsWith("//")) return rotaPublicaDoCaminho(valor);
  try {
    const url = new URL(valor);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    if (url.origin === origem) return rotaPublicaDoCaminho(url.pathname);
    // URL remove portas padrão. Confira a autoridade original, ignorando os mesmos espaços internos que URL ignora.
    if (/^https?:[/\\]*[^/\\?#]*[:@]/i.test(valor.replace(/[\t\r\n]/g, ""))) return "";
    const host = url.hostname.replace(/^www\./, "");
    return (ORIGENS_REFERRER as readonly string[]).includes(host) ? `https://${url.hostname}` : "";
  } catch {
    return "";
  }
}

/**
 * Rótulo das rotas globais (sem /b/<código>, marca Kidmais legada). Começa com "_" de propósito: nunca é um código de
 * buffet válido, então não se mistura com o tráfego de um buffet que tenha o código "kidmais".
 */
export const EMPRESA_GLOBAL = "_global";

/** Código público do buffet (o de /b/<código>): letras, números e hífen. Qualquer outra coisa não vai ao evento. */
const CODIGO_EMPRESA = /^[a-z0-9][a-z0-9-]{0,62}$/;
export function empresaDoEvento(codigo: unknown): string | null {
  if (typeof codigo !== "string") return null;
  const valor = codigo.trim().toLowerCase();
  if (valor === EMPRESA_GLOBAL) return EMPRESA_GLOBAL;
  return CODIGO_EMPRESA.test(valor) ? valor : null;
}

const EMPRESA = "empresa";

/** Nome do evento → propriedades aceitas (além de `empresa`) e valores possíveis de cada uma. */
const EVENTOS = {
  /** Página inicial do buffet (/b/<código>). */
  "buffet-visto": {},
  /** Abriu a consulta de datas. */
  "disponibilidade-vista": {},
  /** Escolheu data, período e horário e seguiu (para os salões ou direto ao pedido). */
  "data-escolhida": { seguinte: ["saloes", "orcamento"] },
  /** Abriu "Conheça os salões". */
  "saloes-vistos": {},
  /** Abriu o pedido de orçamento (início da pré-reserva). */
  "orcamento-aberto": { origem: ["disponibilidade", "direto"] },
  /** Escolheu o pacote e passou da etapa Pacote. */
  "pacote-escolhido": {},
  /** Pedido enviado e recebido pelo servidor ("Solicitação recebida"). */
  "pedido-enviado": {},
  /** Abriu o Meu pedido. */
  "meu-pedido-aberto": {},
  /** Aceitou a oferta de pré-reserva no Meu pedido (servidor confirmou). */
  "pre-reserva-aceita": {},
  /** Abriu o Pix do sinal. */
  "pix-sinal-visto": {},
  /** Enviou o comprovante do sinal (servidor respondeu 202). */
  "comprovante-enviado": {},
  /** Abriu o convite (link público ou link da família). */
  "convite-aberto": { link: ["publico", "familia"] },
  /** Respondeu a presença no convite (servidor gravou). */
  "presenca-respondida": { resposta: ["sim", "nao"], link: ["publico", "familia"] },
  /** Abriu a área Minha festa. */
  "minha-festa-aberta": { sessao: ["entrada", "logado"] },
  /** Entrou na Minha festa com o código (servidor confirmou). */
  "minha-festa-entrou": {},
} as const satisfies Record<string, Record<string, readonly string[]>>;

export type EventoPublico = keyof typeof EVENTOS;
export const NOMES_EVENTOS_PUBLICOS = Object.keys(EVENTOS) as EventoPublico[];
export type DadosEventoPublico<E extends EventoPublico> = { empresa?: string | null } & {
  [P in keyof (typeof EVENTOS)[E]]?: (typeof EVENTOS)[E][P] extends readonly (infer V)[] ? V : never;
};

function eventoConhecido(nome: unknown): nome is EventoPublico {
  return typeof nome === "string" && Object.prototype.hasOwnProperty.call(EVENTOS, nome);
}

/** Mantém só `empresa` válida e as propriedades/valores da lista do evento; o resto é descartado em silêncio. */
export function dadosPermitidosPublico(evento: unknown, dados: unknown): Record<string, string> {
  if (!eventoConhecido(evento) || !dados || typeof dados !== "object" || Array.isArray(dados)) return {};
  const permitidas = EVENTOS[evento] as Record<string, readonly string[]>;
  const saida: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(dados as Record<string, unknown>)) {
    if (chave === EMPRESA) {
      const empresa = empresaDoEvento(valor);
      if (empresa) saida[EMPRESA] = empresa;
    } else if (typeof valor === "string" && Object.prototype.hasOwnProperty.call(permitidas, chave) && permitidas[chave].includes(valor)) {
      saida[chave] = valor;
    }
  }
  return saida;
}

/**
 * `data-before-send` do tracker: última barreira antes da rede, para qualquer chamada (inclusive de outro código).
 * Só `event` passa (page view é um `event` sem nome). url e título viram o nome de rota; referrer vira origem
 * conhecida, rota ou vazio; id e salt do visitante saem; nome fora da lista derruba o envio; dados passam pela lista do evento.
 * A `tag` é o código público do buffet do contexto, quando presente. O campo da carga de entrada é descartado.
 */
export function antesDeEnviarPublico(tipo: unknown, carga: unknown, janela = janelaAtual()): Record<string, unknown> | null {
  const contexto = janela && contextos.get(janela);
  if (!contexto || tipo !== "event" || !carga || typeof carga !== "object") return null;
  const entrada = carga as Record<string, unknown>;
  if (entrada.website !== contexto.config.websiteId) return null;
  const saida: Record<string, unknown> = { website: contexto.config.websiteId };
  if (janela?.location?.hostname) saida.hostname = janela.location.hostname;
  if (janela?.screen) saida.screen = `${janela.screen.width}x${janela.screen.height}`;
  if (janela?.navigator?.language) saida.language = janela.navigator.language;
  const rota = rotaPublicaDoCaminho(entrada.url);
  saida.url = rota;
  saida.title = rota;
  saida.referrer = referrerLimpo(entrada.referrer, janela?.location?.origin);
  if (contexto.empresa) saida.tag = contexto.empresa;
  if (entrada.name !== undefined) {
    if (!eventoConhecido(entrada.name)) return null;
    saida.name = entrada.name;
    const dados = dadosPermitidosPublico(entrada.name, entrada.data);
    if (contexto.empresa) dados.empresa = contexto.empresa;
    else delete dados.empresa;
    if (Object.keys(dados).length) saida.data = dados;
  }
  return saida;
}

/** Nome da função global que o script lê em data-before-send. */
export const NOME_ANTES_DE_ENVIAR = "kidmaisUmamiPublicoAntesDeEnviar";

type Carga = Record<string, unknown>;
type Rastreador = { track: (fn: (carga: Carga) => Carga) => unknown };
type MontarCarga = (carga: Carga) => Carga;
export type JanelaUmami = {
  umami?: Rastreador;
  location?: Partial<Pick<Location, "pathname" | "origin" | "hostname">>;
  screen?: Pick<Screen, "width" | "height">;
  navigator?: Pick<Navigator, "language">;
  sessionStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  document?: Document;
  [NOME_ANTES_DE_ENVIAR]?: typeof antesDeEnviarPublico;
} & Record<string, unknown>;

type ContextoPublico = {
  config: ConfiguracaoUmamiPublico;
  empresa: string | null;
  fila: MontarCarga[];
  rastreador?: Rastreador;
};

const contextos = new WeakMap<JanelaUmami, ContextoPublico>();
const TETO_FILA = 20;

function janelaAtual(): JanelaUmami | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as JanelaUmami);
}

/** Configura a janela com o código público da página e carrega uma única instância do script. */
export function montarUmamiPublico(codigo: string | null | undefined, janela = janelaAtual(), config = CONFIG): boolean {
  if (!janela?.document || !config) return false;
  const empresa = empresaDoEvento(codigo);
  const existente = contextos.get(janela);
  if (existente) {
    // A fila pertence ao buffet ativo. Uma navegação não deve reatribuir eventos ao buffet seguinte.
    if (existente.empresa !== empresa) existente.fila.length = 0;
    existente.empresa = empresa;
    return true;
  }
  // O tracker do Umami pode reutilizar o global existente. Nesse caso a coleta pública fica desativada.
  if (janela.umami) return false;

  const contexto: ContextoPublico = { config, empresa, fila: [] };
  contextos.set(janela, contexto);
  janela[NOME_ANTES_DE_ENVIAR] = (tipo, carga) => antesDeEnviarPublico(tipo, carga, janela);
  const script = janela.document.createElement("script");
  script.id = "umami-publico";
  script.referrerPolicy = "no-referrer";
  script.dataset.websiteId = config.websiteId;
  script.dataset.autoTrack = "false";
  script.dataset.excludeSearch = "true";
  script.dataset.excludeHash = "true";
  script.dataset.doNotTrack = "true";
  script.dataset.beforeSend = NOME_ANTES_DE_ENVIAR;
  const falhou = () => {
    contextos.delete(janela);
    script.remove();
  };
  script.onload = () => {
    if (typeof janela.umami?.track !== "function") return falhou();
    contexto.rastreador = janela.umami;
    for (const montar of contexto.fila.splice(0)) enviar(montar, janela);
  };
  script.onerror = falhou;
  script.src = config.src;
  janela.document.head.appendChild(script);
  return true;
}

function enviar(montar: MontarCarga, janela: JanelaUmami | undefined): boolean {
  const contexto = janela && contextos.get(janela);
  if (!contexto) return false;
  if (!contexto.rastreador) {
    if (contexto.fila.length < TETO_FILA) contexto.fila.push(montar);
    return false;
  }
  try {
    contexto.rastreador.track((carga) => {
      // Se outro script ocupou o global durante o carregamento, interrompe antes de gerar a carga.
      if (carga.website !== contexto.config.websiteId) throw new Error("Website do Umami público divergente");
      const limpa = antesDeEnviarPublico("event", { ...montar(carga), website: contexto.config.websiteId }, janela);
      if (!limpa) throw new Error("Carga do Umami público inválida");
      return limpa;
    });
    return true;
  } catch {
    return false;
  }
}

/** Page view com o nome de rota (url e título) e referrer limpo. Sem Umami configurado/carregado, não faz nada. */
export function registrarPaginaPublica(rota: RotaPublica, janela: JanelaUmami | undefined = janelaAtual()): boolean {
  return enviar((carga) => ({ ...carga, url: rota }), janela);
}

/**
 * Evento do funil, com a url já trocada pelo nome de rota: o da página que chamou (`rotaDaPagina`, usado na abertura) ou,
 * sem ele, o do caminho atual. Nunca lança erro.
 */
export function registrarEventoPublico<E extends EventoPublico>(evento: E, dados: DadosEventoPublico<E> = {} as DadosEventoPublico<E>, janela: JanelaUmami | undefined = janelaAtual(), rotaDaPagina?: RotaPublica): boolean {
  if (!eventoConhecido(evento)) return false;
  const contexto = janela && contextos.get(janela);
  if (!contexto || (dados.empresa !== undefined && empresaDoEvento(dados.empresa) !== contexto.empresa)) return false;
  const rota = rotaDaPagina && (ROTAS_PUBLICAS as readonly string[]).includes(rotaDaPagina) ? rotaDaPagina : rotaPublicaDoCaminho(janela?.location?.pathname ?? "");
  return enviar((carga) => ({ ...carga, url: rota, name: evento, data: dados }), janela);
}

const ENTRADA_MINHA_FESTA = "iafest-umami-minha-festa-entrou";

/** Preserva a confirmação até o próximo documento da mesma aba. */
export function marcarEntradaMinhaFesta(janela = janelaAtual()): void {
  try {
    janela?.sessionStorage?.setItem(ENTRADA_MINHA_FESTA, "1");
  } catch {
    // O navegador pode bloquear o armazenamento. A entrada deve continuar.
  }
}

export function registrarEntradaMinhaFestaPendente(empresa: string | null | undefined, janela = janelaAtual()): void {
  try {
    const storage = janela?.sessionStorage;
    if (storage?.getItem(ENTRADA_MINHA_FESTA) !== "1") return;
    storage.removeItem(ENTRADA_MINHA_FESTA);
  } catch {
    return;
  }
  registrarEventoPublico("minha-festa-entrou", { empresa: empresa ?? undefined }, janela, "/minha-festa");
}
