import assert from 'node:assert/strict';
import test from 'node:test';
import { codigoDeNome } from './codigo-pacote.ts';

test('o código nasce do nome e continua no formato do domínio', () => {
    assert.equal(codigoDeNome('Festa Completa'), 'FESTA_COMPLETA');
    assert.equal(codigoDeNome('  ação 3h '), 'ACAO_3H');
    assert.equal(codigoDeNome('12'), 'PACOTE');
    assert.equal(codigoDeNome('Festa Completa', ['FESTA_COMPLETA']), 'FESTA_COMPLETA_2');
    assert.match(codigoDeNome('Nome livre'), /^[A-Z][A-Z0-9_]+$/);
});
