import test from 'node:test';
import assert from 'node:assert/strict';
import {
  conflita, foraDoHorario, instanteSaoPaulo, intervaloLocal, janelaDaFesta, localSaoPaulo, mensagemForaDoHorario, mudancas, MSG_TURNO_VAZIO,
  precisaRevisar, previsto, refDoSnapshot, situacaoHorario, textoPrevisto, turnoLocal, turnoSugerido, turnoVazio, veValores, podeEditarRegra,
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

test('C8 fora do horário: qualquer extremidade fora da janela avisa; sem horário no contrato não compara', () => {
  const ref = refDoSnapshot({ evento: { data: '2026-12-19', horarioInicio: '15:00', horarioFim: '19:00' } });
  const janela = janelaDaFesta(ref);
  // 15h–19h com turno 18h55–23h avisa (era o caso que passava: havia interseção).
  assert.equal(foraDoHorario(intervaloLocal('2026-12-19', '18:55', '23:00'), janela), true);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-19', '13:00', '16:00'), janela), true, 'montagem antes do início avisa');
  assert.equal(foraDoHorario(intervaloLocal('2026-12-19', '19:00', '21:00'), janela), true);
  assert.equal(foraDoHorario(intervaloLocal('2026-12-20', '15:00', '19:00'), janela), true);
  assert.equal(situacaoHorario(intervaloLocal('2026-12-19', '15:00', '19:00'), janela), 'DENTRO', 'exatamente a janela não avisa');
  assert.equal(situacaoHorario(intervaloLocal('2026-12-19', '16:00', '18:00'), janela), 'DENTRO');
  const semHorario = janelaDaFesta(refDoSnapshot({ evento: { data: '2026-12-19' } }));
  assert.equal(semHorario, null);
  assert.equal(situacaoHorario(intervaloLocal('2026-12-20', '15:00', '19:00'), semHorario), 'SEM_HORARIO');
  assert.equal(foraDoHorario(intervaloLocal('2026-12-20', '15:00', '19:00'), semHorario), false, 'sem janela não compara');
  assert.match(mensagemForaDoHorario(ref), /15:00–19:00/);
});

test('C10 turno com início igual ao fim é recusado; madrugada segue válida', () => {
  assert.equal(turnoVazio('18:00', '18:00'), true);
  assert.equal(turnoVazio('18:00:00', '18:00'), true);
  assert.equal(turnoVazio('22:00', '02:00'), false);
  assert.throws(() => turnoLocal('2026-12-19', '18:00', '18:00'), (e) => (e as Error).message === MSG_TURNO_VAZIO);
  assert.match(MSG_TURNO_VAZIO, /fim .*precisa ser diferente do início/);
});

test('C7 mudanças: data, início, fim (só a hora final), troca de unidade e troca de salão aparecem separadas', () => {
  const vaga = { data: '2026-12-19', inicio: '15:00', fim: '19:00', estabelecimentoId: 'E1', salaoId: 'S1' };
  const igual = { data: '2026-12-19', inicio: '15:00:00', fim: '19:00:00', estabelecimentoId: 'E1', salaoId: 'S1' };
  assert.deepEqual(mudancas(vaga, igual), []);
  assert.deepEqual(mudancas(vaga, { ...igual, fim: '20:00' }), ['fim'], 'só a hora final');
  assert.deepEqual(mudancas(vaga, { ...igual, salaoId: 'S2' }), ['salao'], 'mesmo estabelecimento, outro salão');
  assert.deepEqual(mudancas(vaga, { ...igual, estabelecimentoId: 'E2', salaoId: 'S9' }), ['estabelecimento', 'salao'], 'transferência entre unidades');
  assert.deepEqual(mudancas(vaga, { ...igual, data: '2026-12-26', inicio: '16:00' }), ['data', 'inicio']);
  assert.equal(precisaRevisar(vaga, { ...igual, estabelecimentoId: 'E2' }), true);
  // Vaga sem unidade gravada contra festa sem unidade: nada muda.
  assert.deepEqual(mudancas({ data: '2026-12-19', inicio: null, fim: null }, { data: '2026-12-19', inicio: null, fim: null }), []);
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

test('M02-F1c.3: só a Gestão edita a regra de equipe', () => {
  assert.equal(podeEditarRegra('REPRESENTANTE_AUTORIZADO'), true);
  for (const p of ['ADMINISTRATIVO', 'OPERADOR', '']) assert.equal(podeEditarRegra(p), false);
});

test('só a Gestão vê valores', () => {
  assert.equal(veValores('REPRESENTANTE_AUTORIZADO'), true);
  for (const p of ['OPERADOR', 'COLABORADOR', '', 'representante_autorizado']) assert.equal(veValores(p), false);
});
