import test from 'node:test';
import assert from 'node:assert/strict';
import { avisoParcelaDepoisDoPrazo, avisoPrazoVencido, dataPrazoQuitacao, limiteQuitacaoPix, prazoQuitacaoValido } from './prazo-quitacao.ts';

test('prazo: dias civis antes da festa, virando mês e ano; nulo = sem regra; fora de 0 a 30 recusa', () => {
  assert.equal(dataPrazoQuitacao('2027-01-03', 7), '2026-12-27');
  assert.equal(dataPrazoQuitacao('2028-03-01', 1), '2028-02-29');
  assert.equal(dataPrazoQuitacao('2027-01-03', 0), '2027-01-03');
  for (const semRegra of [null, undefined]) assert.equal(dataPrazoQuitacao('2027-01-03', semRegra), null);
  for (const ruim of [-1, 31, 1.5, Number.NaN]) assert.throws(() => dataPrazoQuitacao('2027-01-03', ruim), RangeError);
  assert.deepEqual([0, 30, 31, -1, 2.5, '7', null].map(prazoQuitacaoValido), [true, true, false, false, false, false, false]);
});

test('limite: até o prazo; no próprio dia ainda vale; depois dele o limite é a festa', () => {
  assert.equal(limiteQuitacaoPix('2027-01-20', '2026-12-01', null), null);
  assert.deepEqual(limiteQuitacaoPix('2027-01-20', '2027-01-13', 7), { dias: 7, dataPrazo: '2027-01-13', dataLimite: '2027-01-13', prazoVencido: false });
  assert.deepEqual(limiteQuitacaoPix('2027-01-20', '2027-01-14', 7), { dias: 7, dataPrazo: '2027-01-13', dataLimite: '2027-01-20', prazoVencido: true });
});

test('limite: a exceção é decidida na assinatura; prazo que passou depois dela é prazoPerdido, com aviso próprio', () => {
  const perdido = limiteQuitacaoPix('2027-01-20', '2027-01-14', 7, '2027-01-10');
  assert.deepEqual(perdido, { dias: 7, dataPrazo: '2027-01-13', dataLimite: '2027-01-20', prazoVencido: false, prazoPerdido: true });
  assert.match(avisoPrazoVencido(perdido) ?? '', /\(13\/01\/2027\) passou depois da assinatura.*combinado com o cliente/);
  assert.deepEqual(limiteQuitacaoPix('2027-01-20', '2027-01-15', 7, '2027-01-14'), limiteQuitacaoPix('2027-01-20', '2027-01-15', 7), 'já passado na assinatura: exceção normal');
  assert.deepEqual(limiteQuitacaoPix('2027-01-20', '2027-01-13', 7, '2027-01-10'), limiteQuitacaoPix('2027-01-20', '2027-01-13', 7), 'no dia do prazo ainda vale');
});

test('aviso de prazo que já tinha passado na assinatura só informa, sem pedir conferência', () => {
  assert.match(avisoParcelaDepoisDoPrazo(['2027-01-20'], '2027-01-20', 7, '2027-01-14') ?? '', /^O prazo de quitação do Pix \(13\/01\/2027\) já tinha passado na assinatura/);
  for (const assinatura of ['2027-01-13', '2027-01-01', null, undefined]) assert.match(avisoParcelaDepoisDoPrazo(['2027-01-20'], '2027-01-20', 7, assinatura) ?? '', /combinado com o cliente/);
  assert.equal(avisoParcelaDepoisDoPrazo(['2027-01-13'], '2027-01-20', 7, '2027-01-14'), null);
});

test('avisos: só entre o prazo e a festa; nada em contrato antigo nem com data incompleta', () => {
  const festa = '2027-01-20';
  assert.equal(avisoParcelaDepoisDoPrazo(['2027-01-13'], festa, 7), null);
  assert.equal(avisoParcelaDepoisDoPrazo(['2027-01-19'], festa, null), null);
  assert.equal(avisoParcelaDepoisDoPrazo(['', '2027-01', '2027-01-21'], festa, 7), null);
  assert.match(avisoParcelaDepoisDoPrazo(['2027-01-14'], festa, 7)!, /^Uma parcela vence depois do prazo .*13\/01\/2027/);
  assert.match(avisoParcelaDepoisDoPrazo(['2027-01-14', festa], festa, 7)!, /^2 parcelas vencem/);
  assert.equal(avisoPrazoVencido(limiteQuitacaoPix(festa, '2027-01-13', 7)), null);
  assert.equal(avisoPrazoVencido(null), null);
  assert.match(avisoPrazoVencido(limiteQuitacaoPix(festa, '2027-01-14', 7))!, /13\/01\/2027\) já passou.*dia da festa/);
});
