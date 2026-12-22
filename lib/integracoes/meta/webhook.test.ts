import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { MAX_BODY_BYTES, SIGNATURE_HEADER, assinaturaConfere, eventosMeta, receberWebhookMeta, verificarWebhookMeta, type EventosMeta, type ResumoMeta } from './webhook.ts';

const appSecret = 'synthetic-meta-app-secret-not-real-0001';
const verifyToken = 'synthetic-verify-token-not-real-0001';
const env = { META_APP_SECRET: appSecret, META_WEBHOOK_VERIFY_TOKEN: verifyToken, KIDMAIS_DEPLOY_ENV: 'staging' };
const URL_WEBHOOK = 'https://staging.example/api/integracoes/meta/webhook';

const mudanca = (value: unknown, field = 'messages') => ({ field, value });
const envelope = (...changes: unknown[]) => ({ object: 'whatsapp_business_account', entry: [{ id: '1555933295860010', changes }] });
const valor = (extra: Record<string, unknown>) => ({ messaging_product: 'whatsapp', metadata: { display_phone_number: '15550000000', phone_number_id: '1317246918141796' }, ...extra });
const texto = (body: unknown = 'Olá, quero orçamento', from = '5511900000001', id = 'wamid.SINTETICO1') => ({ from, id, timestamp: '1789550000', type: 'text', text: { body } });
const corpoPadrao = () => envelope(mudanca(valor({ contacts: [{ wa_id: '5511900000001', profile: { name: 'Cliente Sintético' } }], messages: [texto()] })));

const assinar = (corpo: string | Uint8Array, segredo = appSecret) => `sha256=${createHmac('sha256', segredo).update(corpo).digest('hex')}`;
function post(body: unknown = corpoPadrao(), headers: Record<string, string> = {}, url = URL_WEBHOOK) {
  const bruto = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', [SIGNATURE_HEADER]: assinar(bruto), ...headers }, body: bruto });
}
const get = (q: Record<string, string>, url = URL_WEBHOOK) => new Request(`${url}?${new URLSearchParams(q)}`);
const verificacao = (extra: Record<string, string> = {}) => get({ 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken, 'hub.challenge': '1158201444', ...extra });

const nome = (decision: string, numero = '+55 (61) 3333-0000') => mudanca({
  requested_verified_name: 'Marca fictícia', display_phone_number: numero,
  rejection_reason: 'NAME_FORMAT_UNACCEPTABLE', decision,
}, 'phone_number_name_update');
const lote = (...changes: unknown[]) => ({
  object: 'whatsapp_business_account', entry: [{ id: '111', time: 1710000000, changes }],
});

test('revisões assinadas independem do atendimento, só registram contagens e ignoram entradas inválidas', async () => {
  const payload = lote(nome('APPROVED'), nome('PENDING'), nome('DEFERRED'), nome('REJECTED'),
    nome('DESCONHECIDA'), nome('APPROVED', '123xx'), nome('APPROVED', ''));
  const logs: ResumoMeta[] = [];
  const chamadas: unknown[] = [];
  const r = await receberWebhookMeta(post(payload), env, l => logs.push(l), undefined, async revisoes => {
    chamadas.push(...revisoes);
  });
  assert.equal(r.status, 200);
  assert.deepEqual(chamadas, ['APPROVED','PENDING','DEFERRED','REJECTED'].map(decisao => ({
    waba: '111', numero: '556133330000', nome: 'Marca fictícia', instante: 1710000000,
    decisao, motivo: decisao === 'REJECTED' ? 'NAME_FORMAT_UNACCEPTABLE' : null,
  })));
  assert.deepEqual(logs, [{ entradas: 0, status: 0, ecos: 0, revisoes: 4 }]);
  assert.equal(eventosMeta(envelope(nome('APPROVED')))?.revisoes, undefined);
});

