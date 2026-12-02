import { createHash } from 'node:crypto';
import { db } from '../../db/postgres.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { conexaoEnvioMeta, versaoGraph, type ConexaoEnvioMeta } from './meta.ts';

/**
 * Wall-e A1 (áudio vira texto): busca o áudio que o cliente mandou pela Cloud API, só em memória. Nunca grava o áudio
 * (nem em disco, nem no banco) e nunca o registra em log. Duas chamadas, as duas com o token da conexão CONFIGURADA da
 * empresa dona da entrada:
 *   1. GET https://graph.facebook.com/<versão>/<id>?phone_number_id=<número> — a Meta devolve a URL temporária, o tipo, o
 *      tamanho e o sha256 (o phone_number_id faz a Meta recusar mídia de outro número);
 *   2. GET da URL, que só pode ser https num host da lista fechada da Meta; redirecionamento é seguido à mão, no máximo
 *      dois, e só para outro host da lista.
 * Limite de 1 MiB conferido no tamanho informado e de novo durante a leitura (corta ao passar). Um único prazo curto
 * vale para as duas chamadas. Qualquer falha lança AUDIO_INDISPONIVEL (o worker manda a entrada para a equipe).
 */
export const BYTES_MAXIMOS_AUDIO_META = 1024 * 1024;
export const PRAZO_DOWNLOAD_AUDIO_MS = 8000;
/** Hosts em que a Meta entrega a mídia do WhatsApp (URL temporária do passo 1). Lista fechada, comparação exata. */
export const HOSTS_MIDIA_META: ReadonlySet<string> = new Set(['lookaside.fbsbx.com', 'lookaside.facebook.com']);
const MAX_REDIRECIONAMENTOS = 2;
const BYTES_MAXIMOS_DESCRICAO = 8192;

export type AudioBaixado = { bytes: Uint8Array; mime: string | null };
export class AudioIndisponivel extends Error {
  readonly causa: string;
  constructor(causa: string) { super('AUDIO_INDISPONIVEL'); this.causa = causa; }
}

function urlDaMidia(valor: unknown): URL | null {
  if (typeof valor !== 'string' || valor.length > 2048) return null;
  let url: URL;
  try { url = new URL(valor); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !HOSTS_MIDIA_META.has(url.hostname.toLowerCase())) return null;
  return url;
}

async function lerLimitado(r: Response, limite: number, causa: string): Promise<Uint8Array> {
  const reader = r.body?.getReader();
  if (!reader) throw new AudioIndisponivel(causa);
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const parte = await reader.read();
      if (parte.done) break;
      total += parte.value.byteLength;
      if (total > limite) { await reader.cancel().catch(() => {}); throw new AudioIndisponivel(causa); }
      partes.push(parte.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.byteLength; }
  return bytes;
}

