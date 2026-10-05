// Avaliação do Wall-e (v2) num corpus HOLDOUT, com o caminho real da conversa simulado sem banco (simulacao.mjs):
// recepção (PARAR bloqueia), worker (só responde com a conversa liberada) e Wall-e. Mede SEPARADAMENTE acertos
// comerciais, falhas críticas por categoria, encaminhamentos desnecessários, custo e latência (metricas.mjs).
// Fontes oficiais SINTÉTICAS em memória (fixture.mjs). Nada é gravado fora de scripts/walle-avaliacao/resultados/v2/;
// os resultados originais (resultados/resultado-*.json) não são tocados.
//
//   regras          entendimento pelas regras locais; toda chamada de rede é recusada (guarda-rede.mjs).
//   ia              entendimento pelo roteador real (INTERPRETAR_CONVERSA, ECONOMY, gpt-6-luna) com o modelo, os preços e o
//                   teto JÁ AUTORIZADOS (IA_AUTORIZADA; --teto-usd/--teto-tokens só reduzem) e registro de uso em memória;
//                   rede só https://api.openai.com/v1/. Só por comparar-ia.ps1/avaliar-ia.ps1 (chave em prompt oculto).
//   ia --simular    o mesmo caminho com um provedor FALSO local (sem rede, chave fictícia): ensaio da medição.
//   --codigo <raiz> avalia o código de outro checkout (ex.: a versão "antes"); --versao dá o rótulo (antes/depois).
//
// node --experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs scripts/walle-avaliacao/avaliar.mjs regras --corpus scripts/walle-avaliacao/corpus-holdout-2-20261005.json
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { criarFetchProtegido } from './guarda-rede.mjs';
import { AGORA, CATALOGOS, CONFIG, EMPRESA, FONTES, HOJE } from './fixture.mjs';
import { calcularMetricas, markdown } from './metricas.mjs';
import { sequenciasDoCorpus, simularSequencia } from './simulacao.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raizPadrao = path.resolve(aqui, '..', '..');
const args = process.argv.slice(2);
const opcao = (nome, padrao = null) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const modo = args[0];
const simular = args.includes('--simular');
const corpusArq = path.resolve(opcao('--corpus', path.join(aqui, 'corpus-holdout-20261005.json')));
const codigo = path.resolve(opcao('--codigo', raizPadrao));
const versao = opcao('--versao', codigo === raizPadrao ? 'depois' : 'antes');
if (modo !== 'regras' && modo !== 'ia') { console.error('uso: avaliar.mjs regras|ia [--simular] [--corpus arquivo] [--codigo raiz] [--versao rótulo] [--teto-usd n] [--teto-tokens n]'); process.exit(2); }
if (simular && modo !== 'ia') { console.error('--simular só no modo ia'); process.exit(2); }
// Desde a rodada 4, o uso de IA real é contado num LIVRO ÚNICO (worktree kidmais-wall-e-r4, scripts/walle-avaliacao/
// livro-uso-ia.mjs): este avaliador da rodada 3 só tinha o diário local e não pode mais gastar em IA real.
if (modo === 'ia' && !simular) { console.error('Recusado: IA real só pelo avaliador da rodada 4 (kidmais-wall-e-r4/scripts/walle-avaliacao/comparar-ia.ps1), que soma tudo no livro único de uso. Nenhuma chamada foi feita.'); process.exit(2); }
if (!/^[a-z0-9-]{1,20}$/.test(versao)) { console.error('--versao inválida'); process.exit(2); }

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
const diaOperacao = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(d);
/**
 * Uso de modelo já registrado HOJE pelas avaliações em IA real (resultado original v1 e rodadas v2): o teto autorizado
 * é por dia, então cada rodada só usa o que ainda resta.
 */
/**
 * Diário de uso em IA real (resultados/uso-ia-diario.jsonl): uma linha por chamada, gravada NA HORA, então uma rodada
 * interrompida (Ctrl+C, queda) continua contando no teto do dia. Só tokens e custo; nada de prompt, resposta ou chave.
 */
