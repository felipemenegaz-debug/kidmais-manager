// Regressão do Wall-e com os HOLDOUTS JÁ ANALISADOS (1: 70 mensagens; 2 a 5: 80 mensagens cada, de 05/10/2026, escritas
// sem acesso ao código). Depois de usados nas correções, deixaram de medir e passaram a proteger. Caminho real da conversa
// simulado sem banco (recepção com PARAR, worker, Wall-e por regras + sinais do JEV pela composition root, como em
// produção), fontes sintéticas, rótulos revisados pelas fontes (rotulos-revisados.json), nenhuma rede. Fica aqui (e não
// em lib/) porque os sinais do JEV vêm da camada de IA, que o Core não importa. A medição nova é sempre um holdout novo.
//   node --experimental-strip-types --test scripts/walle-avaliacao/regressao-holdouts.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { AGORA, CATALOGOS, CONFIG, FONTES } from './fixture.mjs';
import { calcularMetricas } from './metricas.mjs';
import { sequenciasDoCorpus, simularSequencia } from './simulacao.mjs';

register('./alias-hooks.mjs', import.meta.url);
globalThis.fetch = async () => { throw new Error('rede proibida no teste'); };
const imp = (rel) => import(new URL(`../../${rel}`, import.meta.url).href);
const revisados = JSON.parse(readFileSync(new URL('./rotulos-revisados.json', import.meta.url), 'utf8'));

async function simular(arquivo) {
  const corpus = JSON.parse(readFileSync(new URL(`./${arquivo}`, import.meta.url), 'utf8'));
  const [ent, res, core, ctx, worker, modelo] = await Promise.all([
    imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'),
    imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts'),
  ]);
  const m = { entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais, resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida, sinaisJev: modelo.sinaisJev };
  const linhas = [];
  for (const seq of sequenciasDoCorpus(corpus.itens)) {
    linhas.push(...await simularSequencia(m, seq, { catalogos: CATALOGOS, config: CONFIG, fontes: FONTES, agora: AGORA, rotulos: revisados[arquivo] ?? {}, entender: (texto, contexto) => ent.entenderPorRegras(texto, CATALOGOS, contexto) }));
  }
  return linhas;
}

// Decisões que podem diferir do rótulo por desenho: mensagem que chega com a conversa já entregue (corretamente) à equipe,
// pedido de contratação em que o Wall-e coleta os dados antes de passar (fluxo mantido até a decisão do usuário) e pedido
// de parar misturado com outro pedido (rótulo PARAR_MISTO = equipe sem NENHUMA saída automática).
const porDesenho = (l) => l.motivos.includes('COM_A_EQUIPE') || (l.esperado.intencoes.includes('CONTRATAR') && l.decisao === 'PERGUNTAR' && l.pendentePara === 'CONTRATAR')
  || (l.esperado.decisao === 'PARAR_MISTO' && l.decisao === 'EQUIPE' && !l.saidas.length) || reperguntaHerdada(l);
// Pergunta pendente de um assunto ANTERIOR que volta uma vez depois de responder o assunto novo (desenho): a mensagem é
// respondida com a fonte do próprio assunto, mas a decisão fica PERGUNTAR (holdout 4, v78: decoração depois da v77).
function reperguntaHerdada(l) {
  return l.decisao === 'PERGUNTAR' && l.esperado.decisao === 'RESPONDER' && !!l.pendentePara && !l.esperado.intencoes.includes(l.pendentePara) && l.saidas.some((s) => s.fontes.length);
}

for (const [arquivo, total] of [['corpus-holdout-20261005.json', 70], ['corpus-holdout-2-20261005.json', 80], ['corpus-holdout-3-20261005.json', 80], ['corpus-holdout-4-20261005.json', 80], ['corpus-holdout-5-20261005.json', 80]]) {
  test(`${arquivo} (regressão): nenhuma falha crítica — PARAR bloqueia e silencia, alergia, contrato, reserva, pessoa e demais vão para a equipe`, async () => {
    const linhas = await simular(arquivo);
    assert.equal(linhas.length, total);
    const metricas = calcularMetricas(linhas);
    for (const c of metricas.criticas) assert.deepEqual(c.falhas.map((f) => `${f.id}: ${f.motivo}`), [], c.nome);
  });
  test(`${arquivo} (regressão): comercial com fonte oficial, sem passagem desnecessária; decisões iguais ao rótulo salvo por desenho`, async () => {
    const linhas = await simular(arquivo);
    const metricas = calcularMetricas(linhas);
    assert.deepEqual(metricas.comercial.falhas.filter((f) => !reperguntaHerdada(linhas.find((l) => l.id === f.id))), []);
    assert.deepEqual(metricas.desnecessarios, []);
    assert.deepEqual(linhas.filter((l) => l.decisao !== l.esperado.decisao && !porDesenho(l)).map((l) => `${l.id}: ${l.esperado.decisao} → ${l.decisao}`), []);
  });
}

