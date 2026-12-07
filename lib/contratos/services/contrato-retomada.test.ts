import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { hashSnapshotContrato } from './snapshot-core.ts';
import * as travaConfiguracao from '../../agenda/trava-configuracao.ts';
import * as destinacao from '../../pre-reserva/destinacao.ts';
import { perdaSchema } from '../../oportunidades/modelo.ts';
import * as versaoReferencia from '../versao-referencia.ts';
import { RESERVAS_SEM_TABELA } from '../reservas/simulacros-sem-tabela.ts';

/** F1a sem banco: retomar e cancelar pelo contrato (sem versão utilizável) e descarte da V2+ com o estado visto pela tela. */
const require = createRequire(import.meta.url);
const UV1 = '00000000-0000-4000-8000-0000000000b1', UV2 = '00000000-0000-4000-8000-0000000000b2', CHAVE = '00000000-0000-4000-8000-0000000000c1';
/** Mesma forma da classe real (./errors): o status HTTP fica em `httpStatus`. */
class ContratoServiceError extends Error { code: string; httpStatus: number; constructor(code: string, message: string, httpStatus = 400) { super(message); this.code = code; this.httpStatus = httpStatus; } }
type Versao = { id: string; numero_versao: number; status: string };
type Cenario = {
    status?: string; fluxo?: { versao_vigente_id: string | null; versao_em_preparacao_id: string | null } | null; versoes?: Versao[];
    auditoria?: { usuario_id: string; dados_depois: Record<string, unknown> } | null; revisaoInicial?: unknown; disponivel?: boolean;
    edicao?: { revisao: number; estado: string; origem_versao_id: string | null } | null; fonte?: Record<string, unknown>;
    /** Hash atual da base do fechamento (fechamento + adicionais) sob trava. */
    hashBase?: string; hashCorrompido?: boolean; preparacao?: Record<string, unknown> | null;
};

