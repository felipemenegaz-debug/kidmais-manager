// Meta (147): ciclo da fila no web — chave, agenda sem sobreposição, falha sem detalhe, gancho no instrumentation.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ESPERA_MS, PRIMEIRA_ESPERA_MS, cicloMeta, cicloMetaLigado, iniciarCicloMeta } from './ciclo-embutido.ts';

const zero = { varridos: 0, enviados: 0, simulados: 0, falhas: 0, descartados: 0 };

test('desligado por padrão', () => {
  assert.equal(cicloMetaLigado({}), false);
  assert.equal(cicloMetaLigado({ META_CAPI_EMBUTIDO: 'true' }), false);
  assert.equal(iniciarCicloMeta({}, { processar: async () => zero, agendar: () => ({}), log: () => {} }), false);
});

test('agenda o próximo só depois do anterior; timers com unref', async () => {
  const fila: Array<{ fn: () => void; ms: number; unref: number }> = [];
  const logs: string[] = [];
  let rodou = 0;
  iniciarCicloMeta({ META_CAPI_EMBUTIDO: 'on' }, {
    processar: async () => { rodou++; return { ...zero, simulados: 2 }; },
    agendar: (fn, ms) => { const i = { fn, ms, unref: 0 }; fila.push(i); return { unref() { i.unref++; } }; },
    log: (m) => logs.push(m),
  });
  assert.equal(fila.length, 1);
  assert.equal(fila[0].ms, PRIMEIRA_ESPERA_MS);
  fila[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(rodou, 1);
  assert.equal(fila.length, 2);
  assert.equal(fila[1].ms, ESPERA_MS);
  assert.ok(fila.every((i) => i.unref === 1));
  assert.ok(logs.some((l) => l.includes('2 simulado')));
});

test('falha do ciclo não leva o erro para o log', async () => {
  const logs: string[] = [];
  assert.equal(await cicloMeta({ processar: async () => { throw new Error('ana@ex.com 61998765432'); }, log: (m) => logs.push(m) }), false);
  assert.deepEqual(logs, ['[meta] Ciclo da fila falhou.']);
});

test('instrumentation.ts liga o ciclo só pela chave e usa o modo de envio do ambiente', () => {
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  assert.match(fonte, /if \(cicloMetaLigado\(process\.env\)\)/);
  assert.match(fonte, /graph: dependenciasGraph\(process\.env\)/);
});
