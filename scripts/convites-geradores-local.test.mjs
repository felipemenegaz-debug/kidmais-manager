import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { disponibilidade, gerarLocal, validarLimiteTestes } from './convites-geradores-local.mjs';
import { prepararPedido } from './convites-comfy-pedido.mjs';
import { casos } from './convites-comparacao-casos.mjs';
test('APIs exigem habilitação explícita e chave; inventário nunca devolve secrets', () => {
  const keys = { OPENAI_API_KEY: 'SINTETICA_OPENAI', CONVITES_GEMINI_API_KEY: 'SINTETICA_GEMINI' };
  assert.equal(disponibilidade(keys).filter(p => p.disponivel).length, 1);
  const ready = disponibilidade({ ...keys, CONVITES_LAB_APIS_ENABLED: 'true' });
  assert.equal(ready.filter(p => p.disponivel).length, 3);
  assert(!JSON.stringify(ready).includes('SINTETICA'));
});
test('cinco temas têm instruções visuais e não dependem de dados da festa', () => {
  assert.equal(casos.length, 5); assert.equal(new Set(casos.map(c => c.id)).size, 5);
  for (const c of casos) { const pedido = prepararPedido(c.prompt); assert.deepEqual(pedido.campos, {}); assert(pedido.promptImagem.length > 50); }
});
test('limite conta falha/cancelamento e continua aplicado ao recuperar ledger do disco', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kidmais-ledger-test-'));
  try {
    const jobs = ['CONCLUIDO','FALHOU','CANCELADO','GERANDO','FALHOU'].map(estado => ({ provedor: 'openai', estado }));
    assert.doesNotThrow(() => validarLimiteTestes('openai', jobs.slice(0,4)));
    await writeFile(path.join(dir, 'ledger.json'), JSON.stringify(jobs));
    const recuperados = JSON.parse(await readFile(path.join(dir,'ledger.json'), 'utf8'));
    assert.doesNotThrow(() => validarLimiteTestes('openai', recuperados));
    const dez = [...recuperados, ...recuperados.map(j => ({ ...j, excluidaEm: '2026-10-12' }))];
    assert.doesNotThrow(() => validarLimiteTestes('openai', dez.slice(0,9)));
    assert.doesNotThrow(() => validarLimiteTestes('openai', dez));
    assert.doesNotThrow(() => validarLimiteTestes('openai', Array.from({length:1000}, () => ({provedor:'openai',estado:'FALHOU'}))));
    assert.throws(() => validarLimiteTestes('gemini', recuperados.map(j => ({ ...j, provedor: 'gemini' }))), /5 testes/);
    assert.doesNotThrow(() => validarLimiteTestes('gemini', recuperados));
    assert.doesNotThrow(() => validarLimiteTestes('comfy', recuperados));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('mesmo processo alterna as APIs sem mutar env global ou abrir rede real', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kidmais-geradores-test-'));
  const antes = process.env.CONVITES_IA_PROVIDER;
  const b64 = (await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#8844bb' } }).webp().toBuffer()).toString('base64');
  const env = { CONVITES_LAB_APIS_ENABLED: 'true', OPENAI_API_KEY: 'SINTETICA_O', CONVITES_GEMINI_API_KEY: 'SINTETICA_G' };
  const urls = [];
  try {
    const request = async (url, init) => {
      urls.push(url); assert(!String(init.body).includes('SINTETICA'));
      return url.includes('openai') ? Response.json({ data: [{ b64_json: b64 }], usage: { output_tokens: 1 } }) : Response.json({ output_image: { data: b64, mime_type: 'image/webp' } });
    };
    const results = await Promise.all(['openai', 'gemini'].map(p => gerarLocal(p, prepararPedido(casos[0].prompt), path.join(dir, p), 42, env, request)));
    assert.equal(urls.length, 2); assert.equal(process.env.CONVITES_IA_PROVIDER, antes);
    assert.equal(results[0].plano.modelo, 'gpt-image-2.5-flare'); assert.equal(results[1].plano.modelo, 'gemini-nano-banana-2.1');
    for (const r of results) { assert.equal((await sharp(r.final).metadata()).height, 1024); assert(!JSON.stringify(r.plano).includes('SINTETICA')); }
    let calls = 0;
    await assert.rejects(gerarLocal('openai', prepararPedido(casos[0].prompt), dir, 1, {}, async () => { calls++; })); assert.equal(calls, 0);
    await assert.rejects(gerarLocal('outro', prepararPedido(casos[0].prompt), dir, 1, env, request));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
