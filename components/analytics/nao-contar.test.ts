import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { carregarModulo } from '../../lib/acessos/teste-carregador.ts';
import { CHAVE_UMAMI_DESLIGADO } from '../../lib/analytics/umami.ts';

test('grava a marca oficial com valor 1 e a remove ao voltar a contar', () => {
    const { salvarEscolha } = carregarModulo('components/analytics/NaoContar.tsx', {}) as typeof import('./NaoContar');
    const dados = new Map([['outra-chave', 'outro-valor']]);
    const armazenamento = { setItem: dados.set.bind(dados), removeItem: dados.delete.bind(dados) };

    assert.equal(CHAVE_UMAMI_DESLIGADO, 'umami.disabled');
    assert.equal(salvarEscolha(armazenamento, true), true);
    assert.equal(dados.get('umami.disabled'), '1');
    assert.equal(salvarEscolha(armazenamento, false), true);
    assert.deepEqual([...dados], [['outra-chave', 'outro-valor']]);
});

test('sinaliza falha tanto ao gravar quanto ao remover a marca', () => {
    const { salvarEscolha } = carregarModulo('components/analytics/NaoContar.tsx', {}) as typeof import('./NaoContar');
    const falhar = () => { throw new Error('Armazenamento indisponível'); };
    const armazenamento = { setItem: falhar, removeItem: falhar };

    assert.equal(salvarEscolha(armazenamento, true), false);
    assert.equal(salvarEscolha(armazenamento, false), false);
});

const configuracaoUmami = {
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: 'https://cloud.umami.is/script.js',
    NEXT_PUBLIC_UMAMI_VENDA_WEBSITE_ID: '12345678-1234-1234-1234-123456789abc',
    NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: '12345678-1234-1234-1234-123456789abc',
};

for (const configurarUmami of [false, true]) {
    test(`/nao-contar tem noindex/nofollow e renderiza sem Umami (${configurarUmami ? 'com' : 'sem'} configuração)`, () => {
        const ambienteOriginal = process.env;
        process.env = { ...ambienteOriginal };
        try {
            for (const chave of Object.keys(process.env)) {
                if (chave.startsWith('NEXT_PUBLIC_UMAMI_')) delete process.env[chave];
            }
            if (configurarUmami) Object.assign(process.env, configuracaoUmami);

            const { default: Pagina, metadata } = carregarModulo('app/nao-contar/page.tsx', {
                'components/admin/admin.module.css': { page: 'page', login: 'login' },
                'components/admin/tokens.module.css': { tema: 'tema' },
                'components/admin/fonte': { fonteAdmin: { variable: 'fonte' } },
            }) as typeof import('../../app/nao-contar/page');
            const html = renderToStaticMarkup(createElement(Pagina));

            assert.equal(metadata.title, 'Contagem de visitas — iA.Fest');
            assert.deepEqual(metadata.robots, { index: false, follow: false });
            assert.match(html, /Carregando a preferência de contagem/);
            assert.doesNotMatch(html, /cloud\.umami\.is|data-website-id|fora da contagem|voltaram a contar/);
        } finally {
            process.env = ambienteOriginal;
        }
    });
}
