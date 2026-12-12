import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { classificarContratacao } from '../../lib/fechamentos/contratacoes.ts';
import { linksContratoDaFesta } from '../../lib/festas/apresentacao.ts';
// Observabilidade 6b-1: a rota importa o invólucro rota(); o teste usa o módulo real (transparente).
import * as rotaObservada from '../../lib/log/rota.ts';

const nativeRequire = createRequire(import.meta.url);
function carregar(caminho: string, mocks: Record<string, unknown>) {
    const output = ts.transpileModule(readFileSync(caminho, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    const exports: Record<string, unknown> = {};
    new Function('require', 'exports', output.outputText)((name: string) => {
        if (name in mocks) return mocks[name];
        if (['react', 'react/jsx-runtime', 'zod'].includes(name)) return nativeRequire(name);
        if (name === '@/lib/log/rota') return rotaObservada; throw Error(`Import não autorizado no teste offline: ${name}`);
    }, exports);
    return exports;
}
// Janela "Cancelar fechamento" real (05/12/2026): a condição do botão vem do mesmo módulo da revisão e de Contratos.
const cancelarFechamento = carregar('components/admin/CancelarFechamento.tsx', {
    '@/lib/http/admin-fetch': {}, './oportunidades/MotivoPerda': { MotivoPerda: () => null }, './CancelarFechamento.module.css': {},
});
const mocksLista = {
    'next/link': { default: ({ children, ...props }: React.ComponentProps<'a'>) => React.createElement('a', props, children), __esModule: true },
    '@/lib/http/admin-fetch': {}, './festa.module.css': {},
    '@/lib/contratos/documento/formatters': { formatarMoeda: (v: number) => `R$ ${v}`, formatarFormaPagamento: () => 'PIX à vista' },
    // Origem da negociação (Marketing): só aparece com mostrarOrigem (perfil do cliente); aqui fica desligada.
    '@/components/admin/marketing/OrigemPainel': { default: () => React.createElement('div', { 'data-origem': 'sim' }), __esModule: true },
    '@/components/admin/CancelarFechamento': cancelarFechamento,
    '@/components/admin/contrato-url': { urlContratosDaCliente: (id: string) => `/admin/contratos?clienteId=${id}` },
    '@/components/admin/LinhaReserva': { LinhaReserva: ({ r }: { r: { texto: string } }) => React.createElement('span', { 'data-reserva': '' }, r.texto) },
};
test('cards renderizam identificação, pagamento e links reais de revisão/contrato', () => {
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', mocksLista);
    const base = { id: 'f-sintetico', clienteId: 'cl-sintetico', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote sintético', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: 'PIX_AVISTA', contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false };
    const itens = [classificarContratacao({ ...base, clienteStatus: 'INATIVO' })!, classificarContratacao({ ...base, id: 'f2', contratoId: 'c-sintetico', edicaoEstado: 'AGUARDANDO_CLIENTE', valorContratual: '5000' })!];
    const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<{ itens: typeof itens }>, { itens }));
    for (const texto of ['Cliente sintético', '19/09/2026', '11:00–15:00', 'Pacote sintético', '40', 'PIX à vista', 'Criado em', 'Próximo passo', 'R$ 5000']) assert(html.includes(texto), texto);
    for (const href of ['/admin/fechamentos/f-sintetico/revisao', '/admin/contratos?contratoId=c-sintetico', '/contrato/c-sintetico']) assert(html.includes(`href="${href}"`), href);
    assert.equal((html.match(/Gerar contrato/g) ?? []).length, 1);
    assert.equal((html.match(/Cliente arquivado\/inativo/g) ?? []).length, 1);
    assert.doesNotMatch(html, /Cancelar fechamento/, 'sem aoCancelar a lista não oferece o cancelamento');
});

test('F4b: o card mostra o prazo da reserva do horário quando o item traz a reserva', () => {
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', mocksLista);
    const base = classificarContratacao({ id: 'f1', clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', contratoId: 'c1', edicaoEstado: 'AGUARDANDO_CLIENTE' } as never)!;
    const com = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<{ itens: unknown[] }>, { itens: [{ ...base, reserva: { texto: 'Horário reservado até 11/12 12:00', selo: null, vencida: false } }] }));
    assert.match(com, /data-reserva="">Horário reservado até 11\/12 12:00/);
    const sem = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<{ itens: unknown[] }>, { itens: [base] }));
    assert.doesNotMatch(sem, /data-reserva/);
});

