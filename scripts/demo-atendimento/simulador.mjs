// Demonstração local do atendimento WhatsApp — SIMULADOR (só o transporte WhatsApp é simulado).
//
// REAL (código do módulo, sem alteração):
//   - recepção: receiveGupshupWebhook (lib/integracoes/gupshup/webhook.ts) com o cabeçalho secreto, o mesmo
//     callback de persistência da rota (entradaGupshup → receberEntrada; status → receberStatus) e recepcaoAtiva();
//   - fila e worker: processarLote (lib/whatsapp/atendimento/worker.ts);
//   - IA: interpretarMensagem (app/api/admin/inteligencia/whatsapp/modelo.ts) → roteador existente, modelo real,
//     orçamento (AI_BUDGET_JSON) e registro de consumo (ia_uso_modelo);
//   - tela de Atendimento: o Next local, no mesmo banco descartável.
// SIMULADO: o "celular do cliente" (gera o evento Gupshup v2 que o provedor enviaria) e o envio WhatsApp (grava a
// mensagem no celular simulado, devolve um id e depois um status "delivered" pelo mesmo receptor real).
// Pulo declarado: o salto HTTP até a rota do Next (a rota real exige HTTPS); a função receptora é a mesma.
//
// Segurança: ouve só em 127.0.0.1; recusa iniciar sem o banco descartável provado; recusa se houver credencial do
// Gupshup no processo (o transporte real fica impossível); nunca devolve segredo ou chave nas respostas.
import http from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const imp = (rel) => import(pathToFileURL(path.join(raiz, rel)).href);
const PORTA_UI = Number(process.env.DEMO_SIMULADOR_PORTA ?? 3041);
const PORTA_NEXT = Number(process.env.DEMO_NEXT_PORTA ?? 3040);
// Origem administrativa configurada no Next (o `next dev` percebe "localhost"; veja demo.ps1).
const ORIGEM_ADMIN = process.env.DEMO_ADMIN_ORIGEM ?? `http://localhost:${PORTA_NEXT}`;
const CONTATOS = (process.env.WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS ?? '').split(',').map((v) => v.trim()).filter(Boolean);

// ---------- Guardas antes de qualquer conexão ----------
function falhar(motivo) { console.error(`Simulador recusado: ${motivo}`); process.exit(1); }
const url = process.env.DATABASE_URL ?? '';
const esperado = /^postgresql:\/\/kidmais_descartavel@127\.0\.0\.1:(\d{4,5})\/kidmais_pacotes_v1_descartavel$/;
if (!esperado.test(url)) falhar('DATABASE_URL precisa ser exatamente o banco descartável local (kidmais_descartavel@127.0.0.1/kidmais_pacotes_v1_descartavel).');
for (const nome of ['GUPSHUP_API_KEY', 'GUPSHUP_SOURCE']) if (process.env[nome]) falhar(`${nome} presente: o transporte real do Gupshup não pode existir neste processo.`);
if (!process.env.OPENAI_API_KEY) falhar('OPENAI_API_KEY ausente (use demo.ps1 -Acao iniciar, que pede a chave mascarada).');
if (process.env.KIDMAIS_DEPLOY_ENV !== 'staging' || process.env.WHATSAPP_ATENDIMENTO_RECEPTOR !== 'staging') falhar('ambiente da demonstração precisa ser staging com receptor staging (local).');
if (!CONTATOS.length || CONTATOS.some((c) => !/^55619000000\d\d$/.test(c))) falhar('contatos permitidos precisam ser os números sintéticos 55619000000NN.');
// Configuração de IA FIXADA (o launcher não repassa o ambiente herdado; aqui se confere de novo, valor a valor).
const IA_ESPERADA = {
  AI_OPENAI_BASE_URL: 'https://api.openai.com/v1', AI_WORKLOAD_TIERS: '{"FAQ":"ECONOMY"}',
  AI_PROVIDER_PRIMARY: 'OPENAI', AI_PROVIDER_ECONOMY: 'OPENAI', AI_OPENAI_MODEL_ECONOMY: 'gpt-6-luna',
  AI_OPENAI_REASONING_EFFORT_ECONOMY: 'none', AI_FALLBACK_ENABLED: 'false', AI_MODEL_MAX_RETRIES: '0',
  AI_MODEL_TIMEOUT_MS: '15000', INTELIGENCIA_ENABLED: 'true',
};
for (const [k, v] of Object.entries(IA_ESPERADA)) if (process.env[k] !== v) falhar(`${k} diferente do fixado para a demonstração.`);
const permitidas = new Set([...Object.keys(IA_ESPERADA), 'AI_PRICING_JSON', 'AI_BUDGET_JSON', 'OPENAI_API_KEY']);
const estranhas = Object.keys(process.env).filter((k) => /^(AI_|OPENAI_|DEEPSEEK_|INTELIGENCIA_)/.test(k) && !permitidas.has(k));
if (estranhas.length) falhar(`variáveis de IA não fixadas presentes (${estranhas.join(', ')}).`);
if (process.env.NODE_OPTIONS) falhar('NODE_OPTIONS presente: a demonstração não aceita opções herdadas do Node.');
const CLUSTER_ID = process.env.DEMO_CLUSTER_ID ?? '';
if (!/^[0-9a-f]{32}$/.test(CLUSTER_ID)) falhar('DEMO_CLUSTER_ID ausente ou inválido: o simulador só conecta ao cluster registrado pela demonstração.');
// Conferência EFETIVA (ainda sem conexão): a política que o roteador real monta a partir deste ambiente.
const { politicaDoAmbiente } = await imp('lib/inteligencia/modelos/roteador.ts');
const politica = politicaDoAmbiente(process.env);
if (politica.tiers.FAQ !== 'ECONOMY' || politica.economico !== 'OPENAI' || politica.primario !== 'OPENAI' || politica.fallback.FAQ !== false || politica.tentativasExtras !== 0 || politica.timeoutMs !== 15000) {
  falhar('a política efetiva do roteador difere da fixada (FAQ em ECONOMY via OPENAI, sem fallback, sem nova tentativa, 15 s).');
}

