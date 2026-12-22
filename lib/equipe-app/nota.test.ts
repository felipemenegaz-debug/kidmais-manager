import test from 'node:test';
import assert from 'node:assert/strict';
import { fatosDaNota } from './historico-texto.ts';
import { desdeQuando, notaDe, pontosDa, situacaoDa, type EscalaDaNota, type Tipo } from './nota.ts';

const H = 3_600_000, D = 24 * H, AGORA = new Date('2026-12-22T12:00:00Z');
const em = (ms: number) => new Date(AGORA.getTime() + ms);
let n = 0;
const escala = (x: Partial<EscalaDaNota> = {}): EscalaDaNota => ({ festa: 'f' + ++n, entrouEm: em(-900 * D), inicio: em(-10 * D), fim: em(-10 * D + 5 * H), saiuEm: null, cancelada: false, emRevisao: false, antiga: false, fato: null, ...x });
const fato = (tipo: Tipo, antes: number | null = null, contestado = false, x: Partial<EscalaDaNota> = {}) => { const e = escala(x); return { ...e, fato: { tipo, avisadoEm: antes === null ? null : new Date(e.inicio.getTime() - antes), contestado } }; };
const pontos = (e: EscalaDaNota) => [pontosDa(e, 'PESSOA', AGORA), pontosDa(e, 'BUFFET', AGORA)];

test('sem registro: 3 dias depois do fim conta como cumprida; antes disso espera', () => {
  const no = (fim: number, x: Partial<EscalaDaNota> = {}) => situacaoDa(escala({ inicio: em(fim - 5 * H), fim: em(fim), ...x }), AGORA);
  assert.deepEqual([no(-3 * D), no(-3 * D + 1), no(-1), no(1)], ['CUMPRIU', 'AGUARDANDO', 'AGUARDANDO', 'MARCADA']);
  assert.deepEqual(pontos(escala()), [5, 5]);
  assert.deepEqual([no(-9 * D, { cancelada: true }), no(-9 * D, { emRevisao: true }), no(-9 * D, { antiga: true }), no(-9 * D, { saiuEm: em(-20 * D) }), no(9 * D, { saiuEm: em(-D) })],
    ['FESTA_CANCELADA', 'EM_REVISAO', 'SEM_REGISTRO', 'SAIU', 'SAIU']);
  for (const x of [{ cancelada: true }, { emRevisao: true }, { antiga: true }, { saiuEm: em(-20 * D) }]) assert.deepEqual(pontos(escala(x)), [null, null]);
  // Escalada só depois do fim: não cumpre sozinha. Durante o turno, cumpre.
  assert.deepEqual([situacaoDa(escala({ entrouEm: em(-10 * D + 5 * H) }), AGORA), situacaoDa(escala({ entrouEm: em(-10 * D + 4 * H) }), AGORA)], ['ENTROU_DEPOIS', 'CUMPRIU']);
  // Tirada da escala só depois da festa: trabalhou.
  assert.equal(situacaoDa(escala({ saiuEm: em(-D) }), AGORA), 'CUMPRIU');
});

test('pontos por antecedência, iguais dos dois lados, cada cancelamento só na nota de quem cancelou', () => {
  const casos: [number, number | null][] = [[7 * D + 1, null], [7 * D, 3], [48 * H, 3], [48 * H - 1, 1], [1, 1], [0, 0], [-H, 0]];
  for (const [antes, p] of casos) {
    assert.deepEqual(pontos(fato('DESISTIU', antes)), [p, null], 'desistiu ' + antes);
    assert.deepEqual(pontos(fato('DISPENSADO_PELO_BUFFET', antes)), [null, p], 'dispensado ' + antes);
  }
  assert.deepEqual([pontos(fato('FALTA_SEM_AVISO')), pontos(fato('MOTIVO_ACEITO')), pontos(fato('CUMPRIU'))], [[0, null], [null, null], [5, 5]]);
  assert.deepEqual(pontos(fato('FALTA_SEM_AVISO', null, true)), [null, null], 'contestado espera a resposta');
});

