// Meta CAPI (147): cliente da Graph API com fetch injetado, sem abrir conexões.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dependenciasGraph, enviarEventos, modoEnvio, type DependenciasGraph } from './graph.ts';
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
  assert.deepEqual(r, { ok: true, simulado: true });
  assert.equal(chamou, false);
});

test('contagem da Graph exige um número inteiro seguro no JSON', async () => {
  for (const valor of [true, [1], '1', null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const deps = real(async () => Response.json({ events_received: valor }));
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro: 'CONFIRMACAO_INCONCLUSIVA' });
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
  assert.deepEqual(r, { ok: true, simulado: false });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].method, 'POST');
  assert.equal(pedidos[0].url, 'http://graph.falso/v23.0/123456789012/events');
  assert.equal(pedidos[0].headers.get('authorization'), 'Bearer TOKEN_SECRETO_DE_TESTE_123');
  assert.equal(pedidos[0].headers.get('cookie'), null);
  const enviado = await pedidos[0].json();
  assert.deepEqual(enviado, corpoLead);
  assert.deepEqual(Object.keys(enviado.data[0].user_data), ['em']);
});

test('Graph: erros retornam só código e identificam falhas de credencial', async () => {
  for (const [status, code, credencial] of [
    [400, 10, true], [400, 190, true], [400, 200, true], [400, 250, true], [401, null, true], [403, null, true],
    [400, 100, false], [500, 2, false], [429, 190, false], [408, null, false],
    ...[4, 17, 32, 613, 80004].map((code) => [400, code, false] as const),
    ...[4, 17, 32, 613, 80004].map((code) => [403, code, false] as const),
  ] as const) {
    const deps = real(async () => Response.json({ error: { code, message: 'eco: ana@ex.com' } }, { status }));
    const erro = code === null ? `HTTP_${status}` : `HTTP_${status}:META_${code}`;
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro, ...(credencial && { credencial: true }) });
  }
});

test('Graph: erro no JSON prevalece sobre a contagem; subcódigo de limite não sinaliza credencial', async () => {
  for (const status of [200, 403]) {
    const deps = real(async () => Response.json({ error: { code: 190, error_subcode: 2446079 }, events_received: 1 }, { status }));
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro: `HTTP_${status}:META_190` });
  }
});

test('Graph: redirecionamentos falham sem ler o corpo nem repetir o POST', async () => {
  const opaco = Object.defineProperty(Response.error(), 'type', { value: 'opaqueredirect' });
  for (const resposta of [new Response(null, { status: 300 }), Response.redirect('https://outro.test', 308), opaco]) {
    resposta.json = async () => assert.fail('corpo de redirecionamento lido');
    let chamadas = 0;
    const deps = real(async (_url, init) => {
      chamadas++;
      assert.equal(init?.redirect, 'manual');
      return resposta;
    });
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), {
      ok: false, erro: resposta.type === 'opaqueredirect' ? 'REDIRECIONAMENTO' : `HTTP_${resposta.status}`,
    });
    assert.equal(chamadas, 1);
  }
});

test('Graph: contagem diferente ou resposta ilegível é falha do lote', async () => {
  for (const status of [200, 400, 500]) {
    const deps = real(async () => new Response('{"events_received":', { status }));
    const erro = status === 200 ? 'CONFIRMACAO_INCONCLUSIVA' : `HTTP_${status}`;
    assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro });
  }
  const deps = real(async () => Response.json({ events_received: 2 }));
  assert.deepEqual(await enviarEventos(deps, '123456789', 'tok', corpo), { ok: false, erro: 'CONFIRMACAO_INCONCLUSIVA' });
});

test('rede fora e demora viram REDE e TEMPO', async () => {
  const esperaAbortar: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  });
  assert.deepEqual(await enviarEventos({ ...real(esperaAbortar), tempoLimiteMs: 20 }, '123456789', 't', corpo), { ok: false, erro: 'TEMPO' });
  assert.deepEqual(await enviarEventos(real(), '123456789', 't', corpo), { ok: false, erro: 'REDE' });
});

test('pixel fora do formato não sai', async () => {
  assert.deepEqual(await enviarEventos(real(), '12/../me', 't', corpo), { ok: false, erro: 'PIXEL_INVALIDO' });
});

test('timeout na leitura de uma resposta 400 ou 429 falha o lote', async () => {
  for (const status of [400, 429]) {
    const deps = real(async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true });
      },
    }), { status }));
    assert.deepEqual(await enviarEventos({ ...deps, tempoLimiteMs: 20 }, '123456789', 'tok', corpo),
      { ok: false, erro: status === 429 ? 'HTTP_429' : 'TEMPO' });
  }
});