const { db } = await imp('lib/db/postgres.ts');
const ident = (await db().query(`SELECT current_setting('cluster_name') AS cluster, host(inet_server_addr()) AS addr, current_database() AS banco,
  EXISTS (SELECT 1 FROM pg_database WHERE lower(datname) = 'kidmais_manager') AS real, coalesce(current_setting('kidmais.demo_id', true), '') AS demo_id`)).rows[0];
if (ident.cluster !== 'kidmais_descartavel' || ident.addr !== '127.0.0.1' || ident.banco !== 'kidmais_pacotes_v1_descartavel' || ident.real) falhar('identidade do banco descartável não confirmada.');
if (ident.demo_id !== CLUSTER_ID) falhar('o servidor na porta não é o cluster registrado da demonstração (kidmais.demo_id divergente).');

const { receiveGupshupWebhook, SECRET_HEADER } = await imp('lib/integracoes/gupshup/webhook.ts');
const { entradaGupshup, MENSAGEM_ENCAMINHAMENTO } = await imp('lib/whatsapp/atendimento/core.ts');
const { receberEntrada, receberStatus, salvarConfiguracao, configuracao } = await imp('lib/whatsapp/atendimento/service.ts');
const { recepcaoAtiva, empresaPiloto } = await imp('lib/whatsapp/atendimento/configuracao.ts');
const { processarLote } = await imp('lib/whatsapp/atendimento/worker.ts');
const { interpretarMensagem, estadoIaAtendimento } = await imp('app/api/admin/inteligencia/whatsapp/modelo.ts');
function configuracaoIaVisivel() {
  const p = politicaDoAmbiente(process.env);
  let orcamento = null; try { orcamento = JSON.parse(process.env.AI_BUDGET_JSON).porEmpresa; } catch { orcamento = 'inválido'; }
  return {
    endpoint: new URL(process.env.AI_OPENAI_BASE_URL).origin, workloadFAQ: p.tiers.FAQ, provedor: p.economico,
    modelo: process.env.AI_OPENAI_MODEL_ECONOMY, esforco: process.env.AI_OPENAI_REASONING_EFFORT_ECONOMY,
    fallback: p.fallback.FAQ, tentativasExtras: p.tentativasExtras, timeoutMs: p.timeoutMs, orcamentoEmpresa: orcamento,
    chave: 'definida no processo do simulador (não exibida)',
  };
}

const credenciais = JSON.parse(readFileSync(path.join(raiz, '.local-ux/demo-atendimento/credenciais-locais.json'), 'utf8'));
const EMPRESA = empresaPiloto();
if (EMPRESA !== credenciais.empresa_id) falhar('WHATSAPP_ATENDIMENTO_EMPRESA_ID difere da empresa sintética preparada.');
const SEGREDO_WEBHOOK = randomBytes(32).toString('hex');   // só deste processo; assina e confere os eventos simulados

