import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import type { Client as ClientPg } from 'pg';
import { carregarModulo } from './teste-carregador.ts';
import { versaoVigente } from '../cadastro/documentos-legais.ts';

/**
 * Aceite dos textos legais no convite da Gestão (149, F1 e F2) no PostgreSQL DESCARTÁVEL (modelo "149" da receita).
 * Só roda com o opt-in do cluster sintético. Nenhum e-mail real: o envio é dublado e capturado.
 *
 * Migration: postcheck com a 149; precheck e up repetido recusam; down sem linhas CONVITE_GESTAO volta o CHECK da 069
 * (precheck passa, CONVITE_GESTAO é recusado com 23514 e o convite não pede a caixa); up de novo e postcheck passam;
 * com linha CONVITE_GESTAO o down recusa sem alterar nada.
 * Fluxo: provisionamento pelo Painel → consulta do convite traz razão social, CNPJ e versões → aceite sem caixa (400)
 * e com versão velha (409) não gravam nada → aceite com caixa grava os dois documentos com a versão e o hash vigentes
 * NA MESMA transação do vínculo, audita a declaração e manda o comprovante → segundo representante e Equipe não pedem
 * → empresa sem razão social/documento fica bloqueada → a ficha do Painel mostra o aceite (ou "sem aceite").
 * Astra r1: razão social alterada depois da consulta (selo) recusa com 409; falha da auditoria DEPOIS dos dois INSERTs
 * desfaz aceite, conta, vínculo e convite; dois representantes aceitando ao mesmo tempo, em conexões independentes,
 * gravam um único par de aceites; comprovante que falhou fica pendente na ficha e o reenvio pelo Painel fecha.
 */
