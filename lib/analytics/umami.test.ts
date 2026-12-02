import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { atributosEvento, configuracaoUmamiVenda, dadosPermitidos, NOMES_EVENTOS, registrarEvento, type DadosEvento } from './umami.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';

const ID = '6f1c2b1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const CONFIG = { src: 'http://localhost:3300/script.js', websiteId: ID };
const env = (src?: string, id?: string) => ({ NEXT_PUBLIC_UMAMI_SCRIPT_URL: src, NEXT_PUBLIC_UMAMI_VENDA_WEBSITE_ID: id });

test('sem as duas variáveis, ou com valor inválido, o Umami fica desligado', () => {
    assert.equal(configuracaoUmamiVenda({}), null);
    assert.equal(configuracaoUmamiVenda(env('http://localhost:3300/script.js')), null);
    assert.equal(configuracaoUmamiVenda(env(undefined, ID)), null);
    assert.equal(configuracaoUmamiVenda(env('  ', ID)), null);
    assert.equal(configuracaoUmamiVenda(env('http://localhost:3300/script.js', 'nao-e-uuid')), null);
    assert.equal(configuracaoUmamiVenda(env('javascript:alert(1)', ID)), null);
    assert.equal(configuracaoUmamiVenda(env('ftp://x/script.js', ID)), null);
    assert.equal(configuracaoUmamiVenda(env('https://user:senha@x.test/script.js', ID)), null);
    assert.equal(configuracaoUmamiVenda(env('script.js', ID)), null);
});

test('com as duas variáveis válidas, devolve o endereço e o ID normalizado', () => {
    assert.deepEqual(configuracaoUmamiVenda(env(' https://umami.exemplo.test/script.js ', ID.toUpperCase())), { src: 'https://umami.exemplo.test/script.js', websiteId: ID });
});

test('atributos: vazio sem configuração; com ela, só o nome do evento e valores da lista', () => {
    assert.deepEqual(atributosEvento('demonstracao-abrir', { local: 'topo', canal: 'whatsapp' }, null), {});
    assert.deepEqual(atributosEvento('demonstracao-abrir', { local: 'plano-premium', canal: 'email', plano: 'premium' }, CONFIG), {
        'data-umami-event': 'demonstracao-abrir', 'data-umami-event-local': 'plano-premium', 'data-umami-event-canal': 'email', 'data-umami-event-plano': 'premium',
    });
    assert.deepEqual(atributosEvento('whatsapp-clique', { local: undefined, assunto: 'equipe' }, CONFIG), { 'data-umami-event': 'whatsapp-clique', 'data-umami-event-assunto': 'equipe' });
});

test('dados pessoais e chaves fora da lista nunca saem no evento', () => {
    const pessoais = { nome: 'Maria Silva', email: 'maria@exemplo.com', telefone: '+55 61 98273-7487', cnpj: '69.938.612/0001-26', local: 'maria@exemplo.com', plano: '61982737487' };
    for (const evento of NOMES_EVENTOS) {
        const dados = dadosPermitidos(evento, pessoais as unknown as DadosEvento<typeof evento>);
        assert.deepEqual(dados, {}, evento);
        const atributos = JSON.stringify(atributosEvento(evento, pessoais as unknown as DadosEvento<typeof evento>, CONFIG));
        for (const valor of Object.values(pessoais)) assert.ok(!atributos.includes(valor), `${evento}: ${valor}`);
    }
    assert.deepEqual(dadosPermitidos('preco-ciclo', { ciclo: 'anual' }), { ciclo: 'anual' });
    assert.deepEqual(atributosEvento('inexistente' as never, {}, CONFIG), {});
});

test('registrarEvento: sem o script não faz nada; com ele, envia só os dados permitidos; erro do rastreador não escapa', () => {
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'mensal' }, undefined), false);
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'mensal' }, {}), false);
    const chamadas: unknown[][] = [];
    const janela = { umami: { track: (...args: unknown[]) => { chamadas.push(args); } } };
    assert.equal(registrarEvento('plano-escolher', { local: 'calculadora', plano: 'profissional', email: 'x@y.z' } as never, janela), true);
    assert.deepEqual(chamadas, [['plano-escolher', { local: 'calculadora', plano: 'profissional' }]]);
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, { umami: { track: () => { throw new Error('falhou'); } } }), false);
});

