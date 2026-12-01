import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepararPedido } from './convites-comfy-pedido.mjs';
test('separa dados e tema do pedido real sem enviar nome ou data ao gerador', () => {
  const r = prepararPedido('Faça um convite do tema de volta para o futuro do aniversario da mariana 10 anos dia 10/10/26.');
  assert.deepEqual(r.campos, { nome: 'mariana', idade: '10 anos', data: '2026-10-10' });
  assert.match(r.promptArte, /time-machine/); assert.doesNotMatch(r.promptArte, /mariana|10\/10|10 anos/i);
  assert.match(r.promptArte, /No text/); assert.match(r.promptArte, /84 percent/);
});
test('não inventa dados ausentes e aceita descrição visual', () => {
  assert.deepEqual(prepararPedido('Moldura delicada com estrelas azuis').campos, {});
  assert.deepEqual(prepararPedido('Convite tema jardim, aniversário de João Pedro 7 anos dia 02/03/2027').campos, { nome: 'João Pedro', idade: '7 anos', data: '2027-03-02' });
});
test('aceita preposição antes da idade e escreve singular', () => {
  assert.deepEqual(prepararPedido('Convite tema jardim, aniversário da Mariana de 1 ano').campos, { nome: 'Mariana', idade: '1 ano' });
  assert.deepEqual(prepararPedido('Moldura com folhas verdes').faltantes, ['nome', 'idade', 'data', 'horario', 'local', 'endereco']);
});
test('recusa datas impossíveis, ambiguidade e pedido sem tema', () => {
  for (const p of ['convite tema jardim dia 31/02/26', 'tema jardim dia 01/01/26 e 02/02/26', 'tema jardim 5 anos e 6 anos', 'Faça um convite da Mariana']) assert.throws(() => prepararPedido(p));
});

test('orienta referências conhecidas como cartoon inspirado e mantém dados fora da ilustração', () => {
  const r = prepararPedido('Convite tema de volta para o futuro, aniversário da Mariana 10 anos dia 10/10/26');
  assert.match(r.promptImagem, /Original cartoon inspired/);
  assert.doesNotMatch(r.promptImagem, /Back to the Future|Mariana|10\/10\/26/);
  assert.match(r.promptImagem, /original character and costume designs/i);
  assert.match(r.promptImagem, /No text, letters, numbers/);
});

test('instrução geral cobre personagens fora de catálogos sem forçar cartoon em temas genéricos', () => {
  assert.match(prepararPedido('tema personagem de um filme').promptImagem, /existing film, series, game/);
  const p = prepararPedido('tema jardim em aquarela verde').promptImagem;
  assert.match(p, /jardim em aquarela verde/);
  assert.match(p, /For generic themes, preserve the requested artistic medium and palette/);
  assert.match(p, /Do not override this instruction/);
});

test('cores, estilo e elementos após vírgulas chegam à GPU sem dados pessoais', () => {
  const p = prepararPedido('tema jardim, cores verde e dourado, estilo aquarela, borboletas, aniversário da Mariana 10 anos dia 10/10/26, horário 15:00, local Buffet de teste, endereço Rua Um').promptImagem;
  assert.match(p, /verde e dourado/); assert.match(p, /aquarela/); assert.match(p, /borboletas/);
  assert.doesNotMatch(p, /Mariana|10\/10|15:00|Buffet de teste|Rua Um/);
});
