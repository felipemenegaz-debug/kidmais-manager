import { BASE_CLOUD, ETAPAS_FUNIL_PUBLICO, contarDaLista, dataCivilValida, inicioDoDiaSaoPaulo, type ConfiguracaoFunilPublico, type EtapaFunilPublico, type LinhaUmami } from "./funil-publico.ts";
import { JANELA_COTA_MS } from "./umami-cota.ts";

export { JANELA_COTA_MS } from "./umami-cota.ts";

/**
 * Leitura do Umami para o funil público. Só servidor; a chave nunca sai daqui (nem em log nem em erro).
 * Uma chamada por evento e janela serve a todos os buffets: a lista inteira fica em cache e cada buffet recebe só a
 * própria soma (contarDaLista). Cotas (Astra r1/r2): 20 chamadas novas por 15 s no processo (2 instâncias = 40 < 50 do
 * Cloud) e 10 por empresa, para uma empresa não esgotar a das outras. Acerto de cache e chamada em voo não gastam cota.
 */
export const TIMEOUT_MS = 5_000;
export const CORPO_MAX = 1_000_000;
export const COTA_PROCESSO = 20;
export const COTA_EMPRESA = 10;
export const MAX_ENTRADAS = 200;
const VALIDADE_ABERTO_MS = 5 * 60_000;
const VALIDADE_FECHADO_MS = 60 * 60_000;
const VALIDADE_FALHA_MS = 60_000;

export type CodigoFalhaUmami = "UMAMI_TIMEOUT" | "UMAMI_REDE" | "UMAMI_FORMATO" | "UMAMI_CORPO_GRANDE" | "UMAMI_COTA" | `UMAMI_HTTP_${number}`;
type FalhaUmami = { ok: false; codigo: CodigoFalhaUmami };
type LeituraUmami<T> = { ok: true; dados: T } | FalhaUmami;
export type LeituraEtapa = { ok: true; linhas: LinhaUmami[] } | FalhaUmami;

type Dependencias = { fetch: typeof fetch; agora: () => number; agoraMonotono: () => number; registrar: (codigo: CodigoFalhaUmami) => void };
export type MetricaPainelUmami = "path" | "referrer" | "device" | "city";
const VALIDADE_PAINEL_MS = 15 * 60_000;
const LINHAS_POR_PAGINA = 100;
const CAMPOS_STATS = ["pageviews", "visitors", "visits", "bounces", "totaltime"] as const;
export type EstatisticasUmami = Record<(typeof CAMPOS_STATS)[number], number>;

function contagem(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;
}

function validarStats(corpo: unknown): EstatisticasUmami | null {
  if (!corpo || typeof corpo !== "object") return null;
  const campos = corpo as Record<string, unknown>;
  const dados = {} as EstatisticasUmami;
  for (const campo of CAMPOS_STATS) {
    const valor = campos[campo];
    if (!contagem(valor)) return null;
    dados[campo] = valor;
  }
  return dados.visits >= dados.bounces ? dados : null;
}

function validarLinhasXY(corpo: unknown): LinhaUmami[] | null {
  if (!Array.isArray(corpo)) return null;
  const linhas: LinhaUmami[] = [];
  for (const item of corpo) {
    if (!item || typeof item !== "object") return null;
    const { x, y } = item as Record<string, unknown>;
    if ((typeof x !== "string" && x !== null) || !contagem(y)) return null;
    linhas.push({ value: x ?? "", total: y });
  }
  return linhas;
}

