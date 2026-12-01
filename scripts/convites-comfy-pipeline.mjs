// Somente nós nativos locais. A disponibilidade não equivale a qualidade homologada.
import sharp from 'sharp';
export const tipos = ['moldura', 'imagem', 'video'];
export const modelos = [
  { id: 'flux-klein-base', nome: 'FLUX.2 Klein Base 4B', pesos: 'flux-2-klein-base-4b.safetensors', encoder: 'qwen_3_4b.safetensors', vae: 'flux2-vae.safetensors', implementado: true },
  { id: 'z-image', nome: 'Z-Image Turbo', pesos: 'z_image_turbo_bf16.safetensors', encoder: 'qwen_3_4b.safetensors', vae: 'ae.safetensors', implementado: false },
  { id: 'krea', nome: 'Krea 2 Turbo FP8', pesos: 'krea2_turbo_fp8_scaled.safetensors', encoder: 'qwen3vl_4b_fp8_scaled.safetensors', vae: 'qwen_image_vae.safetensors', implementado: false },
  { id: 'wan', nome: 'Wan 2.2 5B · vídeo', pesos: 'wan2.2_ti2v_5B_fp16.safetensors', encoder: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', vae: 'wan2.2_vae.safetensors', implementado: false },
];
export function inventario(info) {
  const lista = (node, field) => info[node]?.input?.required?.[field]?.[0] ?? [];
  return modelos.map(m => ({ ...m, instalado: lista('UNETLoader', 'unet_name').includes(m.pesos) && lista('CLIPLoader', 'clip_name').includes(m.encoder) && lista('VAELoader', 'vae_name').includes(m.vae) }));
}
export function planejar(pedido, tipo, disponiveis) {
  if (!tipos.includes(tipo)) throw new Error('Escolha moldura, imagem ou vídeo.');
  if (tipo === 'video') throw new Error('Vídeo generativo ainda não está habilitado. Use a animação local do convite.');
  const modelo = disponiveis.find(m => m.id === 'flux-klein-base' && m.instalado && m.implementado);
  if (!modelo) throw new Error('Instale o FLUX.2 Klein Base 4B, Qwen3 4B e flux2-vae antes de gerar.');
  const prompt = tipo === 'moldura' ? pedido.promptArte : pedido.promptImagem;
  return { tipo, modelo: modelo.id, motivo: 'FLUX Base com 50 passos e CFG 4, conforme exemplo oficial; revisão de formato, sem ranking de qualidade presumido.', prompt, largura: 768, altura: 1024, passos: 50, cfg: 4, maxGeracoes: 1, maxCorrecoes: 1, revisao: 'geométrica; sem OCR ou avaliação semântica' };
}
export function workflowFlux(plano, seed) {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('Seed inválida.');
  const node = (class_type, inputs) => ({ class_type, inputs });
  return {
    '1': node('UNETLoader', { unet_name: modelos[0].pesos, weight_dtype: 'default' }),
    '2': node('CLIPLoader', { clip_name: modelos[0].encoder, type: 'flux2', device: 'default' }),
    '3': node('VAELoader', { vae_name: modelos[0].vae }),
    '4': node('CLIPTextEncode', { text: plano.prompt, clip: ['2', 0] }),
    '5': node('CLIPTextEncode', { text: '', clip: ['2', 0] }),
    '6': node('CFGGuider', { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], cfg: plano.cfg }),
    '7': node('RandomNoise', { noise_seed: seed }),
    '8': node('KSamplerSelect', { sampler_name: 'euler' }),
    '9': node('Flux2Scheduler', { steps: plano.passos, width: plano.largura, height: plano.altura }),
    '10': node('EmptyFlux2LatentImage', { width: plano.largura, height: plano.altura, batch_size: 1 }),
    '11': node('SamplerCustomAdvanced', { noise: ['7', 0], guider: ['6', 0], sampler: ['8', 0], sigmas: ['9', 0], latent_image: ['10', 0] }),
    '12': node('VAEDecode', { samples: ['11', 0], vae: ['3', 0] }),
    '13': node('SaveImage', { images: ['12', 0], filename_prefix: 'KidMais-Laboratorio' }),
  };
}
export async function protegerCentro(bytes, tipo) {
  if (!['moldura', 'imagem'].includes(tipo)) throw new Error('Tipo inválido para imagem.');
  const normal = await sharp(bytes, { limitInputPixels: 32_000_000 }).rotate().resize(768, 1024, { fit: 'cover' }).png().toBuffer();
  // A ilustração ocupa um quadro próprio; os textos ficam fora dela no editor.
  if (tipo === 'imagem') return { original: normal, final: normal, relatorio: { formato: '768×1024 · 3:4', correcoes: 0, imagemPreservada: true, textos: 'montados pelo editor fora da imagem', ocr: 'não executado', semantica: 'revisão humana necessária' } };
  // Painel opaco: legibilidade independe da obediência do modelo ao prompt.
  // Correção localizada e determinística; não mascara erros semânticos do tema.
  const x = tipo === 'moldura' ? 92 : 107, y = 110, w = 768 - 2 * x, h = 810;
  const painel = Buffer.from(`<svg width="768" height="1024"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="26" fill="#fffdf8"/></svg>`);
  const final = await sharp(normal).composite([{ input: painel }]).png().toBuffer();
  const recorte = await sharp(final).extract({ left: x + 30, top: y + 30, width: w - 60, height: h - 60 }).png().toBuffer();
  const centro = await sharp(recorte).stats();
  if (centro.channels.slice(0, 3).some(c => c.stdev > 0.01)) throw new Error('Área de texto não ficou uniforme. Resultado retido para revisão.');
  return { original: normal, final, relatorio: { formato: '768×1024 · 3:4', areaProtegida: { x, y, w, h }, centroUniforme: true, correcoes: 1, ocr: 'não executado', semantica: 'revisão humana necessária', foraDoPainelPreservado: true } };
}
