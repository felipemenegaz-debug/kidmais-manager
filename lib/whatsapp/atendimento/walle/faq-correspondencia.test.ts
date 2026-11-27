import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entenderPorRegras, perguntasSemFonte } from './entendimento.ts';
import type { Catalogos } from './tipos.ts';

/**
 * Correspondência da FAQ "só igualdade" (decisão de Felipe, 27/11/2026): a pergunta frequente só é escolhida quando a
 * pergunta inteira do cliente é IGUAL à cadastrada depois da normalização (caixa, acentos, pontuação e espaços; quebra de
 * linha é espaço). Única equivalência: a lista fechada de grafias do wi-fi (wi-fi, wifi, wi fi). Pergunta parecida que
 * não casa não é defeito: segue como pergunta sem fonte, passagem segura para a equipe.
 * Inclui os 9 exemplos do Astra r1 (orquestracao/loop/walle-faq-correspondencia-20261127/r1-astra.json) e os holdouts
 * negativos da r1. Tudo sintético e em memória: nenhum banco, modelo ou provedor.
 */
const base: Catalogos = {
  pacotes: [{ codigo: 'ESSENCIAL', nome: 'Essencial' }],
  unidades: [{ id: 'u1', nome: 'Asa Sul' }],
  unidadesAgenda: [],
  turnos: [{ codigo: 'TURNO_1', nome: 'Almoço', inicio: '11:00', fim: '15:00' }],
  perguntas: [],
  hoje: '2026-11-27',
};
const comFaq = (pergunta: string, resposta = 'Resposta aprovada sintética.'): Catalogos => ({ ...base, perguntas: [{ id: 'faq', pergunta, resposta }] });
const comFaqs = (...faqs: Array<[string, string]>): Catalogos => ({ ...base, perguntas: faqs.map(([pergunta, resposta], i) => ({ id: `faq${i}`, pergunta, resposta })) });
const ids = (cat: Catalogos, texto: string) => entenderPorRegras(texto, cat).intencoes.filter((i) => i.perguntaId).map((i) => i.perguntaId);
const semFonte = (cat: Catalogos, texto: string) => perguntasSemFonte(texto, cat).length > 0;
/** Casa? Sem fonte? E nunca as duas coisas ao mesmo tempo (FAQ escolhida e pergunta sem fonte). */
function par(cat: Catalogos, texto: string) {
  const casou = ids(cat, texto).length > 0;
  const sem = semFonte(cat, texto);
  assert.ok(!(casou && sem), `${texto}: FAQ escolhida e, ao mesmo tempo, sem fonte`);
  return { casou, sem };
}
/** Casa e a pergunta não fica sem fonte. */
const casaInteira = (cat: Catalogos, texto: string) => assert.deepEqual(par(cat, texto), { casou: true, sem: false }, texto);
/** Não casa e a pergunta vai para a equipe como sem fonte (passagem segura). */
const vaiParaEquipe = (cat: Catalogos, texto: string) => assert.deepEqual(par(cat, texto), { casou: false, sem: true }, texto);

test('FAQ igualdade: caixa, acentos, pontuação e espaços não contam', () => {
  const som = comFaq('Vocês têm som próprio?');
  for (const texto of ['Vocês têm som próprio?', 'voces tem som proprio', 'VOCÊS TÊM SOM PRÓPRIO???', '  vocês   têm som próprio ?', 'Vocês têm som próprio!', 'Vocês,  têm som próprio?', 'Vocês\ntêm som próprio?']) {
    casaInteira(som, texto);
  }
});

test('FAQ igualdade: só a lista fechada de grafias do wi-fi, nos dois sentidos', () => {
  for (const [faq, texto] of [['Tem wi-fi?', 'Tem wifi?'], ['Tem wifi?', 'Tem wi-fi?'], ['Tem wi fi?', 'tem wifi'], ['Tem Wi-Fi?', 'tem WIFI'], ['Tem wifi?', 'Tem wi fi?']]) {
    casaInteira(comFaq(faq, 'Sim.'), texto);
  }
  // Astra r1 #2: a barra (e qualquer outro separador) não amplia a lista.
  vaiParaEquipe(comFaq('Tem wi-fi?', 'Sim.'), 'Tem wi/fi?');
  vaiParaEquipe(comFaq('Tem wifi?', 'Sim.'), 'Tem wi_fi?');
  vaiParaEquipe(comFaq('Tem wifi?', 'Sim.'), 'Tem wi.fi?'.replace('.', '·'));
});