function validarSerie(corpo: unknown, inicioMs: number, fimMs: number): LinhaUmami[] | null {
  if (!corpo || typeof corpo !== "object") return null;
  const { pageviews, sessions } = corpo as Record<string, unknown>;
  const vistas = validarLinhasXY(pageviews);
  const visitas = validarLinhasXY(sessions);
  const data = /^\d{4}-\d{2}-\d{2}(?:[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/;
  if (!vistas || !visitas) return null;
  for (const serie of [vistas, visitas]) {
    const dias = new Set<string>();
    for (const linha of serie) {
      if (!data.test(linha.value)) return null;
      const dia = linha.value.slice(0, 10);
      if (!dataCivilValida(dia) || dias.has(dia)) return null;
      const inicioDoDia = inicioDoDiaSaoPaulo(dia);
      if (inicioDoDia < inicioMs || inicioDoDia > fimMs) return null;
      dias.add(dia);
      linha.value = dia;
    }
  }
  return visitas;
}

export function validarLinhas(corpo: unknown): LinhaUmami[] | null {
  if (!Array.isArray(corpo)) return null;
  const linhas: LinhaUmami[] = [];
  for (const item of corpo) {
    if (!item || typeof item !== "object") return null;
    const { value, total } = item as Record<string, unknown>;
    if (typeof value !== "string" || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) return null;
    linhas.push({ value, total });
  }
  return linhas;
}

/**
 * Lê o corpo contando BYTES (não unidades UTF-16) e cancela o stream assim que passa do teto, sem carregar o resto
 * (Astra r3 P2: sem Content-Length, text() carregaria tudo antes da conferência). null = passou do teto.
 */
async function lerBytesLimitados(resposta: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!resposta.body) return new Uint8Array();
  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await leitor.cancel().catch(() => {}); return null; }
    partes.push(value);
  }
  const junto = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { junto.set(p, pos); pos += p.byteLength; }
  return junto;
}