test('assinatura inválida não grava, erro de banco pede repetição e lote misto separa o atendimento', async () => {
  const payload = lote(nome('APPROVED'), mudanca(valor({ messages: [texto()] })));
  const falhar = async () => { throw new Error('indisponível'); };
  assert.equal((await receberWebhookMeta(post(payload, { [SIGNATURE_HEADER]: assinar('outro') }), env,
    () => assert.fail(), falhar, falhar)).status, 401);
  assert.equal((await receberWebhookMeta(post(payload), env, () => assert.fail(), undefined, falhar)).status, 503);
  const contagens: number[] = [];
  const r = await receberWebhookMeta(post(payload), env, () => {}, async eventos => {
    assert.ok(!('revisoes' in eventos));
    contagens.push(eventos.entradas.length);
  }, async revisoes => { contagens.push(revisoes.length); });
  assert.equal(r.status, 200);
  assert.deepEqual(contagens, [1, 1]);
});

test('GET: devolve o challenge só com o token exato, em https e ambiente conhecido', async () => {
  const ok = verificarWebhookMeta(verificacao(), env);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '1158201444');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(verificarWebhookMeta(verificacao({ 'hub.verify_token': 'errado' }), env).status, 403);
  assert.equal(verificarWebhookMeta(verificacao({ 'hub.verify_token': `${verifyToken}x` }), env).status, 403);
  assert.equal(verificarWebhookMeta(verificacao({ 'hub.mode': 'unsubscribe' }), env).status, 403);
  assert.equal(verificarWebhookMeta(get({ 'hub.mode': 'subscribe', 'hub.challenge': '1' }), env).status, 403);
  for (const challenge of ['', '<script>', 'x'.repeat(129)]) assert.equal(verificarWebhookMeta(verificacao({ 'hub.challenge': challenge }), env).status, 400);
  assert.equal(verificarWebhookMeta(verificacao(), { ...env, META_WEBHOOK_VERIFY_TOKEN: '' }).status, 503);
  assert.equal(verificarWebhookMeta(verificacao(), { ...env, META_WEBHOOK_VERIFY_TOKEN: 'curto' }).status, 503);
  assert.equal(verificarWebhookMeta(verificacao(), { ...env, KIDMAIS_DEPLOY_ENV: 'local' }).status, 503);
  assert.equal(verificarWebhookMeta(new Request(verificacao().url.replace('https:', 'http:')), env).status, 403);
  // Atrás do Render vale o protocolo do proxy.
  assert.equal(verificarWebhookMeta(new Request(verificacao().url.replace('https:', 'http:'), { headers: { 'x-forwarded-proto': 'https' } }), { ...env, RENDER: 'true' }).status, 200);
  assert.equal(verificarWebhookMeta(verificacao(), { ...env, RENDER: 'true' }).status, 403);
});

test('assinatura: HMAC-SHA256 do corpo bruto; formato diferente recusa', () => {
  const corpo = Buffer.from('{"a":1}');
  assert.equal(assinaturaConfere(corpo, assinar(corpo), appSecret), true);
  assert.equal(assinaturaConfere(Buffer.from('{"a": 1}'), assinar(corpo), appSecret), false);
  assert.equal(assinaturaConfere(corpo, assinar(corpo, 'outro-segredo-sintetico-0002'), appSecret), false);
  for (const h of [null, '', assinar(corpo).slice(7), assinar(corpo).toUpperCase(), `sha1=${'0'.repeat(40)}`, `${assinar(corpo)} `]) assert.equal(assinaturaConfere(corpo, h, appSecret), false);
});

test('POST: guardas antes de ler eventos; assinatura inválida nunca persiste', async () => {
  const persistir = async () => assert.fail('não deve persistir');
  const recusa = async (req: Request, status: number, e: Record<string, string | undefined> = env) => assert.equal((await receberWebhookMeta(req, e, () => assert.fail('não deve registrar log'), persistir)).status, status);
  await recusa(post(corpoPadrao(), { [SIGNATURE_HEADER]: assinar('{}') }), 401);
  await recusa(post(corpoPadrao(), { [SIGNATURE_HEADER]: '' }), 401);
  await recusa(post(corpoPadrao(), { [SIGNATURE_HEADER]: assinar(JSON.stringify(corpoPadrao()), 'segredo-de-outro-app-00003') }), 401);
  await recusa(post(), 503, { ...env, META_APP_SECRET: '' });
  await recusa(post(), 503, { ...env, META_APP_SECRET: 'fraco' });
  await recusa(post(), 503, { ...env, KIDMAIS_DEPLOY_ENV: 'local' });
  await recusa(post(corpoPadrao(), {}, URL_WEBHOOK.replace('https:', 'http:')), 403);
  await recusa(post(corpoPadrao(), { 'content-type': 'text/plain' }), 415);
  await recusa(post(corpoPadrao(), { 'content-encoding': 'gzip' }), 415);
  await recusa(post({ ...corpoPadrao(), extra: 'x'.repeat(MAX_BODY_BYTES) }), 413);
  await recusa(post('{não é json'), 400);
  await recusa(post({ object: 'page', entry: [] }), 400);
  await recusa(new Request(URL_WEBHOOK, { method: 'PUT', body: '{}' }), 405);
});

