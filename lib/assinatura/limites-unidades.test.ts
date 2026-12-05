import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';

/**
 * U1 (138): resolvedor de unidades, só leitura, dentro de UM savepoint. Cobre o plano técnico simplificado §6 e §10:
 * isenção antes da linha de assinatura, contrato por plano, teste vigente/vencido no mesmo instante do estado comercial,
 * uso mínimo 1, acima do plano, permiteCriar, savepoint (RELEASE, ROLLBACK TO + RELEASE, erro fatal propagado).
 */
const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const AGORA = '2026-11-30T12:00:00.000Z';
type Mod = {
    resolverUnidades: (tx: unknown, id: string, o?: unknown) => Promise<Record<string, unknown> | null>;
    sondarLiberacao: (tx: unknown, id: string) => Promise<unknown>;
    concede: (r: unknown) => boolean;
    unidadesLigadas: (env: Record<string, string | undefined>) => boolean;
    normalizarMotivo: (m: string) => string;
    tamanhoEmPontos: (m: string) => number;
    LIMITE_UNIDADES: Record<string, number | null>;
    LIMITE_UNIDADES_TESTE: number;
};
const mod = carregarModulo('lib/assinatura/limites-unidades.ts', {}) as unknown as Mod;

type Cenario = {
    tabela?: boolean; liberacao?: null | { pode_criar: boolean; unidades_autorizadas: number; revisao: number };
    planos?: boolean; isenta?: boolean; assinatura?: null | { situacao: string; teste_fim?: string | null; plano?: string | null };
    ativos?: number; erroEm?: RegExp; erro?: unknown;
    /**
     * Modelo da junção (achado 7 do Astra r1): a linha de empresa_assinaturas e as contratações, SEM plano pronto. O executor
     * falso aplica a junção pelas condições que o SQL de fato traz (contratação atual, mesma empresa, CONFIRMADA): se o SQL
     * perder uma delas, a oferta em aberto passa e o teste percebe.
     */
    modelo?: { situacao: string; teste_fim: string | null; contratacao_atual_id: string | null;
        contratacoes: Array<{ id: string; empresa_id: string; estado: 'EM_ABERTO' | 'CONFIRMADA' | 'CANCELADA'; plano: string }> };
};
function juntar(sql: string, m: NonNullable<Cenario['modelo']>) {
    const atual = /c.id = a.contratacao_atual_id/.test(sql);
    const mesma = /c.empresa_id = a.empresa_id/.test(sql);
    const confirmada = /c.estado = 'CONFIRMADA'/.test(sql);
    const c = m.contratacoes.find((x) => (!atual || x.id === m.contratacao_atual_id) && (!mesma || x.empresa_id === EMPRESA)
        && (!confirmada || x.estado === 'CONFIRMADA'));
    return [{ situacao: m.situacao, teste_fim: m.teste_fim, plano: c?.plano ?? null }];
}
function banco(c: Cenario = {}) {
    const { tabela = true, liberacao = null, planos = true, isenta = false, assinatura = null, ativos = 1 } = c;
    const b = executorFalso([
        [/to_regclass\('public\.empresa_unidades_liberacao'\)/, () => [{ ok: tabela }]],
        [/FROM empresa_unidades_liberacao WHERE/, () => liberacao ? [{ ...liberacao, atualizado_em: '2026-11-30T11:00:00.000Z' }] : []],
        [/AS instalado074/, () => [{ instalado074: planos }]],
        [/FROM assinatura_isencoes/, () => [{ isenta }]],
        [/FROM empresa_assinaturas a/, () => c.modelo ? juntar(b.executados.at(-1)!.sql, c.modelo) : assinatura ? [{ teste_fim: null, plano: null, ...assinatura }] : []],
        [/FROM estabelecimentos/, () => [{ n: String(ativos) }]],
    ]);
    if (c.erroEm) {
        const original = b.query.bind(b);
        b.query = async (sql: string, params: unknown[] = []) => {
            if (c.erroEm!.test(sql)) { b.executados.push({ sql, params }); throw c.erro; }
            return original(sql, params);
        };
    }
    return b;
}
const estado = (o: { instalado?: boolean; nivel?: string; agora?: string } = {}) => ({
    instalado: o.instalado ?? true, assinatura: null, excecoes: [], agora: o.agora ?? AGORA, acesso: { nivel: o.nivel ?? 'COMPLETO' },
});
const resolver = (b: ReturnType<typeof banco>, o: Record<string, unknown> = {}) => mod.resolverUnidades(b, EMPRESA, { estado: estado(o), ...o });
const erroPg = (code: string, severity = 'ERROR') => Object.assign(new Error('pg'), { code, severity });
const sqls = (b: ReturnType<typeof banco>) => b.executados.map((e) => e.sql);
const LIB = (unidades: number, pode = true, revisao = 1) => ({ pode_criar: pode, unidades_autorizadas: unidades, revisao });

