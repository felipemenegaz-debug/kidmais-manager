import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { PAGINA_SEM_INTERNET, SERVICE_WORKER } from './sem-internet.ts';

// O service worker real, rodando com um navegador de mentira.
type Evento = { request: { mode: string; method: string; url: string }; respondWith: (r: Promise<Response>) => void };
function ligar(rede: (r: unknown) => Promise<Response>) {
  const ouvintes = new Map<string, (ev: unknown) => void>(), usados: string[] = [];
  const proibido = (nome: string) => new Proxy({}, { get: () => { usados.push(nome); throw new Error('não pode usar ' + nome); } });
  vm.runInNewContext(SERVICE_WORKER, { self: { addEventListener: (n: string, f: (ev: unknown) => void) => ouvintes.set(n, f), skipWaiting() {}, clients: { claim: async () => undefined } }, fetch: rede, Response, URL, caches: proibido('caches'), indexedDB: proibido('indexedDB') });
  const pedir = (mode: string, caminho = '/equipe-app', method = 'GET') => { let r: Promise<Response> | undefined; (ouvintes.get('fetch') as (ev: Evento) => void)({ request: { mode, method, url: 'https://exemplo.test' + caminho }, respondWith: x => { r = x; } }); return r; };
  return { pedir, usados };
}

test('sem rede, a página vira a tela "Sem conexão"; com rede, a resposta passa sem mudar', async () => {
  const fora = ligar(async () => { throw new TypeError('Failed to fetch'); }), r = await fora.pedir('navigate')!;
  assert.equal(r.status, 503); assert.equal(await r.text(), PAGINA_SEM_INTERNET);
  assert.match(r.headers.get('content-type')!, /^text\/html/); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/);
  for (const caminho of ['/equipe-app/', '/equipe-app?x=1', '/equipe-app/termos']) assert.equal((await fora.pedir('navigate', caminho)!).status, 503, caminho);
  for (const status of [200, 404, 500]) { const resposta = new Response('x', { status }); assert.equal(await ligar(async () => resposta).pedir('navigate'), resposta, 'erro do servidor não vira falta de conexão'); }
  assert.deepEqual(fora.usados, []);
});

test('convites, rotas e imagens não passam pelo service worker, e nada é guardado no aparelho', () => {
  const s = ligar(async () => { throw new Error('não era para chamar'); });
  for (const modo of ['cors', 'same-origin', 'no-cors']) assert.equal(s.pedir(modo), undefined);
  for (const caminho of ['/equipe-app-extra', '/equipe-apps', '/equipe-app/icone-192.png', '/equipe-app/api/entrada', '/equipe-app/termos/x', '/admin']) assert.equal(s.pedir('navigate', caminho), undefined, caminho);
  assert.equal(s.pedir('navigate', '/equipe-app', 'POST'), undefined);
  assert.doesNotMatch(SERVICE_WORKER, /caches|indexedDB|localStorage/);
});

type Rede = () => Promise<{ status: number }>;
function abrirTela(rede: Rede) {
  const roteiro = PAGINA_SEM_INTERNET.match(/<script>([\s\S]*)<\/script>/)![1], e = { recargas: 0, visivel: 'visible', pedidos: [] as string[], rede }, toque: (() => void)[] = [], janela = new Map<string, () => void>(), doc = new Map<string, () => void>();
  let relogios: { f: () => void; ms: number }[] = [];
  vm.runInNewContext(roteiro, { location: { reload: () => { e.recargas += 1; } }, AbortController, fetch: (u: string) => { e.pedidos.push(u); return e.rede(); }, addEventListener: (n: string, f: () => void) => janela.set(n, f),
    setTimeout: (f: () => void, ms: number) => { const r = { f, ms }; relogios.push(r); return r; }, clearTimeout: (r: unknown) => { relogios = relogios.filter(x => x !== r); },
    document: { get visibilityState() { return e.visivel; }, querySelector: () => ({ addEventListener: (_n: string, f: () => void) => toque.push(f) }), addEventListener: (n: string, f: () => void) => doc.set(n, f) } });
  const assentar = async () => { for (let k = 0; k < 4; k += 1) await new Promise(r => setImmediate(r)); };
  /** Dispara a próxima conferência marcada e devolve quanto ela esperou. */
  const proxima = async () => { const r = relogios.shift()!; r.f(); await assentar(); return r.ms; };
  return { e, toque, janela, doc, proxima, assentar };
}

test('a tela tenta de novo no mesmo endereço, pelo botão e quando a conexão volta', () => {
  const m = abrirTela(async () => ({ status: 200 })); m.toque[0](); m.janela.get('online')!(); assert.equal(m.e.recargas, 2);
  assert.doesNotMatch(PAGINA_SEM_INTERNET, /https?:|src=|href=/, 'nada de fora: sem rede não carregaria');
});

test('Wi-Fi ligado sem internet, sem aviso do navegador: pergunta ao servidor cada vez mais espaçado e reabre quando ele responde', async () => {
  const m = abrirTela(async () => { throw new TypeError('sem rede'); }), esperas: number[] = [];
  for (let k = 0; k < 6; k += 1) esperas.push(await m.proxima());
  assert.deepEqual(esperas, [5000, 10000, 20000, 40000, 60000, 60000]); assert.equal(m.e.recargas, 0); assert.deepEqual([...new Set(m.e.pedidos)], ['/equipe-app/manifest.webmanifest']);
  m.e.rede = async () => ({ status: 502 }); await m.proxima(); assert.equal(m.e.recargas, 0, 'servidor com erro: continua esperando');
  m.e.rede = async () => ({ status: 404 }); m.e.visivel = 'hidden'; const n = m.e.pedidos.length; await m.proxima(); assert.equal(m.e.pedidos.length, n, 'fora da tela não consulta');
  m.e.visivel = 'visible'; m.doc.get('visibilitychange')!(); await m.assentar(); assert.equal(m.e.recargas, 1, 'de volta à tela, confere na hora; aplicativo desligado também é resposta');
});
