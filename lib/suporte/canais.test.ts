import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { canaisSuporte, ROTA_AJUDA } from './canais.ts';
import { referenciaDoErro } from '../../components/erro/referencia.ts';
import ts from 'typescript';
import * as errosDoServidor from '../http/erros-do-servidor.ts';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../../components/admin/teste-componente.ts';
import { jsx } from 'react/jsx-runtime';
import { artigoDaRota, rotaDaAjuda } from './ajuda-da-tela.ts';

test('canais: sem configuração não mostra nada nem "a definir"', () => {
    const c = canaisSuporte({});
    assert.equal(c.configurado, false);
    assert.equal(c.email, null);
    assert.equal(c.whatsappHref, null);
    assert.equal(c.horario, null, 'horário sozinho não é canal');
    assert.equal(JSON.stringify(c).includes('a definir'), false);
    assert.equal(canaisSuporte({ SITE_ATENDIMENTO_HORARIO: 'Seg a sex' }).configurado, false);
});

test('canais: e-mail e WhatsApp válidos viram links', () => {
    const c = canaisSuporte({ SITE_ATENDIMENTO_EMAIL: ' suporte@exemplo.com.br ', SITE_ATENDIMENTO_WHATSAPP: '+55 61 99999-0000', SITE_ATENDIMENTO_HORARIO: 'Seg a sex, 9h às 18h' });
    assert.equal(c.configurado, true);
    assert.equal(c.email, 'suporte@exemplo.com.br');
    assert.equal(c.emailHref, 'mailto:suporte@exemplo.com.br?subject=Suporte%20iA.Fest');
    assert.match(c.whatsappHref ?? '', /^https:\/\/wa\.me\/5561999990000\?text=/);
    assert.equal(c.whatsapp, '+55 61 99999-0000');
    assert.equal(c.horario, 'Seg a sex, 9h às 18h');
});

test('canais: valores inválidos não geram link', () => {
    for (const email of ['a definir', 'sem-arroba', 'a@b', 'x@y.com?bcc=z@w.com', 'a b@c.com']) assert.equal(canaisSuporte({ SITE_ATENDIMENTO_EMAIL: email }).email, null, email);
    // Mesma validação do site (linkWhatsApp): curto demais ou com letras não vira link.
    assert.equal(canaisSuporte({ SITE_ATENDIMENTO_WHATSAPP: '9999-0000' }).whatsappHref, null);
    assert.equal(canaisSuporte({ SITE_ATENDIMENTO_WHATSAPP: 'a definir' }).whatsappHref, null);
    const so = canaisSuporte({ SITE_ATENDIMENTO_WHATSAPP: '5561999990000' });
    assert.equal(so.configurado, true);
    assert.equal(so.emailHref, null);
});

test('referência do erro: só digest válido; erro do navegador fica sem código', () => {
    assert.equal(referenciaDoErro({ digest: '1234567890' }), '1234567890');
    assert.equal(referenciaDoErro({ digest: ' abc_DEF-1 ' }), 'abc_DEF-1');
    assert.equal(referenciaDoErro({}), null);
    assert.equal(referenciaDoErro(null), null);
    assert.equal(referenciaDoErro({ digest: 42 }), null);
    assert.equal(referenciaDoErro({ digest: '<script>' }), null);
    assert.equal(referenciaDoErro({ digest: 'x'.repeat(65) }), null);
});

