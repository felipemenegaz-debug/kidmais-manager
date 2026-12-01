import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/**
 * Paridade do adminFetch (busca fora da query, §3.3): a matriz foi gravada no código ANTERIOR à extração de executarAdmin
 * (lib/http/admin-fetch-paridade.golden.json) e tem de passar sem alteração depois dela. Registra pedidos, cabeçalhos,
 * cache, avisos, navegação, identidade do erro de rede e ausência de repetição. Regravar só de propósito:
 * ADMIN_FETCH_PARIDADE_GRAVAR=1, com revisão do diff.
 */
const ARQUIVO = 'lib/http/admin-fetch-paridade.golden.json';
type Modulo = {
    adminFetch(i: RequestInfo | URL, init?: RequestInit): Promise<Response>;
    consultaAdmin(url: string, corpo: unknown): Promise<Response>;
    reautenticarSessao(senha: string): Promise<unknown>;
    confirmarRenovacao(r: unknown): Promise<unknown>;
    ErroContextoAdmin: new (...a: never[]) => Error;
};
type Contexto = { iniciarTrocaDeEmpresa(): void; marcarSaidaDaSessao(): void; iniciarRenovacaoDeSessao(): void };
type Confirmacao = 'valida' | 'encerrada' | 'falha' | 'obsoleta' | 'outra-empresa' | 'outra-sessao';
type Resposta = 200 | 201 | 400 | 403 | 410 | 500 | '409-contexto' | '409-outro' | 'rede';

function ambiente(confirmacoes: Confirmacao[], resposta: Resposta | (() => Response), opcoes: { saida?: boolean; registrar?: boolean } = {}) {
    const g = globalThis as unknown as Record<string, unknown>;
    const navegacao: string[] = [];
    const guardado = new Map<string, string>();
    g.window = { location: { pathname: '/admin/clientes', search: '', assign: (u: string) => navegacao.push(`assign ${u}`), replace: (u: string) => navegacao.push(`replace ${u}`) } };
    g.sessionStorage = { getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => guardado.set(k, v), removeItem: (k: string) => guardado.delete(k) };
    const cache = new Map();
    const contexto = carregarModulo('lib/http/contexto-empresa-cliente.ts', {}, cache) as unknown as Contexto;
    const mod = carregarModulo('lib/http/admin-fetch.ts', {}, cache) as unknown as Modulo;
    const envios: Array<Record<string, unknown>> = [];
    let leiturasDaSessao = 0;
    const redeOriginal = new TypeError('Failed to fetch');
    const sessao = (sessaoId: string, empresa: string) => Response.json({ ok: true, data: { usuarioId: 'u', sessaoId, csrf: 'csrf-1', contexto: { empresaAtual: { id: empresa } } } });
    g.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === '/api/admin/autenticacao' && (init.method ?? 'GET') === 'GET') {
            leiturasDaSessao += 1;
            const c = confirmacoes.shift() ?? 'valida';
            if (c === 'falha') throw new TypeError('Failed to fetch');
            if (c === 'encerrada') return Response.json({ ok: true, data: { usuarioId: null } });
            if (c === 'obsoleta') { contexto.iniciarTrocaDeEmpresa(); return Response.json({ ok: true, data: { usuarioId: null } }); }
            if (c === 'outra-empresa') return sessao('s1', 'beta');
            if (c === 'outra-sessao') return sessao('s2', 'alfa');
            return sessao('s1', 'alfa');
        }
        const h = new Headers(init.headers);
        envios.push({ entrada: input instanceof Request ? 'Request' : input instanceof URL ? 'URL' : 'texto', url, metodo: init.method ?? null, sessao: h.get('x-kidmais-sessao'), csrf: h.get('x-csrf-token'), tipo: h.get('content-type'), cache: init.cache ?? null, corpo: init.body ?? null });
        if (typeof resposta === 'function') return resposta();
        if (resposta === 'rede') throw redeOriginal;
        if (resposta === '409-contexto') return Response.json({ ok: false, codigo: 'AUTENTICACAO_ADMINISTRATIVA' }, { status: 409 });
        if (resposta === '409-outro') return Response.json({ ok: false, codigo: 'CONFLITO' }, { status: 409 });
        return Response.json({ ok: resposta < 400 }, { status: resposta });
    };
    if (opcoes.saida) contexto.marcarSaidaDaSessao();
    return { mod, contexto, envios, navegacao, guardado, redeOriginal, leituras: () => leiturasDaSessao };
}

