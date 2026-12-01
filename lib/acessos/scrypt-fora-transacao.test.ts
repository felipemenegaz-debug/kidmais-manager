import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo, executorFalso } from './teste-carregador.ts';

/**
 * Convite (aceite), recuperação (redefinir) e cadastro (pedido) no desenho do login (docs/ACESSOS_SCRYPT_FORA_TX_20261022.md):
 * o scrypt roda com ZERO transações abertas, entre uma prévia curta e a gravação, que revalida o que pode ter mudado
 * durante o hash; sem IP confiável, nunca a chave única ORIGEM_NAO_VERIFICADA. Banco sempre dublado.
 */
type Mod = Record<string, (...args: never[]) => Promise<never>>;
type Chamada = { tipo: string; valor: string; regra: { namespace?: string; janelaSegundos: number; limite: number } };
const semBanco = { db: () => { throw new Error('sem banco'); }, withTransaction: () => { throw new Error('sem banco'); } };
const chamadas: Chamada[] = [];
let limiteOk = true;
const dubles = {
    'db/postgres': semBanco,
    'autenticacao/service': {
        consumirLimite: async (_tx: unknown, tipo: string, valor: string, regra: Chamada['regra']) => { chamadas.push({ tipo, valor, regra }); return limiteOk; },
        prazoDoLimite: async () => 120,
        revogarSessoesDoUsuario: async () => 2,
        criarSessaoAdministrativa: async () => ({ id: 's1', token: 't', csrf: 'c', expires: new Date() }),
    },
    'autenticacao/usuarios': {
        marcarAtor: async () => undefined, concederPerfilFesta: async () => ({}), inserirIdentidadeNeutra: async () => 'usuario-novo',
    },
    'assinatura/limites-usuarios': { exigirVaga: async () => undefined },
};
const cache = new Map<string, Record<string, unknown>>();
const limite = carregarModulo('lib/acessos/limite-origem.ts', dubles, cache) as unknown as { consumirOrigem: (tx: unknown, ip: string | null, regra: Chamada['regra'], semOrigem: unknown) => Promise<{ aguardar: number | null } | null>; VALOR_SEM_ORIGEM: string };
const convites = carregarModulo('lib/acessos/convites.ts', dubles, cache) as Mod;
const recuperacao = carregarModulo('lib/acessos/recuperacao.ts', dubles, cache) as Mod;
const cadastro = carregarModulo('lib/cadastro/publico.ts', dubles, cache) as Mod;
const ctx = { requestId: '00000000-0000-4000-8000-0000000000bb', ip: null as string | null, userAgent: 'teste' };
const TOKEN = 'T'.repeat(43);

/** withTransaction dublado que conta transações abertas; o scrypt dublado registra quantas havia ao rodar. */
function instrumentar(tx: ReturnType<typeof executorFalso>) {
    let abertas = 0;
    const duranteScrypt: number[] = [];
    let commits = 0;
    const comRowCount = { ...tx, query: async (sql: string, params: unknown[] = []) => { const r = await tx.query(sql, params); return { ...r, rowCount: r.rows.length }; } };
    return {
        duranteScrypt, commits: () => commits,
        withTransaction: async (w: (t: typeof comRowCount) => Promise<unknown>) => {
            abertas++;
            try { const r = await w(comRowCount); commits++; return r; } finally { abertas--; }
        },
        scrypt: <T>(valor: T) => async () => { duranteScrypt.push(abertas); return valor; },
    };
}
async function codigo(p: Promise<unknown>) {
    try { await p; return 'OK'; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; }
}

// ---------------------------------------------------------------- limite de origem