/** api-response.ts carregado de verdade; as classes de erro de domínio viram dublês que nunca casam (cai no 500). */
function carregarApiResponse() {
    const js = ts.transpileModule(readFileSync(new URL('../http/api-response.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const NextResponse = { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init) };
    const duble = new Proxy({}, { get: (_alvo, nome) => typeof nome !== 'string' ? undefined : nome.startsWith('is') ? () => false : nome === 'schemaAusente' ? () => null : class {} });
    const exports: Record<string, unknown> = {};
    new Function('require', 'exports', js)((nome: string) => nome === 'next/server' ? { NextResponse } : nome === './erros-do-servidor.ts' ? errosDoServidor : duble, exports);
    return exports as { apiErrorResponse(e: unknown): Response; referenciaErroInterno(): string };
}

test('API 500: referência curta, aleatória, no corpo e no log', async () => {
    const { apiErrorResponse, referenciaErroInterno } = carregarApiResponse();
    const a = referenciaErroInterno();
    assert.match(a, /^[0-9A-F]{8}$/);
    assert.notEqual(a, referenciaErroInterno());
    const original = console.error;
    const logs: unknown[][] = [];
    console.error = (...args: unknown[]) => { logs.push(args); };
    try {
        const res = apiErrorResponse(new Error('falha interna com detalhe sensível'));
        assert.equal(res.status, 500);
        const corpo = await res.json() as { erro: string; codigo: string; referencia: string };
        assert.equal(corpo.codigo, 'ERRO_INTERNO');
        assert.match(corpo.referencia, /^[0-9A-F]{8}$/);
        assert.equal(corpo.erro, `Erro interno ao processar a solicitação. Código de referência: ${corpo.referencia}.`);
        assert.equal(corpo.erro.includes('sensível'), false, 'detalhe do erro não vai ao cliente');
        assert.equal(String(logs[0]?.[0]).includes(corpo.referencia), true);
    } finally { console.error = original; }
});

test('Admin: ajuda aberta com acesso bloqueado e sem empresa; avisos apontam para ela', () => {
    assert.equal(ROTA_AJUDA, '/admin/ajuda');
    const shell = readFileSync(new URL('../../components/admin/AdminShell.tsx', import.meta.url), 'utf8');
    assert.match(shell, /ROTAS_ABERTAS_BLOQUEADO = \[[^\]]*ROTA_AJUDA\]/);
    assert.match(shell, /ROTAS_ABERTAS_SEM_EMPRESA = \['\/admin\/conexoes-ia', '\/admin\/perfil', ROTA_AJUDA\]/);
    // D-RC-10 (Recongelar C r3.1): conexões abertas também com a empresa bloqueada; nome exato, sem prefixo.
    assert.match(shell, /ROTAS_ABERTAS_BLOQUEADO = \['\/admin\/conexoes-ia', /);
    for (const arquivo of ['WhatsappConfiguracao.tsx', 'Assinatura.tsx', 'AssinaturaAcoes.tsx', 'atendimento/PrivacidadeAtendimento.tsx']) {
        const fonte = readFileSync(new URL(`../../components/admin/${arquivo}`, import.meta.url), 'utf8');
        assert.match(fonte, /<Link href=\{ROTA_AJUDA\}>/, arquivo);
    }
    const pagina = readFileSync(new URL('../../app/admin/ajuda/page.tsx', import.meta.url), 'utf8');
    assert.equal(/>[^<{]*a definir/.test(pagina), false, 'nenhum texto visível "a definir"');
    assert.match(pagina, /dynamic = 'force-dynamic'/);
});

function montarAjuda(env: Record<string, string>) {
    const tela = carregarComponente('app/admin/ajuda/page.tsx', {
        'next/link': { default: 'a' },
        '@/components/admin/admin.module.css': cssFalso,
        '@/components/admin/workspace.module.css': cssFalso,
        '@/components/admin/ajuda/ajuda.module.css': cssFalso,
        '@/lib/suporte/canais': { canaisSuporte: () => canaisSuporte(env) },
        // Central de ajuda (S3) fica fora deste teste: sem corpus, a seção de artigos não aparece (lib/suporte/central.test.ts).
        '@/components/admin/ajuda/CodigoSuporte': { default: 'CodigoSuporte' },
        '@/lib/suporte/central': { artigosDaCentral: () => [], buscarNaCentral: () => [], rotaDoArtigo: (id: string) => id, CONSULTA_MAX: 120 },
        '@/lib/conhecimento/carregar': { carregarCorpusAprovado: () => null },
        '@/lib/financeiro/calculos': { hojeBrasilia: () => '2026-11-01' },
    });
    return tela.render('default', {}) as Promise<unknown>;
}

test('página de ajuda: canais configurados viram links; sem canais, orientação sem "a definir"', async () => {
    const com = await montarAjuda({ SITE_ATENDIMENTO_EMAIL: 'suporte@exemplo.com.br', SITE_ATENDIMENTO_WHATSAPP: '+55 61 99999-0000', SITE_ATENDIMENTO_HORARIO: 'Seg a sex, 9h às 18h' });
    const links = elementos(com).filter((e) => typeof e.props.href === 'string').map((e) => String(e.props.href));
    // WhatsApp: o link sem código vem do servidor; o componente acrescenta o código de suporte no navegador.
    const whatsapp = elementos(com).find((e) => e.type === 'CodigoSuporte' && e.props.numero);
    assert.match(String(whatsapp?.props.hrefSemCodigo), /^https:\/\/wa\.me\/5561999990000\?text=/);
    assert.equal(whatsapp?.props.numero, '+55 61 99999-0000');
    assert(links.includes('mailto:suporte@exemplo.com.br?subject=Suporte%20iA.Fest'));
    assert(links.includes('/admin/inicio') && links.includes('/admin/assinatura') && links.includes('/admin/perfil'));
    assert.match(texto(com), /Horário de atendimento: Seg a sex, 9h às 18h/);
    assert.match(texto(com), /nunca pede a sua senha/);

    const sem = await montarAjuda({});
    assert.equal(texto(sem).includes('a definir'), false);
    assert.match(texto(sem), /ainda não foram publicados neste ambiente/);
    assert.equal(elementos(sem).some((e) => String(e.props.href ?? '').startsWith('mailto:') || String(e.props.href ?? '').startsWith('https://wa.me') || Boolean(e.props.numero)), false);
});

test('erro do Admin: mostra o digest como referência e leva ao suporte', () => {
    const tela = carregarComponente('app/admin/error.tsx', {
        'next/link': { default: 'a' },
        '@/components/admin/admin.module.css': cssFalso,
        '@/lib/suporte/rota': { ROTA_AJUDA },
        '@/components/erro/referencia': { referenciaDoErro },
    });
    let tentou = 0;
    const comDigest = tela.render('default', { error: Object.assign(new Error('x'), { digest: '987654321' }), retry: () => { tentou++; } });
    assert.match(texto(comDigest), /Código de referência: 987654321/);
    assert(elementos(comDigest).some((e) => e.props.href === '/admin/ajuda'));
    const botao = elementos(comDigest).find((e) => e.type === 'button');
    (botao?.props.onClick as () => void)();
    assert.equal(tentou, 1);
    const semDigest = tela.render('default', { error: new Error('x'), retry: () => {} });
    assert.equal(texto(semDigest).includes('Código de referência'), false);
});

test('D-RC-10: /admin/conexoes-ia renderiza com a empresa bloqueada e sem empresa ativa; o resto do painel segue fechado', async () => {
    // AdminShell real com sessão sintética (Recongelar C r3.1, P2-2 do Astra). O dono de uma empresa bloqueada continua
    // podendo ver e revogar as conexões dos assistentes; a exceção é do caminho exato, nunca por prefixo.
    const marca = (nome: string) => Object.assign(function Marca() { return null; }, { displayName: nome });
    const contextoFalso = () => ({ Provider: function Provider(p: { children?: unknown }) { return p.children; } });
    let caminho = '/admin/conexoes-ia';
    let sessao: object = {};
    const deps = {
        'next/navigation': { usePathname: () => caminho, useRouter: () => ({ replace() {}, push() {} }) },
        'next/link': { default: marca('Link') },
        '@/lib/http/admin-fetch': { trocarEmpresaAtiva: async () => ({}) },
        '@/lib/http/contexto-empresa-cliente': { marcaDaSessao: () => 0, registrarContextoEmpresa: () => true, reiniciarContextoEmpresa() {}, saidaDaSessaoEmAndamento: () => false, sessaoObsoletaDesde: () => false },
        '@/lib/enderecos/cliente': { conferirLeituraDaSessao: (l: { resposta: { json: () => unknown } }) => l.resposta.json(), enderecoFinal: () => false },
        './shell.module.css': cssFalso, './tokens.module.css': cssFalso, './admin.module.css': cssFalso,
        './AdminIcon': { AdminIcon: marca('AdminIcon') },
        '@/lib/admin/navegacao': { itemAtivo: () => false, itensNavegacao: () => [] },
        './sair': { lembrarCsrf() {}, sairDaSessao: async () => {} },
        './PermissoesAdmin': { PermissoesAdminContext: contextoFalso() },
        './tela-inteira': { TelaInteiraContext: contextoFalso() },
        './inteligencia/PerguntarKidmais': { BotaoPerguntarKidmais: marca('BotaoPerguntarKidmais'), PerguntarKidmaisProvider: marca('PerguntarKidmaisProvider') },
        './LogoEmpresa': { default: marca('LogoEmpresa'), LogoEmpresaContext: contextoFalso(), MarcaEmpresa: marca('MarcaEmpresa'), useLogoEmpresa: () => null },
        './AvisoContexto': { default: marca('AvisoContexto') },
        './AvisoSemUso': { default: marca('AvisoSemUso') },
        '@/lib/http/uso-da-pagina': { cabecalhoDaLeitura: () => ({}) },
        './AvisoComercial': { default: marca('AvisoComercial') },
        './ExportacaoDados': { ExportacaoEmpresasSuspensas: marca('ExportacaoEmpresasSuspensas') },
        '@/lib/suporte/rota': { ROTA_AJUDA: '/admin/ajuda' },
        '@/lib/suporte/ajuda-da-tela': { artigoDaRota, rotaDaAjuda },
        '@/lib/financeiro/calculos': { hojeBrasilia: () => '2026-11-09' },
        './ajuda/CodigoSuporte': { EmpresaSuporteContext: contextoFalso() },
        './AssistenteAgenda': { AssistenteAgendaPendente: marca('AssistenteAgendaPendente') },
        '@/lib/http/retorno-login': { CONSENTIMENTO_MCP: '/admin/conexoes-ia/autorizar', loginDestaPagina: () => '/admin/login' },
    };
    const EMPRESAS = [{ id: '11111111-1111-4111-8111-111111111111', nome: 'Buffet Teste', papel: 'REPRESENTANTE_AUTORIZADO' }];
    const globais = globalThis as Record<string, unknown>;
    const antes = { window: globais.window, fetch: globais.fetch };
    globais.window = { setInterval: () => 0, setTimeout: () => 0, addEventListener() {}, removeEventListener() {}, location: { replace() {} } };
    globais.fetch = async () => ({ json: async () => ({ ok: true, data: sessao }) });
    async function montar(rota: string, opcoes: { nivel?: string; empresas?: typeof EMPRESAS } = {}) {
        caminho = rota;
        const empresas = opcoes.empresas ?? EMPRESAS;
        sessao = { usuarioId: 'u1', nome: 'Ana', sessaoId: 's1', csrf: 'c', cadastroAberto: false, recursos: {}, comercial: { nivel: opcoes.nivel ?? 'ATIVO', cobrado: true },
            contexto: { empresas, empresaAtual: empresas[0] ?? null, gestaoNaEmpresa: true, plataforma: false, desenvolvedor: false, selecaoNecessaria: false } };
        const props = { children: jsx('section', { id: 'tela-conexoes' }), artigosAjuda: [] };
        const shell = carregarComponente('components/admin/AdminShell.tsx', deps);
        shell.render('default', props);
        shell.efeitos();
        for (let i = 0; i < 5; i++) await tique();
        const arvore = shell.render('default', props);
        return { tela: elementos(arvore).some((e) => e.props?.id === 'tela-conexoes'), titulo: texto(elementos(arvore).find((e) => e.type === 'h1')) };
    }
    try {
        // Controle: sem bloqueio e com empresa, a tela de conexões abre.
        assert((await montar('/admin/conexoes-ia')).tela, 'conexões com acesso normal');
        // Empresa bloqueada: conexões abertas; tela de negócio bloqueada.
        const bloqueada = await montar('/admin/conexoes-ia', { nivel: 'BLOQUEADO' });
        assert(bloqueada.tela, 'conexões abertas com a empresa bloqueada');
        assert.notEqual(bloqueada.titulo, 'Acesso suspenso até a assinatura');
        const negocioBloqueado = await montar('/admin/contratos', { nivel: 'BLOQUEADO' });
        assert.equal(negocioBloqueado.tela, false);
        assert.equal(negocioBloqueado.titulo, 'Acesso suspenso até a assinatura');
        // Sem empresa ativa: conexões abertas; tela de negócio no aviso de sem empresa.
        const semEmpresa = await montar('/admin/conexoes-ia', { empresas: [] });
        assert(semEmpresa.tela, 'conexões abertas sem empresa ativa');
        assert.notEqual(semEmpresa.titulo, 'Sem empresa ativa');
        const negocioSemEmpresa = await montar('/admin/contratos', { empresas: [] });
        assert.equal(negocioSemEmpresa.tela, false);
        assert.equal(negocioSemEmpresa.titulo, 'Sem empresa ativa');
        // Sem prefixo: subcaminho inventado segue fechado nos dois estados.
        for (const opcoes of [{ nivel: 'BLOQUEADO' }, { empresas: [] }]) {
            assert.equal((await montar('/admin/conexoes-ia-outra', opcoes)).tela, false, JSON.stringify(opcoes));
            assert.equal((await montar('/admin/conexoes-ia/qualquer', opcoes)).tela, false, JSON.stringify(opcoes));
        }
    } finally {
        globais.window = antes.window;
        globais.fetch = antes.fetch;
    }
});