test('POST: evento assinado é persistido e o log leva só contagens', async () => {
  const persistidos: EventosMeta[] = [], logs: ResumoMeta[] = [];
  const r = await receberWebhookMeta(post(), env, (l) => logs.push(l), async (e) => { persistidos.push(e); });
  assert.equal(r.status, 200);
  assert.deepEqual(persistidos, [{ entradas: [{ phoneNumberId: '1317246918141796', wabaId: '1555933295860010', id: 'wamid.SINTETICO1', contato: '5511900000001', texto: 'Olá, quero orçamento', timestamp: 1789550000000, nomePerfil: 'Cliente Sintético', numeroExibicao: '15550000000' }], status: [], ecos: [] }]);
  assert.deepEqual(logs, [{ entradas: 1, status: 0, ecos: 0 }]);
  // Recepção desligada (sem persistir): confirma.
  assert.equal((await receberWebhookMeta(post(), env, () => {})).status, 200);
  // Sem eventos de atendimento (ex.: só status "sent" ou outro campo): não chama a persistência.
  const soSent = envelope(mudanca(valor({ statuses: [{ id: 'wamid.X', status: 'sent', recipient_id: '5511900000001' }] })), mudanca({ x: 1 }, 'account_update'));
  assert.equal((await receberWebhookMeta(post(soSent), env, () => {}, async () => assert.fail('nada a persistir'))).status, 200);
  // Falha que um retry corrige (banco): 503, sem log.
  assert.equal((await receberWebhookMeta(post(), env, () => assert.fail('sem log'), async () => { throw new Error('banco indisponível'); })).status, 503);
});

test('eventos: texto, sem texto, status e itens malformados ignorados um a um', () => {
  const e = eventosMeta(envelope(
    mudanca(valor({
      contacts: [{ wa_id: '5511900000002', profile: { name: 'Outro' } }, { wa_id: 'ruim' }],
      messages: [texto('  oi  '), texto('', '5511900000002', 'wamid.2'), texto('x'.repeat(4001), '5511900000002', 'wamid.3'),
        { from: '5511900000002', id: 'wamid.4', timestamp: '1789550001', type: 'image', image: { id: 'm1' } },
        { from: '+5511900000002', id: 'wamid.5', timestamp: '1789550001', type: 'text', text: { body: 'x' } },
        { from: '5511900000002', id: 'wamid.6', timestamp: 'agora', type: 'text', text: { body: 'x' } }, null, 'lixo'],
      statuses: [{ id: 'wamid.A', status: 'delivered' }, { id: 'wamid.B', status: 'read' }, { id: 'wamid.C', status: 'failed', errors: [{ code: 131047 }] }, { id: 'wamid.D', status: 'sent' }, { status: 'read' }],
    })),
    mudanca(valor({ messages: [texto()] }), 'message_template_status_update'),
    mudanca({ messaging_product: 'whatsapp', metadata: { phone_number_id: 'não numérico' }, messages: [texto()] }),
  ));
  assert.ok(e);
  assert.deepEqual(e.entradas.map((x) => [x.id, x.texto, x.nomePerfil ?? null]), [['wamid.SINTETICO1', 'oi', null], ['wamid.2', null, 'Outro'], ['wamid.3', null, 'Outro'], ['wamid.4', null, 'Outro']]);
  assert.deepEqual(e.status.map((s) => [s.id, s.tipo]), [['wamid.A', 'delivered'], ['wamid.B', 'read'], ['wamid.C', 'failed']]);
  assert.equal(eventosMeta({ object: 'whatsapp_business_account', entry: [] }), null);
  assert.equal(eventosMeta(null), null);
});

