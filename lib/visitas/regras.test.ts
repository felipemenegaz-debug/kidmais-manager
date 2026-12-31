import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeDoDia, horariosLivres, impedimento, instante, PADRAO, passou, prazoDeResposta, situacaoReal, type Agora, type Configuracao } from './regras.ts';
import { comandoVisitaSchema, salvarHorariosSchema } from './esquemas.ts';

// Quarta-feira, 30/12/2026, 15:00 em Brasília.
const agora: Agora = { data: '2026-12-30', minutos: 900, epoch: Date.parse('2026-12-30T18:00:00Z') };
const c: Configuracao = { ...PADRAO, periodos: [0, 1, 2, 3, 4, 5, 6].map(dia => ({ dia, inicio: '14:00', fim: '18:00' })) };
const vazio = { festas: [], bloqueios: [], visitas: [] };
const horas = (d: Date) => (d.getTime() - agora.epoch) / 3_600_000;

test('grade: duração mais folga, só o que cabe no período, e dia fechado sai', () => {
  assert.deepEqual(gradeDoDia(c, '2026-12-31').map(h => `${h.inicio}-${h.fim}`), ['14:00-14:45', '15:00-15:45', '16:00-16:45', '17:00-17:45']);
  assert.deepEqual(gradeDoDia({ ...c, duracaoMin: 90, folgaMin: 30 }, '2026-12-31').map(h => h.inicio), ['14:00', '16:00']);
  assert.deepEqual(gradeDoDia({ ...c, diasFechados: ['2026-12-31'] }, '2026-12-31'), []);
});

test('horas de Brasília na virada do ano e prazo: 48 horas ou 3 horas antes, o que vier primeiro', () => {
  assert.equal(new Date(instante(agora, '2027-01-01', 0)).toISOString(), '2027-01-01T03:00:00.000Z');
  assert.equal(passou(agora, { data: '2026-12-30', inicio: '15:00' }), true); assert.equal(passou(agora, { data: '2026-12-30', inicio: '15:01' }), false);
  assert.equal(horas(prazoDeResposta(agora, { data: '2027-01-10', inicio: '10:00' })), 48);
  assert.equal(horas(prazoDeResposta(agora, { data: '2026-12-31', inicio: '14:00' })), 20);
});

test('festa vale com a margem, encostar na margem é livre, e bloqueio vence a permissão de visita na festa', () => {
  const h = { data: '2026-12-31', inicio: '14:00', fim: '14:45' }, festa = (inicio: number, fim: number) => ({ ...vazio, festas: [{ data: h.data, inicio, fim }] });
  assert.equal(impedimento(c, h, festa(945, 1200)), null); assert.equal(impedimento(c, h, festa(944, 1200)), 'FESTA');
  assert.equal(impedimento(c, h, festa(600, 780)), null); assert.equal(impedimento(c, h, festa(600, 781)), 'FESTA');
  assert.equal(impedimento({ ...c, festaImpede: false }, h, festa(840, 1200)), null);
  assert.equal(impedimento({ ...c, festaImpede: false }, h, { ...vazio, bloqueios: [{ data: h.data, inicio: 0, fim: 1440 }] }), 'BLOQUEIO');
  const v = { data: h.data, inicio: 840, fim: 885 };
  assert.equal(impedimento({ ...c, vagas: 2 }, h, { ...vazio, visitas: [v] }), null); assert.equal(impedimento({ ...c, vagas: 2 }, h, { ...vazio, visitas: [v, { ...v }] }), 'LOTADO');
});

test('a margem da festa atravessa a meia-noite, e a mesma visita em dois horários conta uma vez', () => {
  const madrugada = { data: '2027-01-01', inicio: '00:30', fim: '01:15' }, noite = { data: '2026-12-31', inicio: '23:00', fim: '23:45' };
  assert.equal(impedimento(c, madrugada, { ...vazio, festas: [{ data: '2026-12-31', inicio: 1200, fim: 1440 }] }), 'FESTA');
  assert.equal(impedimento(c, { ...madrugada, inicio: '01:00' }, { ...vazio, festas: [{ data: '2026-12-31', inicio: 1200, fim: 1440 }] }), null);
  assert.equal(impedimento(c, noite, { ...vazio, festas: [{ data: '2027-01-01', inicio: 30, fim: 300 }] }), 'FESTA');
  const h = { data: '2026-12-31', inicio: '14:00', fim: '14:45' }, v = (id: string, inicio: number) => ({ id, data: h.data, inicio, fim: inicio + 45 });
  assert.equal(impedimento({ ...c, vagas: 2 }, h, { ...vazio, visitas: [v('a', 840), v('a', 855)] }), null);
  assert.equal(impedimento({ ...c, vagas: 2 }, h, { ...vazio, visitas: [v('a', 840), v('b', 855)] }), 'LOTADO');
});

