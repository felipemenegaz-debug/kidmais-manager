import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo, executorFalso } from './teste-carregador.ts';
import { mensagemComprovanteAceite } from './email.ts';
import { versaoVigente } from '../cadastro/documentos-legais.ts';

/**
 * F1 e F2 do aceite dos textos legais no convite da Gestão (149). Sem banco: o executor responde por SQL. A gravação
 * de verdade, o CHECK da 149 e a ficha têm suíte PostgreSQL própria (aceite-convite.postgres.test.ts).
 */
type Mod = Record<string, (...args: never[]) => Promise<unknown>>;
const EMPRESA = '00000000-0000-4000-8000-0000000000a1';
const USUARIO = '00000000-0000-4000-8000-000000000001';
const ctx = { requestId: 'req-1', ip: null, userAgent: 'teste' };
const TERMOS = versaoVigente('TERMOS_USO');
const PRIVACIDADE = versaoVigente('PRIVACIDADE');

const mod = carregarModulo('lib/acessos/convites.ts', {
    'db/postgres': { withTransaction: () => { throw new Error('sem banco'); } },
    'autenticacao/service': { authError: (m: string) => new Error(m), consumirLimite: async () => true, prazoDoLimite: async () => null },
    'autenticacao/usuarios': {
        marcarAtor: async () => undefined, concederPerfilFesta: async () => ({}), inserirIdentidadeNeutra: async () => 'id',
    },
    'acessos/senha-propria': { validarNovaSenha: () => undefined },
}, new Map()) as Mod;
const textoAceite = (carregarModulo('components/desenvolvedor/cliente.ts', {
    'lib/http/admin-fetch': { adminFetch: async () => null, lerCorpoOuNulo: async () => null, reautenticarSessao: async () => false },
    'lib/enderecos/cliente': { enderecoFinal: () => '' },
}) as Record<string, (a: unknown) => string>).textoAceite;
const aceiteEmpresa = carregarModulo('lib/acessos/aceite-empresa.ts', {}) as unknown as Record<string, (...a: never[]) => unknown>;

type Cenario = { papel?: string; instalada?: boolean; jaTem?: boolean; razao?: string | null; documento?: string | null; envioFalha?: boolean; expira?: boolean };