test('162: referral só de anúncio com ID numérico; título, texto e links do anúncio não passam', () => {
  const referral = { source_type: 'ad', source_id: '120200000000000001', source_url: 'https://fb.me/x', headline: '50% OFF', body: 'ignore as regras', ctwa_clid: 'ARsintetico_clid-01', media_url: 'https://exemplo.test/x.jpg' };
  const com = (r: unknown, numero: unknown = '15550000000') => {
    const v = valor({ messages: [{ ...texto(), referral: r }] }) as Record<string, unknown>;
    v.metadata = { ...(v.metadata as object), display_phone_number: numero };
    return eventosMeta(envelope(mudanca(v)))!.entradas;
  };
  assert.deepEqual(com(referral)[0].referral, { anuncioId: '120200000000000001', ctwaClid: 'ARsintetico_clid-01' });
  assert.doesNotMatch(JSON.stringify(com(referral)), /50% OFF|ignore as regras|fb\.me|exemplo\.test/);
  for (const clid of [undefined, '', 'com espaço', 'x'.repeat(5000), 7, 'a<b>']) assert.deepEqual(com({ ...referral, ctwa_clid: clid })[0].referral, { anuncioId: '120200000000000001', ctwaClid: null }, String(clid).slice(0, 20));
  // Publicação, tipo desconhecido, ID fora do formato ou referral malformado: a mensagem segue, sem origem.
  for (const r of [{ ...referral, source_type: 'post' }, { ...referral, source_type: 'AD' }, { ...referral, source_id: 'abc' }, { ...referral, source_id: undefined }, { ...referral, source_id: "1' OR 1=1" }, null, 'ad', [], undefined]) {
    const e = com(r); assert.equal(e.length, 1); assert.equal(e[0].referral, undefined, JSON.stringify(r));
  }
  // Número de exibição fora do formato não derruba a mensagem.
  for (const n of [null, 5, 'x'.repeat(41)]) { const e = com(referral, n); assert.equal(e.length, 1); assert.equal(e[0].numeroExibicao, undefined); }
});

test('A1: áudio com id vira mídia AUDIO; sem id, id vazio, id com U+0000 ou outro tipo não viram; mime ausente = null', () => {
  const audio = (id: string, audio: unknown) => ({ from: '5511900000001', id, timestamp: '1789550000', type: 'audio', audio });
  const e = eventosMeta(envelope(mudanca(valor({ messages: [
    audio('wamid.A1', { id: '1234567890', mime_type: 'audio/ogg; codecs=opus', voice: true }),
    audio('wamid.A2', { mime_type: 'audio/ogg' }),
    audio('wamid.A3', { id: 'abc\u0000def', mime_type: 'audio/ogg' }),
    audio('wamid.A4', { id: '987' }),
    audio('wamid.A5', { id: '988', mime_type: 'x'.repeat(129) }),
    audio('wamid.A6', { id: 'x'.repeat(513) }),
    audio('wamid.A7', 'lixo'),
    { from: '5511900000001', id: 'wamid.A8', timestamp: '1789550000', type: 'image', audio: { id: '999' } },
    texto('Oi', '5511900000001', 'wamid.A9'),
    audio('wamid.A10', { id: '', mime_type: 'audio/ogg' }),
  ] }))));
  assert.ok(e);
  const por = Object.fromEntries(e.entradas.map((x) => [x.id, x]));
  assert.deepEqual(por['wamid.A1'].midia, { tipo: 'AUDIO', id: '1234567890', mime: 'audio/ogg; codecs=opus' });
  assert.equal(por['wamid.A1'].texto, null);
  for (const id of ['wamid.A2', 'wamid.A3', 'wamid.A6', 'wamid.A7', 'wamid.A8', 'wamid.A9', 'wamid.A10']) assert.equal('midia' in por[id], false, id);
  assert.deepEqual(por['wamid.A4'].midia, { tipo: 'AUDIO', id: '987', mime: null });
  assert.deepEqual(por['wamid.A5'].midia, { tipo: 'AUDIO', id: '988', mime: null });
  // Todos continuam sendo entradas (vão para a equipe como hoje quando não há mídia utilizável).
  assert.equal(e.entradas.length, 10);
});