// Respostas publicadas de DEMONSTRAÇÃO: só marcadores, nenhum fato da Kidmais é inventado.
const MARCA = '[TEXTO DE DEMONSTRAÇÃO — a Kidmais ainda vai escrever e aprovar]';
const FAQ_DEMO = [
  { id: 'horario', pergunta: 'Qual é o horário de funcionamento?', resposta: `${MARCA} Aqui entrará o horário de atendimento aprovado.` },
  { id: 'endereco', pergunta: 'Onde fica a Kidmais?', resposta: `${MARCA} Aqui entrará o endereço aprovado.` },
  { id: 'pacotes', pergunta: 'Quais pacotes de festa vocês oferecem?', resposta: `${MARCA} Aqui entrará a descrição dos pacotes publicados, sem preços inventados.` },
  { id: 'capacidade', pergunta: 'Quantos convidados cabem no espaço?', resposta: `${MARCA} Aqui entrará a capacidade aprovada.` },
];
const sessaoRepresentante = { usuario_id: credenciais.usuarios.representante.usuario_id, papel: 'REPRESENTANTE_AUTORIZADO' };
if (!(await db().query('SELECT configuracao FROM whatsapp_atendimento_config WHERE empresa_id=$1', [EMPRESA])).rows.length) {
  await salvarConfiguracao(sessaoRepresentante, { ativo: true, nome: 'Kidmais', perguntas: FAQ_DEMO, limites: { respostasPor24h: 10 } });
}

// ---------- Estado da demonstração (memória) ----------
const linha = [];                       // linha do tempo dos bastidores
const celular = new Map(CONTATOS.map((c) => [c, []]));
let contatoAtual = CONTATOS[0];
let pausado = false, falhaModelo = false, orcamentoEsgotado = false;
const modeloOriginal = process.env.AI_OPENAI_MODEL_ECONOMY, orcamentoOriginal = process.env.AI_BUDGET_JSON;
const MODELO_INEXISTENTE = 'modelo-inexistente-demo';
const registrar = (tipo, dados) => { linha.push({ em: new Date().toISOString(), tipo, ...dados }); if (linha.length > 300) linha.shift(); };
const codigoSeguro = (e) => (e instanceof Error && /^[A-Z_]{3,60}$/.test(e.message) ? e.message : e?.name && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'ERRO');

// ---------- Recepção REAL (mesmo receptor e persistência da rota) ----------
async function entregarAoReceptor(evento) {
  const requisicao = new Request('https://demo.local/api/integracoes/gupshup/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', [SECRET_HEADER]: SEGREDO_WEBHOOK }, body: JSON.stringify(evento),
  });
  const persistir = recepcaoAtiva() ? async (raw, ev) => {
    if (ev.eventType === 'message') { const e = entradaGupshup(raw); if (e) await receberEntrada(e); }
    else await receberStatus(raw);
  } : undefined;
  const resposta = await receiveGupshupWebhook(requisicao, { GUPSHUP_WEBHOOK_SECRET: SEGREDO_WEBHOOK, KIDMAIS_DEPLOY_ENV: process.env.KIDMAIS_DEPLOY_ENV, RENDER: undefined }, () => {}, persistir);
  return resposta.status;
}
async function clienteEnvia(contato, texto, midia = false) {
  const id = `sim-in-${randomUUID()}`;
  const evento = { app: 'KidmaisManager', timestamp: Date.now(), version: 2, type: 'message', payload: midia
    ? { id, source: contato, type: 'image', payload: { url: 'simulado://imagem', caption: texto || '' }, sender: { phone: contato, name: 'Cliente de teste' } }
    : { id, source: contato, type: 'text', payload: { text: texto }, sender: { phone: contato, name: 'Cliente de teste' } } };
  celular.get(contato).push({ de: 'cliente', texto: midia ? '[MÍDIA SIMULADA — imagem fictícia; não é envio nem homologação Gupshup]' : texto, em: new Date().toISOString() });
  const status = await entregarAoReceptor(evento);
  registrar('entrada', { contato: contato.slice(-4), texto: midia ? '[MÍDIA SIMULADA — imagem fictícia; não é envio nem homologação Gupshup]' : texto, webhook: status });
}