const dubles = { 'components/site/estilos': { cx: (...nomes: string[]) => nomes.filter(Boolean).join(' ') } };
const componente = (exportado: string) => carregarModulo('components/site/elementos.tsx', dubles, new Map())[exportado] as ComponentType<Record<string, unknown>>;
const contato = { contato: 'https://wa.me/5561999990000?text=oi', fundador: 'https://wa.me/5561999990000?text=f', demonstracao: 'https://wa.me/5561999990000?text=d', demonstracaoEmail: null, emailHref: null, fundadorEmail: null };

test('botões do site: HTML igual ao de antes sem Umami; com Umami, eventos certos sem dado pessoal', () => {
    const antes = { ...process.env };
    try {
        delete process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL; delete process.env.NEXT_PUBLIC_UMAMI_VENDA_WEBSITE_ID;
        const desligado = renderToStaticMarkup(createElement(componente('Cadastro'), { aberto: false, contato, local: 'topo' }));
        assert.ok(!desligado.includes('data-umami'));
        Object.assign(process.env, env(CONFIG.src, ID));
        const demo = renderToStaticMarkup(createElement(componente('Cadastro'), { aberto: false, contato, local: 'plano-essencial', plano: 'essencial' }));
        assert.match(demo, /data-umami-event="demonstracao-abrir"/);
        assert.match(demo, /data-umami-event-canal="whatsapp"/);
        assert.match(demo, /data-umami-event-plano="essencial"/);
        const teste = renderToStaticMarkup(createElement(componente('Cadastro'), { aberto: true, local: 'topo' }));
        assert.match(teste, /data-umami-event="cadastro-abrir"/);
        const whats = renderToStaticMarkup(createElement(componente('Contato'), { config: contato, flutuante: true }));
        assert.match(whats, /data-umami-event="whatsapp-clique"/);
        assert.match(whats, /data-umami-event-local="flutuante"/);
        const fundador = renderToStaticMarkup(createElement(componente('Contato'), { config: contato, fundador: true }));
        assert.match(fundador, /data-umami-event-assunto="fundador"/);
        const barra = renderToStaticMarkup(createElement(componente('BarraCelular'), { aberto: true, config: contato }));
        assert.equal(barra.match(/data-umami-event="/g)?.length, 2);
        for (const html of [demo, whats, fundador, barra]) {
            const valores = [...html.matchAll(/data-umami-event[\w-]*="([^"]*)"/g)].map(m => m[1]);
            for (const valor of valores) assert.match(valor, /^[a-z-]+$/, valor);
        }
    } finally {
        for (const chave of Object.keys(process.env)) if (!(chave in antes)) delete process.env[chave];
        Object.assign(process.env, antes);
    }
});

function arquivos(pasta: string): string[] {
    return readdirSync(pasta).flatMap(nome => { const caminho = join(pasta, nome); return statSync(caminho).isDirectory() ? arquivos(caminho) : /\.(ts|tsx)$/.test(nome) ? [caminho] : []; });
}

test('o script só é montado pelo site de venda: nada no layout raiz, no painel nem em outra rota', () => {
    const quemUsa = [...arquivos('app'), ...arquivos('components')].filter(f => /UmamiVenda|configuracaoUmamiVenda/.test(readFileSync(f, 'utf8'))).map(f => f.replace(/\\/g, '/'));
    assert.deepEqual(quemUsa.sort(), ['components/site/Site.tsx', 'components/site/UmamiVenda.tsx']);
    const rotasDoSite = arquivos('app').filter(f => readFileSync(f, 'utf8').includes("from '@/components/site/Site'")).map(f => f.replace(/\\/g, '/')).sort();
    assert.deepEqual(rotasDoSite, ['app/conheca/page.tsx', 'app/planos/page.tsx']);
    const umami = readFileSync('components/site/UmamiVenda.tsx', 'utf8');
    assert.match(umami, /from 'next\/script'/);
    assert.match(umami, /strategy="afterInteractive"/);
});
