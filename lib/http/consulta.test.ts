import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { z } from 'zod';
import { AcessoServiceError } from '../acessos/erros.ts';
import { ClienteServiceError } from '../clientes/services/errors.ts';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { ConviteError } from '../convites/domain.ts';
import { RECUSA_PAINEL } from '../desenvolvedor/autorizacao.ts';
import {
    CODIGOS_PRIVACIDADE, ErroConsulta, LIMITE_CONSULTA_BYTES, MENSAGEM_GET_ANTIGO, MENSAGEM_GRANDE_DEMAIS, MENSAGEM_TENANT, MENSAGEM_TIPO, MENSAGENS_CONVITE,
    comTermo, lerConsulta, recusaGetAntigo, type RotaConsulta,
} from './consulta.ts';

const esquema = z.object({ q: z.string().optional() }).strict();
const pedido = (corpo: BodyInit | null, tipo: string | null = 'application/json') => new Request('http://local.test/x', { method: 'POST', body: corpo, headers: tipo ? { 'content-type': tipo } : {} });
async function recusa(p: Promise<unknown>) {
    try { await p; }
    catch (e) { return e as InstanceType<typeof ClienteServiceError> & { httpStatus: number; details?: unknown }; }
    throw new Error('devia recusar');
}

test('lerConsulta: 4096 bytes aceita e 4097 recusa, contando espaços e multibyte, sem confiar em Content-Length', async () => {
    const base = JSON.stringify({ q: 'Maria' });
    const preenchido = (total: number) => base + ' '.repeat(total - Buffer.byteLength(base));
    assert.equal(LIMITE_CONSULTA_BYTES, 4096);
    assert.deepEqual(await lerConsulta(pedido(preenchido(4096)), esquema), { q: 'Maria' });
    const grande = await recusa(lerConsulta(pedido(preenchido(4097)), esquema));
    assert.equal(grande.httpStatus, 413); assert.equal(grande.message, MENSAGEM_GRANDE_DEMAIS);
    // Multibyte: 2048 caracteres de 2 bytes passam do limite, embora o texto tenha menos de 4096 caracteres.
    const multibyte = JSON.stringify({ q: 'é'.repeat(2048) });
    assert.ok(multibyte.length < 4096 && Buffer.byteLength(multibyte) > 4096);
    assert.equal((await recusa(lerConsulta(pedido(multibyte), esquema))).httpStatus, 413);
});

test('lerConsulta: cancela o leitor ao passar do limite, mesmo em fluxo sem fim', async () => {
    let cancelado = false;
    const fluxo = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(1024)); }, cancel() { cancelado = true; } });
    const r = new Request('http://local.test/x', { method: 'POST', body: fluxo, headers: { 'content-type': 'application/json' }, duplex: 'half' } as RequestInit);
    assert.equal((await recusa(lerConsulta(r, esquema))).httpStatus, 413);
    assert.equal(cancelado, true);
});

test('lerConsulta: tipo, JSON, UTF-8, formato e chave desconhecida recusam com mensagem fixa, sem eco', async () => {
    for (const tipo of [null, 'text/plain', 'application/jsonx', 'multipart/form-data']) {
        const e = await recusa(lerConsulta(pedido('{}', tipo), esquema));
        assert.equal(e.httpStatus, 415); assert.equal(e.message, MENSAGEM_TIPO);
    }
    assert.deepEqual(await lerConsulta(pedido('{}', 'application/json; charset=utf-8'), esquema), {});
    assert.deepEqual(await lerConsulta(pedido('{}', 'APPLICATION/JSON'), esquema), {});
    const casos: BodyInit[] = ['', '{"q":"MARIA_SINTETICA"', new Uint8Array([0x7b, 0xff, 0x7d]), '[]', '"MARIA_SINTETICA"', 'null', '{"q":1}', '{"MARIA_SINTETICA":1}', '{"empresaId":"e2","q":"a"}'];
    for (const corpo of casos) {
        const e = await recusa(lerConsulta(pedido(corpo), esquema));
        assert.equal(e.httpStatus, 400, String(corpo));
        assert.equal(e.message, 'Dados inválidos.');
        assert.equal(e.code, 'DADOS_INVALIDOS');
        assert.doesNotMatch(JSON.stringify({ m: e.message, d: e.details ?? null }), /MARIA_SINTETICA|empresaId/);
    }
});

