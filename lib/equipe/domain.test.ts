import test from 'node:test';
import assert from 'node:assert/strict';
import {
  conflita, foraDoHorario, instanteSaoPaulo, intervaloLocal, janelaDaFesta, localSaoPaulo, precisaRevisar, previsto, refDoSnapshot,
  textoPrevisto, turnoLocal, turnoSugerido, veValores,
} from './domain.ts';

test('22h–02h conflita com 01h–03h do dia seguinte (America/Sao_Paulo)', () => {
  const noite = intervaloLocal('2026-12-19', '22:00', '02:00');
  const madrugada = intervaloLocal('2026-12-20', '01:00', '03:00');
  assert.equal(localSaoPaulo(noite.fim), '2026-12-20T02:00');
  assert.equal(conflita(noite, madrugada), true);
  assert.equal(conflita(madrugada, noite), true);
  // Sem a regra do dia seguinte, 22h–02h viraria um intervalo vazio/invertido e não conflitaria.
  assert.ok(noite.fim.getTime() > noite.inicio.getTime());
});

test('turnos encostados não conflitam; sobreposição de um minuto conflita', () => {
  const a = intervaloLocal('2026-12-19', '14:00', '18:00');
  const b = intervaloLocal('2026-12-19', '18:00', '22:00');
  const c = intervaloLocal('2026-12-19', '17:59', '22:00');
  assert.equal(conflita(a, b), false);
  assert.equal(conflita(b, a), false);
  assert.equal(conflita(a, c), true);
});

test('horário local de São Paulo vira o instante certo (UTC-3)', () => {
  assert.equal(instanteSaoPaulo('2026-12-19T22:00:00').toISOString(), '2026-12-20T01:00:00.000Z');
  assert.deepEqual(turnoLocal('2026-12-31', '23:00', '01:00'), { inicio: '2026-12-31T23:00:00', fim: '2027-01-01T01:00:00' });
});

test('previsto honesto: zero, desconhecido e vaga descoberta são separados; desconhecido nunca vira zero', () => {
  const p = previsto([
    { encerrada: false, titular: { valorCentavos: 18000 } },
    { encerrada: false, titular: { valorCentavos: 22000 } },
    { encerrada: false, titular: { valorCentavos: null } },
    { encerrada: false, titular: null },
    { encerrada: true, titular: { valorCentavos: 99900 } },
  ]);
  assert.deepEqual(p, { conhecidoCentavos: 40000, vagasComValor: 2, vagasZero: 0, vagasSemValor: 1, vagasDescobertas: 1 });
  assert.equal(textoPrevisto(p), 'R$ 400 conhecidos · 1 vaga sem valor · 1 vaga descoberta');
  const comZero = previsto([{ encerrada: false, titular: { valorCentavos: 0 } }, { encerrada: false, titular: { valorCentavos: null } }]);
  assert.equal(comZero.vagasZero, 1);
  assert.equal(comZero.vagasSemValor, 1);
  assert.equal(textoPrevisto(comZero), 'R$ 0 conhecidos · 1 vaga a R$ 0 · 1 vaga sem valor');
});

test('fora do horário: sem interseção com a festa avisa; sem horário no contrato não avisa', () => {
  const ref = refDoSnapshot({ evento: { data: '2026-12-19', horarioInicio: '15:00', horarioFim: '19:00' } });
  const janela = janelaDaFesta(ref);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-19', '13:00', '16:00'), janela), false);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-19', '19:00', '21:00'), janela), true);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-20', '15:00', '19:00'), janela), true);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-20', '15:00', '19:00'), janelaDaFesta(refDoSnapshot({ evento: { data: '2026-12-19' } }))), false);
});

test('remarcação: data ou horário diferentes pedem revisão; turno ajustado à mão não importa', () => {
  const ref = { data: '2026-12-19', inicio: '15:00', fim: '19:00' };
  assert.equal(precisaRevisar({ data: '2026-12-19', inicio: '15:00:00', fim: '19:00:00' }, ref), false);
  assert.equal(precisaRevisar({ data: '2026-12-19', inicio: '15:00', fim: '19:00' }, { ...ref, data: '2026-12-26' }), true);
  assert.equal(precisaRevisar({ data: '2026-12-19', inicio: '15:00', fim: '19:00' }, { ...ref, inicio: '16:00' }), true);
  const turno = intervaloLocal('2026-12-19', '13:30', '20:00');
  const sug = turnoSugerido(turno, { data: '2026-12-19', inicio: '15:00', fim: '19:00' }, { data: '2026-12-26', inicio: '16:00', fim: '20:00' })!;
  assert.equal(localSaoPaulo(sug.inicio), '2026-12-26T14:30');
  assert.equal(localSaoPaulo(sug.fim), '2026-12-26T21:00');
});

test('só a Gestão vê valores', () => {
  assert.equal(veValores('REPRESENTANTE_AUTORIZADO'), true);
  for (const p of ['OPERADOR', 'COLABORADOR', '', 'representante_autorizado']) assert.equal(veValores(p), false);
});
