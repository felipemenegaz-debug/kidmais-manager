import assert from 'node:assert/strict';
import test from 'node:test';
import { comFraseDaCampanha, fraseDaCampanha, pacoteDaCampanha } from './campanha.ts';
import { CANAIS_CAMPANHA } from '../../../marketing/campanhas.ts';

const PACOTES = [{ nome: 'Ouro' }, { nome: 'Ouro Plus' }, { nome: 'Pacote Safári' }, { nome: 'Festa' }, { nome: 'Dupla' }, { nome: 'dupla' }];

test('pacote: só o que a campanha diz com "pacote <nome>" até o fim do trecho, com o nome do catálogo', () => {
  for (const [campanha, esperado] of [
    ['Google - Pacote Ouro - junho', 'Ouro'], ['Promoção imperdível do pacote OURO PLUS', 'Ouro Plus'], ['Pacote safari (Instagram)', 'Pacote Safári'],
    // Não dá para ter certeza: nenhum pacote.
    ['Ouro', null], ['Festa junina', null], ['Pacote Festa completa', null], ['Pacote Ouro 50% de desconto', null], ['Pacote Prata', null],
    ['Pacote Ouro / Pacote Safári', null], ['Pacote dupla', null], ['superpacote ouro', null], ['', null], ['pacote', null],
  ] as const) assert.equal(pacoteDaCampanha(campanha, PACOTES), esperado, campanha);
  assert.equal(pacoteDaCampanha('Pacote Ouro', []), null);
  assert.equal(pacoteDaCampanha('pacote', [{ nome: 'Pacote' }, { nome: '!!!' }]), null);
});

test('frase: fixa por canal, uma linha, sem preço nem promoção', () => {
  for (const canal of CANAIS_CAMPANHA) {
    const f = fraseDaCampanha(canal, null);
    assert.match(f, /^Que bom que você chegou [^\n]+\.$/, canal);
    assert.doesNotMatch(f, /R\$|%|desconto|promo|grátis|\d/i, canal);
  }
  assert.equal(fraseDaCampanha('GOOGLE', 'Ouro', true), 'Que bom que você chegou pelo nosso anúncio no Google, sobre o pacote Ouro.');
  assert.equal(fraseDaCampanha('GOOGLE', 'Pacote Safári'), 'Que bom que você chegou pelo Google, sobre o Pacote Safári.');
  for (const canal of CANAIS_CAMPANHA) assert.equal(/anúncio/.test(fraseDaCampanha(canal, null, true)), canal === 'GOOGLE', `${canal}: só o clique de anúncio do Google autoriza dizer "anúncio"`);
});

test('composição: dentro da apresentação, ou num parágrafo antes; o resto da resposta não muda', () => {
  const f = 'Que bom.';
  assert.equal(comFraseDaCampanha('Olá! Sou o Wall-e, agente do Buffet.\n\nResposta $& $1', f), 'Olá! Que bom. Sou o Wall-e, agente do Buffet.\n\nResposta $& $1');
  assert.equal(comFraseDaCampanha('Boa tarde! Tudo bem, e você? Sou o Wall-e, agente.', f), 'Boa tarde! Tudo bem, e você? Que bom. Sou o Wall-e, agente.');
  assert.equal(comFraseDaCampanha('Boa tarde!\n\nResposta', f), 'Que bom.\n\nBoa tarde!\n\nResposta');
  assert.equal(comFraseDaCampanha('Resposta', f), 'Que bom.\n\nResposta');
});