test('recusaGetAntigo: 410 com a mensagem do plano', () => {
    const e = recusaGetAntigo() as unknown as { httpStatus: number; code: string; message: string };
    assert.deepEqual([e.httpStatus, e.code, e.message], [410, 'DADOS_INVALIDOS', MENSAGEM_GET_ANTIGO]);
    assert.equal(MENSAGEM_GET_ANTIGO, 'Atualize a página para buscar.');
});

test('as constantes dos erros conhecidos são os textos reais das fontes', () => {
    const fonte = (f: string) => readFileSync(f, 'utf8');
    assert.ok(fonte('lib/saas/provar-tenant.ts').includes(`"TENANT_NAO_COMPROVADO",\n    "${MENSAGEM_TENANT}",\n    403,`), 'provar-tenant');
    assert.ok(fonte('lib/convites/service.ts').includes(`'${MENSAGENS_CONVITE.habilitado.mensagem}', ${MENSAGENS_CONVITE.habilitado.status})`), 'habilitado');
    assert.ok(fonte('lib/convites/biblioteca.ts').includes(`'${MENSAGENS_CONVITE.permissao.mensagem}', ${MENSAGENS_CONVITE.permissao.status})`), 'permissão');
    assert.ok(fonte('lib/convites/biblioteca.ts').includes(`'${MENSAGENS_CONVITE.regularizar.mensagem}', ${MENSAGENS_CONVITE.regularizar.status})`), 'regularização');
    assert.ok(fonte('lib/whatsapp/atendimento/privacidade.ts').includes(`throw new Error('${CODIGOS_PRIVACIDADE[0]}')`));
    assert.ok(fonte('lib/whatsapp/atendimento/privacidade.ts').includes(`throw new Error('${CODIGOS_PRIVACIDADE[1]}')`));
    assert.ok(fonte('lib/whatsapp/atendimento/configuracao.ts').includes(`throw new Error('${CODIGOS_PRIVACIDADE[2]}')`));
    assert.ok(fonte('lib/desenvolvedor/autorizacao.ts').includes("erroAcesso('NAO_ENCONTRADO', RECUSA_PAINEL, 404)"));
});

const MARCA = 'MARIA_SINTETICA';
const CAPTURAR = async (rota: RotaConsulta, erro: unknown) => {
    try { await comTermo(rota, async () => { throw erro; }); }
    catch (e) { return e as Error & Record<string, unknown>; }
    throw new Error('devia lançar');
};
/** O erro de saída, por inteiro, inclusive propriedades ocultas. */
const tudo = (e: Error & Record<string, unknown>) => JSON.stringify(Object.getOwnPropertyNames(e).map((k) => [k, String(e[k])])) + String(e.name) + String(e.cause) + JSON.stringify(e.details ?? null);

function contaminar<E extends Error>(e: E, campo: 'details' | 'cause' | 'name' | 'stack' | 'extra'): E {
    const x = e as unknown as Record<string, unknown>;
    if (campo === 'details') x.details = { nome: MARCA };
    if (campo === 'cause') x.cause = new Error(MARCA);
    if (campo === 'name') x.name = MARCA;
    if (campo === 'stack') x.stack = `Error: ${MARCA}`;
    if (campo === 'extra') x.termo = MARCA;
    return e;
}

const LEGITIMOS: Array<[RotaConsulta, () => Error]> = [
    ['contratos', () => new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403)],
    ['clientes', () => new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403)],
    ['festas', () => new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403)],
    ['festas', () => new ConviteError(MENSAGENS_CONVITE.habilitado.mensagem, MENSAGENS_CONVITE.habilitado.status)],
    ['festas', () => new ConviteError(MENSAGENS_CONVITE.permissao.mensagem, MENSAGENS_CONVITE.permissao.status)],
    ['festas', () => new ConviteError(MENSAGENS_CONVITE.regularizar.mensagem, MENSAGENS_CONVITE.regularizar.status)],
    ['privacidade', () => new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403)],
    ...CODIGOS_PRIVACIDADE.map((c): [RotaConsulta, () => Error] => ['privacidade', () => new Error(c)]),
    ['empresas', () => new AcessoServiceError('NAO_ENCONTRADO', RECUSA_PAINEL, 404)],
    ['interessadas', () => new AcessoServiceError('NAO_ENCONTRADO', RECUSA_PAINEL, 404)],
];

