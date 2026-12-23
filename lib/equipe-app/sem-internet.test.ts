import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { PAGINA_SEM_INTERNET, SERVICE_WORKER } from './sem-internet.ts';

// O service worker real, rodando com um navegador de mentira.
type Evento = { request: { mode: string; url: string }; respondWith: (r: Promise<Response>) => void };
function ligar(rede: (r: unknown) => Promise<Response>) {
  const ouvintes = new Map<string, (ev: unknown) => void>(), usados: string[] = [];
  const proibido = (nome: string) => new Proxy({}, { get: () => { usados.push(nome); throw new Error('não pode usar ' + nome); } });
  vm.runInNewContext(SERVICE_WORKER, { self: { addEventListener: (n: string, f: (ev: unknown) => void) => ouvintes.set(n, f), skipWaiting() {}, clients: { claim: async () => undefined } }, fetch: rede, Response, caches: proibido('caches'), indexedDB: proibido('indexedDB') });
  const pedir = (mode: string) => { let r: Promise<Response> | undefined; (ouvintes.get('fetch') as (ev: Evento) => void)({ request: { mode, url: 'https://exemplo.test/equipe-app' }, respondWith: x => { r = x; } }); return r; };
  return { pedir, usados };
}

test('sem rede, a página vira a tela "Sem conexão"; com rede, a resposta passa sem mudar', async () => {
  const fora = ligar(async () => { throw new TypeError('Failed to fetch'); }), r = await fora.pedir('navigate')!;
  assert.equal(r.status, 503); assert.equal(await r.text(), PAGINA_SEM_INTERNET);
  assert.match(r.headers.get('content-type')!, /^text\/html/); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/);
  for (const status of [200, 404, 500]) { const resposta = new Response('x', { status }); assert.equal(await ligar(async () => resposta).pedir('navigate'), resposta, 'erro do servidor não vira falta de conexão'); }
  assert.deepEqual(fora.usados, []);
});

test('convites, rotas e imagens não passam pelo service worker, e nada é guardado no aparelho', () => {
  const s = ligar(async () => { throw new Error('não era para chamar'); });
  for (const modo of ['cors', 'same-origin', 'no-cors']) assert.equal(s.pedir(modo), undefined);
  assert.doesNotMatch(SERVICE_WORKER, /caches|indexedDB|localStorage/);
});

test('a tela tenta de novo no mesmo endereço, pelo botão e quando a conexão volta', () => {
  const roteiro = PAGINA_SEM_INTERNET.match(/<script>([\s\S]*)<\/script>/)![1], acoes: (() => void)[] = []; let recargas = 0;
  vm.runInNewContext(roteiro, { location: { reload: () => { recargas += 1; } }, document: { querySelector: () => ({ addEventListener: (_n: string, f: () => void) => acoes.push(f) }) }, addEventListener: (n: string, f: () => void) => { assert.equal(n, 'online'); acoes.push(f); } });
  assert.equal(acoes.length, 2); for (const f of acoes) f(); assert.equal(recargas, 2);
  assert.doesNotMatch(PAGINA_SEM_INTERNET, /https?:|src=|href=/, 'nada de fora: sem rede não carregaria');
});