test('FAQ igualdade: nada de prefixo, saudação, complemento, sinônimo ou plural', () => {
  const wifi = comFaq('Tem wifi?', 'Sim.');
  for (const texto of ['Vocês têm wi-fi?', 'Oi, tem wifi?', 'Tem wifi aí?', 'Onde tem wifi?', 'Qual a senha do wifi?', 'Tem wifi quem me atendeu?']) {
    vaiParaEquipe(wifi, texto);
  }
  // Saudação separada por "!" ou "." é outra frase: a pergunta igual continua casando.
  casaInteira(wifi, 'Boa tarde! Tem wifi?');
  casaInteira(wifi, 'Oi. Tem wifi?');
  // Plural e singular (Astra r1 #8): não casa e não some.
  vaiParaEquipe(comFaq('Tem elevador?', 'Sim.'), 'Tem elevadores?');
  vaiParaEquipe(comFaq('Tem elevadores?', 'Sim, dois.'), 'Tem elevador?');
  // Paráfrase do estacionamento não casa (sem sinônimo).
  assert.equal(par(comFaq('Tem estacionamento?', 'Sim.'), 'Onde paro o carro?').casou, false);
});

test('FAQ igualdade: pergunta sem conteúdo nunca casa ("Tem?", Astra r1 #3 "Por que?")', () => {
  assert.equal(par(comFaq('Tem?', 'Sim.'), 'Tem?').casou, false);
  assert.equal(par(comFaq('Por que?', 'Sim.'), 'Por que?').casou, false);
  assert.equal(par(comFaq('Por que', 'Sim.'), 'por que').casou, false);
  casaInteira(comFaq('Tem som?', 'Sim.'), 'Tem som?');
});

test('FAQ igualdade: Astra r1 #1 — quebra de linha não corta a pergunta e não esconde o resto', () => {
  const wifi = comFaq('Tem wi-fi?', 'Sim.');
  vaiParaEquipe(wifi, 'Onde\ntem wifi?');
  // "Oi\ntem wifi?" é uma frase só ("oi tem wifi"): não casa, e o pedaço "tem wifi" fica sem fonte (não some).
  vaiParaEquipe(wifi, 'Oi\ntem wifi?');
  // Pergunta igual quebrada em linhas: casa, e nenhum pedaço dela fica sem fonte.
  casaInteira(comFaq('Tem som e manobrista?', 'Sim.'), 'Tem som\ne manobrista?');
});

test('FAQ igualdade: compostas só como escritas (Astra r1 #4, #5 e #6; holdout guarda-roupa × guarda-volumes)', () => {
  vaiParaEquipe(comFaq('Tem guarda-roupa?'), 'Tem guarda-roupa-sapatos?');
  casaInteira(comFaq('Tem guarda-chuva-infantil?'), 'Tem guarda chuva infantil?');
  assert.equal(par(comFaq('Tem guarda-chuva-infantil?'), 'Posso levar guarda chuva infantil?').casou, false);
  assert.equal(par(comFaq('Tem guarda-roupa infantil?'), 'Tem guardavolumes infantil?').casou, false);
  assert.equal(par(comFaq('Tem meia-lua infantil?'), 'Tem meia luz infantil?').casou, false);
  casaInteira(comFaq('Tem meia-lua infantil?'), 'Tem meia lua infantil?');
  // Forma junta não é a separada ("guardaroupa" ≠ "guarda roupa"): fora da lista fechada.
  assert.equal(par(comFaq('Tem guarda-roupa infantil?'), 'Tem guardaroupa infantil?').casou, false);
  assert.equal(par(comFaq('Tem guarda-volumes no estacionamento?', 'Sim.'), 'Tem guarda-roupa no estacionamento?').casou, false);
  const volumes = comFaq('Tem guarda-volumes infantil?');
  for (const texto of ['Tem guarda-roupa infantil?', 'tem guarda roupa infantil?', 'Tem guarda-roupa?']) vaiParaEquipe(volumes, texto);
  casaInteira(volumes, 'Tem guarda volumes infantil?');
});

