import { BASE_CLOUD, ETAPAS_FUNIL_PUBLICO, contarDaLista, type ConfiguracaoFunilPublico, type EtapaFunilPublico, type LinhaUmami } from "./funil-publico.ts";

/**
 * Leitura do Umami para o funil público. Só servidor; a chave nunca sai daqui (nem em log nem em erro).
 * Uma chamada por evento e janela serve a todos os buffets: a lista inteira fica em cache e cada buffet recebe só a
 * própria soma (contarDaLista). Cotas (Astra r1/r2): 20 chamadas novas por 15 s no processo (2 instâncias = 40 < 50 do
 * Cloud) e 10 por empresa, para uma empresa não esgotar a das outras. Acerto de cache e chamada em voo não gastam cota.
 */
export const TIMEOUT_MS = 5_000;
export const CORPO_MAX = 1_000_000;
export const JANELA_COTA_MS = 15_000;
export const COTA_PROCESSO = 20;
export const COTA_EMPRESA = 10;
export const MAX_ENTRADAS = 200;
const VALIDADE_ABERTO_MS = 5 * 60_000;
const VALIDADE_FECHADO_MS = 60 * 60_000;
const VALIDADE_FALHA_MS = 60_000;

export type CodigoFalhaUmami = "UMAMI_TIMEOUT" | "UMAMI_REDE" | "UMAMI_FORMATO" | "UMAMI_CORPO_GRANDE" | "UMAMI_COTA" | `UMAMI_HTTP_${number}`;
export type LeituraEtapa = { ok: true; linhas: LinhaUmami[] } | { ok: false; codigo: CodigoFalhaUmami };

type Entrada = { leitura: LeituraEtapa; expiraEm: number };
type Dependencias = { fetch: typeof fetch; agora: () => number; registrar: (codigo: CodigoFalhaUmami) => void };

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
export async function lerCorpoLimitado(resposta: Response, maxBytes: number): Promise<string | null> {
  if (!resposta.body) return "";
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
  return new TextDecoder("utf-8").decode(junto);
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
    registrar: deps.registrar ?? ((codigo) => console.warn(`[marketing/funil-publico] ${codigo}`)),
  };
  const cache = new Map<string, Entrada>();
  const emVoo = new Map<string, Promise<LeituraEtapa>>();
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

  function guardar(chave: string, leitura: LeituraEtapa, fimMs: number) {
    const validade = !leitura.ok ? VALIDADE_FALHA_MS : fimMs >= d.agora() ? VALIDADE_ABERTO_MS : VALIDADE_FECHADO_MS;
    cache.delete(chave);
    cache.set(chave, { leitura, expiraEm: d.agora() + validade });
    while (cache.size > MAX_ENTRADAS) cache.delete(cache.keys().next().value as string);
  }

  async function buscar(cfg: ConfiguracaoFunilPublico, evento: EtapaFunilPublico, inicioMs: number, fimMs: number): Promise<LeituraEtapa> {
    const url = `${cfg.base}/websites/${encodeURIComponent(cfg.websiteId)}/event-data/values?`
      + new URLSearchParams({ startAt: String(inicioMs), endAt: String(fimMs), eventName: evento, propertyName: "empresa" }).toString();
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), TIMEOUT_MS);
    try {
      const resposta = await d.fetch(url, {
        method: "GET", cache: "no-store", redirect: "error", signal: controle.signal,
        headers: cabecalhosUmami(cfg),
      });
      // Astra r4 P2: erro HTTP libera a conexão já (o corpo não é lido; o timeout é desarmado no finally).
      if (!resposta.ok) { void resposta.body?.cancel().catch(() => {}); return { ok: false, codigo: `UMAMI_HTTP_${resposta.status}` }; }
      const tamanho = Number(resposta.headers.get("content-length") ?? "0");
      if (tamanho > CORPO_MAX) { void resposta.body?.cancel().catch(() => {}); return { ok: false, codigo: "UMAMI_CORPO_GRANDE" }; }
      const texto = await lerCorpoLimitado(resposta, CORPO_MAX);
      if (texto === null) return { ok: false, codigo: "UMAMI_CORPO_GRANDE" };
      let corpo: unknown;
      try { corpo = JSON.parse(texto); } catch { return { ok: false, codigo: "UMAMI_FORMATO" }; }
      const linhas = validarLinhas(corpo);
      return linhas ? { ok: true, linhas } : { ok: false, codigo: "UMAMI_FORMATO" };
    } catch {
      return { ok: false, codigo: controle.signal.aborted ? "UMAMI_TIMEOUT" : "UMAMI_REDE" };
    } finally {
      clearTimeout(relogio);
    }
  }

  async function lerEtapa(cfg: ConfiguracaoFunilPublico, empresaId: string, evento: EtapaFunilPublico, inicioMs: number, fimMs: number): Promise<LeituraEtapa> {
    // A chave do cache nunca leva a chave da API nem a empresa: a lista é a mesma para todos os buffets.
    const chave = `${cfg.base}|${cfg.websiteId}|${evento}|${inicioMs}|${fimMs}`;
    const guardada = cache.get(chave);
    if (guardada && guardada.expiraEm > d.agora()) return guardada.leitura;
    const voando = emVoo.get(chave);
    if (voando) return voando;
    if (!podeGastar(empresaId)) return { ok: false, codigo: "UMAMI_COTA" };
    const promessa = buscar(cfg, evento, inicioMs, fimMs).then((leitura) => {
      if (!leitura.ok) d.registrar(leitura.codigo);
      guardar(chave, leitura, fimMs);
      return leitura;
    }).finally(() => emVoo.delete(chave));
    emVoo.set(chave, promessa);
    return promessa;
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

  return { lerEtapa, lerFunil, _estado: { cache, emVoo, uso } };
}

let leitorDoProcesso: ReturnType<typeof criarLeitorUmami> | null = null;
export function leitorUmamiDoProcesso() {
  leitorDoProcesso ??= criarLeitorUmami();
  return leitorDoProcesso;
}
