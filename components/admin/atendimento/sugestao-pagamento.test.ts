import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mostrarSugestaoParcelamento, PERGUNTA_SUGERIDA_PARCELAMENTO } from './sugestao-pagamento.ts';

test('sugestão de parcelamento: aparece sem resposta de parcelas; some com ela ou no limite', () => {
  assert.equal(mostrarSugestaoParcelamento([], 30), true);
  // Resposta geral de pagamento não cobre as parcelas: a sugestão continua.
  assert.equal(mostrarSugestaoParcelamento([{ pergunta: 'Quais as formas de pagamento?' }], 30), true);
  assert.equal(mostrarSugestaoParcelamento([{ pergunta: PERGUNTA_SUGERIDA_PARCELAMENTO }], 30), false);
  assert.equal(mostrarSugestaoParcelamento([{ pergunta: 'Dá pra PARCELAR no cartão?' }], 30), false);
  assert.equal(mostrarSugestaoParcelamento([{ pergunta: 'Pago em quantas vezes?' }], 30), false);
  assert.equal(mostrarSugestaoParcelamento([{ pergunta: 'Tem estacionamento?' }], 1), false);
});
