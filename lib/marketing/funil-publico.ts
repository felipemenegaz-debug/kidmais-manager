import { CODIGO_EMPRESA_PUBLICA } from "../http/empresas-publicas.ts";
import { MarketingError } from "./erros.ts";
import { periodoPadrao, validarPeriodo } from "./metricas.ts";

/**
 * Funil das páginas públicas (Marketing → Resultados). Parte pura: etapas, configuração, período e contagem.
 * Plano e revisões: vault, "Umami analytics 20261202", seção 5 (r2.1).
 *
 * Os nomes dos eventos e o rótulo global são os do produtor (lib/analytics/umami-publico.ts, lista EVENTOS e
 * EMPRESA_GLOBAL). O teste de contrato compara as duas listas quando o produtor existe no mesmo checkout.
 */
export const ETAPAS_FUNIL_PUBLICO = [
  { etapa: "buffet-visto", rotulo: "Visitas à página do buffet", banco: null, rotuloBanco: null },
  { etapa: "data-escolhida", rotulo: "Datas escolhidas", banco: null, rotuloBanco: null },
  { etapa: "pedido-enviado", rotulo: "Pedidos enviados", banco: "pedidos", rotuloBanco: "Sistema" },
  { etapa: "pre-reserva-aceita", rotulo: "Pré-reservas aceitas", banco: "aceites", rotuloBanco: "Sistema" },
  // O site conta cada envio; o sistema, cada pedido uma vez (Astra r3 P3: a unidade aparece no próprio rótulo).
  { etapa: "comprovante-enviado", rotulo: "Comprovantes enviados", banco: "comprovantes", rotuloBanco: "Sistema, pedidos com 1º comprovante" },
] as const;
export type EtapaFunilPublico = (typeof ETAPAS_FUNIL_PUBLICO)[number]["etapa"];
export type ChaveBanco = "pedidos" | "aceites" | "comprovantes";

/** Rótulo das rotas globais (sem /b/<código>). Começa com "_": nunca é código de buffet. */
export const ROTULO_GLOBAL = "_global";
/** Teto de linhas do /event-data/values na v3.5.0 (order by total desc limit 100). */
export const LIMITE_LINHAS_UMAMI = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Bases aceitas para receber a chave. Lista fechada (Astra r1/r2): Cloud exato; local só na porta do Umami local. */
export const BASE_CLOUD = "https://api.umami.is/v1";
const BASES_LOCAIS = ["http://localhost:3300/api", "http://127.0.0.1:3300/api"];

export type AmbienteFunil = Record<string, string | undefined>;
export type ConfiguracaoFunilPublico = { base: string; chave: string; websiteId: string; medicaoDesde: string };