async function observar(a: ReturnType<typeof ambiente>, chamada: () => Promise<unknown>) {
    let resultado: unknown;
    try {
        const r = await chamada();
        resultado = r instanceof Response ? { status: r.status } : r;
    }
    catch (e) {
        const erro = e as Error & { tipo?: string; enviado?: boolean };
        resultado = { erro: erro instanceof a.mod.ErroContextoAdmin ? 'ErroContextoAdmin' : (e as Error).constructor.name, mesmoErroDeRede: erro === a.redeOriginal, tipo: erro.tipo ?? null, enviado: erro.enviado ?? null, mensagem: erro.message };
    }
    return { resultado, envios: a.envios, navegacao: a.navegacao, leiturasDaSessao: a.leituras(), aviso: Object.fromEntries(a.guardado) };
}

const ENTRADAS: Array<[string, (url: string, metodo?: string) => RequestInfo | URL]> = [
    ['texto', (u) => u],
    ['URL', (u) => new URL(u, 'http://local.test')],
    ['Request', (u, m) => new Request(new URL(u, 'http://local.test'), { method: m === 'POST' ? 'POST' : m === 'HEAD' ? 'HEAD' : 'GET' })],
];
const METODOS = [undefined, 'GET', 'HEAD', 'POST', 'post', 'PATCH'] as const;

