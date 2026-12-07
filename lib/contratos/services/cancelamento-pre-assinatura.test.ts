import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { hashSnapshotContrato } from './snapshot-core.ts';
import * as travaConfiguracao from '../../agenda/trava-configuracao.ts';
import * as destinacao from '../../pre-reserva/destinacao.ts';
import { perdaSchema } from '../../oportunidades/modelo.ts';
import { RESERVAS_SEM_TABELA } from '../reservas/simulacros-sem-tabela.ts';

const require = createRequire(import.meta.url);
function carregar(proprios: Record<string, unknown>) {
    const mocks = { ...RESERVAS_SEM_TABELA, ...proprios };
    const exports: Record<string, unknown> = {};
    const source = readFileSync('lib/contratos/services/administrativo.service.ts', 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    new Function('require', 'exports', code)((name: string) => name in mocks ? mocks[name] : ['zod', 'node:crypto'].includes(name) ? require(name) : {}, exports);
    return exports.operarContrato as (id: string, body: object, token: string, context: object) => Promise<unknown>;
}

function caso(options: { status?: string; clienteAssinou?: boolean; temFinanceiro?: boolean; capacidade?: boolean } = {}) {
    const snapshot = { contratante: { clienteId: 'cliente' } };
    const versao = { id: 'versao', contratoId: 'contrato', snapshot, snapshotHash: hashSnapshotContrato(snapshot) };
    const escritos: string[] = [];
    const auditoria: unknown[] = [];
    const tx = { query: async (sql: string, values: unknown[] = []) => {
        if (/^(UPDATE|INSERT|DELETE)/.test(sql)) escritos.push(sql);
        const rows = sql.startsWith('SELECT id FROM fechamentos WHERE id=$1 AND empresa_id=$2::uuid FOR UPDATE') ? values[1] === 'empresa-a' ? [{ id: 'fechamento' }] : []
            : sql.startsWith('SELECT id,fechamento_id,status FROM contratos') ? [{ id: 'contrato', fechamento_id: 'fechamento', status: options.status ?? 'AGUARDANDO_ASSINATURA' }]
            : sql.startsWith('SELECT * FROM contrato_fluxos') ? [{ versao_vigente_id: null, versao_em_preparacao_id: 'versao' }]
            : sql.startsWith('SELECT status FROM contratos') ? [{ status: options.status ?? 'AGUARDANDO_ASSINATURA' }]
            : sql.includes('FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2') ? options.capacidade === false || values[0] !== 'm' || values[1] !== 'empresa-a' ? [] : [{ id: 'capacidade' }]
            : sql.includes('FROM contrato_assinaturas') ? options.clienteAssinou ? [{ id: 'assinatura' }] : []
            : sql.includes('FROM pagamentos p') ? options.temFinanceiro ? [{ id: 'pagamento' }] : []
            : [];
        return { rows };
    } };
    const operar = carregar({
        '../../pre-reserva/destinacao.ts': destinacao,
        '../../oportunidades/modelo': {perdaSchema},
        '../../oportunidades/perda': {gravarPerda:async()=>{}},
        '../../db/postgres': { withTransaction: async (fn: (tx: unknown) => unknown) => fn(tx) },
        // Rev. 3: trava real da configuração da agenda (lock e set_config caem na resposta vazia).
        '../../agenda/trava-configuracao': travaConfiguracao,
        '../../autenticacao/service': { consultarSessao: async () => ({ usuario_id: 'usuario', nome: 'Gestor', papel: 'REPRESENTANTE_AUTORIZADO' }), authError: (message: string) => new Error(message) },
        '../../fechamentos/services/edicao-administrativa-schema': { edicaoFestaSchema: require('zod').z.object({ acao: require('zod').z.literal('editar_festa') }) },
        './snapshot-core': { hashSnapshotContrato },
        './errors': { ContratoServiceError: class extends Error {} },
        '../repositories': { buscarVersaoPorId: async () => versao },
        // PR-B1: toda ação prova o tenant da sessão e o compara com a empresa do fechamento.
        '../../saas/provar-tenant': { provarTenant: async () => ({ empresaComprovada: 'empresa-a', membershipId: 'm', usuarioId: 'usuario', papelAtual: 'REPRESENTANTE_AUTORIZADO' }) },
        '../../fechamentos/repositories': { empresaDoFechamentoSemTrava: async () => 'empresa-a' },
        '../../fechamentos/repositories/revisao.repository': { buscarRevisaoDaVersao: async () => null },
        '../../clientes/repositories': { registrarAuditoria: async (value: unknown) => { auditoria.push(value); }, registrarEventoHistorico: async () => {} },
    });
    return { operar: (perda: {motivo: string; observacao?: string} = {motivo:'Desistiu da festa'}) => operar('versao', { acao: 'cancelar_contratacao', motivo: 'Cliente desistiu',perda }, 'sessao', { requestId: 'pedido', ip: null, userAgent: null }), escritos, auditoria };
}

test('cancelamento antes da formalização registra motivo e encerra contrato e fechamento', async () => {
    const c = caso();
    assert.deepEqual(await c.operar(), { cancelada: true });
    assert(c.escritos.some(sql => sql.startsWith("UPDATE contratos SET status='CANCELADO'")));
    assert(c.escritos.some(sql => sql.startsWith("UPDATE fechamentos SET status='CANCELADO'")));
    assert.equal((c.auditoria[0] as { dadosDepois: { motivo: string } }).dadosDepois.motivo, 'Cliente desistiu');
});

for (const [name, options] of [
    ['contrato assinado', { status: 'ASSINADO' }],
    ['assinatura do cliente', { clienteAssinou: true }],
    ['financeiro', { temFinanceiro: true }],
    ['sem permissão', { capacidade: false }],
] as const) test(`recusa ${name} sem escrita`, async () => {
    const c = caso(options);
    await assert.rejects(c.operar());
    assert.deepEqual(c.escritos, []);
});

test('Outro exige explicação antes de cancelar administrativamente', async () => {
    for (const observacao of [undefined, '', '   ']) {
        const c = caso();
        await assert.rejects(c.operar({motivo:'Outro', observacao}));
        assert.deepEqual(c.escritos, []);
    }
    assert.deepEqual(await caso().operar({motivo:'Outro',observacao:'Mudança sintética'}), {cancelada:true});
});