test('chave UNIDADES_MULTIPLAS: só "true" exato liga', () => {
    assert.equal(mod.unidadesLigadas({ UNIDADES_MULTIPLAS: 'true' }), true);
    for (const v of [undefined, 'false', 'TRUE', '1', ' true', 'true ']) assert.equal(mod.unidadesLigadas({ UNIDADES_MULTIPLAS: v }), false, String(v));
    // Premium com 3 unidades (Felipe, 02/12/2026; antes, sem limite); o teste vigente continua com a constante (2, questão aberta).
    assert.deepEqual({ ...mod.LIMITE_UNIDADES }, { essencial: 1, profissional: 1, premium: 3 });
    assert.equal(mod.LIMITE_UNIDADES_TESTE, 2);
});

test('motivo: uma normalização (aparar) e medida em pontos de código, emoji conta 1', () => {
    assert.equal(mod.normalizarMotivo('   abc   '), 'abc');
    assert.equal(mod.normalizarMotivo('		a		'), 'a', 'tabs nas pontas');
    assert.equal(mod.normalizarMotivo('　 ﻿ a	b   '), 'a	b', 'espaços Unicode nas pontas; o tab do meio fica');
    assert.equal(mod.tamanhoEmPontos(mod.normalizarMotivo('   abc   ')), 3);
    assert.equal(mod.tamanhoEmPontos('ok 🎉🎉'), 5);
    assert.equal('ok 🎉🎉'.length, 7, 'length em UTF-16 seria diferente');
});

test('tabela 138 ausente: null, nada além da sondagem; sondarLiberacao devolve null', async () => {
    const b = banco({ tabela: false });
    assert.equal(await resolver(b), null);
    assert.ok(!sqls(b).some((s) => /FROM empresa_unidades_liberacao WHERE|empresa_assinaturas|estabelecimentos/.test(s)));
    assert.equal(await mod.sondarLiberacao(banco({ tabela: false }), EMPRESA), null);
    assert.deepEqual(await mod.sondarLiberacao(banco(), EMPRESA), { liberacao: null });
});

test('soComLinha sem linha: null sem ler assinatura nem contar unidades', async () => {
    const b = banco({ assinatura: { situacao: 'ATIVA', plano: 'premium' } });
    assert.equal(await resolver(b, { soComLinha: true }), null);
    assert.ok(!sqls(b).some((s) => /empresa_assinaturas|estabelecimentos/.test(s)));
});

test('estado comercial passado pronto: nenhuma leitura do relógio (AS agora)', async () => {
    const b = banco({ assinatura: { situacao: 'TESTE', teste_fim: '2026-12-01T00:00:00.000Z' } });
    await resolver(b);
    assert.ok(!sqls(b).some((s) => /AS agora/.test(s)));
});

test('savepoint: SAVEPOINT primeiro, RELEASE no fim, sem ROLLBACK TO no sucesso', async () => {
    const b = banco({ liberacao: LIB(2), assinatura: { situacao: 'ATIVA', plano: 'premium' } });
    await resolver(b);
    const s = sqls(b);
    assert.equal(s[0], 'SAVEPOINT kidmais_unidades');
    assert.equal(s.at(-1), 'RELEASE SAVEPOINT kidmais_unidades');
    assert.equal(s.filter((x) => /SAVEPOINT/.test(x)).length, 2);
    assert.ok(!s.some((x) => /ROLLBACK TO/.test(x)));
});

