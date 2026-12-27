import test from 'node:test';
import assert from 'node:assert/strict';
import type { DbExecutor } from '../db/contracts.ts';
import { faixaDeIdadeDoProfissional, faixaEm, idadeEm, lerData, podeSeCadastrar } from './idade.ts';

const EMPRESA = '00000000-0000-4000-8000-000000000001';
const PRESTADOR = '00000000-0000-4000-8000-000000000002';

test('idadeEm: aniversário no dia conta; véspera não', () => {
  assert.equal(idadeEm('2008-12-22', '2026-12-22'), 18);
  assert.equal(idadeEm('2008-12-22', '2026-12-21'), 17);
  assert.equal(idadeEm('2010-01-01', '2026-12-31'), 16);
  assert.equal(idadeEm('2010-01-02', '2026-01-01'), 15);
});

test('idadeEm: 29/02 completa em 01/03 nos anos comuns', () => {
  assert.equal(idadeEm('2008-02-29', '2026-02-28'), 17);
  assert.equal(idadeEm('2008-02-29', '2026-03-01'), 18);
  assert.equal(idadeEm('2008-02-29', '2028-02-29'), 20);
});

test('idadeEm e lerData: data inválida ou futura é null', () => {
  for (const d of ['2008-02-30', '2007-02-29', '2008-13-01', '08-01-01', '2008/01/01', '', ' 2008-01-01']) assert.equal(lerData(d), null, d);
  assert.equal(idadeEm(null, '2026-12-22'), null);
  assert.equal(idadeEm(undefined, '2026-12-22'), null);
  assert.equal(idadeEm('2027-01-01', '2026-12-22'), null);
  assert.equal(idadeEm('2008-01-01', 'hoje'), null);
});

test('faixaEm: 18 ou mais é MAIOR; 17 e 16 são MENOR_16_17; menos de 16 nunca é MAIOR; sem data é DESCONHECIDA', () => {
  assert.equal(faixaEm('1990-05-10', '2026-12-22'), 'MAIOR');
  assert.equal(faixaEm('2008-12-22', '2026-12-22'), 'MAIOR');
  assert.equal(faixaEm('2008-12-23', '2026-12-22'), 'MENOR_16_17');
  assert.equal(faixaEm('2010-12-22', '2026-12-22'), 'MENOR_16_17');
  assert.equal(faixaEm('2011-01-01', '2026-12-22'), 'MENOR_16_17');
  assert.equal(faixaEm(null, '2026-12-22'), 'DESCONHECIDA');
  assert.equal(faixaEm('2008-02-30', '2026-12-22'), 'DESCONHECIDA');
});

test('podeSeCadastrar: 16 completos no dia; 15 não; sem data não', () => {
  assert.equal(podeSeCadastrar('2010-12-22', '2026-12-22'), true);
  assert.equal(podeSeCadastrar('2010-12-23', '2026-12-22'), false);
  assert.equal(podeSeCadastrar(null, '2026-12-22'), false);
  assert.equal(podeSeCadastrar('2030-01-01', '2026-12-22'), false);
});

type Resposta = { rows: Record<string, unknown>[] };
function executor(respostas: (Resposta | Error)[]) {
  const sql: { text: string; values?: readonly unknown[] }[] = [];
  const ex: DbExecutor = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      sql.push({ text, values });
      const r = respostas.shift();
      if (!r) throw new Error('consulta a mais');
      if (r instanceof Error) throw r;
      return { rows: r.rows as Row[], rowCount: r.rows.length };
    },
  };
  return { ex, sql };
}

test('sem a 171: DESCONHECIDA sem erro e sem consultar tabela que não existe', async () => {
  const { ex, sql } = executor([{ rows: [{ ok: false }] }]);
  assert.equal(await faixaDeIdadeDoProfissional(ex, { empresaId: EMPRESA, prestadorId: PRESTADOR }), 'DESCONHECIDA');
  assert.equal(sql.length, 1);
  assert.match(sql[0].text, /to_regclass/);
});