/** Data civil real (sem normalização: 2026-02-30 é recusada). */
export function dataCivilValida(valor: unknown): valor is string {
  if (typeof valor !== "string") return false;
  const m = DATA.exec(valor);
  if (!m) return false;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(a, mes - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === mes - 1 && dt.getUTCDate() === d;
}

function baseNormalizada(valor: string | undefined, env: AmbienteFunil): string | null {
  if (!valor) return null;
  let url: URL;
  try { url = new URL(valor.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  const base = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  if (base === BASE_CLOUD) return base;
  const noDeploy = Boolean(env.RENDER || env.RENDER_SERVICE_ID || env.KIDMAIS_DEPLOY_ENV);
  if (!noDeploy && BASES_LOCAIS.includes(base)) return base;
  return null;
}

/** Configuração só do servidor. Qualquer valor ausente ou inválido = funil desligado. Nunca devolve o motivo. */
export function configuracaoFunilPublico(env: AmbienteFunil): ConfiguracaoFunilPublico | null {
  const base = baseNormalizada(env.UMAMI_API_URL, env);
  const chave = env.UMAMI_API_KEY?.trim() ?? "";
  const websiteId = env.UMAMI_FUNIL_WEBSITE_ID?.trim().toLowerCase() ?? "";
  const medicaoDesde = env.UMAMI_FUNIL_MEDICAO_DESDE?.trim() ?? "";
  if (!base || chave.length < 8 || /\s/.test(chave) || !UUID.test(websiteId) || !dataCivilValida(medicaoDesde)) return null;
  return { base, chave, websiteId, medicaoDesde };
}

export type PeriodoFunil = { de: string; ate: string };

/** Padrão só quando o parâmetro está ausente; presente e inválido = 400 antes de SQL, cache ou rede. */
export function resolverPeriodoFunil(de: string | null, ate: string | null, hojeIso: string): PeriodoFunil {
  const padrao = periodoPadrao(hojeIso);
  const r = { de: de === null ? padrao.de : de, ate: ate === null ? padrao.ate : ate };
  if (!dataCivilValida(r.de) || !dataCivilValida(r.ate) || !validarPeriodo(r.de, r.ate)) {
    throw new MarketingError("PERIODO_INVALIDO", "Período inválido.", 400);
  }
  return r;
}

/** Meia-noite de São Paulo (UTC−03:00, sem horário de verão desde 2019) em ms. */
export function inicioDoDiaSaoPaulo(dataIso: string) {
  const [a, m, d] = dataIso.split("-").map(Number);
  return Date.UTC(a, m - 1, d, 3, 0, 0, 0);
}
export function proximoDia(dataIso: string) {
  return new Date(inicioDoDiaSaoPaulo(dataIso) + 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10);
}

export type JanelaSite = { situacao: "SEM_COBERTURA" } | { situacao: "COMPLETA" | "PARCIAL"; inicioMs: number; fimMs: number; desde: string };

/** Janela consultada no Umami: [início, próxima meia-noite − 1 ms], cortada no início da medição. */
export function janelaDoSite(periodo: PeriodoFunil, medicaoDesde: string): JanelaSite {
  if (periodo.ate < medicaoDesde) return { situacao: "SEM_COBERTURA" };
  const de = periodo.de < medicaoDesde ? medicaoDesde : periodo.de;
  return {
    situacao: periodo.de < medicaoDesde ? "PARCIAL" : "COMPLETA",
    inicioMs: inicioDoDiaSaoPaulo(de),
    fimMs: inicioDoDiaSaoPaulo(proximoDia(periodo.ate)) - 1,
    desde: de,
  };
}

export type EmpresaFunil = { id: string; codigo: string | null; status: string | null };

/** Empresa legada das rotas globais: id, código e status conferidos com AGENDA_PUBLICA_* (mesma regra de modoEmpresaPublicaLegada). */
export function ehEmpresaLegada(empresa: EmpresaFunil, env: AmbienteFunil) {
  const codigo = env.AGENDA_PUBLICA_EMPRESA_CODIGO;
  const id = env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase();
  return Boolean(codigo && id && CODIGO_EMPRESA_PUBLICA.test(codigo) && empresa.status === "ATIVA"
    && empresa.codigo === codigo && empresa.id.toLowerCase() === id);
}

/** Valores de `empresa` no Umami que pertencem à empresa da sessão. Vazio = sem medição própria. */
export function valoresDaEmpresa(empresa: EmpresaFunil, env: AmbienteFunil): string[] {
  const valores: string[] = [];
  if (empresa.codigo && CODIGO_EMPRESA_PUBLICA.test(empresa.codigo)) valores.push(empresa.codigo);
  if (ehEmpresaLegada(empresa, env)) valores.push(ROTULO_GLOBAL);
  return valores;
}

export type LinhaUmami = { value: string; total: number };

/**
 * Soma só os valores da empresa. Ausente numa lista curta = 0; ausente numa lista cheia (100) = desconhecido,
 * porque a linha pode ter sido cortada pelo limit. Nada da lista sai daqui além da soma.
 */
export function contarDaLista(linhas: readonly LinhaUmami[], valores: readonly string[]): number | null {
  if (valores.length === 0) return null;
  let soma = 0;
  for (const v of valores) {
    const linha = linhas.find((l) => l.value === v);
    if (linha) soma += linha.total;
    else if (linhas.length >= LIMITE_LINHAS_UMAMI) return null;
  }
  return soma;
}

export type ContagensBanco = Record<ChaveBanco, number | null>;
export type SituacaoSite = "OK" | "PARCIAL" | "INDISPONIVEL";
export type EtapaResposta = { etapa: EtapaFunilPublico; rotulo: string; site: number | null; banco: number | null; temBanco: boolean; rotuloBanco: string | null };
export type RespostaFunilPublico =
  | { ligado: false }
  | { ligado: true; periodo: PeriodoFunil; site: { situacao: SituacaoSite; desde: string | null; aviso: string | null }; etapas: EtapaResposta[] };

export function montarFunilPublico(
  periodo: PeriodoFunil,
  janela: JanelaSite,
  site: Record<EtapaFunilPublico, number | null> | null,
  falhas: readonly EtapaFunilPublico[],
  banco: ContagensBanco,
): RespostaFunilPublico {
  const etapas = ETAPAS_FUNIL_PUBLICO.map((e) => ({
    etapa: e.etapa, rotulo: e.rotulo,
    site: site ? site[e.etapa] : null,
    banco: e.banco ? banco[e.banco] : null,
    temBanco: e.banco !== null,
    rotuloBanco: e.rotuloBanco,
  }));
  const falhou = falhas.length > 0;
  const conhecidas = etapas.filter((e) => e.site !== null).length;
  // Desconhecida sem falha de leitura = cortada pelo limite de 100 linhas: a leitura existiu, então é PARCIAL, nunca
  // INDISPONIVEL (Astra r3 P2). INDISPONIVEL fica para sem leitura (site null) ou todas as leituras falhando.
  const cortadas = site ? etapas.filter((e) => e.site === null && !falhas.includes(e.etapa)).length : 0;
  let situacao: SituacaoSite = conhecidas === 0 && cortadas === 0 ? "INDISPONIVEL" : conhecidas < etapas.length ? "PARCIAL" : "OK";
  if (situacao === "OK" && janela.situacao === "PARCIAL") situacao = "PARCIAL";
  const desde = janela.situacao === "SEM_COBERTURA" ? null : janela.desde;
  const aviso = janela.situacao === "SEM_COBERTURA" ? "O site ainda não era medido neste período."
    : falhou && conhecidas < etapas.length ? "Os números do site não puderam ser lidos agora."
      : conhecidas < etapas.length ? "Algumas etapas do site não puderam ser contadas para este buffet."
        : janela.situacao === "PARCIAL" ? "O site é medido só a partir do início da medição." : null;
  return { ligado: true, periodo, site: { situacao, desde, aviso }, etapas };
}