test('savepoint: erro com SQLSTATE → ROLLBACK TO + RELEASE e INDISPONIVEL (resolver e sondar)', async () => {
    for (const erroEm of [/FROM empresa_unidades_liberacao WHERE/, /FROM empresa_assinaturas a/, /FROM estabelecimentos/]) {
        const b = banco({ liberacao: LIB(2), assinatura: { situacao: 'ATIVA', plano: 'premium' }, erroEm, erro: erroPg('42501') });
        assert.deepEqual(await resolver(b), { estado: 'INDISPONIVEL' }, String(erroEm));
        assert.deepEqual(sqls(b).slice(-2), ['ROLLBACK TO SAVEPOINT kidmais_unidades', 'RELEASE SAVEPOINT kidmais_unidades']);
    }
    const s = banco({ erroEm: /FROM empresa_unidades_liberacao WHERE/, erro: erroPg('42501') });
    assert.equal(await mod.sondarLiberacao(s, EMPRESA), 'INDISPONIVEL');
    assert.deepEqual(sqls(s).slice(-2), ['ROLLBACK TO SAVEPOINT kidmais_unidades', 'RELEASE SAVEPOINT kidmais_unidades']);
});

test('savepoint: erro sem SQLSTATE, de conexão (08), desligamento (57P01) ou FATAL é propagado sem ROLLBACK TO', async () => {
    for (const erro of [new TypeError('bug'), erroPg('08006'), erroPg('57P01'), erroPg('XX000', 'FATAL'), erroPg('XX000', 'PANIC'), Object.assign(new Error('x'), { code: '42501' })]) {
        const b = banco({ liberacao: LIB(2), erroEm: /FROM empresa_unidades_liberacao WHERE/, erro });
        await assert.rejects(resolver(b), (e) => e === erro);
        assert.ok(!sqls(b).some((x) => /ROLLBACK TO|RELEASE/.test(x)));
    }
});

test('schema comercial ausente (estado.instalado=false): SEM_ASSINATURA com limite 1', async () => {
    const r = await resolver(banco({ liberacao: LIB(2) }), { instalado: false });
    assert.equal(r?.estado, 'SEM_ASSINATURA');
    assert.equal(r?.limitePlano, 1);
    assert.equal(r?.permiteCriar, false);
});

test('schema de planos (074) ausente com comercial instalado: INDISPONIVEL', async () => {
    assert.deepEqual(await resolver(banco({ planos: false })), { estado: 'INDISPONIVEL' });
});

test('ISENTA vem antes da linha de assinatura: com TESTE, com contrato e sem linha; limite nulo, nunca acima', async () => {
    for (const assinatura of [null, { situacao: 'TESTE', teste_fim: '2026-01-01T00:00:00.000Z' }, { situacao: 'ATIVA', plano: 'essencial' }]) {
        const r = await resolver(banco({ isenta: true, assinatura, ativos: 9, liberacao: LIB(3) }));
        assert.equal(r?.estado, 'ISENTA');
        assert.equal(r?.limitePlano, null);
        assert.equal(r?.plano, null);
        assert.equal(r?.situacaoGravada, assinatura?.situacao ?? null);
        assert.equal(r?.acimaDoPlano, false);
        assert.equal(r?.uso, 9);
    }
});

test('sem linha de assinatura e sem isenção: SEM_ASSINATURA', async () => {
    const r = await resolver(banco());
    assert.equal(r?.estado, 'SEM_ASSINATURA');
    assert.equal(r?.situacaoGravada, null);
});

test('isenta com contrato confirmado de plano desconhecido: INDISPONIVEL (antes da isenção); conhecido segue ISENTA', async () => {
    for (const plano of ['ouro', 'PLATINA'])
        assert.deepEqual(await resolver(banco({ isenta: true, assinatura: { situacao: 'ATIVA', plano }, liberacao: LIB(3) })), { estado: 'INDISPONIVEL' }, plano);
    assert.equal((await resolver(banco({ isenta: true, assinatura: { situacao: 'ATIVA', plano: 'premium' } })))?.estado, 'ISENTA');
    assert.equal((await resolver(banco({ isenta: true })))?.estado, 'ISENTA', 'isenta sem linha de assinatura');
    // Pelo modelo da junção: a oferta EM_ABERTO de plano desconhecido não conta (não é contrato confirmado).
    const modelo = { situacao: 'ATIVA', teste_fim: null, contratacao_atual_id: 'c1', contratacoes: [{ id: 'c1', empresa_id: EMPRESA, estado: 'EM_ABERTO' as const, plano: 'ouro' }] };
    assert.equal((await resolver(banco({ isenta: true, modelo })))?.estado, 'ISENTA');
    assert.deepEqual(await resolver(banco({ isenta: true, modelo: { ...modelo, contratacoes: [{ ...modelo.contratacoes[0], estado: 'CONFIRMADA' as const }] } })), { estado: 'INDISPONIVEL' });
});

