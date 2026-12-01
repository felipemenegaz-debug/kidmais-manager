import assert from 'node:assert/strict';
import test from 'node:test';
import { duracaoEmMinutos, formatarDuracaoFesta, partesDaDuracao } from './duracao-festa.ts';

test('a duração humana volta a ser o total em minutos que o cadastro grava', () => {
    assert.equal(duracaoEmMinutos('2', '45'), 165);
    assert.equal(duracaoEmMinutos('3', '30'), 210);
    assert.equal(duracaoEmMinutos('4', '00'), 240);
    assert.equal(duracaoEmMinutos('', '00'), null);
    assert.equal(duracaoEmMinutos('25', '00'), null);
});

test('lista e detalhe não exibem o número cru de minutos', () => {
    assert.equal(formatarDuracaoFesta(165), '2h45min');
    assert.equal(formatarDuracaoFesta(210), '3h30min');
    assert.equal(formatarDuracaoFesta(240), '4h');
    assert.equal(formatarDuracaoFesta(null), '');
    assert.equal(partesDaDuracao(210).horas, '3');
    assert.equal(partesDaDuracao(210).minutos, '30');
    assert.equal(formatarDuracaoFesta(165).includes('165'), false);
});