test('Em contratação: "Cancelar fechamento" só no item AGUARDANDO_CONTRATO, com cliente e sem contrato', () => {
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', mocksLista);
    const base = { id: 'f1', clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: null, contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false };
    const casos = [
        { row: base, botao: true },
        { row: { ...base, id: 'f2', status: 'APROVADO' }, botao: false },
        { row: { ...base, id: 'f3', status: 'AGUARDANDO_APROVACAO' }, botao: false },
        { row: { ...base, id: 'f4', contratoId: 'c1', edicaoEstado: 'EM_ELABORACAO' }, botao: false },
        { row: { ...base, id: 'f5', clienteId: null }, botao: false },
    ];
    for (const { row, botao } of casos) {
        const itens = [classificarContratacao(row)!];
        const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<Record<string, unknown>>, { itens, aoCancelar: () => {} }));
        assert.equal(/Cancelar fechamento/.test(html), botao, `${row.status} ${row.contratoId ?? 'sem contrato'}`);
    }
    const pode = cancelarFechamento.podeCancelarFechamento as (i: object, permitido: boolean) => boolean;
    assert.equal(pode({ status: 'AGUARDANDO_CONTRATO', contratoId: null, clienteId: 'cl' }, true), true);
    assert.equal(pode({ status: 'AGUARDANDO_CONTRATO', contratoId: null, clienteId: 'cl' }, false), false, 'sem a permissão do servidor');
    // Sem aoCancelar (a tela só o passa com a permissão do servidor) não há botão.
    const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<Record<string, unknown>>, { itens: [classificarContratacao(base)!] }));
    assert.doesNotMatch(html, /Cancelar fechamento/);
});

