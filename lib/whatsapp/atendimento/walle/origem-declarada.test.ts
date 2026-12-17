import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretarEscolha, lerMenu, montarMenu, textoMenu } from './origem-declarada.ts';

const canais = ['GOOGLE', 'INSTAGRAM', 'FACEBOOK', 'OUTRO', 'INDICACAO', 'P_INTERNO'];
const menu = montarMenu(['GOOGLE', 'GOOGLE', 'P_INTERNO'], canais);

test('exibe uma opção por canal ativo, sem nomes internos ou canais desativados', () => {
  assert.deepEqual(menu.opcoes, ['GOOGLE', 'INDICACAO', 'OUTRO']);
  assert.doesNotMatch(textoMenu(menu), /P_INTERNO|Instagram|Facebook/);
  assert.deepEqual(montarMenu([], canais).opcoes, ['INSTAGRAM', 'GOOGLE', 'FACEBOOK', 'INDICACAO', 'OUTRO']);
  assert.deepEqual(montarMenu(['INSTAGRAM'], ['GOOGLE']).opcoes, ['GOOGLE']);
  assert.equal(lerMenu({ opcoes: ['GOOGLE', 'GOOGLE'] }), null);
  assert.equal(lerMenu({ opcoes: ['P_INTERNO'] }), null);
  assert.equal(lerMenu({ opcoes: ['GOOGLE'], outro: true }), null);
});

test('respeita a ordem que a pessoa recebeu, o nome, a recusa e o texto de Outro', () => {
  for (const s of ['a', 'A.', 'Google', 'Pelo Google!']) assert.deepEqual(interpretarEscolha(menu, s), { codigo: 'GOOGLE' });
  assert.deepEqual(interpretarEscolha(menu, 'indicacao'), { codigo: 'INDICACAO' });
  assert.equal(interpretarEscolha(menu, 'Prefiro não informar'), 'pular');
  assert.deepEqual(interpretarEscolha(menu, 'Outro: Google'), { codigo: 'GOOGLE' });
  assert.equal(interpretarEscolha(menu, 'C'), 'especificar');
  assert.equal(interpretarEscolha(menu, 'Outro'), 'especificar');
  assert.equal(interpretarEscolha(menu, 'Instagram'), null);
  assert.equal(interpretarEscolha(menu, 'rádio local'), null);
  const radio = { codigo: 'OUTRO', detalhe: 'rádio local' };
  assert.deepEqual(interpretarEscolha(menu, 'Outro: rádio local'), radio);
  assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, 'rádio local'), radio);
});

test('data, convidados, preço, comandos e dados sensíveis não são uma declaração de origem', () => {
  for (const s of ['1', '50', '12/07', 'sim', 'outra data', 'Google, quanto custa?', 'PARAR', 'Quero falar com atendente',
    'me liga depois', 'pacotes', 'quanto custa?', 'quanto custa', 'à tarde', 'Tem disponibilidade', 'cinquenta pessoas', 'https://exemplo.com', 'contato@exemplo.com', 'Outro: 12345678900']) {
    assert.equal(interpretarEscolha(menu, s), null, s);
    assert.equal(interpretarEscolha({ ...menu, outro: true }, s), null, s);
  }
});

test('Outro não absorve dados pessoais, reclamação ou orçamento, mesmo com o prefixo', () => {
  for (const texto of ['quinze de julho', 'seremos oitenta', 'me cobraram em dobro', 'meu filho se chama João da Silva',
    'minha filha é Ana', 'amiga Julia', 'Rádio da cidade mas quero reclamar', 'na escola do Pedro']) {
    assert.equal(interpretarEscolha(menu, 'Outro: ' + texto), null, texto);
    assert.equal(interpretarEscolha({ ...menu, outro: true }, texto), null, texto);
  }
  for (const texto of ['TikTok', 'Vi um panfleto na escola', 'Grupo de mães do WhatsApp'])
    assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, texto), { codigo: 'OUTRO', detalhe: texto });
});