const DIARIO = path.join(aqui, 'resultados', 'uso-ia-diario.jsonl');
function diario(linha) { appendFileSync(DIARIO, JSON.stringify({ em: new Date().toISOString(), dia: diaOperacao(new Date()), ...linha }) + '\n'); }
function usoDeHoje() {
  const hoje = diaOperacao(new Date());
  let tokens = 0, usd = 0;
  const noDiario = new Set();
  const semFim = new Set();
  if (existsSync(DIARIO)) for (const l of readFileSync(DIARIO, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x))) {
    if (l.dia !== hoje) continue;
    if (l.execucao) noDiario.add(l.execucao);
    if (l.evento === 'uso' || l.evento === 'interrompida-estimada') { tokens += l.tokens; usd += l.usd; }
    if (l.evento === 'inicio') semFim.add(l.execucao);
    if (l.evento === 'fim') semFim.delete(l.execucao);
  }
  // Rodada iniciada e não terminada: margem de uma chamada em voo (cobrada e ainda não registrada).
  tokens += semFim.size * 1500; usd += semFim.size * 0.0003;
  // Resultados anteriores ao diário (sem "execucao" registrada nele) contam pelo que gravaram.
  const v1 = path.join(aqui, 'resultados', 'resultado-ia.json');
  if (existsSync(v1) && diaOperacao(statSync(v1).mtime) === hoje) {
    const r = JSON.parse(readFileSync(v1, 'utf8')).resumo.modelo;
    tokens += r.tokens.entrada + r.tokens.saida; usd += r.custoUSD;
  }
  for (const pastaR of ['v2', 'v3'].map((v) => path.join(aqui, 'resultados', v))) for (const nome of existsSync(pastaR) ? readdirSync(pastaR).filter((n) => /-ia\.json$/.test(n)) : []) {
    const r = JSON.parse(readFileSync(path.join(pastaR, nome), 'utf8'));
    if (r.execucao && noDiario.has(r.execucao)) continue;
    if (r.modo === 'ia' && r.metricas?.modelo && diaOperacao(new Date(r.executadoEm)) === hoje) { tokens += r.metricas.modelo.tokensEntrada + r.metricas.modelo.tokensSaida; usd += r.metricas.modelo.custoUSD; }
  }
  return { tokens, usd };
}
/** Teto desta execução: o autorizado menos o já usado hoje (e menos ainda, se pedido); nunca aumentado. */
function orcamentoDaExecucao(mensagens) {
  const b = JSON.parse(IA_AUTORIZADA.AI_BUDGET_JSON);
  const usado = simular ? { tokens: 0, usd: 0 } : usoDeHoje();
  const usd = +Math.min(b.porEmpresa.custoDiario - usado.usd, Number(opcao('--teto-usd', b.porEmpresa.custoDiario))).toFixed(6);
  const tokens = Math.floor(Math.min(b.porEmpresa.tokensDiario - usado.tokens, Number(opcao('--teto-tokens', b.porEmpresa.tokensDiario))));
  // Medido: ~900–1.050 tokens por mensagem; as chamadas são em sequência (uma reserva aberta por vez, ~1.500). Conta
  // conservadora: 1.200 por mensagem + 2.000 de folga. Rodada que não cabe inteira nem começa (sem medição pela metade).
  if (!(usd > 0) || tokens < mensagens * 1200 + 2000) { console.error(`Recusado: o teto de hoje não comporta esta rodada (usado hoje: ${usado.tokens} tokens, US$ ${usado.usd.toFixed(5)}; restam ${Math.max(0, tokens)} tokens para ${mensagens} mensagens).`); process.exit(3); }
  console.error(`Teto desta rodada: ${tokens} tokens e US$ ${usd} (usado hoje antes dela: ${usado.tokens} tokens, US$ ${usado.usd.toFixed(5)}).`);
  return JSON.stringify({ moeda: 'USD', porEmpresa: { tokensDiario: tokens, custoDiario: usd, tokensMensal: tokens, custoMensal: usd }, porCapacidade: { whatsapp_atendimento: { tokensDiario: tokens, custoDiario: usd } } });
}

// ---------------------------------------------------------------- rede: guarda antes de importar qualquer módulo
const avisosRede = [];
let m = null;
const provedorFalso = async (_alvo, opcoes) => {
  // Provedor FALSO (só --simular): devolve o entendimento das regras no formato do modelo, com uso estimado pelo tamanho.
  const corpo = JSON.parse(opcoes.body);
  const e = m.entenderPorRegras(corpo.messages.at(-1).content, CATALOGOS, {});
  const conteudo = JSON.stringify({ intencoes: e.intencoes.map((i) => ({ tipo: i.tipo, trecho: i.trecho, perguntaId: i.perguntaId ?? null, tema: i.tema ?? null })), data: e.entidades.data, turno: e.entidades.turno, convidados: e.entidades.convidados, pacotes: e.entidades.pacotes, unidade: e.entidades.unidade, tema: e.entidades.tema, reenviar: e.reenviar, alergia: e.alergia });
  const usage = { prompt_tokens: Math.ceil(opcoes.body.length / 3.6), completion_tokens: Math.ceil(conteudo.length / 3.6), prompt_tokens_details: { cached_tokens: 0 } };
  return new Response(JSON.stringify({ id: 'simulado', model: corpo.model, choices: [{ message: { role: 'assistant', content: conteudo } }], usage }), { status: 200, headers: { 'content-type': 'application/json' } });
};
globalThis.fetch = criarFetchProtegido(modo === 'ia' ? 'ia' : 'regras', simular ? provedorFalso : globalThis.fetch, (a) => avisosRede.push(a));

// ---------------------------------------------------------------- código avaliado (deste checkout ou de --codigo)
const imp = (rel) => import(pathToFileURL(path.join(codigo, rel)).href);
const [ent, res, core, ctx, worker, jev, orc, modelo] = await Promise.all([
  imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'),
  imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('lib/inteligencia/jev/motor.ts'),
  imp('lib/inteligencia/modelos/orcamento.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts'),
]);
m = {
  entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais ?? null,
  resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida,
  sinaisJev: modelo.sinaisJev, triagemMensagem: jev.triagemMensagem,
};

