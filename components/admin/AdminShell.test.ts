import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('a sidebar desktop não recolhe e o menu mobile continua na gaveta', () => {
    const tela = readFileSync('components/admin/AdminShell.tsx', 'utf8');
    const estilo = readFileSync('components/admin/admin.module.css', 'utf8');
    assert.equal(tela.includes('Recolher menu'), false);
    assert.equal(tela.includes('Expandir menu'), false);
    assert.equal(tela.includes('recolhido'), false);
    assert.equal(estilo.includes('data-recolhido'), false);
    assert.match(tela, /Abrir menu/);
    assert.match(tela, /Fechar menu/);
    assert.match(estilo, /max-width: 800px/);
    assert.match(estilo, /data-aberto/);
});
