import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/**
 * Leitura direta (21/12/2026): GET/HEAD de /api/admin/ numa página que já conhece a própria sessão sai sem a confirmação
 * prévia, com a sessão da página no cabeçalho; a confirmação depois da resposta nunca sai. Módulos reais, só o HTTP
 * simulado. O servidor falso faz o que exigirApiAdminCrmDisponivel faz: 401 sem sessão e 409 com sessão diferente.
 * Paridade: /api/x fica fora do caminho rápido e segue com as duas confirmações; o mesmo estado do servidor nos dois
 * endereços tem de dar o mesmo erro, a mesma navegação e o mesmo aviso.
 */
type Sessao = { sessaoId: string; empresa: string } | null;
type Erro = Error & { tipo?: string; enviado?: boolean };
type Pedido = { url: string; metodo: string; headers: Headers };
const S1: Sessao = { sessaoId: 's1', empresa: 'A' }, S2: Sessao = { sessaoId: 's2', empresa: 'B' };
const DIRETA = '/api/admin/x', COM_PREVIA = '/api/x', SESSAO = '/api/admin/autenticacao';

function ambiente({ registrar = true } = {}) {
    const navegacoes: Array<{ destino: string; trocaPendente: boolean }> = [], pedidos: Pedido[] = [];
    const armazenado = new Map<string, string>();
    const estado = {
        sessao: S1 as Sessao,
        /** Falha da leitura da sessão, quando houver. */
        falha: null as null | 'rede' | 'corpo-invalido' | number,
        alvo: { status: 200, corpo: { ok: true, data: 'dados' } } as { status: number; corpo: unknown } | 'rede',
        diagnostico: { modoEfetivo: 'DESLIGADO', painelNesteHost: null as boolean | null, toleranciaAtiva: false },
        /** Depois de o servidor calcular a resposta do alvo, antes de ela chegar. */
        aoResponder: async () => {}, aoLerSessao: async () => {}, aoTrocar: async () => {}, trocaAceita: true,
    };
    const cache = new Map();
    const ctx = carregarModulo('lib/http/contexto-empresa-cliente.ts', {}, cache) as unknown as {
        registrarContextoEmpresa: (s: string, e: string | null) => boolean; contextoDaPagina: () => string | null; iniciarTrocaDeEmpresa: () => void; encerrarTrocaDeEmpresa: () => void;
        fimDaTrocaEmCurso: () => Promise<void> | null; marcarSaidaDaSessao: () => void; iniciarRenovacaoDeSessao: () => void; cancelarRenovacaoDeSessao: () => void; renovacaoDeSessaoEmCurso: () => boolean;
    };
    const navegar = (tipo: string) => (d: string) => { navegacoes.push({ destino: `${tipo}:${d}`, trocaPendente: ctx.fimDaTrocaEmCurso() !== null }); };
    const g = globalThis as unknown as Record<string, unknown>;
    g.window = { addEventListener() {}, removeEventListener() {}, location: { pathname: '/admin/clientes', search: '', replace: navegar('replace'), assign: navegar('assign') } };
    g.sessionStorage = { getItem: (k: string) => armazenado.get(k) ?? null, setItem: (k: string, v: string) => armazenado.set(k, v), removeItem: (k: string) => armazenado.delete(k) };
    g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        const url = String(input), metodo = (init.method ?? 'GET').toUpperCase(), headers = new Headers(init.headers);
        pedidos.push({ url, metodo, headers });
        init.signal?.throwIfAborted?.();
        if (url === '/api/endereco-atual') return Response.json(estado.diagnostico);
        if (url === SESSAO && metodo === 'POST') {
            await estado.aoTrocar();
            if (estado.trocaAceita) estado.sessao = S2;
            return Response.json({ ok: estado.trocaAceita }, { status: estado.trocaAceita ? 200 : 403 });
        }
        if (url === SESSAO) {
            const { sessao: s, falha: f } = estado;
            await estado.aoLerSessao();
            init.signal?.throwIfAborted?.();
            if (f === 'rede') throw new TypeError('Failed to fetch');
            if (f === 'corpo-invalido') return new Response('<html>');
            if (f) return new Response('{"ok":false}', { status: f });
            return Response.json({ ok: true, data: s ? { usuarioId: 'u', sessaoId: s.sessaoId, csrf: 'csrf-da-sessao', contexto: { empresaAtual: { id: s.empresa } } } : { usuarioId: null, csrf: 'c' } });
        }
        const { sessao: s, alvo } = estado;
        const recusa = !s ? 401 : headers.get('x-kidmais-sessao') !== s.sessaoId ? 409 : null;
        await estado.aoResponder();
        init.signal?.throwIfAborted?.();
        if (alvo === 'rede') throw new TypeError('Failed to fetch');
        // Servidor fora do ar responde antes de olhar a sessão.
        if (alvo.status < 500 && recusa) return Response.json({ ok: false, codigo: 'AUTENTICACAO_ADMINISTRATIVA' }, { status: recusa });
        return metodo === 'HEAD' ? new Response(null, { status: alvo.status }) : Response.json(alvo.corpo, { status: alvo.status });
    };
    const mod = carregarModulo('lib/http/admin-fetch.ts', {}, cache) as unknown as {
        adminFetch: (u: string | URL, i?: RequestInit) => Promise<Response>; trocarEmpresaAtiva: (id: string) => Promise<Response>; ESPERA_DA_TROCA: { prazoMs: number };
        AVISO_LEITURA_NAO_CONFIRMADA: string; AVISO_LEITURA_EM_VERIFICACAO: string; AVISO_ENDERECO_MUDOU: string;
    };
    const cli = carregarModulo('lib/enderecos/cliente.ts', {}, cache) as unknown as { decidirFalhaSessao: (e: unknown) => Promise<string>; enderecoFinal: () => boolean };
    if (registrar) ctx.registrarContextoEmpresa('s1', 'A');
    const chegarAoFinal = async () => {
        estado.diagnostico = { modoEfetivo: 'ATIVA', painelNesteHost: false, toleranciaAtiva: true };
        assert.equal(await cli.decidirFalhaSessao({ tipo: '403', telaCarregada: true, aindaValida: () => true }), 'ENDERECO_MUDOU');
    };
    const ordem = () => pedidos.filter((p) => p.url !== '/api/endereco-atual').map((p) => p.url === SESSAO ? (p.metodo === 'GET' ? 'sessao' : 'troca') : 'alvo');
    return { mod, ctx, cli, estado, navegacoes, pedidos, ordem, chegarAoFinal, aviso: () => armazenado.get('kidmais-aviso-contexto') ?? null, alvos: () => pedidos.filter((p) => p.url !== SESSAO && p.url !== '/api/endereco-atual') };
}
type Amb = ReturnType<typeof ambiente>;
const tique = () => new Promise((r) => setImmediate(r));
async function erroDe(p: Promise<unknown>): Promise<Erro> {
    try { await p; } catch (e) { return e as Erro; }
    throw new assert.AssertionError({ message: 'era para falhar: nada pode ser entregue' });
}
/** Espera com limite: a premissa que não chega vira asserção com a ordem observada, e não teste pendurado. */
async function ateQue(a: Amb, condicao: () => boolean, oQue: string) {
    for (let i = 0; i < 500 && !condicao(); i++) await tique();
    assert.ok(condicao(), `${oQue}; pedidos observados: ${a.ordem().join(', ')}`);
}
async function desfecho(a: Amb, url: string, init?: RequestInit) {
    const r = await a.mod.adminFetch(url, init).then((x) => ({ entregue: x.status }), (e: Erro) => ({ nome: e.name, tipo: e.tipo, mensagem: e.message, enviado: e.enviado }));
    await tique();
    return { r, navegacoes: a.navegacoes, aviso: a.aviso(), final: a.cli.enderecoFinal() };
}

