/**
 * Cliente da Graph API para a Conversions API. Duas proteções contra envio real por engano:
 *   - modo SIMULADO por padrão: só `META_CAPI_ENVIO=real` chama a rede; no simulado o evento é marcado como enviado
 *     com `simulado = true` e nada sai do servidor;
 *   - `fetch` e endereço base injetáveis: os testes usam um servidor falso local.
 * O erro devolvido é só um código curto (HTTP, código da Meta, REDE, TEMPO): o corpo da resposta nunca é guardado,
 * porque a Meta pode ecoar parte do que recebeu.
 */

export const GRAPH_BASE_PADRAO = 'https://graph.facebook.com';
export const GRAPH_VERSAO_PADRAO = 'v23.0';
export const TEMPO_LIMITE_MS = 10_000;

export type ModoEnvio = 'SIMULADO' | 'REAL';

export function modoEnvio(env: Record<string, string | undefined> = process.env): ModoEnvio {
  return env.META_CAPI_ENVIO === 'real' ? 'REAL' : 'SIMULADO';
}

export type ResultadoEnvio =
  | { ok: true; simulado: boolean; recebidos: number | null }
  | { ok: false; erro: string; definitivo: boolean; payload?: boolean; limitado?: boolean };

export type DependenciasGraph = {
  modo: ModoEnvio;
  fetch: typeof fetch;
  base: string;
  versao: string;
  tempoLimiteMs?: number;
};

export function dependenciasGraph(env: Record<string, string | undefined> = process.env): DependenciasGraph {
  const versao = /^v[0-9]{1,3}\.[0-9]$/.test(env.META_GRAPH_VERSAO ?? '') ? env.META_GRAPH_VERSAO! : GRAPH_VERSAO_PADRAO;
  return { modo: modoEnvio(env), fetch: globalThis.fetch, base: GRAPH_BASE_PADRAO, versao };
}

/** Códigos da Meta que não melhoram com nova tentativa (token inválido/expirado, permissão, parâmetro). */
const DEFINITIVOS_META = new Set([100, 190, 200, 803]);
/** Erros da credencial ou da permissão: valem para o lote inteiro, dividir não adianta. */
const DA_CREDENCIAL = new Set([190, 200, 803]);
const LIMITES_META = new Set([4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006]);
const SUBCODIGOS_DE_LIMITE = new Set([...LIMITES_META, 2446079]);

function numeroDoCodigo(valor: unknown) {
  return typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : NaN;
}

export function codigoDeErro(status: number, corpo: unknown): { erro: string; definitivo: boolean; payload: boolean; limitado?: boolean } {
  const e = typeof corpo === 'object' && corpo !== null && 'error' in corpo
    ? (corpo as { error?: { code?: unknown; error_subcode?: unknown; is_transient?: unknown } }).error
    : undefined;
  const codigo = numeroDoCodigo(e?.code);
  const meta = Number.isSafeInteger(codigo) && codigo > 0 && codigo < 1_000_000 ? codigo : null;
  const erro = meta === null ? `HTTP_${status}` : `HTTP_${status}:META_${meta}`;
  if (status === 429 || LIMITES_META.has(codigo) || SUBCODIGOS_DE_LIMITE.has(numeroDoCodigo(e?.error_subcode))) {
    return { erro, definitivo: false, payload: false, limitado: true };
  }
  // Falhas de serviço e de tempo têm precedência sobre uma rejeição definitiva do corpo.
  if (status >= 500 || status === 408 || codigo === 1 || codigo === 2 || e?.is_transient === true) {
    return { erro, definitivo: false, payload: false };
  }
  const definitivo = (meta !== null && DEFINITIVOS_META.has(meta)) || (status >= 400 && status < 500);
  // Rejeição do conteúdo (400 que não é da credencial): um evento ruim pode estar derrubando o lote.
  const payload = definitivo && status === 400 && !(meta !== null && DA_CREDENCIAL.has(meta));
  return { erro, definitivo, payload };
}

export async function enviarEventos(
  deps: DependenciasGraph,
  pixelId: string,
  token: string,
  corpo: { data: unknown[]; test_event_code?: string },
): Promise<ResultadoEnvio> {
  if (!/^[0-9]{5,20}$/.test(pixelId)) return { ok: false, erro: 'PIXEL_INVALIDO', definitivo: true };
  if (deps.modo === 'SIMULADO') return { ok: true, simulado: true, recebidos: corpo.data.length };
  const url = `${deps.base.replace(/\/+$/, '')}/${deps.versao}/${pixelId}/events`;
  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), deps.tempoLimiteMs ?? TEMPO_LIMITE_MS);
  try {
    // Token no cabeçalho, não na URL: URL aparece em logs de proxy.
    const resposta = await deps.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
      signal: controle.signal,
    });
    let json: unknown = null;
    try {
      json = await resposta.json();
    } catch {
      if (controle.signal.aborted && resposta.status !== 429) return { ok: false, erro: 'TEMPO', definitivo: false };
    }
    if (!resposta.ok || (typeof json === 'object' && json !== null && 'error' in json && json.error != null)) {
      const c = codigoDeErro(resposta.status, json);
      return { ok: false, erro: c.erro, definitivo: c.definitivo,
        ...(c.payload && { payload: true }), ...(c.limitado && { limitado: true }) };
    }
    const recebidos = typeof json === 'object' && json !== null && 'events_received' in json
      ? (json as { events_received?: unknown }).events_received
      : null;
    return { ok: true, simulado: false, recebidos: typeof recebidos === 'number' && Number.isSafeInteger(recebidos) && recebidos >= 0 ? recebidos : null };
  } catch (erro) {
    const abortado = erro instanceof Error && erro.name === 'AbortError';
    return { ok: false, erro: abortado ? 'TEMPO' : 'REDE', definitivo: false };
  } finally {
    clearTimeout(tempo);
  }
}
