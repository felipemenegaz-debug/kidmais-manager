import { modoDaFlag } from '../../config/ler.ts';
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
  return modoDaFlag('META_CAPI_ENVIO', env) === 'real' ? 'REAL' : 'SIMULADO';
}

export type ResultadoEnvio =
  | { ok: true; simulado: boolean }
  | { ok: false; erro: string; credencial?: boolean };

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

const DA_CREDENCIAL = new Set([10, 102, 190, 803]);
const CODIGOS_DE_LIMITE = new Set([4, 17, 32, 613, 80004]);
const SUBCODIGOS_DE_LIMITE = new Set([4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 2446079]);

function numeroDoCodigo(valor: unknown) {
  return typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : NaN;
}

function classificarErro(status: number, corpo: unknown) {
  const e = typeof corpo === 'object' && corpo !== null && 'error' in corpo
    ? (corpo as { error?: { code?: unknown; error_subcode?: unknown } }).error
    : undefined;
  const codigo = numeroDoCodigo(e?.code);
  const meta = Number.isSafeInteger(codigo) && codigo > 0 && codigo < 1_000_000 ? codigo : null;
  const erro = meta === null ? `HTTP_${status}` : `HTTP_${status}:META_${meta}`;
  const limitado = status === 429 || CODIGOS_DE_LIMITE.has(codigo) || SUBCODIGOS_DE_LIMITE.has(numeroDoCodigo(e?.error_subcode));
  const credencial = !limitado && (status === 401 || status === 403 || (status < 500 &&
    (DA_CREDENCIAL.has(codigo) || (meta !== null && meta >= 200 && meta <= 299))));
  return { erro, meta, limitado, credencial };
}

function codigoDeErro(status: number, corpo: unknown): ResultadoEnvio {
  const { erro, credencial } = classificarErro(status, corpo);
  return { ok: false, erro, ...(credencial && { credencial: true }) };
}

export type ResultadoConferencia =
  | { ok: true; nome: string }
  | { ok: false; definitivo: false; erro: string }
  | { ok: false; definitivo: true; erro: string };

export async function conferirConjuntoDeDados(
  deps: DependenciasGraph, pixelId: string, token: string,
): Promise<ResultadoConferencia> {
  if (!/^[0-9]{5,20}$/.test(pixelId)) {
    return { ok: false, definitivo: true, erro: 'PIXEL_INVALIDO' };
  }
  // A leitura usa um campo específico de pixel, inclusive quando o envio está simulado.
  const url = `${deps.base.replace(/\/+$/, '')}/${deps.versao}/${pixelId}?fields=id,name,last_fired_time`;
  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), deps.tempoLimiteMs ?? 5_000);
  try {
    const resposta = await deps.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: { authorization: `Bearer ${token}` },
      signal: controle.signal,
    });
    if (resposta.type === 'opaqueredirect') return { ok: false, definitivo: false, erro: 'REDIRECIONAMENTO' };
    const { status } = resposta;
    if (status >= 300 && status < 400) return { ok: false, definitivo: false, erro: `HTTP_${status}` };
    const json: unknown = await resposta.json().catch(() => null);
    if (controle.signal.aborted) return { ok: false, definitivo: false, erro: 'TEMPO' };
    const objeto = typeof json === 'object' && json !== null ? json : null;
    if (!resposta.ok || (objeto && 'error' in objeto && objeto.error != null)) {
      const { erro, meta, limitado, credencial } = classificarErro(status, json);
      if (!limitado && status >= 400 && status < 500 && (meta === 100 || meta === 803)) {
        return { ok: false, definitivo: true, erro };
      }
      if (credencial && meta !== 803) return { ok: false, definitivo: true, erro };
      if (!limitado && status < 500 && (meta === 401 || meta === 403)) return { ok: false, definitivo: true, erro };
      return { ok: false, definitivo: false, erro };
    }
    if (objeto && (!('id' in objeto) || objeto.id !== pixelId)) {
      return { ok: false, definitivo: true, erro: 'PIXEL_DIVERGENTE' };
    }
    if (objeto && 'id' in objeto && 'name' in objeto && typeof objeto.name === 'string' && !objeto.name.includes(token)) {
      const nome = [...objeto.name.trim()].slice(0, 120).join('').trim();
      if (nome) return { ok: true, nome };
    }
    return { ok: false, definitivo: false, erro: 'CONFIRMACAO_INCONCLUSIVA' };
  } catch (erro) {
    const abortado = controle.signal.aborted || (erro instanceof Error && erro.name === 'AbortError');
    return { ok: false, definitivo: false, erro: abortado ? 'TEMPO' : 'REDE' };
  } finally {
    clearTimeout(tempo);
  }
}

export async function enviarEventos(
  deps: DependenciasGraph,
  pixelId: string,
  token: string,
  corpo: { data: unknown[]; test_event_code?: string },
): Promise<ResultadoEnvio> {
  if (!/^[0-9]{5,20}$/.test(pixelId)) return { ok: false, erro: 'PIXEL_INVALIDO' };
  if (deps.modo === 'SIMULADO') return { ok: true, simulado: true };
  const url = `${deps.base.replace(/\/+$/, '')}/${deps.versao}/${pixelId}/events`;
  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), deps.tempoLimiteMs ?? TEMPO_LIMITE_MS);
  try {
    // Token no cabeçalho, não na URL: URL aparece em logs de proxy.
    const resposta = await deps.fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
      signal: controle.signal,
    });
    if (resposta.type === 'opaqueredirect') return { ok: false, erro: 'REDIRECIONAMENTO' };
    if (resposta.status >= 300 && resposta.status < 400) return { ok: false, erro: `HTTP_${resposta.status}` };
    let json: unknown;
    try {
      json = await resposta.json();
    } catch {
      if (controle.signal.aborted && resposta.status !== 429) return { ok: false, erro: 'TEMPO' };
      return resposta.ok ? { ok: false, erro: 'CONFIRMACAO_INCONCLUSIVA' } : codigoDeErro(resposta.status, null);
    }
    if (!resposta.ok || (typeof json === 'object' && json !== null && 'error' in json && json.error != null)) {
      return codigoDeErro(resposta.status, json);
    }
    const recebidos = typeof json === 'object' && json !== null && 'events_received' in json
      ? (json as { events_received?: unknown }).events_received
      : null;
    return recebidos === corpo.data.length
      ? { ok: true, simulado: false }
      : { ok: false, erro: 'CONFIRMACAO_INCONCLUSIVA' };
  } catch (erro) {
    const abortado = controle.signal.aborted || (erro instanceof Error && erro.name === 'AbortError');
    return { ok: false, erro: abortado ? 'TEMPO' : 'REDE' };
  } finally {
    clearTimeout(tempo);
  }
}