// ---------------------------------------------------------------- quantas confirmações, e quando

test('sem contexto: confirma antes e depois; com contexto: só depois; três simultâneas: três confirmações', async () => {
    const a = ambiente({ registrar: false });
    assert.equal((await a.mod.adminFetch(DIRETA)).ok, true);
    assert.deepEqual(a.ordem(), ['sessao', 'alvo', 'sessao']);
    a.pedidos.length = 0;
    assert.deepEqual(await (await a.mod.adminFetch(DIRETA)).json(), { ok: true, data: 'dados' });
    assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
    a.pedidos.length = 0;
    await Promise.all([1, 2, 3].map((n) => a.mod.adminFetch(`${DIRETA}/${n}`)));
    assert.equal(a.ordem().filter((o) => o === 'sessao').length, 3);
    assert.equal(a.ordem().filter((o) => o === 'alvo').length, 3);
    assert.deepEqual(a.navegacoes, []);
});

test('HEAD (e método em minúsculas) igual a GET', async () => {
    for (const method of ['HEAD', 'head', 'get', 'GET']) {
        const a = ambiente();
        assert.equal((await a.mod.adminFetch(DIRETA, { method })).ok, true);
        assert.deepEqual(a.ordem(), ['alvo', 'sessao'], method);
    }
});

test('o cabeçalho leva a sessão da página, sem CSRF; os cabeçalhos de quem chamou continuam', async () => {
    const a = ambiente();
    await a.mod.adminFetch(DIRETA, { headers: { accept: 'text/plain' } });
    const [p] = a.alvos();
    assert.equal(p.headers.get('x-kidmais-sessao'), 's1');
    assert.equal(p.headers.has('x-csrf-token'), false);
    assert.equal(p.headers.get('accept'), 'text/plain');
    const b = ambiente();
    await b.mod.adminFetch(DIRETA, { headers: { 'X-CSRF-Token': 'anterior', accept: 'text/plain' } });
    assert.equal(b.alvos()[0].headers.has('x-csrf-token'), false, 'o CSRF de quem chamou também sai');
    assert.deepEqual([b.alvos()[0].headers.get('accept'), b.alvos()[0].headers.get('x-kidmais-sessao')], ['text/plain', 's1']);
});