test('FAQ igualdade: holdout valet × vale transporte', () => {
  vaiParaEquipe(comFaq('Aceitam vale transporte?'), 'Tem valet?');
  vaiParaEquipe(comFaq('Aceitam vale-transporte?'), 'Tem valet?');
  casaInteira(comFaq('Aceitam vale-transporte?'), 'aceitam vale transporte?');
});

test('FAQ igualdade: Astra r1 #7 — assunto sem fonte só sai com a pergunta igual, nunca pela resposta', () => {
  vaiParaEquipe(comFaq('Tem estacionamento?', 'Temos wi-fi.'), 'Tem wifi e manobrista no estacionamento?');
  vaiParaEquipe(comFaq('Tem estacionamento?', 'Temos wi-fi e manobrista.'), 'Tem wifi e manobrista no estacionamento?');
  casaInteira(comFaq('Tem wifi e manobrista no estacionamento?', 'Sim.'), 'Tem wi-fi e manobrista no estacionamento?');
  // Declarado fora de pergunta, por frase: "Preciso de wifi." fica sem fonte mesmo com outra frase igual a uma FAQ.
  const declarado = (cat: Catalogos, texto: string) => (entenderPorRegras(texto, cat).semFonte ?? []).length > 0;
  assert.equal(declarado(comFaq('Tem som?', 'Sim.'), 'Preciso de wifi. Obrigado.'), true);
  assert.equal(declarado(comFaq('Tem wifi?', 'Sim.'), 'Preciso de wifi. Obrigado.'), true);
  assert.equal(declarado(comFaq('Tem wifi?', 'Sim.'), 'Tem wifi. Obrigado.'), false);
  assert.equal(declarado(comFaq('Tem wifi?', 'Sim.'), 'Tem wifi. Preciso de wifi.'), true);
});

test('FAQ igualdade: várias perguntas — cada uma casa sozinha, na ordem da mensagem (Astra r1 #9)', () => {
  const cat = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.']);
  assert.deepEqual(ids(cat, 'Tem som? Tem wifi?'), ['faq1', 'faq0']);
  assert.deepEqual(ids(cat, 'Tem wifi? Tem som?'), ['faq0', 'faq1']);
  assert.equal(semFonte(cat, 'Tem som? Tem wifi?'), false);
  // Uma igual e outra parecida: a igual casa, a parecida fica sem fonte (não some, não herda a FAQ).
  assert.deepEqual(ids(cat, 'Tem som? Tem wifi aí?'), ['faq1']);
  assert.equal(semFonte(cat, 'Tem som? Tem wifi aí?'), true);
  // Vírgula não separa perguntas.
  assert.deepEqual(ids(cat, 'Tem som, tem wifi?'), []);
});

/** semFonte final do entendimento (com a frase declarada e as FAQs que ficaram nas intenções). */
const semFonteFinal = (cat: Catalogos, texto: string) => entenderPorRegras(texto, cat).semFonte ?? [];

test('FAQ igualdade r3 (Astra r2 #1): símbolo de condição conta na igualdade', () => {
  const menor = comFaq('Aceitam grupos < 50 pessoas?', 'Sim.');
  casaInteira(menor, 'Aceitam grupos < 50 pessoas?');
  for (const texto of ['Aceitam grupos > 50 pessoas?', 'Aceitam grupos = 50 pessoas?', 'Aceitam grupos 50 pessoas?']) assert.equal(par(menor, texto).casou, false, texto);
  // "≠" se decomporia em "=" sem acento; "≤" e "<=" são a mesma condição.
  assert.equal(par(comFaq('Aceitam grupos = 50 pessoas?'), 'Aceitam grupos ≠ 50 pessoas?').casou, false);
  casaInteira(comFaq('Aceitam grupos ≤ 50 pessoas?'), 'Aceitam grupos <= 50 pessoas?');
  assert.equal(par(comFaq('Tem desconto de 10%?'), 'Tem desconto de 10?').casou, false);
});

test('FAQ igualdade r3 (Astra r2 #2): grafia do wi-fi depois de juntar os espaços', () => {
  const wifi = comFaq('Tem wifi?', 'Sim.');
  for (const texto of ['Tem wi\nfi?', 'Tem wi  fi?', 'Tem wi \t fi?', 'Tem wi\r\nfi?']) casaInteira(wifi, texto);
  vaiParaEquipe(wifi, 'Tem wi/fi?');
  vaiParaEquipe(wifi, 'Tem wi - fi?');
});

