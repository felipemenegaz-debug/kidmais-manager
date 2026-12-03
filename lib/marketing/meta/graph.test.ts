// Meta CAPI (147): cliente da Graph API com fetch injetado, sem abrir conexões.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codigoDeErro, dependenciasGraph, enviarEventos, modoEnvio, type DependenciasGraph } from './graph.ts';
import { hashesDoContato, montarCorpo, montarEvento } from './payload.ts';

const corpo = { data: [{ event_name: 'Lead', event_id: 'lead-1' }], test_event_code: 'TEST1' };
const falhaDeRede = async () => { throw new TypeError('rede'); };
const real = (fetch: typeof globalThis.fetch = falhaDeRede): DependenciasGraph => ({ modo: 'REAL', fetch, base: 'http://graph.falso', versao: 'v23.0' });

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
    const deps = real(async () => Response.json({ events_received: valor }));
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: true, simulado: false, recebidos: null });
  }
});

test('real: POST /<versão>/<pixel>/events, token só no cabeçalho, corpo com test_event_code', async () => {
  const pedidos: Request[] = [];
  const deps = real(async (url, init) => {
    pedidos.push(new Request(url, init));
    return Response.json({ events_received: 1, fbtrace_id: 'x' });
  });
  const evento = montarEvento({ evento: 'Lead', eventId: 'lead-1', ocorridoEm: new Date('2026-12-02T12:00:00Z'),
    hashesContato: hashesDoContato({ clienteId: null, email: 'email@exemplo.test' }),
    urlOrigem: 'https://app.exemplo/b/kidmais/fechamento', valorCentavos: null });
  const corpoLead = montarCorpo([evento], 'TEST1');
  const r = await enviarEventos(deps, '123456789012', 'TOKEN_SECRETO_DE_TESTE_123', corpoLead);
  assert.deepEqual(r, { ok: true, simulado: false, recebidos: 1 });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].method, 'POST');
  assert.equal(pedidos[0].url, 'http://graph.falso/v23.0/123456789012/events');
  assert.equal(pedidos[0].headers.get('authorization'), 'Bearer TOKEN_SECRETO_DE_TESTE_123');
  assert.equal(pedidos[0].headers.get('cookie'), null);
  const enviado = await pedidos[0].json();
  assert.deepEqual(enviado, corpoLead);
  assert.deepEqual(Object.keys(enviado.data[0].user_data), ['em']);
});

test('erro da Meta vira só código; token inválido (190) é definitivo; 500 e 429 tentam de novo', async () => {
  const respostas = [
    [400, { error: { code: 190, message: 'Invalid OAuth access token - eco: ana@ex.com' } }],
    [500, { error: { code: 2, message: 'x' } }],
    [429, {}],
  ] as const;
  let i = 0;
  const deps = real(async () => {
    const [status, json] = respostas[i++];
    return Response.json(json, { status });
  });
  const a = await enviarEventos(deps, '123456789', 'tok_de_teste_123456789', corpo);
  assert.deepEqual(a, { ok: false, erro: 'HTTP_400:META_190', definitivo: true });
  assert.ok(!JSON.stringify(a).includes('ana@'));
  assert.deepEqual(await enviarEventos(deps, '123456789', 'tok_de_teste_123456789', corpo), { ok: false, erro: 'HTTP_500:META_2', definitivo: false });
  assert.deepEqual(await enviarEventos(deps, '123456789', 'tok_de_teste_123456789', corpo), { ok: false, erro: 'HTTP_429', definitivo: false, limitado: true });
});

test('rede fora e demora viram REDE e TEMPO', async () => {
  const esperaAbortar: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  });
  assert.deepEqual(await enviarEventos({ ...real(esperaAbortar), tempoLimiteMs: 20 }, '123456789', 't', corpo), { ok: false, erro: 'TEMPO', definitivo: false });
  assert.deepEqual(await enviarEventos(real(), '123456789', 't', corpo), { ok: false, erro: 'REDE', definitivo: false });
});

test('pixel fora do formato não sai', async () => {
  assert.deepEqual(await enviarEventos(real(), '12/../me', 't', corpo), { ok: false, erro: 'PIXEL_INVALIDO', definitivo: true });
  assert.deepEqual(codigoDeErro(503, 'texto'), { erro: 'HTTP_503', definitivo: false, payload: false });
});

test('400 com is_transient tenta de novo; 400 de conteúdo é marcado para dividir o lote; credencial não', () => {
  assert.deepEqual(codigoDeErro(400, { error: { code: 2, is_transient: true } }), { erro: 'HTTP_400:META_2', definitivo: false, payload: false });
  assert.deepEqual(codigoDeErro(400, { error: { code: 100 } }), { erro: 'HTTP_400:META_100', definitivo: true, payload: true });
  assert.deepEqual(codigoDeErro(400, { error: { code: 190 } }), { erro: 'HTTP_400:META_190', definitivo: true, payload: false });
  assert.deepEqual(codigoDeErro(403, {}), { erro: 'HTTP_403', definitivo: true, payload: false });
});

test('limites da Graph têm precedência sobre erros de conteúdo e de credencial', async () => {
  for (const code of [4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006]) {
    assert.deepEqual(codigoDeErro(400, { error: { code } }), { erro: `HTTP_400:META_${code}`, definitivo: false, payload: false, limitado: true });
  }
  for (const error_subcode of [80004, 2446079]) {
    assert.deepEqual(codigoDeErro(400, { error: { code: 100, error_subcode } }), { erro: 'HTTP_400:META_100', definitivo: false, payload: false, limitado: true });
  }
  assert.deepEqual(codigoDeErro(429, { error: { code: 190 } }), { erro: 'HTTP_429:META_190', definitivo: false, payload: false, limitado: true });
  assert.deepEqual(codigoDeErro(429, { error: { code: { toString: null } } }), { erro: 'HTTP_429', definitivo: false, payload: false, limitado: true });
  const deps = real(async () => Response.json({ error: { code: 4 }, events_received: 1 }));
  assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro: 'HTTP_200:META_4', definitivo: false, limitado: true });
});

test('timeout na leitura de uma resposta 400 não aciona a divisão e HTTP 429 ainda adia o lote', async () => {
  for (const status of [400, 429]) {
    const deps = real(async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true });
      },
    }), { status }));
    assert.deepEqual(await enviarEventos({ ...deps, tempoLimiteMs: 20 }, '123456789', 'tok', corpo), status === 429
      ? { ok: false, erro: 'HTTP_429', definitivo: false, limitado: true }
      : { ok: false, erro: 'TEMPO', definitivo: false });
  }
});

test('falhas de serviço e timeout não são tratadas como erros definitivos de conteúdo', () => {
  for (const status of [408, 500, 503]) {
    assert.deepEqual(codigoDeErro(status, { error: { code: 100 } }), { erro: `HTTP_${status}:META_100`, definitivo: false, payload: false });
  }
  for (const code of [1, 2]) {
    assert.deepEqual(codigoDeErro(400, { error: { code } }), { erro: `HTTP_400:META_${code}`, definitivo: false, payload: false });
  }
});