test('escrita, consulta por POST e leitura fora de /api/admin/: confirmação antes e depois, com CSRF, como hoje', async () => {
    const casos: Array<[string | URL, RequestInit]> = [
        [DIRETA, { method: 'POST', body: '{}' }], [DIRETA, { method: 'PATCH', body: '{}' }], [DIRETA, { method: 'DELETE' }],
        ['/api/admin/marketing/automacoes', { method: 'POST', body: '{"acao":"simular"}' }],
        [COM_PREVIA, {}], ['/api/adminx', {}], ['/api/admin/../x', {}], ['/api/admin/%2e%2e/x', {}], ['//outro.test/api/admin/x', {}],
        ['https://outro.test/api/admin/x', {}], [new URL('https://outro.test/api/admin/x'), {}],
    ];
    for (const [url, init] of casos) {
        const a = ambiente();
        await a.mod.adminFetch(url, init);
        assert.deepEqual(a.ordem(), ['sessao', 'alvo', 'sessao'], `${init.method ?? 'GET'} ${url}`);
        assert.equal(a.alvos()[0].headers.get('x-csrf-token'), 'csrf-da-sessao');
    }
});

test('leitura administrativa da autenticação, pelo caminho normalizado: prévia e nenhuma posterior', async () => {
    for (const method of ['GET', 'HEAD']) {
        for (const url of [SESSAO, `${SESSAO}?x=1`, `${SESSAO}/`, `${SESSAO}#x`]) {
            const a = ambiente();
            await a.mod.adminFetch(url, { method });
            assert.deepEqual(a.pedidos.map((p) => p.url), [SESSAO, url], `${method} ${url}`);
        }
    }
});

test('leitura da autenticação escrita com pontos no caminho: prévia e posterior, e descarte se a empresa mudar', async () => {
    for (const url of ['/api/admin/x/../autenticacao', '/api/admin/./autenticacao', '/api/admin/../admin/autenticacao', `${SESSAO}/.`, `${SESSAO}/x/..`,
        `/api/admin/./autenticacao?volta=${SESSAO}`, `/api/admin/./autenticacao#${SESSAO}`, `${SESSAO}/./?x=1`]) {
        for (const method of ['GET', 'HEAD']) {
            const a = ambiente();
            await a.mod.adminFetch(url, { method });
            assert.deepEqual(a.pedidos.map((p) => p.url), [SESSAO, url, SESSAO], `${method} ${url}`);
        }
        const b = ambiente();
        b.estado.aoResponder = async () => { b.estado.sessao = S2; };
        assert.equal((await erroDe(b.mod.adminFetch(url))).tipo, 'CONTEXTO_MUDOU', url);
        assert.equal(b.navegacoes.length, 1, url);
    }
});

const SENHA = '/api/admin/perfil/senha';
test('leitura administrativa que só cita uma rota de renovação: confirmação de depois, e descarte se a empresa mudar', async () => {
    for (const url of [`${DIRETA}?volta=${SESSAO}`, `${DIRETA}#${SESSAO}`, `${DIRETA}?volta=${SENHA}`, `${SESSAO}/outra`]) {
        const a = ambiente();
        assert.equal((await a.mod.adminFetch(url)).ok, true);
        assert.deepEqual(a.ordem(), ['alvo', 'sessao'], url);
        const b = ambiente();
        b.estado.aoResponder = async () => { b.estado.sessao = S2; };
        assert.equal((await erroDe(b.mod.adminFetch(url))).tipo, 'CONTEXTO_MUDOU', url);
        assert.deepEqual(b.navegacoes.map((n) => n.destino), ['replace:/admin/dashboard'], url);
    }
});

test('leitura fora de /api/admin/: a regra da base, que olha o endereço inteiro, inclusive com a sessão mudando no meio', async () => {
    const ABSOLUTA = `https://kidmais.test${SESSAO}`;
    const comPosterior: Array<string | URL> = ['api/admin/autenticacao', 'api/admin/perfil/senha', 'api/admin/x', COM_PREVIA, 'https://kidmais.test/api/admin/x'];
    const semPosterior: Array<string | URL> = [`${COM_PREVIA}?volta=${SESSAO}`, `${COM_PREVIA}?volta=${SENHA}`, `/api/admin/../x?volta=${SESSAO}`, ABSOLUTA, new URL(ABSOLUTA)];
    for (const url of [...comPosterior, ...semPosterior]) {
        const posterior = comPosterior.includes(url);
        const a = ambiente();
        assert.equal((await a.mod.adminFetch(url)).ok, true);
        assert.deepEqual(a.ordem(), posterior ? ['sessao', 'alvo', 'sessao'] : ['sessao', 'alvo'], String(url));
        const b = ambiente();
        b.estado.aoResponder = async () => { b.estado.sessao = S2; };
        const d = await b.mod.adminFetch(url).then((r) => r.status, (e: Erro) => e.tipo);
        assert.equal(d, posterior ? 'CONTEXTO_MUDOU' : 200, String(url));
        assert.equal(b.navegacoes.length, posterior ? 1 : 0, String(url));
    }
});