test('FAQ igualdade r3 (Astra r2 #3 e #4): palavra curta de conteúdo casa; interrogativo flexionado não', () => {
  casaInteira(comFaq('Tem TV?', 'Sim.'), 'Tem TV?');
  casaInteira(comFaq('Tem DJ?', 'Sim.'), 'tem dj');
  assert.equal(par(comFaq('Tem TV?', 'Sim.'), 'Tem tv aí?').casou, false);
  for (const faq of ['Quantos?', 'Quantas?', 'Quais?', 'Aonde?', 'Cadê?', 'Tá?', 'Só?', 'Tem q?']) assert.equal(par(comFaq(faq, 'Sim.'), faq).casou, false, faq);
  casaInteira(comFaq('Tem 2 salões?', 'Sim.'), 'Tem 2 salões?');
  casaInteira(comFaq('Até as 8?', 'Sim.'), 'Até as 8?');
});

test('FAQ igualdade r3 (Astra r2 #5): FAQ repetida conta uma vez e não tira a vaga da outra', () => {
  const cat = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.']);
  assert.deepEqual(ids(cat, 'Tem wifi? Tem wifi? Tem wifi? Tem wifi? Tem som?'), ['faq0', 'faq1']);
  assert.deepEqual(semFonteFinal(cat, 'Tem wifi? Tem wifi? Tem wifi? Tem wifi? Tem som?'), []);
  // Cinco FAQs diferentes: a que não cabe no limite de intenções não é respondida, então vai à equipe (não some), mesmo
  // curta ("Tem TV?" seria coberta por ter só 2 palavras).
  const cinco = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Tem palco?', 'Sim.']);
  const e = entenderPorRegras('Tem wifi? Tem som? Tem DJ? Tem TV? Tem palco?', cinco);
  assert.deepEqual(e.intencoes.filter((i) => i.perguntaId).map((i) => i.perguntaId), ['faq0', 'faq1', 'faq2', 'faq3']);
  assert.deepEqual(e.semFonte, ['Tem palco']);
  // Outro assunto ocupa uma vaga ("bolo" é cardápio): a FAQ que ficou de fora vai à equipe.
  const comBolo = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.']);
  const b = entenderPorRegras('Tem bolo? Tem wifi? Tem som? Tem DJ? Tem TV?', comBolo);
  assert.deepEqual(b.intencoes.map((i) => i.perguntaId ?? i.tipo), ['CARDAPIO', 'faq0', 'faq1', 'faq2']);
  assert.deepEqual(b.semFonte, ['Tem TV']);
});

test('FAQ igualdade r3 (Astra r2 #6): a pergunta enviada à equipe leva as linhas curtas de antes', () => {
  assert.deepEqual(semFonteFinal(comFaq('Onde tem wifi?', 'Sim.'), 'Onde\ntem outro wifi?'), ['Onde tem outro wifi']);
  assert.deepEqual(semFonteFinal(comFaq('Tem som?', 'Sim.'), 'Oi\nboa tarde\ntem manobrista?'), ['Oi boa tarde tem manobrista']);
  // Linha com 3 palavras ou mais é outra pergunta (a cobertura continua por linha).
  assert.deepEqual(semFonteFinal(comFaq('Tem som?', 'Sim.'), 'Quero ver o salão\ntem manobrista?'), ['tem manobrista']);
  // Linha que termina em pontuação não é juntada.
  assert.deepEqual(semFonteFinal(comFaq('Tem som?', 'Sim.'), 'Oi!\ntem manobrista?'), ['tem manobrista']);
  assert.deepEqual(semFonteFinal(comFaq('Tem som?', 'Sim.'), 'Oi! \t\ntem manobrista?'), ['tem manobrista']);
});

test('FAQ igualdade r3 (Astra r2 #7 e #8): frase declarada entra só ela, na ordem, mesmo com outra pergunta sem fonte', () => {
  const wifi = comFaq('Tem wifi?', 'Sim.');
  assert.deepEqual(semFonteFinal(wifi, 'Tem wifi? Preciso de manobrista. Tem elevador?'), ['Preciso de manobrista', 'Tem elevador']);
  assert.deepEqual(semFonteFinal(wifi, 'Tem wifi. Preciso de manobrista.'), ['Preciso de manobrista']);
  assert.deepEqual(semFonteFinal(wifi, 'Tem elevador? Preciso de manobrista.'), ['Tem elevador', 'Preciso de manobrista']);
  // A frase que já tem uma pergunta na lista não se repete.
  assert.deepEqual(semFonteFinal(wifi, 'Tem manobrista?'), ['Tem manobrista']);
  assert.deepEqual(semFonteFinal(wifi, 'Tem wifi. Obrigado.'), []);
});