export async function lerCorpoLimitado(resposta: Response, maxBytes: number): Promise<string | null> {
  const bytes = await lerBytesLimitados(resposta, maxBytes);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/**
 * Cabeçalho de autenticação pela base já validada (Astra r4 P1): o Umami Cloud aceita a chave da API em
 * `x-umami-api-key`; o Umami próprio (base local) aceita o token de login em Authorization: Bearer.
 */
export function cabecalhosUmami(cfg: ConfiguracaoFunilPublico): Record<string, string> {
  return cfg.base === BASE_CLOUD
    ? { "x-umami-api-key": cfg.chave, Accept: "application/json" }
    : { Authorization: "Bearer " + cfg.chave, Accept: "application/json" };
}

export function criarLeitorUmami(deps: Partial<Dependencias> = {}) {
  const d: Dependencias = {
    fetch: deps.fetch ?? ((...a) => fetch(...a)),
    agora: deps.agora ?? Date.now,
    agoraMonotono: deps.agoraMonotono ?? (() => performance.now()),
    registrar: deps.registrar ?? ((codigo) => console.warn(`[marketing/funil-publico] ${codigo}`)),
  };
  // Janela móvel única (no máximo COTA_PROCESSO registros): a empresa vai junto do instante e sai com ele (Astra r3 P3).
  const uso: { em: number; empresaId: string }[] = [];

  function podeGastar(empresaId: string) {
    const limite = d.agora() - JANELA_COTA_MS;
    while (uso.length && uso[0].em <= limite) uso.shift();
    const daEmpresa = uso.filter((u) => u.empresaId === empresaId).length;
    if (uso.length >= COTA_PROCESSO || daEmpresa >= COTA_EMPRESA) return false;
    uso.push({ em: d.agora(), empresaId });
    return true;
  }

  function criarCache<T>() {
    const cache = new Map<string, { leitura: LeituraUmami<T>; expiraEm: number }>();
    const emVoo = new Map<string, Promise<LeituraUmami<T>>>();
    async function ler(chave: string, empresaId: string | null, validade: () => number, buscarDados: () => Promise<LeituraUmami<T>>) {
      const guardada = cache.get(chave);
      if (guardada && guardada.expiraEm > d.agora()) return guardada.leitura;
      const voando = emVoo.get(chave);
      if (voando) return voando;
      if (empresaId !== null && !podeGastar(empresaId)) return { ok: false, codigo: "UMAMI_COTA" } as const;
      const promessa = buscarDados().then((leitura) => {
        if (!leitura.ok && leitura.codigo === "UMAMI_COTA") return leitura;
        if (!leitura.ok) d.registrar(leitura.codigo);
        cache.delete(chave);
        cache.set(chave, { leitura, expiraEm: d.agora() + (leitura.ok ? validade() : VALIDADE_FALHA_MS) });
        while (cache.size > MAX_ENTRADAS) cache.delete(cache.keys().next().value as string);
        return leitura;
      }).finally(() => emVoo.delete(chave));
      emVoo.set(chave, promessa);
      return promessa;
    }
    return { ler, cache, emVoo };
  }

  const funil = criarCache<LinhaUmami[]>();
  const painelLinhas = criarCache<LinhaUmami[]>();
  const painelStats = criarCache<EstatisticasUmami>();
  const metricas = criarCache<LinhaUmami[]>();
  const metricasEmProgresso = new Map<string, {
    linhas: LinhaUmami[];
    chaves: Set<string | null>;
    bytesRestantes: number;
    expiraEm: number;
  }>();

  async function buscar<T>(cfg: ConfiguracaoFunilPublico, recurso: string, params: Record<string, string>, validar: (corpo: unknown, bytes: number) => T | null, maxBytes = CORPO_MAX, timeoutMs = TIMEOUT_MS): Promise<LeituraUmami<T>> {
    const url = `${cfg.base}/websites/${encodeURIComponent(cfg.websiteId)}/${recurso}?${new URLSearchParams(params)}`;
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), Math.ceil(timeoutMs));
    try {
      const resposta = await d.fetch(url, {
        method: "GET", cache: "no-store", redirect: "error", signal: controle.signal,
        headers: cabecalhosUmami(cfg),
      });
      // Astra r4 P2: erro HTTP libera a conexão já (o corpo não é lido; o timeout é desarmado no finally).
      if (!resposta.ok) { void resposta.body?.cancel().catch(() => {}); return { ok: false, codigo: `UMAMI_HTTP_${resposta.status}` }; }
      const tamanho = Number(resposta.headers.get("content-length") ?? "0");
      if (tamanho > maxBytes) { void resposta.body?.cancel().catch(() => {}); return { ok: false, codigo: "UMAMI_CORPO_GRANDE" }; }
      const bytes = await lerBytesLimitados(resposta, maxBytes);
      if (bytes === null) return { ok: false, codigo: "UMAMI_CORPO_GRANDE" };
      let corpo: unknown;
      try { corpo = JSON.parse(new TextDecoder().decode(bytes)); } catch { return { ok: false, codigo: "UMAMI_FORMATO" }; }
      const dados = validar(corpo, bytes.byteLength);
      return dados === null ? { ok: false, codigo: "UMAMI_FORMATO" } : { ok: true, dados };
    } catch {
      return { ok: false, codigo: controle.signal.aborted ? "UMAMI_TIMEOUT" : "UMAMI_REDE" };
    } finally {
      clearTimeout(relogio);
    }
  }

  async function lerEtapa(cfg: ConfiguracaoFunilPublico, empresaId: string, evento: EtapaFunilPublico, inicioMs: number, fimMs: number): Promise<LeituraEtapa> {
    // A chave do cache nunca leva a chave da API nem a empresa: a lista é a mesma para todos os buffets.
    const chave = `${cfg.base}|${cfg.websiteId}|${evento}|${inicioMs}|${fimMs}`;
    const leitura = await funil.ler(chave, empresaId, () => fimMs >= d.agora() ? VALIDADE_ABERTO_MS : VALIDADE_FECHADO_MS,
      () => buscar(cfg, "event-data/values", {
        startAt: String(inicioMs), endAt: String(fimMs), eventName: evento, propertyName: "empresa",
      }, validarLinhas));
    return leitura.ok ? { ok: true, linhas: leitura.dados } : leitura;
  }

  function lerPainel<T>(
    cache: ReturnType<typeof criarCache<T>>, cfg: ConfiguracaoFunilPublico,
    empresaId: string, tag: string, inicioMs: number, fimMs: number,
    recurso: string, opcoes: Record<string, string>, validar: (corpo: unknown) => T | null,
  ) {
    const params = { ...opcoes, startAt: String(inicioMs), endAt: String(fimMs), tag };
    const chave = JSON.stringify([cfg.base, cfg.websiteId, empresaId, recurso, params]);
    return cache.ler(chave, empresaId, () => VALIDADE_PAINEL_MS, () => buscar(cfg, recurso, params, validar));
  }

  function lerEstatisticas(cfg: ConfiguracaoFunilPublico, empresaId: string, tag: string, inicioMs: number, fimMs: number) {
    return lerPainel(painelStats, cfg, empresaId, tag, inicioMs, fimMs, "stats", {}, validarStats);
  }

  function lerSerie(cfg: ConfiguracaoFunilPublico, empresaId: string, tag: string, inicioMs: number, fimMs: number) {
    return lerPainel(painelLinhas, cfg, empresaId, tag, inicioMs, fimMs, "pageviews",
      { unit: "day", timezone: "America/Sao_Paulo" }, (corpo) => validarSerie(corpo, inicioMs, fimMs));
  }

  function lerMetrica(cfg: ConfiguracaoFunilPublico, empresaId: string, tag: string, inicioMs: number, fimMs: number, type: MetricaPainelUmami) {
    const params = { type, tag, startAt: String(inicioMs), endAt: String(fimMs), limit: String(LINHAS_POR_PAGINA) };
    const chave = JSON.stringify([cfg.base, cfg.websiteId, empresaId, params]);
    // Guarda o prefixo da consulta para retomar após a renovação da cota.
    return metricas.ler(chave, null, () => VALIDADE_PAINEL_MS, async () => {
      const prazo = d.agoraMonotono() + TIMEOUT_MS;
      const guardada = metricasEmProgresso.get(chave);
      metricasEmProgresso.delete(chave);
      const progresso = guardada && guardada.expiraEm > d.agora() ? guardada : {
        linhas: [], chaves: new Set<string | null>(), bytesRestantes: CORPO_MAX, expiraEm: d.agora() + VALIDADE_PAINEL_MS,
      };
      for (;;) {
        const restante = prazo - d.agoraMonotono();
        if (restante <= 0) return { ok: false, codigo: "UMAMI_TIMEOUT" };
        if (!podeGastar(empresaId)) {
          metricasEmProgresso.set(chave, progresso);
          while (metricasEmProgresso.size > MAX_ENTRADAS) {
            metricasEmProgresso.delete(metricasEmProgresso.keys().next().value as string);
          }
          return { ok: false, codigo: "UMAMI_COTA" };
        }
        const offset = String(progresso.linhas.length);
        const leitura = await buscar(cfg, "metrics", { ...params, offset }, (corpo, bytes) => {
          const linhas = validarLinhasXY(corpo);
          if (!linhas || linhas.length > LINHAS_POR_PAGINA) return null;
          return { linhas, chaves: (corpo as { x: string | null }[]).map(({ x }) => x), bytes };
        }, progresso.bytesRestantes, restante);
        if (d.agoraMonotono() >= prazo) return { ok: false, codigo: "UMAMI_TIMEOUT" };
        if (!leitura.ok) return leitura;
        progresso.bytesRestantes -= leitura.dados.bytes;
        for (const valor of leitura.dados.chaves) {
          // Uma sobreposição invalida todas as páginas acumuladas.
          if (progresso.chaves.has(valor)) return { ok: false, codigo: "UMAMI_FORMATO" };
          progresso.chaves.add(valor);
        }
        progresso.linhas.push(...leitura.dados.linhas);
        if (leitura.dados.linhas.length < LINHAS_POR_PAGINA) return { ok: true, dados: progresso.linhas };
      }
    });
  }

  /**
   * Lê as 5 etapas e devolve só a soma dos valores da empresa. `falhas` = etapas cuja LEITURA falhou; uma etapa
   * desconhecida fora de `falhas` foi cortada pelo limite de 100 linhas (Astra r3 P2: motivo por etapa).
   */
  async function lerFunil(cfg: ConfiguracaoFunilPublico, empresaId: string, valores: readonly string[], inicioMs: number, fimMs: number) {
    const leituras = await Promise.all(ETAPAS_FUNIL_PUBLICO.map((e) => lerEtapa(cfg, empresaId, e.etapa, inicioMs, fimMs)));
    const site = {} as Record<EtapaFunilPublico, number | null>;
    const falhas: EtapaFunilPublico[] = [];
    ETAPAS_FUNIL_PUBLICO.forEach((e, i) => {
      const l = leituras[i];
      if (!l.ok) falhas.push(e.etapa);
      site[e.etapa] = l.ok ? contarDaLista(l.linhas, valores) : null;
    });
    return { site, falhas, falhou: falhas.length > 0 };
  }

  return { lerEtapa, lerFunil, lerEstatisticas, lerSerie, lerMetrica, _estado: { cache: funil.cache, emVoo: funil.emVoo, uso } };
}

// As duas rotas podem ser empacotadas em pontos de entrada distintos no mesmo processo.
const estadoDoProcesso = globalThis as typeof globalThis & { leitorUmamiMarketing?: ReturnType<typeof criarLeitorUmami> };
export function leitorUmamiDoProcesso() {
  estadoDoProcesso.leitorUmamiMarketing ??= criarLeitorUmami();
  return estadoDoProcesso.leitorUmamiMarketing;
}
