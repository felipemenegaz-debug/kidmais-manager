import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { inventario, planejar, protegerCentro, workflowFlux } from './convites-comfy-pipeline.mjs';
import { prepararPedido } from './convites-comfy-pedido.mjs';
const info = {
  UNETLoader: { input: { required: { unet_name: [['flux-2-klein-base-4b.safetensors']] } } },
  CLIPLoader: { input: { required: { clip_name: [['qwen_3_4b.safetensors']] } } },
  VAELoader: { input: { required: { vae_name: [['flux2-vae.safetensors']] } } },
};
const pedido = prepararPedido('convite tema viagem no tempo, aniversário da Mariana 10 anos dia 10/10/26');
test('routing exige todos os pesos; vídeo e workflow não homologado não fazem fallback silencioso', () => {
  assert.equal(inventario(info)[0].instalado, true);
  assert.equal(inventario({ ...info, VAELoader: {} })[0].instalado, false);
  assert.throws(() => planejar(pedido, 'moldura', inventario({})), /Instale/);
  assert.throws(() => planejar(pedido, 'video', inventario(info)), /não está habilitado/);
  assert.throws(() => planejar(pedido, 'qualquer', inventario(info)), /Escolha/);
  assert.throws(() => planejar(pedido, 'imagem', [{ ...inventario(info)[0], implementado: false }]), /Instale/);
});
test('modos distintos mantêm campos pessoais fora do prompt e limites finitos', () => {
  const moldura = planejar(pedido, 'moldura', inventario(info)), imagem = planejar(pedido, 'imagem', inventario(info));
  assert.notEqual(moldura.prompt, imagem.prompt);
  for (const plano of [moldura, imagem]) {
    assert(!plano.prompt.includes('Mariana'));
    assert(!plano.prompt.includes('10/10/26'));
    assert.equal(plano.maxGeracoes, 1); assert.equal(plano.maxCorrecoes, 1);
  }
});
test('workflow é exclusivamente nativo, com seed reproduzível e sem chaves de API', () => {
  const plano = planejar(pedido, 'moldura', inventario(info)), graph = workflowFlux(plano, 42);
  assert.equal(graph['7'].inputs.noise_seed, 42);
  assert.equal(graph['9'].inputs.width, 768);
  assert.equal(graph['9'].inputs.height, 1024);
  assert.equal(graph['9'].inputs.steps, 50);
  assert.equal(graph['6'].inputs.cfg, 4);
  assert(!JSON.stringify(graph).includes('api_key'));
  assert(Object.values(graph).every(n => /^(UNETLoader|CLIPLoader|VAELoader|CLIPTextEncode|CFGGuider|RandomNoise|KSamplerSelect|Flux2Scheduler|EmptyFlux2LatentImage|SamplerCustomAdvanced|VAEDecode|SaveImage)$/.test(n.class_type)));
  assert.throws(() => workflowFlux(plano, NaN), /Seed/);
});
test('correção garante centro opaco e preserva pixels de fora do painel', async () => {
  const input = await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#153b73' } }).png().toBuffer();
  for (const tipo of ['moldura']) {
    const r = await protegerCentro(input, tipo);
    const pixel = async (b, x, y) => [...await sharp(b).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
    assert.deepEqual(await pixel(r.final, 384, 512), [255, 253, 248]);
    assert.deepEqual(await pixel(r.final, 10, 512), await pixel(r.original, 10, 512));
    assert.equal(r.relatorio.centroUniforme, true);
    assert.equal(r.relatorio.ocr, 'não executado');
    assert.match(r.relatorio.semantica, /humana/);
  }
});
test('imagem preserva o assunto central; moldura e textos pertencem ao editor', async () => {
  const input = await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#153b73' } }).png().toBuffer();
  const r = await protegerCentro(input, 'imagem');
  assert.deepEqual(r.final, r.original);
  assert.equal(r.relatorio.correcoes, 0);
  assert.equal(r.relatorio.imagemPreservada, true);
  assert.equal(planejar(pedido, 'imagem', inventario(info)).prompt, pedido.promptImagem);
  assert.match(pedido.promptImagem, /Do not draw a frame/);
});
test('entrada inválida não produz falso relatório de aprovação', async () => {
  await assert.rejects(() => protegerCentro(Buffer.from('not an image'), 'moldura'));
  await assert.rejects(() => protegerCentro(Buffer.alloc(0), 'video'), /Tipo inválido/);
});
