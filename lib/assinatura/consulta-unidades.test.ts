import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';

/**
 * U1 (138) em "Meu plano": com UNIDADES_MULTIPLAS desligada a chave `unidades` nem aparece e nenhuma consulta cita a 138;
 * ligada, a leitura vem ANTES das outras (vagas...), usa o mesmo estado comercial (uma leitura só) e só mostra uso e
 * autorizadas. Sem tabela, sem linha ou INDISPONIVEL = null.
 */
const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const AGORA = '2026-11-30T12:00:00.000Z';
type Cenario = { tabela?: boolean; linha?: null | { pode_criar: boolean; unidades_autorizadas: number; revisao: number }; erroNaLinha?: boolean };

function montar(c: Cenario = {}) {
    const ordem: string[] = [];
    let leiturasDoEstado = 0;
    const banco = executorFalso([
        [/to_regclass\('public\.empresa_unidades_liberacao'\)/, () => [{ ok: c.tabela ?? true }]],
        [/FROM empresa_unidades_liberacao WHERE/, () => c.linha ? [{ ...c.linha, atualizado_em: AGORA }] : []],
        [/AS instalado074/, () => [{ instalado074: true }]],
        [/FROM assinatura_isencoes/, () => [{ isenta: false }]],
        [/FROM empresa_assinaturas a/, () => [{ situacao: 'ATIVA', teste_fim: null, plano: 'premium' }]],
        [/FROM estabelecimentos/, () => [{ n: '1' }]],
    ]);
    const original = banco.query.bind(banco);
    banco.query = async (sql: string, params: unknown[] = []) => {
        if (/empresa_unidades_liberacao/.test(sql)) ordem.push('unidades');
        if (c.erroNaLinha && /FROM empresa_unidades_liberacao WHERE/.test(sql)) { banco.executados.push({ sql, params }); throw Object.assign(new Error('x'), { code: '42501', severity: 'ERROR' }); }
        return original(sql, params);
    };
    const dubles = {
        'assinatura/estado': {
            lerEstadoComercial: async () => { leiturasDoEstado++; return { instalado: true, assinatura: null, excecoes: [], agora: AGORA, acesso: { nivel: 'COMPLETO' } }; },
        },
        'assinatura/limites-usuarios': { consultarVagas: async () => { ordem.push('vagas'); return { usados: 1 }; } },
        'assinatura/renovacao-repositorio': { consultarRenovacao: async () => { ordem.push('renovacao'); return null; } },
        'assinatura/ofertas': {
            consultarOfertas: async () => { ordem.push('ofertas'); return null; },
            schemaPlanosInstalado: async () => true,
            empresaIsenta: async () => false,
        },
        'assinatura/comprovante': { sinteseContratacao: async () => null },
        'assinatura/beneficio-fundador': { consultarBeneficioFundador: async () => null },
        'assinatura/asaas': { configuracaoAsaas: () => ({ ligado: false }) },
        'assinatura/configuracao': { precoDoCiclo: () => 100, ConfiguracaoComercialInvalida: class extends Error {} },
    };
    const mod = carregarModulo('lib/assinatura/consulta.ts', dubles) as { consultarAssinatura: (tx: unknown, t: unknown, env: unknown) => Promise<Record<string, unknown>> };
    const tenant = { empresaComprovada: EMPRESA, papelAtual: 'REPRESENTANTE_AUTORIZADO' };
    return { consultar: (env: Record<string, string>) => mod.consultarAssinatura(banco, tenant, env), banco, ordem, leituras: () => leiturasDoEstado };
}

test('chave desligada: sem a chave unidades e nenhuma consulta cita a 138', async () => {
    for (const env of [{}, { UNIDADES_MULTIPLAS: 'false' }] as Array<Record<string, string>>) {
        const m = montar({ linha: { pode_criar: true, unidades_autorizadas: 2, revisao: 1 } });
        const r = await m.consultar(env);
        assert.equal(Object.hasOwn(r, 'unidades'), false);
        assert.ok(!m.banco.executados.some((e) => /empresa_unidades_liberacao/.test(e.sql)));
        assert.equal(m.leituras(), 1);
    }
});

test('ligada com liberação: só uso, autorizadas, podeCriar e permiteCriar; antes de vagas; estado lido uma vez', async () => {
    const m = montar({ linha: { pode_criar: true, unidades_autorizadas: 3, revisao: 2 } });
    const r = await m.consultar({ UNIDADES_MULTIPLAS: 'true' });
    assert.deepEqual(r.unidades, { uso: 1, autorizadas: 3, podeCriar: true, permiteCriar: true });
    assert.equal(Object.keys(r)[0], 'unidades');
    assert.ok(m.ordem.indexOf('unidades') < m.ordem.indexOf('vagas'));
    assert.equal(m.leituras(), 1, 'o resolvedor reaproveita o estado comercial (mesmo instante)');
    assert.ok(!m.banco.executados.some((e) => / AS agora/.test(e.sql)));
});

test('ligada sem tabela, sem linha ou com leitura recusada: unidades = null e o resto da tela continua', async () => {
    for (const c of [{ tabela: false }, { linha: null }, { erroNaLinha: true, linha: { pode_criar: true, unidades_autorizadas: 2, revisao: 1 } }]) {
        const m = montar(c);
        const r = await m.consultar({ UNIDADES_MULTIPLAS: 'true' });
        assert.equal(r.unidades, null, JSON.stringify(c));
        assert.deepEqual(r.vagas, { usados: 1 });
        assert.ok(m.ordem.includes('ofertas'));
    }
});

test('sem linha (soComLinha): não lê assinatura nem conta unidades', async () => {
    const m = montar({ linha: null });
    await m.consultar({ UNIDADES_MULTIPLAS: 'true' });
    assert.ok(!m.banco.executados.some((e) => /FROM empresa_assinaturas a|FROM estabelecimentos/.test(e.sql)));
});