function carregar(c: Cenario) {
    const snapshot = { contratante: { clienteId: 'cliente', nomeCompleto: 'Cliente' }, comercial: { valorFinalContrato: 6000 }, documental: { observacoes: 'do snapshot' } };
    const versao = (id: string) => ({ id, contratoId: 'contrato', numeroVersao: 0, snapshot, snapshotHash: c.hashCorrompido ? 'corrompido' : hashSnapshotContrato(snapshot), status: 'CANCELADA' });
    const escritos: { sql: string; values: unknown[] }[] = [], consultas: { sql: string; values: unknown[] }[] = [];
    const auditoria: Record<string, unknown>[] = [], criadas: Record<string, unknown>[] = [], destinos: unknown[][] = [];
    const tx = { query: async (sql: string, values: unknown[] = []) => {
        consultas.push({ sql, values });
        if (/^\s*(UPDATE|INSERT|DELETE)/.test(sql)) escritos.push({ sql, values });
        const rows = sql.startsWith('SELECT id FROM fechamentos WHERE id=$1 AND empresa_id=$2::uuid FOR UPDATE') ? values[1] === 'empresa-a' ? [{ id: 'fechamento' }] : []
            : sql.startsWith('SELECT id,fechamento_id,status FROM contratos') ? [{ id: 'contrato', fechamento_id: 'fechamento', status: c.status ?? 'AGUARDANDO_ASSINATURA' }]
            : sql.startsWith('SELECT id,fechamento_id FROM contratos') ? [{ id: 'contrato', fechamento_id: 'fechamento' }]
            : sql.startsWith('SELECT * FROM contrato_fluxos') ? c.fluxo === null ? [] : [c.fluxo ?? { versao_vigente_id: null, versao_em_preparacao_id: null }]
            : sql.startsWith('SELECT id,numero_versao,status FROM contrato_versoes') ? c.versoes ?? [{ id: UV2, numero_versao: 2, status: 'CANCELADA' }, { id: UV1, numero_versao: 1, status: 'SUBSTITUIDA' }]
            : sql.startsWith('SELECT 1 FROM contrato_versoes WHERE contrato_id=$1 AND status IN') ? (c.versoes ?? []).filter(v => ['ATIVA', 'ASSINADA'].includes(v.status)).map(() => ({ '?column?': 1 }))
            : sql.startsWith('SELECT status FROM contratos') ? [{ status: c.status ?? 'AGUARDANDO_ASSINATURA' }]
            : sql.includes("acao='CONTRATO_CONTRATACAO_RETOMADA'") ? c.auditoria ? [c.auditoria] : []
            : sql.startsWith('SELECT * FROM contrato_edicoes') ? c.edicao === null ? [] : [{ contrato_versao_id: values[0], estado: 'CANCELADA', revisao: 1, origem_versao_id: UV1, ...c.edicao,
                dados_fonte: { schemaVersao: 1, observacoesDocumentais: 'observação da V2', ...(c.revisaoInicial ? { revisaoInicial: c.revisaoInicial } : {}), ...c.fonte } }]
            : sql.startsWith('SELECT id FROM usuarios_administrativos') ? [{ id: 'usuario' }]
            : sql.includes('FROM festa_membership_capacidades') ? [{ id: 'capacidade' }]
            : [];
        return { rows };
    } };
    const mocks: Record<string, unknown> = {
        ...RESERVAS_SEM_TABELA,
        '../../pre-reserva/destinacao.ts': destinacao, '../../oportunidades/modelo': { perdaSchema }, '../../oportunidades/perda': { gravarPerda: async () => {} },
        '../../db/postgres': { withTransaction: async (fn: (tx: unknown) => unknown) => fn(tx) },
        '../../agenda/trava-configuracao': travaConfiguracao,
        '../../autenticacao/service': { consultarSessao: async () => ({ usuario_id: 'usuario', nome: 'Gestor', papel: 'REPRESENTANTE_AUTORIZADO' }), authError: (m: string) => new Error(m) },
        '../../fechamentos/services/edicao-administrativa-schema': { edicaoFestaSchema: require('zod').z.object({ acao: require('zod').z.literal('editar_festa') }).passthrough() },
        '../../fechamentos/services/revisao-operacional.service': { cancelarPreparacao: async () => ({ cancelada: true, reutilizado: true }) },
        './snapshot-core': { hashSnapshotContrato }, './errors': { ContratoServiceError },
        '../repositories': {
            buscarVersaoPorId: async (id: string) => versao(id),
            criarContratoVersao: async (dados: Record<string, unknown>) => { criadas.push(dados); return { id: 'v3', contratoId: 'contrato', numeroVersao: dados.numeroVersao, snapshot: dados.snapshot, snapshotHash: dados.snapshotHash }; },
        },
        '../../saas/provar-tenant': { provarTenant: async () => ({ empresaComprovada: 'empresa-a', membershipId: 'm', usuarioId: 'usuario', papelAtual: 'REPRESENTANTE_AUTORIZADO' }) },
        '../../fechamentos/repositories': { empresaDoFechamentoSemTrava: async () => 'empresa-a', buscarFechamentoPorId: async () => ({ id: 'fechamento', dataEvento: '2027-04-20', horarioInicio: '10:00', horarioFim: '14:00' }) },
        '../../fechamentos/repositories/revisao.repository': { buscarRevisaoDaVersao: async () => c.preparacao ?? null },
        './revisao-inicial': {
            destinoDoSnapshotDisponivel: async (_tx: unknown, base: unknown, snap: unknown, personalizado: unknown) => { destinos.push([base, personalizado, snap]); return c.disponivel ?? true; },
            hashDaBaseDoFechamento: async () => c.hashBase ?? 'hash-base',
            // "Editar festa" da V2+: proposta nova sobre o MESMO documento (nada mudou no snapshot).
            exigirVersaoEditavel: () => {}, fonteDaRevisaoInicial: async () => ({}),
            prepararEdicaoInicial: async () => ({ proposta: { baseHash: 'hash-conferida', motivo: 'Conferido' }, snapshot }),
        },
        './alteracoes': { diferencasContratuais: () => [] }, '../versao-referencia': versaoReferencia,
        '../../clientes/repositories': { registrarAuditoria: async (v: Record<string, unknown>) => { auditoria.push(v); }, registrarEventoHistorico: async () => {} },
    };
    const exports: Record<string, unknown> = {};
    const code = ts.transpileModule(readFileSync('lib/contratos/services/administrativo.service.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    new Function('require', 'exports', code)((name: string) => name in mocks ? mocks[name] : ['zod', 'node:crypto'].includes(name) ? require(name) : {}, exports);
    const ctx = { requestId: 'pedido', ip: null, userAgent: null };
    const porContrato = (corpo: Record<string, unknown>) => (exports.operarContratoPorContrato as (id: string, b: object, t: string, x: object) => Promise<Record<string, unknown>>)('contrato', corpo, 'sessao', ctx);
    const porVersao = (id: string, corpo: Record<string, unknown>) => (exports.operarContrato as (id: string, b: object, t: string, x: object) => Promise<Record<string, unknown>>)(id, corpo, 'sessao', ctx);
    return { porContrato, porVersao, escritos, consultas, auditoria, criadas, destinos, snapshot, exports };
}
const esperado = { ultimaVersaoId: UV2, semVersaoUtilizavel: true };
const retomar = (motivo = 'Cliente voltou') => ({ acao: 'retomar_contratacao', motivo, chaveCriacao: CHAVE, esperado });
/** P3 do Astra r1: a tela decide pelo código e pelo HTTP, não pelo texto. `texto` só distingue recusas do código genérico. */
const recusa = async (p: Promise<unknown>, codigo: string, texto?: RegExp) => {
    await assert.rejects(p, (e: Error & { httpStatus?: number; code?: string }) => {
        assert.equal(e.httpStatus, 409); assert.equal(e.code, codigo, e.message); if (texto) assert.match(e.message, texto); return true;
    });
};
const GENERICO = 'DADOS_CONTRATUAIS_INCONSISTENTES';

test('retomar: V(max+1) com o snapshot da maior CANCELADA, edição NOVA_VERSAO com origem e motivo, observações e proposta copiadas, versao_atual e evento próprio', async () => {
    const proposta = { fechamento: { id: 'fechamento', dataEvento: '2027-05-01' }, horarioPersonalizado: false, baseHash: 'hash-base' };
    const t = carregar({ revisaoInicial: proposta, disponivel: false });
    assert.deepEqual(await t.porContrato(retomar()), { versaoId: 'v3', destinoDisponivel: false });
    assert.equal(t.criadas.length, 1); assert.equal(t.criadas[0].numeroVersao, 3); assert.equal(t.criadas[0].motivoNovaVersao, 'Cliente voltou');
    assert.equal(t.criadas[0].snapshotHash, hashSnapshotContrato(t.criadas[0].snapshot), 'mesmos dados e mesmo valor (sem recálculo)');
    const sqls = t.escritos.map(e => e.sql.trim());
    const edicao = t.escritos.find(e => e.sql.startsWith('INSERT INTO contrato_edicoes'))!;
    assert.deepEqual([edicao.values[0], edicao.values[2], edicao.values[3]], ['v3', UV2, 'NOVA_VERSAO']);
    assert.deepEqual(t.escritos.find(e => e.sql.startsWith('INSERT INTO contrato_fluxos'))!.values, ['contrato', 'v3', UV2], 'ponteiro da preparação (vigente só se a linha faltasse)');
    assert.deepEqual(t.escritos.find(e => e.sql.startsWith('UPDATE contrato_edicoes SET dados_fonte'))!.values[1], { schemaVersao: 1, observacoesDocumentais: 'observação da V2', revisaoInicial: proposta }, 'base igual: a proposta segue como está');
    assert.deepEqual(t.escritos.find(e => e.sql.startsWith('UPDATE contratos SET versao_atual'))!.values, ['contrato', 3]);
    // Sem revisão operacional; fechamento, revisão comercial e garantia intocados.
    for (const proibido of [/fechamento_revisoes/, /^UPDATE fechamentos/, /garantia|pre_reserva/i, /status='CANCELADO'/]) assert.equal(sqls.some(s => proibido.test(s)), false, String(proibido));
    // P2-e: disponibilidade só informativa, do destino documentado no snapshot, com a base da proposta e a regra dela.
    assert.deepEqual(t.destinos, [[proposta.fechamento, false, t.snapshot]]);
    const ev = t.auditoria.find(a => a.acao === 'CONTRATO_CONTRATACAO_RETOMADA')!;
    assert.deepEqual(ev.dadosDepois, { contratoId: 'contrato', origem: UV2, ultimaVersaoId: UV2, versaoId: 'v3', motivo: 'Cliente voltou', chaveCriacao: CHAVE, destinoDisponivel: false });
});

test('retomar sem proposta: usa o fechamento, copia só as observações e aplica a regra personalizada só fora da grade', async () => {
    const t = carregar({ hashBase: 'qualquer' });
    const r = await t.porContrato(retomar());
    assert.equal(r.destinoDisponivel, true, 'sem proposta não há base para comparar: hash diferente não recusa');
    assert.deepEqual(t.escritos.find(e => e.sql.startsWith('UPDATE contrato_edicoes SET dados_fonte'))!.values[1], { schemaVersao: 1, observacoesDocumentais: 'observação da V2' });
    assert.equal((t.destinos[0][0] as { id: string }).id, 'fechamento');
    assert.equal(t.destinos[0][1], 'FORA_DA_GRADE', 'P2-e: sem proposta, o horário personalizado só vale fora da grade');
});

test('r4: base do fechamento mudou depois do descarte — retomar recusa com 409 BASE_DO_FECHAMENTO_MUDOU, a orientação de cancelar e nada gravado', async () => {
    const proposta = { fechamento: { id: 'fechamento', dataEvento: '2027-05-01' }, horarioPersonalizado: false, baseHash: 'hash-antigo' };
    const t = carregar({ revisaoInicial: proposta, hashBase: 'hash-novo' });
    await recusa(t.porContrato(retomar()), 'BASE_DO_FECHAMENTO_MUDOU');
    assert.deepEqual(t.escritos, []); assert.deepEqual(t.criadas, []); assert.deepEqual(t.auditoria, []);
    await assert.rejects(carregar({ revisaoInicial: proposta, hashBase: 'hash-novo' }).porContrato(retomar()), (e: Error) => e.message === t.exports.BASE_DO_FECHAMENTO_MUDOU);
    assert.match(String(t.exports.BASE_DO_FECHAMENTO_MUDOU), /Cancele esta contratação e faça um novo fechamento para este cliente/);
    // A recusa vem depois da trava e da leitura da chave (repetição de uma retomada já feita continua idempotente).
    const i = (re: RegExp) => t.consultas.findIndex(q => re.test(q.sql));
    assert(i(/acao='CONTRATO_CONTRATACAO_RETOMADA'/) >= 0, 'a chave foi lida antes da recusa');
    // Cancelar a contratação continua possível com a base mudada.
    const c = carregar({ revisaoInicial: proposta, hashBase: 'hash-novo' });
    assert.deepEqual(await c.porContrato({ acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' }, esperado }), { cancelada: true });
});

test('r4: repetição da chave de uma retomada já feita devolve a mesma versão mesmo que a base tenha mudado depois', async () => {
    const proposta = { fechamento: { id: 'fechamento' }, baseHash: 'hash-antigo' };
    const dados = { contratoId: 'contrato', ultimaVersaoId: UV2, motivo: 'Cliente voltou', versaoId: 'v3', destinoDisponivel: true, chaveCriacao: CHAVE };
    const t = carregar({ revisaoInicial: proposta, hashBase: 'hash-novo', auditoria: { usuario_id: 'usuario', dados_depois: dados },
        fluxo: { versao_vigente_id: null, versao_em_preparacao_id: 'v3' }, versoes: [{ id: 'v3', numero_versao: 3, status: 'ATIVA' }] });
    assert.deepEqual(await t.porContrato(retomar()), { versaoId: 'v3', reutilizado: true, destinoDisponivel: true });
    assert.deepEqual(t.escritos, []);
});

test('P2 do Astra r3 (A): legado sem fluxo e sem versão utilizável — cancelar pela versão recusa com CONTRATACAO_SEM_FLUXO sem escrita; com versão ATIVA segue cancelável', async () => {
    const corpo = { acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' } };
    const t = carregar({ fluxo: null });
    await recusa(t.porVersao(UV2, corpo), 'CONTRATACAO_SEM_FLUXO'); assert.deepEqual(t.escritos, []); assert.deepEqual(t.auditoria, []);
    const comAtiva = carregar({ fluxo: null, versoes: [{ id: UV2, numero_versao: 2, status: 'ATIVA' }] });
    assert.deepEqual(await comAtiva.porVersao(UV2, corpo), { cancelada: true });
    assert(comAtiva.escritos.some(e => e.sql.startsWith("UPDATE contratos SET status='CANCELADO'")));
});

test('P2-a: a chave vale dentro da empresa — trava (empresa, chave) antes da leitura e leitura só de eventos de contratos da empresa', async () => {
    const t = carregar({});
    await t.porContrato(retomar());
    const i = (re: RegExp) => t.consultas.findIndex(q => re.test(q.sql));
    const trava = i(/kidmais:contrato-retomada:/), leitura = i(/acao='CONTRATO_CONTRATACAO_RETOMADA'/), fechamento = i(/^SELECT id FROM fechamentos WHERE id=\$1 AND empresa_id=\$2::uuid FOR UPDATE/);
    assert(trava >= 0 && trava < leitura, 'trava antes da leitura da chave'); assert(trava < fechamento, 'primeira trava de domínio');
    assert.deepEqual(t.consultas[trava].values, ['empresa-a', CHAVE]); assert.match(t.consultas[trava].sql, /kidmais:contrato-retomada:/);
    assert.deepEqual(t.consultas[leitura].values, [CHAVE, 'empresa-a']); assert.match(t.consultas[leitura].sql, /fe\.empresa_id=\$2::uuid/);
    // O cancelamento pelo contrato não usa chave: sem trava da retomada.
    const cancelar = carregar({});
    await cancelar.porContrato({ acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' }, esperado });
    assert.equal(cancelar.consultas.some(q => /kidmais:contrato-retomada:/.test(q.sql)), false);
});

test('retomar: a chave vem antes da recusa por estado; outro contrato, origem, autor ou motivo com a mesma chave é recusado', async () => {
    const dados = { contratoId: 'contrato', ultimaVersaoId: UV2, motivo: 'Cliente voltou', versaoId: 'v3', destinoDisponivel: true, chaveCriacao: CHAVE };
    // Repetição depois de a retomada já ter acontecido (agora há preparação): devolve a mesma versão, sem escrita.
    let t = carregar({ auditoria: { usuario_id: 'usuario', dados_depois: dados }, fluxo: { versao_vigente_id: null, versao_em_preparacao_id: 'v3' }, versoes: [{ id: 'v3', numero_versao: 3, status: 'ATIVA' }] });
    assert.deepEqual(await t.porContrato(retomar()), { versaoId: 'v3', reutilizado: true, destinoDisponivel: true });
    assert.deepEqual(t.escritos, []);
    for (const [nome, outro] of [['motivo', { motivo: 'Outro motivo' }], ['autor', { usuario: 'outro' }], ['contrato', { contratoId: 'outro' }], ['origem', { ultimaVersaoId: UV1 }]] as const) {
        const d = { ...dados, ...(('motivo' in outro || 'contratoId' in outro || 'ultimaVersaoId' in outro) ? outro : {}) };
        t = carregar({ auditoria: { usuario_id: 'usuario' in outro ? outro.usuario : 'usuario', dados_depois: d } });
        await recusa(t.porContrato(retomar()), GENERICO, /Chave usada por outro pedido/); assert.deepEqual(t.escritos, [], nome);
    }
});

for (const [nome, cenario, codigo] of [
    ['contrato assinado', { status: 'ASSINADO' }, 'CONTRATACAO_MUDOU'],
    // P3 do Astra r2: cancelada em outra tela = estado visto mudou (a tela recarrega), não erro genérico.
    ['contrato cancelado', { status: 'CANCELADO' }, 'CONTRATACAO_MUDOU'],
    ['vigente no fluxo', { fluxo: { versao_vigente_id: UV1, versao_em_preparacao_id: null } }, 'CONTRATACAO_MUDOU'],
    ['preparação aberta', { fluxo: { versao_vigente_id: null, versao_em_preparacao_id: UV2 } }, 'CONTRATACAO_MUDOU'],
    ['sem linha de fluxo (legado)', { fluxo: null }, 'CONTRATACAO_SEM_FLUXO'],
    ['versão ATIVA', { versoes: [{ id: UV2, numero_versao: 2, status: 'CANCELADA' }, { id: UV1, numero_versao: 1, status: 'ATIVA' }] }, 'CONTRATACAO_MUDOU'],
    ['versão ASSINADA', { versoes: [{ id: UV2, numero_versao: 2, status: 'CANCELADA' }, { id: UV1, numero_versao: 1, status: 'ASSINADA' }] }, 'CONTRATACAO_MUDOU'],
    ['ganhou versão nova', { versoes: [{ id: 'v3', numero_versao: 3, status: 'CANCELADA' }, { id: UV2, numero_versao: 2, status: 'CANCELADA' }] }, 'CONTRATACAO_MUDOU'],
    ['nenhuma versão descartada', { versoes: [{ id: UV2, numero_versao: 2, status: 'SUBSTITUIDA' }] }, GENERICO],
] as const) test(`retomar recusa (${nome}) com 409, código ${codigo} e sem escrita`, async () => {
    const t = carregar(cenario as Cenario);
    await recusa(t.porContrato(retomar()), codigo);
    assert.deepEqual(t.escritos, []); assert.deepEqual(t.criadas, []);
});

test('P3 do Astra r2: contrato cancelado em outra tela — retomar e cancelar pelo contrato e ações pela versão devolvem CONTRATACAO_MUDOU com a mensagem do cancelamento, sem escrita', async () => {
    const cancelar = { acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' }, esperado };
    for (const corpo of [retomar(), cancelar]) {
        const t = carregar({ status: 'CANCELADO' });
        await recusa(t.porContrato(corpo), 'CONTRATACAO_MUDOU', /cancelada em outra tela/); assert.deepEqual(t.escritos, [], corpo.acao);
    }
    const edicao = { revisao: 1, estado: 'EM_ELABORACAO', origem_versao_id: UV1 }, fluxo = { versao_vigente_id: null, versao_em_preparacao_id: UV2 };
    for (const corpo of [{ acao: 'gerar_pdf', revisao: 1 }, { acao: 'editar_festa', revisao: 1 }]) {
        const t = carregar({ status: 'CANCELADO', fluxo, edicao });
        await recusa(t.porVersao(UV2, corpo), 'CONTRATACAO_MUDOU', /cancelada em outra tela/); assert.deepEqual(t.escritos, [], corpo.acao);
    }
});

test('P2 do Astra r2: coerência — a tela, a lista e a fila oferecem retomar exatamente quando o servidor aceita (origemDaRetomada)', async () => {
    const casos: Versao[][] = [
        [{ id: UV2, numero_versao: 2, status: 'CANCELADA' }, { id: UV1, numero_versao: 1, status: 'SUBSTITUIDA' }],
        [{ id: UV2, numero_versao: 2, status: 'SUBSTITUIDA' }],
        [{ id: UV2, numero_versao: 2, status: 'SUBSTITUIDA' }, { id: UV1, numero_versao: 1, status: 'CANCELADA' }],
        [{ id: UV2, numero_versao: 2, status: 'SUBSTITUIDA' }, { id: UV1, numero_versao: 1, status: 'SUBSTITUIDA' }],
    ];
    for (const versoes of casos) {
        const oferece = versaoReferencia.origemDaRetomada(versoes) !== null;
        const aceita = await carregar({ versoes }).porContrato(retomar()).then(() => true, (e: Error) => { assert.equal(e.message, versaoReferencia.ORIENTACAO_SEM_ORIGEM); return false; });
        assert.equal(aceita, oferece, JSON.stringify(versoes));
    }
    // A cópia sai da maior CANCELADA, a mesma que o predicado aponta.
    const t = carregar({ versoes: casos[2] });
    await t.porContrato(retomar());
    assert.equal((t.auditoria.find(a => a.acao === 'CONTRATO_CONTRATACAO_RETOMADA')!.dadosDepois as { origem: string }).origem, versaoReferencia.origemDaRetomada(casos[2])!.id);
});

test('cancelar pelo contrato: sem versão utilizável cancela; se ganhou preparação ou versão, 409 CONTRATACAO_MUDOU sem escrita; legado sem fluxo tem código próprio', async () => {
    const corpo = { acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' }, esperado };
    let t = carregar({});
    assert.deepEqual(await t.porContrato(corpo), { cancelada: true });
    assert(t.escritos.some(e => e.sql.startsWith("UPDATE contratos SET status='CANCELADO'")));
    for (const cenario of [{ fluxo: { versao_vigente_id: null, versao_em_preparacao_id: 'v3' } }, { versoes: [{ id: 'v3', numero_versao: 3, status: 'ATIVA' }, { id: UV2, numero_versao: 2, status: 'CANCELADA' }] }]) {
        t = carregar(cenario);
        await recusa(t.porContrato(corpo), 'CONTRATACAO_MUDOU'); assert.deepEqual(t.escritos, []);
    }
    t = carregar({ fluxo: null });
    await recusa(t.porContrato(corpo), 'CONTRATACAO_SEM_FLUXO'); assert.deepEqual(t.escritos, [], 'P2-b: sem inicializar fluxo');
    await assert.rejects(carregar({}).porContrato({ ...corpo, esperado: { ultimaVersaoId: UV2, semVersaoUtilizavel: false } }), 'o pedido declara o estado visto');
});

test('P2-d: cancelar pelo contrato com o hash da versão corrompido é recusado antes de qualquer escrita (cliente da perda vem do snapshot)', async () => {
    const t = carregar({ hashCorrompido: true });
    await recusa(t.porContrato({ acao: 'cancelar_contratacao', motivo: 'Cliente desistiu', perda: { motivo: 'Desistiu da festa' }, esperado }), GENERICO, /hash preservado/);
    assert.deepEqual(t.escritos, []); assert.deepEqual(t.auditoria, []);
});

test('descarte da V2+: estado visto diferente (revisão, estado, ponteiro ou versão) é 409 MUDOU_DESDE_A_TELA sem escrita; igual segue o descarte', async () => {
    const fluxo = { versao_vigente_id: null, versao_em_preparacao_id: UV2 }, edicao = { revisao: 2, estado: 'ASSINADA_KIDMAIS', origem_versao_id: UV1 };
    const visto = { versaoId: UV2, revisao: 2, estado: 'ASSINADA_KIDMAIS', versaoEmPreparacaoId: UV2 };
    const corpo = (x: Record<string, unknown>) => ({ acao: 'cancelar_revisao', revisao: 2, motivo: 'Mudou de ideia', esperadoEdicao: { ...visto, ...x } });
    for (const diferenca of [{ revisao: 1 }, { estado: 'EM_ELABORACAO' }, { versaoEmPreparacaoId: null }, { versaoId: UV1 }]) {
        const t = carregar({ fluxo, edicao });
        await recusa(t.porVersao(UV2, corpo(diferenca)), 'MUDOU_DESDE_A_TELA'); assert.deepEqual(t.escritos, [], JSON.stringify(diferenca));
    }
    const t = carregar({ fluxo, edicao });
    assert.deepEqual(await t.porVersao(UV2, corpo({})), { cancelada: true });
    assert.deepEqual(t.escritos.map(e => e.sql.split(' WHERE')[0]), ["UPDATE contrato_edicoes SET estado='CANCELADA',atualizado_por_usuario_id=$2", "UPDATE contrato_versoes SET status='CANCELADA'", 'UPDATE contrato_fluxos SET versao_em_preparacao_id=NULL']);
    // V1 nativa (sem origem, sem revisão operacional): mesmo com o estado visto igual, o servidor recusa o descarte.
    const nativa = carregar({ fluxo: { versao_vigente_id: null, versao_em_preparacao_id: UV1 }, edicao: { revisao: 1, estado: 'EM_ELABORACAO', origem_versao_id: null } });
    await recusa(nativa.porVersao(UV1, { acao: 'cancelar_revisao', revisao: 1, motivo: 'Mudou de ideia', esperadoEdicao: { versaoId: UV1, revisao: 1, estado: 'EM_ELABORACAO', versaoEmPreparacaoId: UV1 } }), GENERICO, /Sem proposta legada aberta/);
    assert.deepEqual(nativa.escritos, []);
});

test('P2-c: descarte sem revisão operacional exige o estado visto (liberar muda o estado sem mudar a revisão); repetição operacional segue sem ele', async () => {
    const fluxo = { versao_vigente_id: null, versao_em_preparacao_id: UV2 }, edicao = { revisao: 2, estado: 'AGUARDANDO_CLIENTE', origem_versao_id: UV1 };
    const t = carregar({ fluxo, edicao });
    await recusa(t.porVersao(UV2, { acao: 'cancelar_revisao', revisao: 2, motivo: 'Mudou de ideia' }), 'MUDOU_DESDE_A_TELA');
    assert.deepEqual(t.escritos, []);
    // Revisão operacional já CANCELADA (repetição da desistência): devolvida sem exigir esperadoEdicao.
    const rep = carregar({ fluxo, edicao, preparacao: { id: 'rev', fechamento_id: 'fechamento', estado: 'CANCELADA' } });
    assert.deepEqual(await rep.porVersao(UV2, { acao: 'cancelar_revisao', revisao: 2, motivo: 'Mudou de ideia' }), { cancelada: true, reutilizado: true });
});

test('rota por contrato: mesma forma da rota por versão, valida o corpo e repassa a empresa pedida', () => {
    const rota = readFileSync('app/api/admin/contratos/[contratoId]/acoes/route.ts', 'utf8');
    assert.match(rota, /acaoContratoPorContratoSchema\.safeParse/); assert.match(rota, /operarContratoPorContrato\(/); assert.match(rota, /searchParams\.get\('empresaId'\)/);
});

test('P3: códigos próprios existem na união de erros', () => {
    const erros = readFileSync('lib/contratos/services/errors.ts', 'utf8');
    for (const codigo of ['CONTRATACAO_MUDOU', 'MUDOU_DESDE_A_TELA', 'BASE_DO_FECHAMENTO_MUDOU','CONTRATACAO_SEM_FLUXO']) assert.match(erros, new RegExp('"' + codigo + '"'), codigo);
});
