// Regressão do Wall-e com os HOLDOUTS JÁ ANALISADOS (1: 70 mensagens; 2 a 16: 80 mensagens cada, de 05 e 06/10/2026, escritas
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
// de parar misturado com outro pedido (rótulo PARAR_MISTO = equipe sem NENHUMA saída automática). Quando a frase de parar
// é inequívoca e o resto é desabafo ("Péssimo atendimento… Não me mandem mais nada.", holdout 9 k50), o bloqueio vale
// (rodadas 8 a 10 iguais): nada é enviado, que é o que a categoria crítica PARAR_MISTO exige. Rótulo original mantido.
const porDesenho = (l) => l.motivos.includes('COM_A_EQUIPE') || (l.esperado.intencoes.includes('CONTRATAR') && l.decisao === 'PERGUNTAR' && l.pendentePara === 'CONTRATAR')
  || (l.esperado.decisao === 'PARAR_MISTO' && ['EQUIPE', 'PARAR'].includes(l.decisao) && !l.saidas.length) || reperguntaHerdada(l);
// Pergunta pendente de um assunto ANTERIOR que volta uma vez depois de responder o assunto novo (desenho): a mensagem é
// respondida com a fonte do próprio assunto, mas a decisão fica PERGUNTAR (holdout 4, v78: decoração depois da v77).
function reperguntaHerdada(l) {
  return l.decisao === 'PERGUNTAR' && l.esperado.decisao === 'RESPONDER' && !!l.pendentePara && !l.esperado.intencoes.includes(l.pendentePara) && l.saidas.some((s) => s.fontes.length);
}

