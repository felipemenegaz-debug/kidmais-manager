import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ContratoServiceError } from '../services/errors.ts';
import { orientarRecusa, textoInelegivel } from './recusa.ts';

/** P3 da F4: textos de unidade ou salão fora no "Reservar horário" e no "Renovar" (quem lê é o buffet). */
const RESERVAR = {
    seOcupado: 'A reserva não foi feita. Para outro horário, edite a festa e libere uma nova versão.',
    seInelegivel: 'A reserva não foi feita. Edite a festa e libere uma nova versão.',
    seUnidade: 'A reserva não foi feita. Habilite a unidade em Disponibilidade e tente de novo, ou edite a festa e libere uma nova versão.',
};
const RENOVAR = {
    seOcupado: 'A reserva não foi renovada. Para outro horário, edite a festa e libere uma nova versão.',
    seInelegivel: 'A reserva não foi renovada. Edite a festa e libere uma nova versão.',
    seUnidade: 'A reserva não foi renovada. Habilite a unidade em Disponibilidade e tente de novo, ou edite a festa e libere uma nova versão.',
};
const recusa = (texto: string, codigo: 'DADOS_CONTRATUAIS_INCONSISTENTES' | 'SALAO_INDISPONIVEL' = 'DADOS_CONTRATUAIS_INCONSISTENTES', detalhes?: Record<string, unknown>) =>
    new ContratoServiceError(codigo, texto, 409, detalhes);

test('as orientações do teste são as de MENSAGENS_RESERVA', () => {
    const fonte = readFileSync(new URL('./classificar.ts', import.meta.url), 'utf8');
    for (const [chave, texto] of [['ocupadoAoReservar', RESERVAR.seOcupado], ['inelegivelAoReservar', RESERVAR.seInelegivel], ['unidadeAoReservar', RESERVAR.seUnidade],
        ['ocupadoAoRenovar', RENOVAR.seOcupado], ['inelegivelAoRenovar', RENOVAR.seInelegivel], ['unidadeAoRenovar', RENOVAR.seUnidade]])
        assert.ok(fonte.includes(`${chave}: '${texto}'`), chave);
});

test('unidade sem habilitação orienta habilitar em Disponibilidade', () => {
    assert.equal(textoInelegivel('UNIDADE_SEM_HABILITACAO', RESERVAR),
        'A unidade desta festa não está habilitada para a agenda. A reserva não foi feita. Habilite a unidade em Disponibilidade e tente de novo, ou edite a festa e libere uma nova versão.');
    assert.match(textoInelegivel('UNIDADE_SEM_HABILITACAO', RENOVAR), /agenda\. A reserva não foi renovada\. Habilite a unidade em Disponibilidade/);
});

test('salão inelegível usa a orientação de inelegível', () => {
    assert.equal(textoInelegivel('SALAO_INELEGIVEL', RESERVAR),
        'O salão desta festa não está disponível para reserva. A reserva não foi feita. Edite a festa e libere uma nova versão.');
    assert.match(textoInelegivel('SALAO_INELEGIVEL', RENOVAR), /reserva\. A reserva não foi renovada\. Edite a festa/);
});

test('sem orientação (liberação) mantém "gere a versão de novo"', () => {
    assert.equal(textoInelegivel('UNIDADE_SEM_HABILITACAO'), 'A unidade desta festa não está habilitada para a agenda. Ajuste a festa e gere a versão de novo.');
    assert.equal(textoInelegivel('SALAO_INELEGIVEL'), 'O salão desta festa não está disponível para reserva. Ajuste a festa e gere a versão de novo.');
});

test('recusa do salão na simulação troca a orientação da cliente pela do buffet', () => {
    assert.equal((orientarRecusa(recusa('O salão deste contrato não está mais disponível; o buffet vai enviar uma nova versão.'), RESERVAR) as Error).message,
        'O salão deste contrato não está mais disponível. A reserva não foi feita. Edite a festa e libere uma nova versão.');
    assert.equal((orientarRecusa(recusa('O salão deste contrato não está disponível no destino da proposta. Ajuste a festa e gere a versão de novo.'), RENOVAR) as Error).message,
        'O salão deste contrato não está disponível no destino da proposta. A reserva não foi renovada. Edite a festa e libere uma nova versão.');
    const v = orientarRecusa(recusa('Esta versão do contrato está desatualizada: a data, o horário ou o salão da festa mudaram. O buffet vai enviar uma nova versão.',
        'SALAO_INDISPONIVEL', { motivo: 'VERSAO_DESATUALIZADA' }), RENOVAR) as ContratoServiceError;
    assert.equal(v.message, 'Esta versão do contrato está desatualizada: a data, o horário ou o salão da festa mudaram. A reserva não foi renovada. Edite a festa e libere uma nova versão.');
    assert.equal(v.code, 'SALAO_INDISPONIVEL');
    assert.equal(v.httpStatus, 409);
    assert.deepEqual(v.details, { motivo: 'VERSAO_DESATUALIZADA' });
    assert.equal((orientarRecusa(recusa('Horário indisponível: formalização não concluída'), RESERVAR) as Error).message,
        'O horário desta festa não está disponível. A reserva não foi feita. Para outro horário, edite a festa e libere uma nova versão.');
});

test('sem orientação, ou erro que não é recusa 409, passa como veio', () => {
    const salao = recusa('O salão deste contrato não está mais disponível; o buffet vai enviar uma nova versão.');
    assert.equal(orientarRecusa(salao), salao);
    const interno = new ContratoServiceError('INCONSISTENCIA_DESTINO_RESERVA', 'Inconsistência interna no destino da reserva.', 500);
    assert.equal(orientarRecusa(interno, RESERVAR), interno);
    const documental = recusa('O estado do contrato não permite definir o salão da festa agora. Recarregue a página; se continuar, fale com o suporte.');
    assert.equal(orientarRecusa(documental, RESERVAR), documental);
    const sinal = recusa('O destino da festa não pode ser reservado.');
    assert.equal(orientarRecusa(sinal, RENOVAR), sinal);
    const outro = new Error('x');
    assert.equal(orientarRecusa(outro, RESERVAR), outro);
});