test('comTermo: erro conhecido legítimo vira instância NOVA, com a mesma classe, código, mensagem e status', async () => {
    for (const [rota, criar] of LEGITIMOS) {
        const original = criar();
        const saida = await CAPTURAR(rota, original);
        assert.notEqual(saida, original, 'nunca a instância original');
        assert.equal(Object.getPrototypeOf(saida), Object.getPrototypeOf(original));
        assert.equal(saida.message, original.message);
        for (const k of ['code', 'httpStatus', 'status']) assert.equal(saida[k], (original as unknown as Record<string, unknown>)[k]);
        assert.ok(saida.details === undefined || saida.details === null, 'detalhes nulos');
    }
});

test('comTermo: legítimo com marcador só em details, cause, name, stack ou propriedade extra não leva o marcador', async () => {
    for (const [rota, criar] of LEGITIMOS) {
        for (const campo of ['details', 'cause', 'name', 'stack', 'extra'] as const) {
            const saida = await CAPTURAR(rota, contaminar(criar(), campo));
            assert.doesNotMatch(tudo(saida), new RegExp(MARCA), `${rota} ${campo}`);
        }
    }
});

test('comTermo: classe, código, mensagem ou status diferente da tabela viram ErroConsulta, sem nada do original', async () => {
    const desconhecidos: Array<[RotaConsulta, unknown]> = [
        ['contratos', new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 404)],
        ['contratos', new PacoteAdminError('TENANT_NAO_COMPROVADO', MARCA, 403)],
        ['contratos', new PacoteAdminError(MARCA, MENSAGEM_TENANT, 403)],
        ['clientes', new ClienteServiceError('NOME_INVALIDO' as never, MARCA, 400)],
        ['clientes', new ClienteServiceError(`CPF_12345678901` as never, 'x', 400)],
        ['festas', new ConviteError(MENSAGENS_CONVITE.permissao.mensagem, 404)],
        ['festas', new ConviteError(MARCA, 403)],
        ['privacidade', new Error('ATENDIMENTO_MARIA_SINTETICA')],
        ['privacidade', new TypeError(CODIGOS_PRIVACIDADE[0])],
        ['privacidade', new (class Outra extends Error {})(CODIGOS_PRIVACIDADE[0])],
        ['empresas', new AcessoServiceError('NAO_ENCONTRADO', RECUSA_PAINEL, 403)],
        ['empresas', new AcessoServiceError('NAO_ENCONTRADO', MARCA, 404)],
        ['interessadas', new AcessoServiceError('DUPLICIDADE', RECUSA_PAINEL, 404)],
        ['ajuda', new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403)],
        ['contratos', new ConviteError(MENSAGENS_CONVITE.permissao.mensagem, 403)],
        ['contratos', MARCA],
        ['contratos', null],
        ['contratos', { code: 'TENANT_NAO_COMPROVADO', message: MENSAGEM_TENANT, httpStatus: 403 }],
    ];
    const antes = console.error;
    console.error = () => undefined;
    try {
        for (const [rota, erro] of desconhecidos) {
            const saida = await CAPTURAR(rota, erro);
            assert.ok(saida instanceof ErroConsulta, `${rota}: ${String((erro as Error)?.message ?? erro)}`);
            assert.doesNotMatch(tudo(saida), /MARIA_SINTETICA|CPF_12345678901/);
            assert.equal(saida.message, `Falha interna na consulta (${rota}).`);
            assert.equal(saida.cause, undefined);
        }
    }
    finally { console.error = antes; }
});

test('comTermo: categoria só de SQLSTATE enumerado e texto primitivo; code copiado só em 42P01', async () => {
    const antes = console.error;
    console.error = () => undefined;
    try {
        for (const [code, categoria, copia] of [['42P01', '42P01', '42P01'], ['23505', '23505', undefined], ['40001', '40001', undefined], [MARCA, 'outro', undefined], ['CPF_12345678901', 'outro', undefined], [42, 'outro', undefined], [undefined, 'outro', undefined], [{ toString: () => '42P01' }, 'outro', undefined]] as const) {
            const saida = await CAPTURAR('contratos', Object.assign(new Error(MARCA), { code }));
            assert.equal(saida.name, `ErroConsulta:${categoria}`);
            assert.equal(saida.code, copia);
        }
    }
    finally { console.error = antes; }
});