test('GET e HEAD da senha (405): não é renovação; entregue após uma confirmação, e login se a sessão terminou durante o pedido', async () => {
    for (const method of ['GET', 'HEAD']) {
        for (const registrar of [true, false]) {
            const ordem = registrar ? ['alvo', 'sessao'] : ['sessao', 'alvo', 'sessao'];
            const a = ambiente({ registrar });
            a.estado.alvo = { status: 405, corpo: {} };
            assert.equal((await a.mod.adminFetch(SENHA, { method })).status, 405);
            assert.deepEqual(a.ordem(), ordem);
            assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
            const b = ambiente({ registrar });
            b.estado.alvo = { status: 405, corpo: {} };
            b.estado.aoResponder = async () => { b.estado.sessao = null; };
            assert.equal((await erroDe(b.mod.adminFetch(SENHA, { method }))).tipo, 'SESSAO_ENCERRADA');
            assert.deepEqual(b.ordem(), ordem);
            assert.equal(b.navegacoes.length, 1);
            assert.match(b.navegacoes[0].destino, /:\/admin\/login/);
        }
    }
});

test('escrita: a classificação da renovação não muda, nem quando a rota só aparece na consulta', async () => {
    for (const [url, ordem] of [[SENHA, ['sessao', 'alvo']], [SESSAO, ['sessao', 'troca']], [`${DIRETA}?volta=${SESSAO}`, ['sessao', 'alvo']], ['/api/admin/x/../autenticacao', ['sessao', 'alvo', 'sessao']]] as const) {
        const a = ambiente();
        a.estado.trocaAceita = false; // o POST da autenticação do servidor falso não muda a sessão
        await a.mod.adminFetch(url, { method: 'POST', body: '{}' });
        assert.deepEqual(a.ordem(), ordem, url);
    }
});

// ---------------------------------------------------------------- outra aba

test('troca em outra aba ANTES do pedido: o servidor recusa (409), nada entregue, página descartada como hoje', async () => {
    const b = ambiente();
    b.estado.sessao = S2;
    const comPrevia = await desfecho(b, COM_PREVIA);
    const c = ambiente(); c.estado.sessao = S2;
    const direta = await desfecho(c, DIRETA);
    assert.deepEqual(direta, comPrevia);
    assert.deepEqual(direta.navegacoes, [{ destino: 'replace:/admin/dashboard', trocaPendente: false }]);
    assert.equal((direta.r as { tipo?: string }).tipo, 'CONTEXTO_MUDOU');
    assert.deepEqual(c.ordem(), ['alvo', 'sessao'], 'uma só confirmação e nenhuma repetição');
});

test('troca em outra aba DURANTE o pedido (200, sessão ou empresa diferente depois): dado nunca entregue, página descartada', async () => {
    for (const depois of [S2, { sessaoId: 's2', empresa: 'A' }, { sessaoId: 's1', empresa: 'B' }]) {
        const a = ambiente();
        a.estado.aoResponder = async () => { a.estado.sessao = depois; };
        const e = await erroDe(a.mod.adminFetch(DIRETA));
        assert.deepEqual([e.tipo, e.enviado], ['CONTEXTO_MUDOU', true]);
        assert.deepEqual(a.navegacoes.map((n) => n.destino), ['replace:/admin/dashboard']);
        assert.match(a.aviso() ?? '', /dados da tela anterior foram descartados/);
    }
});

// ---------------------------------------------------------------- paridade com a confirmação prévia

