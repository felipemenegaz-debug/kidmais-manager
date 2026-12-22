import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/**
 * Saída por falta de uso (22/12/2026): a guarda real das APIs, com banco e sessão dublados. A marca só impede o UPDATE da
 * atividade, e só em GET/HEAD; ordem, recusas e retorno são os mesmos. O vencimento real está em
 * lib/autenticacao/sessao-sem-uso.postgres.test.ts.
 */
const ORIGEM = 'http://localhost:3000', CSRF = 'c'.repeat(43);
const { NextRequest } = createRequire(import.meta.url)('next/server') as { NextRequest: new (url: string, init?: RequestInit) => unknown };
const cache = new Map<string, Record<string, unknown>>();
const { ClienteServiceError } = carregarModulo('lib/clientes/services/errors.ts', {}, cache) as { ClienteServiceError: new (c: string, m: string, s: number) => Error };
const { hashToken } = carregarModulo('lib/autenticacao/senha.ts', {}, cache) as { hashToken: (v: string) => string };
const { CABECALHO_SEM_USO } = carregarModulo('lib/http/uso-da-pagina.ts', {}, cache) as { CABECALHO_SEM_USO: string };
const authError = (m = 'Autenticação administrativa necessária.', s = 401) => new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', m, s);
const passos: string[] = [];
let vigente = true;
const { exigirApiAdminCrmDisponivel: guarda } = carregarModulo('lib/http/admin-crm-api.ts', {
    'db/postgres': { db: () => ({ query: async (sql: string, p: unknown[]) => { assert.match(sql, /^UPDATE sessoes_administrativas SET ultima_atividade_em=clock_timestamp\(\) WHERE id=\$1 AND revogado_em IS NULL$/); passos.push(`atividade:${p[0]}`); return { rows: [], rowCount: 1 }; } }) },
    'autenticacao/service': { authError, consultarSessao: async () => { passos.push('sessao'); if (!vigente) throw authError(); return { id: 's1', csrf_hash: hashToken(CSRF) }; } },
    'assinatura/paywall': { exigirAcessoComercial: async () => { passos.push('comercial'); } },
}, cache) as { exigirApiAdminCrmDisponivel: (r: unknown) => Promise<{ id: string }> };

const ambiente = { ADMIN_AUTH_ORIGIN: process.env.ADMIN_AUTH_ORIGIN, NODE_ENV: process.env.NODE_ENV };
test.beforeEach(() => { passos.length = 0; vigente = true; Object.assign(process.env, { ADMIN_AUTH_ORIGIN: ORIGEM, NODE_ENV: 'test' }); });
test.after(() => { for (const [n, v] of Object.entries(ambiente)) { if (v === undefined) delete process.env[n]; else (process.env as Record<string, string>)[n] = v; } });

const pedido = (method: string, headers: Record<string, string> = {}) => new NextRequest(`${ORIGEM}/api/admin/x`, { method, headers: {
    host: 'localhost:3000', cookie: 'kidmais_admin_dev=token', ...(['GET', 'HEAD'].includes(method) ? {} : { origin: ORIGEM, 'x-csrf-token': CSRF }), ...headers } });
const MARCA = { 'x-kidmais-sem-uso': '1' };

test('GET e HEAD marcados não gravam a atividade; o resto da guarda continua', async () => {
    assert.equal(CABECALHO_SEM_USO, 'x-kidmais-sem-uso', 'mesmo nome no navegador e no servidor');
    for (const metodo of ['GET', 'HEAD']) {
        passos.length = 0;
        assert.equal((await guarda(pedido(metodo, MARCA))).id, 's1');
        assert.deepEqual(passos, ['sessao', 'comercial'], metodo);
    }
});

test('GET e HEAD sem a marca, ou com outro valor, gravam como antes', async () => {
    for (const metodo of ['GET', 'HEAD']) for (const valor of [null, '', '0', 'true', '01', '11', '1, 1', '1,1']) {
        passos.length = 0;
        await guarda(pedido(metodo, valor === null ? {} : { 'x-kidmais-sem-uso': valor }));
        assert.deepEqual(passos, ['sessao', 'atividade:s1', 'comercial'], `${metodo} ${valor}`);
    }
});

test('escrita marcada grava como antes', async () => {
    for (const metodo of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        passos.length = 0;
        await guarda(pedido(metodo, MARCA));
        assert.deepEqual(passos, ['sessao', 'atividade:s1', 'comercial'], metodo);
    }
});

test('marcado com sessão recusada (401), de outra página (409) ou sem CSRF (403): recusa de antes, sem gravar', async () => {
    const recusa = async (p: unknown, status: number) => {
        passos.length = 0;
        await assert.rejects(guarda(p), (e: { httpStatus?: number }) => e.httpStatus === status);
        assert.deepEqual(passos, ['sessao']);
    };
    await recusa(pedido('GET', { ...MARCA, 'x-kidmais-sessao': 'outra' }), 409);
    await recusa(pedido('POST', { ...MARCA, 'x-csrf-token': 'errado' }), 403);
    vigente = false;
    for (const metodo of ['GET', 'HEAD', 'POST']) await recusa(pedido(metodo, MARCA), 401);
});
