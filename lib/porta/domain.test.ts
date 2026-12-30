import test from 'node:test';
import assert from 'node:assert/strict';
import { contar, contratadosDoSnapshot, idadeTravada, janelaDaPorta, REGRA_SUGERIDA, repetidas, situacaoDaPorta, type Marcacao, type Regra } from './domain.ts';
import { comandoPortaSchema, salvarRegraSchema } from './schema.ts';

const m = (adultos: number, criancas: number, criancasGratis = 0, babas = 0): Marcacao => ({ tipo: 'FAMILIA', adultos, criancas, criancasGratis, babas, aniversariantes: 0 });
const casa: Marcacao = { tipo: 'CASA', adultos: 2, criancas: 1, criancasGratis: 0, babas: 0, aniversariantes: 1 };
const regra = (r: Partial<Regra> = {}): Regra => ({ ...REGRA_SUGERIDA, ...r });

test('pagantes: criança que não paga sai até o limite; aniversariante, pais e irmãos ficam fora por padrão', () => {
  const c = contar([m(40, 30, 20), casa], regra(), 50);
  assert.deepEqual(c, { pessoas: 74, pagantes: 54, naoPagam: 20, criancasGratisMarcadas: 20, criancasGratis: 16, limiteGratis: 16, contratados: 50, acima: 4 });
  assert.equal(contar([m(40, 30, 20), casa], regra({ aniversariantePaga: true, familiaPaga: true }), 50).pagantes, 58);
  assert.equal(contar([m(10, 0, 0, 2)], regra(), 50).pagantes, 10);
  assert.equal(contar([m(10, 0, 0, 2)], regra({ babaPaga: false }), 50).pagantes, 8);
  assert.equal(contar([], regra(), 50).pagantes, 0);
});

test('limites: fixo, sem limite, um terço dos que pagam e toda criança paga', () => {
  const l = [m(40, 30, 20)];
  assert.equal(contar(l, regra({ limiteTipo: 'FIXO', limiteFixo: 5 }), 50).pagantes, 65);
  assert.equal(contar(l, regra({ limiteTipo: 'FIXO', limiteFixo: 0 }), 50).pagantes, 70);
  assert.equal(contar(l, regra({ limiteTipo: 'SEM_LIMITE' }), 50).pagantes, 50);
  assert.equal(contar(l, regra({ criancaGratisMeses: null }), 50).pagantes, 70);
  // Um terço dos que pagam: em qualquer total, g é o MAIOR número com g <= pagantes / 3.
  for (let t = 0; t <= 200; t++) {
    const c = contar([m(0, t, t)], regra({ limiteTipo: 'TERCO_PAGANTES' }), 50), g = c.criancasGratis;
    assert.ok(g * 3 <= t - g && (g + 1) * 3 > t - g - 1, `total ${t}`);
  }
});

test('contratado é o faturado; sem número no contrato nada é isento nem passa do contratado', () => {
  assert.equal(contratadosDoSnapshot({ evento: { convidados: 40, convidadosFaturados: 50 } }), 50);
  for (const s of [null, {}, { evento: { convidados: 40 } }, { evento: { convidadosFaturados: '40' } }, { evento: { convidadosFaturados: -1 } }]) assert.equal(contratadosDoSnapshot(s), null);
  const c = contar([m(10, 5, 5)], regra(), null);
  assert.deepEqual([c.pagantes, c.limiteGratis, c.acima], [15, 0, 0]);
});