test('paridade: mesmo estado do servidor, mesmo erro, navegação e aviso nos dois caminhos', async () => {
    const casos: Array<[string, (a: Amb) => void, { tipo: string; navega: RegExp | null }]> = [
        ['sessão encerrada (sem usuário)', (a) => { a.estado.sessao = null; }, { tipo: 'SESSAO_ENCERRADA', navega: /^assign:\/admin\/login/ }],
        ['sessão encerrada (401)', (a) => { a.estado.sessao = null; a.estado.falha = 401; }, { tipo: 'SESSAO_ENCERRADA', navega: /^assign:\/admin\/login/ }],
        ['outra empresa', (a) => { a.estado.sessao = S2; }, { tipo: 'CONTEXTO_MUDOU', navega: /^replace:\/admin\/dashboard/ }],
        ['rede caída', (a) => { a.estado.alvo = 'rede'; a.estado.falha = 'rede'; }, { tipo: 'SESSAO_NAO_CONFIRMADA', navega: null }],
        ['servidor fora do ar (503)', (a) => { a.estado.alvo = { status: 503, corpo: {} }; a.estado.falha = 503; }, { tipo: 'SESSAO_NAO_CONFIRMADA', navega: null }],
        ['500 com sessão ilegível', (a) => { a.estado.alvo = { status: 500, corpo: {} }; a.estado.falha = 'corpo-invalido'; }, { tipo: 'SESSAO_NAO_CONFIRMADA', navega: null }],
        ['troca de host provada pela recusa (403)', (a) => {
            a.estado.alvo = { status: 403, corpo: {} }; a.estado.falha = 403;
            a.estado.diagnostico = { modoEfetivo: 'ATIVA', painelNesteHost: false, toleranciaAtiva: true };
        }, { tipo: 'SESSAO_NAO_CONFIRMADA', navega: null }],
    ];
    for (const [nome, preparar, esperado] of casos) {
        const direta = ambiente(); preparar(direta);
        const d = await desfecho(direta, DIRETA);
        const previa = ambiente(); preparar(previa);
        const p = await desfecho(previa, COM_PREVIA);
        assert.deepEqual(d, p, nome);
        assert.equal((d.r as { tipo?: string }).tipo, esperado.tipo, nome);
        assert.equal(d.aviso === null, esperado.tipo !== 'CONTEXTO_MUDOU', `${nome}: aviso`);
        if (esperado.navega) { assert.equal(d.navegacoes.length, 1, nome); assert.match(d.navegacoes[0].destino, esperado.navega, nome); }
        else assert.deepEqual(d.navegacoes, [], `${nome}: a página fica`);
        assert.equal(d.final, nome.startsWith('troca de host'), nome);
        assert.deepEqual(direta.ordem(), ['alvo', 'sessao'], `${nome}: uma confirmação, sem repetir a leitura`);
        assert.deepEqual(previa.ordem(), ['sessao'], `${nome}: controle, o outro caminho para na prévia`);
    }
});

// ---------------------------------------------------------------- resposta sem 2xx e sessão válida

test('402, 404, 409 de negócio, 422 e 500 com sessão válida: resposta entregue com o corpo, uma só confirmação', async () => {
    for (const status of [402, 404, 409, 422, 500]) {
        const a = ambiente();
        a.estado.alvo = { status, corpo: { ok: false, codigo: 'NEGOCIO' } };
        const r = await a.mod.adminFetch(DIRETA);
        assert.equal(r.status, status);
        assert.deepEqual(await r.json(), { ok: false, codigo: 'NEGOCIO' });
        assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
        assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
    }
});

test('409 administrativo com a mesma sessão confirmada depois: mantém o ramo de hoje', async () => {
    const a = ambiente();
    a.estado.alvo = { status: 409, corpo: { ok: false, codigo: 'AUTENTICACAO_ADMINISTRATIVA' } };
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.deepEqual([e.tipo, e.enviado], ['RECUSADA_PELO_CONTEXTO', true]);
    assert.deepEqual(a.navegacoes.map((n) => n.destino), ['replace:/admin/dashboard']);
    assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
});

test('só o pedido falhou na rede, sessão válida: o erro de rede de hoje, sem descartar nem repetir', async () => {
    const a = ambiente();
    a.estado.alvo = 'rede';
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.ok(e instanceof TypeError);
    assert.deepEqual([e.tipo, e.enviado, e.message], ['REDE', true, 'Failed to fetch']);
    assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
    assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
});

test('2xx com a confirmação de depois falhando: leitura não entregue e página descartada, como hoje', async () => {
    const a = ambiente();
    a.estado.falha = 'rede';
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.deepEqual([e.tipo, e.message], ['SESSAO_NAO_CONFIRMADA', a.mod.AVISO_LEITURA_NAO_CONFIRMADA]);
    assert.deepEqual(a.navegacoes.map((n) => n.destino), ['replace:/admin/dashboard']);
});

// ---------------------------------------------------------------- troca desta página, saída e renovação

test('troca desta página em curso: nada sai antes de ela terminar', async () => {
    const a = ambiente();
    a.ctx.iniciarTrocaDeEmpresa();
    const pedido = a.mod.adminFetch(DIRETA);
    for (let i = 0; i < 10; i++) await tique();
    assert.deepEqual(a.ordem(), ['sessao'], 'só a confirmação prévia, que espera a troca');
    a.ctx.encerrarTrocaDeEmpresa();
    assert.equal((await pedido).ok, true, 'troca recusada: segue pelo caminho de hoje');
    assert.deepEqual(a.ordem(), ['sessao', 'sessao', 'alvo', 'sessao']);
});