test('nota: média com uma casa, só a partir de 5 festas e só dos últimos 12 meses', () => {
  const boas = (n: number) => Array.from({ length: n }, () => escala());
  assert.deepEqual([notaDe(boas(4), 'PESSOA', AGORA).nota, notaDe(boas(5), 'PESSOA', AGORA).nota], [null, 5]);
  const mista = [...boas(4), fato('FALTA_SEM_AVISO'), fato('DESISTIU', 3 * D), fato('DESISTIU', H), fato('DESISTIU', 9 * D), fato('FALTA_SEM_AVISO', null, true), fato('DISPENSADO_PELO_BUFFET', H)];
  assert.deepEqual(notaDe(mista, 'PESSOA', AGORA), { nota: 3.4, festas: 7, escalas: 7, fatos: { cumpridas: 4, faltas: 1, cancelamentos: 2, emCimaDaHora: 1, contestadas: 1 } });
  assert.deepEqual(notaDe(mista, 'BUFFET', AGORA), { nota: 4.2, festas: 5, escalas: 5, fatos: { cumpridas: 4, faltas: 0, cancelamentos: 1, emCimaDaHora: 1, contestadas: 0 } });
  const limite = desdeQuando(AGORA), noAno = (d: number) => escala({ inicio: new Date(limite.getTime() + d), fim: new Date(limite.getTime() + d + 5 * H) });
  assert.equal(limite.toISOString(), '2025-12-22T12:00:00.000Z');
  assert.deepEqual(notaDe([noAno(-1), noAno(0)], 'PESSOA', AGORA).festas, 1);
});

test('mínimo de 5 festas diferentes: uma festa com cinco pessoas é uma festa, e a média segue por escala', () => {
  const na = (festa: string, k: number) => Array.from({ length: k }, () => escala({ festa }));
  const uma = notaDe(na('a', 5), 'BUFFET', AGORA), quatro = notaDe(['a', 'b', 'c', 'd'].flatMap(f => na(f, 3)), 'BUFFET', AGORA);
  assert.deepEqual([uma.nota, uma.festas, uma.escalas, quatro.nota], [null, 1, 5, null]);
  assert.equal(fatosDaNota(uma, 'BUFFET'), '5 escalas em 1 festa: 5 cumpridas.');
  const cinco = notaDe([...['a', 'b', 'c', 'd'].flatMap(f => na(f, 3)), fato('DISPENSADO_PELO_BUFFET', 0)], 'BUFFET', AGORA);
  assert.deepEqual([cinco.nota, cinco.festas, cinco.escalas], [4.6, 5, 13]);
  assert.equal(fatosDaNota(cinco, 'BUFFET'), '13 escalas em 5 festas: 12 cumpridas, 1 dispensa (1 com menos de 48 horas).');
  assert.equal(fatosDaNota(notaDe([escala()], 'PESSOA', AGORA), 'PESSOA'), '1 festa cumprida.');
  const comContestada = { nota: null, festas: 3, escalas: 5, fatos: { cumpridas: 5, faltas: 0, cancelamentos: 0, emCimaDaHora: 0, contestadas: 1 } };
  assert.equal(fatosDaNota(comContestada, 'PESSOA'), '5 escalas em 3 festas: 5 cumpridas. 1 contestação sem resposta, fora da conta.');
});

test('festa que ainda não aconteceu não entra; o corte de 12 meses nunca anda para trás', () => {
  const futura = fato('DESISTIU', 60 * H, false, { inicio: em(48 * H), fim: em(53 * H) });
  assert.deepEqual([pontos(futura), notaDe([escala(), escala(), escala(), escala(), futura], 'PESSOA', AGORA).nota], [[null, null], null]);
  assert.equal(pontosDa(futura, 'PESSOA', em(48 * H)), 3);
  const contestada = fato('DESISTIU', 60 * H, true, { inicio: em(48 * H), fim: em(53 * H) });
  assert.equal(notaDe([contestada], 'PESSOA', AGORA).fatos.contestadas, 0, 'fora do placar até o dia da festa');
  const cortes = ['2028-02-28T23:59:00Z', '2028-02-29T00:00:00Z', '2028-02-29T23:59:00Z', '2028-03-01T00:00:00Z', '2028-03-01T00:01:00Z'].map(x => desdeQuando(new Date(x)).toISOString().slice(0, 16));
  assert.deepEqual(cortes, ['2027-02-28T23:59', '2027-03-01T00:00', '2027-03-01T00:00', '2027-03-01T00:00', '2027-03-01T00:01']);
  assert.deepEqual([...cortes].sort(), cortes);
});
