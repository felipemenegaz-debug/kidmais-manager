import assert from 'node:assert/strict';
import test from 'node:test';
import { condicoesComerciais, planoComercialValido, planosComerciais, valorComercial, valorContinuidadeFundador, valorPosBeneficioFundador, type PlanoComercialId, type CicloComercial } from './planos-comerciais.ts';
import { precoDoCiclo } from './configuracao.ts';

test('oferta: centavos exatos para três planos, anual 10× e Fundador 60%', () => {
    const esperados = { essencial: [19700,197000,11820,118200], profissional: [39700,397000,23820,238200], premium: [69700,697000,41820,418200] };
    for (const id of Object.keys(esperados) as PlanoComercialId[])
        assert.deepEqual([valorComercial(id,'mensal'),valorComercial(id,'anual'),valorComercial(id,'mensal',true),valorComercial(id,'anual',true)],esperados[id]);
    assert.deepEqual(Object.values(planosComerciais).map(p => p.limiteUsuarios), [3,10,null]);
});

test('oferta não aceita identificadores herdados, plano desconhecido ou condição inválida', () => {
    for (const id of ['UNICO','toString','__proto__','ESSENCIAL','',null,{},0]) {
        assert.equal(planoComercialValido(id),false);
        assert.throws(() => valorComercial(id as PlanoComercialId,'mensal'));
    }
    assert.throws(() => valorComercial('essencial','semanal' as CicloComercial));
    assert.throws(() => valorComercial('essencial','mensal','false' as unknown as boolean));
});

test('catálogo novo não habilita nem reprecifica cobrança legada', () => {
    assert.equal(precoDoCiclo('MENSAL', {}), null);
    assert.equal(precoDoCiclo('MENSAL', { ASSINATURA_PRECO_MENSAL_CENTAVOS: '12990' }), 12990);
});

test('Fundador do 13º mês em diante (01/12/2026): 20% sobre o cheio gravado, nos três planos e no anual', () => {
    assert.equal(condicoesComerciais.fundador.descontoContinuidadePercentual, 20);
    assert.deepEqual(['essencial','profissional','premium'].map(id => valorContinuidadeFundador(valorComercial(id as PlanoComercialId,'mensal'))), [15760,31760,55760]);
    assert.equal(valorContinuidadeFundador(valorComercial('essencial','anual')), 157600);
    for (const id of ['essencial','profissional','premium'] as PlanoComercialId[])
        assert.ok(valorContinuidadeFundador(valorComercial(id,'mensal')) > valorComercial(id,'mensal',true)
            && valorContinuidadeFundador(valorComercial(id,'mensal')) < valorComercial(id,'mensal'));
    for (const invalido of [0,-1,1.5,Number.NaN,'19700' as unknown as number]) assert.throws(() => valorContinuidadeFundador(invalido));
});

test('depois dos 12 meses: 20% sem interrupção; recontratação depois de interrupção paga o cheio (01/12/2026)', () => {
    assert.equal(valorPosBeneficioFundador(19700), 15760);
    assert.equal(valorPosBeneficioFundador(19700, false), 15760);
    assert.equal(valorPosBeneficioFundador(19700, true), 19700);
    assert.equal(valorPosBeneficioFundador(197000, true), 197000);
    for (const invalido of [0, -1, 1.5]) assert.throws(() => valorPosBeneficioFundador(invalido, true), 'valida o cheio também na recontratação');
    assert.throws(() => valorPosBeneficioFundador(19700, 'true' as unknown as boolean));
});
