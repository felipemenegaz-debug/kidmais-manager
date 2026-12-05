import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';

/**
 * U1 (138): conceder/revogar unidades pelo painel do desenvolvedor e a ficha (plano técnico simplificado §4, §6 e §10).
 * Banco falso com estado: a linha da 138 vive em memória; UPDATE só casa com a revisão informada.
 */
const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const DEV = '00000000-0000-4000-8000-000000000001';
const LIGADA = { UNIDADES_MULTIPLAS: 'true' };
const agoraIso = () => new Date().toISOString();
const sessao = (reautenticadoHaMin = 1) => ({
    id: 's', usuario_id: DEV, papel: 'ADMINISTRATIVO', consultado_em: agoraIso(),
    autenticado_em: new Date(Date.now() - reautenticadoHaMin * 60_000).toISOString(),
});
const ctx = { requestId: 'r', ip: null, userAgent: null };

type Linha = { pode_criar: boolean; unidades_autorizadas: number; revisao: number };
type Opcoes = {
    dev?: boolean; empresa?: boolean; tabela?: boolean; linha?: Linha | null; isenta?: boolean;
    assinatura?: null | { situacao: string; teste_fim?: string | null; plano?: string | null };
    erroNaSondagem?: boolean; erroNaAssinatura?: boolean;
};
function servico(o: Opcoes = {}) {
    const estado = { linha: o.linha ?? null as Linha | null };
    const auditorias: Array<Record<string, unknown>> = [];
    const banco = executorFalso([
        [/FROM plataforma_desenvolvedores/, () => (o.dev ?? true) ? [{ id: 'd' }] : []],
        [/ AS agora$/, () => [{ agora: agoraIso() }]],
        [/to_regclass\('public\.empresa_unidades_liberacao'\)/, () => [{ ok: o.tabela ?? true }]],
        [/FOR UPDATE OF e/, () => (o.empresa ?? true) ? [{ id: EMPRESA, codigo: 'x', nome: 'X', status: 'ATIVA' }] : []],
        [/^UPDATE empresa_unidades_liberacao/, (p) => {
            if (!estado.linha || estado.linha.revisao !== p[5]) return [];
            estado.linha = { pode_criar: p[1] as boolean, unidades_autorizadas: p[2] as number, revisao: estado.linha.revisao + 1 };
            return [estado.linha];
        }],
        [/^INSERT INTO empresa_unidades_liberacao/, (p) => {
            estado.linha = { pode_criar: p[1] as boolean, unidades_autorizadas: p[2] as number, revisao: 1 };
            return [estado.linha];
        }],
        [/FROM empresa_unidades_liberacao WHERE/, () => estado.linha ? [{ ...estado.linha, atualizado_em: '2026-11-30T11:00:00.000Z' }] : []],
        [/to_regclass\('public\.empresa_assinaturas'\)/,() => [{ ok: true }]],
        [/AS instalado074/, () => [{ instalado074: true }]],
        [/AS instalado/, () => [{ instalado: true }]],
        [/FROM assinatura_isencoes/, () => [{ isenta: o.isenta ?? false }]],
        [/FROM empresa_assinaturas a/, () => o.assinatura ? [{ teste_fim: null, plano: null, ...o.assinatura }] : []],
        [/FROM estabelecimentos/, () => [{ n: '1' }]],
    ]);
    const original = banco.query.bind(banco);
    banco.query = async (sql: string, params: unknown[] = []) => {
        const falha = (o.erroNaSondagem && /FROM empresa_unidades_liberacao WHERE/.test(sql) && !/^(UPDATE|INSERT)/.test(sql))
            || (o.erroNaAssinatura && /FROM empresa_assinaturas a/.test(sql));
        if (falha) { banco.executados.push({ sql, params }); throw Object.assign(new Error('permissão negada'), { code: '42501', severity: 'ERROR' }); }
        return original(sql, params);
    };
    const deps = { withTransaction: async (w: (t: typeof banco) => Promise<unknown>) => w(banco), registrarAuditoria: async (a: Record<string, unknown>) => { auditorias.push(a); } };
    const mod = carregarModulo('lib/desenvolvedor/empresas.ts', { 'db/postgres': { db: () => banco, withTransaction: deps.withTransaction } }) as {
        alterarUnidadesEmpresa: (s: unknown, id: string, r: unknown, c: unknown, d: unknown, env?: unknown) => Promise<{ podeCriar: boolean; unidades: number; revisao: number }>;
        MENSAGEM_UNIDADES_SITUACAO: string;
    };
    return {
        alterar: (raw: unknown, env: Record<string, string> = LIGADA, s = sessao()) => mod.alterarUnidadesEmpresa(s, EMPRESA, raw, ctx, deps, env),
        mod, banco, auditorias, estado,
    };
}
const PREMIUM = { situacao: 'ATIVA', plano: 'premium' };
const conceder = (revisao: number, unidades = 2, motivo = 'Cliente com duas casas') => ({ operacao: 'conceder', revisao, unidades, motivo });
const revogar = (revisao: number, motivo = 'Encerrou a segunda casa') => ({ operacao: 'revogar', revisao, motivo });
async function codigo(p: Promise<unknown>) {
    try { await p; return 'OK'; }
    catch (e) {
        const x = e as { code?: string; httpStatus?: number; issues?: unknown };
        if (x.issues) return 'ZOD';
        return `${x.code}:${x.httpStatus}`;
    }
}
const escritas = (b: ReturnType<typeof servico>['banco']) => b.executados.filter((e) => /^(UPDATE|INSERT INTO) empresa_unidades_liberacao/.test(e.sql));