test('saída em andamento: nada é pedido ao servidor além da confirmação, sem navegar', async () => {
    const a = ambiente();
    a.ctx.marcarSaidaDaSessao();
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.deepEqual([e.tipo, e.message], ['SESSAO_ENCERRADA', 'Saindo da sessão.']);
    assert.deepEqual(a.ordem(), ['sessao']);
    assert.deepEqual(a.navegacoes, []);
});

test('renovação de sessão em curso: confirma antes; terminada, volta a dispensar', async () => {
    const a = ambiente();
    a.ctx.iniciarRenovacaoDeSessao();
    assert.equal(a.ctx.renovacaoDeSessaoEmCurso(), true);
    assert.equal((await a.mod.adminFetch(DIRETA)).ok, true);
    assert.deepEqual(a.ordem(), ['sessao', 'alvo', 'sessao']);
    // O servidor já renovou e a página ainda não sabe: nada sai com a sessão anterior, e nada navega.
    a.pedidos.length = 0;
    a.estado.sessao = { sessaoId: 's1b', empresa: 'A' };
    assert.equal((await erroDe(a.mod.adminFetch(DIRETA))).tipo, 'CONTEXTO_MUDOU');
    assert.deepEqual(a.ordem(), ['sessao']);
    assert.deepEqual(a.navegacoes, []);
    a.ctx.cancelarRenovacaoDeSessao();
    assert.equal(a.ctx.renovacaoDeSessaoEmCurso(), false);
    a.pedidos.length = 0;
    a.estado.sessao = S1;
    await a.mod.adminFetch(DIRETA);
    assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
});

/** Leitura direta enviada, troca desta página com o POST retido e, então, a resposta da leitura. */
async function trocaDepoisDoEnvio(alvo: { status: number; corpo: unknown }, aceita: boolean) {
    const a = ambiente();
    a.estado.alvo = alvo;
    a.estado.trocaAceita = aceita;
    let liberarTroca!: () => void, liberarAlvo!: () => void;
    const trocaRetida = new Promise<void>((r) => { liberarTroca = r; }), alvoRetido = new Promise<void>((r) => { liberarAlvo = r; });
    a.estado.aoTrocar = () => trocaRetida;
    a.estado.aoResponder = () => alvoRetido;
    let resolvido = false;
    const pedido = a.mod.adminFetch(DIRETA).then((r) => r.status, (e: Erro) => String(e.tipo)).finally(() => { resolvido = true; });
    const troca = a.mod.trocarEmpresaAtiva('B').then(() => null, (e: Error) => e);
    try {
        await ateQue(a, () => a.ordem().includes('troca'), 'o POST da troca não saiu');
        liberarAlvo();
        for (let i = 0; i < 20; i++) await tique();
        assert.equal(resolvido, false, 'nada é decidido com a troca pendente');
        assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null], 'com a troca pendente, nada navega nem deixa aviso');
        liberarTroca();
        assert.equal(await troca, null);
        return { a, desfecho: await pedido };
    }
    finally { liberarAlvo(); liberarTroca(); await Promise.all([pedido, troca]); }
}

for (const status of [200, 404, 409, 500] as const) {
    test(`troca desta página iniciada depois do envio (resposta ${status}): aceita, nada entregue; recusada, a resposta chega`, async () => {
        for (const aceita of [true, false]) {
            const { a, desfecho: d } = await trocaDepoisDoEnvio({ status, corpo: { ok: status < 300 } }, aceita);
            assert.equal(d, aceita ? 'CONTEXTO_MUDOU' : status);
            assert.deepEqual(a.navegacoes.filter((n) => n.trocaPendente), [], 'nada navega com a troca pendente');
            assert.equal(a.navegacoes.length, aceita ? 1 : 0);
        }
    });
}

test('409 administrativo com troca desta página pendente: nada navega nem deixa aviso até ela terminar, aceita ou recusada', async () => {
    for (const aceita of [true, false]) {
        const { a, desfecho: d } = await trocaDepoisDoEnvio({ status: 409, corpo: { ok: false, codigo: 'AUTENTICACAO_ADMINISTRATIVA' } }, aceita);
        // Terminada a troca: aceita, a sessão é outra; recusada, a sessão é a mesma e vale o ramo de hoje do 409 administrativo.
        assert.equal(d, aceita ? 'CONTEXTO_MUDOU' : 'RECUSADA_PELO_CONTEXTO');
        assert.deepEqual(a.navegacoes, [{ destino: 'replace:/admin/dashboard', trocaPendente: false }]);
    }
});