// ---------- Transporte SIMULADO (o único ponto simulado) ----------
async function transporteSimulado(contato, texto) {
  if (!CONTATOS.includes(contato)) throw new Error('ATENDIMENTO_ENVIO_RECUSADO');
  const id = `sim-out-${randomUUID()}`;
  celular.get(contato).push({ de: 'empresa', texto, em: new Date().toISOString() });
  registrar('saida', { contato: contato.slice(-4), texto, fixa: texto === MENSAGEM_ENCAMINHAMENTO });
  setTimeout(() => {
    const evento = { app: 'KidmaisManager', timestamp: Date.now(), version: 2, type: 'message-event', payload: { id: `wamid.sim.${randomUUID()}`, gsId: id, type: 'delivered', destination: contato, payload: { ts: Math.floor(Date.now() / 1000) } } };
    entregarAoReceptor(evento).then((s) => registrar('status', { contato: contato.slice(-4), status: 'delivered', webhook: s })).catch((e) => registrar('erro', { etapa: 'status', codigo: codigoSeguro(e) }));
  }, 900);
  return id;
}

// ---------- IA REAL, observada (o resultado não é alterado) ----------
async function interpretarObservado(empresa, texto, config) {
  const inicio = Date.now();
  const antes = (await db().query('SELECT coalesce(max(id), 0) AS id FROM ia_uso_modelo WHERE empresa_id=$1', [empresa])).rows[0].id;
  try {
    const plano = await interpretarMensagem(empresa, texto, config);
    registrar('classificacao', { modelo: process.env.AI_OPENAI_MODEL_ECONOMY, plano, ms: Date.now() - inicio, uso: await usoDesde(empresa, antes) });
    return plano;
  } catch (erro) {
    registrar('falha_modelo', { modelo: process.env.AI_OPENAI_MODEL_ECONOMY, codigo: codigoSeguro(erro), ms: Date.now() - inicio, uso: await usoDesde(empresa, antes) });
    throw erro;
  }
}
async function usoDesde(empresa, id) {
  return (await db().query(`SELECT modelo, tokens_entrada, tokens_saida, tokens_cache, duracao_ms, custo_estimado_micros, moeda, sucesso, erro
    FROM ia_uso_modelo WHERE empresa_id=$1 AND id > $2 ORDER BY id`, [empresa, id])).rows;
}

// ---------- Worker REAL em laço ----------
let ocupado = false;
setInterval(async () => {
  if (pausado || ocupado) return;
  ocupado = true;
  try {
    const r = await processarLote({ interpretar: interpretarObservado, enviar: transporteSimulado }, { maxTarefas: 10 });
    if (r.tarefas) registrar('lote', { estado: r.estado, tarefas: r.tarefas });
  } catch (erro) { registrar('erro', { etapa: 'worker', codigo: codigoSeguro(erro) }); }
  finally { ocupado = false; }
}, 1500);

// ---------- Leituras para a tela ----------
async function estadoAtual() {
  const conv = (await db().query(`SELECT c.id, c.estado, c.nao_contatar, c.versao, c.interesse, c.ultima_entrada_em, u.nome AS responsavel
    FROM whatsapp_atendimento_conversas c LEFT JOIN usuarios_administrativos u ON u.id = c.responsavel_id
    WHERE c.empresa_id=$1 AND c.ambiente='staging' AND c.contato=$2`, [EMPRESA, contatoAtual])).rows[0] ?? null;
  const mensagens = conv ? (await db().query(`SELECT direcao, estado, texto, criada_em, autor_usuario_id IS NOT NULL AS humana
    FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 ORDER BY criada_em, id`, [conv.id])).rows : [];
  const totais = (await db().query(`SELECT count(*)::int AS chamadas, coalesce(sum(tokens_entrada),0)::int AS entrada, coalesce(sum(tokens_saida),0)::int AS saida,
    coalesce(sum(custo_estimado_micros),0)::bigint AS micros, count(*) FILTER (WHERE NOT sucesso)::int AS falhas
    FROM ia_uso_modelo WHERE empresa_id=$1`, [EMPRESA])).rows[0];
  const tx = { query: (sql, args) => db().query(sql, args) };
  const cfg = await configuracao(tx, EMPRESA);
  // Situação de cada contato sintético: a faixa sugere um contato livre (sem conversa ou com a IA), nunca um fixo.
  const situacoes = new Map((await db().query(`SELECT contato, estado, nao_contatar FROM whatsapp_atendimento_conversas
    WHERE empresa_id=$1 AND ambiente='staging' AND contato = ANY($2::text[])`, [EMPRESA, CONTATOS])).rows.map((r) => [r.contato, r]));
  return {
    contatos: CONTATOS.map((c) => { const s = situacoes.get(c); return { id: c, final: c.slice(-4), atual: c === contatoAtual, estado: s?.estado ?? null, bloqueado: !!s?.nao_contatar, livre: !s || (s.estado === 'IA' && !s.nao_contatar) }; }),
    celular: celular.get(contatoAtual), conversa: conv, mensagens, linha: linha.slice(-120).reverse(),
    consumo: { ...totais, custoUsd: Number(totais.micros) / 1e6 }, orcamento: estadoIaAtendimento(), ia: configuracaoIaVisivel(),
    controles: { pausado, falhaModelo, orcamentoEsgotado, limite: cfg?.limites?.respostasPor24h ?? null, automacaoEmpresa: !!cfg?.ativo },
    textos: { faq: 'demonstração (marcadas, não aprovadas)', fixos: 'atuais do código (propostas de revisão aguardam aprovação)' },
    tela: `${ORIGEM_ADMIN}/admin/atendimento`,
  };
}