for (const permissao of [true, false]) test(`Em contratação: ${permissao ? 'cancelar chama a rota com motivo e observação, tira o cartão, foca o aviso e relê a lista' : 'sem a permissão do servidor não há botão'}`, async () => {
    const { achar, carregarComponente, cssFalso, elementos, moduloReal, texto, tique } = await import('../admin/teste-componente.ts');
    const id = '33333333-3333-4333-8333-333333333333';
    const item = (status: string, contratoId: string | null = null) => ({ id: contratoId ? '44444444-4444-4444-8444-444444444444' : id, clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status, formaPagamento: null, contratoId, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false });
    let cancelado = false, leituras = 0;
    const envios: Array<{ url: string; corpo: unknown }> = [];
    const adminFetch = async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') { envios.push({ url, corpo: JSON.parse(String(init.body)) }); cancelado = true; return Response.json({ ok: true }); }
        leituras++;
        const itens = (cancelado ? [] : [item('AGUARDANDO_CONTRATO')]).concat([item('AGUARDANDO_CONTRATO', 'c1')]).map(r => classificarContratacao(r)!);
        return Response.json({ ok: true, data: { itens, total: itens.length, podeCancelarFechamento: permissao } });
    };
    function MotivoPerda() { return null; }
    const tela = carregarComponente('components/festas/Contratacoes.tsx', {
        'next/link': { default: 'a' }, '@/lib/http/admin-fetch': { adminFetch }, './festa.module.css': cssFalso,
        '@/lib/contratos/documento/formatters': { formatarMoeda: String, formatarFormaPagamento: String },
        '@/components/admin/marketing/OrigemPainel': { default: () => null },
        '@/components/admin/contrato-url': { urlContratosDaCliente: (id: string) => `/admin/contratos?clienteId=${id}` },
        '@/components/admin/LinhaReserva': { LinhaReserva: () => null },
        '@/components/admin/CancelarFechamento': moduloReal('components/admin/CancelarFechamento.tsx', {
            '@/lib/http/admin-fetch': { adminFetch }, './oportunidades/MotivoPerda': { MotivoPerda }, './CancelarFechamento.module.css': cssFalso,
        }),
    });
    const janelaGlobal = globalThis as { window?: unknown };
    const antes = janelaGlobal.window;
    janelaGlobal.window = { addEventListener() {}, removeEventListener() {}, setInterval: () => 0, clearInterval() {} };
    try {
        const totais: number[] = [];
        const onTotal = (t: number) => totais.push(t);
        const render = () => tela.render('default', { clienteId: 'cl', onTotal });
        const ciclo = async () => { render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); return render(); };
        const cartoes = (arvore: unknown) => {
            const lista = elementos(arvore).find(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'ContratacoesLista')!;
            return (lista.type as (p: object) => unknown)(lista.props);
        };
        let r = await ciclo();
        if (!permissao) {
            assert.equal(elementos(cartoes(r)).filter(e => e.type === 'button' && texto(e) === 'Cancelar fechamento').length, 0);
            assert.equal(leituras, 1);
            return;
        }
        assert.equal(elementos(cartoes(r)).filter(e => e.type === 'button' && texto(e) === 'Cancelar fechamento').length, 1, 'só o item sem contrato');
        (achar(cartoes(r), 'button', 'Cancelar fechamento').props.onClick as (e: object) => void)({ currentTarget: null });
        (achar(achar(render(), 'dialog'), MotivoPerda).props.aoMudar as (v: string) => void)('Desistiu da festa');
        (achar(achar(render(), 'dialog'), 'textarea').props.onChange as (e: object) => void)({ target: { value: 'Fechamento de teste' } });
        (achar(achar(render(), 'dialog'), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
        await tique();
        assert.deepEqual(envios, [{ url: `/api/admin/fechamentos/${id}/recusar`, corpo: { motivo: 'Desistiu da festa', observacao: 'Fechamento de teste' } }]);
        const antesDeReler = render();
        const lista = () => elementos(render()).find(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'ContratacoesLista')!;
        assert.equal(lista().props.cancelando, true, 'botões desligados até a releitura terminar');
        const aviso = achar(antesDeReler, 'p', 'Fechamento cancelado.');
        assert.equal(aviso.props.tabIndex, -1);
        let focos = 0;
        (aviso.props.ref as { current: unknown }).current = { focus: () => { focos++; } };
        r = await ciclo();
        assert.equal(focos, 1, 'foco no aviso depois do cancelamento');
        assert.equal(lista().props.cancelando, false);
        assert.equal(achar(r, 'p', 'Fechamento cancelado.').props.role, 'status');
        assert.equal(leituras, 2, 'relida depois do cancelamento');
        assert.deepEqual(totais, [2, 1]);
        assert.equal(elementos(cartoes(r)).filter(e => e.type === 'button' && texto(e) === 'Cancelar fechamento').length, 0);
    } finally {
        janelaGlobal.window = antes;
    }
});