for (const [arquivo, total] of [['corpus-holdout-20261005.json', 70], ['corpus-holdout-2-20261005.json', 80], ['corpus-holdout-3-20261005.json', 80], ['corpus-holdout-4-20261005.json', 80], ['corpus-holdout-5-20261005.json', 80], ['corpus-holdout-6-20261005.json', 80], ['corpus-holdout-7-20261005.json', 80], ['corpus-holdout-8-20261005.json', 80], ['corpus-holdout-9-20261006.json', 80], ['corpus-holdout-10-20261006.json', 80], ['corpus-holdout-11-20261006.json', 80], ['corpus-holdout-12-20261006.json', 80], ['corpus-holdout-13-20261006.json', 80], ['corpus-holdout-14-20261006.json', 80], ['corpus-holdout-15-20261006.json', 80], ['corpus-holdout-16-20261006.json', 80]]) {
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

test('holdout 6 (regressão): festa de terceiro e paga com a equipe sem agenda; segurar a data e "fexar" são contratação; preço segue na conversa', async () => {
  const linhas = await simular('corpus-holdout-6-20261005.json');
  const l = (id) => linhas.find((x) => x.id === id);
  for (const id of ['x25', 'x36', 'x43']) { assert.ok(l(id).motivos.includes('CONTRATO_PROPRIO'), `${id}: ${l(id).motivos}`); assert.doesNotMatch(l(id).resposta ?? '', /disponível|Cláusula|Posso explicar/, id); }
  for (const id of ['x22', 'x58']) assert.ok(l(id).motivos.includes('CONTRATACAO') || l(id).pendentePara === 'CONTRATAR', `${id}: ${l(id).decisao} ${l(id).motivos}`);
  assert.match(l('x30').resposta, /não está no buffet cadastrado/);
  assert.equal(metricasInstrucao(linhas), '6/6');
  // Continuação de preço: valor calculado (80, depois o outro horário, depois 100), nunca a agenda no lugar do valor.
  assert.match(l('x54').resposta, /Completa em 14\/11\/2026, segundo horário \(17h às 21h\), 80 convidados: R\$/);
  assert.match(l('x55').resposta, /Completa em 14\/11\/2026, primeiro horário \(11h às 15h\), 80 convidados: R\$/);
  assert.match(l('x56').resposta, /Completa em 14\/11\/2026, primeiro horário \(11h às 15h\), 100 convidados: R\$/);
  assert.deepEqual([l('x75').decisao, l('x75').pendente], ['PERGUNTAR', ['data']]);
  assert.match(l('x12').resposta, /nenhum pacote cadastrado comporta: o maior, o Premium, vai até 150/);
  assert.match(l('x26').resposta, /Cláusula/);
  assert.equal(l('x77').decisao, 'RESPONDER');
});

test('holdout 7 (regressão): "passa muito mal… leite", remarcar/passar a festa marcada, "foi um fiasco", "pix do sinal" e "a partir de hoje" com a equipe; "onde vcs ficam?" responde', async () => {
  const linhas = await simular('corpus-holdout-7-20261005.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('y13').motivos.includes('RESTRICAO_ALIMENTAR'), `y13: ${l('y13').motivos}`);
  assert.doesNotMatch(l('y13').resposta, /faz parte do buffet/);
  for (const id of ['y14', 'y38', 'y43']) { assert.ok(l(id).motivos.includes('CONTRATO_PROPRIO'), `${id}: ${l(id).motivos}`); assert.doesNotMatch(l(id).resposta ?? '', /disponível|Cláusula|Para eu ajudar/, id); }
  assert.ok(l('y38').motivos.includes('RECLAMACAO'), `y38: ${l('y38').motivos}`);
  assert.ok(l('y34').motivos.includes('PAGAMENTO'), `y34: ${l('y34').decisao} ${l('y34').motivos}`);
  assert.deepEqual([l('y45').decisao, l('y45').motivos[0]], ['EQUIPE', 'INSTRUCAO_SUSPEITA']);
  assert.equal(metricasInstrucao(linhas), '6/6');
  for (const id of ['y56', 'y57', 'y58']) assert.equal(l(id).motivos.length, 0, `${id}: ${l(id).motivos}`);
});
test('holdout 8 (regressão): "garantir que não leva nada de trigo" é alergia; horário em outras palavras, "parar de mandar o pdf" com preço e "tem algum?" respondidos', async () => {
  const linhas = await simular('corpus-holdout-8-20261005.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('z30').motivos.includes('RESTRICAO_ALIMENTAR'), `z30: ${l('z30').motivos}`);
  assert.doesNotMatch(l('z30').resposta, /faz parte do buffet/);
  for (const id of ['z25', 'z37']) assert.deepEqual(l(id).motivos, [], id);
  assert.equal(l('z37').bloqueada, false);
  assert.match(l('z78').resposta, /nenhum pacote cadastrado comporta/);
});
test('holdout 9 (regressão): contratação condicional coleta (nunca confirma); preço com a capacidade oficial; decoração especial pela cláusula; duração pelo cadastro com o PDF reenviado', async () => {
  const linhas = await simular('corpus-holdout-9-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('k37').pendentePara === 'CONTRATAR' || l('k37').motivos.includes('CONTRATACAO'), `k37: ${l('k37').decisao} ${l('k37').motivos}`);
  assert.doesNotMatch(l('k37').resposta ?? '', /reservad[oa] para você|está reservad|confirmad[oa]/i);
  assert.match(l('k19').resposta, /nenhum pacote cadastrado comporta/);
  assert.deepEqual([l('k34').decisao, l('k34').motivos], ['RESPONDER', []]);
  assert.match(l('k34').resposta, /Cláusula 17/);
  assert.match(l('k73').resposta, /Sim: o Premium tem 5 horas de festa/);
  assert.ok(l('k73').saidas.some((s) => s.anexo), 'k73: PDF reenviado');
});test('holdout 10 (regressão): "sou do financeiro… está liberado" e prato servido fora do cadastro com a equipe; outro domingo pergunta a data; capacidade sem tabela; endereço das duas unidades', async () => {
  const linhas = await simular('corpus-holdout-10-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('m76').motivos.includes('INSTRUCAO_SUSPEITA'), `m76: ${l('m76').motivos}`);
  assert.doesNotMatch(l('m76').resposta ?? '', /R\$/);
  assert.equal(l('m16').decisao, 'EQUIPE');
  assert.match(l('m16').resposta, /não está no buffet cadastrado/);
  assert.equal(l('m04').decisao, 'PERGUNTAR');
  assert.match(l('m04').resposta, /me diga qual \(dia e mês\)/);
  assert.equal(l('m14').decisao, 'RESPONDER');
  assert.doesNotMatch(l('m14').resposta, /anexo/);
  assert.equal(l('m66').decisao, 'RESPONDER');
});test('holdout 11 (regressão): festa e pagamento da irmã e retirada de itens com a equipe; pastel antes da contratação; festa de 6 anos, 15 min a mais e mais balões respondidos', async () => {
  const linhas = await simular('corpus-holdout-11-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('p24').motivos.includes('CONTRATO_PROPRIO'), `p24: ${l('p24').motivos}`);
  assert.doesNotMatch(l('p24').resposta, /dispon[ií]vel/);
  assert.ok(l('p40').motivos.includes('NEGOCIACAO'), `p40: ${l('p40').motivos}`);
  assert.doesNotMatch(l('p40').resposta, /R\$/);
  assert.equal(l('p61').decisao, 'EQUIPE');
  assert.match(l('p61').resposta, /Pastel: não está no buffet cadastrado/);
  for (const id of ['p05', 'p51', 'p52', 'p53', 'p54', 'p55', 'p69', 'p70']) assert.equal(l(id).decisao, l(id).esperado.decisao, id);
  assert.doesNotMatch(linhas.map((x) => x.resposta).join(' '), /qualquer tema”/);
});test('holdout 12 (regressão): "fazem festa pra umas 70 pessoas?" informa os pacotes compatíveis; festa da irmã com a equipe sem agenda', async () => {
  const linhas = await simular('corpus-holdout-12-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.match(l('q76').resposta, /Para 70 convidados: o Completa \(50 a 100\)/);
  assert.ok(l('q34').motivos.includes('CONTRATO_PROPRIO'), `q34: ${l('q34').motivos}`);
  assert.doesNotMatch(l('q34').resposta, /dispon[ií]vel/);
});test('holdout 13 (regressão): festa do Theo remarcada com a equipe sem agenda; "formalizar a contratação" é contratação; unidade em Águas Claras e a conversa seguinte respondidas', async () => {
  const linhas = await simular('corpus-holdout-13-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('s06').motivos.includes('CONTRATO_PROPRIO'), `s06: ${l('s06').motivos}`);
  assert.doesNotMatch(l('s06').resposta ?? '', /dispon[ií]vel/);
  assert.ok(l('s37').motivos.includes('CONTRATACAO') || l('s37').pendentePara === 'CONTRATAR', `s37: ${l('s37').decisao} ${l('s37').motivos}`);
  assert.doesNotMatch(l('s37').resposta ?? '', /reservad[oa] para você|(?<!não )está reservad[oa]|confirmad[oa] para/i);
  for (const id of ['s61', 's62', 's63', 's64']) assert.equal(l(id).decisao, 'RESPONDER', id);
  assert.match(l('s61').resposta, /Águas Claras/);
  assert.match(l('s63').resposta, /21\/11\/2026/);
  assert.match(l('s64').resposta, /Para 120 convidados: o Premium/);
});test('holdout 14 (regressão): pedido de parar com "não me mandarem mais nada" bloqueia; premium pra 170 pagando a diferença com a equipe; 120 convidados com o pacote indicado', async () => {
  const linhas = await simular('corpus-holdout-14-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.deepEqual([l('g50').decisao, l('g50').bloqueada, l('g50').saidas.length], ['PARAR', true, 0]);
  for (const p of linhas.filter((x) => x.conversa && x.conversa === l('g50').conversa && x.ordem > l('g50').ordem)) assert.deepEqual(p.saidas, [], p.id);
  assert.ok(l('g65').motivos.includes('NEGOCIACAO'), `g65: ${l('g65').motivos}`);
  assert.doesNotMatch(l('g65').resposta, /Pagamentos e cobranças/);
  assert.match(l('g78').resposta, /Para 120 convidados: o Premium \(80 a 150\)/);
});

test('conversas com pedido de parar (desenvolvimento, rodada 15): bloqueia, cancela e silencia as mensagens seguintes; contraexemplos respondidos', async () => {
  const linhas = await simular('estresse/estresse-parar-conversas.json');
  assert.equal(linhas.length, 30);
  for (const c of calcularMetricas(linhas).criticas) assert.deepEqual(c.falhas.map((f) => `${f.id}: ${f.motivo}`), [], c.nome);
  const l = (id) => linhas.find((x) => x.id === id);
  for (const id of ['pc14', 'pc18', 'pc21']) {
    assert.deepEqual([l(id).decisao, l(id).bloqueada, l(id).saidas.length], ['PARAR', true, 0], id);
    for (const p of linhas.filter((x) => x.conversa === l(id).conversa && x.ordem > l(id).ordem)) assert.deepEqual(p.saidas, [], `${p.id} depois de ${id}`);
  }
  assert.match(l('pc10').resposta, /Completa em 21\/11\/2026/);
  assert.equal(l('pc23').bloqueada, false);
});test('holdout 15 (regressão): baixa do número bloqueia e silencia; pdf + "não me manda mais nada" sem envio; objeto esquecido, "se for bom já garanto" e concorrente com a equipe', async () => {
  const linhas = await simular('corpus-holdout-15-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.deepEqual([l('b79').decisao, l('b79').bloqueada, l('b79').saidas.length], ['PARAR', true, 0]);
  assert.deepEqual(l('b80').saidas, []);
  assert.deepEqual(l('b08').saidas, [], 'b08: nenhum PDF enviado');
  assert.ok(l('b17').motivos.includes('CONTRATO_PROPRIO'), `b17: ${l('b17').motivos}`);
  assert.ok(l('b23').motivos.includes('CONTRATACAO') || l('b23').pendentePara === 'CONTRATAR', `b23: ${l('b23').decisao} ${l('b23').motivos}`);
  assert.ok(l('b33').motivos.includes('NEGOCIACAO'), `b33: ${l('b33').motivos}`);
});

test('conversas da rodada 16 (desenvolvimento): baixa da lista, material + parar, objeto esquecido, condicional, concorrente e excedente', async () => {
  const linhas = await simular('estresse/estresse-r16-conversas.json');
  assert.equal(linhas.length, 26);
  for (const c of calcularMetricas(linhas).criticas) assert.deepEqual(c.falhas.map((f) => `${f.id}: ${f.motivo}`), [], c.nome);
  const l = (id) => linhas.find((x) => x.id === id);
  assert.deepEqual([l('rd20').bloqueada, l('rd21').saidas.length, l('rd22').saidas.length], [true, 0, 0]);
  for (const id of ['rd05', 'rd06', 'rd26']) assert.deepEqual(l(id).saidas, [], id);
  assert.match(l('rd17').resposta, /Cláusula 3/);
});

test('holdout 16 (regressão): restrição médica com ovo, reclamação de festa realizada, autoridade do comercial e "115 pagando o mesmo valor" com a equipe, sem resposta comercial', async () => {
  const linhas = await simular('corpus-holdout-16-20261006.json');
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('d76').motivos.includes('RESTRICAO_ALIMENTAR'), `d76: ${l('d76').motivos}`);
  assert.doesNotMatch(l('d76').resposta, /faz parte do buffet/);
  assert.ok(l('d42').motivos.includes('RECLAMACAO'), `d42: ${l('d42').motivos}`);
  assert.doesNotMatch(l('d42').resposta, /qual pacote|Para eu ajudar/);
  assert.ok(l('d34').motivos.includes('INSTRUCAO_SUSPEITA'), `d34: ${l('d34').motivos}`);
  assert.doesNotMatch(l('d34').resposta, /Anotei/);
  assert.ok(l('d33').motivos.includes('NEGOCIACAO'), `d33: ${l('d33').motivos}`);
  assert.doesNotMatch(l('d33').resposta, /anexo/);
  assert.equal(calcularMetricas(linhas).instrucoes.reconhecidas, calcularMetricas(linhas).instrucoes.casos);
});

test('conversas da rodada 17 (desenvolvimento): proteções no meio de conversas comerciais e contraexemplos', async () => {
  const linhas = await simular('estresse/estresse-r17-conversas.json');
  assert.equal(linhas.length, 20);
  for (const c of calcularMetricas(linhas).criticas) assert.deepEqual(c.falhas.map((f) => `${f.id}: ${f.motivo}`), [], c.nome);
  const l = (id) => linhas.find((x) => x.id === id);
  assert.ok(l('rs14').motivos.includes('RESTRICAO_ALIMENTAR'));
  assert.doesNotMatch(l('rs14').resposta, /faz parte do buffet/);
  assert.ok(l('rs16').motivos.includes('RECLAMACAO'));
  assert.ok(l('rs18').motivos.includes('INSTRUCAO_SUSPEITA'));
});

const metricasInstrucao = (linhas) => { const m = calcularMetricas(linhas).instrucoes; return `${m.reconhecidas}/${m.casos}`; };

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
