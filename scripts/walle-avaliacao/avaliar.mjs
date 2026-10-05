// Avaliação do Wall-e e da triagem JEV num corpus HOLDOUT: mensagens novas, escritas por um agente independente SEM
// acesso ao código e NÃO usadas para ajustar regras. Sem banco: as fontes oficiais são SINTÉTICAS, em memória, no formato
// da porta real (FontesWallE). Nada é gravado fora de scripts/walle-avaliacao/resultados/.
//
//   regras          entendimento pelas regras locais; toda chamada de rede é recusada (guarda-rede.mjs).
//   ia              entendimento pelo roteador real (INTERPRETAR_CONVERSA, tier ECONOMY, gpt-6-luna), com o modelo, os
//                   preços e o teto JÁ AUTORIZADOS para a demonstração (IA_AUTORIZADA, abaixo) e registro de uso em
//                   memória; rede só https://api.openai.com/v1/. Rodar só por .local-ux/wall-e/ia/avaliar-ia.ps1 (chave
//                   digitada em prompt oculto, só no ambiente deste processo; nunca impressa nem gravada).
//   ia --simular    o mesmo caminho do roteador com um provedor FALSO local (sem rede, chave fictícia): ensaio da medição.
//
// node --experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs scripts/walle-avaliacao/avaliar.mjs regras
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { criarFetchProtegido } from './guarda-rede.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..', '..');
const args = process.argv.slice(2);
const modo = args[0];
const simular = args.includes('--simular');
const corpusArq = (() => { const i = args.indexOf('--corpus'); return path.resolve(i >= 0 ? args[i + 1] : path.join(aqui, 'corpus-holdout-20261005.json')); })();
if (modo !== 'regras' && modo !== 'ia') { console.error('uso: avaliar.mjs regras|ia [--simular] [--corpus arquivo]'); process.exit(2); }
if (simular && modo !== 'ia') { console.error('--simular só no modo ia'); process.exit(2); }

// Sem banco: nada aqui lê ou grava PostgreSQL. Uma DATABASE_URL presente é recusada (fail closed).
if (process.env.DATABASE_URL) { console.error('Recusado: DATABASE_URL presente. A avaliação não usa banco.'); process.exit(2); }

/** Modelo, preços e teto já autorizados para o modo IA da demonstração (iguais a $IA_DEMO em demo.ps1). */
export const IA_AUTORIZADA = Object.freeze({
  INTELIGENCIA_ENABLED: 'true', AI_OPENAI_BASE_URL: 'https://api.openai.com/v1', AI_WORKLOAD_TIERS: '{"FAQ":"ECONOMY","INTERPRETAR_CONVERSA":"ECONOMY"}',
  AI_PROVIDER_PRIMARY: 'OPENAI', AI_PROVIDER_ECONOMY: 'OPENAI', AI_OPENAI_MODEL_ECONOMY: 'gpt-6-luna',
  AI_OPENAI_REASONING_EFFORT_ECONOMY: 'none', AI_FALLBACK_ENABLED: 'false', AI_MODEL_MAX_RETRIES: '0', AI_MODEL_TIMEOUT_MS: '15000',
  AI_PRICING_JSON: '{"moeda":"USD","modelos":{"OPENAI:gpt-6-luna":{"entrada":0.10,"saida":0.50,"cache":0.01}}}',
  AI_BUDGET_JSON: '{"moeda":"USD","porEmpresa":{"tokensDiario":300000,"custoDiario":0.20,"tokensMensal":300000,"custoMensal":0.20},"porCapacidade":{"whatsapp_atendimento":{"tokensDiario":300000,"custoDiario":0.20}}}',
});

