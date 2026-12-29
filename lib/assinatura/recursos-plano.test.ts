import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';
import type { DbExecutor } from '../db/contracts';

const empresa = '11111111-1111-4111-8111-111111111111';
type Mod = {
    recursoIncluido(tx: DbExecutor, id: string, recurso: 'FINANCEIRO_COMPLETO'): Promise<boolean>;
    exigirRecursoPlano(tx: DbExecutor, id: string, recurso: 'FINANCEIRO_COMPLETO'): Promise<void>;
};
function cenario(plano: string | null, instalado = true, isenta = false) {
    const mod = carregarModulo('lib/assinatura/recursos-plano.ts', {
        'assinatura/ofertas': { schemaPlanosInstalado: async () => instalado, empresaIsenta: async () => isenta },
    }) as Mod;
    const tx = executorFalso([[/SELECT c.plano/, () => plano ? [{ plano }] : []]]);
    return { mod, tx: tx as unknown as DbExecutor & typeof tx };
}

test('financeiro completo: Essencial recusa no servidor; Profissional e Premium incluem', async () => {
    const { mod, tx } = cenario('ESSENCIAL');
    await assert.rejects(mod.exigirRecursoPlano(tx, empresa, 'FINANCEIRO_COMPLETO'), (e: { code: string; httpStatus: number }) =>
        e.code === 'RECURSO_FORA_DO_PLANO' && e.httpStatus === 403);
    assert.ok(tx.executados.every(q => q.params[0] === empresa));
    assert.match(tx.executados[0].sql, /estado='CONFIRMADA'/);
    for (const plano of ['PROFISSIONAL', 'PREMIUM']) {
        const c = cenario(plano);
        assert.equal(await c.mod.recursoIncluido(c.tx, empresa, 'FINANCEIRO_COMPLETO'), true);
        await c.mod.exigirRecursoPlano(c.tx, empresa, 'FINANCEIRO_COMPLETO');
    }
});

test('matriz de planos (29/11/2026): Wall-e no Profissional e no Premium, Essencial sem; os outros recursos como antes', async () => {
    const { RECURSOS_POR_PLANO, planoIncluiRecurso } = await import('./recursos-plano.ts');
    const esperado = {
        FINANCEIRO_COMPLETO: { essencial: false, profissional: true, premium: true },
        ORCAMENTO_ONLINE: { essencial: false, profissional: true, premium: true },
        MARKETING: { essencial: false, profissional: true, premium: true },
        ATENDIMENTO_WHATSAPP: { essencial: false, profissional: true, premium: true },
        ATENDIMENTO_AUDIO: { essencial: false, profissional: true, premium: true },
        EQUIPE_CONVITES: { essencial: false, profissional: true, premium: true },
    } as const;
    assert.deepEqual(Object.keys(RECURSOS_POR_PLANO).sort(), Object.keys(esperado).sort());
    for (const [recurso, planos] of Object.entries(esperado)) for (const [plano, inclui] of Object.entries(planos))
        assert.equal(planoIncluiRecurso(plano as 'essencial', recurso as 'MARKETING'), inclui, `${recurso} no ${plano}`);
});

test('teste, legado, isenção e schema ausente preservam o recurso', async () => {
    for (const [plano, instalado, isenta] of [[null, true, false], ['ESSENCIAL', true, true], ['ESSENCIAL', false, false]] as const) {
        const { mod, tx } = cenario(plano, instalado, isenta);
        assert.equal(await mod.recursoIncluido(tx, empresa, 'FINANCEIRO_COMPLETO'), true);
        if (isenta || !instalado) assert.equal(tx.executados.length, 0);
    }
});

test('plano desconhecido falha fechado, sem conceder recurso pago', async () => {
    const { mod, tx } = cenario('OURO');
    await assert.rejects(mod.recursoIncluido(tx, empresa, 'FINANCEIRO_COMPLETO'), { code: 'PLANOS_NAO_DISPONIVEIS' });
});

test('isolamento: o plano consultado é sempre o da empresa comprovada; uma empresa não herda o plano da outra', async () => {
    const outra = '22222222-2222-4222-8222-222222222222';
    const mod = carregarModulo('lib/assinatura/recursos-plano.ts', {
        'assinatura/ofertas': { schemaPlanosInstalado: async () => true, empresaIsenta: async () => false },
    }) as Mod;
    const tx = executorFalso([[/SELECT c.plano/, (p) => [{ plano: p[0] === empresa ? 'ESSENCIAL' : 'PROFISSIONAL' }]]]) as unknown as DbExecutor & { executados: Array<{ params: unknown[] }> };
    assert.equal(await mod.recursoIncluido(tx, empresa, 'FINANCEIRO_COMPLETO'), false);
    assert.equal(await mod.recursoIncluido(tx, outra, 'FINANCEIRO_COMPLETO'), true);
    assert.deepEqual(tx.executados.map((q) => q.params[0]), [empresa, outra]);
});

