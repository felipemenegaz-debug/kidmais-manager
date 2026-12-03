// Meta CAPI (147): cliente da Graph API contra um servidor FALSO local (node:http). Nenhum teste toca a Meta.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { codigoDeErro, dependenciasGraph, enviarEventos, modoEnvio, type DependenciasGraph } from './graph.ts';

type Pedido = { url: string; metodo: string; auth: string | undefined; corpo: unknown };

async function servidorFalso(responder: (req: IncomingMessage, res: ServerResponse, corpo: unknown) => void) {
  const pedidos: Pedido[] = [];
  const srv = createServer((req, res) => {
    let dados = '';
    req.on('data', (c) => { dados += c; });
    req.on('end', () => {
      const corpo = dados ? JSON.parse(dados) : null;
      pedidos.push({ url: req.url ?? '', metodo: req.method ?? '', auth: req.headers.authorization, corpo });
      responder(req, res, corpo);
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { pedidos, base, fechar: () => new Promise<void>((ok) => srv.close(() => ok())) };
}

const corpo = { data: [{ event_name: 'Lead', event_id: 'lead-1' }], test_event_code: 'TEST1' };
const real = (base: string, extra: Partial<DependenciasGraph> = {}): DependenciasGraph => ({ modo: 'REAL', fetch: globalThis.fetch, base, versao: 'v23.0', ...extra });

test('modo padrão é SIMULADO; só META_CAPI_ENVIO=real liga a rede', () => {
  assert.equal(modoEnvio({}), 'SIMULADO');
  assert.equal(modoEnvio({ META_CAPI_ENVIO: 'REAL' }), 'SIMULADO');
  assert.equal(modoEnvio({ META_CAPI_ENVIO: 'real' }), 'REAL');
  assert.equal(dependenciasGraph({}).versao, 'v23.0');
  assert.equal(dependenciasGraph({ META_GRAPH_VERSAO: 'v24.0' }).versao, 'v24.0');
  assert.equal(dependenciasGraph({ META_GRAPH_VERSAO: '../x' }).versao, 'v23.0');
});

test('simulado não chama a rede', async () => {
  let chamou = false;
  const r = await enviarEventos({ modo: 'SIMULADO', fetch: (async () => { chamou = true; throw new Error('rede'); }) as typeof fetch, base: 'http://x', versao: 'v23.0' }, '123456789', 'tok', corpo);
  assert.deepEqual(r, { ok: true, simulado: true, recebidos: 1 });
  assert.equal(chamou, false);
});

test('contagem da Graph exige um número inteiro seguro no JSON', async () => {
  for (const valor of [true, [1], '1', null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const deps = real('http://graph.falso', {
      fetch: async () => Response.json({ events_received: valor }),
    });
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: true, simulado: false, recebidos: null });
  }
});

test('real: POST /<versão>/<pixel>/events, token só no cabeçalho, corpo com test_event_code', async () => {
  const s = await servidorFalso((_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ events_received: 1, fbtrace_id: 'x' })); });
  try {
    const r = await enviarEventos(real(s.base), '123456789012', 'TOKEN_SECRETO_DE_TESTE_123', corpo);
    assert.deepEqual(r, { ok: true, simulado: false, recebidos: 1 });
    assert.equal(s.pedidos.length, 1);
    assert.equal(s.pedidos[0].metodo, 'POST');
    assert.equal(s.pedidos[0].url, '/v23.0/123456789012/events');
    assert.ok(!s.pedidos[0].url.includes('TOKEN'));
    assert.equal(s.pedidos[0].auth, 'Bearer TOKEN_SECRETO_DE_TESTE_123');
    assert.deepEqual(s.pedidos[0].corpo, corpo);
  } finally { await s.fechar(); }
});

test('erro da Meta vira só código; token inválido (190) é definitivo; 500 e 429 tentam de novo', async () => {
  const respostas = [
    [400, { error: { code: 190, message: 'Invalid OAuth access token - eco: ana@ex.com' } }],
    [500, { error: { code: 2, message: 'x' } }],
    [429, {}],
  ] as const;
  let i = 0;
  const s = await servidorFalso((_q, res) => { const [st, j] = respostas[i++]; res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); });
  try {
    const a = await enviarEventos(real(s.base), '123456789', 'tok_de_teste_123456789', corpo);
    assert.deepEqual(a, { ok: false, erro: 'HTTP_400:META_190', definitivo: true });
    assert.ok(!JSON.stringify(a).includes('ana@'));
    assert.deepEqual(await enviarEventos(real(s.base), '123456789', 'tok_de_teste_123456789', corpo), { ok: false, erro: 'HTTP_500:META_2', definitivo: false });
    assert.deepEqual(await enviarEventos(real(s.base), '123456789', 'tok_de_teste_123456789', corpo), { ok: false, erro: 'HTTP_429', definitivo: false });
  } finally { await s.fechar(); }
});

test('rede fora e demora viram REDE e TEMPO', async () => {
  const s = await servidorFalso(() => { /* nunca responde */ });
  try {
    assert.deepEqual(await enviarEventos(real(s.base, { tempoLimiteMs: 100 }), '123456789', 't', corpo), { ok: false, erro: 'TEMPO', definitivo: false });
  } finally { s.fechar(); }
  assert.deepEqual(await enviarEventos(real('http://127.0.0.1:1'), '123456789', 't', corpo), { ok: false, erro: 'REDE', definitivo: false });
});

test('pixel fora do formato não sai', async () => {
  assert.deepEqual(await enviarEventos(real('http://x'), '12/../me', 't', corpo), { ok: false, erro: 'PIXEL_INVALIDO', definitivo: true });
  assert.deepEqual(codigoDeErro(503, 'texto'), { erro: 'HTTP_503', definitivo: false, payload: false });
});

test('400 com is_transient tenta de novo; 400 de conteúdo é marcado para dividir o lote; credencial não', () => {
  assert.deepEqual(codigoDeErro(400, { error: { code: 2, is_transient: true } }), { erro: 'HTTP_400:META_2', definitivo: false, payload: false });
  assert.deepEqual(codigoDeErro(400, { error: { code: 100 } }), { erro: 'HTTP_400:META_100', definitivo: true, payload: true });
  assert.deepEqual(codigoDeErro(400, { error: { code: 190 } }), { erro: 'HTTP_400:META_190', definitivo: true, payload: false });
  assert.deepEqual(codigoDeErro(403, {}), { erro: 'HTTP_403', definitivo: true, payload: false });
});
