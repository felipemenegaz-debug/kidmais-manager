import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classificarContratacao, listarContratacoes, listarContratacoesParaGerar, contratacoesSql, estadosEmContratacao, type ContratacaoRow } from './contratacoes.ts';
import type { DbExecutor } from '../db/contracts';

export const fechamento: ContratacaoRow = {
    id: '11111111-1111-4111-8111-111111111111', clienteId: '22222222-2222-4222-8222-222222222222', cliente: 'Cliente sintético', clienteStatus: 'ATIVO',
    data: '2026-09-19', inicio: '11:00:00', fim: '15:00:00', pacote: 'Pacote sintético', convidados: 40,
    criadoEm: '2026-09-16T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: 'PIX_AVISTA',
    contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, documentoRevisado: false, valorContratual: null, temFesta: false,
};
const comContrato = { ...fechamento, contratoId: 'contrato-sintetico', contratoStatus: 'AGUARDANDO_ASSINATURA', versaoId: 'versao-sintetica', valorContratual: '5000.00' };

for (const [edicaoEstado, documentoRevisado, situacao, acao] of [
    ['EM_ELABORACAO', false, 'Revisão em elaboração', 'Abrir contrato'],
    ['EM_ELABORACAO', true, 'Aguardando assinatura do buffet', 'Assinar pelo buffet'],
    ['ASSINADA_KIDMAIS', true, 'Assinado pelo buffet', 'Abrir contrato'],
    ['AGUARDANDO_CLIENTE', true, 'Aguardando assinatura do cliente', 'Abrir contrato'],
] as const) test(`V2 ${edicaoEstado}/${documentoRevisado} prevalece sobre contrato ASSINADO`, () => {
    const row = { ...comContrato, contratoStatus: 'ASSINADO', versaoId: 'v2', edicaoEstado, documentoRevisado };
    const item = classificarContratacao(row)!;
    assert.equal(item.situacao, situacao);
    assert.equal(item.acao.titulo, acao);
    assert.match(item.acao.href, /versaoId=v2$/);
    assert.equal(item.acessoPublico, edicaoEstado === 'AGUARDANDO_CLIENTE' ? '/contrato/contrato-sintetico' : null);
    assert.doesNotMatch(item.proximoPasso, /verificação operacional da Festa/);
    assert.equal(classificarContratacao({ ...row, temFesta: true }), null);
});

for (const edicaoEstado of ['CONCLUIDA', 'CANCELADA', null]) test(`sem revisão ativa (${edicaoEstado}) mantém alerta de Festa pendente`, () => {
    assert.equal(classificarContratacao({ ...comContrato, contratoStatus: 'ASSINADO', edicaoEstado })?.situacao, 'Formalizado — Festa pendente');
});