test('horário: 2 h antes a 3 h depois, passando da meia-noite; sem horário vale o dia; sem data não abre', () => {
  const j = janelaDaPorta({ evento: { data: '2026-12-31', horarioInicio: '20:00', horarioFim: '00:30' } })!;
  assert.deepEqual([j.abre.toISOString(), j.fecha.toISOString()], ['2026-12-31T21:00:00.000Z', '2027-01-01T06:30:00.000Z']);
  assert.equal(situacaoDaPorta(j, new Date(j.abre.getTime() - 1)), 'ANTES');
  assert.equal(situacaoDaPorta(j, j.abre), 'ABERTA');
  assert.equal(situacaoDaPorta(j, j.fecha), 'ABERTA');
  assert.equal(situacaoDaPorta(j, new Date(j.fecha.getTime() + 1)), 'ENCERRADA');
  const dia = janelaDaPorta({ evento: { data: '2026-12-31' } })!;
  assert.deepEqual([dia.abre.toISOString(), dia.fecha.toISOString()], ['2026-12-31T03:00:00.000Z', '2027-01-01T06:00:00.000Z']);
  const j2 = (e: object) => { const x = janelaDaPorta({ evento: { data: '2026-12-31', ...e } })!; return [x.abre.toISOString(), x.fecha.toISOString()]; };
  assert.deepEqual(j2({ horarioInicio: '20:00' }), ['2026-12-31T21:00:00.000Z', '2027-01-01T06:00:00.000Z'], 'só o início');
  assert.deepEqual(j2({ horarioInicio: '20:00', horarioFim: '20:00' }), ['2026-12-31T21:00:00.000Z', '2027-01-01T06:00:00.000Z'], 'início igual ao fim');
  assert.deepEqual(j2({ horarioFim: '18:00' }), ['2026-12-31T03:00:00.000Z', '2027-01-01T00:00:00.000Z'], 'só o fim');
  assert.deepEqual(j2({ horarioFim: '00:30' }), ['2026-12-31T03:00:00.000Z', '2027-01-01T06:30:00.000Z'], 'só o fim, de madrugada');
  assert.equal(situacaoDaPorta(janelaDaPorta({ evento: {} }), new Date()), 'SEM_DATA');
});

test('repetida: só com dois aparelhos E acima do confirmado', () => {
  const itens = [{ chave: 'f:1', situacao: 'CONFIRMADA' as const, adultos: 2, criancas: 1 }], x = (aparelho: string, adultos: number, criancas = 0) => ({ chave: 'f:1', aparelho, adultos, criancas });
  assert.deepEqual(repetidas(itens, [x('a', 2, 1), x('b', 2, 1)]), ['f:1']);
  assert.deepEqual(repetidas(itens, [x('a', 2), x('b', 0, 1)]), []);
  assert.deepEqual(repetidas(itens, [x('a', 2, 1), x('a', 2, 1)]), []);
  const semResposta = [{ chave: 'f:1', situacao: 'SEM_RESPOSTA' as const, adultos: 4, criancas: 0 }];
  assert.deepEqual(repetidas(semResposta, [x('a', 1), x('b', 1)]), ['f:1'], 'previsto não é confirmado');
  assert.deepEqual(repetidas(semResposta, [x('a', 1), x('a', 1)]), []);
});

test('idade travada: só com criança separada por idade em chegada válida', () => {
  assert.equal(idadeTravada([]), false);
  assert.equal(idadeTravada([m(2, 0), casa]), false);
  assert.equal(idadeTravada([m(2, 1)]), true, 'criança que paga também foi separada');
});