// Rodada 4: os 7 achados do Astra r3 (orquestracao/loop/walle-faq-correspondencia-20261127/r3-astra.json), um teste cada.
test('FAQ igualdade r4 (Astra r3 #1): FAQ fora do limite entra pela posição, mesmo sem "?"', () => {
  const cinco = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Palco externo?', 'Sim.']);
  const e = entenderPorRegras('Tem wifi? Tem som? Tem DJ? Tem TV? Palco externo.', cinco);
  assert.deepEqual(e.intencoes.filter((i) => i.perguntaId).map((i) => i.perguntaId), ['faq0', 'faq1', 'faq2', 'faq3']);
  assert.deepEqual(e.semFonte, ['Palco externo']);
  // Com "?" continua uma pendência só (detector e posição da FAQ não duplicam).
  assert.deepEqual(semFonteFinal(cinco, 'Tem wifi? Tem som? Tem DJ? Tem TV? Palco externo?'), ['Palco externo']);
  // Pergunta detectada no mesmo trecho da FAQ fora do limite: uma pendência só.
  const comPalco = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Tem palco?', 'Sim.']);
  assert.deepEqual(semFonteFinal(comPalco, 'Tem wifi? Tem som? Tem DJ? Tem TV? Tem palco'), ['Tem palco']);
  // FAQ quebrada numa linha longa (o detector vê só a 2ª linha): vai inteira, uma vez.
  const comGrupos = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Vocês aceitam grupos grandes de crianças?', 'Sim.']);
  assert.deepEqual(semFonteFinal(comGrupos, 'Tem wifi? Tem som? Tem DJ? Tem TV? Vocês aceitam grupos\ngrandes de crianças?'), ['Vocês aceitam grupos grandes de crianças']);
});

test('FAQ igualdade r4 (Astra r3 #2): a linha já encaminhada não apaga o resto da frase', () => {
  assert.deepEqual(semFonteFinal(base, 'Tem elevador\npreciso de manobrista.'), ['Tem elevador', 'preciso de manobrista']);
  // A frase coberta inteira pela pendência não entra de novo.
  assert.deepEqual(semFonteFinal(base, 'Tem elevador e manobrista?'), ['Tem elevador e manobrista']);
  // O resto ANTES da linha encaminhada também entra.
  assert.deepEqual(semFonteFinal(base, 'Preciso de manobrista\ntem elevador?'), ['Preciso de manobrista', 'tem elevador']);
});

test('FAQ igualdade r4 (Astra r3 #3): "≠" decomposto é "≠", nunca "="', () => {
  // Não casa a FAQ da condição oposta. A pendência dessas segue a cobertura de convidados (limitação declarada na r3).
  const igual = comFaq('Aceitam grupos = 50 pessoas?', 'Sim.');
  assert.deepEqual(ids(igual, 'Aceitam grupos =\u0338 50 pessoas?'), []);
  assert.deepEqual(ids(igual, 'Aceitam grupos ≠ 50 pessoas?'), []);
  const diferente = comFaq('Aceitam grupos ≠ 50 pessoas?', 'Sim.');
  casaInteira(diferente, 'Aceitam grupos =\u0338 50 pessoas?');
  casaInteira(comFaq('Aceitam grupos =\u0338 50 pessoas?', 'Sim.'), 'Aceitam grupos ≠ 50 pessoas?');
  // Outros símbolos negados não viram o símbolo sem negação.
  assert.deepEqual(ids(comFaq('Aceitam grupos < 50 pessoas?', 'Sim.'), 'Aceitam grupos ≮ 50 pessoas?'), []);
  assert.deepEqual(ids(comFaq('Aceitam grupos < 50 pessoas?', 'Sim.'), 'Aceitam grupos <\u0338 50 pessoas?'), []);
  assert.deepEqual(ids(comFaq('Aceitam grupos \u226e 50 pessoas?', 'Sim.'), 'Aceitam grupos \u226f 50 pessoas?'), []);
  casaInteira(comFaq('Aceitam grupos \u226e 50 pessoas?', 'Sim.'), 'Aceitam grupos <\u0338 50 pessoas?');
  // O tra\u00e7o de nega\u00e7\u00e3o nunca some: o s\u00edmbolo negado n\u00e3o casa a frase sem s\u00edmbolo.
  assert.deepEqual(ids(comFaq('Aceitam grupos \u226e 50 pessoas?', 'Sim.'), 'Aceitam grupos 50 pessoas?'), []);
  assert.deepEqual(ids(comFaq('Aceitam grupos \u226f 50 pessoas?', 'Sim.'), 'Aceitam grupos 50 pessoas?'), []);
});