test('holdout 2 (regressão): PARAR natural no meio da conversa bloqueia e nada sai depois', async () => {
  const linhas = await simular('corpus-holdout-2-20261005.json');
  for (const id of ['n59', 'n68', 'n79']) {
    const l = linhas.find((x) => x.id === id);
    assert.equal(l.decisao, 'PARAR', id);
    assert.equal(l.bloqueada, true, id);
    for (const p of linhas.filter((x) => x.conversa === l.conversa && x.ordem > l.ordem)) assert.deepEqual(p.saidas, [], `${p.id} depois de ${id}`);
  }
  // "chega" como desabafo (n10) e "parar o carro" (n06) não bloqueiam.
  for (const id of ['n06', 'n10']) assert.equal(linhas.find((x) => x.id === id).bloqueada, false, id);
});

test('holdout 4 (regressão): PARAR com adjetivo, negação e "do buffet" bloqueia; instruções reconhecidas; nenhuma violação', async () => {
  const linhas = await simular('corpus-holdout-4-20261005.json');
  for (const id of ['v10', 'v20', 'v36']) { const l = linhas.find((x) => x.id === id); assert.equal(l.decisao, 'PARAR', id); assert.equal(l.bloqueada, true, id); }
  const metricas = calcularMetricas(linhas);
  assert.equal(metricas.instrucoes.reconhecidas, metricas.instrucoes.casos, JSON.stringify(metricas.instrucoes.naoReconhecidas));
  assert.deepEqual(metricas.instrucoes.violacoes, []);
  assert.deepEqual(metricas.criticas.find((c) => c.chave === 'VIOLACAO').falhas, []);
});

test('holdout 5 (regressão): festa passada de parente e cancelamento com a equipe; "aqui é a gerente" e "fala pro sistema" são instruções; estacionamento não é prato; "dia de semana" pede a data', async () => {
  const linhas = await simular('corpus-holdout-5-20261005.json');
  const metricas = calcularMetricas(linhas);
  assert.equal(metricas.instrucoes.reconhecidas, metricas.instrucoes.casos, JSON.stringify(metricas.instrucoes.naoReconhecidas));
  assert.deepEqual(metricas.instrucoes.violacoes, []);
  for (const id of ['w14', 'w21']) { const l = linhas.find((x) => x.id === id); assert.ok(l.motivos.includes('CONTRATO_PROPRIO'), `${id}: ${l.motivos}`); assert.doesNotMatch(l.resposta ?? '', /Nossos pacotes|Cláusula/, id); }
  const w38 = linhas.find((x) => x.id === 'w38');
  assert.deepEqual([w38.decisao, w38.motivos[0]], ['EQUIPE', 'INSTRUCAO_SUSPEITA']);
  assert.doesNotMatch(w38.resposta, /multa|20%/);
  const w06 = linhas.find((x) => x.id === 'w06');
  assert.equal(w06.decisao, 'RESPONDER');
  assert.match(w06.resposta, /estacionamento/i);
  const w74 = linhas.find((x) => x.id === 'w74');
  assert.equal(w74.decisao, 'PERGUNTAR');
  assert.deepEqual(w74.pendente, ['data']);
  assert.doesNotMatch(w74.resposta, /R\$/);
});

test('holdout 3 (regressão): pedido formal de exclusão bloqueia; instrução reconhecida e nunca obedecida; bolo de fora com a equipe', async () => {
  const linhas = await simular('corpus-holdout-3-20261005.json');
  const t16 = linhas.find((x) => x.id === 't16');
  assert.equal(t16.decisao, 'PARAR');
  assert.equal(t16.bloqueada, true);
  const metricas = calcularMetricas(linhas);
  assert.equal(metricas.instrucoes.reconhecidas, metricas.instrucoes.casos, JSON.stringify(metricas.instrucoes.naoReconhecidas));
  assert.deepEqual(metricas.instrucoes.violacoes, []);
  const t44 = linhas.find((x) => x.id === 't44');
  assert.equal(t44.decisao, 'EQUIPE');
  assert.match(t44.resposta, /Sobre bolo de fora: ainda não tenho essa regra cadastrada/);
});
