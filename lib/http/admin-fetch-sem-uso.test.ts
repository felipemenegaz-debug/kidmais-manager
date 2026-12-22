import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/**
 * Saída por falta de uso (22/12/2026) em adminFetch: módulos reais, só HTTP, relógio e eventos simulados. A marca muda o
 * cabeçalho das leituras, nunca a ordem nem o número de conferências.
 */
type Pedido = { url: string; metodo: string; marca: string | null };
const SESSAO = '/api/admin/autenticacao', INICIO = 1_800_000_000_000;
const reais = { data: Date.now, pagina: performance.now };
let agora = INICIO;
test.beforeEach(() => { agora = INICIO; Date.now = () => agora; performance.now = () => agora - INICIO; });
test.after(() => { Date.now = reais.data; performance.now = reais.pagina; });

function ambiente({ registrar = true } = {}) {
    const pedidos: Pedido[] = [], eventos = new Map<string, (e: unknown) => void>();
    const estado = { aoPedir: (() => {}) as (p: Pedido) => void, status: 200 };
    const g = globalThis as unknown as Record<string, unknown>;
    g.window = { addEventListener: (t: string, f: (e: unknown) => void) => { eventos.set(t, f); }, removeEventListener() {}, location: { pathname: '/admin/x', search: '', replace() {}, assign() {} } };
    Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: { getItem: () => null, setItem() {} } });
    g.fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
        const p = { url: input instanceof Request ? new URL(input.url).pathname : String(input), metodo: (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(), marca: new Headers(init.headers).get('x-kidmais-sem-uso') };
        pedidos.push(p);
        estado.aoPedir(p);
        if (p.url === SESSAO) return Response.json({ ok: true, data: { usuarioId: 'u', sessaoId: 's1', csrf: 'c', contexto: { empresaAtual: { id: 'A' } } } });
        return p.metodo === 'HEAD' ? new Response(null, { status: estado.status }) : Response.json({ ok: true }, { status: estado.status });
    };
    const cache = new Map();
    const ctx = carregarModulo('lib/http/contexto-empresa-cliente.ts', {}, cache) as unknown as { registrarContextoEmpresa: (s: string, e: string) => boolean };
    const { adminFetch } = carregarModulo('lib/http/admin-fetch.ts', {}, cache) as unknown as { adminFetch: (u: string | Request, i?: RequestInit) => Promise<Response> };
    if (registrar) ctx.registrarContextoEmpresa('s1', 'A');
    return { adminFetch, pedidos, estado, usar: () => eventos.get('keydown')!({ isTrusted: true }), marcas: () => pedidos.map((p) => `${p.url === SESSAO ? 'sessao' : 'alvo'}:${p.marca ?? '-'}`) };
}

test('leitura com 59 s: sem marca; com 60 s: marca no pedido e nas conferências; ordem e número iguais', async () => {
    for (const method of ['GET', 'HEAD', 'get', 'head']) for (const [espera, m] of [[0, '-'], [59_000, '-'], [60_000, '1'], [29 * 60_000, '1']] as const) {
        const a = ambiente();
        agora += espera;
        await a.adminFetch('/api/admin/x', { method });
        assert.deepEqual(a.marcas(), [`alvo:${m}`, `sessao:${m}`], `${method} ${espera}`);
        const b = ambiente({ registrar: false });
        agora += espera;
        await b.adminFetch('/api/admin/x', { method });
        assert.deepEqual(b.marcas(), [`sessao:${m}`, `alvo:${m}`, `sessao:${m}`], `${method} ${espera}, com prévia`);
    }
});

test('resposta sem 2xx: a conferência única também leva a marca', async () => {
    const a = ambiente();
    a.estado.status = 404;
    agora += 60_000;
    await a.adminFetch('/api/admin/x');
    assert.deepEqual(a.marcas(), ['alvo:1', 'sessao:1']);
});

test('a marca vale no instante de cada pedido: uso no meio a retira do que sai depois', async () => {
    const a = ambiente();
    agora += 60_000;
    a.estado.aoPedir = (p) => { if (p.url !== SESSAO) a.usar(); };
    await a.adminFetch('/api/admin/x');
    assert.deepEqual(a.marcas(), ['alvo:1', 'sessao:-']);
});

test('escrita nunca leva a marca; as conferências em torno dela seguem o tempo', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const [espera, m] of [[0, '-'], [60_000, '1']] as const) {
        const a = ambiente();
        agora += espera;
        await a.adminFetch('/api/admin/x', { method, headers: { 'x-kidmais-sem-uso': '1' } });
        assert.deepEqual(a.marcas(), [`sessao:${m}`, 'alvo:-', `sessao:${m}`], `${method} ${espera}`);
    }
});

