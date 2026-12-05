import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';

const id = '22222222-2222-4222-8222-222222222222';
const fechamento = { id, clienteId: 'cliente', status: 'AGUARDANDO_CONTRATO' };

for (const caso of [
  { nome: 'Gestão sem contrato', gestao: true, contrato: false, corrigir: false, esperado: 'SEM_CONTRATO' },
  { nome: 'Gestão com preparação', gestao: true, contrato: true, corrigir: true, esperado: 'COM_PREPARACAO' },
  { nome: 'equipe sem Gestão', gestao: false, contrato: false, corrigir: false, esperado: undefined },
  { nome: 'Gestão com preparação sem FESTA_CORRIGIR', gestao: true, contrato: true, corrigir: false, esperado: undefined },
]) {
  test('GET da revisão comercial — ' + caso.nome, async () => {
    const tx = executorFalso([
      [/to_regclass/, () => [{ ok: true }]],
      [/FROM contratos WHERE fechamento_id/, () => caso.contrato ? [{ id: 'contrato', status: 'AGUARDANDO_ASSINATURA' }] : []],
      [/FROM contrato_fluxos/, () => [{ versao_vigente_id: null, versao_em_preparacao_id: 'preparacao' }]],
      [/FROM festa_membership_capacidades.*FESTA_CORRIGIR/, () => caso.corrigir ? [{}] : []],
    ]);
    const tenant = { empresaComprovada: 'empresa', membershipId: 'membro', papelAtual: caso.gestao ? 'REPRESENTANTE_AUTORIZADO' : 'EQUIPE' };
    const rota = carregarModulo('app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts', {
      'next/server': { NextResponse: Response },
      'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
      'saas/provar-tenant': { withTenantTransaction: (_sessao: unknown, _empresa: unknown, executar: (db: typeof tx, t: typeof tenant) => unknown) => executar(tx, tenant) },
      'assinatura/paywall': { resumoComercialDaEmpresa: async () => ({ nivel: 'COMPLETO' }) },
      'fechamentos/services/revisao-comercial.service': { obterRevisaoComercial: async () => ({ fechamento, aprovacoes: [] }) },
      'clientes/services': {}, 'comercial/pacotes-admin': {}, 'db/postgres': {},
      'marketing/contatos': {}, 'fechamentos/services/revisao-operacional.service': {},
    });
    const get = rota.GET as (req: { nextUrl: URL }, ctx: { params: Promise<{ fechamentoId: string }> }) => Promise<Response>;
    const resposta = await get({ nextUrl: new URL('http://localhost/revisao') }, { params: Promise.resolve({ fechamentoId: id }) });
    assert.equal(resposta.status, 200);
    const body = await resposta.json();
    assert.deepEqual(body.data, { fechamento, aprovacoes: [], ...(caso.esperado ? { recusa: caso.esperado } : {}) });
    if (!caso.gestao) assert.equal(tx.executados.length, 0);
  });
}

test('cancelamentoNaEmpresa: a mesma condição por empresa na revisão e nas listas (Gestão, acesso COMPLETO, Oportunidades)', async () => {
  for (const caso of [
    { papel: 'EQUIPE', nivel: 'COMPLETO', schema: true, esperado: null, consultas: 0 },
    { papel: 'REPRESENTANTE_AUTORIZADO', nivel: 'SOMENTE_LEITURA', schema: true, esperado: null, consultas: 0 },
    { papel: 'REPRESENTANTE_AUTORIZADO', nivel: 'COMPLETO', schema: false, esperado: 'INDISPONIVEL', consultas: 1 },
    { papel: 'REPRESENTANTE_AUTORIZADO', nivel: 'COMPLETO', schema: true, esperado: 'DISPONIVEL', consultas: 1 },
  ]) {
    const tx = executorFalso([[/to_regclass/, () => [{ ok: caso.schema }]]]);
    const niveis: string[] = [];
    const modulo = carregarModulo('lib/oportunidades/cancelar-fechamento.ts', {
      'assinatura/paywall': { resumoComercialDaEmpresa: async (_tx: unknown, empresa: string) => { niveis.push(empresa); return { nivel: caso.nivel }; } },
      'marketing/contatos': {}, 'fechamentos/services/revisao-operacional.service': {}, 'db/postgres': {},
    });
    const tenant = { empresaComprovada: 'empresa', papelAtual: caso.papel };
    const cancelamento = modulo.cancelamentoNaEmpresa as (tx: unknown, t: typeof tenant) => Promise<string | null>;
    const pode = modulo.podeCancelarFechamentoNaEmpresa as (tx: unknown, t: typeof tenant) => Promise<boolean>;
    assert.equal(await cancelamento(tx, tenant), caso.esperado, `${caso.papel} ${caso.nivel} ${caso.schema}`);
    assert.equal(tx.executados.length, caso.consultas, 'nenhuma consulta por item');
    assert.equal(await pode(tx, tenant), caso.esperado === 'DISPONIVEL');
    assert.equal(niveis.length, caso.papel === 'EQUIPE' ? 0 : 2);
  }
});

test('GET da revisão comercial — Oportunidades fora do ambiente: recusa INDISPONIVEL sem ler o contrato', async () => {
  const tx = executorFalso([[/to_regclass/, () => [{ ok: false }]]]);
  const tenant = { empresaComprovada: 'empresa', membershipId: 'membro', papelAtual: 'REPRESENTANTE_AUTORIZADO' };
  const rota = carregarModulo('app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts', {
    'next/server': { NextResponse: Response },
    'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'saas/provar-tenant': { withTenantTransaction: (_sessao: unknown, _empresa: unknown, executar: (db: typeof tx, t: typeof tenant) => unknown) => executar(tx, tenant) },
    'assinatura/paywall': { resumoComercialDaEmpresa: async () => ({ nivel: 'COMPLETO' }) },
    'fechamentos/services/revisao-comercial.service': { obterRevisaoComercial: async () => ({ fechamento, aprovacoes: [] }) },
    'clientes/services': {}, 'comercial/pacotes-admin': {}, 'db/postgres': {},
    'marketing/contatos': {}, 'fechamentos/services/revisao-operacional.service': {},
  });
  const get = rota.GET as (req: { nextUrl: URL }, ctx: { params: Promise<{ fechamentoId: string }> }) => Promise<Response>;
  const body = await (await get({ nextUrl: new URL('http://localhost/revisao') }, { params: Promise.resolve({ fechamentoId: id }) })).json();
  assert.equal(body.data.recusa, 'INDISPONIVEL');
  assert.equal(tx.executados.filter(e => /FROM contratos/.test(e.sql)).length, 0);
});