const req = createRequire(import.meta.url);
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${'x'.repeat(24)}`;
process.env.EMAIL_PROVIDER = 'desativado';
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === 'kidmais_pacotes_v1_descartavel';

const UP = readFileSync('database/migrations/20261203_149_aceite_convite_gestao.sql', 'utf8');
const DOWN = readFileSync('database/rollback/20261203_149_aceite_convite_gestao_down.sql', 'utf8');
const PRE = readFileSync('database/checks/20261203_149_precheck.sql', 'utf8');
const POS = readFileSync('database/checks/20261203_149_postcheck.sql', 'utf8');
const TERMOS = versaoVigente('TERMOS_USO');
const PRIVACIDADE = versaoVigente('PRIVACIDADE');

type Fn = (...args: never[]) => Promise<never>;
type Mod = Record<string, Fn>;
let client: Client;
const cache = new Map<string, Record<string, unknown>>();
const carregar = (f: string) => carregarModulo(f, { 'db/postgres': { db: () => client, withTransaction } }, cache) as Mod;

async function withTransaction<T>(work: (tx: Client) => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try {
        const r = await work(client);
        await client.query('COMMIT');
        return r;
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
}

const sufixo = randomBytes(3).toString('hex');
const email = (nome: string) => `p149-${nome}-${sufixo}@exemplo.test`;
const ctx = () => ({ requestId: randomUUID(), ip: null, userAgent: 'teste-149' });
const enviados: Array<{ para: string; assunto: string; texto: string; idempotencia?: string }> = [];
let emailFalha = false;
const enviarEmail = async (m: { para: string; assunto: string; texto: string }) => {
    if (emailFalha && /^Comprovante/.test(m.assunto)) throw Object.assign(new Error('Provedor sintético fora do ar.'), { code: 'EMAIL_FALHOU', httpStatus: 502 });
    enviados.push(m);
    return { provedor: 'arquivo' as const, idExterno: null };
};
const tokenDe = (para: string) => {
    const m = [...enviados].reverse().find((e) => e.para === para && /^Convite/.test(e.assunto));
    const t = m?.texto.match(/#t=([A-Za-z0-9_-]{43})/)?.[1];
    assert.ok(t, `token enviado para ${para}`);
    return t!;
};

let svc: { auth: Mod; senha: { criarHashSenha: Fn; conferirSenha: Fn }; empresas: Mod; vinculos: Mod; convites: Mod };
const deps = (wt: typeof withTransaction = withTransaction) => ({
    withTransaction: wt, enviarEmail, gerarToken: () => randomBytes(32).toString('base64url'),
    registrarAuditoria: (carregar('lib/clientes/repositories/auditoria.repository.ts') as unknown as { registrarAuditoria: Fn }).registrarAuditoria,
    criarHashSenha: svc.senha.criarHashSenha, conferirSenha: svc.senha.conferirSenha,
});
const ids: Record<string, string> = {};
const contar = async (sql: string, params: unknown[] = []) => (await client.query<{ n: number }>(sql, params)).rows[0].n;
const aceitesDe = (empresaId: string) => client.query<{ documento: string; versao: string; hash_conteudo: string; origem: string; usuario_id: string; user_agent: string }>(
    'SELECT documento, versao, hash_conteudo, origem, usuario_id::text, user_agent FROM aceites_documentos_legais WHERE empresa_id = $1 ORDER BY documento DESC', [empresaId]);
async function codigoErro(p: Promise<unknown>) {
    try { await p; return 'OK'; }
    catch (error) { return `${(error as { httpStatus?: number }).httpStatus ?? ''} ${(error as { code?: string }).code ?? (error as Error).message}`.trim(); }
}
async function sessaoDev() {
    const nova = await withTransaction((tx) => (svc.auth.criarSessaoAdministrativa as unknown as (tx: Client, u: string, ip: null, ua: null) => Promise<{ token: string }>)(tx, ids.dev, null, null));
    return (svc.auth.consultarSessao as unknown as (t: string) => Promise<Record<string, string>>)(nova.token);
}
const consultar = (token: string) => svc.convites.consultarConvite({ token } as never, ctx() as never, { withTransaction } as never) as unknown as Promise<{ situacao: string; aceiteEmpresa?: Record<string, unknown> }>;
const constraintOrigem = async () => (await client.query<{ d: string }>(
    "SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'public.aceites_documentos_legais'::regclass AND conname = 'aceites_origem_check'")).rows.map((r) => r.d);

test.before(async () => {
    if (!opt()) return;
    client = await conectarDescartavel();
    try { await client.query(POS); }
    catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`PG descartável sem a 149 exata: recrie o modelo 149 antes de rodar esta suíte. ${(e as Error).message}`);
    }
    svc = {
        auth: carregar('lib/autenticacao/service.ts'),
        senha: carregar('lib/autenticacao/senha.ts') as unknown as { criarHashSenha: Fn; conferirSenha: Fn },
        empresas: carregar('lib/desenvolvedor/empresas.ts'),
        vinculos: carregar('lib/desenvolvedor/vinculos.ts'),
        convites: carregar('lib/acessos/convites.ts'),
    };
});
test.after(async () => { if (client) await encerrarDescartavel(client); });

test('149: ciclo — postcheck; precheck e up repetido recusam; down → precheck → up → postcheck', { skip: !opt(), timeout: 300_000 }, async () => {
    const COM = "CHECK ((origem = ANY (ARRAY['CADASTRO'::text, 'NOVA_EMPRESA'::text, 'CONVITE_GESTAO'::text])))";
    const SEM = "CHECK ((origem = ANY (ARRAY['CADASTRO'::text, 'NOVA_EMPRESA'::text])))";
    assert.deepEqual(await constraintOrigem(), [COM]);
    await assert.rejects(client.query(PRE), /149/, 'precheck com a 149 instalada');
    await client.query('ROLLBACK');
    await assert.rejects(client.query(UP), /149: já aplicada/, 'up repetido');
    await client.query('ROLLBACK');
    assert.deepEqual(await constraintOrigem(), [COM], 'nada mudou');
    assert.equal(await contar("SELECT count(*)::int AS n FROM aceites_documentos_legais WHERE origem = 'CONVITE_GESTAO'"), 0);
    await client.query(DOWN);
    assert.deepEqual(await constraintOrigem(), [SEM], 'o CHECK volta ao da 069');
    await client.query(PRE);
    await assert.rejects(client.query(POS), /149/, 'postcheck sem a 149');
    await client.query('ROLLBACK');
    await assert.rejects(client.query(DOWN), /149 down: a 149 não está aplicada/, 'down repetido');
    await client.query('ROLLBACK');
    await client.query(UP);
    await client.query(POS);
    assert.deepEqual(await constraintOrigem(), [COM]);
    const gatilhos = (await client.query<{ t: string }>("SELECT tgname AS t FROM pg_trigger WHERE tgrelid = 'public.aceites_documentos_legais'::regclass AND NOT tgisinternal")).rows.map((r) => r.t);
    assert.deepEqual(gatilhos, ['aceites_069_somente_insercao_trg']);
});

test('fixtures: dev com concessão; contratante A (razão social e CNPJ) e B (sem razão social) provisionados pelo Painel', { skip: !opt(), timeout: 300_000 }, async () => {
    ids.dev = (await client.query<{ id: string }>('INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel) VALUES ($1, $2, $3, $4) RETURNING id',
        [email('dev'), 'Dev 149', await svc.senha.criarHashSenha('senha-do-dev-149' as never), 'ADMINISTRATIVO'])).rows[0].id;
    const cli = req('../../scripts/admin-provision.cjs') as { alterarDesenvolvedor: (c: Client, i: Record<string, string>) => Promise<unknown> };
    await cli.alterarDesenvolvedor(client, { operacao: 'conceder', email: email('dev'), operador: 'Teste 149', motivo: 'Desenvolvedor sintético' });
    const dev = await sessaoDev();
    const provisionar = async (chave: string, extra: Record<string, unknown>) => {
        const r = await svc.empresas.provisionarContratante(dev as never, { nome: `Buffet ${chave} 149`, codigo: `p149-${chave}-${sufixo}`, responsavelNome: `Rep ${chave}`,
            email: email(`rep-${chave}`), confirmar: true, ...extra } as never, ctx() as never, deps() as never) as unknown as { empresaId: string };
        ids[chave] = r.empresaId;
    };
    await provisionar('a', { nomeEmpresarial: 'Buffet A Sintético Ltda', documentoFiscal: '11222333000181' });
    await provisionar('b', { documentoFiscal: '11444777000161' });
    assert.equal(await contar("SELECT count(*)::int AS n FROM convites_acesso WHERE empresa_id = ANY($1::uuid[]) AND papel = 'REPRESENTANTE_AUTORIZADO' AND status = 'PENDENTE'", [[ids.a, ids.b]]), 2);
});

test('sem a 149 o convite não pede a caixa e CONVITE_GESTAO é recusado pelo CHECK; com a 149, a consulta traz razão social, CNPJ e versões', { skip: !opt(), timeout: 300_000 }, async () => {
    const token = tokenDe(email('rep-a'));
    await client.query(DOWN);
    try {
        const sem = await consultar(token);
        assert.equal(sem.situacao, 'PENDENTE');
        assert.equal(sem.aceiteEmpresa, undefined);
        await client.query('BEGIN');
        await assert.rejects(client.query(`INSERT INTO aceites_documentos_legais (usuario_id, empresa_id, documento, versao, hash_conteudo, origem)
            VALUES ($1, $2, 'TERMOS_USO', $3, $4, 'CONVITE_GESTAO')`, [ids.dev, ids.a, TERMOS.versao, TERMOS.hash]), (e) => (e as { code?: string }).code === '23514');
        await client.query('ROLLBACK');
    }
    finally { await client.query(UP); }
    await client.query(POS);
    const com = await consultar(token);
    const { selo, ...resto } = com.aceiteEmpresa as { selo: string } & Record<string, unknown>;
    assert.match(selo, /^[A-Za-z0-9_-]{43}$/, 'selo opaco (SHA-256 em base64url)');
    assert.ok(!selo.includes('11222333000181'));
    assert.deepEqual(resto, {
        razaoSocial: 'Buffet A Sintético Ltda', documento: { rotulo: 'CNPJ', texto: '11.222.333/0001-81' }, bloqueio: null,
        termos: { versao: TERMOS.versao }, privacidade: { versao: PRIVACIDADE.versao },
    });
    const b = await consultar(tokenDe(email('rep-b')));
    assert.ok(b.aceiteEmpresa?.bloqueio, 'B sem razão social fica bloqueada');
});

test('aceite do primeiro representante: sem caixa (400) e versão velha (409) não gravam; com caixa grava os dois na mesma transação, audita e manda comprovante', { skip: !opt(), timeout: 300_000 }, async () => {
    const token = tokenDe(email('rep-a'));
    const corpo = { token, nome: 'Rep A Sintético', senha: 'senha-rep-a-149', confirmacao: 'senha-rep-a-149' };
    const selo0 = String((await consultar(token)).aceiteEmpresa?.selo);
    // Sem caixa nem selo (tela aberta antes da exigência): 409 de conflito pedindo recarga, não 400 (Astra r3).
    assert.equal(await codigoErro(svc.convites.aceitarConvite(corpo as never, ctx() as never, deps() as never)), '409 CONFLITO');
    assert.equal(await codigoErro(svc.convites.aceitarConvite({ ...corpo, seloAceite: selo0, aceiteEmpresa: false } as never, ctx() as never, deps() as never)), '400 DADOS_INVALIDOS');
    assert.equal(await codigoErro(svc.convites.aceitarConvite({ ...corpo, seloAceite: selo0, aceiteEmpresa: true, termosVersao: 'velha', privacidadeVersao: PRIVACIDADE.versao } as never, ctx() as never, deps() as never)), '409 DADOS_INVALIDOS');
    assert.equal((await aceitesDe(ids.a)).rows.length, 0);
    assert.equal(await contar("SELECT count(*)::int AS n FROM memberships WHERE empresa_id = $1", [ids.a]), 0);
    assert.equal((await consultar(token)).situacao, 'PENDENTE', 'o convite continua válido');

    // Selo: a razão social muda depois que a tela foi aberta → 409 e nada gravado; de volta ao original, o selo antigo vale.
    const selo = String((await consultar(token)).aceiteEmpresa?.selo);
    const marcado = { ...corpo, aceiteEmpresa: true, termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao, seloAceite: selo };
    await client.query("UPDATE plataforma_empresas_cadastro SET nome_empresarial = 'Outra Razão Sintética Ltda' WHERE empresa_id = $1", [ids.a]);
    assert.equal(await codigoErro(svc.convites.aceitarConvite(marcado as never, ctx() as never, deps() as never)), '409 DADOS_INVALIDOS');
    assert.notEqual((await consultar(token)).aceiteEmpresa?.selo, selo, 'a tela recebe um selo novo');
    await client.query("UPDATE plataforma_empresas_cadastro SET nome_empresarial = 'Buffet A Sintético Ltda' WHERE empresa_id = $1", [ids.a]);
    // O nome exibido da empresa também entra no selo (Astra r3): trocado entre a tela e o envio → 409, nada gravado.
    const nomeA = (await client.query<{ nome: string }>('SELECT nome FROM empresas WHERE id = $1', [ids.a])).rows[0].nome;
    await client.query("UPDATE empresas SET nome = 'Nome Trocado A 149' WHERE id = $1", [ids.a]);
    assert.equal(await codigoErro(svc.convites.aceitarConvite(marcado as never, ctx() as never, deps() as never)), '409 DADOS_INVALIDOS');
    await client.query('UPDATE empresas SET nome = $2 WHERE id = $1', [ids.a, nomeA]);
    assert.equal((await aceitesDe(ids.a)).rows.length, 0);

    // Falha DEPOIS dos dois INSERTs (na auditoria da pendência do comprovante): tudo desfeito.
    const reg = deps().registrarAuditoria;
    const quebrada = { ...deps(), registrarAuditoria: (async (input: { acao: string }, tx: unknown) => {
        if (input.acao === 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE') {
            const n = await contar('SELECT count(*)::int AS n FROM aceites_documentos_legais WHERE empresa_id = $1', [ids.a]);
            assert.equal(n, 2, 'os dois aceites já estavam gravados na transação');
            throw new Error('auditoria sintética fora do ar');
        }
        return (reg as unknown as (i: unknown, t: unknown) => Promise<unknown>)(input, tx);
    }) as unknown as Fn };
    assert.match(await codigoErro(svc.convites.aceitarConvite(marcado as never, ctx() as never, quebrada as never)), /auditoria sintética fora do ar/);
    assert.equal((await aceitesDe(ids.a)).rows.length, 0, 'sem aceite');
    assert.equal(await contar('SELECT count(*)::int AS n FROM memberships WHERE empresa_id = $1', [ids.a]), 0, 'sem vínculo novo');
    assert.equal(await contar('SELECT count(*)::int AS n FROM usuarios_administrativos WHERE email = $1', [email('rep-a')]), 0, 'sem conta nova');
    assert.equal((await consultar(token)).situacao, 'PENDENTE', 'convite não concluído');
    assert.equal(await contar("SELECT count(*)::int AS n FROM auditoria WHERE acao = 'CONVITE_ACEITO' AND dados_depois->>'empresaId' = $1", [ids.a]), 0);
    assert.equal(enviados.filter((e) => e.para === email('rep-a') && /^Comprovante/.test(e.assunto)).length, 0);

    const r = await svc.convites.aceitarConvite(marcado as never, ctx() as never, deps() as never) as unknown as
        { aceito: boolean; contaNova: boolean; aceiteEmpresa: { registrado: boolean; comprovante: { enviado: boolean } } };
    assert.deepEqual([r.aceito, r.contaNova, r.aceiteEmpresa.registrado, r.aceiteEmpresa.comprovante.enviado], [true, true, true, true]);
    const rep = (await client.query<{ id: string; xmin: string }>('SELECT u.id, m.xmin::text FROM usuarios_administrativos u JOIN memberships m ON m.usuario_id = u.id WHERE u.email = $1 AND m.status = \'ATIVA\'', [email('rep-a')])).rows[0];
    ids.repA = rep.id;
    const aceites = (await aceitesDe(ids.a)).rows;
    assert.deepEqual(aceites.map((l) => [l.documento, l.versao, l.hash_conteudo, l.origem, l.usuario_id, l.user_agent]), [
        ['TERMOS_USO', TERMOS.versao, TERMOS.hash, 'CONVITE_GESTAO', ids.repA, 'teste-149'],
        ['PRIVACIDADE', PRIVACIDADE.versao, PRIVACIDADE.hash, 'CONVITE_GESTAO', ids.repA, 'teste-149'],
    ]);
    // Mesma transação do vínculo: os dois aceites têm o mesmo xmin da membership criada no aceite.
    const xmins = (await client.query<{ x: string }>('SELECT DISTINCT xmin::text AS x FROM aceites_documentos_legais WHERE empresa_id = $1', [ids.a])).rows.map((l) => l.x);
    assert.deepEqual(xmins, [rep.xmin]);
    const aud = (await client.query<{ d: { aceiteEmpresa: Record<string, unknown> } }>(
        "SELECT dados_depois AS d FROM auditoria WHERE acao = 'CONVITE_ACEITO' AND dados_depois->>'empresaId' = $1", [ids.a])).rows[0].d.aceiteEmpresa;
    assert.equal(aud.origem, 'CONVITE_GESTAO');
    assert.equal(aud.razaoSocial, 'Buffet A Sintético Ltda');
    assert.equal(aud.documento, 'CNPJ 11.222.333/0001-81');
    assert.deepEqual(aud.termos, { versao: TERMOS.versao, hash: TERMOS.hash });
    const comprovante = enviados.filter((e) => e.para === email('rep-a') && /^Comprovante/.test(e.assunto));
    assert.equal(comprovante.length, 1);
    assert.ok(comprovante[0].texto.includes(TERMOS.hash) && comprovante[0].texto.includes(PRIVACIDADE.hash));
    assert.equal(await contar("SELECT count(*)::int AS n FROM auditoria WHERE acao = 'ACEITE_EMPRESA_COMPROVANTE' AND dados_depois->>'empresaId' = $1 AND dados_depois->>'enviado' = 'true'", [ids.a]), 1);
    // Pendência gravada na mesma transação do aceite.
    const pend = (await client.query<{ x: string }>("SELECT xmin::text AS x FROM auditoria WHERE acao = 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE' AND dados_depois->>'empresaId' = $1", [ids.a])).rows;
    assert.deepEqual(pend.map((l) => l.x), [rep.xmin]);
    // Nenhuma senha, token ou hash de senha na auditoria do aceite.
    const textoAud = (await client.query<{ t: string }>("SELECT string_agg(dados_depois::text, ' ') AS t FROM auditoria WHERE dados_depois->>'empresaId' = $1", [ids.a])).rows[0].t;
    assert.ok(!textoAud.includes('senha-rep-a-149') && !textoAud.includes(token));
    // A tabela continua só de inserção.
    await assert.rejects(client.query("UPDATE aceites_documentos_legais SET versao = 'x' WHERE empresa_id = $1", [ids.a]));
});

test('segundo representante (Gestão) e Equipe da mesma empresa não pedem a caixa nem gravam aceite', { skip: !opt(), timeout: 300_000 }, async () => {
    const dev = await sessaoDev();
    for (const [chave, nivel] of [['gestao2', 'GESTAO'], ['equipe', 'EQUIPE']] as const) {
        await svc.vinculos.convidarUsuario(dev as never, ids.a as never, { email: email(chave), nivel } as never, ctx() as never, deps() as never);
        const token = tokenDe(email(chave));
        assert.equal((await consultar(token)).aceiteEmpresa, undefined, chave);
        const r = await svc.convites.aceitarConvite({ token, nome: `Pessoa ${chave}`, senha: `senha-${chave}-149`, confirmacao: `senha-${chave}-149` } as never, ctx() as never, deps() as never) as unknown as { aceito: boolean; aceiteEmpresa?: unknown };
        assert.equal(r.aceito, true);
        assert.equal(r.aceiteEmpresa, undefined);
    }
    assert.equal((await aceitesDe(ids.a)).rows.length, 2, 'só os dois do primeiro representante');
});

test('empresa sem razão social: aceite bloqueado (409) mesmo com a caixa; convite continua pendente', { skip: !opt(), timeout: 300_000 }, async () => {
    const token = tokenDe(email('rep-b'));
    assert.equal(await codigoErro(svc.convites.aceitarConvite({ token, nome: 'Rep B', senha: 'senha-rep-b-149', confirmacao: 'senha-rep-b-149',
        aceiteEmpresa: true, termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao } as never, ctx() as never, deps() as never)), '409 CONFLITO');
    assert.equal((await aceitesDe(ids.b)).rows.length, 0);
    assert.equal((await consultar(token)).situacao, 'PENDENTE');
    assert.equal(await contar('SELECT count(*)::int AS n FROM usuarios_administrativos WHERE email = $1', [email('rep-b')]), 0);
});

test('down recusa com aceite CONVITE_GESTAO gravado e não altera nada', { skip: !opt(), timeout: 300_000 }, async () => {
    const antes = await constraintOrigem();
    await assert.rejects(client.query(DOWN), /149 down: há aceites com origem CONVITE_GESTAO/);
    await client.query('ROLLBACK');
    assert.deepEqual(await constraintOrigem(), antes);
    await client.query(POS);
});

test('ficha do Painel: aceite com versões, data e nome; empresa sem aceite volta null', { skip: !opt(), timeout: 300_000 }, async () => {
    const dev = await sessaoDev();
    const fichaA = await svc.empresas.obterEmpresa(dev as never, ids.a as never) as unknown as { aceite: { termosVersao: string; privacidadeVersao: string; aceitoEm: string; nome: string; origem: string } | null };
    assert.equal(fichaA.aceite?.termosVersao, TERMOS.versao);
    assert.equal(fichaA.aceite?.privacidadeVersao, PRIVACIDADE.versao);
    assert.equal(fichaA.aceite?.nome, 'Rep A Sintético');
    assert.equal(fichaA.aceite?.origem, 'CONVITE_GESTAO');
    assert.equal((fichaA.aceite as unknown as { comprovante: { enviado: boolean } }).comprovante.enviado, true);
    assert.ok(!Number.isNaN(new Date(fichaA.aceite!.aceitoEm).getTime()), 'data legível no navegador');
    const fichaB = await svc.empresas.obterEmpresa(dev as never, ids.b as never) as unknown as { aceite: unknown };
    assert.equal(fichaB.aceite, null);
});

test('dois representantes da mesma empresa aceitando ao mesmo tempo, em conexões independentes: um só par de aceites; comprovante que falha fica pendente e o Painel reenvia', { skip: !opt(), timeout: 300_000 }, async () => {
    const dev = await sessaoDev();
    const r = await svc.empresas.provisionarContratante(dev as never, { nome: 'Buffet C 149', codigo: `p149-c-${sufixo}`, responsavelNome: 'Rep C1',
        email: email('rep-c1'), confirmar: true, nomeEmpresarial: 'Buffet C Sintético Ltda', documentoFiscal: '11222333000262' } as never, ctx() as never, deps() as never) as unknown as { empresaId: string };
    ids.c = r.empresaId;
    await svc.vinculos.convidarUsuario(dev as never, ids.c as never, { email: email('rep-c2'), nivel: 'GESTAO' } as never, ctx() as never, deps() as never);
    const pessoas = ['rep-c1', 'rep-c2'];
    const corpos = await Promise.all(pessoas.map(async (p) => {
        const token = tokenDe(email(p));
        const tela = await consultar(token);
        assert.ok(tela.aceiteEmpresa && !tela.aceiteEmpresa.bloqueio, `${p} vê a caixa`);
        return { token, nome: `Pessoa ${p}`, senha: `senha-${p}-149`, confirmacao: `senha-${p}-149`, aceiteEmpresa: true,
            termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao, seloAceite: String(tela.aceiteEmpresa.selo) };
    }));
    const conexoes: ClientPg[] = [await conectarDescartavel({ travar: false }), await conectarDescartavel({ travar: false })];
    const bloqueio = await conectarDescartavel({ travar: false });
    const emTx = (c: ClientPg) => async <T>(work: (tx: ClientPg) => Promise<T>) => {
        await c.query('BEGIN');
        try { const v = await work(c); await c.query('COMMIT'); return v; }
        catch (e) { await c.query('ROLLBACK'); throw e; }
    };
    try {
        // Uma terceira conexão segura a empresa; as duas tentativas ficam esperando a mesma trava e só então ela é solta.
        await bloqueio.query('BEGIN');
        await bloqueio.query('SELECT id FROM empresas WHERE id = $1 FOR UPDATE', [ids.c]);
        emailFalha = true;
        const tentativas = corpos.map((corpo, i) => svc.convites.aceitarConvite(corpo as never, ctx() as never, deps(emTx(conexoes[i]) as never) as never)
            .then((v) => v as unknown as { aceito: boolean; aceiteEmpresa?: { comprovante: { enviado: boolean } } }));
        const pids = conexoes.map((c) => (c as unknown as { processID: number }).processID);
        for (let i = 0; i < 100; i++) {
            const n = await contar("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'", [pids]);
            if (n === 2) break;
            await new Promise((res) => setTimeout(res, 50));
        }
        assert.equal(await contar("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'", [pids]), 2, 'as duas esperam a trava da empresa');
        await bloqueio.query('ROLLBACK');
        const resultados = await Promise.all(tentativas);
        emailFalha = false;
        assert.deepEqual(resultados.map((x) => x.aceito), [true, true]);
        assert.equal(resultados.filter((x) => x.aceiteEmpresa).length, 1, 'só o primeiro aceita em nome da empresa');
        assert.equal(resultados.find((x) => x.aceiteEmpresa)!.aceiteEmpresa!.comprovante.enviado, false);
    }
    finally {
        emailFalha = false;
        await bloqueio.query('ROLLBACK').catch(() => undefined);
        for (const c of [...conexoes, bloqueio]) await encerrarDescartavel(c as never, false);
    }
    const aceites = (await aceitesDe(ids.c)).rows;
    assert.equal(aceites.length, 2, 'um único par de aceites');
    assert.equal(new Set(aceites.map((l) => l.usuario_id)).size, 1);
    assert.equal(await contar("SELECT count(*)::int AS n FROM memberships WHERE empresa_id = $1 AND status = 'ATIVA' AND papel = 'REPRESENTANTE_AUTORIZADO'", [ids.c]), 2);

    // O comprovante falhou: a pendência continua aberta na ficha; o reenvio pelo Painel envia e fecha.
    const ficha = async () => (await svc.empresas.obterEmpresa(dev as never, ids.c as never) as unknown as { aceite: { comprovante: { conviteId: string; enviado: boolean } } }).aceite.comprovante;
    const antes = await ficha();
    assert.equal(antes.enviado, false);
    // Nome da empresa e razão social mudam depois do aceite: o reenvio usa o nome e o instante gravados na declaração.
    const instante = (await client.query<{ t: string }>(
        "SELECT dados_depois -> 'aceiteEmpresa' ->> 'aceitoEm' AS t FROM auditoria WHERE acao = 'CONVITE_ACEITO' AND entidade_id = $1::uuid", [antes.conviteId])).rows[0].t;
    assert.match(instante, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    await client.query("UPDATE empresas SET nome = 'Nome Novo C 149' WHERE id = $1", [ids.c]);
    await client.query("UPDATE plataforma_empresas_cadastro SET nome_empresarial = 'Razão Nova C Ltda' WHERE empresa_id = $1", [ids.c]);
    // Dois reenvios ao mesmo tempo, em conexões independentes (Astra r3): o segundo espera a trava do convite e, ao
    // obtê-la, consulta o resultado num comando novo (snapshot novo em READ COMMITTED) — o provedor é chamado uma vez.
    const conexoesR: ClientPg[] = [await conectarDescartavel({ travar: false }), await conectarDescartavel({ travar: false })];
    let soltar: () => void = () => undefined;
    const portao = new Promise<void>((res) => { soltar = res; });
    let chamadasProvedor = 0;
    const enviarSegurado = async (m: { para: string; assunto: string; texto: string }) => {
        if (/^Comprovante/.test(m.assunto)) { chamadasProvedor++; if (chamadasProvedor === 1) await portao; }
        return enviarEmail(m);
    };
    const depsR = (i: number) => ({ ...deps(emTx(conexoesR[i]) as never), enviarEmail: enviarSegurado });
    try {
        const primeiro = svc.vinculos.reenviarComprovante(dev as never, ids.c as never, antes.conviteId as never, ctx() as never, depsR(0) as never) as unknown as Promise<{ envio: { enviado: boolean } }>;
        for (let i = 0; i < 100 && chamadasProvedor === 0; i++) await new Promise((res) => setTimeout(res, 50));
        assert.equal(chamadasProvedor, 1, 'o primeiro chegou ao provedor segurando a trava');
        const segundo = svc.vinculos.reenviarComprovante(dev as never, ids.c as never, antes.conviteId as never, ctx() as never, depsR(1) as never) as unknown as Promise<{ envio: { enviado: boolean } }>;
        const pid = (conexoesR[1] as unknown as { processID: number }).processID;
        const esperando = () => contar("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid]);
        for (let i = 0; i < 100 && (await esperando()) === 0; i++) await new Promise((res) => setTimeout(res, 50));
        assert.equal(await esperando(), 1, 'o segundo espera a trava do convite');
        soltar();
        const [a, b] = await Promise.all([primeiro, segundo]);
        assert.deepEqual([a.envio.enviado, b.envio.enviado], [true, true]);
        assert.equal(chamadasProvedor, 1, 'provedor chamado uma única vez');
    }
    finally {
        soltar();
        for (const c of conexoesR) await encerrarDescartavel(c as never, false);
    }
    assert.equal((await ficha()).enviado, true);
    assert.equal(await codigoErro(svc.vinculos.reenviarComprovante(dev as never, ids.a as never, antes.conviteId as never, ctx() as never, deps() as never)), '404 NAO_ENCONTRADO', 'convite de outra empresa');
    const comprovantes = () => enviados.filter((e) => /^Comprovante/.test(e.assunto) && e.idempotencia === `aceite-convite:${antes.conviteId}`);
    assert.equal(comprovantes().length, 1);
    assert.match(comprovantes()[0].assunto, /\(Buffet C 149\)/);
    assert.ok(comprovantes()[0].texto.includes('Buffet C Sintético Ltda') && !comprovantes()[0].texto.includes('Razão Nova'));
    // Segundo reenvio depois do sucesso: devolve o sucesso gravado sem chamar o provedor nem gravar outro resultado.
    const resultados = () => contar("SELECT count(*)::int AS n FROM auditoria WHERE acao = 'ACEITE_EMPRESA_COMPROVANTE' AND entidade_id = $1::uuid", [antes.conviteId]);
    const nResultados = await resultados();
    const outra = await svc.vinculos.reenviarComprovante(dev as never, ids.c as never, antes.conviteId as never, ctx() as never, deps() as never) as unknown as { envio: { enviado: boolean } };
    assert.equal(outra.envio.enviado, true);
    assert.equal(comprovantes().length, 1, 'provedor não chamado de novo');
    assert.equal(await resultados(), nResultados);

    // Ficha com dois convites: uma pendência MAIS ANTIGA ainda aberta aparece antes do convite mais novo já enviado.
    const outroConvite = (await client.query<{ id: string }>(
        "SELECT id::text FROM convites_acesso WHERE empresa_id = $1 AND id <> $2::uuid AND status = 'ACEITO' LIMIT 1", [ids.c, antes.conviteId])).rows[0].id;
    await client.query(`INSERT INTO auditoria (ator_tipo, acao, entidade_tipo, entidade_id, dados_depois, origem, criado_em)
        SELECT ator_tipo, acao, entidade_tipo, $2::uuid, dados_depois, origem, criado_em - interval '1 day' FROM auditoria
         WHERE acao = 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE' AND entidade_id = $1::uuid`, [antes.conviteId, outroConvite]);
    assert.deepEqual(await ficha(), { conviteId: outroConvite, enviado: false }, 'a pendência antiga não fica escondida');

    // Aceite mais recente de outra origem (Astra r3): a pendência do convite continua visível na ficha.
    await client.query(`INSERT INTO aceites_documentos_legais (usuario_id, empresa_id, documento, versao, hash_conteudo, origem, aceito_em, user_agent)
        SELECT usuario_id, empresa_id, documento, versao, hash_conteudo, 'NOVA_EMPRESA', clock_timestamp() + interval '1 hour', user_agent
          FROM aceites_documentos_legais WHERE empresa_id = $1`, [ids.c]);
    const fichaC = await svc.empresas.obterEmpresa(dev as never, ids.c as never) as unknown as { aceite: { origem: string; comprovante: unknown } };
    assert.equal(fichaC.aceite.origem, 'NOVA_EMPRESA');
    assert.deepEqual(fichaC.aceite.comprovante, { conviteId: outroConvite, enviado: false }, 'pendência visível com aceite de outra origem');

    // Os dois enviados: vale o envio mais recente, mesmo com a pendência mais antiga (Astra r3).
    await client.query(`INSERT INTO auditoria (ator_tipo, acao, entidade_tipo, entidade_id, dados_depois, origem, criado_em)
        SELECT ator_tipo, acao, entidade_tipo, $2::uuid, dados_depois, origem, now() + interval '1 hour' FROM auditoria
         WHERE acao = 'ACEITE_EMPRESA_COMPROVANTE' AND entidade_id = $1::uuid AND dados_depois ->> 'enviado' = 'true' LIMIT 1`, [antes.conviteId, outroConvite]);
    assert.deepEqual(await ficha(), { conviteId: outroConvite, enviado: true }, 'envio mais recente primeiro');
});