function montar(o: Cenario = {}) {
    const falso = executorFalso([
        [/FROM convites_acesso c WHERE c.token_hash/, () => [{ id: 'c1', empresa_id: EMPRESA, email: 'rep@example.invalid', empresa_nome: 'Buffet Sintético',
            status: 'PENDENTE', expirado: false, papel: o.papel ?? 'REPRESENTANTE_AUTORIZADO', criado_por: USUARIO, conta: true }]],
        [/FROM convites_acesso c JOIN empresas e/, () => [{ id: 'c1', empresa_id: EMPRESA, email: 'rep@example.invalid', empresa_nome: 'Buffet Sintético', empresa_status: 'ATIVA',
            status: 'PENDENTE', expirado: false, papel: o.papel ?? 'REPRESENTANTE_AUTORIZADO', criado_por: USUARIO, conta: true }]],
        [/SELECT id, senha_hash, ativo FROM usuarios_administrativos/, () => [{ id: USUARIO, senha_hash: 'h', ativo: true }]],
        [/SELECT nome, status FROM empresas/, () => [{ nome: 'Buffet Sintético', status: 'ATIVA' }]],
        [/FROM pg_constraint/, () => [{ ok: o.instalada ?? true }]],
        [/AS ja_tem/, () => [{ ja_tem: o.jaTem ?? false, nome_empresarial: o.razao === undefined ? 'Buffet Sintético Ltda' : o.razao,
            documento_fiscal: o.documento === undefined ? '11222333000181' : o.documento }]],
        [/INSERT INTO memberships/, () => [{ id: 'm1' }]],
        [/UPDATE convites_acesso SET status = 'ACEITO'/, () => o.expira ? [] : [{ id: 'c1' }]],
        [/to_char\(max\(aceito_em\)/, () => [{ t: '2026-12-03T15:04:05Z' }]],
    ]);
    const tx = { ...falso, query: async (sql: string, params: unknown[] = []) => {
        const r = await falso.query(sql, params); return { ...r, rowCount: r.rows.length };
    } };
    const auditoria: Array<Record<string, unknown>> = [];
    const emails: Array<Record<string, unknown>> = [];
    let commits = 0, rollbacks = 0;
    const deps = {
        withTransaction: async (w: (t: typeof tx) => Promise<unknown>) => {
            try { const r = await w(tx); commits++; return r; } catch (e) { rollbacks++; throw e; }
        },
        conferirSenha: async () => true,
        registrarAuditoria: async (input: Record<string, unknown>) => { auditoria.push(input); },
        enviarEmail: async (m: Record<string, unknown>) => { if (o.envioFalha) throw new Error('falhou'); emails.push(m); return { provedor: 'arquivo', idExterno: 'x' }; },
    };
    const aceitar = (extra: Record<string, unknown> = {}) => mod.aceitarConvite({ token: 'T'.repeat(43), senha: 'senha-sintetica', ...extra } as never, ctx as never, deps as never);
    const consultar = () => mod.consultarConvite({ token: 'T'.repeat(43) } as never, ctx as never, deps as never);
    return { tx, deps, auditoria, emails, aceitar, consultar, commits: () => commits, rollbacks: () => rollbacks };
}

const marcado = { aceiteEmpresa: true, termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao };
const inseridos = (tx: { executados: Array<{ sql: string; params: unknown[] }> }) => tx.executados.filter((q) => /INSERT INTO aceites_documentos_legais/.test(q.sql));

test('primeiro representante: sem a caixa marcada, 400 e nada gravado', async () => {
    const c = montar();
    await assert.rejects(c.aceitar(), { code: 'DADOS_INVALIDOS', httpStatus: 400, message: /marque a caixa/ });
    assert.equal(inseridos(c.tx).length, 0);
    assert.ok(!c.tx.executados.some((q) => /INSERT INTO memberships|UPDATE convites_acesso SET status/.test(q.sql)));
    assert.equal(c.emails.length, 0);
});

test('primeiro representante: com a caixa, grava os dois aceites CONVITE_GESTAO na mesma transação, audita e manda o comprovante', async () => {
    const c = montar();
    const r = await c.aceitar(marcado) as { aceito: boolean; aceiteEmpresa: { registrado: boolean; comprovante: { enviado: boolean } } };
    assert.equal(r.aceito, true);
    assert.deepEqual(r.aceiteEmpresa.registrado, true);
    assert.equal(r.aceiteEmpresa.comprovante.enviado, true);
    assert.equal(c.commits(), 2, 'transação do aceite + auditoria do envio');
    const ins = inseridos(c.tx);
    assert.deepEqual(ins.map((q) => [q.params[2], q.params[3], q.params[4], q.params[5], q.params[1]]), [
        ['TERMOS_USO', TERMOS.versao, TERMOS.hash, 'CONVITE_GESTAO', EMPRESA],
        ['PRIVACIDADE', PRIVACIDADE.versao, PRIVACIDADE.hash, 'CONVITE_GESTAO', EMPRESA],
    ]);
    const aceito = c.auditoria.find((a) => a.acao === 'CONVITE_ACEITO')!;
    const decl = (aceito.dadosDepois as { aceiteEmpresa: Record<string, unknown> }).aceiteEmpresa;
    assert.equal(decl.origem, 'CONVITE_GESTAO');
    assert.equal(decl.razaoSocial, 'Buffet Sintético Ltda');
    assert.equal(decl.documento, 'CNPJ 11.222.333/0001-81');
    assert.deepEqual(decl.termos, { versao: TERMOS.versao, hash: TERMOS.hash });
    const envio = c.auditoria.find((a) => a.acao === 'ACEITE_EMPRESA_COMPROVANTE')!;
    assert.equal((envio.dadosDepois as { enviado: boolean }).enviado, true);
    assert.equal(c.emails.length, 1);
    assert.equal(c.emails[0].idempotencia, 'aceite-convite:c1');
    assert.match(String(c.emails[0].texto), new RegExp(TERMOS.hash));
});

test('falha no envio do comprovante não derruba o aceite: a tela e a auditoria dizem que não foi enviado', async () => {
    const c = montar({ envioFalha: true });
    const r = await c.aceitar(marcado) as { aceito: boolean; aceiteEmpresa: { comprovante: { enviado: boolean; motivo?: string } } };
    assert.equal(r.aceito, true);
    assert.equal(r.aceiteEmpresa.comprovante.enviado, false);
    assert.ok(r.aceiteEmpresa.comprovante.motivo);
    assert.equal(inseridos(c.tx).length, 2);
    const envio = c.auditoria.find((a) => a.acao === 'ACEITE_EMPRESA_COMPROVANTE')!;
    assert.equal((envio.dadosDepois as { enviado: boolean }).enviado, false);
});

test('versão mudou entre abrir e confirmar: 409 pedindo para recarregar, nada gravado', async () => {
    for (const extra of [{ ...marcado, termosVersao: 'velha' }, { ...marcado, privacidadeVersao: 'velha' }, { aceiteEmpresa: true }]) {
        const c = montar();
        await assert.rejects(c.aceitar(extra), { httpStatus: 409, message: /Recarregue a página/ });
        assert.equal(inseridos(c.tx).length, 0);
    }
});

test('empresa sem razão social ou documento: aceite bloqueado (409), mesmo com a caixa', async () => {
    for (const falta of [{ razao: null }, { documento: null }]) {
        const c = montar(falta);
        await assert.rejects(c.aceitar(marcado), { code: 'CONFLITO', httpStatus: 409, message: /dados da empresa estão incompletos/ });
        assert.equal(inseridos(c.tx).length, 0);
        const tela = await c.consultar() as { aceiteEmpresa?: { bloqueio: string | null } };
        assert.ok(tela.aceiteEmpresa?.bloqueio);
    }
});

test('convite comum de equipe, empresa que já tem representante ativo ou banco sem a 149: não pede nem grava aceite', async () => {
    for (const o of [{ papel: 'ADMINISTRATIVO' }, { jaTem: true }, { instalada: false }] as Cenario[]) {
        const c = montar(o);
        const r = await c.aceitar() as { aceito: boolean; aceiteEmpresa?: unknown };
        assert.equal(r.aceito, true, JSON.stringify(o));
        assert.equal(r.aceiteEmpresa, undefined);
        assert.equal(inseridos(c.tx).length, 0);
        assert.equal(c.emails.length, 0);
        const aceito = c.auditoria.find((a) => a.acao === 'CONVITE_ACEITO')!;
        assert.equal((aceito.dadosDepois as { aceiteEmpresa: unknown }).aceiteEmpresa, null);
        const tela = await montar(o).consultar() as { aceiteEmpresa?: unknown };
        assert.equal(tela.aceiteEmpresa, undefined);
    }
    // Caixa marcada num convite comum é ignorada (não vira aceite em nome da empresa).
    const comum = montar({ papel: 'ADMINISTRATIVO' });
    await comum.aceitar(marcado);
    assert.equal(inseridos(comum.tx).length, 0);
});

test('expiração na conclusão aborta: aceites gravados na mesma transação são desfeitos e nada é enviado', async () => {
    const c = montar({ expira: true });
    await assert.rejects(c.aceitar(marcado), { code: 'LINK_INVALIDO', httpStatus: 410 });
    assert.equal(c.commits(), 0);
    assert.equal(c.rollbacks(), 1);
    assert.equal(c.emails.length, 0);
});

test('consulta do convite do primeiro representante traz razão social, CNPJ e versões vigentes', async () => {
    const tela = await montar().consultar() as { aceiteEmpresa: Record<string, unknown> };
    assert.deepEqual(tela.aceiteEmpresa, {
        razaoSocial: 'Buffet Sintético Ltda', documento: { rotulo: 'CNPJ', texto: '11.222.333/0001-81' }, bloqueio: null,
        termos: { versao: TERMOS.versao }, privacidade: { versao: PRIVACIDADE.versao },
    });
    assert.equal(aceiteEmpresa.textoDaCaixa(tela.aceiteEmpresa as never),
        `Li e aceito os Termos de Uso (versão ${TERMOS.versao}) e o Aviso de Privacidade (versão ${PRIVACIDADE.versao}), em nome de Buffet Sintético Ltda, CNPJ 11.222.333/0001-81.`);
});

test('documento exibido: CNPJ formatado inteiro; CPF de titular pessoa física mascarado', () => {
    const doc = aceiteEmpresa.documentoParaExibir as (d: string | null) => unknown;
    assert.deepEqual(doc('11222333000181'), { rotulo: 'CNPJ', texto: '11.222.333/0001-81' });
    const cpf = doc('52998224725') as { rotulo: string; texto: string };
    assert.equal(cpf.rotulo, 'CPF');
    assert.doesNotMatch(cpf.texto, /52998224725|529\.982\.247-25/);
    assert.equal(doc(null), null);
});

test('comprovante por e-mail: data em Brasília, versões, SHA-256 completo e links; sem envio real', () => {
    const m = mensagemComprovanteAceite({ para: 'rep@example.invalid', empresa: 'Buffet Sintético', razaoSocial: 'Buffet Sintético Ltda',
        documento: 'CNPJ 11.222.333/0001-81', aceitoEm: '2026-12-03T15:04:05Z',
        termos: { versao: TERMOS.versao, hash: TERMOS.hash }, privacidade: { versao: PRIVACIDADE.versao, hash: PRIVACIDADE.hash }, origem: 'https://exemplo.test' });
    assert.equal(m.assunto, 'Comprovante do aceite dos Termos do iA.Fest (Buffet Sintético)');
    for (const trecho of ['03/12/2026', '12:04', TERMOS.versao, TERMOS.hash, PRIVACIDADE.hash, 'https://exemplo.test/termos', 'https://exemplo.test/privacidade', 'https://exemplo.test/acordo-de-tratamento', 'CNPJ 11.222.333/0001-81'])
        assert.ok(m.texto.includes(trecho), trecho);
    assert.ok(m.html.includes(TERMOS.hash));
    assert.doesNotMatch(m.assunto + m.texto + m.html, /kidmais/i);
});

test('ficha do Painel: "versões X/Y em DD/MM por nome" ou "Sem aceite registrado"', () => {
    assert.equal(textoAceite(null), 'Sem aceite registrado');
    assert.equal(textoAceite(undefined), 'Sem aceite registrado');
    assert.equal(textoAceite({ termosVersao: '1.0', privacidadeVersao: '1.1', aceitoEm: '2026-12-03T02:30:00Z', nome: 'Rep Sintético', origem: 'CONVITE_GESTAO' }),
        'versões 1.0/1.1 em 02/12 por Rep Sintético');
});