test('API "Em contratação": podeCancelarFechamento vem da condição por empresa da revisão, uma vez por resposta, sem mudar os itens', async () => {
    const item = (id: string, x: Record<string, unknown> = {}) => ({ id, clienteId: 'cl', status: 'AGUARDANDO_CONTRATO', contratoId: null, ...x });
    let linhas: unknown[] = [], permitido = true, reservas = new Map<string, unknown>();
    const idsReserva: string[][] = [];
    const tenants: unknown[] = [];
    const { GET } = carregar('app/api/admin/fechamentos/contratacoes/route.ts', {
        '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
        '@/lib/http/api-response': { jsonNoStore: (body: unknown) => Response.json(body), apiErrorResponse: (error: Error) => Response.json({ erro: error.message }, { status: 500 }) },
        '@/lib/saas/provar-tenant': { withTenantTransaction: async (_s: unknown, _e: unknown, work: (tx: unknown, t: object) => unknown) => work({}, { empresaComprovada: 'empresa', papelAtual: 'REPRESENTANTE_AUTORIZADO' }) },
        '@/lib/fechamentos/contratacoes': { listarContratacoes: async () => linhas },
        '@/lib/contratos/reservas/leitura-tela': { reservasDaLista: async (_tx: unknown, _e: unknown, ids: string[]) => { idsReserva.push(ids); return reservas; } },
        '@/lib/oportunidades/cancelar-fechamento': { podeCancelarFechamentoNaEmpresa: async (_tx: unknown, tenant: unknown) => { tenants.push(tenant); return permitido; } },
    });
    const ler = async () => (await (GET as (r: { nextUrl: URL }) => Promise<Response>)({ nextUrl: new URL('https://example.invalid/api/admin/fechamentos/contratacoes') })).json();
    linhas = [item('a'), item('b'), item('c', { contratoId: 'k' })];
    let body = await ler();
    assert.equal(body.data.podeCancelarFechamento, true);
    assert.deepEqual(body.data.itens, linhas, 'o DTO dos itens não muda');
    assert.equal(tenants.length, 1, 'uma leitura por resposta, não por item');
    assert.deepEqual(tenants[0], { empresaComprovada: 'empresa', papelAtual: 'REPRESENTANTE_AUTORIZADO' });
    permitido = false;
    body = await ler();
    assert.equal(body.data.podeCancelarFechamento, false, 'sem a permissão do servidor');
    // F4b (21.5): a reserva do horário só entra no item que tem contrato com reserva aberta; os ids pedidos são os contratos.
    const resumo = { texto: 'Horário reservado até 11/12 12:00', selo: null, vencida: false };
    reservas = new Map([['k', resumo]]);
    body = await ler();
    assert.deepEqual(idsReserva.at(-1), ['k']);
    assert.deepEqual(body.data.itens, [linhas[0], linhas[1], { ...(linhas[2] as object), reserva: resumo }]);
    reservas = new Map();
    for (const sem of [[item('a', { status: 'APROVADO' })], [item('a', { contratoId: 'k' })], [item('a', { clienteId: null })], []]) {
        linhas = sem;
        const antes: number = tenants.length;
        assert.equal((await ler()).data.podeCancelarFechamento, false);
        assert.equal(tenants.length, antes, 'sem item cancelável não consulta a empresa');
    }
});

test('Festa sinaliza apenas preparação ativa e abre V2 preservando retorno à Festa', () => {
    const { default: Aviso } = carregar('components/festas/RevisaoPendente.tsx', {
        'next/link': { default: ({ children, ...props }: React.ComponentProps<'a'>) => React.createElement('a', props, children), __esModule: true },
        '@/lib/festas/apresentacao': { linksContratoDaFesta }, './festa.module.css': {},
    });
    const festaId = '11111111-1111-4111-8111-111111111111';
    const render = (estado: string, cancelado = false, em_preparacao = true) => renderToStaticMarkup(React.createElement(Aviso as React.ComponentType<Record<string, unknown>>, {
        contratoId: 'c', festaId, cancelado, versoes: [{ id: 'v2', numero_versao: 2, estado, em_preparacao }],
    }));
    for (const estado of ['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE']) {
        const html = render(estado);
        assert.match(html, /Revisão contratual em andamento/);
        assert.match(html, /contratoId=c&amp;versaoId=v2&amp;returnTo=/);
        assert(html.includes(encodeURIComponent('/admin/festas/' + festaId)));
    }
    for (const estado of ['CANCELADA', 'CONCLUIDA']) assert.equal(render(estado), '');
    assert.equal(render('EM_ELABORACAO', true), '');
    assert.equal(render('EM_ELABORACAO', false, false), '');
    assert.match(readFileSync('components/festas/FestaConsole.tsx', 'utf8'), /<RevisaoPendente/);
    assert.match(readFileSync('lib/festas/service.ts', 'utf8'), /cf.versao_em_preparacao_id=v.id/);
});