test('serviço: sem o recurso, painel e festa não leem nem materializam contas a pagar; com o recurso, inalterados', async () => {
    const { painelGeral, financeiroDaFesta } = await import('../financeiro/servico.ts');
    const banco = () => {
        const sqls: string[] = [];
        const tx = { async query(sql: string) { sqls.push(sql); return { rows: [], rowCount: 0 }; } } as unknown as DbExecutor;
        return { tx, tocouContas: () => sqls.some((s) => /financeiro_contas_pagar/.test(s)) };
    };
    const essencial = banco();
    const painel = await painelGeral(essencial.tx, empresa, '2026-10-10', false);
    assert.equal(painel.financeiroCompleto, false);
    assert.equal(painel.numeros.aPagarCentavos, 0);
    const festa = await financeiroDaFesta(essencial.tx, empresa, '33333333-3333-4333-8333-333333333333', '2026-10-10', false);
    assert.equal(festa.despesasIncluidas, false);
    assert.equal(festa.custosCentavos, null);
    assert.deepEqual(festa.despesas, []);
    assert.equal(essencial.tocouContas(), false);
    const completo = banco();
    assert.equal((await painelGeral(completo.tx, empresa, '2026-10-10')).financeiroCompleto, true);
    assert.equal((await financeiroDaFesta(completo.tx, empresa, '33333333-3333-4333-8333-333333333333', '2026-10-10')).despesasIncluidas, true);
    assert.equal(completo.tocouContas(), true);
});