test('no mesmo dia a família precisa de 4 horas; a equipe só de o horário não ter começado', () => {
  const hoje = { ...c, antecedenciaDias: 0, janelaDias: 1, periodos: c.periodos.map(p => ({ ...p, inicio: '15:00', fim: '21:00' })) };
  const deHoje = (equipe: boolean) => horariosLivres(hoje, agora, vazio, equipe).filter(h => h.data === agora.data).map(h => h.inicio);
  assert.deepEqual(deHoje(false), ['19:00', '20:00'], 'quatro horas exatas valem');
  assert.deepEqual(horariosLivres(hoje, { ...agora, minutos: 901, epoch: agora.epoch + 60_000 }, vazio).filter(h => h.data === agora.data).map(h => h.inicio), ['20:00'], 'um minuto depois, não');
  for (const depois of [1, 0.5]) assert.deepEqual(horariosLivres(hoje, { ...agora, epoch: agora.epoch + depois }, vazio).filter(h => h.data === agora.data).map(h => h.inicio), ['20:00'], `nem ${depois} ms depois`);
  assert.deepEqual(deHoje(true), ['16:00', '17:00', '18:00', '19:00', '20:00']);
});

test('situação real: vencimento é lido, nunca aprova, e a confirmada volta ao horário antigo', () => {
  const antes = new Date(agora.epoch - 1), depois = new Date(agora.epoch + 1), v = { situacao: 'PEDIDA' as const, venceEm: depois, novaPor: null, novaVenceEm: null, cartaoAberto: true };
  assert.equal(situacaoReal(v, agora), 'AGUARDANDO'); assert.equal(situacaoReal({ ...v, venceEm: antes }, agora), 'NAO_MARCADA'); assert.equal(situacaoReal({ ...v, cartaoAberto: false }, agora), 'NAO_MARCADA');
  assert.equal(situacaoReal({ ...v, venceEm: antes, novaPor: 'BUFFET', novaVenceEm: depois }, agora), 'OUTRO_HORARIO'); assert.equal(situacaoReal({ ...v, novaPor: 'BUFFET', novaVenceEm: antes }, agora), 'NAO_MARCADA');
  const conf = { ...v, situacao: 'CONFIRMADA' as const, venceEm: null };
  assert.equal(situacaoReal({ ...conf, novaPor: 'FAMILIA', novaVenceEm: depois }, agora), 'TROCA_PEDIDA'); assert.equal(situacaoReal({ ...conf, novaPor: 'FAMILIA', novaVenceEm: antes }, agora), 'CONFIRMADA');
});

test('esquemas: ligado sem período é recusado, no máximo três por dia, e campo a mais não passa', () => {
  const base = { unidadeId: null, tipo: 'VISITA', revisao: 0, ativa: true, duracaoMin: 45, folgaMin: 15, vagas: 1, antecedenciaDias: 1, janelaDias: 30, festaImpede: true, margemFestaMin: 60, recado: null, periodos: [{ dia: 1, inicio: '09:00', fim: '12:00' }], diasFechados: [] };
  const ok = (m: Record<string, unknown>) => salvarHorariosSchema.safeParse({ ...base, ...m }).success;
  assert.equal(ok({}), true); assert.equal(ok({ periodos: [] }), false); assert.equal(ok({ periodos: [], ativa: false }), true);
  assert.equal(ok({ periodos: ['08', '10', '12', '14'].map(h => ({ dia: 1, inicio: `${h}:00`, fim: `${h}:50` })) }), false);
  assert.equal(ok({ periodos: [{ dia: 1, inicio: '09:00', fim: '09:30' }] }), false, 'não cabe uma visita');
  assert.equal(ok({ antecedenciaDias: 20, janelaDias: 10 }), false); assert.equal(ok({ empresaId: 'x' }), false);
  const recado = (r: unknown) => { const x = salvarHorariosSchema.safeParse({ ...base, recado: r }); return x.success ? x.data.recado : 'RECUSADO'; };
  assert.deepEqual([recado(null), recado('  \n '), recado(' Entrada\r\npela\tlateral. '), recado('a'.repeat(200)), recado(` ${'a'.repeat(200)} `)], [null, null, 'Entrada\npela lateral.', 'a'.repeat(200), 'a'.repeat(200)]);
  assert.equal(recado('Traga o bolo 🎂'), 'Traga o bolo 🎂');
  assert.equal(recado('<b>Oi</b>'), '<b>Oi</b>', 'texto puro: guardado como escrito, quem mostra é o React');
  for (const r of ['a'.repeat(201), 'a\u0000b', 'a\u001bb', 'a\u0085b', '\u000bok', 'a\ud800', '\udc00a', '\ud800\n\udc00', 5, undefined]) assert.equal(recado(r), 'RECUSADO', JSON.stringify(r));
  assert.equal(comandoVisitaSchema.safeParse({ acao: 'link', id: '00000000-0000-4000-8000-000000000000', empresaId: 'x' }).success, false);
});