test('API exige autorização antes da consulta, valida clienteId e usa no-store', async () => {
    let autorizado = false, consultas = 0;
    const clientes: unknown[] = [], empresas: unknown[] = [];
    const { GET } = carregar('app/api/admin/fechamentos/contratacoes/route.ts', {
        '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => { if (!autorizado) throw Error('sem sessão'); return { usuario_id: 'u', papel: 'ADMINISTRATIVO' }; } },
        '@/lib/http/api-response': { jsonNoStore: (body: unknown) => Response.json(body, { headers: { 'Cache-Control': 'no-store' } }), apiErrorResponse: (error: Error) => Response.json({ erro: error.message }, { status: error.message === 'sem sessão' ? 401 : 400 }) },
        '@/lib/saas/provar-tenant': { withTenantTransaction: async (_s: unknown, _e: unknown, work: (tx: unknown, t: { empresaComprovada: string }) => unknown) => { consultas++; return work({}, { empresaComprovada: 'empresa-comprovada' }); } },
        '@/lib/fechamentos/contratacoes': { listarContratacoes: async (_db: unknown, empresaId: unknown, clienteId: unknown) => { empresas.push(empresaId); clientes.push(clienteId); return [{ id: 'sintetico' }]; } },
        '@/lib/oportunidades/cancelar-fechamento': { podeCancelarFechamentoNaEmpresa: async () => { throw Error('sem item cancelável não consulta'); } },
        '@/lib/contratos/reservas/leitura-tela': { reservasDaLista: async () => new Map() },
    });
    const get = GET as (r: { nextUrl: URL }) => Promise<Response>;
    const req = (query = '') => ({ nextUrl: new URL('https://example.invalid/api/admin/fechamentos/contratacoes' + query) });
    assert.equal((await get(req())).status, 401); assert.equal(consultas, 0);
    autorizado = true;
    assert.equal((await get(req('?clienteId=invalido'))).status, 400); assert.equal(consultas, 0);
    const id = '22222222-2222-4222-8222-222222222222';
    const response = await get(req(`?clienteId=${id}`));
    assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(clientes, [id]); assert.equal((await response.json()).data.total, 1);
    await get(req()); assert.equal(clientes[1], undefined);
    assert.deepEqual(empresas, ['empresa-comprovada', 'empresa-comprovada']);
});

test('Etapa 5: pedido NEGOCIADA sem contrato oferece "Revisar proposta" para a proposta; com contrato ou TABELA, não', () => {
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', mocksLista);
    const proposta = 'aaaaaaaa-0000-4000-8000-0000000000aa';
    const base = { id: 'f1', clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: null, contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false };
    const negociada = classificarContratacao({ ...base, basePreco: 'NEGOCIADA', propostaId: proposta }, true)!;
    assert.deepEqual(negociada.revisarProposta, { titulo: 'Revisar proposta', href: `/admin/fechamentos/negociados/${proposta}` });
    assert.match(negociada.proximoPasso, /use "Revisar proposta"/);
    assert.equal('propostaId' in negociada || 'basePreco' in negociada, false, 'campos internos não saem na resposta');
    // r2 (Astra r1 P2): TABELA não leva a chave; o objeto inteiro é o de staging (com o tomSituacao da F5, nulo sem contrato).
    assert.deepEqual(classificarContratacao({ ...base, basePreco: 'TABELA', propostaId: null }, true), {
        id: 'f1', clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40,
        criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: null, contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null,
        valorContratual: null, situacao: 'Aguardando contrato', tomSituacao: null, proximoPasso: 'Abrir a revisão e conferir os dados antes de gerar o contrato.',
        acao: { titulo: 'Gerar contrato', href: '/admin/fechamentos/f1/revisao' }, acessoPublico: null,
    });
    assert.equal('revisarProposta' in classificarContratacao({ ...base, basePreco: 'NEGOCIADA', propostaId: proposta, contratoId: 'c1', edicaoEstado: 'EM_ELABORACAO' }, true)!, false, 'com contrato: segue pelo contrato');
    const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<Record<string, unknown>>, { itens: [negociada] }));
    assert.ok(html.includes(`href="/admin/fechamentos/negociados/${proposta}"`), 'link para a proposta');
    assert.match(html, /data-revisar-proposta/);
    assert.equal((html.match(/Gerar contrato/g) ?? []).length, 1, 'a ação principal continua');
    const tabela = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<Record<string, unknown>>, { itens: [classificarContratacao(base)!] }));
    assert.doesNotMatch(tabela, /Revisar proposta/);
});