test('cobertura: todo caminho de contas a pagar, fluxo e relatórios passa pela barreira do plano no servidor', () => {
    const fonte = (arquivo: string) => readFileSync(arquivo, 'utf8');
    for (const rota of ['app/api/admin/financeiro/fluxo-caixa/route.ts', 'app/api/admin/financeiro/relatorios/route.ts'])
        assert.match(fonte(rota), /consultarFinanceiro\([\s\S]*"FINANCEIRO_COMPLETO"\)/, rota);
    const pagar = fonte('app/api/admin/financeiro/contas-pagar/route.ts');
    assert.match(pagar, /\}\), "FINANCEIRO_COMPLETO"\);/, 'GET contas a pagar');
    assert.match(pagar, /withTenantTransaction\(sessao, null, async \(tx, tenant\) => \{\s*const empresaId = tenant\.empresaComprovada;\s*await exigirRecursoPlano\(tx, empresaId, "FINANCEIRO_COMPLETO"\);/, 'POST contas a pagar');
    const festa = fonte('app/api/admin/festas/[festaId]/financeiro/route.ts');
    assert.match(festa, /await exigirRecursoPlano\(tx, tenant\.empresaComprovada, "FINANCEIRO_COMPLETO"\);\s*return criarContaPagar/, 'despesa da festa');
    assert.match(festa, /financeiroDaFesta\([^;]*?await recursoIncluido\(tx, tenant\.empresaComprovada, "FINANCEIRO_COMPLETO"\)\)/, 'leitura da festa');
    assert.match(fonte('app/api/admin/dashboard/route.ts'), /painelGeral\([^;]*?await recursoIncluido\(tx, tenant\.empresaComprovada, "FINANCEIRO_COMPLETO"\)\)/, 'dashboard');
    assert.match(fonte('app/api/admin/financeiro/route.ts'), /recursoIncluido\(tx, empresaId, "FINANCEIRO_COMPLETO"\)/, 'visão geral');
    const ia = fonte('app/api/admin/inteligencia/operacoes/composicao.ts');
    assert.equal((ia.match(/await exigirRecursoPlano\(tx, empresaId, "FINANCEIRO_COMPLETO"\)/g) ?? []).length, 2, 'ação IA: revisão e execução');
    assert.match(fonte('app/api/admin/inteligencia/dependencias.ts'), /recursos: \{ financeiroCompleto: \(tx, empresaId\) => recursoIncluido\(tx, empresaId, "FINANCEIRO_COMPLETO"\) \}/);
    // Nenhuma outra rota chama os serviços do financeiro completo sem passar por aqui.
    const servicos = /\b(listarContasPagar|pagoNoPeriodo|fluxoCaixa|relatorio|criarContaPagar|editarContaPagar|pagarConta|cancelarConta|painelGeral|financeiroDaFesta)\(/;
    const conhecidas = new Set(['app/api/admin/financeiro/route.ts', 'app/api/admin/financeiro/contas-pagar/route.ts', 'app/api/admin/financeiro/fluxo-caixa/route.ts',
        'app/api/admin/financeiro/relatorios/route.ts', 'app/api/admin/festas/[festaId]/financeiro/route.ts', 'app/api/admin/dashboard/route.ts']);
    const rotas = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? rotas(`${dir}/${e.name}`) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [`${dir}/${e.name}`] : []);
    const fora = rotas('app').filter((arquivo) => servicos.test(fonte(arquivo)) && !conhecidas.has(arquivo) && arquivo !== 'app/api/admin/inteligencia/operacoes/composicao.ts');
    assert.deepEqual(fora, []);
});
test('M02-F2 r6 (P2 do Astra): direito COMPROVADO aos convites da equipe: sem informação não concede', async () => {
    type Comprovado = {
        direitoComprovado(tx: DbExecutor, id: string, recurso: 'EQUIPE_CONVITES'): Promise<boolean>;
        exigirDireitoComprovado(tx: DbExecutor, id: string, recurso: 'EQUIPE_CONVITES'): Promise<void>;
        recursoIncluido(tx: DbExecutor, id: string, recurso: 'EQUIPE_CONVITES'): Promise<boolean>;
    };
    const caso = (c: { instalado?: boolean; isenta?: boolean; origem?: boolean; plano?: string | null; teste?: boolean | null }) => {
        const dubles = { schemaPlanosInstalado: async () => c.instalado ?? true, empresaIsenta: async () => c.isenta ?? false };
        const mod = carregarModulo('lib/assinatura/recursos-plano.ts', { 'assinatura/ofertas': dubles }) as Comprovado;
        const tx = executorFalso([
            [/codigo='kidmais'/, () => [{ origem: c.origem ?? false }]],
            [/SELECT c.plano/, () => c.plano ? [{ plano: c.plano }] : []],
            [/situacao='TESTE' AND teste_fim > clock_timestamp\(\)/, () => c.teste === null || c.teste === undefined ? [] : [{ teste: c.teste }]],
        ]);
        return { mod, tx: tx as unknown as DbExecutor & typeof tx };
    };
    const tabela: Array<[string, Parameters<typeof caso>[0], boolean]> = [
        ['schema comercial ausente', { instalado: false, plano: 'PREMIUM' }, false],
        ['isenta', { isenta: true, plano: 'ESSENCIAL' }, true],
        ['empresa de origem (kidmais sem assinatura)', { origem: true }, true],
        ['contrato Essencial', { plano: 'ESSENCIAL', teste: true }, false],
        ['contrato Profissional', { plano: 'PROFISSIONAL' }, true],
        ['contrato Premium', { plano: 'PREMIUM' }, true],
        ['teste em curso', { teste: true }, true],
        ['teste vencido ou assinatura sem contrato', { teste: false }, false],
        ['nenhuma informação', {}, false],
    ];
    for (const [nome, c, esperado] of tabela) {
        const { mod, tx } = caso(c);
        assert.equal(await mod.direitoComprovado(tx, empresa, 'EQUIPE_CONVITES'), esperado, nome);
        assert.ok(tx.executados.every(q => q.params[0] === empresa), `${nome}: sempre a empresa comprovada`);
        if (esperado) await mod.exigirDireitoComprovado(tx, empresa, 'EQUIPE_CONVITES');
        else await assert.rejects(mod.exigirDireitoComprovado(tx, empresa, 'EQUIPE_CONVITES'), (e: { code: string; httpStatus: number; message: string }) =>
            e.code === 'RECURSO_FORA_DO_PLANO' && e.httpStatus === 403 && /Profissional e Premium com a assinatura confirmada/.test(e.message) && !/No seu plano/.test(e.message) && /continuam guardados/.test(e.message), nome);
    }
    // A diferença para a regra geral: sem contrato confirmado, recursoIncluido concede e direitoComprovado não.
    const sem = caso({});
    assert.equal(await sem.mod.recursoIncluido(sem.tx, empresa, 'EQUIPE_CONVITES'), true);
    assert.equal(await sem.mod.direitoComprovado(sem.tx, empresa, 'EQUIPE_CONVITES'), false);
    // Plano desconhecido falha fechado (503), nunca concede.
    const ouro = caso({ plano: 'OURO' });
    await assert.rejects(ouro.mod.direitoComprovado(ouro.tx, empresa, 'EQUIPE_CONVITES'), { code: 'PLANOS_NAO_DISPONIVEIS' });
    // A exceção de origem exige o código kidmais E nenhuma linha de assinatura, na mesma consulta.
    const fonte = readFileSync('lib/assinatura/recursos-plano.ts', 'utf8');
    assert.match(fonte, /e\.codigo='kidmais'\s+AND NOT EXISTS \(SELECT 1 FROM empresa_assinaturas a WHERE a\.empresa_id=e\.id\)/);
});
