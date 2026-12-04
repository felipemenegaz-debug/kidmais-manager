import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ComponentType, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { antesDeEnviarVenda, atributosEvento, configuracaoUmamiVenda, dadosPermitidos, instalarAntesDeEnviar, NOME_ANTES_DE_ENVIAR, NOMES_EVENTOS, referrerLimpoVenda, registrarEvento, urlLimpaVenda, type ConfiguracaoUmami, type DadosEvento } from './umami.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { NOMES_EVENTOS_PUBLICOS } from './umami-publico.ts';

const ID = '6f1c2b1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const HOST_VENDA = 'iafest.demerzellabs.com.br';
const CONFIG = { src: 'http://localhost:3300/script.js', websiteId: ID, campanhas: [] as string[] };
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
    assert.deepEqual(configuracaoUmamiVenda(env(' https://umami.exemplo.test/script.js ', ID.toUpperCase())), { src: 'https://umami.exemplo.test/script.js', websiteId: ID, campanhas: [] });
    assert.deepEqual(configuracaoUmamiVenda({ ...env('https://u.test/s.js', ID), UMAMI_VENDA_CAMPANHAS: ' Lancamento-2027 ,maria.silva, black_friday ,lancamento-2027,a b' })?.campanhas, ['lancamento-2027', 'black_friday']);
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

test('nomes dos eventos de venda são distintos dos eventos públicos dos buffets', () => {
    const publicos = new Set<string>(NOMES_EVENTOS_PUBLICOS);
    assert.deepEqual(NOMES_EVENTOS.filter(nome => publicos.has(nome)), []);
});

const ligada = (janela: Record<string, unknown>, campanhas: string[] = []) => { instalarAntesDeEnviar({ ...CONFIG, campanhas }, janela as never); return janela as never; };

const filtrarVenda = (tipo: unknown, carga: unknown) => antesDeEnviarVenda(tipo, carga, CONFIG);

test('registrarEvento: sem o script ou sem a configuração de venda não faz nada; com os dois, envia só os dados permitidos', () => {
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'mensal' }, undefined), false);
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'mensal' }, ligada({})), false);
    const chamadas: unknown[][] = [];
    const track = (...args: unknown[]) => { chamadas.push(args); };
    // rastreador presente (de outro código), mas o site de venda não instalou a barreira: desligado
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, { umami: { track } }), false);
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, { umami: { track }, [NOME_ANTES_DE_ENVIAR]: () => ({}) }), false);
    assert.deepEqual(chamadas, []);
    assert.equal(registrarEvento('plano-escolher', { local: 'calculadora', plano: 'profissional', email: 'x@y.z' } as never, ligada({ umami: { track } })), true);
    assert.deepEqual(chamadas, [['plano-escolher', { local: 'calculadora', plano: 'profissional' }]]);
    assert.equal(registrarEvento('toString' as never, {}, ligada({ umami: { track } })), false);
    assert.equal(chamadas.length, 1);
});

test('registrarEvento nunca lança: erro do rastreador, getter que lança e Promise rejeitada', async () => {
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, ligada({ umami: { track: () => { throw new Error('falhou'); } } })), false);
    const comGetter = ligada({});
    Object.defineProperty(comGetter, 'umami', { get() { throw new Error('getter'); } });
    assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, comGetter), false);
    const naoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => { naoTratadas.push(motivo); };
    process.on('unhandledRejection', ouvir);
    try {
        assert.equal(registrarEvento('preco-ciclo', { ciclo: 'anual' }, ligada({ umami: { track: () => Promise.reject(new Error('rede')) } })), true);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(naoTratadas, []);
    } finally { process.off('unhandledRejection', ouvir); }
});

test('nomes e chaves herdados (toString, constructor) não passam nem quebram', () => {
    assert.deepEqual(atributosEvento('toString' as never, {}, CONFIG), {});
    assert.deepEqual(atributosEvento('constructor' as never, {}, CONFIG), {});
    assert.deepEqual(dadosPermitidos('preco-ciclo', { constructor: 'x', toString: 'anual', ciclo: 'mensal' } as never), { ciclo: 'mensal' });
    assert.deepEqual(atributosEvento('plano-escolher', { constructor: 'x', plano: 'premium' } as never, CONFIG), { 'data-umami-event': 'plano-escolher', 'data-umami-event-plano': 'premium' });
    assert.equal(filtrarVenda('event', { website: ID, url: '/conheca', name: 'hasOwnProperty' }), null);
});

