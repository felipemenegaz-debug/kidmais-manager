import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/** Busca de clientes: com termo, POST de leitura; sem termo, o GET de hoje. Nome, documento e telefone nunca em URL. */
type Mod = { listarClientesApi(p?: Record<string, unknown>): Promise<unknown>; CrmApiError: new (...a: never[]) => Error };

function montar(resposta: () => Response) {
    const gets: string[] = [], consultas: Array<[string, unknown]> = [];
    const mod = carregarModulo('lib/clientes/api-client.ts', {
        'http/admin-fetch': {
            adminFetch: async (u: string) => { gets.push(u); return resposta(); },
            consultaAdmin: async (u: string, c: unknown) => { consultas.push([u, c]); return resposta(); },
        },
    }) as unknown as Mod;
    return { mod, gets, consultas };
}
const ok = () => Response.json({ ok: true, data: [] });

test('com termo: POST /consulta com q aparado, limit e incluirInativos só quando vierem; offset fica de fora', async () => {
    const m = montar(ok);
    await m.mod.listarClientesApi({ q: '  123.456.789-01  ', limit: 100, incluirInativos: true, offset: 20 });
    await m.mod.listarClientesApi({ q: 'Maria' });
    await m.mod.listarClientesApi({ q: 'Maria', incluirInativos: false });
    assert.deepEqual(m.consultas, [
        ['/api/admin/clientes/consulta', { q: '123.456.789-01', limit: 100, incluirInativos: true }],
        ['/api/admin/clientes/consulta', { q: 'Maria' }],
        ['/api/admin/clientes/consulta', { q: 'Maria' }],
    ]);
    assert.deepEqual(m.gets, []);
});

test('sem termo ou só espaços: o GET de hoje, sem q na URL', async () => {
    const m = montar(ok);
    await m.mod.listarClientesApi();
    await m.mod.listarClientesApi({ q: '   ', limit: 10, offset: 5, incluirInativos: true });
    assert.deepEqual(m.gets, ['/api/admin/clientes', '/api/admin/clientes?limit=10&offset=5&incluirInativos=true']);
    assert.deepEqual(m.consultas, []);
});

test('com termo, a recusa do servidor vira CrmApiError com a mensagem dele', async () => {
    const m = montar(() => Response.json({ ok: false, erro: 'Atualize a página para buscar.', codigo: 'DADOS_INVALIDOS' }, { status: 410 }));
    await assert.rejects(m.mod.listarClientesApi({ q: 'Maria' }), (e: Error & { status?: number; code?: string }) =>
        e instanceof m.mod.CrmApiError && e.message === 'Atualize a página para buscar.' && e.status === 410 && e.code === 'DADOS_INVALIDOS');
});

test('seletores de Marketing buscam com termo no corpo e limite 10', () => {
    for (const f of ['components/admin/marketing/MarketingAutomacoes.tsx', 'components/admin/marketing/MarketingOrigens.tsx']) {
        const t = readFileSync(f, 'utf8');
        assert.match(t, /consultaAdmin\('\/api\/admin\/clientes\/consulta', \{ q: busca\.trim\(\), limit: 10 \}\)/, f);
        assert.doesNotMatch(t, /\/api\/admin\/clientes\?q=/, f);
    }
});