test('troca começando k microtarefas depois da confirmação de uma resposta sem 2xx: nunca entregue com a troca pendente', async () => {
    for (const status of [404, 409]) {
        const vistos = new Set<string>();
        for (let k = 0; k <= 40; k++) {
            const a = ambiente();
            a.mod.ESPERA_DA_TROCA.prazoMs = 5;
            a.estado.alvo = { status, corpo: { ok: false } };
            let disparo: Promise<void> | undefined;
            a.estado.aoLerSessao = async () => { disparo ??= (async () => { for (let n = 0; n < k; n++) await Promise.resolve(); a.ctx.iniciarTrocaDeEmpresa(); })(); };
            let pendenteNaEntrega = false;
            const signal = { aborted: false, reason: undefined, addEventListener() {}, removeEventListener() {}, throwIfAborted() { pendenteNaEntrega = a.ctx.fimDaTrocaEmCurso() !== null; } } as unknown as AbortSignal;
            const r = await a.mod.adminFetch(DIRETA, { signal }).then(() => 'entregue', (e: Erro) => String(e.tipo));
            await disparo;
            assert.ok(!(r === 'entregue' && pendenteNaEntrega), `k ${k}: entregue com a troca pendente`);
            assert.deepEqual(a.navegacoes, [], `k ${k}`);
            vistos.add(r);
            a.ctx.encerrarTrocaDeEmpresa();
        }
        assert.ok(vistos.has('entregue') && vistos.has('SESSAO_NAO_CONFIRMADA'), [...vistos].join(','));
    }
});

// ---------------------------------------------------------------- 409 com o corpo ainda chegando

/** Cabeçalhos do 409 já chegaram; o corpo só termina com `liberar`. `lendo` = alguém já espera por ele. */
function corpoRetido(a: Amb, codigo: string) {
    a.estado.alvo = { status: 409, corpo: { ok: false, codigo } };
    let liberar!: () => void, lendo = false;
    const retido = new Promise<void>((r) => { liberar = r; });
    const g = globalThis as unknown as { fetch: (u: string, i?: RequestInit) => Promise<Response> };
    const original = g.fetch;
    g.fetch = async (u, i) => {
        const r = await original(u, i);
        if (u !== DIRETA) return r;
        const clonar = r.clone.bind(r);
        r.clone = () => {
            const c = clonar(), ler = c.json.bind(c);
            c.json = async () => { lendo = true; await retido; return ler(); };
            return c;
        };
        return r;
    };
    return { liberar: () => liberar(), lendo: () => lendo };
}

test('409 com o corpo retido: sessão encerrada ou outra empresa decide antes de o corpo chegar', async () => {
    for (const [sessao, tipo, destino] of [[null, 'SESSAO_ENCERRADA', /^assign:\/admin\/login/], [S2, 'CONTEXTO_MUDOU', /^replace:\/admin\/dashboard/]] as const) {
        const a = ambiente();
        const corpo = corpoRetido(a, 'NEGOCIO');
        // O servidor respondeu 409 e a sessão mudou em seguida.
        a.estado.aoResponder = async () => { a.estado.sessao = sessao; };
        let erro: Erro | null = null;
        const pedido = a.mod.adminFetch(DIRETA).then(() => {}, (e: Erro) => { erro = e; });
        try {
            await ateQue(a, () => erro !== null, 'a leitura esperou o corpo do 409 em vez de decidir pela sessão');
            assert.equal((erro as unknown as Erro).tipo, tipo);
            assert.equal(corpo.lendo(), false, 'o corpo nem é esperado');
            assert.equal(a.navegacoes.length, 1);
            assert.match(a.navegacoes[0].destino, destino);
        }
        finally { corpo.liberar(); await pedido; }
    }
});

