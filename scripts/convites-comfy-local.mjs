// Laboratório local: não usa banco, Gemini, créditos ou serviço remoto.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { workflowFlux } from './convites-comfy-pipeline.mjs';

const args = process.argv.slice(2);
const valor = (nome, padrao) => { const i = args.indexOf(nome); return i < 0 ? padrao : args[i + 1]; };
const url = new URL(valor('--url', 'http://127.0.0.1:8188'));
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Use somente um endereço HTTP local do ComfyUI.');
const pasta = path.resolve(valor('--out', '.local-convites-qa/comfy'));
const arquivo = valor('--workflow');
if (arquivo && !args.includes('--permitir-workflow-externo')) throw new Error('Um workflow externo pode usar nós pagos. Confira os nós e adicione --permitir-workflow-externo para executá-lo.');
const prompt = valor('--prompt', 'A refined botanical watercolor invitation background, portrait 3:4. Delicate sage green leaves and tiny cream flowers around the edges, ivory paper, generous completely empty central area for typography, elegant hand painted artwork, no text, no letters, no logos, no watermark.');
const workflow = arquivo ? JSON.parse(await readFile(arquivo, 'utf8')) : workflowFlux({ prompt, passos: 50, largura: 768, altura: 1024, cfg: 4 }, Number(valor('--seed', '20261011')));
if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || Object.values(workflow).some(n => !n?.class_type || !n?.inputs)) throw new Error('Exporte o workflow em formato API, com class_type e inputs.');
async function request(rota, options = {}) {
  const r = await fetch(new URL(rota, url), { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`ComfyUI retornou HTTP ${r.status}. Consulte o Console local.`);
  return r;
}
const queue = await (await request('/queue')).json();
if (queue.queue_running?.length || queue.queue_pending?.length) throw new Error('ComfyUI ocupado. Aguarde a fila terminar antes do teste.');
await mkdir(pasta, { recursive: true });
await writeFile(path.join(pasta, 'workflow-api.json'), JSON.stringify(workflow, null, 2));
const inicio = Date.now();
const pedido = await (await request('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }) })).json();
if (typeof pedido.prompt_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pedido.prompt_id)) throw new Error('ComfyUI não retornou um identificador UUID válido. Não reenvie antes de conferir a fila.');
console.log(`Geração iniciada: ${pedido.prompt_id}. ${arquivo ? 'Workflow externo: custos dependem dos nós escolhidos.' : 'Workflow nativo local, sem API paga.'} Acompanhe no ComfyUI.`);
let resultado;
while (Date.now() - inicio < 30 * 60 * 1000) {
  const history = await (await request(`/history/${encodeURIComponent(pedido.prompt_id)}`)).json();
  const job = history[pedido.prompt_id];
  if (job?.status?.status_str === 'error') throw new Error('Geração falhou. Consulte o Console do ComfyUI; nenhuma nova tentativa foi enviada.');
  if (job?.status?.completed) { resultado = job; break; }
  await new Promise(resolve => setTimeout(resolve, 2000));
}
if (!resultado) throw new Error('Tempo de espera esgotado. O trabalho pode continuar no ComfyUI; não será reenviado.');
await mkdir(pasta, { recursive: true });
let n = 0;
for (const output of Object.values(resultado.outputs ?? {})) {
  for (const item of [...(output.images ?? []), ...(output.gifs ?? []), ...(output.videos ?? [])]) {
    const ext = path.extname(item.filename ?? '').toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.webm', '.gif'].includes(ext)) continue;
    const params = new URLSearchParams({ filename: item.filename, subfolder: item.subfolder ?? '', type: item.type ?? 'output' });
    const r = await request(`/view?${params}`);
    const destino = path.join(pasta, `${pedido.prompt_id}-${++n}${ext}`);
    await writeFile(destino, Buffer.from(await r.arrayBuffer()));
    console.log(`Arquivo: ${destino}`);
  }
}
if (!n) throw new Error('Workflow concluído sem arquivo exportável. Adicione SaveImage ou saída de vídeo.');
console.log(`Concluído em ${Math.round((Date.now() - inicio) / 1000)}s. Nenhum crédito KidMais consumido.`);