for (const status of estadosEmContratacao) test(`${status} sem Festa permanece visível`, () => {
    assert(classificarContratacao({ ...fechamento, status }));
});
test('aprovação e fechamento sem contrato abrem revisão sem UUID manual', () => {
    for (const status of ['AGUARDANDO_APROVACAO', 'AGUARDANDO_CONTRATO']) {
        const item = classificarContratacao({ ...fechamento, status })!;
        assert.equal(item.acao.href, `/admin/fechamentos/${fechamento.id}/revisao`);
        assert.equal(item.acao.titulo, status === 'AGUARDANDO_APROVACAO' ? 'Revisar proposta' : 'Gerar contrato');
    }
});
for (const [edicaoEstado, documentoRevisado, situacao] of [
    ['EM_ELABORACAO', false, 'Contrato em elaboração'],
    ['EM_ELABORACAO', true, 'Aguardando assinatura do buffet'],
    ['ASSINADA_KIDMAIS', true, 'Assinado pelo buffet'],
    ['AGUARDANDO_CLIENTE', true, 'Aguardando assinatura do cliente'],
] as const) test(`edição ${situacao} abre contrato existente`, () => {
    const item = classificarContratacao({ ...comContrato, edicaoEstado, documentoRevisado })!;
    assert.equal(item.situacao, situacao);
    assert.equal(item.acao.href, '/admin/contratos?contratoId=contrato-sintetico&versaoId=versao-sintetica');
    assert.notEqual(item.acao.titulo, 'Gerar contrato');
    assert.equal(item.acessoPublico, edicaoEstado === 'AGUARDANDO_CLIENTE' ? '/contrato/contrato-sintetico' : null);
});
test('Festa criada, inclusive invalidada, sai da fila e contrato cancelado nunca é ativo', () => {
    assert.equal(classificarContratacao({ ...comContrato, temFesta: true }), null);
    assert.equal(classificarContratacao({ ...comContrato, contratoStatus: 'CANCELADO' }), null);
    assert.equal(classificarContratacao({ ...comContrato, edicaoEstado: 'CANCELADA' }), null);
    assert.equal(classificarContratacao({ ...comContrato, contratoStatus: 'ASSINADO', edicaoEstado: 'CANCELADA' })?.situacao, 'Formalizado — Festa pendente');
    for (const status of ['CANCELADO', 'RECUSADO', 'EXPIRADO', 'DESCONHECIDO']) assert.equal(classificarContratacao({ ...fechamento, status }), null);
    assert.doesNotMatch(contratacoesSql, /invalidada_em IS NULL/);
});
test('formalização sem Festa é exceção visível, sem criar outro contrato', () => {
    const item = classificarContratacao({ ...comContrato, contratoStatus: 'ASSINADO', edicaoEstado: 'CONCLUIDA' })!;
    assert.equal(item.situacao, 'Formalizado — Festa pendente');
    assert.equal(item.acao.titulo, 'Abrir contrato');
});
test('consulta única parametrizada compartilha filtro do CRM e aceita contratos ausentes', async () => {
    const chamadas: { sql: string; values?: readonly unknown[] }[] = [];
    const tx = { query: async (sql: string, values?: readonly unknown[]) => {
        chamadas.push({ sql, values }); return { rows: [fechamento, comContrato], rowCount: 2 };
    } } as DbExecutor;
    const empresa = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const itens = await listarContratacoes(tx, empresa, fechamento.clienteId!);
    assert.equal(itens.length, 2); assert.equal(chamadas.length, 1);
    assert.deepEqual(chamadas[0].values, [estadosEmContratacao, fechamento.clienteId, empresa]);
    assert.match(chamadas[0].sql, /LEFT JOIN public.contratos/);
    assert.match(chamadas[0].sql, /f.cliente_id=\$2::uuid/);
    assert.doesNotMatch(chamadas[0].sql, /\b(?:INSERT|UPDATE|DELETE)\b/);
    await listarContratacoes(tx, empresa);
    assert.equal(chamadas[1].values?.[1], null);
});
test('PR-B1: fila de contratações só do tenant comprovado, com filtro na SQL antes da ordenação', async () => {
    const sql = contratacoesSql;
    const where = sql.indexOf('f.empresa_id=$3::uuid'), order = sql.lastIndexOf('ORDER BY');
    assert(where > 0 && where < order);
    const tx = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DbExecutor;
    await assert.rejects(listarContratacoes(tx, ''), /Empresa administrativa/);
    const rota = readFileSync('app/api/admin/fechamentos/contratacoes/route.ts', 'utf8');
    assert.match(rota, /withTenantTransaction/); assert.match(rota, /tenant\.empresaComprovada/);
});
test('para gerar: inclui apenas os dois status elegíveis sem contrato e sem Festa', async () => {
    const linhas = [
        fechamento,
        { ...fechamento, status: 'APROVADO' },
        ...estadosEmContratacao.filter((status) => status !== 'AGUARDANDO_CONTRATO' && status !== 'APROVADO')
            .map((status) => ({ ...fechamento, status })),
        comContrato,
        { ...comContrato, status: 'APROVADO', contratoStatus: 'CANCELADO' },
        { ...fechamento, temFesta: true },
    ];
    const empresa = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const tx = { query: async (sql: string, values: readonly unknown[]) => {
        assert.equal(sql, contratacoesSql);
        assert.deepEqual(values, [estadosEmContratacao, null, empresa]);
        return { rows: linhas };
    } } as unknown as DbExecutor;
    const itens = await listarContratacoesParaGerar(tx, empresa);
    assert.deepEqual(itens.map((i) => [i.status, i.contratoId, i.situacao]), [
        ['AGUARDANDO_CONTRATO', null, 'Aguardando contrato'],
        ['APROVADO', null, 'Proposta aprovada'],
    ]);
    for (const i of itens) assert.equal(i.acao.href, `/admin/fechamentos/${fechamento.id}/revisao`);
});
test('DTO não vaza documentos ou credenciais extras do executor', () => {
    const item = classificarContratacao({ ...fechamento, senha: 'sentinela-nao-real', snapshot: { cpf: 'sentinela-cpf' } } as ContratacaoRow);
    assert.doesNotMatch(JSON.stringify(item), /sentinela|snapshot|senha/);
});
test('CRM mantém cartões; Em contratação da Central aponta para Oportunidades', () => {
    const crm = readFileSync('components/clientes/ClienteProfile.tsx', 'utf8');
    const central = readFileSync('components/festas/FestaConsole.tsx', 'utf8');
    assert.match(crm, /<Contratacoes key=\{cliente.id\} clienteId=\{cliente.id\}/);
    assert.match(central, /href="\/admin\/oportunidades">Em contratação/);
    assert.match(central, /\['Hoje','Próximas','Pendências','Histórico'\]/);
    assert.match(central, /pertenceVisao\(estadoDerivado/);
});

test('F1a: fila — sem versão utilizável fica com o próximo passo "retomar" e o link da última versão descartada; mesmos casos da tela e da lista', async () => {
  const { semVersaoUtilizavelSql } = await import('../contratos/versao-referencia.ts');
  const casos = [
    { nome: 'V1+V2 descartadas', row: { ...comContrato, versaoId: 'v2', edicaoEstado: 'CANCELADA', semVersaoUtilizavel: true, retomavel: true }, situacao: 'Sem versão para assinar' },
    { nome: 'cancelado de verdade', row: { ...comContrato, contratoStatus: 'CANCELADO', versaoId: 'v1', edicaoEstado: 'CANCELADA', semVersaoUtilizavel: false }, situacao: null },
    { nome: 'aguardando normal', row: { ...comContrato, versaoId: 'v1', edicaoEstado: 'AGUARDANDO_CLIENTE', documentoRevisado: true, semVersaoUtilizavel: false }, situacao: 'Aguardando assinatura do cliente' },
    { nome: 'assinado', row: { ...comContrato, contratoStatus: 'ASSINADO', versaoId: 'v1', edicaoEstado: 'CONCLUIDA', semVersaoUtilizavel: false }, situacao: 'Formalizado — Festa pendente' },
  ];
  for (const c of casos) assert.equal(classificarContratacao(c.row)?.situacao ?? null, c.situacao, c.nome);
  const retomar = classificarContratacao(casos[0].row)!;
  assert.equal(retomar.acao.titulo, 'Criar nova versão com estes dados');
  assert.equal(retomar.acao.href, '/admin/contratos?contratoId=contrato-sintetico&versaoId=v2');
  assert.match(retomar.proximoPasso, /criar nova versão/);
  assert.equal(retomar.acessoPublico, null);
  assert.doesNotMatch(JSON.stringify(retomar), /semVersaoUtilizavel|retomavel/);
  // P2 do Astra r2: sem versão CANCELADA para copiar (ex.: só SUBSTITUIDA), a fila não oferece retomar — mesmo critério do
  // servidor (origemDaRetomada) em SQL; o contrato continua na fila com a orientação (cancelar pelo Mais ou suporte).
  const { existeOrigemDaRetomadaSql, ORIENTACAO_SEM_ORIGEM } = await import('../contratos/versao-referencia.ts');
  assert.ok(contratacoesSql.includes('COALESCE(' + existeOrigemDaRetomadaSql('c') + ', false) AS "retomavel"'));
  assert.match(existeOrigemDaRetomadaSql('c'), /rv\.status = 'CANCELADA'/);
  const semOrigem = classificarContratacao({ ...casos[0].row, retomavel: false })!;
  assert.equal(semOrigem.situacao, 'Sem versão para assinar'); assert.equal(semOrigem.acao.titulo, 'Abrir contrato');
  assert.equal(semOrigem.proximoPasso, ORIENTACAO_SEM_ORIGEM); assert.notEqual(semOrigem.acao.titulo, retomar.acao.titulo); assert.doesNotMatch(semOrigem.proximoPasso, /criar nova versão com os dados/i);
  // Sem a marca (linha antiga), edição descartada continua fora da fila.
  assert.equal(classificarContratacao({ ...comContrato, edicaoEstado: 'CANCELADA' }), null);
  // Mesma regra SQL da lista/tela; a versão do link é a maior (descartada), e não versao_atual, só nesse caso.
  const regra = semVersaoUtilizavelSql('c', 'cf');
  assert.ok(contratacoesSql.includes('COALESCE(' + regra + ', false) AS "semVersaoUtilizavel"'));
  assert.ok(contratacoesSql.includes('CASE WHEN ' + regra + ' THEN (SELECT max(uv.numero_versao)'));
  assert.match(contratacoesSql, /ELSE c\.versao_atual END/);
  assert.doesNotMatch(contratacoesSql, /\b(?:INSERT|UPDATE|DELETE)\b/);
  // P2-b do Astra r1: só com a linha do fluxo; contrato antigo sem fluxo no mesmo estado fica "Conferir", sem retomar.
  assert.match(regra, /cf\.contrato_id IS NOT NULL/);
  const { semVersaoSemFluxoSql, ORIENTACAO_SEM_FLUXO, PASSO_RETOMAR } = await import('../contratos/versao-referencia.ts');
  assert.ok(contratacoesSql.includes('COALESCE(' + semVersaoSemFluxoSql('c', 'cf') + ', false) AS "semVersaoSemFluxo"'));
  const legado = classificarContratacao({ ...comContrato, versaoId: 'v2', edicaoEstado: 'CANCELADA', semVersaoSemFluxo: true })!;
  assert.equal(legado.situacao, 'Conferir'); assert.equal(legado.proximoPasso, ORIENTACAO_SEM_FLUXO);
  assert.notEqual(legado.acao.titulo, PASSO_RETOMAR); assert.equal(legado.acao.titulo, 'Abrir contrato'); assert.doesNotMatch(JSON.stringify(legado), /semVersaoSemFluxo|Criar nova versão/);
  // "Para gerar" não muda: contrato existente (inclusive sem versão utilizável) nunca entra.
  const tx = { query: async () => ({ rows: [fechamento, casos[0].row] }) } as unknown as DbExecutor;
  assert.deepEqual((await listarContratacoesParaGerar(tx, 'aaaaaaaa-0000-4000-8000-00000000000a')).map(i => i.contratoId), [null]);
});