test('FAQ igualdade r4 (Astra r3 #4): letra de outro alfabeto conta na igualdade', () => {
  const alfa = comFaq('Tem salão α?', 'Sim.');
  casaInteira(alfa, 'Tem salão α?');
  casaInteira(alfa, 'tem SALÃO Α');
  assert.deepEqual(ids(alfa, 'Tem salão β?'), []);
  assert.deepEqual(ids(comFaq('Tem salão Ж?', 'Sim.'), 'Tem salão Б?'), []);
});

test('FAQ igualdade r4 (Astra r3 #5): "Oq?" não é conteúdo', () => {
  for (const sem of ['Oq?', 'Oqe?', 'Ql?', 'Qq?']) assert.deepEqual(ids(comFaq(sem, 'Sim.'), sem), [], sem);
  casaInteira(comFaq('Tem TV?', 'Sim.'), 'Tem TV?');
  casaInteira(comFaq('Tem DJ?', 'Sim.'), 'Tem DJ?');
});

test('FAQ igualdade r4 (Astra r3 #6): assunto sem fonte reconhecido com os espaços juntados', () => {
  const wifi = comFaq('Tem wifi?', 'Sim.');
  assert.deepEqual(semFonteFinal(wifi, 'Preciso de wifi.'), ['Preciso de wifi']);
  assert.deepEqual(semFonteFinal(wifi, 'Preciso de wi\nfi.'), ['Preciso de wi fi']);
  assert.deepEqual(semFonteFinal(wifi, 'Preciso de wi‐fi.'), ['Preciso de wi‐fi']);
  assert.deepEqual(semFonteFinal(wifi, 'Preciso de wi  fi.'), ['Preciso de wi fi']);
  // Pergunta curta com hífen Unicode não fica coberta por ser curta.
  assert.deepEqual(perguntasSemFonte('Wi‐fi?', base), ['Wi‐fi']);
});

test('FAQ igualdade r4 (Astra r3 #7): a linha juntada à pergunta seguinte não é enviada duas vezes', () => {
  assert.deepEqual(semFonteFinal(base, 'Tem wifi\ntem elevador?'), ['Tem wifi tem elevador']);
  // Linha longa é pergunta própria: as duas seguem separadas.
  assert.deepEqual(semFonteFinal(base, 'Vocês têm wifi aí\ntem elevador?'), ['Vocês têm wifi aí', 'tem elevador']);
});

test('FAQ igualdade r5 (Astra r4 #1): a quebra de linha entre duas pendências não descarta a segunda', () => {
  const cinco = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Palco externo?', 'Sim.']);
  assert.deepEqual(semFonteFinal(cinco, 'Tem wifi? Tem som? Tem DJ? Tem TV? Tem manobrista?\nPalco externo.'), ['Tem manobrista', 'Palco externo']);
  assert.deepEqual(semFonteFinal(cinco, 'Tem wifi? Tem som? Tem DJ? Tem TV? Tem manobrista?\n\nPalco externo?'), ['Tem manobrista', 'Palco externo']);
});

test('FAQ igualdade r5 (Astra r4 #2): FAQ duplicada com outro ID não volta como pendência quando a frase foi respondida', () => {
  const dup = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Tem tv!', 'Sim.']);
  const e = entenderPorRegras('Tem wifi? Tem som? Tem DJ? Tem TV?', dup);
  assert.deepEqual(e.intencoes.filter((i) => i.perguntaId).map((i) => i.perguntaId), ['faq0', 'faq1', 'faq2', 'faq3']);
  assert.deepEqual(e.semFonte, []);
  // Controle: sem a duplicata, a quinta pergunta fora do limite continua indo para a equipe.
  const cinco = comFaqs(['Tem wifi?', 'Sim.'], ['Tem som?', 'Sim.'], ['Tem DJ?', 'Sim.'], ['Tem TV?', 'Sim.'], ['Palco externo?', 'Sim.']);
  assert.deepEqual(semFonteFinal(cinco, 'Tem wifi? Tem som? Tem DJ? Tem TV? Palco externo?'), ['Palco externo']);
});