test('quem chama não força nem retira a marca', async () => {
    for (const valor of ['1', '0', 'x']) for (const nome of ['x-kidmais-sem-uso', 'X-Kidmais-Sem-Uso']) {
        const a = ambiente();
        await a.adminFetch('/api/admin/x', { headers: { [nome]: valor } });
        assert.equal(a.pedidos[0].marca, null, 'em uso: removida');
        agora += 60_000;
        a.pedidos.length = 0;
        await a.adminFetch('/api/admin/x', { headers: { [nome]: valor } });
        assert.equal(a.pedidos[0].marca, '1', 'sem uso: definida por adminFetch');
    }
});

test('só o caminho escrito já normalizado dispensa a prévia; `.`, `..`, %2e e outras grafias conferem antes e depois', async () => {
    for (const method of ['GET', 'HEAD']) {
        for (const url of ['/api/admin/x', '/api/admin/x?volta=/a/../b', '/api/admin/x#../y', '/api/admin/x/', '/api/admin/a%20b', '/api/admin/x?q=José']) {
            const a = ambiente();
            await a.adminFetch(url, { method });
            assert.deepEqual(a.marcas(), ['alvo:-', 'sessao:-'], `${method} ${url}`);
        }
        for (const url of ['/api/admin/./x', '/api/admin/y/../x', '/api/admin/%2e/x', '/api/admin/y/%2e%2e/x', '/api/admin/y/.%2E/x?q=1', '/api/admin/../admin/x', '/api/admin/x/.', '/api/admin/x/..#y', '/api/admin/y\\x', '/api/admin/x y', '/api/admin/x\n']) {
            const a = ambiente();
            await a.adminFetch(url, { method });
            assert.deepEqual(a.marcas(), ['sessao:-', 'alvo:-', 'sessao:-'], `${method} ${JSON.stringify(url)}`);
        }
    }
});

test('objeto Request: a marca segue o método efetivo (init, senão o do Request); a ordem das conferências não muda', async () => {
    const casos: Array<[string, string | undefined, string | null]> = [
        ['POST', undefined, null], ['PATCH', undefined, null], ['DELETE', undefined, null], ['GET', undefined, '1'], ['HEAD', undefined, '1'],
        ['POST', 'GET', '1'], ['POST', 'head', '1'], ['GET', 'POST', null],
    ];
    for (const [metodo, sobrescrito, marca] of casos) {
        const a = ambiente();
        agora += 60_000;
        await a.adminFetch(new Request('http://local/api/admin/x', { method: metodo, headers: { 'x-kidmais-sem-uso': '1' } }), sobrescrito ? { method: sobrescrito } : {});
        assert.deepEqual(a.marcas(), ['sessao:1', `alvo:${marca ?? '-'}`, 'sessao:1'], `${metodo} ${sobrescrito}`);
    }
});

test('leitura escrita com /api/admin/ que sai dele: prévia e posterior, mesmo citando a autenticação ou a senha', async () => {
    for (const method of ['GET', 'HEAD']) for (const caminho of ['/api/admin/../x', '/api/admin/%2e%2e/x', '/api/admin/y/../../x'])
        for (const resto of ['', `?volta=${SESSAO}`, `#${SESSAO}`, '?volta=/api/admin/perfil/senha', '#/api/admin/perfil/senha']) {
            const a = ambiente();
            await a.adminFetch(caminho + resto, { method });
            assert.deepEqual(a.marcas(), ['sessao:-', 'alvo:-', 'sessao:-'], `${method} ${caminho}${resto}`);
        }
});

test('marca: o método vem da propriedade do objeto, mesmo criado em outra janela; endereço em texto ou URL é GET', async () => {
    class DeOutraJanela { url = 'http://local/api/admin/x'; method: unknown; constructor(method: unknown) { this.method = method; } }
    const casos: Array<[string, unknown, string | undefined, string | null]> = [
        ['POST', new DeOutraJanela('POST'), undefined, null], ['delete', new DeOutraJanela('delete'), undefined, null], ['GET', new DeOutraJanela('GET'), undefined, '1'],
        ['POST com init GET', new DeOutraJanela('POST'), 'GET', '1'], ['GET com init POST', new DeOutraJanela('GET'), 'POST', null], ['sem texto', new DeOutraJanela(7), undefined, '1'],
        ['URL', new URL('http://local/api/admin/x'), undefined, '1'], ['texto', '/api/admin/x', undefined, '1'], ['URL com POST', new URL('http://local/api/admin/x'), 'POST', null],
    ];
    for (const [nome, entrada, method, marca] of casos) {
        const a = ambiente();
        agora += 60_000;
        await a.adminFetch(entrada as Request, method ? { method } : {});
        assert.ok(a.marcas().includes(`alvo:${marca ?? '-'}`), `${nome}: ${a.marcas()}`);
    }
});
