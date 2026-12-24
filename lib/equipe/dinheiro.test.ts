import test from 'node:test';
import assert from 'node:assert/strict';
import { centavosParaCampo, lerValorEmReais, MAX_CENTAVOS, MSG_VALOR_ALTO, MSG_VALOR_AMBIGUO, MSG_VALOR_INVALIDO } from './dinheiro.ts';

const centavos = (t: string) => { const r = lerValorEmReais(t); assert.ok(r.ok, `${t}: ${!r.ok ? r.erro : ''}`); return r.centavos; };
const erro = (t: string) => { const r = lerValorEmReais(t); assert.ok(!r.ok, `${t} deveria recusar`); return r.erro; };

test('C4: 180,50 e 180.50 viram R$ 180,50 (nunca R$ 18.050,00); 1.234,56 com milhar', () => {
  assert.equal(centavos('180,50'), 18050);
  assert.equal(centavos('180.50'), 18050);
  assert.equal(centavos('180,5'), 18050);
  assert.equal(centavos('180'), 18000);
  assert.equal(centavos('1.234,56'), 123456);
  assert.equal(centavos('1234,56'), 123456);
  assert.equal(centavos('R$ 1.234,56'), 123456);
  assert.equal(centavos(' 220 '), 22000);
  assert.equal(centavos('0'), 0);
});

test('C4: vazio é desconhecido (null), nunca zero', () => {
  assert.equal(centavos(''), null);
  assert.equal(centavos('   '), null);
  assert.deepEqual(lerValorEmReais(null), { ok: true, centavos: null });
});

test('C4: ambíguo e inválido são recusados com mensagem', () => {
  for (const t of ['1.234', '1.234.567', '1,234.50', '1.2.3', '180,505', '180.505', '1,2,3']) assert.equal(erro(t), MSG_VALOR_AMBIGUO, t);
  for (const t of ['abc', '-10', '10 reais', '1e3']) assert.equal(erro(t), MSG_VALOR_INVALIDO, t);
  assert.equal(erro('1000000,00'), MSG_VALOR_ALTO);
  assert.equal(centavos('999999,99'), MAX_CENTAVOS);
});

test('C4: o campo de edição volta no formato aceito (ida e volta sem mudar o valor)', () => {
  for (const c of [0, 5, 18050, 18000, 123456, MAX_CENTAVOS]) assert.equal(centavos(centavosParaCampo(c)), c);
  assert.equal(centavosParaCampo(18050), '180,50');
  assert.equal(centavosParaCampo(null), '');
});
