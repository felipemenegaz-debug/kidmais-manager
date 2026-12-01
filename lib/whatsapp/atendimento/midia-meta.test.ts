import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import type { DbExecutor } from '../../db/contracts.ts';
import { cifrarCredencialWhatsapp } from '../credencial.ts';
import { AudioIndisponivel, BYTES_MAXIMOS_AUDIO_META, baixarAudioDaEmpresa, baixarAudioMeta } from './midia-meta.ts';

const conexao = { phoneNumberId: '1234567890', token: 'token-de-teste-falso' };
const env = { META_GRAPH_API_VERSION: 'v23.0' } as unknown as NodeJS.ProcessEnv;
const URL_MIDIA = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2';
const AUDIO = new Uint8Array([79, 103, 103, 83, 0, 1, 2, 3]);
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const descricao = (extra: Record<string, unknown> = {}) => json({ url: URL_MIDIA, mime_type: 'audio/ogg; codecs=opus', file_size: AUDIO.byteLength, sha256: createHash('sha256').update(AUDIO).digest('hex'), id: 'midia-1', messaging_product: 'whatsapp', ...extra });

type Pedido = { url: string; init: RequestInit };
function falsoFetch(respostas: Array<(p: Pedido) => Response | Promise<Response>>) {
  const pedidos: Pedido[] = [];
  const buscar = (async (url: string, init: RequestInit) => {
    const p = { url: String(url), init };
    pedidos.push(p);
    const r = respostas.shift();
    if (!r) throw new Error('chamada a mais');
    return r(p);
  }) as unknown as typeof fetch;
  return { buscar, pedidos };
}
async function causa(promessa: Promise<unknown>) {
  try { await promessa; } catch (e) { assert.ok(e instanceof AudioIndisponivel, String(e)); return e.causa; }
  assert.fail('deveria falhar');
}

test('A1 download: consulta na Graph com o token e o número, download com o mesmo token, só em memória', async () => {
  const { buscar, pedidos } = falsoFetch([() => descricao(), () => new Response(AUDIO, { status: 200 })]);
  const r = await baixarAudioMeta(conexao, 'midia-1', { buscar, env });
  assert.deepEqual([...r.bytes], [...AUDIO]);
  assert.equal(r.mime, 'audio/ogg; codecs=opus');
  assert.equal(pedidos[0].url, 'https://graph.facebook.com/v23.0/midia-1?phone_number_id=1234567890');
  assert.equal(pedidos[0].init.redirect, 'error');
  assert.equal((pedidos[0].init.headers as Record<string, string>).Authorization, 'Bearer token-de-teste-falso');
  assert.equal(pedidos[1].url, URL_MIDIA);
  assert.equal(pedidos[1].init.redirect, 'manual');
  assert.equal((pedidos[1].init.headers as Record<string, string>).Authorization, 'Bearer token-de-teste-falso');
  assert.ok(pedidos[0].init.signal && pedidos[0].init.signal === pedidos[1].init.signal, 'um prazo só para as duas chamadas');
});

test('A1 download: tamanho — informado acima de 1 MiB, ausente, lido acima do limite ou diferente do informado', async () => {
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao({ file_size: BYTES_MAXIMOS_AUDIO_META + 1 })]).buscar, env })), 'GRANDE_DEMAIS');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao({ file_size: undefined })]).buscar, env })), 'SEM_TAMANHO');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao({ file_size: 0 })]).buscar, env })), 'SEM_TAMANHO');
  // A Meta diz 8 bytes, mas o corpo passa de 1 MiB (sem content-length): a leitura corta no limite.
  const grande = new Uint8Array(BYTES_MAXIMOS_AUDIO_META + 10);
  const corpo = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < grande.length; i += 65536) c.enqueue(grande.subarray(i, i + 65536)); c.close(); } });
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao(), () => new Response(corpo, { status: 200 })]).buscar, env })), 'GRANDE_DEMAIS');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao(), () => new Response(AUDIO, { status: 200, headers: { 'content-length': String(BYTES_MAXIMOS_AUDIO_META + 1) } })]).buscar, env })), 'GRANDE_DEMAIS');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao(), () => new Response(AUDIO.subarray(0, 4), { status: 200 })]).buscar, env })), 'TAMANHO_DIFERENTE');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao({ sha256: 'a'.repeat(64) }), () => new Response(AUDIO, { status: 200 })]).buscar, env })), 'SHA256_DIFERENTE');
});