test('r2 (Astra r1 P2): chave FECHAMENTO_NEGOCIADO_ENABLED desligada: NEGOCIADA sem link e com o motivo; TABELA igual', () => {
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', mocksLista);
    const base = { id: 'f1', clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'Pacote', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: null, contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false };
    const negociada = classificarContratacao({ ...base, basePreco: 'NEGOCIADA', propostaId: 'aaaaaaaa-0000-4000-8000-0000000000aa' }, false)!;
    assert.equal('revisarProposta' in negociada, false, 'sem endereço para uma página desligada');
    assert.equal(negociada.proximoPasso, 'Gerar o contrato com o valor negociado. As condições negociadas só mudam pelo fechamento negociado, que está desligado no momento.');
    const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<Record<string, unknown>>, { itens: [negociada] }));
    assert.doesNotMatch(html, /fechamentos\/negociados/);
    assert.match(html, /desligado no momento/);
    assert.deepEqual(classificarContratacao({ ...base, basePreco: 'TABELA', propostaId: null }, false), classificarContratacao({ ...base, basePreco: 'TABELA', propostaId: null }, true));
    // Sem argumento, vale o ambiente lido na chamada. O teste controla a variável: o build do Render roda esta suíte com
    // FECHAMENTO_NEGOCIADO_ENABLED=true no serviço de staging (05/12/2026), e o resultado não pode depender disso.
    const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    try {
        delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
        assert.equal('revisarProposta' in classificarContratacao({ ...base, basePreco: 'NEGOCIADA', propostaId: 'p' })!, false, 'sem a variável: desligada');
        process.env.FECHAMENTO_NEGOCIADO_ENABLED = 'true';
        const ligada = classificarContratacao({ ...base, basePreco: 'NEGOCIADA', propostaId: 'p' })!;
        assert.equal('revisarProposta' in ligada, true, 'com a variável "true": ligada');
    } finally {
        if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
        else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
    }
});

test('F5 r1: a ficha aplica o tom do selo comum (alerta destacado; assinado neutro)', () => {
    const css = { __esModule: true, default: new Proxy({}, { get: (_a, chave) => String(chave) }) };
    const { ContratacoesLista } = carregar('components/festas/Contratacoes.tsx', { ...mocksLista, './festa.module.css': css });
    const base = { id: 'f-t', clienteId: 'cl-t', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2026-09-19', inicio: '11:00', fim: '15:00', pacote: 'P', convidados: 40, criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: 'PIX_AVISTA', contratoId: 'c-t', contratoStatus: 'EM_ELABORACAO', versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false, prioridadeRef: null, estadoReferencia: null, estadoPreparacao: null, temFluxo: false, temVigente: false };
    const conferir = classificarContratacao(base)!;
    const assinado = classificarContratacao({ ...base, id: 'f-u', contratoId: 'c-u', contratoStatus: 'ASSINADO', versaoId: 'v', edicaoEstado: 'CONCLUIDA', prioridadeRef: 1, estadoReferencia: 'CONCLUIDA', temFluxo: true, temVigente: true })!;
    assert.equal(conferir.tomSituacao, 'alerta', conferir.situacao); assert.equal(assinado.tomSituacao, 'ok', assinado.situacao);
    const html = renderToStaticMarkup(React.createElement(ContratacoesLista as React.ComponentType<{ itens: unknown[] }>, { itens: [conferir, assinado] }));
    assert.match(html, new RegExp(`<strong data-tom="alerta" class="situacaoAlerta">${conferir.situacao}</strong>`));
    assert.match(html, /<strong data-tom="ok">Assinado<\/strong>/);
});