test('contrato confirmado: plano em minúsculas define o limite; desconhecido é INDISPONIVEL', async () => {
    const casos: Array<[string, number | null]> = [['premium', 3], ['PREMIUM', 3], ['essencial', 1], ['profissional', 1]];
    for (const [plano, limite] of casos) {
        const r = await resolver(banco({ assinatura: { situacao: 'ATIVA', plano } }));
        assert.equal(r?.estado, 'CONTRATO');
        assert.equal(r?.plano, plano.toLowerCase());
        assert.equal(r?.limitePlano, limite);
    }
    for (const plano of ['ouro', '__proto__', 'toString', 'constructor'])
        assert.deepEqual(await resolver(banco({ assinatura: { situacao: 'ATIVA', plano } })), { estado: 'INDISPONIVEL' }, plano);
});

test('situação gravada é preservada para ATIVA, EM_ATRASO, CANCELADA_FIM_PERIODO e ENCERRADA', async () => {
    for (const situacao of ['ATIVA', 'EM_ATRASO', 'CANCELADA_FIM_PERIODO', 'ENCERRADA']) {
        const comPlano = await resolver(banco({ assinatura: { situacao, plano: 'premium' } }));
        assert.equal(comPlano?.estado, 'CONTRATO');
        assert.equal(comPlano?.situacaoGravada, situacao);
        const sem = await resolver(banco({ assinatura: { situacao } }));
        assert.equal(sem?.estado, 'SEM_PLANO_CONFIRMADO');
        assert.equal(sem?.situacaoGravada, situacao);
        assert.equal(sem?.limitePlano, 1);
    }
});

test('a junção só aceita contratação CONFIRMADA da mesma empresa', async () => {
    const b = banco({ assinatura: { situacao: 'ATIVA', plano: 'premium' } });
    await resolver(b);
    const s = sqls(b).find((x) => /FROM empresa_assinaturas a/.test(x))!;
    assert.match(s, /c\.id = a\.contratacao_atual_id AND c\.empresa_id = a\.empresa_id AND c\.estado = 'CONFIRMADA'/);
});

test('teste: +1 ms é vigente (limite LIMITE_UNIDADES_TESTE); teste_fim = agora já é vencido (limite 1); sem teste_fim é vencido', async () => {
    const vig = await resolver(banco({ assinatura: { situacao: 'TESTE', teste_fim: '2026-11-30T12:00:00.001Z' } }));
    assert.equal(vig?.estado, 'TESTE_VIGENTE');
    assert.equal(vig?.limitePlano, mod.LIMITE_UNIDADES_TESTE);
    const igual = await resolver(banco({ assinatura: { situacao: 'TESTE', teste_fim: AGORA } }));
    assert.equal(igual?.estado, 'TESTE_VENCIDO');
    assert.equal(igual?.limitePlano, 1);
    const sem = await resolver(banco({ assinatura: { situacao: 'TESTE', teste_fim: null } }));
    assert.equal(sem?.estado, 'TESTE_VENCIDO');
});

test('junção modelada (achado 7): TESTE vigente com oferta EM_ABERTO é TESTE_VIGENTE; confirmada vira CONTRATO', async () => {
    const oferta = { id: 'c1', empresa_id: EMPRESA, estado: 'EM_ABERTO' as const, plano: 'premium' };
    const teste = { situacao: 'TESTE', teste_fim: '2026-12-14T12:00:00.000Z', contratacao_atual_id: 'c1', contratacoes: [oferta] };
    const vig = await resolver(banco({ modelo: teste, liberacao: LIB(3) }));
    assert.equal(vig?.estado, 'TESTE_VIGENTE');
    assert.equal(vig?.plano, null);
    assert.equal(vig?.limitePlano, mod.LIMITE_UNIDADES_TESTE);
    // Fora de teste, com prazo explícito e só a oferta em aberto: sem plano confirmado.
    const fora = await resolver(banco({ modelo: { ...teste, situacao: 'ATIVA' } }));
    assert.equal(fora?.estado, 'SEM_PLANO_CONFIRMADO');
    assert.equal(fora?.situacaoGravada, 'ATIVA');
    assert.equal(fora?.limitePlano, 1);
    // Contraprovas: a mesma oferta confirmada é contrato; de outra empresa ou que não é a atual não conta.
    assert.equal((await resolver(banco({ modelo: { ...teste, contratacoes: [{ ...oferta, estado: 'CONFIRMADA' }] } })))?.estado, 'CONTRATO');
    assert.equal((await resolver(banco({ modelo: { ...teste, situacao: 'ATIVA', contratacoes: [{ ...oferta, estado: 'CONFIRMADA', empresa_id: '00000000-0000-4000-8000-0000000000e2' }] } })))?.estado, 'SEM_PLANO_CONFIRMADO');
    assert.equal((await resolver(banco({ modelo: { ...teste, situacao: 'ATIVA', contratacao_atual_id: 'c2', contratacoes: [{ ...oferta, estado: 'CONFIRMADA' }] } })))?.estado, 'SEM_PLANO_CONFIRMADO');
});