// ---------- Servidor da interface (127.0.0.1) ----------
// Lida a cada pedido (arquivo local fixo): ajustes de interface valem sem reiniciar o simulador nem pedir a chave de novo.
const PAGINA = path.join(raiz, 'scripts/demo-atendimento/simulador.html');
async function corpo(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 8192) throw new Error('corpo grande'); } return s ? JSON.parse(s) : {}; }
const servidor = http.createServer(async (req, res) => {
  const responder = (st, dados) => { res.writeHead(st, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(dados)); };
  try {
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(readFileSync(PAGINA, 'utf8')); }
    if (req.method === 'GET' && req.url === '/api/estado') return responder(200, await estadoAtual());
    if (req.method !== 'POST' || req.headers.origin && req.headers.origin !== `http://127.0.0.1:${PORTA_UI}`) return responder(405, { erro: 'não permitido' });
    const b = await corpo(req);
    if (req.url === '/api/enviar') {
      const texto = String(b.texto ?? '').slice(0, 4000);
      if (!texto.trim() && !b.midia) return responder(400, { erro: 'mensagem vazia' });
      await clienteEnvia(contatoAtual, texto, !!b.midia); return responder(200, { ok: true });
    }
    if (req.url === '/api/contato') { if (CONTATOS.includes(b.contato)) contatoAtual = b.contato; return responder(200, { ok: true }); }
    if (req.url === '/api/pausar') { pausado = !!b.ligado; registrar('controle', { acao: pausado ? 'worker pausado' : 'worker retomado' }); return responder(200, { ok: true }); }
    if (req.url === '/api/falha-modelo') {
      falhaModelo = !!b.ligado;
      // Falha REAL do provedor: o roteador chama um modelo que não existe (o preço existe para o orçamento deixar chamar).
      process.env.AI_OPENAI_MODEL_ECONOMY = falhaModelo ? MODELO_INEXISTENTE : modeloOriginal;
      registrar('controle', { acao: falhaModelo ? `falha do modelo LIGADA (modelo ${MODELO_INEXISTENTE})` : 'falha do modelo desligada' });
      return responder(200, { ok: true });
    }
    if (req.url === '/api/orcamento-esgotado') {
      orcamentoEsgotado = !!b.ligado;
      // Recusa REAL do orçamento: teto de 1 token por dia para a empresa (a reserva é recusada antes da chamada).
      process.env.AI_BUDGET_JSON = orcamentoEsgotado ? JSON.stringify({ moeda: 'USD', porEmpresa: { tokensDiario: 1 } }) : orcamentoOriginal;
      registrar('controle', { acao: orcamentoEsgotado ? 'orçamento esgotado LIGADO (teto de 1 token/dia)' : 'orçamento restaurado' });
      return responder(200, { ok: true });
    }
    return responder(404, { erro: 'rota desconhecida' });
  } catch (erro) { registrar('erro', { etapa: 'interface', codigo: codigoSeguro(erro) }); return responder(500, { erro: 'falha interna (veja a linha do tempo)' }); }
});
servidor.listen(PORTA_UI, '127.0.0.1', () => {
  console.log(`Simulador do cliente: http://127.0.0.1:${PORTA_UI}`);
  console.log(`Tela de Atendimento (atendente): ${ORIGEM_ADMIN}/admin/atendimento`);
  console.log('Transporte WhatsApp SIMULADO; IA, fila, worker, recepção e banco descartável REAIS. Ctrl+C encerra.');
});