test('não desenvolvedor: 404 antes de qualquer leitura da 138', async () => {
    const s = servico({ dev: false, assinatura: PREMIUM });
    assert.equal(await codigo(s.alterar(conceder(0))), 'NAO_ENCONTRADO:404');
    assert.ok(!s.banco.executados.some((e) => /empresa_unidades_liberacao/.test(e.sql)));
});

test('senha não recente: 403 antes da chave e da 138', async () => {
    const s = servico({ assinatura: PREMIUM });
    assert.equal(await codigo(s.alterar(conceder(0), LIGADA, sessao(6))), 'REAUTENTICACAO:403');
    assert.ok(!s.banco.executados.some((e) => /empresa_unidades_liberacao/.test(e.sql)));
});

test('chave desligada: 409 UNIDADES_DESLIGADAS sem tocar na 138', async () => {
    for (const env of [{}, { UNIDADES_MULTIPLAS: 'false' }, { UNIDADES_MULTIPLAS: 'TRUE' }]) {
        const s = servico({ assinatura: PREMIUM });
        assert.equal(await codigo(s.alterar(conceder(0), env as Record<string, string>)), 'UNIDADES_DESLIGADAS:409');
        assert.ok(!s.banco.executados.some((e) => /empresa_unidades_liberacao/.test(e.sql)));
    }
});

test('sondagem antes da trava: tabela ausente ou leitura recusada → 409 NAO_DISPONIVEIS sem FOR UPDATE', async () => {
    for (const o of [{ tabela: false }, { erroNaSondagem: true }]) {
        const s = servico({ assinatura: PREMIUM, ...o });
        assert.equal(await codigo(s.alterar(conceder(0))), 'UNIDADES_NAO_DISPONIVEIS:409', JSON.stringify(o));
        assert.ok(!s.banco.executados.some((e) => /FOR UPDATE OF e/.test(e.sql)), 'nunca espera a trava quando a 138 não responde');
        assert.equal(escritas(s.banco).length, 0);
    }
});