function initDe(metodo: string | undefined): RequestInit {
    if (!metodo) return {};
    if (metodo.toUpperCase() === 'GET' || metodo === 'HEAD') return { method: metodo };
    return { method: metodo, headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' };
}

async function matriz() {
    const saida: Record<string, unknown> = {};
    const url = '/api/admin/clientes/abc';
    // Sem envio: confirmação prévia recusa. Método e entrada só mudam a mensagem.
    for (const antes of ['falha', 'encerrada', 'obsoleta'] as const) {
        for (const metodo of METODOS) {
            for (const [nome, entrada] of ENTRADAS) {
                const a = ambiente([antes], 200);
                saida[`antes=${antes} metodo=${metodo ?? 'nenhum'} entrada=${nome}`] = await observar(a, () => a.mod.adminFetch(entrada(url, metodo), initDe(metodo)));
            }
        }
    }
    // Com envio: resposta × confirmação posterior.
    const respostas: Resposta[] = [200, 201, 400, 403, 410, 500, '409-contexto', '409-outro', 'rede'];
    for (const metodo of METODOS) {
        for (const [nome, entrada] of ENTRADAS) {
            for (const resposta of respostas) {
                for (const depois of ['valida', 'falha', 'encerrada', 'obsoleta', 'outra-empresa', 'outra-sessao'] as const) {
                    if (nome !== 'texto' && depois !== 'valida') continue;
                    const a = ambiente(['valida', depois], resposta);
                    saida[`metodo=${metodo ?? 'nenhum'} entrada=${nome} resposta=${resposta} depois=${depois}`] = await observar(a, () => a.mod.adminFetch(entrada(url, metodo), initDe(metodo)));
                }
            }
        }
    }
    // Contexto muda entre pedidos da mesma página: a primeira leitura grava, a segunda confirmação prévia descobre.
    for (const metodo of ['GET', 'POST'] as const) {
        const a = ambiente(['valida', 'valida', 'outra-empresa'], 200);
        await a.mod.adminFetch(url, initDe(metodo));
        saida[`contexto muda antes do envio metodo=${metodo}`] = await observar(a, () => a.mod.adminFetch(url, initDe(metodo)));
    }
    // Saída em andamento: sem navegação nem aviso por cima.
    for (const metodo of ['GET', 'POST'] as const) {
        const a = ambiente(['encerrada'], 200, { saida: true });
        saida[`saida em andamento metodo=${metodo}`] = await observar(a, () => a.mod.adminFetch(url, initDe(metodo)));
    }
    // URLs especiais: a resposta volta sem confirmação posterior.
    for (const especial of ['/api/admin/autenticacao', '/api/admin/autenticacao?x=1', '/api/admin/perfil/senha']) {
        for (const resposta of [200, 500, '409-contexto', '409-outro', 'rede'] as const) {
            const a = ambiente(['valida', 'falha'], resposta);
            saida[`especial=${especial} resposta=${resposta}`] = await observar(a, () => a.mod.adminFetch(especial, initDe('POST')));
        }
    }
    // Renovação: uma renovação legítima não pode ser descartada.
    {
        const a = ambiente(['valida', 'valida', 'outra-sessao'], () => Response.json({ ok: true, data: { renovacao: { anterior: 's1', atual: 's2' } } }));
        saida['reautenticarSessao renovacao legitima'] = await observar(a, () => a.mod.reautenticarSessao('senha'));
    }
    {
        const a = ambiente(['valida', 'valida', 'outra-sessao'], () => Response.json({ ok: false, erro: 'Senha incorreta.' }, { status: 401 }));
        saida['reautenticarSessao senha incorreta'] = await observar(a, () => a.mod.reautenticarSessao('senha'));
    }
    {
        const a = ambiente(['valida', 'valida', 'outra-sessao'], 200);
        await a.mod.adminFetch(url, initDe('GET'));
        a.contexto.iniciarRenovacaoDeSessao();
        saida['confirmarRenovacao legitima'] = await observar(a, () => a.mod.confirmarRenovacao({ anterior: 's1', atual: 's2' }));
    }
    return JSON.parse(JSON.stringify(saida)) as Record<string, unknown>;
}

test('adminFetch: a matriz gravada antes da extração continua igual', async () => {
    const atual = await matriz();
    if (process.env.ADMIN_FETCH_PARIDADE_GRAVAR === '1') {
        writeFileSync(ARQUIVO, `${JSON.stringify(atual, null, 1)}\n`);
        return;
    }
    const gravado = JSON.parse(readFileSync(ARQUIVO, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(atual), Object.keys(gravado), 'mesmos cenários');
    for (const [cena, valor] of Object.entries(gravado)) assert.deepEqual(atual[cena], valor, cena);
    assert.ok(Object.keys(gravado).length > 300, 'a matriz não encolheu');
});

test('adminFetch: nada é repetido e o envio leva sessão, CSRF e no-store', async () => {
    const a = ambiente(['valida', 'valida'], 500);
    const r = await a.mod.adminFetch('/api/admin/x', initDe('POST'));
    assert.equal(r.status, 500);
    assert.equal(a.envios.length, 1, 'um pedido só');
    assert.deepEqual([a.envios[0].sessao, a.envios[0].csrf, a.envios[0].cache], ['s1', 'csrf-1', 'no-store']);
});

test('adminFetch: as particularidades de Request ficam retratadas, sem correção', async () => {
    // Request POST sem init.method é tratado como leitura: o aviso é de leitura, não o resultado de uma escrita.
    const a = ambiente(['valida', 'falha'], 200);
    const obs = await observar(a, () => a.mod.adminFetch(new Request('http://local.test/api/admin/x', { method: 'POST' })));
    assert.match(JSON.stringify(obs.resultado), /Os dados recebidos foram descartados/);
    // A exceção das URLs especiais usa String(input): um Request vira "[object Request]" e não entra nela.
    const b = ambiente(['valida', 'falha'], 200);
    const obs2 = await observar(b, () => b.mod.adminFetch(new Request('http://local.test/api/admin/autenticacao'), { method: 'POST' }));
    assert.match(JSON.stringify(obs2.resultado), /SESSAO_NAO_CONFIRMADA/);
});

/** Matriz direta de consultaAdmin: separada da paridade histórica do adminFetch, que o golden congela. */
const DESTINO = '/api/admin/clientes/consulta';

test('consultaAdmin: destino fora da lista é recusado antes de qualquer pedido, inclusive confirmação de sessão', async () => {
    for (const url of ['/api/admin/autenticacao', '/api/admin/perfil/senha', '/api/admin/./autenticacao', '/api/admin/clientes/consulta/../../autenticacao', '/api/admin/clientes/consulta?x=1', '/api/admin/clientes/consulta/', 'https://outro.test/api/admin/clientes/consulta', '/api/admin/clientes', '']) {
        const a = ambiente(['valida', 'valida'], 200);
        await assert.rejects(a.mod.consultaAdmin(url, { senha: 'sintetica' }), /só serve para as rotas de consulta/, url);
        assert.deepEqual(a.envios, [], `${url}: nada enviado`);
        assert.equal(a.leituras(), 0, `${url}: nem a sessão foi lida`);
    }
});

test('consultaAdmin: sucesso é POST com corpo JSON, sessão e CSRF, confirmado antes e depois', async () => {
    const a = ambiente(['valida', 'valida'], 200);
    const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'MARIA_SINTETICA' }));
    assert.deepEqual(obs.resultado, { status: 200 });
    assert.equal(obs.leiturasDaSessao, 2);
    assert.equal(a.envios.length, 1);
    assert.equal(a.envios[0].url, DESTINO, 'o termo não vai na URL');
    assert.equal(a.envios[0].metodo, 'POST');
    assert.deepEqual(obs.aviso, {}, 'nenhum aviso de escrita');
});