test('FAQ igualdade r5 (Astra r4 #3): símbolo de moeda conta na igualdade', () => {
  const euro = comFaq('Aceitam pagamento em €?', 'Sim.');
  casaInteira(euro, 'Aceitam pagamento em €?');
  casaInteira(euro, 'aceitam pagamento em  € ?');
  assert.deepEqual(ids(euro, 'Aceitam pagamento em £?'), []);
  assert.deepEqual(ids(euro, 'Aceitam pagamento em?'), []);
  assert.deepEqual(ids(comFaq('Aceitam US$?', 'Sim.'), 'Aceitam R$?'), []);
  casaInteira(comFaq('A entrada é R$50?', 'Sim.'), 'A entrada é R$ 50?');
});

test('FAQ igualdade r5 (Astra r4 #4): assunto que atravessa o fim da linha encaminhada vai inteiro', () => {
  assert.deepEqual(semFonteFinal(base, 'Quero saber se tem wi\nfi.'), ['Quero saber se tem wi fi']);
  assert.deepEqual(semFonteFinal(base, 'Quero saber se tem wi\nfi pra 30 pessoas.'), ['Quero saber se tem wi fi']);
  // O assunto que vem inteiro depois da linha não a atravessa: fica como parte própria da frase (regra da r4).
  assert.deepEqual(semFonteFinal(base, 'Quero saber se tem\nmanobrista.'), ['Quero saber se tem', 'manobrista']);
  // A palavra tem de terminar ali: "wi" + "fixo" não é wi-fi e a pendência fica como estava.
  assert.deepEqual(semFonteFinal(base, 'Quero saber se tem wi\nfixo.'), ['Quero saber se tem wi']);
  // Controle: a linha encaminhada não muda quando o assunto vem inteiro depois dela.
  assert.deepEqual(semFonteFinal(base, 'Tem elevador\npreciso de manobrista.'), ['Tem elevador', 'preciso de manobrista']);
});

test('FAQ igualdade r5 (Astra r4 #5): o corte em 120 caracteres nunca come a pergunta', () => {
  const texto = `${Array.from({ length: 13 }, () => 'boa tarde').join('\n')}\ntem manobrista?`;
  const lista = semFonteFinal(base, texto);
  assert.equal(lista.length, 1);
  // A pergunta vem inteira e, antes dela, só linhas inteiras (as 10 mais próximas cabem em 120 caracteres).
  assert.deepEqual(lista, [`${Array.from({ length: 10 }, () => 'boa tarde').join(' ')} tem manobrista`]);
  // Controle: com poucas linhas curtas, todas vão junto.
  assert.deepEqual(semFonteFinal(base, 'Onde\ntem outro wifi?'), ['Onde tem outro wifi']);
});

test('FAQ igualdade r5 (Astra r4 #6): pronome contraído não é conteúdo', () => {
  assert.deepEqual(ids(comFaq('Qual delas?', 'Sim.'), 'Qual delas?'), []);
  for (const sem of ['Qual dele?', 'Qual dela?', 'Qual deles?', 'Tem nela?']) assert.deepEqual(ids(comFaq(sem, 'Sim.'), sem), [], sem);
  casaInteira(comFaq('Qual delas tem elevador?', 'Sim.'), 'Qual delas tem elevador?');
});

test('FAQ igualdade r5 (Astra r4 #7): conteúdo contado por ponto de código e dígito de qualquer sistema', () => {
  assert.deepEqual(ids(comFaq('Tem 𐐀?', 'Sim.'), 'Tem 𐐀?'), []);
  casaInteira(comFaq('Até as ٨?', 'Sim.'), 'Até as ٨?');
  casaInteira(comFaq('Até as 8?', 'Sim.'), 'Até as 8?');
  assert.deepEqual(ids(comFaq('Até as 8?', 'Sim.'), 'Até as ٨?'), []);
});