test('ordem: sondagem protegida → trava da empresa → releitura da linha → escrita → auditoria', async () => {
    const s = servico({ assinatura: PREMIUM });
    await s.alterar(conceder(0));
    const sql = s.banco.executados.map((e) => e.sql);
    const i = (re: RegExp) => sql.findIndex((x) => re.test(x));
    assert.ok(i(/SAVEPOINT kidmais_unidades/) < i(/FOR UPDATE OF e/));
    assert.ok(i(/RELEASE SAVEPOINT kidmais_unidades/) < i(/FOR UPDATE OF e/));
    assert.ok(i(/FOR UPDATE OF e/) < i(/^SELECT pode_criar, unidades_autorizadas, revisao FROM empresa_unidades_liberacao/));
    assert.ok(i(/^SELECT pode_criar, unidades_autorizadas, revisao FROM/) < i(/^INSERT INTO empresa_unidades_liberacao/));
});

test('empresa inexistente: 404 depois da sondagem, sem escrita', async () => {
    const s = servico({ empresa: false, assinatura: PREMIUM });
    assert.equal(await codigo(s.alterar(conceder(0))), 'NAO_ENCONTRADO:404');
    assert.equal(escritas(s.banco).length, 0);
});

test('revisões: 0→1 (insere), 1→2 (altera), revogar 2→3 mantendo o número; revogar de novo → SEM_LIBERACAO', async () => {
    const s = servico({ assinatura: PREMIUM });
    assert.deepEqual(await s.alterar(conceder(0, 2)), { podeCriar: true, unidades: 2, revisao: 1 });
    assert.deepEqual(await s.alterar(conceder(1, 51)), { podeCriar: true, unidades: 51, revisao: 2 });
    assert.deepEqual(await s.alterar(revogar(2)), { podeCriar: false, unidades: 51, revisao: 3 });
    assert.equal(await codigo(s.alterar(revogar(3))), 'UNIDADES_SEM_LIBERACAO:409');
    assert.deepEqual(s.auditorias.map((a) => a.acao), ['EMPRESA_UNIDADES_LIBERADAS', 'EMPRESA_UNIDADES_LIBERADAS', 'EMPRESA_UNIDADES_REVOGADAS']);
    assert.deepEqual(s.auditorias[2].dadosAntes, { podeCriar: true, unidades: 51, revisao: 2 });
    assert.deepEqual(s.auditorias[2].dadosDepois, { podeCriar: false, unidades: 51, revisao: 3, empresaId: EMPRESA, resultado: 'SUCESSO' });
    assert.equal(s.auditorias[0].dadosAntes, null, 'primeira liberação não tinha linha');
    assert.equal(s.auditorias[0].justificativa, 'Cliente com duas casas');
    const update = escritas(s.banco).find((e) => /^UPDATE/.test(e.sql))!;
    assert.match(update.sql, /revisao = revisao \+ 1/);
    assert.match(update.sql, /WHERE empresa_id = \$1::uuid AND revisao = \$6/);
});

test('revogar sem linha: SEM_LIBERACAO; reativar depois de revogar volta a ligar', async () => {
    assert.equal(await codigo(servico({ assinatura: PREMIUM }).alterar(revogar(0))), 'UNIDADES_SEM_LIBERACAO:409');
    const s = servico({ assinatura: PREMIUM, linha: { pode_criar: false, unidades_autorizadas: 3, revisao: 4 } });
    assert.deepEqual(await s.alterar(conceder(4, 3)), { podeCriar: true, unidades: 3, revisao: 5 });
});

test('duas abas e POST repetido: a revisão velha recebe 409 REVISAO_ALTERADA e não grava', async () => {
    const s = servico({ assinatura: PREMIUM });
    await s.alterar(conceder(0, 2));
    assert.equal(await codigo(s.alterar(conceder(0, 3))), 'UNIDADES_REVISAO_ALTERADA:409', 'segunda aba');
    assert.equal(await codigo(s.alterar(conceder(0, 2))), 'UNIDADES_REVISAO_ALTERADA:409', 'POST repetido');
    assert.equal(await codigo(s.alterar(conceder(5, 2))), 'UNIDADES_REVISAO_ALTERADA:409', 'revisão do futuro');
    assert.equal(escritas(s.banco).length, 1);
    assert.equal(s.estado.linha?.unidades_autorizadas, 2);
});

