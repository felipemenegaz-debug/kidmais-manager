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

type Cenario = { papel?: string; instalada?: boolean; jaTem?: boolean; razao?: string | null; documento?: string | null; envioFalha?: boolean; expira?: boolean;
    vinculo?: { id: string; status: string; papel: string }; falhaAuditoria?: string[]; nomeEmpresa?: string; falhaLeitura?: boolean };

function montar(o: Cenario = {}) {
    const auditoria: Array<Record<string, unknown>> = [];
    const emails: Array<Record<string, unknown>> = [];
    const declaracao = () => (auditoria.find((a) => a.acao === 'CONVITE_ACEITO')?.dadosDepois as { aceiteEmpresa?: unknown } | undefined)?.aceiteEmpresa ?? null;
    const falso = executorFalso([
        [/FROM convites_acesso c WHERE c.token_hash/, () => [{ id: 'c1', empresa_id: EMPRESA, email: 'rep@example.invalid', empresa_nome: 'Buffet Sintético',
            status: 'PENDENTE', expirado: false, papel: o.papel ?? 'REPRESENTANTE_AUTORIZADO', criado_por: USUARIO, conta: true }]],
        [/FROM convites_acesso c JOIN empresas e ON e.id = c.empresa_id WHERE c.token_hash/, () => [{ id: 'c1', empresa_id: EMPRESA, email: 'rep@example.invalid', empresa_nome: 'Buffet Sintético', empresa_status: 'ATIVA',
            status: 'PENDENTE', expirado: false, papel: o.papel ?? 'REPRESENTANTE_AUTORIZADO', criado_por: USUARIO, conta: true }]],
        [/-> 'aceiteEmpresa' AS declaracao/, () => {
            if (o.falhaLeitura) throw new Error('leitura indisponível');
            return [{ email: 'rep@example.invalid', empresa_id: EMPRESA, usuario_id: USUARIO, declaracao: declaracao() }];
        }],
        [/AS ja_enviado/, () => [{ ja_enviado: auditoria.some((a) => a.acao === 'ACEITE_EMPRESA_COMPROVANTE' && (a.dadosDepois as { enviado?: boolean }).enviado === true) }]],
        [/INSERT INTO aceites_documentos_legais[\s\S]*RETURNING/, () => [{ t: '2026-12-03T15:04:05Z' }]],
        [/SELECT id, senha_hash, ativo FROM usuarios_administrativos/, () => [{ id: USUARIO, senha_hash: 'h', ativo: true }]],
        [/SELECT nome, status FROM empresas/, () => [{ nome: o.nomeEmpresa ?? 'Buffet Sintético', status: 'ATIVA' }]],
        [/FROM pg_constraint/, () => [{ ok: o.instalada ?? true }]],
        [/AS ja_tem/, () => [{ ja_tem: o.jaTem ?? false }]],
        [/FROM plataforma_empresas_cadastro WHERE empresa_id/, () => [{ nome_empresarial: o.razao === undefined ? 'Buffet Sintético Ltda' : o.razao,
            documento_fiscal: o.documento === undefined ? '11222333000181' : o.documento }]],
        [/SELECT id, status, papel FROM memberships/, () => o.vinculo ? [o.vinculo] : []],
        [/INSERT INTO memberships/, () => [{ id: 'm1' }]],
        [/UPDATE convites_acesso SET status = 'ACEITO'/, () => o.expira ? [] : [{ id: 'c1' }]],
    ]);
    const tx = { ...falso, query: async (sql: string, params: unknown[] = []) => {
        const r = await falso.query(sql, params); return { ...r, rowCount: r.rows.length };
    } };
    let commits = 0, rollbacks = 0;
    const deps = {
        withTransaction: async (w: (t: typeof tx) => Promise<unknown>) => {
            const antes = auditoria.length;
            try { const r = await w(tx); commits++; return r; } catch (e) { rollbacks++; auditoria.length = antes; throw e; }
        },
        conferirSenha: async () => true,
        registrarAuditoria: async (input: Record<string, unknown>) => {
            if (o.falhaAuditoria?.includes(String(input.acao))) throw new Error('auditoria indisponível');
            auditoria.push(input);
        },
        enviarEmail: async (m: Record<string, unknown>) => { if (o.envioFalha) throw new Error('falhou'); emails.push(m); return { provedor: 'arquivo', idExterno: 'x' }; },
    };
    const aceitar = (extra: Record<string, unknown> = {}) => mod.aceitarConvite({ token: 'T'.repeat(43), senha: 'senha-sintetica', ...extra } as never, ctx as never, deps as never);
    const consultar = () => mod.consultarConvite({ token: 'T'.repeat(43) } as never, ctx as never, deps as never);
    return { tx, deps, auditoria, emails, aceitar, consultar, commits: () => commits, rollbacks: () => rollbacks };
}

