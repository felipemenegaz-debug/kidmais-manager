import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import type { DbExecutor } from '../db/contracts.ts';
import { sqlEscopoVenda } from './escopo-venda.ts';

const fonte = readFileSync('lib/oportunidades/consultas.ts', 'utf8');
const { outputText } = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const modulo = { exports: {} as typeof import('./consultas.ts') };
new Function('require', 'module', 'exports', outputText)((id: string) => {
  if (id === './escopo-venda.ts') return { sqlEscopoVenda };
  if (id === '../marketing/atribuicao.ts') return { sqlCorteAmbienteCartao: () => ' AND true' };
  if (id === './ambiente.ts') return { ambienteDoDeploy: () => 'staging' };
  if (['./estado-venda.ts', './modelo.ts', './service.ts', '../marketing/auditoria-triagem.ts'].includes(id)) return {};
  throw new Error('Import não isolado: ' + id);
}, modulo, modulo.exports);

test('mês separa confirmações de datas passadas e preserva a resposta quando não existem', async () => {
  for (const { com132, anteriores } of [{ com132: true, anteriores: 2 }, { com132: false, anteriores: 0 }]) {
    const consultas: Array<{ sql: string; args: readonly unknown[] }> = [];
    const tx = {
      async query(sql: string, args: readonly unknown[] = []) {
        consultas.push({ sql, args });
        return { rows: sql.includes('to_regclass') ? [{ ok: com132 }]
          : [{ fechadas: 3, fechadasAnteriores: anteriores, fechadasSemData: 1, perdidas: 0 }], rowCount: 1 };
      },
    } as DbExecutor;
    const data = await modulo.exports.contadoresMes(tx,'empresa','2026-12-18','responsável','staging');
    assert.deepEqual(data, { fechadas: 3, fechadasSemData: 1, perdidas: 0, ...(anteriores ? { fechadasAnteriores: 2 } : {}) });
    assert.match(consultas[1].sql, /no_mes AND NOT festa_anterior/);
    assert.match(consultas[1].sql, /no_mes AND festa_anterior/);
    assert.match(consultas[1].sql, /f\.data_evento<\(f\.confirmada_em AT TIME ZONE 'America\/Sao_Paulo'\)::date/);
    assert.equal(consultas[1].sql.includes('o.ambiente IS DISTINCT FROM'), com132);
    assert.equal(consultas[1].sql.includes('anonimizado_em'), false);
    assert.deepEqual(consultas[1].args, ['empresa','2026-12-18','responsável', ...(com132 ? ['staging'] : [])]);
  }
});