/** Passo 1 + passo 2 com uma conexão já decifrada. `buscar` injetável (testes nunca chamam a Meta). */
export async function baixarAudioMeta(conexao: ConexaoEnvioMeta, midiaId: string, deps: { buscar?: typeof fetch; env?: NodeJS.ProcessEnv; prazoMs?: number } = {}): Promise<AudioBaixado> {
  if (typeof midiaId !== 'string' || midiaId.length < 1 || midiaId.length > 512 || midiaId.includes('\u0000')) throw new AudioIndisponivel('ID_INVALIDO');
  if (!/^\d{1,32}$/.test(conexao.phoneNumberId) || !conexao.token) throw new AudioIndisponivel('SEM_CONEXAO');
  let versao: string;
  try { versao = versaoGraph(deps.env); } catch { throw new AudioIndisponivel('SEM_VERSAO'); }
  const buscar = deps.buscar ?? fetch;
  const sinal = AbortSignal.timeout(deps.prazoMs ?? PRAZO_DOWNLOAD_AUDIO_MS);
  const cabecalhos = { Authorization: `Bearer ${conexao.token}` };
  try {
    const consulta = `https://graph.facebook.com/${versao}/${encodeURIComponent(midiaId)}?phone_number_id=${conexao.phoneNumberId}`;
    const r1 = await buscar(consulta, { method: 'GET', redirect: 'error', signal: sinal, cache: 'no-store', headers: { ...cabecalhos, accept: 'application/json' } });
    if (r1.status < 200 || r1.status > 299) { await r1.body?.cancel().catch(() => {}); throw new AudioIndisponivel('CONSULTA_HTTP'); }
    let info: { url?: unknown; mime_type?: unknown; file_size?: unknown; sha256?: unknown };
    try { info = JSON.parse(new TextDecoder().decode(await lerLimitado(r1, BYTES_MAXIMOS_DESCRICAO, 'CONSULTA_GRANDE'))); } catch (e) { if (e instanceof AudioIndisponivel) throw e; throw new AudioIndisponivel('CONSULTA_INVALIDA'); }
    let url = urlDaMidia(info?.url);
    if (!url) throw new AudioIndisponivel('URL_FORA_DA_LISTA');
    const tamanho = typeof info.file_size === 'number' ? info.file_size : typeof info.file_size === 'string' && /^\d{1,9}$/.test(info.file_size) ? Number(info.file_size) : NaN;
    if (!Number.isInteger(tamanho) || tamanho < 1) throw new AudioIndisponivel('SEM_TAMANHO');
    if (tamanho > BYTES_MAXIMOS_AUDIO_META) throw new AudioIndisponivel('GRANDE_DEMAIS');
    const mime = typeof info.mime_type === 'string' && /^[\x20-\x7e]{1,128}$/.test(info.mime_type) ? info.mime_type : null;
    const sha256 = typeof info.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(info.sha256) ? info.sha256.toLowerCase() : null;
    for (let saltos = 0; ; saltos++) {
      const r2: Response = await buscar(url.href, { method: 'GET', redirect: 'manual', signal: sinal, cache: 'no-store', headers: cabecalhos });
      if (r2.status >= 300 && r2.status <= 399) {
        await r2.body?.cancel().catch(() => {});
        const destino: string | null = r2.headers.get('location');
        let proxima: URL | null = null;
        try { proxima = destino ? urlDaMidia(new URL(destino, url).href) : null; } catch { proxima = null; }
        if (!proxima || saltos >= MAX_REDIRECIONAMENTOS) throw new AudioIndisponivel('REDIRECIONAMENTO');
        url = proxima;
        continue;
      }
      if (r2.status < 200 || r2.status > 299) { await r2.body?.cancel().catch(() => {}); throw new AudioIndisponivel('DOWNLOAD_HTTP'); }
      const declarado = r2.headers.get('content-length');
      if (declarado !== null && (!/^\d{1,12}$/.test(declarado) || Number(declarado) > BYTES_MAXIMOS_AUDIO_META)) { await r2.body?.cancel().catch(() => {}); throw new AudioIndisponivel('GRANDE_DEMAIS'); }
      const bytes = await lerLimitado(r2, BYTES_MAXIMOS_AUDIO_META, 'GRANDE_DEMAIS');
      if (bytes.byteLength !== tamanho) throw new AudioIndisponivel('TAMANHO_DIFERENTE');
      if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256) throw new AudioIndisponivel('SHA256_DIFERENTE');
      return { bytes, mime };
    }
  } catch (erro) {
    if (erro instanceof AudioIndisponivel) throw erro;
    throw new AudioIndisponivel(sinal.aborted ? 'PRAZO' : 'REDE');
  }
}

/**
 * Porta padrão do worker: a conexão Meta CONFIGURADA da empresa DONA da entrada neste ambiente (nunca a de outra empresa)
 * e o download acima. Sem conexão Meta (canal só Gupshup), credencial inválida ou vencida: AUDIO_INDISPONIVEL.
 */
export async function baixarAudioDaEmpresa(empresaId: string, midiaId: string, deps: { executor?: DbExecutor; buscar?: typeof fetch; env?: NodeJS.ProcessEnv } = {}): Promise<AudioBaixado> {
  let conexao: ConexaoEnvioMeta | null;
  try { conexao = await conexaoEnvioMeta(deps.executor ?? db(), empresaId, deps.env); } catch { throw new AudioIndisponivel('SEM_CONEXAO'); }
  if (!conexao) throw new AudioIndisponivel('SEM_CONEXAO');
  return baixarAudioMeta(conexao, midiaId, deps);
}