test('origem: com IP conta por IP (IPv6 por /64); sem IP, por link ou por teto global alto — nunca ORIGEM_NAO_VERIFICADA', async () => {
    chamadas.length = 0;
    const regra = { namespace: 'convite', janelaSegundos: 900, limite: 30 };
    assert.equal(await limite.consumirOrigem({}, '177.10.20.30', regra, { porIdentificador: 'h' }), null);
    await limite.consumirOrigem({}, '2804:14c:abcd:1234:aaaa:bbbb:cccc:dddd', regra, { porIdentificador: 'h' });
    await limite.consumirOrigem({}, null, regra, { porIdentificador: 'hash-do-link' });
    await limite.consumirOrigem({}, null, { namespace: 'recuperacao', janelaSegundos: 3600, limite: 10 }, { tetoGlobal: 300 });
    assert.deepEqual(chamadas, [
        { tipo: 'ORIGEM', valor: '177.10.20.30', regra },
        { tipo: 'ORIGEM', valor: '2804:14c:abcd:1234::/64', regra },
        { tipo: 'IDENTIFICADOR', valor: 'hash-do-link', regra: { namespace: 'convite-sem-origem', janelaSegundos: 900, limite: 30 } },
        { tipo: 'ORIGEM', valor: limite.VALOR_SEM_ORIGEM, regra: { namespace: 'recuperacao-sem-origem', janelaSegundos: 3600, limite: 300 } },
    ]);
    limiteOk = false;
    assert.deepEqual(await limite.consumirOrigem({}, null, regra, { porIdentificador: 'h' }), { aguardar: 120 });
    limiteOk = true;
    for (const f of ['lib/acessos/convites.ts', 'lib/acessos/recuperacao.ts', 'lib/cadastro/publico.ts'])
        assert.doesNotMatch(readFileSync(f, 'utf8'), /ORIGEM_NAO_VERIFICADA/, f);
});

// ---------------------------------------------------------------- convite

type Conta = { id: string; senha_hash: string; ativo: boolean } | null;
function cenarioConvite(conta: Conta, contaNaGravacao: Conta = conta) {
    const convite = { id: 'c1', empresa_id: 'e1', email: 'pessoa@exemplo.test', status: 'PENDENTE', expirado: false, papel: 'ADMINISTRATIVO', criado_por: 'dev' };
    const tx = executorFalso([
        [/FROM usuarios_administrativos WHERE email = \$1 FOR UPDATE/, () => (contaNaGravacao ? [contaNaGravacao] : [])],
        [/SELECT id, senha_hash, ativo FROM usuarios_administrativos/, () => (conta ? [conta] : [])],
        [/FROM convites_acesso c WHERE c.token_hash/, () => [convite]],
        [/SELECT nome, status FROM empresas/, () => [{ nome: 'Empresa Sintética', status: 'ATIVA' }]],
        [/INSERT INTO memberships/, () => [{ id: 'm1' }]],
        [/UPDATE convites_acesso SET status = 'ACEITO'/, () => [{ id: 'c1' }]],
    ]);
    const i = instrumentar(tx);
    const deps = { withTransaction: i.withTransaction, registrarAuditoria: async () => undefined, conferirSenha: i.scrypt(true), criarHashSenha: i.scrypt('hash-novo'), enviarEmail: async () => undefined, gerarToken: () => 'x' };
    return { tx, i, deps };
}
const CONTA = { id: 'u1', senha_hash: 'hash-atual', ativo: true };

test('aceite de convite (conta existente e conta nova): scrypt com 0 transações abertas, entre a prévia e a gravação', async () => {
    for (const [conta, corpo] of [[CONTA, { token: TOKEN, senha: 'senha-atual-1' }], [null, { token: TOKEN, nome: 'Pessoa Nova', senha: 'nova-senha-1', confirmacao: 'nova-senha-1' }]] as const) {
        const { tx, i, deps } = cenarioConvite(conta);
        const r = await convites.aceitarConvite(corpo as never, ctx as never, deps as never) as unknown as { aceito: boolean; contaNova: boolean };
        assert.deepEqual([r.aceito, r.contaNova], [true, conta === null]);
        assert.deepEqual(i.duranteScrypt, [0]);
        assert.equal(i.commits(), 2, 'prévia + gravação');
        // As travas de usuário, empresa e convite só existem na gravação, depois do scrypt.
        const locks = tx.executados.filter((q) => /FOR UPDATE/.test(q.sql)).map((q) => q.sql.match(/FROM (\w+)/)![1]);
        assert.deepEqual(locks, ['usuarios_administrativos', 'empresas', 'convites_acesso', 'memberships']);
    }
});