const selo = (aceiteEmpresa.seloDoAceite as (c: string, e: string, n: string | null, d: string | null) => string)('c1', 'Buffet Sintético', 'Buffet Sintético Ltda', '11222333000181');
const marcado = { aceiteEmpresa: true, termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao, seloAceite: selo };
const inseridos = (tx: { executados: Array<{ sql: string; params: unknown[] }> }) => tx.executados.filter((q) => /INSERT INTO aceites_documentos_legais/.test(q.sql));

test('primeiro representante: caixa na tela e desmarcada, 400 e nada gravado', async () => {
    const c = montar();
    await assert.rejects(c.aceitar({ aceiteEmpresa: false, seloAceite: selo }), { code: 'DADOS_INVALIDOS', httpStatus: 400, message: /marque a caixa/ });
    assert.equal(inseridos(c.tx).length, 0);
    assert.ok(!c.tx.executados.some((q) => /INSERT INTO memberships|UPDATE convites_acesso SET status/.test(q.sql)));
    assert.equal(c.emails.length, 0);
});

test('a exigência apareceu depois de abrir a tela (sem caixa, sem selo): 409 de conflito pedindo recarga, nada gravado', async () => {
    for (const extra of [{}, { aceiteEmpresa: false }, { aceiteEmpresa: true, termosVersao: TERMOS.versao, privacidadeVersao: PRIVACIDADE.versao }]) {
        const c = montar();
        await assert.rejects(c.aceitar(extra), { code: 'CONFLITO', httpStatus: 409, message: /Recarregue a página/ });
        assert.equal(inseridos(c.tx).length, 0);
        assert.ok(!c.tx.executados.some((q) => /INSERT INTO memberships|UPDATE convites_acesso SET status/.test(q.sql)));
    }
});

