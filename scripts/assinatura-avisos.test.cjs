/* eslint-disable @typescript-eslint/no-require-imports */
/** Job dos avisos (087): só configuração e alvo. Não conecta a banco nem envia e-mail. URLs sintéticas. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { configuracaoExecucao, codigoDeSaida } = require('./assinatura-avisos.cjs');

const LOCAL = 'postgresql://u:p@127.0.0.1:55599/kidmais_avisos_descartavel';
const REMOTO = 'postgresql://u:p@dpg-exemplo-a:5432/kidmais_staging_exemplo';
const env = (url, extra = {}) => ({ KIDMAIS_RECONCILIAR_DATABASE_URL: url, KIDMAIS_RECONCILIAR_ALVO: `${new URL(url).pathname.slice(1)}@${new URL(url).hostname}:${new URL(url).port || 5432}`, ...extra });

test('simulação é o padrão e aceita alvo confirmado; argumento desconhecido é recusado', () => {
    assert.deepEqual(configuracaoExecucao(env(LOCAL), []).aplicar, false);
    assert.equal(configuracaoExecucao(env(REMOTO), []).aplicar, false);
    assert.throws(() => configuracaoExecucao(env(LOCAL), ['--forcar']), /Argumento desconhecido/);
});

test('--aplicar só com banco local, e-mail em arquivo e a trava ligada', () => {
    const ok = { EMAIL_PROVIDER: 'arquivo', ASSINATURA_AVISOS_EMAIL: 'ligado' };
    assert.equal(configuracaoExecucao(env(LOCAL, ok), ['--aplicar']).aplicar, true);
    assert.throws(() => configuracaoExecucao(env(REMOTO, ok), ['--aplicar']), /banco local isolado/);
    assert.throws(() => configuracaoExecucao(env(LOCAL, { ...ok, EMAIL_PROVIDER: 'resend' }), ['--aplicar']), /e-mail em arquivo/);
    assert.throws(() => configuracaoExecucao(env(LOCAL, { EMAIL_PROVIDER: 'arquivo' }), ['--aplicar']), /ASSINATURA_AVISOS_EMAIL=ligado/);
});

test('alvo sempre explícito: sem confirmação, banco proibido ou DATABASE_URL do serviço é recusado', () => {
    assert.throws(() => configuracaoExecucao({ KIDMAIS_RECONCILIAR_DATABASE_URL: LOCAL }, []), /Confirme o alvo/);
    assert.throws(() => configuracaoExecucao({}, []), /KIDMAIS_RECONCILIAR_DATABASE_URL/);
    assert.throws(() => configuracaoExecucao(env('postgresql://u:p@127.0.0.1:5432/kidmais_manager'), []), /recusado/);
    assert.throws(() => configuracaoExecucao({ ...env(LOCAL), DATABASE_URL: LOCAL }, []), /não a DATABASE_URL/);
});

test('código de saída: 1 sem a 087, 2 com atenção humana, 0 caso contrário', () => {
    assert.equal(codigoDeSaida({ instalado: false }, () => false), 1);
    assert.equal(codigoDeSaida({ instalado: true }, () => true), 2);
    assert.equal(codigoDeSaida({ instalado: true }, () => false), 0);
});