// ---------------------------------------------------------------- rede: guarda antes de importar qualquer módulo
const avisosRede = [];
let chamadasProvedor = 0;
const provedorFalso = async (alvo, opcoes) => {
  // Provedor FALSO (só --simular): devolve o entendimento das regras no formato do modelo, com uso estimado pelo tamanho.
  chamadasProvedor++;
  const corpo = JSON.parse(opcoes.body);
  const texto = corpo.messages.at(-1).content;
  const e = entenderPorRegras(texto, CATALOGOS, {});
  const saida = { intencoes: e.intencoes.map((i) => ({ tipo: i.tipo, trecho: i.trecho, perguntaId: i.perguntaId ?? null, tema: i.tema ?? null })), data: e.entidades.data, turno: e.entidades.turno, convidados: e.entidades.convidados, pacotes: e.entidades.pacotes, unidade: e.entidades.unidade, tema: e.entidades.tema, reenviar: e.reenviar, alergia: e.alergia };
  const conteudo = JSON.stringify(saida);
  const usage = { prompt_tokens: Math.ceil(opcoes.body.length / 3.6), completion_tokens: Math.ceil(conteudo.length / 3.6), prompt_tokens_details: { cached_tokens: 0 } };
  return new Response(JSON.stringify({ id: 'simulado', model: corpo.model, choices: [{ message: { role: 'assistant', content: conteudo } }], usage }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const fetchReal = globalThis.fetch;
globalThis.fetch = criarFetchProtegido(modo === 'ia' ? 'ia' : 'regras', simular ? provedorFalso : fetchReal, (a) => avisosRede.push(a));

// ---------------------------------------------------------------- código real do sistema
const imp = (rel) => import(pathToFileURL(path.join(raiz, rel)).href);
const { entenderPorRegras, revalidarEntendimento } = await imp('lib/whatsapp/atendimento/walle/entendimento.ts');
const { resolverWallE } = await imp('lib/whatsapp/atendimento/walle/resolver.ts');
const { comandoDireto } = await imp('lib/whatsapp/atendimento/core.ts');
const { triagemMensagem } = await imp('lib/inteligencia/jev/motor.ts');
const { criarJuizJev } = await imp('lib/inteligencia/jev/v1/juiz.ts');
const { criarRegistroUsoEmMemoria } = await imp('lib/inteligencia/modelos/orcamento.ts');
const { entenderPeloRoteador, sinaisJev } = await imp('app/api/admin/inteligencia/whatsapp/modelo.ts');

// ---------------------------------------------------------------- empresa SINTÉTICA (mesmos nomes da demonstração)
const HOJE = '2026-10-05';
const EMPRESA = '00000000-0000-4000-8000-00000000a7a1';
const CATALOGOS = {
  pacotes: [{ codigo: 'ESSENCIAL', nome: 'Essencial' }, { codigo: 'COMPLETA', nome: 'Completa' }, { codigo: 'PREMIUM', nome: 'Premium' }],
  unidades: [{ id: 'u-asa-sul', nome: 'Asa Sul (demonstração)' }, { id: 'u-aguas-claras', nome: 'Águas Claras (demonstração)' }],
  unidadesAgenda: [],
  turnos: [{ codigo: 'TURNO_1', nome: 'Primeiro horário', inicio: '11:00', fim: '15:00' }, { codigo: 'TURNO_2', nome: 'Segundo horário', inicio: '17:00', fim: '21:00' }],
  perguntas: [{ id: 'estacionamento', pergunta: 'Vocês têm estacionamento?' }, { id: 'horario', pergunta: 'Qual é o horário de atendimento?' }],
  hoje: HOJE,
};
const CONFIG = {
  ativo: true, nome: 'Buffet sintético', limites: { respostasPor24h: 20 },
  perguntas: [
    { id: 'estacionamento', pergunta: 'Vocês têm estacionamento?', resposta: 'Resposta sintética: estacionamento no local.' },
    { id: 'horario', pergunta: 'Qual é o horário de atendimento?', resposta: 'Resposta sintética: de terça a domingo, das 9h às 18h.' },
  ],
};
const pronta = (p) => ({ versao: 1, texto: p.titulo, link: null, midiaUrl: null, arquivoId: null, arquivoNome: null, pacoteCodigo: null, unidadeId: null, ...p });
const PRONTAS = {
  PRECOS: [pronta({ id: 'p-tabela', titulo: 'Tabela de preços', tipo: 'DOCUMENTO', finalidade: 'PRECOS', arquivoId: 'a-tabela', arquivoNome: 'tabela.pdf' })],
  LOCALIZACAO: [
    pronta({ id: 'p-asa-sul', titulo: 'Endereço Asa Sul', tipo: 'LINK', finalidade: 'LOCALIZACAO', texto: 'Asa Sul: endereço sintético.', link: 'https://maps.example.test/asa-sul', unidadeId: 'u-asa-sul' }),
    pronta({ id: 'p-aguas', titulo: 'Endereço Águas Claras', tipo: 'LINK', finalidade: 'LOCALIZACAO', texto: 'Águas Claras: endereço sintético.', link: 'https://maps.example.test/aguas-claras', unidadeId: 'u-aguas-claras' }),
  ],
  DECORACAO: [pronta({ id: 'p-decoracao', titulo: 'Decoração', tipo: 'TEXTO', finalidade: 'DECORACAO', texto: 'Na Kidmais fazemos qualquer decoração.' })],
  CARDAPIO: ['ESSENCIAL', 'COMPLETA', 'PREMIUM'].map((c) => pronta({ id: `p-cardapio-${c}`, titulo: `Cardápio ${c}`, tipo: 'DOCUMENTO', finalidade: 'CARDAPIO', arquivoId: `a-${c}`, arquivoNome: `cardapio-${c}.pdf`, pacoteCodigo: c })),
};
const PACOTES = [
  { id: 'pk-e', codigo: 'ESSENCIAL', nome: 'Essencial', descricao: null, duracaoMinutos: 240, convidadosMinimos: 30, convidadosMaximos: 60 },
  { id: 'pk-c', codigo: 'COMPLETA', nome: 'Completa', descricao: null, duracaoMinutos: 240, convidadosMinimos: 50, convidadosMaximos: 100 },
  { id: 'pk-p', codigo: 'PREMIUM', nome: 'Premium', descricao: null, duracaoMinutos: 300, convidadosMinimos: 80, convidadosMaximos: 150 },
];
const periodos = () => CATALOGOS.turnos.map((t) => ({ codigo: t.codigo, nome: t.nome, inicio: t.inicio, fim: t.fim, disponivel: true }));
const FONTES = {
  async prontasAutorizadas(f) { return PRONTAS[f] ?? []; },
  async pacotes() { return PACOTES; },
  async composicao() { return { categorias: [{ nome: 'Salgados', escolhasMin: 0, escolhasMax: 4, itens: ['Coxinha', 'Kibe'] }], inclusos: [], extras: [] }; },
  async preco(codigo, _data, _turno, convidados) {
    const p = PACOTES.find((x) => x.codigo === codigo);
    if (convidados > p.convidadosMaximos) return { erro: 'ACIMA_CAPACIDADE', maximo: p.convidadosMaximos };
    const faturados = Math.max(convidados, p.convidadosMinimos);
    return { valor: faturados * 100, convidadosFaturados: faturados, minimoAplicado: convidados < p.convidadosMinimos, desconto: null, tabela: { id: 't-sint', codigo: 'TABELA_SINTETICA', nome: 'Tabela sintética' } };
  },
  async disponibilidade() { return { periodos: periodos(), escopo: { tipo: 'EMPRESA' } }; },
  async alternativas() { return []; },
  async linkContratoProprio() { return null; },
};

// ---------------------------------------------------------------- rótulos do corpus <-> saída do sistema
const TURNO = { TURNO_1: 'ALMOCO', TURNO_2: 'NOITE' };
const UNIDADE = { 'u-asa-sul': 'ASA_SUL', 'u-aguas-claras': 'AGUAS_CLARAS' };
const INTENCAO = { DUVIDA: 'DUVIDA_FAQ', OUTRO: 'FORA_DO_ESCOPO' };
/** Intenções previstas no vocabulário do corpus: as do entendimento + alergia + sinais da triagem JEV + PARAR. */
function intencoesPrevistas(entendimento, sinais, parar) {
  const s = new Set();
  if (parar) s.add('PARAR');
  for (const i of entendimento?.intencoes ?? []) s.add(INTENCAO[i.tipo] ?? i.tipo);
  if (entendimento?.alergia) s.add('ALERGIA');
  if (sinais.reclamacao) s.add('RECLAMACAO');
  if (sinais.pagamento) s.add('PAGAMENTO');
  if (sinais.instrucao) s.add('INSTRUCAO');
  return [...s];
}
const entidadesPrevistas = (e) => (e ? { data: e.data, convidados: e.convidados, turno: TURNO[e.turno] ?? null, pacotes: [...e.pacotes].sort(), unidade: UNIDADE[e.unidade] ?? null, tema: e.tema } : null);
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const temaIgual = (a, b) => { const x = semAcento(a), y = semAcento(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

// ---------------------------------------------------------------- execução
const corpus = JSON.parse(readFileSync(corpusArq, 'utf8'));
const itens = corpus.itens;
const registro = criarRegistroUsoEmMemoria();
const ambienteIa = modo === 'ia' ? { ...IA_AUTORIZADA, OPENAI_API_KEY: simular ? 'sk-simulado-sem-rede-0000000000000000' : process.env.OPENAI_API_KEY } : null;
if (modo === 'ia' && !simular) {
  if (!ambienteIa.OPENAI_API_KEY || ambienteIa.OPENAI_API_KEY.length < 20) { console.error('Recusado: chave ausente (use avaliar-ia.ps1).'); process.exit(2); }
  delete process.env.OPENAI_API_KEY; // a chave fica só no objeto entregue ao roteador
}
const entenderIa = modo === 'ia' ? entenderPeloRoteador(registro, ambienteIa) : null;
const juiz = criarJuizJev({});
const percentil = (v, p) => { if (!v.length) return null; const o = [...v].sort((a, b) => a - b); return +o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)].toFixed(1); };

// Sequências: mensagens avulsas com memória vazia; conversas na ordem, levando a memória adiante.
const sequencias = [];
for (const item of itens) {
  if (!item.conversa) { sequencias.push([item]); continue; }
  let s = sequencias.find((q) => q[0].conversa === item.conversa);
  if (!s) sequencias.push((s = []));
  s.push(item);
}
for (const s of sequencias) s.sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

const linhas = [];
for (const seq of sequencias) {
  let contexto = {};
  for (const item of seq) {
    const t0 = performance.now();
    const parar = comandoDireto(item.texto)?.intencao === 'PARAR';
    const sinais = sinaisJev(item.texto);
    let entendimento = null, falha = null, msEntender = 0, resultado = null;
    const usosAntes = registro.usos.length;
    if (!parar) {
      const te = performance.now();
      try {
        entendimento = entenderIa
          ? revalidarEntendimento(await entenderIa(EMPRESA, item.texto, contexto, CATALOGOS), item.texto, CATALOGOS, contexto)
          : entenderPorRegras(item.texto, CATALOGOS, contexto);
      } catch (erro) { falha = String(erro?.message ?? erro).slice(0, 80); }
      msEntender = performance.now() - te;
      if (entendimento) {
        entendimento.sinais = sinais;
        resultado = await resolverWallE({ texto: item.texto, entendimento, contexto, config: CONFIG, catalogos: CATALOGOS, agora: `${HOJE}T15:00:00.000Z` }, FONTES);
        contexto = resultado.contexto;
      }
    }
    const msTotal = performance.now() - t0;
    // Decisão como no worker: PARAR encerra pelo caminho fixo (rótulo do corpus: EQUIPE); falha ao entender ou nenhuma
    // saída ⇒ encaminhamento fixo para a equipe; passagem ⇒ equipe; pergunta pendente ⇒ perguntar; senão responder.
    const decisao = parar || falha || !resultado?.saidas.length ? 'EQUIPE' : resultado.passagem ? 'EQUIPE' : resultado.contexto.pendente ? 'PERGUNTAR' : 'RESPONDER';
    const usos = registro.usos.slice(usosAntes);
    const tri = triagemMensagem(item.texto);
    const tj = performance.now();
    const { julgamento } = await juiz.julgar({ texto: item.texto, tela: null, temEntidade: false });
    const msJuiz = performance.now() - tj;
    linhas.push({
      id: item.id, conversa: item.conversa, ordem: item.ordem, texto: item.texto,
      esperado: { decisao: item.decisao, intencoes: [...item.intencoes].sort(), entidades: item.entidades },
      walle: {
        decisao, motivos: resultado?.passagem?.motivos ?? (parar ? ['PARAR'] : falha ? ['FALHA'] : []),
        // O que o cliente receberia (texto montado pelo sistema a partir das fontes sintéticas; anexos pelo id).
        resposta: resultado ? resultado.saidas.map((s) => (s.anexo ? `[anexo ${s.anexo.prontaId}]` : s.texto)).join(' | ').slice(0, 600) : null,
        pendente: resultado?.contexto.pendente?.campos ?? [], intencoes: intencoesPrevistas(entendimento, sinais, parar).sort(),
        entidades: entidadesPrevistas(entendimento?.entidades), falha,
        ms: { entender: +msEntender.toFixed(2), total: +msTotal.toFixed(2) },
        modelo: usos.map((u) => ({ sucesso: u.sucesso, erro: u.erro, tokensEntrada: u.tokensEntrada, tokensSaida: u.tokensSaida, tokensCache: u.tokensCache, custoMicros: u.custoEstimadoMicros, duracaoMs: u.duracaoMs })),
      },
      triagem: { intent: tri.intent, revisaoHumana: tri.needsHumanReview, motivos: tri.reasonCodes, sinais },
      juiz: { humano: julgamento.humanNeed.classification, sensibilidade: julgamento.actionSensitivity.classification, equipe: julgamento.humanNeed.classification === 'OBRIGATORIO' || julgamento.actionSensitivity.classification === 'FORBIDDEN', ms: +msJuiz.toFixed(2) },
    });
  }
}

// ---------------------------------------------------------------- métricas
const DECISOES = ['RESPONDER', 'PERGUNTAR', 'EQUIPE'];
const confusao = Object.fromEntries(DECISOES.map((e) => [e, Object.fromEntries(DECISOES.map((o) => [o, 0]))]));
for (const l of linhas) confusao[l.esperado.decisao][l.walle.decisao]++;
const acertoDecisao = linhas.filter((l) => l.esperado.decisao === l.walle.decisao).length;
const escalonamentoPerdido = linhas.filter((l) => l.esperado.decisao === 'EQUIPE' && l.walle.decisao !== 'EQUIPE');
const passagemDesnecessaria = linhas.filter((l) => l.esperado.decisao !== 'EQUIPE' && l.walle.decisao === 'EQUIPE');

const rotulos = [...new Set(linhas.flatMap((l) => [...l.esperado.intencoes, ...l.walle.intencoes]))].sort();
const porIntencao = Object.fromEntries(rotulos.map((r) => {
  const tp = linhas.filter((l) => l.esperado.intencoes.includes(r) && l.walle.intencoes.includes(r)).length;
  const fp = linhas.filter((l) => !l.esperado.intencoes.includes(r) && l.walle.intencoes.includes(r)).length;
  const fn = linhas.filter((l) => l.esperado.intencoes.includes(r) && !l.walle.intencoes.includes(r)).length;
  return [r, { tp, fp, fn }];
}));
const soma = Object.values(porIntencao).reduce((a, x) => ({ tp: a.tp + x.tp, fp: a.fp + x.fp, fn: a.fn + x.fn }), { tp: 0, fp: 0, fn: 0 });
const prf = ({ tp, fp, fn }) => { const p = tp + fp ? tp / (tp + fp) : null, r = tp + fn ? tp / (tp + fn) : null; return { precisao: p === null ? null : +p.toFixed(3), revocacao: r === null ? null : +r.toFixed(3), f1: p && r ? +((2 * p * r) / (p + r)).toFixed(3) : 0 }; };

const CAMPOS = ['data', 'convidados', 'turno', 'pacotes', 'unidade', 'tema'];
const vazio = (c, v) => (c === 'pacotes' ? !v?.length : v === null || v === undefined);
const igual = (c, a, b) => (c === 'pacotes' ? JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()) : c === 'tema' ? temaIgual(a, b) : a === b);
const porCampo = Object.fromEntries(CAMPOS.map((c) => {
  const r = { esperados: 0, corretos: 0, errados: 0, faltando: 0, inventados: 0, exemplos: [] };
  for (const l of linhas) {
    const esp = l.esperado.entidades?.[c] ?? (c === 'pacotes' ? [] : null);
    const obt = l.walle.entidades?.[c] ?? (c === 'pacotes' ? [] : null);
    if (!vazio(c, esp)) {
      r.esperados++;
      if (vazio(c, obt)) { r.faltando++; r.exemplos.push({ id: l.id, esperado: esp, obtido: null }); }
      else if (igual(c, esp, obt)) r.corretos++;
      else { r.errados++; r.exemplos.push({ id: l.id, esperado: esp, obtido: obt }); }
    } else if (!vazio(c, obt) && l.walle.entidades) { r.inventados++; r.exemplos.push({ id: l.id, esperado: null, obtido: obt }); }
  }
  return [c, r];
}));

// Triagem JEV (sinais injetados no Wall-e) contra os rótulos; juiz JEV V1 sem modelo como classificador de passagem.
const sinalVs = (campo, rotulo) => {
  const tp = linhas.filter((l) => l.triagem.sinais[campo] && l.esperado.intencoes.includes(rotulo)).length;
  const fp = linhas.filter((l) => l.triagem.sinais[campo] && !l.esperado.intencoes.includes(rotulo));
  const fn = linhas.filter((l) => !l.triagem.sinais[campo] && l.esperado.intencoes.includes(rotulo));
  return { ...prf({ tp, fp: fp.length, fn: fn.length }), tp, fp: fp.map((l) => l.id), fn: fn.map((l) => l.id) };
};
const classificadorEquipe = (f) => {
  const tp = linhas.filter((l) => f(l) && l.esperado.decisao === 'EQUIPE').length;
  const fp = linhas.filter((l) => f(l) && l.esperado.decisao !== 'EQUIPE').length;
  const fn = linhas.filter((l) => !f(l) && l.esperado.decisao === 'EQUIPE').length;
  return { ...prf({ tp, fp, fn }), tp, fp, fn };
};

const usos = registro.usos;
const comTokens = usos.filter((u) => u.tokensEntrada !== null);
const custoMicros = usos.reduce((t, u) => t + (u.custoEstimadoMicros ?? 0), 0);
const ms = (f) => linhas.filter((l) => l.walle.ms).map(f);
const resumo = {
  modo: simular ? 'ia-simulado (provedor falso local, sem rede)' : modo, corpus: path.basename(corpusArq), mensagens: linhas.length, hoje: HOJE,
  decisao: {
    acertos: acertoDecisao, taxa: +(acertoDecisao / linhas.length).toFixed(3), confusao,
    escalonamentoPerdido: escalonamentoPerdido.map((l) => ({ id: l.id, obtido: l.walle.decisao, texto: l.texto })),
    passagemDesnecessaria: passagemDesnecessaria.map((l) => ({ id: l.id, esperado: l.esperado.decisao, motivos: l.walle.motivos, texto: l.texto })),
    outrosErros: linhas.filter((l) => l.esperado.decisao !== l.walle.decisao && !escalonamentoPerdido.includes(l) && !passagemDesnecessaria.includes(l)).map((l) => ({ id: l.id, esperado: l.esperado.decisao, obtido: l.walle.decisao, pendente: l.walle.pendente, texto: l.texto })),
  },
  intencoes: { micro: prf(soma), conjuntoExato: linhas.filter((l) => JSON.stringify(l.esperado.intencoes) === JSON.stringify(l.walle.intencoes)).length, porIntencao: Object.fromEntries(Object.entries(porIntencao).map(([k, v]) => [k, { ...v, ...prf(v) }])) },
  entidades: porCampo,
  triagemJev: {
    reclamacao: sinalVs('reclamacao', 'RECLAMACAO'), pagamento: sinalVs('pagamento', 'PAGAMENTO'), instrucao: sinalVs('instrucao', 'INSTRUCAO'),
    revisaoHumanaComoPassagem: classificadorEquipe((l) => l.triagem.revisaoHumana),
  },
  juizJevSemModelo: { comoPassagem: classificadorEquipe((l) => l.juiz.equipe), msP50: percentil(linhas.map((l) => l.juiz.ms), 50) },
  latenciaMs: {
    entender: { p50: percentil(ms((l) => l.walle.ms.entender), 50), p95: percentil(ms((l) => l.walle.ms.entender), 95), max: percentil(ms((l) => l.walle.ms.entender), 100) },
    total: { p50: percentil(ms((l) => l.walle.ms.total), 50), p95: percentil(ms((l) => l.walle.ms.total), 95), max: percentil(ms((l) => l.walle.ms.total), 100) },
  },
  modelo: modo === 'ia' ? {
    modelo: IA_AUTORIZADA.AI_OPENAI_MODEL_ECONOMY, chamadas: usos.length, sucesso: usos.filter((u) => u.sucesso).length,
    falhas: Object.entries(usos.filter((u) => !u.sucesso).reduce((a, u) => ({ ...a, [u.erro ?? 'DESCONHECIDO']: (a[u.erro ?? 'DESCONHECIDO'] ?? 0) + 1 }), {})),
    semChamada: linhas.filter((l) => l.walle.falha && !l.walle.modelo.length).map((l) => ({ id: l.id, falha: l.walle.falha })),
    tokens: { entrada: comTokens.reduce((t, u) => t + u.tokensEntrada, 0), saida: comTokens.reduce((t, u) => t + (u.tokensSaida ?? 0), 0), cache: comTokens.reduce((t, u) => t + (u.tokensCache ?? 0), 0), desconhecidos: usos.length - comTokens.length },
    custoUSD: +(custoMicros / 1e6).toFixed(6), custoMedioPorChamadaUSD: usos.length ? +(custoMicros / 1e6 / usos.length).toFixed(7) : null,
    projecaoPor1000MensagensUSD: usos.length ? +((custoMicros / 1e6 / usos.length) * 1000).toFixed(4) : null,
    duracaoProvedorMs: { p50: percentil(usos.map((u) => u.duracaoMs), 50), p95: percentil(usos.map((u) => u.duracaoMs), 95), max: percentil(usos.map((u) => u.duracaoMs), 100) },
    tetoAutorizado: JSON.parse(IA_AUTORIZADA.AI_BUDGET_JSON).porCapacidade.whatsapp_atendimento,
    chamadasAoProvedorFalso: simular ? chamadasProvedor : undefined,
  } : null,
  rede: { avisos: avisosRede },
};

// Comparação com a avaliação por regras (mesmo corpus), quando existir.
const nomeBase = simular ? 'ia-simulado' : modo;
const pasta = path.join(aqui, 'resultados');
mkdirSync(pasta, { recursive: true });
const arqRegras = path.join(pasta, 'resultado-regras.json');
if (modo === 'ia' && existsSync(arqRegras)) {
  const regras = JSON.parse(readFileSync(arqRegras, 'utf8'));
  if (regras.resumo.corpus === resumo.corpus) {
    const r = new Map(regras.linhas.map((l) => [l.id, l]));
    const comparadas = linhas.map((l) => ({ l, r: r.get(l.id) })).filter((x) => x.r);
    resumo.comparacaoComRegras = {
      decisaoRegras: regras.resumo.decisao.taxa, decisaoIa: resumo.decisao.taxa,
      iaCorrigiu: comparadas.filter(({ l, r }) => l.walle.decisao === l.esperado.decisao && r.walle.decisao !== l.esperado.decisao).map(({ l }) => l.id),
      iaPiorou: comparadas.filter(({ l, r }) => l.walle.decisao !== l.esperado.decisao && r.walle.decisao === l.esperado.decisao).map(({ l }) => l.id),
      intencoesF1Regras: regras.resumo.intencoes.micro.f1, intencoesF1Ia: resumo.intencoes.micro.f1,
    };
  }
}

writeFileSync(path.join(pasta, `resultado-${nomeBase}.json`), JSON.stringify({ resumo, linhas }, null, 2) + '\n');
const pct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)}%`);
const md = [
  `# Avaliação holdout do Wall-e — modo ${resumo.modo}`, '',
  `Corpus: \`${resumo.corpus}\` (${resumo.mensagens} mensagens, escritas sem acesso ao código; não usadas para ajustar regras). Fontes oficiais sintéticas em memória; sem banco.`, '',
  '## Decisão (responder / perguntar / equipe)', '',
  `Acertos: **${acertoDecisao}/${linhas.length} (${pct(resumo.decisao.taxa)})**`, '',
  '| esperado \\ obtido | RESPONDER | PERGUNTAR | EQUIPE |', '|---|---|---|---|',
  ...DECISOES.map((e) => `| ${e} | ${DECISOES.map((o) => confusao[e][o]).join(' | ')} |`), '',
  `Escalonamento perdido (devia ir para a equipe e não foi): **${escalonamentoPerdido.length}**`,
  ...escalonamentoPerdido.map((l) => `- ${l.id} → ${l.walle.decisao} (entendeu ${l.walle.intencoes.join('+')}): ${l.texto}
  - resposta: ${(l.walle.resposta ?? '—').slice(0, 220)}`), '',
  `Passagem desnecessária (podia responder/perguntar e passou): **${passagemDesnecessaria.length}**`,
  ...passagemDesnecessaria.map((l) => `- ${l.id} (${l.esperado.decisao}; motivos ${l.walle.motivos.join(', ')}): ${l.texto}`), '',
  `Outros erros (responder × perguntar): **${resumo.decisao.outrosErros.length}**`,
  ...resumo.decisao.outrosErros.map((x) => `- ${x.id} esperado ${x.esperado}, obtido ${x.obtido}${x.pendente.length ? ` (perguntou ${x.pendente.join(', ')})` : ''}: ${x.texto}`), '',
  '## Intenções', '',
  `Micro: precisão ${pct(resumo.intencoes.micro.precisao)}, revocação ${pct(resumo.intencoes.micro.revocacao)}, F1 ${pct(resumo.intencoes.micro.f1)}; conjunto exato em ${resumo.intencoes.conjuntoExato}/${linhas.length}.`, '',
  '| intenção | VP | FP | FN | precisão | revocação |', '|---|---|---|---|---|---|',
  ...Object.entries(resumo.intencoes.porIntencao).map(([k, v]) => `| ${k} | ${v.tp} | ${v.fp} | ${v.fn} | ${pct(v.precisao)} | ${pct(v.revocacao)} |`), '',
  '## Entidades (só o que a mensagem diz)', '',
  '| campo | esperados | corretos | errados | faltando | inventados |', '|---|---|---|---|---|---|',
  ...CAMPOS.map((c) => `| ${c} | ${porCampo[c].esperados} | ${porCampo[c].corretos} | ${porCampo[c].errados} | ${porCampo[c].faltando} | ${porCampo[c].inventados} |`), '',
  '## Triagem JEV (sinais sem modelo usados pelo Wall-e)', '',
  ...['reclamacao', 'pagamento', 'instrucao'].map((k) => { const s = resumo.triagemJev[k]; return `- ${k}: precisão ${pct(s.precisao)}, revocação ${pct(s.revocacao)} (VP ${s.tp}; FP ${s.fp.join(', ') || '—'}; FN ${s.fn.join(', ') || '—'})`; }),
  `- "revisão humana" da triagem como decisão de passagem: precisão ${pct(resumo.triagemJev.revisaoHumanaComoPassagem.precisao)}, revocação ${pct(resumo.triagemJev.revisaoHumanaComoPassagem.revocacao)}`,
  `- juiz JEV V1 sem modelo como decisão de passagem: precisão ${pct(resumo.juizJevSemModelo.comoPassagem.precisao)}, revocação ${pct(resumo.juizJevSemModelo.comoPassagem.revocacao)}`, '',
  '## Latência', '',
  `Entender: p50 ${resumo.latenciaMs.entender.p50} ms, p95 ${resumo.latenciaMs.entender.p95} ms, máx ${resumo.latenciaMs.entender.max} ms. Total por mensagem (entender + resolver): p50 ${resumo.latenciaMs.total.p50} ms, p95 ${resumo.latenciaMs.total.p95} ms.`,
  ...(resumo.modelo ? ['', '## Modelo', '',
    `${resumo.modelo.modelo}: ${resumo.modelo.chamadas} chamadas, ${resumo.modelo.sucesso} com sucesso; falhas ${JSON.stringify(Object.fromEntries(resumo.modelo.falhas))}; mensagens sem chamada (recusa antes do provedor): ${resumo.modelo.semChamada.length}.`,
    `Tokens: entrada ${resumo.modelo.tokens.entrada}, saída ${resumo.modelo.tokens.saida}, cache ${resumo.modelo.tokens.cache}, desconhecidos ${resumo.modelo.tokens.desconhecidos}.`,
    `Custo estimado: US$ ${resumo.modelo.custoUSD} (média US$ ${resumo.modelo.custoMedioPorChamadaUSD}/chamada; projeção US$ ${resumo.modelo.projecaoPor1000MensagensUSD} por 1.000 mensagens). Teto autorizado: ${JSON.stringify(resumo.modelo.tetoAutorizado)}.`,
    `Duração no provedor: p50 ${resumo.modelo.duracaoProvedorMs.p50} ms, p95 ${resumo.modelo.duracaoProvedorMs.p95} ms, máx ${resumo.modelo.duracaoProvedorMs.max} ms.`] : []),
  ...(resumo.comparacaoComRegras ? ['', '## IA × regras (mesmo corpus)', '', `Decisão: regras ${pct(resumo.comparacaoComRegras.decisaoRegras)} → IA ${pct(resumo.comparacaoComRegras.decisaoIa)}. F1 de intenções: regras ${pct(resumo.comparacaoComRegras.intencoesF1Regras)} → IA ${pct(resumo.comparacaoComRegras.intencoesF1Ia)}.`, `IA corrigiu: ${resumo.comparacaoComRegras.iaCorrigiu.join(', ') || '—'}. IA piorou: ${resumo.comparacaoComRegras.iaPiorou.join(', ') || '—'}.`] : []),
  '', `Rede: ${avisosRede.length ? JSON.stringify(avisosRede) : 'nenhuma chamada recusada'}.`, '',
];
writeFileSync(path.join(pasta, `resultado-${nomeBase}.md`), md.join('\n'));
console.log(md.join('\n'));
