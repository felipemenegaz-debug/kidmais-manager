// Validade de avaliação real POR EXECUÇÃO (validade-avaliacao.mjs): a marca de invalidez de uma execução antiga não se
// aplica a uma execução nova no mesmo SHA e holdout, mesmo com o mesmo nome de arquivo; uma execução válida renomeada
// -INVALIDA-* continua sendo encontrada. Pasta temporária própria; sem rede, sem banco, sem livro.
//   node --test scripts/walle-avaliacao/validade-avaliacao.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { lerInvalidas, procurarValida, validade } from './validade-avaliacao.mjs';

const SHA = 'bc1eabe6a953c80476b8329175ea264d160a960e';
const res = (execucao, o = {}) => ({ modo: 'ia', execucao, executadoEm: o.em ?? '2026-10-07T11:00:00Z', git: { sha: SHA, alterada: false }, metricas: { modelo: { chamadas: o.ch ?? 67, sucesso: o.ok ?? 67, falhas: o.falhas ?? [] } } });
const ANTIGA = 'r29-bc1eabe-corpus-holdout-30-20261007-muy39q5g';
const NOVA = 'r29-bc1eabe-corpus-holdout-30-20261007-muy6vc62';
const marcas = { [ANTIGA]: { motivo: 'falha de infraestrutura: HTTP_4XX' } };

test('marca da execução antiga não invalida a execução nova (mesmo SHA, holdout e nome de arquivo)', () => {
  assert.equal(validade(res(NOVA), SHA, marcas).valida, true);
  const antiga = validade(res(ANTIGA, { ch: 3, ok: 0, falhas: ['HTTP_4XX', 'HTTP_4XX', 'HTTP_4XX'] }), SHA, marcas);
  assert.equal(antiga.valida, false);
  assert.match(antiga.motivo, /execução marcada como inválida/);
  // Mesmo uma execução antiga que "parecesse" válida continua inválida se registrada.
  assert.equal(validade(res(ANTIGA), SHA, marcas).valida, false);
});

test('critérios sem marca continuam: simulado, SHA, árvore, nenhuma ok, recusa do provedor, < 90%', () => {
  assert.equal(validade({ ...res(NOVA), modo: 'ia-simulado' }, SHA).valida, false);
  assert.equal(validade(res(NOVA), 'outro').valida, false);
  assert.equal(validade({ ...res(NOVA), git: { sha: SHA, alterada: true } }, SHA).valida, false);
  assert.equal(validade(res(NOVA, { ok: 0 }), SHA).valida, false);
  assert.equal(validade(res(NOVA, { falhas: ['HTTP_4XX'] }), SHA).valida, false);
  assert.equal(validade(res(NOVA, { ch: 10, ok: 8, falhas: ['TIMEOUT', 'TIMEOUT'] }), SHA).valida, false);
  assert.equal(validade(res(NOVA, { ch: 66, ok: 65, falhas: ['TIMEOUT'] }), SHA).valida, true);
});

test('procurarValida acha a execução válida mesmo renomeada -INVALIDA-*, e ignora simulado e .md', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'validade-'));
  try {
    writeFileSync(path.join(dir, 'r29-bc1eabe-holdout30-ia-INVALIDA-muy39q5g.json'), JSON.stringify(res(ANTIGA, { ch: 3, ok: 0, falhas: ['HTTP_4XX'], em: '2026-10-07T09:33:00Z' })));
    writeFileSync(path.join(dir, 'r29-bc1eabe-holdout30-ia-INVALIDA-muy6vc62.json'), JSON.stringify(res(NOVA)));
    writeFileSync(path.join(dir, 'r29-bc1eabe-holdout30-ia-simulado.json'), JSON.stringify({ ...res('sim'), modo: 'ia-simulado', em: '2026-10-08T00:00:00Z' }));
    writeFileSync(path.join(dir, 'r29-bc1eabe-holdout30-ia-INVALIDA-muy6vc62.md'), '# não é json');
    const v = procurarValida(dir, 'r29-bc1eabe', '30', SHA, marcas);
    assert.equal(v.valida, true);
    assert.equal(v.execucao, NOVA);
    assert.equal(path.basename(v.arquivo), 'r29-bc1eabe-holdout30-ia-INVALIDA-muy6vc62.json');
    assert.deepEqual(v.outras.map((o) => o.execucao), [ANTIGA]);
    // Outro holdout ou outra versão não se misturam.
    assert.equal(procurarValida(dir, 'r29-bc1eabe', '3', SHA, marcas).valida, false);
    assert.equal(procurarValida(dir, 'r31-c6800ae', '30', SHA, marcas).valida, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('registro antigo por nome de arquivo é recusado; o registro do repositório é por execução', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'validade-'));
  try {
    const f = path.join(dir, 'inv.json');
    writeFileSync(f, JSON.stringify({ resultados: { 'r29-bc1eabe-holdout30-ia.json': { motivo: 'x' } } }));
    assert.throws(() => lerInvalidas(f), /formato antigo/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const doRepo = lerInvalidas(path.join(path.dirname(fileURLToPath(import.meta.url)), 'avaliacoes-invalidas.json'));
  assert.deepEqual(Object.keys(doRepo).sort(), ['r29-bc1eabe-corpus-holdout-28-20261007-muy39t6m', 'r29-bc1eabe-corpus-holdout-29-20261007-muy39rvi', ANTIGA].sort());
  assert.equal(doRepo[NOVA], undefined);
  assert.ok(!JSON.stringify(JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'avaliacoes-invalidas.json'), 'utf8'))).match(/sk-[A-Za-z0-9]/));
});