test('before-send: URL só com a rota e UTMs seguras; e-mail, telefone e outros parâmetros não saem', () => {
    const carga = (extra: Record<string, unknown>) => ({ website: ID, hostname: HOST_VENDA, screen: '1280x800', language: 'pt-BR', title: 'iA.Fest — maria@exemplo.com', id: 'visitante-1', salt: 's', tag: undefined, referrer: '', ...extra });
    const vista = antesDeEnviarVenda('event', carga({ url: 'https://iafest.test/conheca?email=pessoa%40example.org&telefone=61982737487&utm_source=google&utm_medium=cpc&utm_campaign=umami-venda-20261202&utm_term=maria%40x.com&utm_content=61982737487#contato' }), { ...CONFIG, campanhas: ['umami-venda-20261202'] });
    assert.deepEqual(vista, { website: ID, hostname: HOST_VENDA, screen: '1280x800', language: 'pt-BR', url: '/conheca?utm_source=google&utm_medium=cpc&utm_campaign=umami-venda-20261202', title: '/conheca', referrer: '' });
    const clique = filtrarVenda('event', carga({ url: '/planos/?nome=Maria+Silva', referrer: 'https://www.google.com/search?q=maria%40x.com', name: 'demonstracao-abrir', data: { local: 'plano-premium', canal: 'whatsapp', email: 'maria@exemplo.com' } }));
    assert.deepEqual(clique, { website: ID, hostname: HOST_VENDA, screen: '1280x800', language: 'pt-BR', url: '/planos', title: '/planos', referrer: 'https://www.google.com', name: 'demonstracao-abrir', data: { local: 'plano-premium', canal: 'whatsapp' } });
    const saida = JSON.stringify([vista, clique]);
    // sem a campanha na lista do servidor, utm_campaign não sai
    assert.equal(urlLimpaVenda('/conheca?utm_source=google&utm_campaign=umami-venda-20261202'), '/conheca?utm_source=google');
    for (const pessoal of ['@', 'pessoa', 'maria', 'Maria', '61982737487', 'telefone', 'visitante-1']) assert.ok(!saida.includes(pessoal), pessoal);
});

test('before-send instalado: visita e clique usam o ID configurado e descartam metadados pessoais', () => {
    const janela = ligada({}) as Record<string, unknown>;
    const barreira = janela[NOME_ANTES_DE_ENVIAR] as typeof filtrarVenda;
    const carga = {
        website: 'Maria Silva', url: '/planos', screen: '61982737487x800',
        language: 'pt-BR-x-maria-silva', tag: 'pessoa@example.org',
    };
    const esperado = { website: ID, url: '/planos', title: '/planos', referrer: '' };
    const clique = { name: 'cadastro-abrir', data: { local: 'topo' } };
    assert.deepEqual(barreira('event', carga), esperado);
    assert.deepEqual(barreira('event', { ...carga, ...clique }), { ...esperado, ...clique });
    for (const screen of ['0x800', '1280x0', '1280x800.5', '1280x800\n', '1280x800-pessoa']) {
        assert.deepEqual(barreira('event', { ...carga, screen }), esperado);
    }
});

test('before-send: visita e clique omitem host pessoal e preservam o host de venda autorizado', () => {
    const payloads = [{}, { name: 'cadastro-abrir', data: { local: 'topo' } }];
    for (const payload of payloads) {
        const carga = { website: ID, url: '/planos', referrer: '', ...payload };
        const esperado = { ...carga, title: '/planos' };
        const pessoal = 'maria-silva.exemplo.test';
        assert.deepEqual(filtrarVenda('event', { ...carga, hostname: pessoal, url: `https://${pessoal}/planos` }), esperado);
        assert.deepEqual(filtrarVenda('event', { ...carga, hostname: HOST_VENDA, url: `https://${HOST_VENDA}/planos` }), { ...esperado, hostname: HOST_VENDA });
    }
});

test('before-send: UTM com valor livre (nome, telefone) não sai, na visita e no clique, pela barreira instalada', () => {
    const janela = ligada({}, ['lancamento-2027']) as Record<string, unknown>;
    const barreira = janela[NOME_ANTES_DE_ENVIAR] as (tipo: unknown, carga: unknown) => Record<string, unknown> | null;
    const url = 'https://iafest.test/conheca?utm_term=Maria.Silva&utm_content=11-99999-0000&utm_source=Maria.Silva&utm_medium=11-99999-0000&utm_campaign=joao.souza';
    const vista = barreira('event', { website: ID, url });
    const clique = barreira('event', { website: ID, url, name: 'whatsapp-clique', data: { local: 'rodape' } });
    assert.equal(vista?.url, '/conheca');
    assert.equal(clique?.url, '/conheca');
    for (const pessoal of ['maria', '99999', 'joao']) assert.ok(!JSON.stringify([vista, clique]).toLowerCase().includes(pessoal), pessoal);
    assert.equal(barreira('event', { website: ID, url: '/planos?utm_source=Instagram&utm_medium=social&utm_campaign=Lancamento-2027&utm_term=x' })?.url, '/planos?utm_source=instagram&utm_medium=social&utm_campaign=lancamento-2027');
});

