import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { conectarDescartavel, encerrarDescartavel, portaDescartavel, senhaRecusada } from '../comercial/postgres-descartavel.ts';
import { carregarModulo } from './teste-carregador.ts';
import { chaveDaOrigem } from '../http/origem-cliente.ts';

/**
 * Convite (aceite), recuperação (redefinir) e cadastro (pedido) com o desenho do login, no PostgreSQL DESCARTÁVEL
 * (modelo "079" da receita; scripts/regressao-v1-selecao.cjs) e pool REAL (10 conexões, espera de 10 s):
 * - prova direta (AsyncLocalStorage): cada chamada conta, no próprio contexto, as transações abertas no instante do
 *   scrypt — tem de ser 0 (a base dá 1);
 * - prova por trava: DURANTE o scrypt, outra conexão (statement_timeout 5 s) troca a senha, usa o token ou cria a conta.
 *   Isso só passa porque nenhuma linha fica travada; e a gravação, que revalida, recusa sem gravar nada;
 * - sem IP confiável: nada de chave única que tranque todo mundo (a base dá 429 na 31ª consulta de convite).
 * Nenhum dado real; identidades @exemplo.test; e-mail dublado. Decisão: docs/ACESSOS_SCRYPT_FORA_TX_20261022.md.
 */
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${'x'.repeat(24)}`;
process.env.ADMIN_AUTH_ORIGIN = 'http://localhost:3000';

type Fn = (...args: never[]) => Promise<never>;
type Mod = Record<string, Fn> & Record<string, unknown>;
let admin: pg.Client;
let pool: pg.Pool;
const contexto = new AsyncLocalStorage<{ abertas: number }>();
const duranteScrypt: number[] = [];
/** Ação executada por OUTRA conexão no meio do scrypt (uma vez), para provar que nada está travado. */
let durante: (() => Promise<unknown>) | null = null;

function executor(c: pg.Pool | pg.PoolClient) {
    return { query: async (sql: string, params: unknown[] = []) => { const r = await c.query(sql, params as unknown[]); return { rows: r.rows, rowCount: r.rowCount }; } };
}
async function withTransaction<T>(work: (tx: ReturnType<typeof executor>) => Promise<T>): Promise<T> {
    const estado = contexto.getStore();
    const client = await pool.connect();
    if (estado)
        estado.abertas++;
    try {
        await client.query('BEGIN');
        const r = await work(executor(client));
        await client.query('COMMIT');
        return r;
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
        if (estado)
            estado.abertas--;
    }
}

const sufixo = randomBytes(3).toString('hex');
const email = (nome: string) => `acessos-${nome}-${sufixo}@exemplo.test`;
const SENHA = 'senha-correta-acessos-2210';
const EMPRESA_IP = '177.10.20.31';
let svc: { convites: Mod; recuperacao: Mod; cadastro: Mod; limite: Mod; docs: { versaoVigente: (d: string) => { versao: string } }; senha: { criarHashSenha: (s: string) => Promise<string>; conferirSenha: (s: string, h: string | null) => Promise<boolean>; hashToken: (v: string) => string } };
let registrarAuditoria: Fn;
const enviados: Array<{ para: string; assunto: string }> = [];
let empresaId = '';
let devId = '';
let hashSenha = '';

const medir = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A) => {
    duranteScrypt.push(contexto.getStore()?.abertas ?? -1);
    const acao = durante;
    durante = null;
    if (acao)
        await acao();
    return f(...a);
};
const deps = () => ({
    withTransaction, registrarAuditoria, gerarToken: () => randomBytes(32).toString('base64url'),
    criarHashSenha: medir(svc.senha.criarHashSenha), conferirSenha: medir(svc.senha.conferirSenha),
    enviarEmail: async (m: { para: string; assunto: string }) => { enviados.push(m); return { provedor: 'arquivo' as const, idExterno: null }; },
});
const ctx = (ip: string | null) => ({ requestId: randomUUID(), ip, userAgent: 'teste-acessos-scrypt' });
async function chamar(f: () => Promise<unknown>) {
    try {
        await contexto.run({ abertas: 0 }, f);
        return 'OK';
    }
    catch (error) {
        const e = error as { code?: string; httpStatus?: number; message?: string };
        return e.code ? `${e.httpStatus} ${e.code}` : `ERRO ${e.message}`;
    }
}
const contagem = (r: Array<string | number>) => r.reduce<Record<string, number>>((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {});
const chave = (namespace: string, tipo: string, valor: string) => createHmac('sha256', process.env.ADMIN_AUTH_SECRET!).update(`${namespace}|${tipo}|${valor}`).digest('hex');
/** Outra conexão, que desiste em 5 s: se a linha estiver travada pelo fluxo, a ação falha em vez de esperar. */
async function semTrava(sql: string, params: unknown[]) {
    const c = await pool.connect();
    try {
        await c.query("SET statement_timeout = '5s'");
        return await c.query(sql, params);
    }
    finally {
        await c.query('RESET statement_timeout').catch(() => undefined);
        c.release();
    }
}

async function convite(nome: string) {
    return contexto.run({ abertas: 0 }, () => withTransaction(async (tx) => {
        await tx.query("SELECT set_config('kidmais.ator_usuario_id', $1, true)", [devId]);
        return (svc.convites.criarConviteNaTransacao as unknown as (tx: unknown, d: unknown, i: unknown) => Promise<{ id: string; token: string }>)(tx, { gerarToken: () => randomBytes(32).toString('base64url') },
            { empresaId, email: email(nome), nomeSugerido: null, papel: 'ADMINISTRATIVO', criadoPor: devId });
    }));
}
async function contaComSenha(nome: string) {
    return (await admin.query<{ id: string }>("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel) VALUES ($1, $2, $3, 'ADMINISTRATIVO') RETURNING id", [email(nome), `Pessoa ${nome}`, hashSenha])).rows[0].id;
}
async function pedidoRecuperacao(usuarioId: string, emailConta: string) {
    return contexto.run({ abertas: 0 }, () => withTransaction(async (tx) => {
        const r = await (svc.recuperacao.abrirPedidoNaTransacao as unknown as (tx: unknown, d: unknown, c: unknown, o: string, s: null) => Promise<{ tipo: string; token: string }>)(tx, { gerarToken: () => randomBytes(32).toString('base64url') }, { id: usuarioId, email: emailConta }, 'PUBLICA', null);
        assert.equal(r.tipo, 'ok');
        return r.token;
    }));
}
const pedidoCadastro = (nome: string) => (svc.cadastro.validarPedidoCadastro as unknown as (r: unknown) => unknown)({
    nome: `Pessoa ${nome}`, email: email(nome), senha: `senha-${nome}-forte`, confirmacao: `senha-${nome}-forte`, aceiteTermos: true, aceitePrivacidade: true,
    termosVersao: svc.docs.versaoVigente('TERMOS_USO').versao, privacidadeVersao: svc.docs.versaoVigente('PRIVACIDADE').versao,
});

test.before(async () => {
    admin = await conectarDescartavel();
    const porta = portaDescartavel();
    pool = new pg.Pool({ host: '127.0.0.1', port: porta, user: 'kidmais_descartavel', database: 'kidmais_pacotes_v1_descartavel', password: senhaRecusada, application_name: 'kidmais-acessos-scrypt', max: 10, connectionTimeoutMillis: 10_000 });
    const id = (await pool.query<{ db: string; cluster: string; addr: string; cad: string | null }>("SELECT current_database() AS db, current_setting('cluster_name') AS cluster, host(inet_server_addr()) AS addr, to_regclass('public.cadastros_publicos')::text AS cad")).rows[0];
    assert.deepEqual(id, { db: 'kidmais_pacotes_v1_descartavel', cluster: 'kidmais_descartavel', addr: '127.0.0.1', cad: 'cadastros_publicos' });
    const cache = new Map<string, Record<string, unknown>>();
    const dubles = { 'db/postgres': { db: () => executor(pool), withTransaction } };
    const carregar = (f: string) => carregarModulo(f, dubles, cache) as Mod;
    svc = {
        convites: carregar('lib/acessos/convites.ts'), recuperacao: carregar('lib/acessos/recuperacao.ts'), cadastro: carregar('lib/cadastro/publico.ts'),
        limite: carregar('lib/acessos/limite-origem.ts'), docs: carregar('lib/cadastro/documentos-legais.ts') as unknown as typeof svc.docs,
        senha: carregar('lib/autenticacao/senha.ts') as unknown as typeof svc.senha,
    };
    registrarAuditoria = (carregar('lib/clientes/repositories/auditoria.repository.ts') as unknown as { registrarAuditoria: Fn }).registrarAuditoria;
    hashSenha = await svc.senha.criarHashSenha(SENHA);
    devId = (await admin.query<{ id: string }>("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel) VALUES ($1, 'Dev', $2, 'ADMINISTRATIVO') RETURNING id", [email('dev'), hashSenha])).rows[0].id;
    empresaId = (await admin.query<{ id: string }>("INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet Acessos', 'PROVISIONAMENTO') RETURNING id", [`acessos-${sufixo}`])).rows[0].id;
    await admin.query("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [empresaId]);
});

test.after(async () => {
    await pool?.end();
    if (admin)
        await encerrarDescartavel(admin);
});

test('20 aceites simultâneos (10 contas novas + 10 existentes) da MESMA empresa e do MESMO IP: todos entram; 0 transações abertas no scrypt', async () => {
    const novos = await Promise.all(Array.from({ length: 10 }, (_, i) => convite(`nova${i}`)));
    const existentes = await Promise.all(Array.from({ length: 10 }, async (_, i) => { await contaComSenha(`exist${i}`); return convite(`exist${i}`); }));
    duranteScrypt.length = 0;
    const inicio = Date.now();
    const r = await Promise.all([
        ...novos.map((c, i) => chamar(() => svc.convites.aceitarConvite({ token: c.token, nome: `Pessoa Nova ${i}`, senha: `senha-nova-${i}-ok`, confirmacao: `senha-nova-${i}-ok` } as never, ctx(EMPRESA_IP) as never, deps() as never))),
        ...existentes.map((c) => chamar(() => svc.convites.aceitarConvite({ token: c.token, senha: SENHA } as never, ctx(EMPRESA_IP) as never, deps() as never))),
    ]);
    assert.deepEqual(contagem(r), { OK: 20 }, JSON.stringify(contagem(r)));
    assert.equal(duranteScrypt.length, 20);
    assert.deepEqual([...new Set(duranteScrypt)], [0], `transações abertas durante o scrypt: ${JSON.stringify(contagem(duranteScrypt))}`);
    const aceitos = (await admin.query<{ n: number }>("SELECT count(*)::int AS n FROM convites_acesso c JOIN memberships m ON m.id = c.membership_id AND m.status = 'ATIVA' WHERE c.empresa_id = $1 AND c.status = 'ACEITO'", [empresaId])).rows[0].n;
    assert.equal(aceitos, 20);
    console.log(`[evidência] 20 aceites em ${Date.now() - inicio} ms (pool 10/10 s); transações abertas no scrypt: ${JSON.stringify(contagem(duranteScrypt))}`);
});

test('aceite: senha trocada DURANTE o scrypt (por outra conexão, sem esperar trava) → recusado; nada gravado', async () => {
    const usuario = await contaComSenha('troca');
    const c = await convite('troca');
    duranteScrypt.length = 0;
    // Troca real: um hash novo (outro sal), calculado antes para não pesar no scrypt medido.
    const outro = await svc.senha.criarHashSenha(SENHA);
    durante = () => semTrava('UPDATE usuarios_administrativos SET senha_hash = $2, senha_alterada_em = clock_timestamp() WHERE id = $1', [usuario, outro]);
    assert.equal(await chamar(() => svc.convites.aceitarConvite({ token: c.token, senha: SENHA } as never, ctx(EMPRESA_IP) as never, deps() as never)), '400 DADOS_INVALIDOS');
    assert.deepEqual(duranteScrypt, [0]);
    assert.equal(durante, null, 'a troca rodou no meio do scrypt');
    const estado = (await admin.query<{ status: string; vinculos: number }>('SELECT status, (SELECT count(*)::int FROM memberships WHERE usuario_id = $2) AS vinculos FROM convites_acesso WHERE id = $1', [c.id, usuario])).rows[0];
    assert.deepEqual(estado, { status: 'PENDENTE', vinculos: 0 });
    // Com a senha nova (a mesma senha, hash novo), o aceite passa.
    assert.equal(await chamar(() => svc.convites.aceitarConvite({ token: c.token, senha: SENHA } as never, ctx(EMPRESA_IP) as never, deps() as never)), 'OK');
});

test('aceite de conta nova: o e-mail ganha conta DURANTE o scrypt → conflito; convite segue pendente, identidade não duplicada', async () => {
    const c = await convite('corrida');
    durante = () => semTrava("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel) VALUES ($1, 'Corrida', $2, 'ADMINISTRATIVO')", [email('corrida'), hashSenha]);
    assert.equal(await chamar(() => svc.convites.aceitarConvite({ token: c.token, nome: 'Pessoa Corrida', senha: 'senha-corrida-ok', confirmacao: 'senha-corrida-ok' } as never, ctx(EMPRESA_IP) as never, deps() as never)), '409 CONFLITO');
    const estado = (await admin.query<{ status: string; contas: number }>('SELECT status, (SELECT count(*)::int FROM usuarios_administrativos WHERE email = $2) AS contas FROM convites_acesso WHERE id = $1', [c.id, email('corrida')])).rows[0];
    assert.deepEqual(estado, { status: 'PENDENTE', contas: 1 });
});

test('redefinir: 10 simultâneas com 0 transações no scrypt; token invalidado DURANTE o scrypt → link inválido, senha intacta', async () => {
    const contas = await Promise.all(Array.from({ length: 11 }, async (_, i) => ({ id: await contaComSenha(`rec${i}`), email: email(`rec${i}`) })));
    const tokens = await Promise.all(contas.map((c) => pedidoRecuperacao(c.id, c.email)));
    duranteScrypt.length = 0;
    const corpo = (token: string) => ({ token, novaSenha: 'senha-recuperada-2210', confirmacao: 'senha-recuperada-2210' });
    const r = await Promise.all(tokens.slice(0, 10).map((t) => chamar(() => svc.recuperacao.redefinirSenhaComToken(corpo(t) as never, ctx(EMPRESA_IP) as never, deps() as never))));
    assert.deepEqual(contagem(r), { OK: 10 });
    assert.deepEqual([...new Set(duranteScrypt)], [0], JSON.stringify(contagem(duranteScrypt)));
    const ultima = contas[10];
    const antes = (await admin.query<{ senha_hash: string }>('SELECT senha_hash FROM usuarios_administrativos WHERE id = $1', [ultima.id])).rows[0].senha_hash;
    durante = () => semTrava('UPDATE recuperacoes_senha SET invalidado_em = clock_timestamp() WHERE usuario_id = $1 AND usado_em IS NULL AND invalidado_em IS NULL', [ultima.id]);
    assert.equal(await chamar(() => svc.recuperacao.redefinirSenhaComToken(corpo(tokens[10]) as never, ctx('200.150.10.22') as never, deps() as never)), '410 LINK_INVALIDO');
    assert.equal(durante, null);
    assert.equal((await admin.query<{ senha_hash: string }>('SELECT senha_hash FROM usuarios_administrativos WHERE id = $1', [ultima.id])).rows[0].senha_hash, antes);
});

test('cadastro (pedido): 0 transações no scrypt; conta criada DURANTE o scrypt → aviso de conta existente, nenhum pedido pendente', async () => {
    duranteScrypt.length = 0;
    enviados.length = 0;
    const r = await Promise.all(Array.from({ length: 5 }, (_, i) => chamar(() => svc.cadastro.processarPedidoCadastro(pedidoCadastro(`cad${i}`) as never, ctx(`198.51.100.${i + 1}`) as never, deps() as never))));
    assert.deepEqual(contagem(r), { OK: 5 });
    assert.deepEqual([...new Set(duranteScrypt)], [0]);
    assert.equal((await admin.query<{ n: number }>("SELECT count(*)::int AS n FROM cadastros_publicos WHERE email LIKE $1 AND situacao = 'PENDENTE'", [`acessos-cad_-${sufixo}@exemplo.test`])).rows[0].n, 5);
    durante = () => semTrava("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel) VALUES ($1, 'Corrida', $2, 'ADMINISTRATIVO')", [email('cadcorrida'), hashSenha]);
    assert.equal(await chamar(() => svc.cadastro.processarPedidoCadastro(pedidoCadastro('cadcorrida') as never, ctx('198.51.100.77') as never, deps() as never)), 'OK');
    assert.equal(durante, null);
    assert.equal((await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM cadastros_publicos WHERE email = $1', [email('cadcorrida')])).rows[0].n, 0);
    assert.match(enviados.at(-1)!.assunto, /já tem conta/);
});

test('sem IP confiável: 35 links de convite e 12 redefinições/cadastros/pedidos distintos não se trancam; cada link tem a própria janela', async () => {
    const links = await Promise.all(Array.from({ length: 35 }, (_, i) => convite(`semip${i}`)));
    const consultas = await Promise.all(links.map((c) => chamar(() => svc.convites.consultarConvite({ token: c.token } as never, ctx(null) as never, deps() as never))));
    assert.deepEqual(contagem(consultas), { OK: 35 }, 'a base dá 429 a partir da 31ª');
    // O mesmo link, repetido: a janela é dele (30 / 15 min).
    const repetidas = [];
    for (let i = 0; i < 30; i++)
        repetidas.push(await chamar(() => svc.convites.consultarConvite({ token: links[0].token } as never, ctx(null) as never, deps() as never)));
    assert.deepEqual(contagem(repetidas), { OK: 29, '429 LIMITE_TENTATIVAS': 1 });
    // E os outros links seguem abertos.
    assert.equal(await chamar(() => svc.convites.consultarConvite({ token: links[1].token } as never, ctx(null) as never, deps() as never)), 'OK');
    // Redefinição: 12 contas sem IP (a base trancava na 11ª, 10 / 15 min globais).
    const contas = await Promise.all(Array.from({ length: 12 }, async (_, i) => ({ id: await contaComSenha(`semiprec${i}`), email: email(`semiprec${i}`) })));
    const tokens = await Promise.all(contas.map((c) => pedidoRecuperacao(c.id, c.email)));
    const red = await Promise.all(tokens.map((t) => chamar(() => svc.recuperacao.redefinirSenhaComToken({ token: t, novaSenha: 'senha-sem-ip-2210', confirmacao: 'senha-sem-ip-2210' } as never, ctx(null) as never, deps() as never))));
    assert.deepEqual(contagem(red), { OK: 12 });
    // Pedido de recuperação e de cadastro: 12 e-mails distintos sem IP (a base parava no 11º, 10 / h globais).
    enviados.length = 0;
    const novas = await Promise.all(Array.from({ length: 12 }, async (_, i) => { await contaComSenha(`semipped${i}`); return email(`semipped${i}`); }));
    const ped = await Promise.all(novas.map((e) => chamar(() => svc.recuperacao.processarPedidoPublico({ email: e } as never, ctx(null) as never, deps() as never))));
    assert.deepEqual(contagem(ped), { OK: 12 });
    const cad = await Promise.all(Array.from({ length: 12 }, (_, i) => contexto.run({ abertas: 0 }, () => svc.cadastro.processarPedidoCadastro(pedidoCadastro(`semipcad${i}`) as never, ctx(null) as never, deps() as never) as Promise<unknown>)));
    assert.deepEqual(contagem(cad.map((x) => JSON.stringify(x))), { [JSON.stringify({ enviado: true, tipo: 'novo' })]: 12 });
    assert.equal(enviados.filter((m) => /Redefinição de senha/.test(m.assunto)).length, 12, 'cada pedido de recuperação foi aberto e enviado');
    // Nenhuma linha da antiga chave única foi tocada.
    const antigas = ['convite', 'redefinir', 'recuperacao', 'cadastro'].map((n) => chave(n, 'ORIGEM', 'ORIGEM_NAO_VERIFICADA'));
    assert.equal((await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM limites_autenticacao WHERE chave_hash = ANY($1)', [antigas])).rows[0].n, 0);
});

test('sem IP, nos fluxos que enviam e-mail: teto global ALTO (300/h) — no teto, o pedido para sem scrypt nem envio', async () => {
    const sem = svc.limite.VALOR_SEM_ORIGEM as unknown as string;
    for (const [namespace, teto] of [['recuperacao-sem-origem', svc.recuperacao.TETO_PEDIDOS_SEM_ORIGEM], ['cadastro-sem-origem', svc.cadastro.TETO_PEDIDOS_SEM_ORIGEM]] as const) {
        assert.equal(teto, 300);
        await admin.query("INSERT INTO limites_autenticacao (chave_hash, tipo, tentativas, janela_iniciada_em) VALUES ($1, 'ORIGEM', $2, now()) ON CONFLICT (chave_hash) DO UPDATE SET tentativas = $2, janela_iniciada_em = now(), bloqueado_ate = NULL", [chave(namespace, 'ORIGEM', sem), teto]);
    }
    duranteScrypt.length = 0;
    enviados.length = 0;
    const r = await contexto.run({ abertas: 0 }, () => svc.cadastro.processarPedidoCadastro(pedidoCadastro('teto') as never, ctx(null) as never, deps() as never) as Promise<unknown>);
    assert.deepEqual(r, { enviado: false, motivo: 'LIMITE' });
    const conta = await contaComSenha('tetorec');
    assert.equal(await chamar(() => svc.recuperacao.processarPedidoPublico({ email: email('tetorec') } as never, ctx(null) as never, deps() as never)), 'OK');
    assert.deepEqual(duranteScrypt, []);
    assert.equal(enviados.length, 0);
    assert.equal((await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM recuperacoes_senha WHERE usuario_id = $1', [conta])).rows[0].n, 0);
    // Com IP, o mesmo pedido segue pela regra do IP.
    assert.deepEqual(await contexto.run({ abertas: 0 }, () => svc.cadastro.processarPedidoCadastro(pedidoCadastro('tetoip') as never, ctx('198.51.100.200') as never, deps() as never) as Promise<unknown>), { enviado: true, tipo: 'novo' });
});

test('com IP: o limite por IP continua (31ª consulta de convite do mesmo IP → 429) e IPv6 conta pelo /64', async () => {
    const c = await convite('comip');
    const ip6 = (fim: string) => `2804:14c:abcd:1234::${fim}`;
    const r: string[] = [];
    for (let i = 0; i < 31; i++)
        r.push(await chamar(() => svc.convites.consultarConvite({ token: c.token } as never, ctx(ip6((i + 1).toString(16))) as never, deps() as never)));
    assert.deepEqual(contagem(r), { OK: 30, '429 LIMITE_TENTATIVAS': 1 });
    // Os 31 endereços do mesmo /64 caem numa linha só: 30 contadas e bloqueada (a recusa não incrementa).
    const linha = (await admin.query<{ tentativas: number; bloqueado: boolean }>('SELECT tentativas, bloqueado_ate > clock_timestamp() AS bloqueado FROM limites_autenticacao WHERE chave_hash = $1', [chave('convite', 'ORIGEM', chaveDaOrigem(ip6('1')))])).rows[0];
    assert.deepEqual(linha, { tentativas: 30, bloqueado: true });
    assert.equal(await chamar(() => svc.convites.consultarConvite({ token: c.token } as never, ctx('200.150.10.21') as never, deps() as never)), 'OK', 'outro IP não é afetado');
});