test('aceite: senha trocada, conta desativada ou criada DURANTE o scrypt não vale; nada é gravado', async () => {
    for (const [conta, naGravacao, esperado] of [
        [CONTA, { ...CONTA, senha_hash: 'hash-trocado' }, 'DADOS_INVALIDOS'],
        [CONTA, { ...CONTA, ativo: false }, 'DADOS_INVALIDOS'],
        [CONTA, null, 'DADOS_INVALIDOS'],
        [null, { id: 'u9', senha_hash: 'outro', ativo: true }, 'CONFLITO'],
    ] as const) {
        const { tx, i, deps } = cenarioConvite(conta, naGravacao);
        const corpo = conta ? { token: TOKEN, senha: 'senha-atual-1' } : { token: TOKEN, nome: 'Pessoa Nova', senha: 'nova-senha-1', confirmacao: 'nova-senha-1' };
        assert.equal(await codigo(convites.aceitarConvite(corpo as never, ctx as never, deps as never)), esperado);
        assert.deepEqual(i.duranteScrypt, [0]);
        assert.ok(!tx.executados.some((q) => /INSERT INTO memberships|SET status = 'ACEITO'/.test(q.sql)));
    }
});

test('aceite e consulta sem IP: limite pelo próprio link; acima dele nem lê o convite nem calcula scrypt', async () => {
    chamadas.length = 0;
    const { tx, i, deps } = cenarioConvite(CONTA);
    limiteOk = false;
    assert.equal(await codigo(convites.aceitarConvite({ token: TOKEN, senha: 'x' } as never, ctx as never, deps as never)), 'LIMITE_TENTATIVAS');
    assert.equal(await codigo(convites.consultarConvite({ token: TOKEN } as never, ctx as never, deps as never)), 'LIMITE_TENTATIVAS');
    limiteOk = true;
    assert.deepEqual(i.duranteScrypt, []);
    assert.ok(!tx.executados.some((q) => /convites_acesso/.test(q.sql)));
    assert.deepEqual(chamadas.map((c) => [c.tipo, c.regra.namespace]), [['IDENTIFICADOR', 'convite-sem-origem'], ['IDENTIFICADOR', 'convite-sem-origem']]);
    assert.equal(chamadas[0].valor, chamadas[1].valor, 'mesmo link, mesma janela');
});

// ---------------------------------------------------------------- recuperação

function cenarioRedefinir(abertoNaGravacao: boolean) {
    let leituras = 0;
    const tx = executorFalso([[/FROM recuperacoes_senha r JOIN usuarios_administrativos/, () => (++leituras === 1 || abertoNaGravacao ? [{ id: 'p1', usuario_id: 'u1', origem: 'PUBLICA' }] : [])]]);
    const i = instrumentar(tx);
    return { tx, i, deps: { withTransaction: i.withTransaction, criarHashSenha: i.scrypt('hash-novo'), registrarAuditoria: async () => undefined, enviarEmail: async () => undefined, gerarToken: () => 'x' } };
}
const corpoRedefinir = { token: TOKEN, novaSenha: 'nova-senha-1', confirmacao: 'nova-senha-1' };

test('redefinir: scrypt com 0 transações abertas; token usado durante o scrypt → link inválido sem trocar a senha', async () => {
    const ok = cenarioRedefinir(true);
    assert.deepEqual(await recuperacao.redefinirSenhaComToken(corpoRedefinir as never, ctx as never, ok.deps as never), { redefinida: true, sessoesEncerradas: 2 });
    assert.deepEqual(ok.i.duranteScrypt, [0]);
    const travas = ok.tx.executados.filter((q) => /FOR UPDATE/.test(q.sql));
    assert.equal(travas.length, 1);
    assert.ok(ok.tx.executados.indexOf(travas[0]) > ok.tx.executados.findIndex((q) => /recuperacoes_senha r/.test(q.sql)), 'a trava vem só na gravação');
    const usado = cenarioRedefinir(false);
    assert.equal(await codigo(recuperacao.redefinirSenhaComToken(corpoRedefinir as never, ctx as never, usado.deps as never)), 'LINK_INVALIDO');
    assert.deepEqual(usado.i.duranteScrypt, [0]);
    assert.ok(!usado.tx.executados.some((q) => /UPDATE usuarios_administrativos/.test(q.sql)));
});