test('before-send: fora das rotas de venda, tipo diferente de event ou sem website, nada é enviado', () => {
    for (const url of ['/admin', '/admin/login', '/cadastro?email=x%40y.z', '/convite/abc123', '/b/kidmais', '/', '/conheca-x', 'javascript:alert(1)', '', 42]) {
        assert.equal(filtrarVenda('event', { website: ID, url }), null, String(url));
    }
    assert.equal(filtrarVenda('identify', { website: ID, url: '/conheca', data: { email: 'x@y.z' } }), null);
    assert.equal(filtrarVenda('event', { url: '/conheca' }), null);
    assert.equal(filtrarVenda('event', null), null);
    assert.equal(filtrarVenda('event', { website: ID, url: '/conheca', name: 'pedido-enviado' }), null);
    assert.equal(referrerLimpoVenda('/convite/token-secreto?x=1'), '');
    assert.equal(referrerLimpoVenda('/planos?email=x%40y.z'), '/planos');
    assert.equal(referrerLimpoVenda('android-app://com.whatsapp/'), '');
    // r3: só origens conhecidas; um domínio com nome de pessoa não sai, na visita nem no clique
    for (const pessoal of ['https://maria-silva.exemplo.test/', 'https://maria-silva.google.com.evil.test/', 'https://www-google.com/', 'https://google.com:8443/', 'https://joao.blogspot.com/post']) {
        assert.equal(referrerLimpoVenda(pessoal), '', pessoal);
        assert.equal(filtrarVenda('event', { website: ID, url: '/planos', referrer: pessoal })?.referrer, '', pessoal);
        assert.equal(filtrarVenda('event', { website: ID, url: '/planos', referrer: pessoal, name: 'cadastro-abrir', data: { local: 'topo' } })?.referrer, '', pessoal);
    }
    const carga = { website: ID, url: '/planos', referrer: 'https://www.google.com/' };
    assert.equal(filtrarVenda('event', carga)?.referrer, 'https://www.google.com');
    assert.equal(filtrarVenda('event', { ...carga, name: 'cadastro-abrir', data: { local: 'topo' } })?.referrer, 'https://www.google.com');
    assert.equal(filtrarVenda('event', { website: ID, url: '/planos', referrer: 'https://L.Instagram.com/?u=x', name: 'cadastro-abrir', data: { local: 'topo' } })?.referrer, 'https://l.instagram.com');
    assert.equal(referrerLimpoVenda('http://www.google.com.br/url?q=maria'), 'https://www.google.com.br');
    assert.equal(urlLimpaVenda('/CONHECA?utm_source=Instagram'), '/conheca?utm_source=instagram');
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

test('SiteVenda só monta UmamiVenda com configuração válida em /conheca e /planos', async () => {
    const renderizados: ConfiguracaoUmami[] = [];
    const UmamiVenda = ({ config }: { config: ConfiguracaoUmami }) => { renderizados.push(config); return null; };
    const vazio = () => null;
    let ambiente = env();
    const SiteVenda = carregarModulo('components/site/Site.tsx', {
        ...dubles,
        'next/image': vazio,
        'lib/cadastro/publico': { situacaoCadastro: () => ({ ativo: false }) },
        'lib/site/fundador-servidor': { resumoCampanhaSite: async () => null },
        'components/site/fonte': { fonteTexto: { variable: '' }, fonteTitulo: { variable: '' } },
        'components/site/NavegacaoSite': vazio,
        'components/site/FundoFesta': vazio,
        'components/site/Planos': vazio,
        'components/site/secoes': { AntesDepois: vazio, ComoFunciona: vazio, Confianca: vazio, Duvidas: vazio, Hero: vazio, Modulos: vazio, Paineis: vazio, WallE: vazio },
        'components/site/interativos': { PausaGlobal: vazio },
        'components/site/UmamiVenda': UmamiVenda,
        'lib/analytics/umami': { atributosEvento, configuracaoUmamiVenda: () => configuracaoUmamiVenda(ambiente) },
    }).default as (props: { somentePlanos: boolean }) => Promise<ReactElement>;

    const cenarios = [
        { descricao: 'variáveis ausentes', ambiente: env(), esperado: [] },
        { descricao: 'ID ausente', ambiente: env(CONFIG.src), esperado: [] },
        { descricao: 'URL ausente', ambiente: env(undefined, ID), esperado: [] },
        { descricao: 'URL inválida', ambiente: env('script.js', ID), esperado: [] },
        { descricao: 'ID inválido', ambiente: env(CONFIG.src, 'inválido'), esperado: [] },
        { descricao: 'configuração válida', ambiente: env(CONFIG.src, ID), esperado: [CONFIG] },
    ];
    for (const somentePlanos of [false, true]) {
        for (const cenario of cenarios) {
            ambiente = cenario.ambiente;
            renderizados.length = 0;
            renderToStaticMarkup(await SiteVenda({ somentePlanos }));
            assert.deepEqual(renderizados, cenario.esperado, `${somentePlanos ? '/planos' : '/conheca'}: ${cenario.descricao}`);
        }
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
    assert.match(umami, /data-before-send=\{NOME_ANTES_DE_ENVIAR\}/);
    // a barreira é instalada no render, antes do <Script> (cujo efeito injeta o rastreador)
    const instalacao = umami.indexOf('instalarAntesDeEnviar(config);');
    assert.ok(instalacao >= 0 && instalacao < umami.indexOf('return <Script'));
    const site = readFileSync('components/site/Site.tsx', 'utf8');
    assert.match(site, /atributosEvento\('email-clique', \{ local: 'contato', assunto: 'equipe' \}\)/);
});