test('teste vencido com cortesia no acesso: continua TESTE_VENCIDO e não concede', async () => {
    const r = await resolver(banco({ liberacao: LIB(2), assinatura: { situacao: 'TESTE', teste_fim: '2026-11-01T00:00:00.000Z' } }), { nivel: 'COMPLETO' });
    assert.equal(r?.estado, 'TESTE_VENCIDO');
    assert.equal(mod.concede(r), false);
    assert.equal(r?.permiteCriar, false);
});

test('concede: isenta, teste vigente e contrato premium; nunca essencial/profissional/vencido/sem plano', () => {
    assert.equal(mod.concede({ estado: 'ISENTA', plano: null }), true);
    assert.equal(mod.concede({ estado: 'TESTE_VIGENTE', plano: null }), true);
    assert.equal(mod.concede({ estado: 'CONTRATO', plano: 'premium' }), true);
    for (const r of [{ estado: 'CONTRATO', plano: 'essencial' }, { estado: 'CONTRATO', plano: 'profissional' }, { estado: 'TESTE_VENCIDO', plano: null },
        { estado: 'SEM_PLANO_CONFIRMADO', plano: null }, { estado: 'SEM_ASSINATURA', plano: null }])
        assert.equal(mod.concede(r), false, JSON.stringify(r));
});

test('uso: unidades não desativadas, no mínimo 1', async () => {
    const b = banco({ ativos: 0 });
    assert.equal((await resolver(b))?.uso, 1);
    assert.match(sqls(b).find((s) => /FROM estabelecimentos/.test(s))!, /status <> 'DESATIVADO'/);
    assert.equal((await resolver(banco({ ativos: 4 })))?.uso, 4);
});

test('permiteCriar: precisa de liberação ligada, acesso COMPLETO, uso < autorizadas e situação que concede', async () => {
    const premium = { situacao: 'ATIVA', plano: 'premium' };
    assert.equal((await resolver(banco({ liberacao: LIB(3), assinatura: premium, ativos: 2 })))?.permiteCriar, true);
    assert.equal((await resolver(banco({ liberacao: LIB(3), assinatura: premium, ativos: 3 })))?.permiteCriar, false, 'uso = autorizadas');
    assert.equal((await resolver(banco({ liberacao: LIB(3, false), assinatura: premium, ativos: 1 })))?.permiteCriar, false, 'revogada');
    assert.equal((await resolver(banco({ liberacao: null, assinatura: premium, ativos: 1 })))?.permiteCriar, false, 'sem linha');
    assert.equal((await resolver(banco({ liberacao: LIB(3), assinatura: premium, ativos: 1 }), { nivel: 'LEITURA' }))?.permiteCriar, false, 'acesso');
    assert.equal((await resolver(banco({ liberacao: LIB(3), assinatura: { situacao: 'ATIVA', plano: 'essencial' }, ativos: 1 })))?.permiteCriar, false, 'essencial');
});

test('Premium com 3 incluídas não é permissão: sem liberação não cria; com liberação de 3 cria até 3', async () => {
    const premium = { situacao: 'ATIVA', plano: 'premium' };
    for (const ativos of [0, 1, 2, 3]) {
        const sem = await resolver(banco({ liberacao: null, assinatura: premium, ativos }));
        assert.equal(sem?.limitePlano, 3);
        assert.equal(sem?.permiteCriar, false, 'sem liberação, ' + ativos + ' em uso');
        assert.equal(sem?.acimaDoPlano, false, 'até 3 não está acima');
    }
    // Com 3 autorizadas: cria a 2ª e a 3ª; com 3 em uso (ou mais) não cria a 4ª.
    const criaCom = async (ativos: number, lib = LIB(3)) => (await resolver(banco({ liberacao: lib, assinatura: premium, ativos })))?.permiteCriar;
    assert.equal(await criaCom(1), true);
    assert.equal(await criaCom(2), true);
    assert.equal(await criaCom(3), false, 'uso = 3 autorizadas');
    assert.equal(await criaCom(4), false, 'uso acima das autorizadas');
    assert.equal(await criaCom(1, LIB(3, false)), false, 'revogada');
    assert.equal((await resolver(banco({ liberacao: LIB(3), assinatura: premium, ativos: 1 }), { nivel: 'LEITURA' }))?.permiteCriar, false, 'acesso');
});