test('consultaAdmin: confirmação prévia falha, obsoleta ou encerrada não envia nada e nunca avisa como escrita', async () => {
    for (const [estado, tipo] of [['falha', 'SESSAO_NAO_CONFIRMADA'], ['obsoleta', 'CONTEXTO_MUDOU'], ['encerrada', 'SESSAO_ENCERRADA']] as const) {
        const a = ambiente([estado], 200);
        const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'MARIA_SINTETICA' }));
        assert.equal((obs.resultado as { tipo: string }).tipo, tipo, estado);
        assert.deepEqual(a.envios, [], estado);
        assert.doesNotMatch(JSON.stringify(obs.aviso), /Nada foi enviado/, estado);
    }
});

test('consultaAdmin: resposta 5xx é entregue como leitura, sem aviso de resultado incerto', async () => {
    const a = ambiente(['valida', 'valida'], 500);
    const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'x' }));
    assert.deepEqual(obs.resultado, { status: 500 });
    assert.doesNotMatch(JSON.stringify(obs.aviso), /Resultado incerto/);
});

test('consultaAdmin: 409 de contexto descarta a tela e diz que nada foi alterado; outro 409 passa', async () => {
    const a = ambiente(['valida'], '409-contexto');
    const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'x' }));
    assert.equal((obs.resultado as { tipo: string }).tipo, 'RECUSADA_PELO_CONTEXTO');
    assert.equal((obs.resultado as { enviado: boolean }).enviado, true);
    const b = ambiente(['valida', 'valida'], '409-outro');
    assert.deepEqual((await observar(b, () => b.mod.consultaAdmin(DESTINO, { q: 'x' }))).resultado, { status: 409 });
});

test('consultaAdmin: depois da resposta, sessão falha, encerrada, obsoleta ou contexto trocado não entregam nada', async () => {
    for (const [estado, tipo, aviso] of [
        ['falha', 'SESSAO_NAO_CONFIRMADA', /Os dados recebidos foram descartados/],
        ['encerrada', 'SESSAO_ENCERRADA', /Os dados da tela anterior foram descartados/],
        ['obsoleta', 'CONTEXTO_MUDOU', /Os dados da tela anterior foram descartados/],
        ['outra-empresa', 'CONTEXTO_MUDOU', /Os dados da tela anterior foram descartados/],
        ['outra-sessao', 'CONTEXTO_MUDOU', /Os dados da tela anterior foram descartados/],
    ] as const) {
        const a = ambiente(['valida', estado], 200);
        const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'MARIA_SINTETICA' }));
        assert.equal((obs.resultado as { tipo: string }).tipo, tipo, estado);
        assert.match(JSON.stringify(obs.resultado), aviso, estado);
        assert.equal(a.envios.length, 1, `${estado}: nada é repetido`);
    }
});

test('consultaAdmin: erro de rede é o mesmo objeto, marcado como enviado, e não vira resultado incerto', async () => {
    const a = ambiente(['valida'], 'rede');
    const obs = await observar(a, () => a.mod.consultaAdmin(DESTINO, { q: 'x' }));
    assert.equal((obs.resultado as { mesmoErroDeRede: boolean }).mesmoErroDeRede, true);
    assert.doesNotMatch(JSON.stringify(obs), /Resultado incerto/);
});