test('comTermo: ZodError e SyntaxError no serviço viram 400 fixo, sem caminho nem mensagem customizada', async () => {
    const zodErro = z.object({ [MARCA]: z.string({ error: MARCA }) }).safeParse({}).error!;
    for (const erro of [zodErro, new SyntaxError(MARCA)]) {
        const saida = await CAPTURAR('empresas', erro);
        assert.ok(saida instanceof ClienteServiceError);
        assert.deepEqual([saida.message, saida.httpStatus, saida.code], ['Dados inválidos.', 400, 'DADOS_INVALIDOS']);
        assert.doesNotMatch(tudo(saida), new RegExp(MARCA));
    }
});

test('comTermo: sucesso passa sem mexer; só festas e privacidade emitem a linha fixa, só no desconhecido', async () => {
    assert.equal(await comTermo('contratos', async () => 7), 7);
    const linhas: string[] = [];
    const antes = console.error;
    console.error = (...a: unknown[]) => { linhas.push(a.join(' ')); };
    try {
        for (const rota of ['contratos', 'clientes', 'empresas', 'interessadas', 'ajuda'] as const) await CAPTURAR(rota, new Error(MARCA));
        assert.deepEqual(linhas, [], 'o wrapper dessas rotas já registra');
        await CAPTURAR('festas', new Error(MARCA));
        await CAPTURAR('privacidade', Object.assign(new Error(MARCA), { code: '42P01' }));
        assert.deepEqual(linhas, ['[consulta] falha interna (festas, outro)', '[consulta] falha interna (privacidade, 42P01)']);
        linhas.length = 0;
        await CAPTURAR('festas', new ConviteError(MENSAGENS_CONVITE.permissao.mensagem, 403));
        await CAPTURAR('privacidade', new Error(CODIGOS_PRIVACIDADE[0]));
        await CAPTURAR('festas', new SyntaxError(MARCA));
        assert.deepEqual(linhas, [], 'reconstruído e 400 não registram');
    }
    finally { console.error = antes; }
});

test('comTermo: acessor em code, message ou status não roda, nem deixa escapar a instância que lança', async () => {
    const indevido = new ClienteServiceError('DADOS_INVALIDOS', 'MARIA_SINTETICA', 400);
    for (const campo of ['code', 'message', 'httpStatus', 'status']) {
        let leituras = 0;
        const original = Object.defineProperty(new Error('falha'), campo, { get() { leituras += 1; throw indevido; } });
        const e: Error = await recusa(comTermo('clientes', async () => { throw original; }));
        assert.ok(e instanceof ErroConsulta, campo);
        assert.notEqual(e as unknown, indevido);
        assert.equal(leituras, 0, `${campo}: o acessor não é chamado`);
        assert.doesNotMatch(e.message, /MARIA_SINTETICA/);
    }
});

test('comTermo: tabela de erro conhecido exige dado próprio; acessor com o valor certo não passa por legítimo', async () => {
    const falso = new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403);
    Object.defineProperty(falso, 'httpStatus', { get: () => 403 });
    assert.ok(await recusa(comTermo('contratos', async () => { throw falso; })) instanceof ErroConsulta);
});

test('comTermo: Proxy que lança em qualquer inspeção vira erro fixo', async () => {
    const indevido = new ClienteServiceError('DADOS_INVALIDOS', 'MARIA_SINTETICA', 400);
    const lancar = () => { throw indevido; };
    const proxy = new Proxy({}, { get: lancar, getPrototypeOf: lancar, getOwnPropertyDescriptor: lancar, has: lancar, ownKeys: lancar });
    for (const rota of ['clientes', 'festas'] as const) {
        const e: Error = await recusa(comTermo(rota, async () => { throw proxy; }));
        assert.ok(e instanceof ErroConsulta);
        assert.notEqual(e as unknown, indevido);
    }
});