test('A1 download: URL fora da lista de hosts da Meta (ou http, porta, usuário) não é baixada', async () => {
  for (const url of ['https://exemplo.com/a', 'http://lookaside.fbsbx.com/a', 'https://lookaside.fbsbx.com:8443/a', 'https://u:p@lookaside.fbsbx.com/a', 'https://lookaside.fbsbx.com.exemplo.com/a', 'https://169.254.169.254/latest', 'javascript:alert(1)', 42]) {
    const { buscar, pedidos } = falsoFetch([() => descricao({ url })]);
    assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar, env })), 'URL_FORA_DA_LISTA', String(url));
    assert.equal(pedidos.length, 1, 'nenhum download');
  }
});

test('A1 download: redirecionamento só para host da lista, no máximo dois', async () => {
  const outra = 'https://lookaside.facebook.com/x';
  const redir = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  const ok = falsoFetch([() => descricao(), redir(outra), () => new Response(AUDIO, { status: 200 })]);
  assert.deepEqual([...(await baixarAudioMeta(conexao, 'm', { buscar: ok.buscar, env })).bytes], [...AUDIO]);
  assert.equal(ok.pedidos[2].url, outra);
  assert.equal(ok.pedidos[2].init.redirect, 'manual');
  const fora = falsoFetch([() => descricao(), redir('https://exemplo.com/roubo')]);
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: fora.buscar, env })), 'REDIRECIONAMENTO');
  assert.equal(fora.pedidos.length, 2, 'o destino de fora nunca é chamado (o token não sai)');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao(), () => new Response(null, { status: 302 })]).buscar, env })), 'REDIRECIONAMENTO');
  const laco = falsoFetch([() => descricao(), redir(URL_MIDIA), redir(URL_MIDIA), redir(URL_MIDIA)]);
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: laco.buscar, env })), 'REDIRECIONAMENTO');
  assert.equal(laco.pedidos.length, 4);
});

test('A1 download: prazo estourado e respostas fora de 2xx', async () => {
  // O temporizador de AbortSignal.timeout não segura o laço de eventos. Com o fetch falso (sem socket aberto) nada mais o
  // segura, e no Node 22 do CI o processo do teste terminava com a promessa pendente (cancelledByParent). O intervalo abaixo
  // mantém o laço vivo só enquanto o prazo corre; em produção o fetch real tem o socket.
  const vivo = setInterval(() => {}, 10);
  try {
    const pendurado = falsoFetch([(p) => new Promise<Response>((_ok, falha) => p.init.signal?.addEventListener('abort', () => falha(new Error('abortado'))))]);
    assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: pendurado.buscar, env, prazoMs: 20 })), 'PRAZO');
    const penduradoNoDownload = falsoFetch([() => descricao(), (p) => new Promise<Response>((_ok, falha) => p.init.signal?.addEventListener('abort', () => falha(new Error('abortado'))))]);
    assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: penduradoNoDownload.buscar, env, prazoMs: 20 })), 'PRAZO');
  } finally { clearInterval(vivo); }
  for (const status of [400, 401, 404, 500]) {
    assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => json({ error: {} }, status)]).buscar, env })), 'CONSULTA_HTTP');
    assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => descricao(), () => new Response('x', { status })]).buscar, env })), 'DOWNLOAD_HTTP');
  }
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => new Response('<html>', { status: 200 })]).buscar, env })), 'CONSULTA_INVALIDA');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => new Response('x'.repeat(9000), { status: 200 })]).buscar, env })), 'CONSULTA_GRANDE');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar: falsoFetch([() => { throw new TypeError('fetch failed'); }]).buscar, env })), 'REDE');
});

test('A1 download: id inválido, conexão sem token ou versão da Graph ausente não chamam a rede', async () => {
  const { buscar, pedidos } = falsoFetch([]);
  assert.equal(await causa(baixarAudioMeta(conexao, '', { buscar, env })), 'ID_INVALIDO');
  assert.equal(await causa(baixarAudioMeta(conexao, 'a\u0000b', { buscar, env })), 'ID_INVALIDO');
  assert.equal(await causa(baixarAudioMeta(conexao, 'x'.repeat(513), { buscar, env })), 'ID_INVALIDO');
  assert.equal(await causa(baixarAudioMeta({ ...conexao, token: '' }, 'm', { buscar, env })), 'SEM_CONEXAO');
  assert.equal(await causa(baixarAudioMeta(conexao, 'm', { buscar, env: {} as unknown as NodeJS.ProcessEnv })), 'SEM_VERSAO');
  assert.equal(pedidos.length, 0);
});