// ---------------------------------------------------------------- execução
const corpus = JSON.parse(readFileSync(corpusArq, 'utf8'));
// Rótulos revisados pelas fontes disponíveis (o corpus original não muda; --sem-revisao usa só os originais).
const arqRotulos = path.join(aqui, 'rotulos-revisados.json');
const rotulos = args.includes('--sem-revisao') || !existsSync(arqRotulos) ? {} : JSON.parse(readFileSync(arqRotulos, 'utf8'))[path.basename(corpusArq)] ?? {};
const registro = orc.criarRegistroUsoEmMemoria();
const execucao = `${versao}-${path.basename(corpusArq, '.json')}-${Date.now().toString(36)}`;
const real = modo === 'ia' && !simular;
let entender = (texto, contexto) => m.entenderPorRegras(texto, CATALOGOS, contexto);
if (modo === 'ia') {
  const chave = simular ? 'sk-simulado-sem-rede-0000000000000000' : process.env.OPENAI_API_KEY;
  if (!chave || chave.length < 20) { console.error('Recusado: chave ausente (use comparar-ia.ps1 ou avaliar-ia.ps1).'); process.exit(2); }
  delete process.env.OPENAI_API_KEY; // a chave fica só no objeto entregue ao roteador
  const ia = modelo.entenderPeloRoteador(registro, { ...IA_AUTORIZADA, AI_BUDGET_JSON: orcamentoDaExecucao(corpus.itens.length), OPENAI_API_KEY: chave });
  if (real) {
    // Cada uso fechado pelo roteador vai ao diário na hora (tokens desconhecidos contam pelo máximo de uma chamada).
    for (const metodo of ['reconciliar', 'liberar', 'registrar']) {
      const original = registro[metodo].bind(registro);
      registro[metodo] = async (...a) => {
        const resultado = await original(...a);
        const uso = a.at(-1);
        diario({ evento: 'uso', execucao, tokens: uso.tokensEntrada === null || uso.tokensSaida === null ? 1500 : uso.tokensEntrada + uso.tokensSaida, usd: uso.custoEstimadoMicros === null ? 0.0003 : uso.custoEstimadoMicros / 1e6 });
        return resultado;
      };
    }
    diario({ evento: 'inicio', execucao, versao, corpus: path.basename(corpusArq), tokens: 0, usd: 0 });
  }
  entender = async (texto, contexto) => m.revalidarEntendimento(await ia(EMPRESA, texto, contexto, CATALOGOS), texto, CATALOGOS, contexto);
}
const linhas = [];
let feitas = 0;
for (const seq of sequenciasDoCorpus(corpus.itens)) {
  linhas.push(...await simularSequencia(m, seq, { catalogos: CATALOGOS, config: CONFIG, fontes: FONTES, agora: AGORA, entender, usos: () => registro.usos, rotulos }));
  // Progresso (stderr, aparece na hora): uma rodada em IA real leva 2–3 minutos.
  const antes = feitas; feitas += seq.length;
  if (modo === 'ia' && (Math.floor(feitas / 10) > Math.floor(antes / 10) || feitas === corpus.itens.length)) process.stderr.write(`  ${feitas}/${corpus.itens.length} mensagens` + '\n');
}
const metricas = calcularMetricas(linhas);

const corpusId = (/^corpus-holdout-(\d)-/.exec(path.basename(corpusArq)) ? `holdout${/^corpus-holdout-(\d)-/.exec(path.basename(corpusArq))[1]}` : /^corpus-holdout-20261005/.test(path.basename(corpusArq)) ? 'holdout1' : path.basename(corpusArq, '.json')) + (args.includes('--sem-revisao') ? '-original' : '');
const nome = `${versao}-${corpusId}-${modo}${simular ? '-simulado' : ''}`;
// v3: régua desta rodada (PARAR misto, reserva pela coleta, rótulos revisados); v2 e os originais ficam intactos.
const pasta = path.join(aqui, 'resultados', 'v3');
mkdirSync(pasta, { recursive: true });
const cabecalho = [
  `Versão **${versao}** (código em \`${path.basename(codigo)}\`), corpus \`${path.basename(corpusArq)}\` (${linhas.length} mensagens), modo **${simular ? 'IA simulada (provedor falso local, sem rede)' : modo}**, hoje ${HOJE}.`,
  'Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.',
  `Rede: ${avisosRede.length ? JSON.stringify(avisosRede) : 'nenhuma chamada recusada'}.`,
];
writeFileSync(path.join(pasta, `${nome}.json`), JSON.stringify({ versao, codigo: path.basename(codigo), corpus: path.basename(corpusArq), modo: simular ? 'ia-simulado' : modo, executadoEm: new Date().toISOString(), execucao: real ? execucao : null, metricas, linhas }, null, 2) + '\n');
if (real) diario({ evento: 'fim', execucao, tokens: 0, usd: 0 });
const md = markdown(`Wall-e — ${nome}`, cabecalho, metricas);
writeFileSync(path.join(pasta, `${nome}.md`), md);
console.log(md);