test('UPDATE que não casa (corrida depois da releitura): 409 e sem auditoria', async () => {
    const s = servico({ assinatura: PREMIUM, linha: { pode_criar: true, unidades_autorizadas: 2, revisao: 1 } });
    const original = s.banco.query;
    s.banco.query = async (sql: string, params: unknown[] = []) => /^UPDATE empresa_unidades_liberacao/.test(sql) ? (s.banco.executados.push({ sql, params }), { rows: [], rowCount: 0 }) : original(sql, params);
    assert.equal(await codigo(s.alterar(conceder(1, 3))), 'UNIDADES_REVISAO_ALTERADA:409');
    assert.equal(s.auditorias.length, 0);
});

test('situação que não concede: Essencial, Profissional, teste vencido, sem assinatura → 409 com a mensagem', async () => {
    const casos = [{ situacao: 'ATIVA', plano: 'essencial' }, { situacao: 'ATIVA', plano: 'profissional' },
        { situacao: 'TESTE', teste_fim: '2026-01-01T00:00:00.000Z' }, { situacao: 'EM_ATRASO' }, null];
    for (const assinatura of casos) {
        const s = servico({ assinatura });
        try { await s.alterar(conceder(0)); assert.fail('devia recusar'); }
        catch (e) {
            assert.equal((e as { code: string }).code, 'UNIDADES_SITUACAO_NAO_PERMITE', JSON.stringify(assinatura));
            assert.equal((e as Error).message, s.mod.MENSAGEM_UNIDADES_SITUACAO);
        }
        assert.equal(escritas(s.banco).length, 0);
    }
});

test('situações que concedem: isenta (mesmo com Essencial), teste vigente e Premium', async () => {
    const futuro = new Date(Date.now() + 86_400_000).toISOString();
    for (const o of [{ isenta: true, assinatura: { situacao: 'ATIVA', plano: 'essencial' } }, { assinatura: { situacao: 'TESTE', teste_fim: futuro } }, { assinatura: PREMIUM }])
        assert.equal((await servico(o).alterar(conceder(0)))?.podeCriar, true, JSON.stringify(o));
});

test('revogar não depende da situação comercial (Essencial pode ter a liberação revogada)', async () => {
    const s = servico({ assinatura: { situacao: 'ATIVA', plano: 'essencial' }, linha: { pode_criar: true, unidades_autorizadas: 2, revisao: 1 } });
    assert.deepEqual(await s.alterar(revogar(1)), { podeCriar: false, unidades: 2, revisao: 2 });
});

test('INDISPONIVEL depois de a linha ler bem (assinatura recusada): 409 NAO_DISPONIVEIS, sem escrita', async () => {
    const s = servico({ assinatura: PREMIUM, erroNaAssinatura: true });
    assert.equal(await codigo(s.alterar(conceder(0))), 'UNIDADES_NAO_DISPONIVEIS:409');
    assert.equal(escritas(s.banco).length, 0);
});

test('conceder nunca grava pode_criar = false', async () => {
    const s = servico({ assinatura: PREMIUM, linha: { pode_criar: false, unidades_autorizadas: 2, revisao: 1 } });
    await s.alterar(conceder(1, 2));
    await s.alterar(conceder(2, 4));
    for (const e of escritas(s.banco)) assert.equal(e.params[1], true);
});

