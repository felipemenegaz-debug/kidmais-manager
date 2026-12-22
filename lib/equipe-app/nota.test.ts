import test from 'node:test';
import assert from 'node:assert/strict';
import { desdeQuando, notaDe, pontosDa, situacaoDa, type EscalaDaNota, type Tipo } from './nota.ts';

const H = 3_600_000, D = 24 * H, AGORA = new Date('2026-12-22T12:00:00Z');
const em = (ms: number) => new Date(AGORA.getTime() + ms);
const escala = (x: Partial<EscalaDaNota> = {}): EscalaDaNota => ({ inicio: em(-10 * D), fim: em(-10 * D + 5 * H), saiuEm: null, cancelada: false, emRevisao: false, antiga: false, fato: null, ...x });
const fato = (tipo: Tipo, antes: number | null = null, contestado = false, x: Partial<EscalaDaNota> = {}) => { const e = escala(x); return { ...e, fato: { tipo, avisadoEm: antes === null ? null : new Date(e.inicio.getTime() - antes), contestado } }; };
const pontos = (e: EscalaDaNota) => [pontosDa(e, 'PESSOA', AGORA), pontosDa(e, 'BUFFET', AGORA)];

test('sem registro: 3 dias depois do fim conta como cumprida; antes disso espera', () => {
  const no = (fim: number, x: Partial<EscalaDaNota> = {}) => situacaoDa(escala({ inicio: em(fim - 5 * H), fim: em(fim), ...x }), AGORA);
  assert.deepEqual([no(-3 * D), no(-3 * D + 1), no(-1), no(1)], ['CUMPRIU', 'AGUARDANDO', 'AGUARDANDO', 'MARCADA']);
  assert.deepEqual(pontos(escala()), [5, 5]);
  assert.deepEqual([no(-9 * D, { cancelada: true }), no(-9 * D, { emRevisao: true }), no(-9 * D, { antiga: true }), no(-9 * D, { saiuEm: em(-20 * D) }), no(9 * D, { saiuEm: em(-D) })],
    ['FESTA_CANCELADA', 'EM_REVISAO', 'SEM_REGISTRO', 'SAIU', 'SAIU']);
  for (const x of [{ cancelada: true }, { emRevisao: true }, { antiga: true }, { saiuEm: em(-20 * D) }]) assert.deepEqual(pontos(escala(x)), [null, null]);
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
  assert.deepEqual(notaDe(mista, 'PESSOA', AGORA), { nota: 3.4, festas: 7, fatos: { cumpridas: 4, faltas: 1, cancelamentos: 2, emCimaDaHora: 1, contestadas: 1 } });
  assert.deepEqual(notaDe(mista, 'BUFFET', AGORA), { nota: 4.2, festas: 5, fatos: { cumpridas: 4, faltas: 0, cancelamentos: 1, emCimaDaHora: 1, contestadas: 0 } });
  const limite = desdeQuando(AGORA), noAno = (d: number) => escala({ inicio: new Date(limite.getTime() + d), fim: new Date(limite.getTime() + d + 5 * H) });
  assert.equal(limite.toISOString(), '2025-12-22T12:00:00.000Z');
  assert.deepEqual(notaDe([noAno(-1), noAno(0)], 'PESSOA', AGORA).festas, 1);
});