test('troca desta página, saída, cancelamento ou estado final começando durante o corpo do 409: nada entregue, nada descartado', async () => {
    const casos: Array<[string, (a: Amb, c: AbortController) => void | Promise<void>, (a: Amb, e: Erro) => void]> = [
        ['troca pendente', (a) => { a.ctx.iniciarTrocaDeEmpresa(); }, (a, e) => { assert.deepEqual([e.tipo, e.message], ['SESSAO_NAO_CONFIRMADA', 'A empresa ativa pode estar mudando. Tente novamente.']); assert.notEqual(a.ctx.fimDaTrocaEmCurso(), null); }],
        ['troca já terminada', (a) => { a.ctx.iniciarTrocaDeEmpresa(); a.ctx.encerrarTrocaDeEmpresa(); }, (_, e) => assert.equal(e.tipo, 'SESSAO_NAO_CONFIRMADA')],
        ['saída', (a) => { a.ctx.marcarSaidaDaSessao(); }, (_, e) => assert.deepEqual([e.tipo, e.message], ['SESSAO_ENCERRADA', 'Saindo da sessão.'])],
        ['cancelamento', (_, c) => { c.abort(); }, (_, e) => assert.equal(e.name, 'AbortError')],
        ['estado final do endereço', (a) => a.chegarAoFinal(), (_, e) => assert.equal(e.tipo, 'ENDERECO_EM_VERIFICACAO')],
    ];
    for (const codigo of ['NEGOCIO', 'AUTENTICACAO_ADMINISTRATIVA']) {
        for (const [nome, comecar, conferir] of casos) {
            const a = ambiente();
            const c = new AbortController();
            const corpo = corpoRetido(a, codigo);
            const pedido = a.mod.adminFetch(DIRETA, { signal: c.signal }).then(() => null, (e: Erro) => e);
            try {
                await ateQue(a, corpo.lendo, `${nome}: o corpo do 409 não foi pedido`);
                assert.deepEqual(a.ordem(), ['alvo', 'sessao'], 'premissa: a sessão já foi aprovada');
                await comecar(a, c);
                corpo.liberar();
                const e = await pedido;
                assert.ok(e, `${nome}, ${codigo}: a resposta não pode ser entregue`);
                conferir(a, e);
                assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null], `${nome}, ${codigo}`);
                assert.deepEqual(a.ordem(), ['alvo', 'sessao'], 'sem outra confirmação nem repetição');
            }
            finally { corpo.liberar(); await pedido; a.ctx.encerrarTrocaDeEmpresa(); }
        }
    }
});

// ---------------------------------------------------------------- cancelamento

test('cancelada antes: nada enviado, página intacta', async () => {
    const a = ambiente();
    const c = new AbortController(); c.abort();
    assert.equal((await erroDe(a.mod.adminFetch(DIRETA, { signal: c.signal }))).name, 'AbortError');
    assert.equal(a.alvos().length, 0);
    assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
});

test('cancelada durante o pedido: o motivo do cancelamento, sem nenhuma confirmação', async () => {
    const a = ambiente();
    const c = new AbortController();
    a.estado.aoResponder = async () => { c.abort(); };
    assert.equal((await erroDe(a.mod.adminFetch(DIRETA, { signal: c.signal }))).name, 'AbortError');
    assert.deepEqual(a.ordem(), ['alvo']);
    assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
});

test('cancelada durante a confirmação de depois (2xx, sem 2xx ou rede): o motivo, sem entregar nem descartar', async () => {
    for (const alvo of [{ status: 200, corpo: {} }, { status: 404, corpo: {} }, { status: 409, corpo: {} }, 'rede'] as const) {
        const a = ambiente();
        const c = new AbortController();
        a.estado.alvo = alvo;
        a.estado.aoLerSessao = async () => { c.abort(); };
        assert.equal((await erroDe(a.mod.adminFetch(DIRETA, { signal: c.signal }))).name, 'AbortError');
        assert.deepEqual(a.ordem(), ['alvo', 'sessao']);
        assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
    }
});

// ---------------------------------------------------------------- troca de host

test('aba já no estado final: nada sai, como hoje', async () => {
    const a = ambiente();
    await a.chegarAoFinal();
    a.pedidos.length = 0;
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.deepEqual([e.tipo, e.message, e.enviado], ['ENDERECO_EM_VERIFICACAO', a.mod.AVISO_ENDERECO_MUDOU, false]);
    assert.deepEqual(a.pedidos, []);
});

test('estado final durante o pedido: 2xx como hoje na resposta; sem 2xx ou sem resposta, como na confirmação prévia; tela mantida', async () => {
    for (const alvo of [{ status: 200, corpo: {} }, { status: 404, corpo: {} }, { status: 401, corpo: {} }, 'rede'] as const) {
        const a = ambiente();
        a.estado.alvo = alvo;
        a.estado.aoResponder = a.chegarAoFinal;
        const e = await erroDe(a.mod.adminFetch(DIRETA));
        assert.equal(e.tipo, 'ENDERECO_EM_VERIFICACAO');
        assert.equal(e.message, alvo !== 'rede' && alvo.status === 200 ? a.mod.AVISO_LEITURA_EM_VERIFICACAO : a.mod.AVISO_ENDERECO_MUDOU);
        assert.deepEqual([a.navegacoes.length, a.aviso()], [0, null]);
    }
});

test('endereço em verificação (2xx e sessão recusada com 403 depois): dado não entregue e tela mantida, como hoje', async () => {
    const a = ambiente();
    a.estado.falha = 403;
    a.estado.diagnostico = { modoEfetivo: 'ATIVA', painelNesteHost: false, toleranciaAtiva: true };
    const e = await erroDe(a.mod.adminFetch(DIRETA));
    assert.deepEqual([e.tipo, e.message], ['ENDERECO_EM_VERIFICACAO', a.mod.AVISO_LEITURA_EM_VERIFICACAO]);
    assert.deepEqual([a.navegacoes.length, a.aviso(), a.cli.enderecoFinal()], [0, null, true]);
});
