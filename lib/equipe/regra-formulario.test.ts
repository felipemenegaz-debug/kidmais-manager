import test from 'node:test';
import assert from 'node:assert/strict';
import { textoFaixa, textoFaixaConvidados } from './faixa-texto.ts';
import { ateParaCampo, conferirFormulario, ehUltima, erroDaFaixaCom, inicioDaProxima, nomeDaFaixa, type FaixaForm, type FormRegra } from './regra-formulario.ts';

// M02-F1c.3: formulário da regra — faixa sem teto, erros presos ao campo e prévia só com as faixas sem erro.
const PACOTE = '11111111-1111-4111-8111-111111111111', REGRA = '33333333-3333-4333-8333-333333333333';
const faixa = (id: string, de: string, ate: string, monitor = '1'): FaixaForm => ({ id, de, ate, qtd: { m: monitor } });
const form = (faixas: FaixaForm[], funcoes: FormRegra['funcoes'] = [{ id: 'm', rotulo: 'Monitor', antes: '60', depois: '60', valor: '' }]): FormRegra => ({ regraId: REGRA, revisao: 3, funcoes, faixas });
const conferir = (f: FormRegra) => conferirFormulario(PACOTE, f, true);
const erros = (f: FormRegra) => conferir(f).erros.map((e) => [e.alvo, e.campo, e.texto]);

test('texto da faixa: números, campos em branco e sem teto', () => {
  assert.equal(textoFaixa({ de: 1, ate: 50 }), 'de 1 a 50');
  assert.equal(textoFaixa({ de: 51, ate: 32767 }), 'de 51 em diante');
  assert.equal(textoFaixa({ de: '51', ate: null }), 'de 51 em diante');
  assert.equal(textoFaixa({ de: '51', ate: '' }), 'de 51 a ?');
  assert.equal(textoFaixa({ de: ' ', ate: '' }), 'de ? a ?');
  assert.equal(textoFaixa({ de: 0, ate: 0 }), 'de 0 a 0');
  assert.equal(textoFaixaConvidados({ de: 1, ate: 50 }), 'de 1 a 50 convidados');
  assert.equal(textoFaixaConvidados({ de: 51, ate: 32767 }), 'de 51 em diante');
});

test('Até vazio só vale na faixa de maior início e vai ao servidor como número; 32767 lido volta vazio', () => {
  const ok = form([faixa('b', '51', '', '3'), faixa('a', '1', '50')]);
  assert.deepEqual(erros(ok), []);
  assert.deepEqual(conferir(ok).envio?.faixas.map((f) => [f.de, f.ate]), [[51, 32767], [1, 50]]);
  assert.deepEqual([conferir(ok).envio?.regraId, conferir(ok).envio?.revisao], [REGRA, 3], 'a regra e a revisão lidas voltam no envio');
  assert.equal(nomeDaFaixa(ok.faixas[0], ok.faixas), 'Faixa de 51 em diante');
  assert.equal(ateParaCampo(32767), ''); assert.equal(ateParaCampo(50), '50');

  const meio = form([faixa('a', '1', '50'), faixa('b', '51', ''), faixa('c', '81', '120')]);
  assert.deepEqual(erros(meio), [['b', 'ate', 'Faixa de 51 a ?: preencha o Até. Só a última faixa pode ficar sem ele.']]);
  assert.equal(conferir(meio).envio, null, 'não salva');
  assert.equal(nomeDaFaixa(meio.faixas[1], meio.faixas), 'Faixa de 51 a ? convidados');
  assert.deepEqual(conferir(meio).previa?.faixas.map((f) => f.de), [1, 81], 'a prévia fica com as outras');

  const duas = form([faixa('a', '1', ''), faixa('b', '51', '')]);
  assert.deepEqual(erros(duas).map((e) => e.slice(0, 2)), [['a', 'ate']], 'duas abertas: a de menor início está errada');
  assert.equal(ehUltima(duas.faixas[0], duas.faixas), false); assert.equal(ehUltima(duas.faixas[1], duas.faixas), true);
});

test('cada erro no seu campo, na ordem da tela, sem um esconder o outro', () => {
  assert.deepEqual(erros(form([faixa('a', '', ''), faixa('b', '1', '5x'), faixa('c', '90', '80'), faixa('d', '100', '120', '100')])), [
    ['a', 'de', 'Faixa de ? a ?: preencha o De.'],
    ['b', 'ate', 'Faixa de 1 a 5x: o Até é um número inteiro de convidados, até 32767.'],
    ['c', 'ate', 'Faixa de 90 a 80: o fim precisa ser maior ou igual ao início.'],
    ['d', 'qtd-m', 'Faixa de 100 a 120: a quantidade de Monitor vai de 0 a 99.'],
  ]);
  assert.deepEqual(erros(form([faixa('a', '1', '50'), faixa('b', '50', '80')])),
    [['b', 'de', 'As faixas de 1 a 50 e de 50 a 80 se sobrepõem. Cada número de convidados cabe em uma faixa só.']]);
  assert.deepEqual(erros(form([faixa('a', '1', '40000')])).map((e) => e[1]), ['ate'], 'acima do teto do banco');
  assert.deepEqual(erros(form([faixa('a', '1', '50', '61')])), [['a', 'qtd-m', 'Faixa de 1 a 50: no máximo 60 vagas por festa, somando todas as funções.']]);
  const fn = (id: string, rotulo: string, antes = '60', depois = '60', valor = '') => ({ id, rotulo, antes, depois, valor });
  const f = conferir(form([], [fn('x', ''), fn('y', 'Garçom', 'a', '721'), fn('z', ' garçom ', '720', '719', '1.234')]));
  assert.deepEqual(f.erros.map((e) => [e.alvo, e.campo]), [['x', 'rotulo'], ['y', 'antes'], ['y', 'depois'], ['z', 'depois'], ['z', 'valor']]);
  assert.equal(f.previa, null, 'função com erro: sem prévia');
  assert.match(conferir(form([], [fn('y', 'Garçom'), fn('z', ' garçom ')])).erros[0].texto, /aparece duas vezes/);
});

test('início da próxima faixa e erro da faixa em que os convidados cairiam', () => {
  assert.equal(inicioDaProxima([]), '1');
  assert.equal(inicioDaProxima([faixa('a', '1', '50')]), '51');
  assert.equal(inicioDaProxima([faixa('a', '1', '50'), faixa('b', '51', '')]), '', 'depois de "em diante" não há próxima: a pessoa escolhe');
  const f = form([faixa('a', '1', '50'), faixa('b', '51', ''), faixa('c', '100', '90')]);
  const e = conferir(f).erros;
  assert.match(erroDaFaixaCom(80, f.faixas, e)!, /^Faixa de 51 a \?: preencha o Até/);
  assert.equal(erroDaFaixaCom(0, f.faixas, e), null);
  assert.match(erroDaFaixaCom(95, f.faixas, e)!, /^Faixa de 51 a \?/);
  assert.equal(erroDaFaixaCom(500, f.faixas, e), null, 'o Até em branco não passa da faixa seguinte');
});