test('recuperação sem IP: redefinir conta pelo link; pedido usa teto global alto (300/h) + limite por e-mail', async () => {
    chamadas.length = 0;
    await recuperacao.redefinirSenhaComToken(corpoRedefinir as never, ctx as never, cenarioRedefinir(true).deps as never);
    const pedido = instrumentar(executorFalso([]));
    await recuperacao.processarPedidoPublico({ email: 'pessoa@exemplo.test' } as never, ctx as never, { withTransaction: pedido.withTransaction, registrarAuditoria: async () => undefined } as never);
    assert.deepEqual(chamadas.map((c) => [c.tipo, c.regra.namespace, c.regra.limite]), [
        ['IDENTIFICADOR', 'redefinir-sem-origem', 10], ['ORIGEM', 'recuperacao-sem-origem', 300], ['IDENTIFICADOR', 'recuperacao', 3],
    ]);
    assert.equal(chamadas[1].valor, limite.VALOR_SEM_ORIGEM);
});

// ---------------------------------------------------------------- cadastro

function cenarioCadastro(contaNaGravacao: boolean) {
    let leituras = 0;
    const tx = executorFalso([
        [/FROM usuarios_administrativos WHERE lower\(btrim\(email\)\)/, () => (++leituras > 1 && contaNaGravacao ? [{ id: 'u9' }] : [])],
        [/INSERT INTO cadastros_publicos/, () => [{ id: 'cp1' }]],
    ]);
    const i = instrumentar(tx);
    const enviados: string[] = [];
    return { tx, i, enviados, deps: { withTransaction: i.withTransaction, registrarAuditoria: async () => undefined, criarHashSenha: i.scrypt('hash-novo'), enviarEmail: async (m: { assunto: string }) => { enviados.push(m.assunto); }, gerarToken: () => TOKEN } };
}

test('cadastro (pedido): scrypt com 0 transações abertas; conta criada durante o scrypt vira aviso de conta existente', async () => {
    const pedido = cadastro.validarPedidoCadastro as unknown as (raw: unknown) => unknown;
    const docs = carregarModulo('lib/cadastro/documentos-legais.ts', {}, cache) as unknown as { versaoVigente: (d: string) => { versao: string } };
    const corpo = pedido({ nome: 'Ana Responsável', email: 'ana@exemplo.test', senha: 'senha-forte-1', confirmacao: 'senha-forte-1', aceiteTermos: true, aceitePrivacidade: true,
        termosVersao: docs.versaoVigente('TERMOS_USO').versao, privacidadeVersao: docs.versaoVigente('PRIVACIDADE').versao });
    const novo = cenarioCadastro(false);
    assert.deepEqual(await cadastro.processarPedidoCadastro(corpo as never, ctx as never, novo.deps as never), { enviado: true, tipo: 'novo' });
    assert.deepEqual(novo.i.duranteScrypt, [0]);
    assert.ok(novo.tx.executados.some((q) => /INSERT INTO cadastros_publicos/.test(q.sql) && q.params[2] === 'hash-novo'));
    const corrida = cenarioCadastro(true);
    assert.deepEqual(await cadastro.processarPedidoCadastro(corpo as never, ctx as never, corrida.deps as never), { enviado: true, tipo: 'conta' });
    assert.ok(!corrida.tx.executados.some((q) => /cadastros_publicos/.test(q.sql)));
    assert.match(corrida.enviados[0], /já tem conta/);
    // Acima do limite: nem consulta a conta nem calcula hash; sem IP, o teto é global e alto.
    chamadas.length = 0;
    limiteOk = false;
    const limitado = cenarioCadastro(false);
    assert.deepEqual(await cadastro.processarPedidoCadastro(corpo as never, ctx as never, limitado.deps as never), { enviado: false, motivo: 'LIMITE' });
    limiteOk = true;
    assert.deepEqual(limitado.i.duranteScrypt, []);
    assert.deepEqual(chamadas.map((c) => [c.tipo, c.valor, c.regra.namespace, c.regra.limite]), [['ORIGEM', limite.VALOR_SEM_ORIGEM, 'cadastro-sem-origem', 300]]);
});

test('cadastro (confirmação) sem IP: limite pelo próprio link', async () => {
    chamadas.length = 0;
    const i = instrumentar(executorFalso([]));
    assert.equal(await codigo(cadastro.confirmarCadastro({ token: TOKEN } as never, ctx as never, { withTransaction: i.withTransaction } as never)), 'LINK_INVALIDO');
    assert.deepEqual(chamadas.map((c) => [c.tipo, c.regra.namespace, c.regra.limite]), [['IDENTIFICADOR', 'cadastro-confirmar-sem-origem', 30]]);
});
