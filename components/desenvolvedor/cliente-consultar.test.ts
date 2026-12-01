import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../../lib/acessos/teste-carregador.ts';

/** `consultar`: mesmo envelope e mesmo 401 de `chamar`, com a proteção de sessão e empresa de `consultaAdmin`. */
type Mod = { chamar(u: string, m?: string, c?: unknown): Promise<unknown>; consultar(u: string, c: unknown): Promise<unknown> };

function montar(resposta: Response | Error, saida = false) {
    const navegou: string[] = [], consultas: Array<[string, unknown]> = [], outros: string[] = [];
    (globalThis as unknown as { window: unknown }).window = { location: { pathname: '/desenvolvedor/empresas', assign: (u: string) => navegou.push(u) } };
    const mod = carregarModulo('components/desenvolvedor/cliente.ts', {
        'http/admin-fetch': {
            adminFetch: async (u: string) => { outros.push(u); return resposta; },
            reautenticarSessao: async () => ({ ok: true }),
            consultaAdmin: async (u: string, c: unknown) => { consultas.push([u, c]); if (resposta instanceof Error) throw resposta; return resposta; },
        },
        'http/contexto-empresa-cliente': { saidaDaSessaoEmAndamento: () => saida },
    }) as unknown as Mod;
    return { mod, navegou, consultas, outros };
}

test('consultar: envia por consultaAdmin e entrega data', async () => {
    const m = montar(Response.json({ ok: true, data: { itens: [] } }));
    assert.deepEqual(await m.mod.consultar('/api/desenvolvedor/empresas/consulta', { busca: 'Ana' }), { ok: true, data: { itens: [] } });
    assert.deepEqual(m.consultas, [['/api/desenvolvedor/empresas/consulta', { busca: 'Ana' }]]);
    assert.deepEqual(m.outros, [], 'nunca como escrita');
});

test('consultar: erro do servidor no mesmo envelope, inclusive 410 e 404 da concessão', async () => {
    for (const [status, corpo] of [
        [410, { ok: false, erro: 'Atualize a página para buscar.', codigo: 'DADOS_INVALIDOS', detalhes: null }],
        [404, { ok: false, erro: 'Recurso não encontrado.', codigo: 'NAO_ENCONTRADO', detalhes: null }],
    ] as const) {
        const m = montar(Response.json(corpo, { status }));
        assert.deepEqual(await m.mod.consultar('/x', {}), { ok: false, erro: corpo.erro, codigo: corpo.codigo, detalhes: null, status });
    }
    const invalido = montar(new Response('nao e json', { status: 500 }));
    assert.deepEqual(await invalido.mod.consultar('/x', {}), { ok: false, erro: 'Falha na operação (HTTP 500).', codigo: null, detalhes: null, status: 500 });
});

test('consultar: 401 vai ao login sem levar o termo, salvo durante a saída', async () => {
    const m = montar(Response.json({ ok: false }, { status: 401 }));
    assert.deepEqual(await m.mod.consultar('/x', { busca: 'MARIA_SINTETICA' }), { ok: false, erro: 'Sua sessão terminou. Entre novamente.', codigo: 'AUTENTICACAO', detalhes: null, status: 401 });
    assert.deepEqual(m.navegou, [`/admin/login?voltar=${encodeURIComponent('/desenvolvedor/empresas')}`]);
    assert.doesNotMatch(m.navegou[0], /MARIA_SINTETICA/);
    const saindo = montar(Response.json({ ok: false }, { status: 401 }), true);
    await saindo.mod.consultar('/x', {});
    assert.deepEqual(saindo.navegou, []);
});

test('consultar: a falha de consultaAdmin vira CONEXAO com a mensagem dela, sem resposta entregue', async () => {
    const m = montar(new Error('A empresa ou a sessão mudou. Atualizando a página.'));
    assert.deepEqual(await m.mod.consultar('/x', {}), { ok: false, erro: 'A empresa ou a sessão mudou. Atualizando a página.', codigo: 'CONEXAO', detalhes: null, status: 0 });
});
