// Worker LOCAL dos avisos do comprovante do sinal (plano r3.1, S2): chama o ciclo do próprio app a cada 5 minutos.
// O estado vive no banco (pre_reserva_comprovante_avisos, só INSERT, decisão sob trava consultiva por pedido); o worker
// não guarda nada e pode ser parado ou duplicado. Só aceita destino em localhost/127.0.0.1. Ligar em staging ou
// production (variáveis e serviço no Render) é mudança remota e pede o sim de Felipe.
//
// Uso: PRE_RESERVA_COMPROVANTE_AVISOS_URL=http://127.0.0.1:3000/api/integracoes/pre-reserva/comprovantes/avisos \
//      PRE_RESERVA_COMPROVANTE_AVISOS_SECRET=<32+ caracteres> node scripts/pre-reserva-comprovantes-worker.mjs [--uma-vez]
import { pathToFileURL } from 'node:url';

const CAMINHO = '/api/integracoes/pre-reserva/comprovantes/avisos';
const ESPERA_MS = 5 * 60_000;

export function configuracaoWorker(env) {
  let url;
  try { url = new URL(env.PRE_RESERVA_COMPROVANTE_AVISOS_URL ?? ''); } catch { url = null; }
  const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || !local || !['http:', 'https:'].includes(url.protocol) || url.pathname !== CAMINHO || url.search || url.username || url.password) {
    throw new Error('Configure PRE_RESERVA_COMPROVANTE_AVISOS_URL com a rota LOCAL (localhost/127.0.0.1) deste app.');
  }
  const secret = env.PRE_RESERVA_COMPROVANTE_AVISOS_SECRET;
  if (!secret || !/^[\x21-\x7e]{32,256}$/.test(secret)) throw new Error('Configure PRE_RESERVA_COMPROVANTE_AVISOS_SECRET (32 a 256 caracteres, sem espaços).');
  return { url: url.href, secret };
}

export async function ciclo({ url, secret }, buscar, log) {
  try {
    const r = await buscar(url, { method: 'POST', redirect: 'error', headers: { 'x-kidmais-worker-secret': secret }, signal: AbortSignal.timeout(120000) });
    const corpo = await r.json().catch(() => null);
    if (!r.ok) { log(`Comprovantes: rota recusou (${r.status}${corpo?.codigo ? ` ${corpo.codigo}` : ''}).`); return { ok: false }; }
    const d = corpo?.data ?? {};
    log(d.desligado ? 'Comprovantes: chave desligada.' : `Comprovantes: ${d.enviados ?? 0} aviso(s) enviado(s), ${d.falhas ?? 0} falha(s).`);
    return { ok: true, data: d };
  } catch {
    log('Comprovantes: rota inacessível.');
    return { ok: false };
  }
}

async function principal() {
  const cfg = configuracaoWorker(process.env);
  const umaVez = process.argv.includes('--uma-vez');
  const log = (m) => console.log(`${new Date().toISOString()} ${m}`);
  do {
    await ciclo(cfg, fetch, log);
    if (!umaVez) await new Promise((r) => setTimeout(r, ESPERA_MS));
  } while (!umaVez);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) principal().catch((e) => { console.error(e instanceof Error ? e.message : 'Falha.'); process.exit(1); });
