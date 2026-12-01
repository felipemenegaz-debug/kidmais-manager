// Compara via o mesmo editor/ledger: nenhum segundo canal de chamadas pagas.
import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { casos } from './convites-comparacao-casos.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pasta = path.join(raiz, '.local-convites-qa/comparacao-geradores');
const origin = 'http://127.0.0.1:3070';
const url = `${origin}/api/admin/convites?festaId=00000000-0000-4000-8000-000000000001`;
const providers = process.argv.includes('--somente-comfy') ? ['comfy'] : ['openai', 'gemini', 'comfy'];
await mkdir(pasta, { recursive: true });
async function request(endpoint, init = {}) {
  const r = await fetch(endpoint, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
  const b = await r.json(); if (!r.ok || !b.ok) throw new Error(b.erro ?? `HTTP ${r.status}`); return b.data;
}
const auth = await request(`${origin}/api/admin/autenticacao`);
const headers = { Origin: origin, 'Content-Type': 'application/json', 'x-csrf-token': auth.csrf, 'x-kidmais-sessao': auth.sessaoId };
const post = cmd => request(url, { method: 'POST', headers, body: JSON.stringify(cmd) });
const dados = await request(url);
const resultados = [];
const suspensos = new Set();
for (const c of casos) for (const provedor of providers) {
  const item = { tema: c.nome, provedor, estado: 'PENDENTE', arquivo: null, duracaoMs: null };
  resultados.push(item);
  if (suspensos.has(provedor)) { item.estado = 'SUSPENSO_APOS_FALHA'; continue; }
  if (!dados.geradoresLocais?.find(p => p.id === provedor)?.disponivel) { item.estado = 'CHAVE_LOCAL_PENDENTE'; continue; }
  const hash = createHash('sha256').update(`comparacao-5-v1:${c.id}:${provedor}`).digest('hex');
  const id = `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
  try {
    console.log(`${c.nome} · ${provedor}: iniciando ou recuperando pedido.`);
    await post({ acao: 'gerar', chave: id, prompt: c.prompt, referencias: [], tipo: 'imagem', provedor, seed: 20261011 });
    const limite = Date.now() + 31 * 60 * 1000;
    while (Date.now() < limite) {
      const job = await post({ acao: 'trabalho', jobId: id }); item.estado = job.estado;
      if (job.estado === 'CONCLUIDO') {
        const resposta = await fetch(`${origin}/laboratorio/arte/${id}`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!resposta.ok) throw new Error('Imagem concluída indisponível.');
        item.arquivo = `${c.id}-${provedor}.webp`; item.duracaoMs = job.duracaoMs ?? null;
        item.modelo = job.plano?.modelo; item.uso = job.uso ?? {};
        await writeFile(path.join(pasta, item.arquivo), Buffer.from(await resposta.arrayBuffer())); break;
      }
      if (['FALHOU', 'CANCELADO'].includes(job.estado)) { suspensos.add(provedor); break; }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    if (!['CONCLUIDO', 'FALHOU', 'CANCELADO'].includes(item.estado)) suspensos.add(provedor);
  } catch { item.estado = 'ERRO_OU_PENDENTE'; suspensos.add(provedor); }
  await writeFile(path.join(pasta, 'resultados.json'), JSON.stringify(resultados, null, 2));
  console.log(`${c.nome} · ${provedor}: ${item.estado}.`);
}
// Nunca injeta prompts ou mensagens externas no HTML; apenas nomes/controlados e imagens locais.
const cards = resultados.map(r => `<article><h2>${r.tema} · ${r.provedor}</h2>${r.arquivo ? `<img src="${r.arquivo}" alt="${r.tema}">` : '<p>Resultado ainda indisponível.</p>'}<p>${r.estado}${r.duracaoMs ? ` · ${Math.round(r.duracaoMs/1000)}s` : ''}</p><label>Qualidade <input type="number" min="1" max="5"></label><label>Fidelidade ao tema <input type="number" min="1" max="5"></label><label>Observações <textarea></textarea></label></article>`).join('');
await writeFile(path.join(pasta, 'comparacao.html'), `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>KidMais · Comparação de geradores</title><style>body{background:#101526;color:#eee;font:16px system-ui;margin:24px}main{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}article{background:#20283b;border-radius:16px;padding:18px}h2{font-size:17px}img{width:100%;height:auto}label{display:block;margin-top:12px}input,textarea{display:block;max-width:95%}@media(max-width:800px){main{grid-template-columns:1fr}}</style><h1>Cinco temas · três geradores</h1><p>Mesmos pedidos visuais, uma tentativa por combinação. Tempos incluem revisão de formato. Notas são humanas e não representam benchmark geral. Custos reais devem ser conferidos no provedor. Campos de avaliação são anotações temporárias: imprima para guardar.</p><main>${cards}</main></html>`);
console.log(`Comparação: ${path.join(pasta, 'comparacao.html')}`);
// Disponibiliza um resumo compacto ao terminal, sem logs de fornecedor ou secrets.
const resumo = JSON.parse(await readFile(path.join(pasta, 'resultados.json'), 'utf8').catch(() => JSON.stringify(resultados)));
console.log(`Concluídas: ${resumo.filter(r => r.estado === 'CONCLUIDO').length}/${resultados.length}.`);