test('com a 171 e sem vínculo ativo: DESCONHECIDA', async () => {
  const { ex, sql } = executor([{ rows: [{ ok: true }] }, { rows: [] }]);
  assert.equal(await faixaDeIdadeDoProfissional(ex, { empresaId: EMPRESA, prestadorId: PRESTADOR }), 'DESCONHECIDA');
  assert.deepEqual(sql[1].values, [EMPRESA, PRESTADOR]);
});

test('com vínculo: usa o hoje do banco sem naData e a data da festa com naData', async () => {
  let r = executor([{ rows: [{ ok: true }] }, { rows: [{ nascimento: '2008-12-30', hoje: '2026-12-22' }] }]);
  assert.equal(await faixaDeIdadeDoProfissional(r.ex, { empresaId: EMPRESA, prestadorId: PRESTADOR }), 'MENOR_16_17');
  r = executor([{ rows: [{ ok: true }] }, { rows: [{ nascimento: '2008-12-30', hoje: '2026-12-22' }] }]);
  assert.equal(await faixaDeIdadeDoProfissional(r.ex, { empresaId: EMPRESA, prestadorId: PRESTADOR, naData: '2026-12-30' }), 'MAIOR');
});

test('conta excluída: quem era menor segue MENOR_16_17 até 2 anos depois; antes disso ou se já era maior, sem trava', async () => {
  const faixa = (linha: Record<string, unknown>, naData?: string) => faixaDeIdadeDoProfissional(executor([{ rows: [{ ok: true }] }, { rows: [{ hoje: '2026-12-24', nascimento: null, ...linha }] }]).ex,
    { empresaId: EMPRESA, prestadorId: PRESTADOR, naData });
  assert.equal(await faixa({ menor_ate: '2028-12-24' }), 'MENOR_16_17');
  assert.equal(await faixa({ menor_ate: '2028-12-24' }, '2028-12-23'), 'MENOR_16_17');
  assert.equal(await faixa({ menor_ate: '2028-12-24' }, '2028-12-24'), 'DESCONHECIDA');
  assert.equal(await faixa({ menor_ate: null }), 'DESCONHECIDA');
});

test('só lê: nenhuma trava nova, nenhuma escrita, sempre filtrado pela empresa e vínculo ativo', async () => {
  const { ex, sql } = executor([{ rows: [{ ok: true }] }, { rows: [{ nascimento: '1990-01-01', hoje: '2026-12-22' }] }]);
  await faixaDeIdadeDoProfissional(ex, { empresaId: EMPRESA, prestadorId: PRESTADOR });
  for (const { text } of sql) {
    assert.doesNotMatch(text, /FOR\s+(UPDATE|SHARE|NO KEY|KEY)|advisory|INSERT|UPDATE\s+\w|DELETE|LOCK\s+TABLE/i);
  }
  assert.match(sql[1].text, /v\.empresa_id = \$1::uuid AND v\.prestador_id = \$2::uuid\s+ORDER BY \(v\.encerrado_em IS NULL\) DESC/);
  assert.match(sql[1].text, /CASE WHEN v\.encerrado_em IS NULL THEN to_char\(p\.nascimento/, 'o nascimento só sai com o vínculo aberto');
});

test('naData inválida é erro do chamador; erro de banco de verdade sobe', async () => {
  const { ex, sql } = executor([]);
  await assert.rejects(faixaDeIdadeDoProfissional(ex, { empresaId: EMPRESA, prestadorId: PRESTADOR, naData: '30/12/2026' }), /naData/);
  assert.equal(sql.length, 0);
  const falha = executor([new Error('conexão caiu')]);
  await assert.rejects(faixaDeIdadeDoProfissional(falha.ex, { empresaId: EMPRESA, prestadorId: PRESTADOR }), /conexão caiu/);
});