test('primeiro representante: com a caixa, grava os dois aceites CONVITE_GESTAO na mesma transação, audita e manda o comprovante', async () => {
    const c = montar();
    const r = await c.aceitar(marcado) as { aceito: boolean; aceiteEmpresa: { registrado: boolean; comprovante: { enviado: boolean } } };
    assert.equal(r.aceito, true);
    assert.deepEqual(r.aceiteEmpresa.registrado, true);
    assert.equal(r.aceiteEmpresa.comprovante.enviado, true);
    assert.equal(c.commits(), 2, 'transação do aceite + transação do envio (leitura travada, envio e resultado)');
    // Pendência durável gravada na transação do aceite, antes do envio.
    const ordem = c.auditoria.map((a) => a.acao);
    assert.deepEqual(ordem, ['CONVITE_ACEITO', 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE', 'ACEITE_EMPRESA_COMPROVANTE']);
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
    assert.equal(decl.selo, selo);
    // Nome exibido e instante deste aceite ficam gravados na declaração: o reenvio não relê nada que mude depois.
    assert.equal(decl.empresa, 'Buffet Sintético');
    assert.equal(decl.aceitoEm, '2026-12-03T15:04:05Z', 'instante devolvido pelos INSERTs deste aceite');
    assert.ok(!c.tx.executados.some((q) => /max(aceito_em)/.test(q.sql)), 'nada de varrer o histórico do usuário');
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
    // Caixa marcada, desmarcada (`false`) ou com selo qualquer num convite comum é ignorada: nem vira aceite em nome
    // da empresa nem recusa o convite antes de o servidor decidir a regra.
    for (const extra of [marcado, { aceiteEmpresa: false }, { aceiteEmpresa: false, termosVersao: 'x', privacidadeVersao: 'y', seloAceite: 'z' }]) {
        const comum = montar({ papel: 'ADMINISTRATIVO' });
        const r = await comum.aceitar(extra) as { aceito: boolean };
        assert.equal(r.aceito, true, JSON.stringify(extra));
        assert.equal(inseridos(comum.tx).length, 0);
    }
});

test('razão social, documento ou selo diferentes do que a tela mostrou: 409, nada gravado e nova marcação exigida', async () => {
    const c = montar();
    const tela = await c.consultar() as { aceiteEmpresa: { selo: string } };
    assert.equal(tela.aceiteEmpresa.selo, selo);
    for (const muda of [{ razao: 'Outra Razão Ltda' }, { documento: '11444777000161' }, { nomeEmpresa: 'Nome Novo da Empresa' }] as Cenario[]) {
        const d = montar(muda);
        await assert.rejects(d.aceitar(marcado), { code: 'DADOS_INVALIDOS', httpStatus: 409, message: /mudaram desde que você abriu/ });
        assert.equal(inseridos(d.tx).length, 0);
        assert.ok(!d.tx.executados.some((q) => /INSERT INTO memberships|UPDATE convites_acesso SET status/.test(q.sql)));
        assert.equal(d.auditoria.length, 0);
    }
    for (const seloAceite of [undefined, 'forjado', selo.slice(1)]) {
        const d = montar();
        await assert.rejects(d.aceitar({ ...marcado, seloAceite }), { httpStatus: 409, message: /mudaram desde que você abriu/ });
        assert.equal(inseridos(d.tx).length, 0);
    }
    // O cadastro é lido em FOR SHARE no aceite (não muda até o commit) e sem trava na consulta.
    const cadastro = (x: ReturnType<typeof montar>) => x.tx.executados.filter((q) => /FROM plataforma_empresas_cadastro/.test(q.sql)).map((q) => /FOR SHARE/.test(q.sql));
    const e = montar();
    await e.consultar();
    await e.aceitar(marcado);
    assert.deepEqual(cadastro(e), [false, true]);
});

test('destinatário com vínculo ativo de outro papel: 409 antes de gravar a declaração em nome da empresa', async () => {
    const c = montar({ vinculo: { id: 'm0', status: 'ATIVA', papel: 'ADMINISTRATIVO' } });
    await assert.rejects(c.aceitar(marcado), { code: 'CONFLITO', httpStatus: 409, message: /outro nível/ });
    assert.equal(inseridos(c.tx).length, 0);
    assert.ok(!c.tx.executados.some((q) => /UPDATE memberships|UPDATE convites_acesso SET status/.test(q.sql)));
    assert.equal(c.auditoria.filter((a) => a.acao === 'CONVITE_ACEITO').length, 0);
    assert.equal(c.emails.length, 0);
    // Vínculo PENDENTE vira o papel do convite: segue normal.
    const p = montar({ vinculo: { id: 'm0', status: 'PENDENTE', papel: 'ADMINISTRATIVO' } });
    assert.equal(((await p.aceitar(marcado)) as { aceito: boolean }).aceito, true);
    assert.equal(inseridos(p.tx).length, 2);
});

test('auditoria do aceite falha depois dos INSERTs: transação inteira desfeita, nada enviado', async () => {
    const c = montar({ falhaAuditoria: ['ACEITE_EMPRESA_COMPROVANTE_PENDENTE'] });
    await assert.rejects(c.aceitar(marcado), /auditoria indisponível/);
    assert.equal(inseridos(c.tx).length, 2, 'os INSERTs aconteceram antes da falha');
    assert.equal(c.commits(), 0);
    assert.equal(c.rollbacks(), 1);
    assert.equal(c.auditoria.length, 0);
    assert.equal(c.emails.length, 0);
});

test('resultado do comprovante não grava nem na segunda tentativa: o aceite vale, a pendência segue aberta e o aviso não traz dado pessoal', async () => {
    const c = montar({ falhaAuditoria: ['ACEITE_EMPRESA_COMPROVANTE'] });
    const avisos: string[] = [];
    const original = console.warn;
    console.warn = (m: string) => { avisos.push(String(m)); };
    try {
        const r = await c.aceitar(marcado) as { aceito: boolean; aceiteEmpresa: { comprovante: { enviado: boolean } } };
        assert.equal(r.aceito, true);
        assert.equal(r.aceiteEmpresa.comprovante.enviado, true);
    }
    finally { console.warn = original; }
    assert.deepEqual(c.auditoria.map((a) => a.acao), ['CONVITE_ACEITO', 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE']);
    assert.equal(c.rollbacks(), 2, 'duas tentativas de gravar o resultado');
    assert.equal(avisos.length, 1);
    assert.doesNotMatch(avisos[0], /rep@|example|Buffet|11\.222|senha/i);
});

test('reenvio depois de sucesso não chama o provedor de novo; depois de falha envia com a mesma chave e o que ficou gravado', async () => {
    const reprocessar = (deps: unknown) => mod.processarComprovanteAceite(deps as never, 'c1' as never, ctx as never,
        { origem: 'PAINEL_DESENVOLVEDOR', atorTipo: 'USUARIO', usuarioId: USUARIO } as never) as Promise<{ enviado: boolean } | null>;
    const c = montar();
    await c.aceitar(marcado);
    const auditadas = c.auditoria.length;
    assert.equal((await reprocessar(c.deps))!.enviado, true);
    assert.equal(c.emails.length, 1, 'já enviado: devolve o sucesso gravado sem novo envio');
    assert.equal(c.auditoria.length, auditadas);
    // Primeiro envio falhou; depois disso o nome da empresa mudou. O reenvio usa o nome e o instante gravados no aceite.
    const o: Cenario = { envioFalha: true };
    const f = montar(o);
    await f.aceitar(marcado);
    assert.equal(f.emails.length, 0);
    o.envioFalha = false;
    o.nomeEmpresa = 'Nome Novo Depois do Aceite';
    assert.equal((await reprocessar(f.deps))!.enviado, true);
    assert.equal(f.emails.length, 1);
    assert.equal(f.emails[0].idempotencia, 'aceite-convite:c1');
    assert.match(String(f.emails[0].assunto), /\(Buffet Sintético\)/);
    assert.ok(String(f.emails[0].texto).includes('03/12/2026'));
    const ultimo = f.auditoria.at(-1)!;
    assert.equal(ultimo.acao, 'ACEITE_EMPRESA_COMPROVANTE');
    assert.equal(ultimo.atorTipo, 'USUARIO');
    assert.equal((ultimo.dadosDepois as { enviado: boolean }).enviado, true);
    assert.equal((await reprocessar(f.deps))!.enviado, true);
    assert.equal(f.emails.length, 1, 'depois do sucesso, nada de novo envio');
    // Convite sem aceite pela empresa: nada a enviar.
    const comum = montar({ papel: 'ADMINISTRATIVO' });
    await comum.aceitar();
    assert.equal(await mod.processarComprovanteAceite(comum.deps as never, 'c1' as never, ctx as never, { origem: 'X', atorTipo: 'SISTEMA' } as never), null);
});

test('leitura do comprovante falha depois do commit: a resposta segue aceito, com o comprovante pendente', async () => {
    const c = montar({ falhaLeitura: true });
    const r = await c.aceitar(marcado) as { aceito: boolean; aceiteEmpresa: { registrado: boolean; comprovante: { enviado: boolean; destino: string; motivo?: string } } };
    assert.equal(r.aceito, true);
    assert.equal(r.aceiteEmpresa.registrado, true);
    assert.equal(r.aceiteEmpresa.comprovante.enviado, false);
    assert.equal(r.aceiteEmpresa.comprovante.destino, 'r***@example.invalid');
    assert.match(r.aceiteEmpresa.comprovante.motivo!, /reenviá-lo/);
    assert.equal(c.emails.length, 0);
    assert.deepEqual(c.auditoria.map((a) => a.acao), ['CONVITE_ACEITO', 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE']);
});

test('selo muda quando só o DPA muda (versão ou hash), com Termos, Privacidade e cadastro iguais', () => {
    const real = versaoVigente as (t: string) => { versao: string; hash: string };
    const comDpa = (dpa: { versao?: string; hash?: string }) => (carregarModulo('lib/acessos/aceite-empresa.ts', {
        'cadastro/documentos-legais': { versaoVigente: (t: string) => t === 'DPA' ? { ...real('DPA'), ...dpa } : real(t) },
    }, new Map()) as unknown as { seloDoAceite: (c: string, e: string, n: string, d: string) => string }).seloDoAceite('c1', 'Buffet Sintético', 'Buffet Sintético Ltda', '11222333000181');
    assert.equal(comDpa({}), selo);
    assert.notEqual(comDpa({ hash: '0'.repeat(64) }), selo);
    assert.notEqual(comDpa({ versao: '9.9' }), selo);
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
        razaoSocial: 'Buffet Sintético Ltda', documento: { rotulo: 'CNPJ', texto: '11.222.333/0001-81' }, bloqueio: null, selo,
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