test('entrada: recusa ninguém, isenção maior que a chegada, campo a mais e regra incoerente', () => {
  const id = '6f1c1c0e-6c0a-4a55-9a53-0a6d0a0f0a01', base = { acao: 'marcar', tipo: 'FAMILIA', familiaId: id, id, aparelho: id, haSegundos: 0, adultos: 2, criancas: 1, criancasGratis: 1, babas: 0, criancaGratisMeses: 71 };
  const ok = (v: unknown) => comandoPortaSchema.safeParse(v).success;
  assert.ok(ok(base)); assert.ok(ok({ ...base, criancaGratisMeses: null }));
  for (const troca of [{ adultos: 0, criancas: 0, criancasGratis: 0 }, { criancasGratis: 2 }, { babas: 3 }, { criancaGratisMeses: undefined }, { criancaGratisMeses: 0 }, { adultos: 51 }, { adultos: 1.5 }, { haSegundos: 1.5 }, { haSegundos: -1 }, { nome: 'Ana' }, { marcadoEm: '2026-01-01' }, { tipo: 'DESFAZER' }])
    assert.ok(!ok({ ...base, ...troca }), JSON.stringify(troca));
  const r = { ...REGRA_SUGERIDA, revisao: 0 };
  assert.ok(salvarRegraSchema.safeParse(r).success);
  for (const troca of [{ limiteFixo: 3 }, { limiteTipo: 'FIXO' }, { criancaGratisMeses: 0 }, { limiteTipo: 'FIXO', limiteFixo: 501 }]) assert.ok(!salvarRegraSchema.safeParse({ ...r, ...troca }).success, JSON.stringify(troca));
});

test('nome de quem veio sem convite: 2 a 100 caracteres contados como no banco, sem controle nem par quebrado', () => {
  const base = { acao: 'marcar', tipo: 'SEM_CONVITE', id: '00000000-0000-4000-8000-000000000001', aparelho: '00000000-0000-4000-8000-000000000002', haSegundos: 0, adultos: 1, criancas: 0, criancasGratis: 0, babas: 0, criancaGratisMeses: 71 };
  const vale = (nome: unknown) => comandoPortaSchema.safeParse({ ...base, nome }).success;
  for (const nome of [null, 'Jô', ' Ana ', '\u{1F600}\u{1F600}', 'a'.repeat(100), '\u{1F600}'.repeat(100)]) assert.ok(vale(nome), JSON.stringify(nome));
  for (const nome of ['', 'A', ' A ', '\u{1F600}', 'a'.repeat(101), '\u{1F600}'.repeat(101), 'A\u0000na', 'Ana\ud83d']) assert.ok(!vale(nome), JSON.stringify(nome));
});

test('rotas da porta: estrutura incompleta responde INDISPONIVEL; dado inválido, DADOS_INVALIDOS; o resto segue o da equipe', async () => {
  const { carregarComponente } = await import('../../components/admin/teste-componente.ts');
  const { FestaError } = await import('../festas/domain.ts');
  const { ZodError } = await import('zod');
  class PortaError extends Error { code: string; httpStatus: number; constructor(m: string, code: string, httpStatus = 409) { super(m); this.code = code; this.httpStatus = httpStatus; } }
  type E = { message: string; code?: string; httpStatus?: number; status?: number };
  const { respostaDaPorta } = carregarComponente('lib/porta/http.ts', { zod: { ZodError }, '../festas/domain': { FestaError }, './service': { PortaError },
    '../equipe/http': { json: (corpo: unknown, status: number) => ({ corpo, status }), respostaDeErro: (e: E) => ({ corpo: { ok: false, erro: e.message, codigo: e.code }, status: e.httpStatus ?? e.status }) } }).modulo as { respostaDaPorta(e: unknown): unknown };
  assert.deepEqual(respostaDaPorta(new FestaError('Fora do ar.', 503)), { corpo: { ok: false, erro: 'Fora do ar.', codigo: 'INDISPONIVEL' }, status: 503 });
  assert.deepEqual(respostaDaPorta(new FestaError('Não achei.', 404)), { corpo: { ok: false, erro: 'Não achei.', codigo: undefined }, status: 404 });
  assert.deepEqual(respostaDaPorta(new SyntaxError('x')), { corpo: { ok: false, erro: 'Dados inválidos. Confira os campos.', codigo: 'DADOS_INVALIDOS' }, status: 400 });
  assert.deepEqual(respostaDaPorta(new PortaError('Fechou.', 'PORTA_FECHADA')), { corpo: { ok: false, erro: 'Fechou.', codigo: 'PORTA_FECHADA' }, status: 409 });
});