test('acimaDoPlano (§10.14): Essencial com 2 unidades e sem liberação; teste vigente liberado até o autorizado; isenta nunca; Premium acima de 3 sem extra liberada', async () => {
    assert.equal((await resolver(banco({ assinatura: { situacao: 'ATIVA', plano: 'essencial' }, ativos: 2 })))?.acimaDoPlano, true);
    assert.equal((await resolver(banco({ assinatura: { situacao: 'ATIVA', plano: 'essencial' }, ativos: 2, liberacao: LIB(5) })))?.acimaDoPlano, true, 'essencial não concede: só o limite do plano');
    // A regra do teto (max do limite do plano e das autorizadas) com um limite numérico que concede: o teste vigente.
    const vigente = { situacao: 'TESTE', teste_fim: '2026-12-14T12:00:00.000Z' };
    assert.equal((await resolver(banco({ assinatura: vigente, ativos: 4, liberacao: LIB(5) })))?.acimaDoPlano, false);
    // Astra r1 (achado 3): revogar só desliga a criação; com a situação que concede e a linha presente, o teto continua 5.
    const revogada = await resolver(banco({ assinatura: vigente, ativos: 4, liberacao: LIB(5, false) }));
    assert.equal(revogada?.acimaDoPlano, false, 'revogada: o teto informativo segue max(plano, autorizadas)');
    assert.equal(revogada?.permiteCriar, false, 'revogada: não cria');
    assert.equal((await resolver(banco({ assinatura: vigente, ativos: 6, liberacao: LIB(5, false) })))?.acimaDoPlano, true, 'acima das autorizadas');
    assert.equal((await resolver(banco({ assinatura: { situacao: 'TESTE', teste_fim: '2026-11-01T00:00:00.000Z' }, ativos: 4, liberacao: LIB(5, false) })))?.acimaDoPlano, true, 'situação que não concede: só o limite do plano');
    assert.equal((await resolver(banco({ assinatura: vigente, ativos: 2 })))?.acimaDoPlano, false, 'uso = limite não é acima');
    assert.equal((await resolver(banco({ assinatura: vigente, ativos: 3 })))?.acimaDoPlano, true, 'uso acima do limite do teste, sem liberação');
    assert.equal((await resolver(banco({ assinatura: vigente, ativos: 2, liberacao: LIB(1) })))?.acimaDoPlano, false, 'autorizadas abaixo do plano: vale o maior (o plano)');
    assert.equal((await resolver(banco({ isenta: true, ativos: 50 })))?.acimaDoPlano, false);
    // Premium (02/12/2026): 3 incluídas; a unidade extra entra pela liberação, e o teto é max(3, autorizadas).
    const premium = { situacao: 'ATIVA', plano: 'premium' };
    assert.equal((await resolver(banco({ assinatura: premium, ativos: 3 })))?.acimaDoPlano, false, 'premium: 3 em uso não é acima');
    assert.equal((await resolver(banco({ assinatura: premium, ativos: 4 })))?.acimaDoPlano, true, 'premium: 4ª sem extra liberada');
    assert.equal((await resolver(banco({ assinatura: premium, ativos: 4, liberacao: LIB(5) })))?.acimaDoPlano, false, 'premium: 4ª com extra liberada');
    assert.equal((await resolver(banco({ assinatura: premium, ativos: 2, liberacao: LIB(1) })))?.acimaDoPlano, false, 'premium: autorizadas abaixo de 3 vale o plano');
    assert.equal((await resolver(banco({ assinatura: premium, ativos: 50, liberacao: LIB(5) })))?.acimaDoPlano, true, 'premium: acima das autorizadas');
});

test('liberação lida é devolvida normalizada', async () => {
    const r = await resolver(banco({ liberacao: { pode_criar: true, unidades_autorizadas: 51, revisao: 7 }, assinatura: { situacao: 'ATIVA', plano: 'premium' } }));
    assert.deepEqual(r?.liberacao, { podeCriar: true, unidades: 51, revisao: 7, atualizadoEm: '2026-11-30T11:00:00.000Z' });
});
