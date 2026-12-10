import assert from 'node:assert/strict';
import test from 'node:test';
import { textoOriginalEliminado } from './original-eliminado.ts';

test('original eliminado: data no fuso de São Paulo; sem data válida, só o aviso', () => {
  assert.equal(textoOriginalEliminado('2026-12-10 02:30:00+00'), 'Original eliminado em 09/12/2026.');
  assert.equal(textoOriginalEliminado('2026-12-10T15:00:00Z'), 'Original eliminado em 10/12/2026.');
  assert.equal(textoOriginalEliminado(''), 'Original eliminado.');
  assert.equal(textoOriginalEliminado(null), 'Original eliminado.');
  assert.equal(textoOriginalEliminado('não é data'), 'Original eliminado.');
});