test('validação: unidades 51 e 2147483647 aceitas; 0, 2147483648, fração e texto → 400; motivo aparado medido em pontos', async () => {
    assert.equal((await servico({ assinatura: PREMIUM }).alterar(conceder(0, 2147483647))).unidades, 2147483647);
    for (const unidades of [0, -1, 2147483648, 1.5, '2'])
        assert.equal(await codigo(servico({ assinatura: PREMIUM }).alterar({ ...conceder(0), unidades })), 'ZOD', String(unidades));
    for (const motivo of ['   abc   ', '    ', 'x'.repeat(251), '🎉'.repeat(251), 42])
        assert.equal(await codigo(servico({ assinatura: PREMIUM }).alterar({ ...conceder(0), motivo })), 'ZOD', String(motivo));
    const s = servico({ assinatura: PREMIUM });
    await s.alterar({ ...conceder(0), motivo: '  ok 🎉🎉  ' });
    assert.equal(escritas(s.banco)[0].params[4], 'ok 🎉🎉', 'grava o motivo normalizado');
    assert.equal(s.auditorias[0].justificativa, 'ok 🎉🎉');
    await servico({ assinatura: PREMIUM }).alterar({ ...conceder(0), motivo: '🎉'.repeat(250) });
    await servico({ assinatura: PREMIUM }).alterar({ ...conceder(0), motivo: 'x'.repeat(250) });
    assert.equal(await codigo(servico({ assinatura: PREMIUM }).alterar({ ...conceder(0), motivo: '🎉'.repeat(251) })), 'ZOD');
    for (const extra of [{ ...conceder(0), podeCriar: false }, { ...revogar(0), unidades: 2 }, { operacao: 'apagar', revisao: 0, motivo: 'motivo ok' }, { ...conceder(-1) }, { ...conceder(2147483647) }])
        assert.equal(await codigo(servico({ assinatura: PREMIUM }).alterar(extra)), 'ZOD', JSON.stringify(extra));
});

test('auditoria: concessão com o motivo MÁXIMO e revogação → a justificativa da 1ª ação é o texto normalizado inteiro', async () => {
    // Pior caso: 250 pontos fora do plano básico (500 unidades UTF-16), com bordas que a normalização remove. Passa pela
    // auditarPainel real (sanitizarAuditoria corta acima de 500 unidades); a linha da 138 é sobrescrita pela revogação.
    const maximo = '🎉'.repeat(249) + '👍';
    const s = servico({ assinatura: PREMIUM });
    await s.alterar(conceder(0, 2, `  ${maximo}　\n`));
    await s.alterar(revogar(1, 'Encerrou a segunda casa'));
    assert.equal(s.auditorias.length, 2);
    assert.equal(s.auditorias[0].acao, 'EMPRESA_UNIDADES_LIBERADAS');
    assert.equal(s.auditorias[0].justificativa, maximo, 'a 1ª justificativa chega inteira, sem corte nem marcador');
    assert.equal((s.auditorias[0].justificativa as string).length, 500);
    assert.equal(s.auditorias[1].justificativa, 'Encerrou a segunda casa');
    assert.equal(escritas(s.banco)[0].params[4], maximo, 'a liberação gravou o mesmo texto');
});

test('a validação acontece antes da transação (nenhuma consulta com corpo inválido)', async () => {
    const s = servico({ assinatura: PREMIUM });
    await codigo(s.alterar({ operacao: 'conceder' }));
    assert.equal(s.banco.executados.length, 0);
});

test('[r3 P3] motivo com U+0000 (4 letras + NUL, e NUL no meio): recusa de validação antes da transação', async () => {
    for (const motivo of ['abcd\u0000', 'Motivo\u0000com nulo', '\u0000abcde']) {
        for (const pedido of [conceder(0, 2, motivo), revogar(1, motivo)]) {
            const s = servico({ assinatura: PREMIUM });
            assert.equal(await codigo(s.alterar(pedido)), 'ZOD', JSON.stringify(pedido));
            assert.equal(s.banco.executados.length, 0, 'nenhuma consulta (nem BEGIN nem sondagem)');
            assert.equal(s.auditorias.length, 0);
        }
    }
    // Controle: o mesmo texto sem o U+0000 passa.
    assert.equal((await servico({ assinatura: PREMIUM }).alterar(conceder(0, 2, 'abcde'))).unidades, 2);
});
