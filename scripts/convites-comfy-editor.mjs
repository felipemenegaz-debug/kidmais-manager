// Laboratório separado das rotas reais: estado sintético em memória, somente loopback.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile, rename, readdir, access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { normalizarImagem } from '../lib/convites/imagem.ts';
import { prepararPedido } from './convites-comfy-pedido.mjs';
import { inventario } from './convites-comfy-pipeline.mjs';
import { disponibilidade, gerarLocal, validarLimiteTestes, prepararConviteCompleto, orientacaoFoto, prepararAvatar, adicionarReferenciaEstilo } from './convites-geradores-local.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origin = 'http://127.0.0.1:3070', upstream = 'http://127.0.0.1:3067';
const festa = '00000000-0000-4000-8000-000000000001';
const empresa = '00000000-0000-4000-8000-000000000002', usuario = randomUUID(), sessao = randomUUID();
const csrf = randomBytes(24).toString('hex'), imagens = new Map(), pedidos = new Map();
const out = path.join(raiz, '.local-convites-qa/comfy-editor');
await mkdir(out, { recursive: true });
const trabalhos = new Map();
async function registrar(job, estado) {
  job.estado = estado; job.atualizadoEm = new Date().toISOString();
  await writeFile(path.join(out, `${job.id}.json.tmp`), JSON.stringify(job, null, 2));
  await rename(path.join(out, `${job.id}.json.tmp`), path.join(out, `${job.id}.json`));
}
async function capacidades() {
  const info = {};
  for (const nome of ['UNETLoader', 'CLIPLoader', 'VAELoader']) {
    const r = await fetch(`http://127.0.0.1:8188/object_info/${nome}`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error('Não foi possível consultar os modelos do ComfyUI.');
    Object.assign(info, await r.json());
  }
  return inventario(info);
}
for (const nome of ['.env', '.env.local', '.env.development', '.env.development.local']) {
  const existe = await access(path.join(raiz, nome)).then(() => true, () => false);
  if (existe) throw new Error('Use um checkout sem arquivos .env para o laboratório isolado.');
}
const dados = {
  laboratorioLocal: true,
  geradoresLocais: disponibilidade(),
  conteudo: { tema: 'arco', nome: '', idade: '', mensagem: 'Venha comemorar comigo!', data: '', horario: '', local: '', endereco: '', arteId: null, confirmarPresenca: true },
  revisao: 1, publicado: false, desatualizado: false, linkPublico: '', clienteHabilitado: false,
  disponiveis: 1, iaDisponivel: true, cotas: { festa: 1, festaUsado: 0, cliente: 1, clienteUsado: 0 },
  artes: [], respostas: [], familias: [], historico: [],
};
let salvando = Promise.resolve();
function salvarRascunho(cmd) {
  const operacao = salvando.then(async () => {
    if (cmd.revisao !== dados.revisao) throw new Error('Reabra o rascunho local.');
    const revisao = dados.revisao + 1;
    const temporario = path.join(out, 'rascunho.json.tmp');
    await writeFile(temporario, JSON.stringify({ conteudo: cmd.conteudo, revisao }));
    await rename(temporario, path.join(out, 'rascunho.json'));
    dados.conteudo = cmd.conteudo; dados.revisao = revisao;
    return { salvo: true };
  });
  salvando = operacao.catch(() => {}); return operacao;
}
// Rascunho e artes sobrevivem ao restart; nenhum segredo ou dado de uma festa real.
const rascunho = await readFile(path.join(out, 'rascunho.json'), 'utf8').then(texto => {
  try { return JSON.parse(texto); } catch { console.error('Rascunho local inválido preservado no disco; iniciando festa sintética sem esse rascunho.'); return null; }
}, e => { if (e.code === 'ENOENT') return null; throw e; });
if (rascunho) { dados.conteudo = rascunho.conteudo; dados.revisao = rascunho.revisao; }
for (const nome of await readdir(out)) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/i.test(nome)) continue;
  const job = JSON.parse(await readFile(path.join(out, nome), 'utf8'));
  if (!['CONCLUIDO', 'FALHOU', 'CANCELADO'].includes(job.estado)) { job.erro = 'Sessão interrompida. Confira o histórico do gerador e eventual cobrança antes de criar outro pedido.'; await registrar(job, 'FALHOU'); }
  trabalhos.set(job.id, job); pedidos.set(job.id, { assinatura: job.assinatura });
  if (job.estado === 'CONCLUIDO' && !job.excluidaEm) {
    const bytes = await readFile(path.join(out, job.id, 'final.png')).catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return readFile(path.join(out, job.id, 'final.webp'));
    });
    imagens.set(job.id, bytes); dados.artes.push({ id: job.id, origem: job.provedor ?? 'COMFY_LOCAL', completo: !!job.completo, url: `/laboratorio/arte/${job.id}` });
  }
}
if (dados.conteudo.arteId && !imagens.has(dados.conteudo.arteId)) dados.conteudo = { ...dados.conteudo, arteId: null };
function excluirImagem(cmd) {
  const operacao = salvando.then(async () => {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cmd.arteId ?? '') || cmd.revisao !== dados.revisao) throw new Error('Imagem ou revisão local inválida. Reabra o rascunho.');
    cmd = { ...cmd, arteId: cmd.arteId.toLowerCase() };
    const job = trabalhos.get(cmd.arteId);
    if (!job || !imagens.has(cmd.arteId) || job.estado !== 'CONCLUIDO') throw new Error('Imagem não encontrada na galeria local.');
    // Tombstone: arquivos originais e histórico são preservados; nenhum rm recursivo.
    const proximo = { ...job, excluidaEm: new Date().toISOString() };
    await registrar(proximo, job.estado);
    const conteudo = dados.conteudo.arteId === cmd.arteId ? { ...dados.conteudo, arteId: null } : dados.conteudo;
    const revisao = dados.revisao + 1;
    await writeFile(path.join(out, 'rascunho.json.tmp'), JSON.stringify({ conteudo, revisao }));
    await rename(path.join(out, 'rascunho.json.tmp'), path.join(out, 'rascunho.json'));
    trabalhos.set(job.id, proximo); imagens.delete(job.id);
    dados.artes = dados.artes.filter(a => a.id !== job.id);
    dados.conteudo = conteudo; dados.revisao = revisao;
    return { excluida: true, recuperavel: true };
  });
  salvando = operacao.catch(() => {}); return operacao;
}
const contexto = { empresas: [{ id: empresa, nome: 'Laboratório local', papel: 'REPRESENTANTE_AUTORIZADO' }], empresaAtual: { id: empresa, nome: 'Laboratório local' }, gestaoNaEmpresa: true, plataforma: false, desenvolvedor: false, selecaoNecessaria: false };
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
Object.assign(env, { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', KIDMAIS_FESTA_ISOLADO: 'true', KIDMAIS_FESTA_AMBIENTE: 'automated', DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/synthetic' });
const next = spawn(process.execPath, [path.join(raiz, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3067'], { cwd: raiz, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
next.stdout.on('data', b => { if (String(b).includes('Ready')) console.log('Editor local pronto.'); });
next.stderr.on('data', () => {});
let gerando = false;
function json(res, status, data, erro) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, erro }));
}
async function body(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 8000000) throw new Error('Arquivo muito grande.'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString());
}
async function gerar(cmd) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cmd.chave ?? '') || typeof cmd.prompt !== 'string' || cmd.prompt.trim().length < 5 || cmd.prompt.length > 3000 || !Array.isArray(cmd.referencias) || cmd.referencias.length) throw new Error('Use uma descrição de 5–3000 caracteres, sem referências neste teste.');
  cmd = { ...cmd, chave: cmd.chave.toLowerCase() };
  const tipo = cmd.tipo ?? 'imagem', seed = cmd.seed ?? 20261011;
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('Seed inválida.');
  const provedor = cmd.provedor ?? 'comfy';
  if (!disponibilidade().some(p => p.id === provedor && p.disponivel)) throw new Error('Gerador não configurado no processo local.');
  if (cmd.completo && provedor !== 'openai') throw new Error('Selecione OpenAI para gerar o convite completo.');
  // Clientes antigos/assinaturas persistidas omitiam high; o editor atual envia xhigh explicitamente.
  const preparadoCompleto = cmd.completo ? prepararConviteCompleto(cmd.prompt, cmd.campos, cmd.qualidade ?? 'high', cmd.estilo) : null;
  let foto;
  if (cmd.foto !== undefined) {
    if (!preparadoCompleto || typeof cmd.foto !== 'string' || cmd.autorizacaoFoto !== true) throw new Error('Confirme a autorização da foto e selecione convite completo OpenAI.');
    foto = await normalizarImagem(cmd.foto);
    preparadoCompleto.foto = foto;
    preparadoCompleto.promptImagem += orientacaoFoto(preparadoCompleto.estilo);
  }
  if (cmd.avatarOnly !== undefined && typeof cmd.avatarOnly !== 'boolean') throw new Error('Modo de avatar inválido.');
  const avatarPreparado = cmd.avatarOnly ? prepararAvatar(preparadoCompleto) : null;
  const assinatura = JSON.stringify({ prompt: cmd.prompt, tipo, seed, ...(avatarPreparado ? { avatarOnly: true } : {}), ...(foto ? { fotoHash: createHash('sha256').update(foto).digest('hex') } : {}), ...(provedor !== 'comfy' ? { provedor } : {}), ...(preparadoCompleto ? { completo: true, campos: preparadoCompleto.campos, ...(preparadoCompleto.estilo !== 'pedido' ? { estilo: preparadoCompleto.estilo } : {}), ...(preparadoCompleto.qualidade !== 'high' ? { qualidade: preparadoCompleto.qualidade } : {}) } : {}) });
  const anterior = pedidos.get(cmd.chave);
  if (anterior) { if (anterior.assinatura !== assinatura) throw new Error('Chave já usada para outro pedido.'); if (trabalhos.get(cmd.chave)?.excluidaEm) throw new Error('Esta imagem foi retirada da galeria. Inicie um novo pedido.'); return { jobId: cmd.chave }; }
  // Persistência de idempotência: um pedido incompleto após restart nunca é reenviado.
  const salvo = await readFile(path.join(out, `${cmd.chave}.json`), 'utf8').then(JSON.parse, e => { if (e.code === 'ENOENT') return null; throw e; });
  if (salvo) { if (salvo.assinatura !== assinatura) throw new Error('Chave já usada para outro pedido.'); if (salvo.excluidaEm) throw new Error('Esta imagem foi retirada da galeria. Inicie um novo pedido.'); trabalhos.set(salvo.id, salvo); return { jobId: salvo.id }; }
  // Preparar o asset antes da reserva; pedidos antigos são recuperados sem nova chamada.
  const preparado = await adicionarReferenciaEstilo(avatarPreparado ?? preparadoCompleto ?? prepararPedido(cmd.prompt));
  const concorrente = pedidos.get(cmd.chave);
  if (concorrente) { if (concorrente.assinatura !== assinatura) throw new Error('Chave já usada para outro pedido.'); if (trabalhos.get(cmd.chave)?.excluidaEm) throw new Error('Esta imagem foi retirada da galeria. Inicie um novo pedido.'); return { jobId: cmd.chave }; }
  if (tipo !== 'imagem') throw new Error('Gere uma imagem e escolha a moldura na biblioteca. Vídeo generativo ainda indisponível.');
  if (gerando) throw new Error('Uma geração já está em andamento. Aguarde.');
  validarLimiteTestes(provedor, trabalhos.values());
  // Trava antes de qualquer await de inventário, impedindo duas submissões concorrentes.
  gerando = true;
  const job = { id: cmd.chave, assinatura, tipo, seed, provedor, completo: !!preparadoCompleto && !avatarPreparado, avatarOnly: !!avatarPreparado, criadoEm: new Date().toISOString(), estado: 'PREPARANDO', cancelar: false };
  trabalhos.set(job.id, job); pedidos.set(job.id, { assinatura });
  const promise = (async () => {
    if (job.cancelar) { await registrar(job, 'CANCELADO'); return; }
    await registrar(job, 'GERANDO');
    const destino = path.join(out, cmd.chave);
    const resultado = await gerarLocal(provedor, preparado, destino, seed);
    job.plano = resultado.plano; job.uso = resultado.uso; job.duracaoMs = resultado.duracaoMs;
    if (job.cancelar) { await registrar(job, 'CANCELADO'); return; }
    await registrar(job, 'REVISANDO');
    await writeFile(path.join(destino, 'original.png'), resultado.original);
    await writeFile(path.join(destino, 'corrigida.png'), resultado.final);
    job.relatorio = resultado.relatorio;
    const bytes = job.completo ? resultado.final : await sharp(resultado.final).webp({ quality: 95 }).toBuffer();
    const arteId = job.id; imagens.set(arteId, bytes);
    await writeFile(path.join(destino, job.completo ? 'final.png' : 'final.webp'), bytes);
    if (job.cancelar) { await registrar(job, 'CANCELADO'); return; }
    dados.artes.push({ id: arteId, origem: provedor, completo: !!job.completo, url: `/laboratorio/arte/${arteId}` });
    dados.historico.push({ acao: 'GERACAO_LOCAL', ator: 'BUFFET', criado_em: new Date().toISOString() });
    console.log(`Geração ${provedor} concluída; banco remoto não utilizado.`);
    job.arteId = arteId; await registrar(job, 'CONCLUIDO');
  })().catch(async e => {
    const d = e.diagnostico;
    // Somente metadados já sanitizados pelo adaptador; nunca corpo/mensagem bruta.
    if (e.detalhes) job.diagnosticoProvedor = e.detalhes;
    job.erro = !d ? e.message : d.includes('moderation_blocked') ? 'A OpenAI recusou o pedido na verificação de segurança. Revise a descrição e a foto antes de tentar novamente.'
      : d.includes('pedido_invalido') ? `A OpenAI rejeitou um parâmetro do pedido (${d}). Não repita antes de corrigirmos a configuração.`
      : d.startsWith('http_400') ? 'O provedor rejeitou o pedido (HTTP 400), mas não informou um motivo reconhecido. Não é confirmação de falta de saldo. Confira o uso antes de tentar novamente.'
      : `Provedor não concluiu (${d}). Confira uso e saldo antes de repetir.`;
    await registrar(job, 'FALHOU');
  }).finally(() => { gerando = false; });
  // Consumir erros sem reenvio automático. O job conserva sua identidade para consulta.
  promise.catch(() => { console.error('Não foi possível registrar o resultado local. Confira os arquivos do laboratório.'); });
  return { jobId: job.id };
}
const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.host !== '127.0.0.1:3070') return json(res, 403, null, 'Host recusado.');
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return json(res, 403, null, 'Destino recusado.');
    if (url.pathname.startsWith('/api/')) console.log(`Laboratório: ${req.method} ${url.pathname}`);
    if (req.method === 'POST' && (req.headers.origin !== origin || req.headers['x-csrf-token'] !== csrf || req.headers['x-kidmais-sessao'] !== sessao)) return json(res, 403, null, 'Origem ou sessão do laboratório inválida.');
    if (url.pathname === '/api/admin/autenticacao' && req.method === 'GET') return json(res, 200, { usuarioId: usuario, sessaoId: sessao, csrf, nome: 'Teste local', contexto, comercial: null });
    if (url.pathname === '/api/admin/configuracoes/perfil-empresa/logo' && req.method === 'GET') return json(res, 200, { logoDataUrl: null });
    if (url.pathname === '/api/admin/convites' && url.searchParams.get('festaId') === festa) {
      if (req.method === 'GET') return json(res, 200, { ...dados, trabalhosLocais: [...trabalhos.values()].map(j => ({ id: j.id, estado: j.estado, tipo: j.tipo, criadoEm: j.criadoEm, erro: j.erro })) });
      if (req.method !== 'POST') return json(res, 405, null, 'Método recusado.');
      const cmd = await body(req);
      if (cmd.acao === 'capacidades') return json(res, 200, { modelos: await capacidades() });
      if (cmd.acao === 'trabalho') {
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cmd.jobId ?? '')) throw new Error('Identificador inválido.');
        const job = trabalhos.get(cmd.jobId);
        if (!job) throw new Error('Trabalho não encontrado nesta sessão.');
        return json(res, 200, job);
      }
      if (cmd.acao === 'cancelar') {
        const job = trabalhos.get(cmd.jobId);
        if (!job || ['CONCLUIDO', 'FALHOU', 'CANCELADO'].includes(job.estado)) throw new Error('Trabalho já finalizado ou não encontrado.');
        // Não interromper globalmente a GPU: outros workflows podem pertencer ao usuário.
        job.cancelar = true;
        return json(res, 200, { aguardando: true });
      }
      if (cmd.acao === 'preparar') return json(res, 200, prepararPedido(cmd.prompt));
      if (cmd.acao === 'gerar') return json(res, 200, await gerar(cmd));
      if (cmd.acao === 'salvar') return json(res, 200, await salvarRascunho(cmd));
      if (cmd.acao === 'excluir_arte') return json(res, 200, await excluirImagem(cmd));
      return json(res, 400, null, 'Este laboratório permite apenas gerar e salvar rascunho local.');
    }
    if (url.pathname.startsWith('/laboratorio/arte/') && req.method === 'GET') {
      const id = url.pathname.slice('/laboratorio/arte/'.length);
      if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return json(res, 404, null, 'Imagem não encontrada.');
      const bytes = imagens.get(id);
      if (!bytes) return json(res, 404, null, 'Imagem não encontrada.');
      res.writeHead(200, { 'Content-Type': bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : 'image/webp', 'Cache-Control': 'no-store' }); return res.end(bytes);
    }
    if (url.pathname.startsWith('/api/') || req.method !== 'GET') return json(res, 404, null, 'API não disponível no laboratório.');
    if (!(url.pathname === `/admin/festas/${festa}/convite` || url.pathname.startsWith('/_next/') || url.pathname.startsWith('/convites/modelos/') || url.pathname.startsWith('/brand/') || url.pathname.startsWith('/images/') || ['/dicionarios/pt-BR/index.dic', '/dicionarios/pt-BR/license'].includes(url.pathname) || url.pathname === '/favicon.ico')) return json(res, 404, null, 'Abra somente o editor de teste local.');
    // Sem cookies/authorization/headers do usuário; APIs reais nunca são encaminhadas.
    const r = await fetch(new URL(url.pathname + url.search, upstream), { redirect: 'error' });
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { json(res, 400, null, e.message === 'fetch failed' ? 'Editor iniciando. Recarregue em alguns segundos.' : e.message); }
});
server.requestTimeout = 0;
// Next dev precisa do canal HMR para inicializar. Somente esse socket local é encaminhado.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, origin);
  if (req.headers.host !== '127.0.0.1:3070' || url.origin !== origin || url.pathname !== '/_next/hmr' || req.headers.origin !== origin) return socket.destroy();
  const proxy = http.request({ hostname: '127.0.0.1', port: 3067, path: url.pathname + url.search, headers: {
    host: '127.0.0.1:3067', origin: upstream, connection: 'Upgrade', upgrade: 'websocket',
    'sec-websocket-key': req.headers['sec-websocket-key'], 'sec-websocket-version': req.headers['sec-websocket-version'],
  } });
  proxy.on('upgrade', (r, remote, rest) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k,v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    if (head.length) remote.write(head); if (rest.length) socket.write(rest);
    remote.on('error', () => socket.destroy()); socket.on('error', () => remote.destroy());
    socket.pipe(remote); remote.pipe(socket);
  });
  proxy.on('error', () => socket.destroy()); proxy.on('response', () => socket.destroy()); proxy.end();
});
server.on('error', () => {
  console.error('O laboratorio nao iniciou. Confira se a porta 3070 esta livre.');
  next.kill(); process.exit(1);
});
server.listen(3070, '127.0.0.1', () => console.log(`Teste local: ${origin}/admin/festas/${festa}/convite`));
const parar = () => { next.kill(); server.close(); process.exit(); };
process.on('SIGINT', parar); process.on('SIGTERM', parar);
next.on('exit', code => { if (code) { console.error('O editor local não iniciou. Confira se a porta 3067 está livre.'); parar(); } });
