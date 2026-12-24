import test from 'node:test';
import assert from 'node:assert/strict';
import type { DbExecutor } from '../db/contracts.ts';
import { dataDoTurno, menorNoTurnoNoturno, mensagemMenorNoturnoPainel, MSG_MENOR_NOTURNO_PESSOA, turnoNoturno } from './menor-noturno.ts';

/** Fatia B1b (23/12/2026): turno noturno em São Paulo (UTC-3) e trava de 16 e 17 anos. */
const sp = (data: string, hora: string) => new Date(`${data}T${hora}:00-03:00`);
const turno = (d1: string, h1: string, d2: string, h2: string) => turnoNoturno(sp(d1, h1), sp(d2, h2));

test('turno de dia não é noturno; limites exatos 05:00 e 22:00 também não', () => {
  assert.equal(turno('2027-01-10', '14:00', '2027-01-10', '18:00'), false);
  assert.equal(turno('2027-01-10', '05:00', '2027-01-10', '22:00'), false);
  assert.equal(turno('2027-01-10', '18:00', '2027-01-10', '22:00'), false);
});

test('passa das 22h ou começa antes das 5h é noturno', () => {
  assert.equal(turno('2027-01-10', '18:00', '2027-01-10', '22:01'), true);
  assert.equal(turno('2027-01-10', '20:00', '2027-01-11', '01:00'), true);
  assert.equal(turno('2027-01-10', '04:59', '2027-01-10', '09:00'), true);
  assert.equal(turno('2027-01-10', '00:30', '2027-01-10', '03:00'), true);
  assert.equal(turno('2027-01-10', '23:00', '2027-01-11', '02:00'), true);
});

test('turno longo de dia que entra na madrugada seguinte é noturno; 17h ou mais sempre é', () => {
  assert.equal(turno('2027-01-10', '05:00', '2027-01-11', '05:00'), true);
  assert.equal(turno('2027-01-10', '06:00', '2027-01-10', '23:00'), true);
  assert.equal(turno('2027-01-10', '22:00', '2027-01-11', '05:00'), true);
});

test('fronteira exata sem arredondar: segundos depois das 22h ou antes das 5h já são noite (r1 do Astra)', () => {
  const em = (iso: string) => new Date(iso);
  assert.equal(turnoNoturno(em('2027-01-10T20:00:00-03:00'), em('2027-01-10T22:00:00-03:00')), false);
  assert.equal(turnoNoturno(em('2027-01-10T20:00:00-03:00'), em('2027-01-10T22:00:10-03:00')), true);
  assert.equal(turnoNoturno(em('2027-01-10T20:00:00-03:00'), em('2027-01-10T22:00:00.001-03:00')), true);
  assert.equal(turnoNoturno(em('2027-01-10T04:59:59-03:00'), em('2027-01-10T09:00:00-03:00')), true);
  assert.equal(turnoNoturno(em('2027-01-10T05:00:00-03:00'), em('2027-01-10T09:00:00-03:00')), false);
});

test('turno vazio ou invertido não é noturno', () => {
  assert.equal(turno('2027-01-10', '23:00', '2027-01-10', '23:00'), false);
  assert.equal(turno('2027-01-10', '23:00', '2027-01-10', '20:00'), false);
});

test('a idade é medida na data local em que o turno começa', () => {
  assert.equal(dataDoTurno(sp('2027-01-10', '23:30')), '2027-01-10');
  assert.equal(dataDoTurno(sp('2027-01-11', '00:30')), '2027-01-11');
});

/**
 * Executor falso: o turno (que no banco real é decidido pelo PostgreSQL; o teste Postgres cobre os microssegundos) responde com a
 * mesma regra em TS; depois o to_regclass da idade.ts e o vínculo com a data de nascimento pedida. `chamadas` guarda só as de idade.
 */
function executor(nascimento: string | null, chamadas: string[] = []): DbExecutor {
  return {
    async query(sql: string, v: unknown[] = []) {
      if (/generate_series/.test(sql)) {
        const [i, f] = [new Date(String(v[0])), new Date(String(v[1]))];
        return { rows: [{ noturno: turnoNoturno(i, f), data: dataDoTurno(i) }], rowCount: 1 };
      }
      chamadas.push(sql);
      if (/to_regclass/.test(sql)) return { rows: [{ ok: true }], rowCount: 1 };
      return { rows: nascimento === null ? [] : [{ nascimento, hoje: '2027-01-10' }], rowCount: nascimento === null ? 0 : 1 };
    },
  } as unknown as DbExecutor;
}

const E = '00000000-0000-4000-8000-000000000001', P = '00000000-0000-4000-8000-000000000002';

test('16 ou 17 anos no dia do turno noturno trava; 18 no próprio dia não trava', async () => {
  const noite = { empresaId: E, prestadorId: P, inicio: sp('2027-01-10', '20:00'), fim: sp('2027-01-11', '01:00') };
  assert.equal(await menorNoTurnoNoturno(executor('2010-06-01'), noite), true);
  assert.equal(await menorNoTurnoNoturno(executor('2009-01-11'), noite), true);
  assert.equal(await menorNoTurnoNoturno(executor('2009-01-10'), noite), false);
  assert.equal(await menorNoTurnoNoturno(executor('1990-03-03'), noite), false);
});

test('idade desconhecida não trava; turno de dia nem consulta a idade', async () => {
  const noite = { empresaId: E, prestadorId: P, inicio: sp('2027-01-10', '20:00'), fim: sp('2027-01-11', '01:00') };
  assert.equal(await menorNoTurnoNoturno(executor(null), noite), false);
  const chamadas: string[] = [];
  assert.equal(await menorNoTurnoNoturno(executor('2010-06-01', chamadas), { ...noite, inicio: sp('2027-01-10', '14:00'), fim: sp('2027-01-10', '18:00') }), false);
  assert.equal(chamadas.length, 0);
});

test('mensagens claras e humanas, sem jargão', () => {
  const painel = mensagemMenorNoturnoPainel(' Ana Souza ');
  assert.match(painel, /^Ana Souza tem 16 ou 17 anos/);
  assert.match(painel, /22h/);
  assert.match(painel, /escolha outra pessoa ou mude o horário/);
  assert.match(MSG_MENOR_NOTURNO_PESSOA, /menos de 18 anos/);
  assert.match(MSG_MENOR_NOTURNO_PESSOA, /fale com o buffet/);
  for (const t of [painel, MSG_MENOR_NOTURNO_PESSOA]) assert.doesNotMatch(t, /MENOR_16_17|prestador|vínculo|ECA/);
});