test('A1 download pela empresa: só a conexão CONFIGURADA da empresa DONA da entrada, nunca a de outra; sem conexão não chama a rede', async (t) => {
  // O ambiente da conexão vem do processo (ambienteAtendimento), como no worker.
  const antes = process.env.KIDMAIS_DEPLOY_ENV;
  process.env.KIDMAIS_DEPLOY_ENV = 'staging';
  t.after(() => { if (antes === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = antes; });
  const EMPRESA = 'f0d2836a-2d70-46ec-a328-f7a9b896baad', OUTRA = '349aa3ae-f19d-4cc8-a06b-8ed4b2000c31';
  const envCred = { ...env, WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), WHATSAPP_CREDENTIAL_KEY_VERSION: '1' } as unknown as NodeJS.ProcessEnv;
  const conexoes: Record<string, { token: string; phone: string }> = { [OUTRA]: { token: 'token-da-outra-empresa', phone: '2222222222' }, [EMPRESA]: { token: 'token-da-empresa-dona', phone: '1111111111' } };
  const linha = (ambiente: string, empresaId: string) => {
    const { token, phone } = conexoes[empresaId];
    const id = { ambiente: ambiente as 'STAGING', appId: '100', businessId: '200', wabaId: '300', phoneNumberId: phone, empresaId };
    const c = cifrarCredencialWhatsapp(token, id, envCred);
    return { id: `c-${empresaId}`, empresa_id: empresaId, meta_app_id: '100', business_id: '200', waba_id: '300', phone_number_id: phone,
      credencial_cifrada: c.ciphertext, credencial_iv: c.iv, credencial_tag: c.tag, credencial_chave_versao: c.keyVersion, token_expira_em: null };
  };
  // Banco falso com as duas empresas configuradas: responde pela empresa do parâmetro; consulta sem empresa devolve a OUTRA primeiro.
  const consultas: Array<[string, unknown[] | undefined]> = [];
  const executor = (donas: string[]) => ({ query: async (sql: string, valores?: unknown[]) => {
    consultas.push([sql, valores]);
    const pedida = (valores ?? []).find((v) => typeof v === 'string' && v in conexoes) as string | undefined;
    const ambiente = (valores ?? []).find((v) => v === 'STAGING' || v === 'PRODUCTION') as string | undefined ?? 'STAGING';
    const rows = pedida ? (donas.includes(pedida) ? [linha(ambiente, pedida)] : []) : [...donas].sort((a, b) => (a === OUTRA ? -1 : b === OUTRA ? 1 : 0)).map((e) => ({ ...linha(ambiente, e), empresa_id: e }));
    return { rows, rowCount: rows.length };
  } }) as unknown as DbExecutor;

  const { buscar, pedidos } = falsoFetch([() => descricao(), () => new Response(AUDIO, { status: 200 })]);
  const r = await baixarAudioDaEmpresa(EMPRESA, 'midia-1', { executor: executor([OUTRA, EMPRESA]), buscar, env: envCred });
  assert.deepEqual([...r.bytes], [...AUDIO]);
  assert.equal(pedidos[0].url, 'https://graph.facebook.com/v23.0/midia-1?phone_number_id=1111111111');
  for (const p of pedidos) assert.equal((p.init.headers as Record<string, string>).Authorization, 'Bearer token-da-empresa-dona');
  assert.ok(consultas.length >= 1);
  for (const [sql, valores] of consultas) {
    assert.ok((valores ?? []).includes(EMPRESA), `toda consulta é da empresa dona: ${sql}`);
    assert.ok(!(valores ?? []).includes(OUTRA));
  }

  // A empresa dona sem conexão Meta: SEM_CONEXAO, mesmo com outra empresa configurada; nenhuma chamada à rede.
  const semRede = falsoFetch([]);
  assert.equal(await causa(baixarAudioDaEmpresa(EMPRESA, 'midia-1', { executor: executor([OUTRA]), buscar: semRede.buscar, env: envCred })), 'SEM_CONEXAO');
  // Credencial que não abre (chave errada) também é SEM_CONEXAO.
  const outraChave = { ...envCred, WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64') } as unknown as NodeJS.ProcessEnv;
  const ex = executor([EMPRESA]);
  assert.equal(await causa(baixarAudioDaEmpresa(EMPRESA, 'midia-1', { executor: ex, buscar: semRede.buscar, env: outraChave })), 'SEM_CONEXAO');
  assert.equal(semRede.pedidos.length, 0);
});
