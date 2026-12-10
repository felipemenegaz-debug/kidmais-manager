import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as listaContratos from './lista-contratos.ts';
import { FILTROS, FINANCEIRO_SQL, LIMITE_PAGINA, codificarCursor, decodificarCursor, financeiroDaLinha, interpretarBusca, listarContratosPaginados, dataCalendarioSql } from './lista-contratos.ts';
import { carregarModulo } from '../../acessos/teste-carregador.ts';

const UUID = '00000000-0000-4000-8000-000000000001', EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const linha = (x: Partial<Parameters<typeof financeiroDaLinha>[2][number]> = {}) => ({ contrato_id: 'c', n: 1, status: 'PARCIAL', valor_total_contratado: '6000.00', rec: '200000', est: null, dev: null, aj: null, res: null, invalido: false, ...x });

test('busca: dd/mm/aaaa vira data exata; texto de 2 a 80 caracteres, sem curingas do usuário', () => {
  assert.deepEqual(interpretarBusca('20/04/2027'), { texto: null, data: '2027-04-20' });
  assert.deepEqual(interpretarBusca(''), { texto: null, data: null });
  assert.deepEqual(interpretarBusca('  Helena  '), { texto: 'helena', data: null });
  assert.deepEqual(interpretarBusca('50%_off\\x'), { texto: '50\\%\\_off\\\\x', data: null });
  assert.deepEqual(interpretarBusca('31/02/2027'), { texto: '31/02/2027', data: null }, 'data impossível vira texto');
  assert.deepEqual(interpretarBusca('01/01/0000'), { texto: '01/01/0000', data: null }, 'ano 0000 não vira data (o tipo date recusaria)');
  assert.throws(() => interpretarBusca('a'), /BUSCA_INVALIDA/); assert.throws(() => interpretarBusca('x'.repeat(81)), /BUSCA_INVALIDA/);
});

test('cursor: ida e volta; recusa filtro trocado, formato ou id inválido e combinação nula incoerente', () => {
  const c = { f: 'todas' as const, n: 0 as const, d: '2027-04-20', i: UUID };
  assert.deepEqual(decodificarCursor(codificarCursor(c), 'todas'), c);
  assert.deepEqual(decodificarCursor(codificarCursor({ ...c, n: 1, d: null }), 'todas'), { ...c, n: 1, d: null });
  assert.equal(decodificarCursor(null, 'todas'), null);
  for (const ruim of [codificarCursor(c).slice(2), codificarCursor({ ...c, i: 'x' }), codificarCursor({ ...c, n: 1 }), codificarCursor({ ...c, d: '20/04/2027' }),
    // L-4: data impossível e tipos que não são texto.
    codificarCursor({ ...c, d: '2027-02-31' }), codificarCursor({ ...c, d: '0000-01-01' }), codificarCursor({ ...c, d: '0999-12-31' }), codificarCursor({ ...c, d: ['2027-04-20'] as never }), codificarCursor({ ...c, i: [UUID] as never }), Buffer.from('null').toString('base64url')])
    assert.throws(() => decodificarCursor(ruim, 'todas'), /CURSOR_INVALIDO/);
  assert.throws(() => decodificarCursor(codificarCursor(c), 'proximas'), /CURSOR_INVALIDO/);
});

test('financeiro: mesmas recusas da leitura do contrato viram CONFERIR (inclusive zero pagamentos); sem assinatura e cobrança encerrada', () => {
  assert.deepEqual(financeiroDaLinha('ASSINADO', 'VIGENTE_FLUXO', [linha()]), { tipo: 'OK', recebido: '200000', aCobrar: '400000', obrigacao: '600000', encerrada: false });
  // Ajuste (pode ser negativo), estorno e devolução: obrigação = original + ajustes; líquido = recebido − estornado − devolvido.
  assert.deepEqual(financeiroDaLinha('ASSINADO', 'VIGENTE_LEGADA', [linha({ aj: '-100000', est: '50000', dev: '10000' })]), { tipo: 'OK', recebido: '140000', aCobrar: '360000', obrigacao: '500000', encerrada: false });
  // Reserva ativa não muda líquido nem saldo (só o crédito disponível, fora da lista).
  assert.deepEqual(financeiroDaLinha('ASSINADO', 'VIGENTE_FLUXO', [linha({ rec: '700000', res: '50000' })]), { tipo: 'OK', recebido: '700000', aCobrar: '0', obrigacao: '600000', encerrada: false });
  // Contrato ou pagamento cancelado: nada a cobrar.
  assert.equal((financeiroDaLinha('CANCELADO', 'VIGENTE_FLUXO', [linha()]) as { aCobrar: string }).aCobrar, '0');
  assert.equal((financeiroDaLinha('ASSINADO', 'VIGENTE_FLUXO', [linha({ status: 'CANCELADO' })]) as { encerrada: boolean }).encerrada, true);
  // Recusas: 2 pagamentos, valor negativo, obrigação negativa, reserva maior que o crédito, precisão incompatível.
  for (const [nome, ls] of [['dois pagamentos', [linha({ n: 2 }), linha({ n: 2 })]], ['movimento inválido', [linha({ invalido: true })]], ['obrigação negativa', [linha({ aj: '-700000' })]],
    ['reserva > crédito', [linha({ res: '1' })]], ['precisão', [linha({ valor_total_contratado: '6000.123' })]], ['líquido negativo', [linha({ est: '300000' })]], ['zero pagamentos', []]] as const)
    assert.deepEqual(financeiroDaLinha('ASSINADO', 'VIGENTE_FLUXO', [...ls]), { tipo: 'CONFERIR' }, nome);
  // L-5: somas acima do limite de UM movimento, com movimentos válidos (2 × R$ 6 bi recebidos, estornos quase iguais): a leitura individual aceita; a lista também.
  assert.deepEqual(financeiroDaLinha('ASSINADO', 'VIGENTE_FLUXO', [linha({ rec: '1200000000000', est: '1199999800000' })]), { tipo: 'OK', recebido: '200000', aCobrar: '400000', obrigacao: '600000', encerrada: false });
  for (const o of ['PREPARACAO_INICIAL', 'ATIVA_SEM_FLUXO', 'SEM_VERSAO_VALIDA'] as const) assert.deepEqual(financeiroDaLinha('AGUARDANDO_ASSINATURA', o, [linha()]), { tipo: 'SEM_ASSINATURA' });
});

test('consulta: presa à empresa, contagens sem cursor, página de 50 + 1 e próximo cursor; financeiro só dos itens da página', async () => {
  const chamadas: Array<{ sql: string; params: unknown[] }> = [];
  const linhas = Array.from({ length: LIMITE_PAGINA + 1 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, status: 'ASSINADO', versao_id: 'v', prioridade: 1, data_evento: i === LIMITE_PAGINA || i === 1 ? null : '2027-04-20', data_invalida: i === 1, versao_vigente_id: 'v', estado_preparacao: null, estado_referencia: 'CONCLUIDA',
    snapshot: { contratante: { nomeCompleto: 'Cliente' }, aniversariante: { nome: 'Helena', idadeNoEvento: 6 }, evento: { pacote: { nome: 'Standard' }, convidados: 50 }, comercial: { valorFinalContrato: 6000 } } }));
  const tx = { query: async (sql: string, params: unknown[]) => {
    assert.match(sql.trim(), /^WITH/); chamadas.push({ sql, params });
    if (sql.includes('count(*) FILTER')) return { rows: [Object.fromEntries(FILTROS.map((f, i) => [f, i]))] };
    if (sql.includes('FROM pg JOIN qtd')) return { rows: [] };
    return { rows: linhas };
  } };
  const r = await listarContratosPaginados(tx as never, EMPRESA, { filtro: 'todas', busca: { texto: 'helena', data: null }, cursor: { f: 'todas', n: 0, d: '2027-05-01', i: UUID }, hoje: '2026-10-25' });
  assert.equal(r.itens.length, LIMITE_PAGINA); assert.equal(r.itens[0].aniversariante, 'Helena'); assert.equal(r.itens[0].financeiro.tipo, 'CONFERIR', 'sem pagamento: conferência');
  assert.equal(r.itens[0].dataInvalida, false); assert.equal(r.itens[1].dataInvalida, true); assert.equal(r.itens[1].dataEvento, null);
  assert.deepEqual(decodificarCursor(r.proximoCursor, 'todas'), { f: 'todas', n: 0, d: '2027-04-20', i: linhas[LIMITE_PAGINA - 1].id });
  const [contagens, pagina, fin] = chamadas;
  for (const c of [contagens, pagina]) { assert.match(c.sql, /fech\.empresa_id = \$1::uuid/); assert.match(c.sql, /pac\.empresa_id = \$1::uuid/); assert.equal(c.params[0], EMPRESA); }
  assert.deepEqual(contagens.params.slice(3, 6), [null, null, null], 'contagens antes do cursor');
  assert.deepEqual(pagina.params.slice(3, 6), [0, '2027-05-01', UUID]); assert.match(pagina.sql, new RegExp(`LIMIT ${LIMITE_PAGINA + 1}`));
  assert.match(pagina.sql, /b\.data_evento DESC, b\.id DESC/);
  assert.match(fin.sql, /fech\.empresa_id = \$2::uuid/); assert.deepEqual(fin.params, [linhas.slice(0, LIMITE_PAGINA).map((l) => l.id), EMPRESA]);
  // "Próximas festas" ordena do mais próximo para o mais distante.
  chamadas.length = 0;
  await listarContratosPaginados(tx as never, EMPRESA, { filtro: 'proximas', busca: { texto: null, data: null }, cursor: null, hoje: '2026-10-25' });
  assert.match(chamadas[1].sql, /b\.data_evento ASC, b\.id ASC/); assert.match(chamadas[1].sql, /b\.futura/);
  // F1a: cancelado é só o contrato CANCELADO (sem versão utilizável fica fora de Canceladas); o filtro não depende da edição da referência.
  assert.match(chamadas[1].sql, /NOT \(b\.status = 'CANCELADO'\)/); assert.doesNotMatch(chamadas[1].sql, /b\.estado_referencia (?:=|IS NOT DISTINCT FROM) 'CANCELADA'/);
});

test('data do evento (P3-R1): o snapshot só chega ao cast ::date pelo CASE seguro; "próximas" usa a data validada', async () => {
  const sqls: string[] = [];
  const tx = { query: async (sql: string) => { sqls.push(sql); return { rows: sql.includes('count(*) FILTER') ? [Object.fromEntries(FILTROS.map((f) => [f, 0]))] : [] }; } };
  await listarContratosPaginados(tx as never, EMPRESA, { filtro: 'proximas', busca: { texto: null, data: null }, cursor: null, hoje: '2026-10-25' });
  const seguro = dataCalendarioSql("(ref.snapshot->'evento'->>'data')");
  for (const sql of sqls) {
    assert.ok(sql.includes(seguro), 'data lida pelo CASE seguro');
    assert.equal(sql.split("->>'data')::date").length - 1, 1, 'um único cast da data do snapshot, o do CASE seguro');
    assert.match(sql, /COALESCE\(de\.data >= \$3::date, false\) AS futura/); assert.doesNotMatch(sql, />= \$3::text/);
  }
  // A ordem do CASE: nenhum cast numérico antes do formato, nem cast de data antes do mês e do dia conferidos.
  const ramos = seguro.split(/\bWHEN\b/).slice(1);
  assert.ok(ramos[0].includes("!~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'"), 'dígitos ASCII'); assert.doesNotMatch(seguro, /\\d/, 'nunca \\d (ICU aceita dígitos Unicode)');
  assert.doesNotMatch(ramos[0], /::int|::date/);
  assert.match(ramos[1], /< 1000 OR .* NOT BETWEEN 1 AND 12/); assert.doesNotMatch(ramos[1], /::date/);
  assert.match(ramos[2], /make_date/); assert.match(ramos[2], /THEN \(ref\.snapshot->'evento'->>'data'\)::date END$/);
});

test('etapa de assinatura: prioriza a edição em preparação e só aparece quando aguarda assinatura', async () => {
  const base = { id: UUID, status: 'AGUARDANDO_ASSINATURA', estado_preparacao: null, estado_referencia: null };
  const linhas = [
    { ...base, estado_referencia: 'EM_ELABORACAO' },
    { ...base, estado_referencia: 'ASSINADA_KIDMAIS' },
    { ...base, estado_referencia: 'AGUARDANDO_CLIENTE' },
    base,
    { ...base, estado_referencia: 'CONCLUIDA' },
    { ...base, estado_preparacao: 'ASSINADA_KIDMAIS', estado_referencia: 'AGUARDANDO_CLIENTE' },
    { ...base, status: 'ASSINADO', estado_preparacao: 'AGUARDANDO_CLIENTE', estado_referencia: 'CONCLUIDA' },
    { ...base, status: 'ASSINADO', estado_preparacao: 'ASSINADA_KIDMAIS' },
    { ...base, status: 'CANCELADO', estado_preparacao: 'AGUARDANDO_CLIENTE' },
  ];
  const tx = { query: async (sql: string) => {
    if (sql.includes('count(*) FILTER') || sql.includes('FROM pg JOIN qtd')) return { rows: [] };
    assert.match(sql, /SELECT b\.id, [^\n]*b\.estado_preparacao, b\.estado_referencia, b\.tem_fluxo\s+FROM base b/);
    return { rows: linhas };
  } };
  const r = await listarContratosPaginados(tx as never, EMPRESA, { filtro: 'todas', busca: interpretarBusca(null), cursor: null, hoje: '2026-12-01' });
  assert.deepEqual(r.itens.map((i) => [i.aguardandoCliente, i.etapaAssinatura]), [
    [true, 'BUFFET'], [true, 'LIBERAR'], [true, 'CLIENTE'], [true, 'BUFFET'], [true, 'BUFFET'],
    [true, 'LIBERAR'], [true, 'CLIENTE'], [false, null], [false, null],
  ]);
});

test('financeiro SQL: só movimento válido (não NaN, não negativo, 2 casas, até o limite) chega ao cast; o resto marca invalido', () => {
  for (const c of ['r.valor_bruto', 'e.valor']) {
    assert.ok(FINANCEIRO_SQL.includes(`sum(CASE WHEN (${c} IS NOT NULL AND ${c} <> 'NaN'::numeric AND ${c} >= 0 AND ${c} * 100 = trunc(${c} * 100) AND ${c} * 100 <= 999999999999) THEN (${c} * 100)::bigint END)`), c);
    assert.ok(FINANCEIRO_SQL.includes(`bool_or(NOT (${c} IS NOT NULL AND ${c} <> 'NaN'::numeric`), c);
  }
  assert.doesNotMatch(FINANCEIRO_SQL, /sum(((r.valor_bruto|e.valor) * 100)::bigint)/, 'nenhum cast sem proteção');
});

test('rota da lista: valida busca e cursor antes, lê na transação da empresa comprovada e não mexe na lista antiga', () => {
  const rota = readFileSync('app/api/admin/contratos/lista/route.ts', 'utf8');
  assert.match(rota, /withTenantTransaction\(sessao, q\.get\('empresaId'\), async \(tx, tenant\) =>/);
  assert.match(rota, /listarContratosPaginados\(tx, tenant\.empresaComprovada,/);
  assert.match(rota, /listarContratosImportados\(tx, tenant\.empresaComprovada,/);
  assert.match(rota, /const paraGerar = cursor \? \[\] : \(await listarContratacoesParaGerar\(tx, tenant\.empresaComprovada, clienteId \?\? undefined\)\)/);
  // Cancelar fechamento (05/12/2026): a tela precisa de clienteId, status e contratoId para mostrar o botão só onde o servidor oferece.
  assert.match(rota, /id, clienteId, cliente, data, inicio, fim, pacote, convidados, situacao, status, contratoId, acao: \{ href: acao\.href \}/);
  assert.match(rota, /status: 400/); assert.doesNotMatch(rota, /db\(\)/);
  // Busca e cursor são decodificados ANTES da transação: entrada inválida responde 400 sem consulta.
  assert.ok(rota.indexOf('decodificarCursor(') < rota.indexOf('withTenantTransaction('), 'validação antes da transação');
  assert.match(readFileSync('app/api/admin/contratos/painel/route.ts', 'utf8'), /listarContratosDoTenant\(tx, tenant\.empresaComprovada/);
});

test('rota da lista, "Para gerar": só os campos previstos e podeCancelarFechamento calculado uma vez por resposta', async () => {
  const completo = (id: string, x: Record<string, unknown> = {}) => ({
    id, clienteId: 'cl', cliente: 'Cliente sintético', clienteStatus: 'ATIVO', data: '2027-04-20', inicio: '11:00:00', fim: '15:00:00',
    pacote: 'Standard', convidados: 40, criadoEm: '2026-12-01T10:00:00Z', status: 'AGUARDANDO_CONTRATO', formaPagamento: 'PIX_AVISTA',
    contratoId: null, contratoStatus: null, versaoId: null, edicaoEstado: null, valorContratual: '5000', situacao: 'Aguardando contrato',
    proximoPasso: 'Gerar contrato', acessoPublico: '/publico/x', acao: { titulo: 'Gerar contrato', href: `/admin/fechamentos/${id}/revisao` }, ...x,
  });
  let linhas: unknown[] = [], permitido = true;
  const consultas: unknown[] = [];
  const tenant = { empresaComprovada: EMPRESA, papelAtual: 'REPRESENTANTE_AUTORIZADO' };
  const rota = carregarModulo('app/api/admin/contratos/lista/route.ts', {
    'next/server': { NextResponse: Response },
    'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'contratos/services/lista-contratos': { ...listaContratos, listarContratosPaginados: async () => ({ itens: [], proximoCursor: null, contagens: {} }) },
    'contratos/importados': { listarContratosImportados: async () => [] },
    'fechamentos/contratacoes': { listarContratacoesParaGerar: async () => linhas },
    'financeiro/calculos': { hojeBrasilia: () => '2026-12-05' },
    'http/api-response': { apiErrorResponse: (e: Error) => Response.json({ erro: e.message }, { status: 500 }) },
    'saas/provar-tenant': { withTenantTransaction: (_s: unknown, _e: unknown, work: (tx: unknown, t: typeof tenant) => unknown) => work({}, tenant) },
    'oportunidades/cancelar-fechamento': { podeCancelarFechamentoNaEmpresa: async (_tx: unknown, t: unknown) => { consultas.push(t); return permitido; } },
    'contratos/reservas/leitura-tela': { reservasDaLista: async () => new Map() },
  });
  const ler = async (query = '') => (await (rota.GET as (r: { nextUrl: URL }) => Promise<Response>)({ nextUrl: new URL('http://localhost/api/admin/contratos/lista' + query) })).json();
  linhas = [completo('a'), completo('b'), completo('c', { status: 'APROVADO' })];
  const body = await ler();
  assert.deepEqual(body.data.paraGerar.map((i: object) => Object.keys(i).sort()),
    Array(3).fill(['acao', 'clienteId', 'cliente', 'contratoId', 'convidados', 'data', 'fim', 'id', 'inicio', 'pacote', 'situacao', 'status'].sort()));
  assert.deepEqual(body.data.paraGerar[0].acao, { href: '/admin/fechamentos/a/revisao' });
  for (const campo of ['valorContratual', 'formaPagamento', 'acessoPublico', 'clienteStatus', 'proximoPasso']) assert.doesNotMatch(JSON.stringify(body.data.paraGerar), new RegExp(campo));
  assert.equal(body.data.podeCancelarFechamento, true);
  assert.deepEqual(consultas, [tenant], 'uma leitura por resposta, não por item');
  permitido = false;
  assert.equal((await ler()).data.podeCancelarFechamento, false, 'sem a permissão do servidor');
  for (const sem of [[completo('a', { status: 'APROVADO' })], [completo('a', { contratoId: 'k' })], [completo('a', { clienteId: null })]]) {
    linhas = sem;
    const antes: number = consultas.length;
    assert.equal((await ler()).data.podeCancelarFechamento, false);
    assert.equal(consultas.length, antes, 'sem item cancelável não consulta a empresa');
  }
  // r2 (Astra r1 P2): objeto inteiro do item TABELA (sem a chave revisarProposta, nem nula) e do NEGOCIADA com o link.
  assert.deepEqual(body.data.paraGerar[0], { id: 'a', clienteId: 'cl', cliente: 'Cliente sintético', data: '2027-04-20', inicio: '11:00:00', fim: '15:00:00',
    pacote: 'Standard', convidados: 40, situacao: 'Aguardando contrato', status: 'AGUARDANDO_CONTRATO', contratoId: null, acao: { href: '/admin/fechamentos/a/revisao' } });
  const negociado = { titulo: 'Revisar proposta', href: '/admin/fechamentos/negociados/p1' };
  linhas = [completo('n', { revisarProposta: negociado }), completo('t', { revisarProposta: null })];
  const comNegociado = (await ler()).data.paraGerar;
  assert.deepEqual(comNegociado[0], { id: 'n', clienteId: 'cl', cliente: 'Cliente sintético', data: '2027-04-20', inicio: '11:00:00', fim: '15:00:00',
    pacote: 'Standard', convidados: 40, situacao: 'Aguardando contrato', status: 'AGUARDANDO_CONTRATO', contratoId: null, acao: { href: '/admin/fechamentos/n/revisao' }, revisarProposta: negociado });
  assert.equal('revisarProposta' in comNegociado[1], false, 'nulo não vira chave');
});

test('F1a: classificação da lista — sem versão utilizável sai de Canceladas, fica em Todas e Aguardando com o selo; mesmos casos da tela e da fila', async () => {
  // Mesmos casos de contrato-tela.test.ts e contratacoes.test.ts: V1+V2 descartadas, cancelado de verdade, aguardando normal, assinado.
  const casos = [
    { nome: 'V1+V2 descartadas', linha: { status: 'AGUARDANDO_ASSINATURA', prioridade: 5, estado_referencia: 'CANCELADA', estado_preparacao: null, versao_vigente_id: null, tem_fluxo: true }, semVersao: true, cancelado: false, etapa: null },
    { nome: 'cancelado de verdade', linha: { status: 'CANCELADO', prioridade: 5, estado_referencia: 'CANCELADA', estado_preparacao: null, versao_vigente_id: null, tem_fluxo: true }, semVersao: false, cancelado: true, etapa: null },
    { nome: 'aguardando normal', linha: { status: 'AGUARDANDO_ASSINATURA', prioridade: 3, estado_referencia: 'AGUARDANDO_CLIENTE', estado_preparacao: 'AGUARDANDO_CLIENTE', versao_vigente_id: null, tem_fluxo: true }, semVersao: false, cancelado: false, etapa: 'CLIENTE' },
    { nome: 'assinado', linha: { status: 'ASSINADO', prioridade: 1, estado_referencia: 'CONCLUIDA', estado_preparacao: null, versao_vigente_id: UUID, tem_fluxo: true }, semVersao: false, cancelado: false, etapa: null },
  ];
  const sqls: string[] = [];
  const tx = { query: async (sql: string) => { sqls.push(sql); return { rows: sql.includes('count(*) FILTER') || sql.includes('FROM pg JOIN qtd') ? [] : casos.map((c, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, snapshot: null, ...c.linha })) }; } };
  const r = await listarContratosPaginados(tx as never, EMPRESA, { filtro: 'todas', busca: interpretarBusca(null), cursor: null, hoje: '2026-12-01' });
  for (const [i, c] of casos.entries()) {
    const item = r.itens[i];
    assert.deepEqual([item.semVersao, item.cancelado, item.etapaAssinatura], [c.semVersao, c.cancelado, c.etapa], c.nome);
    if (c.semVersao) assert.equal(item.aguardandoCliente, true, 'segue em Aguardando assinatura');
  }
  // P2-b do Astra r1: o mesmo estado sem a linha do fluxo (contrato antigo) não é "sem versão" (nada de retomar): fica "Conferir".
  const legado = { query: async (sql: string) => ({ rows: sql.includes('count(*) FILTER') || sql.includes('FROM pg JOIN qtd') ? [] : [{ id: UUID, snapshot: null, ...casos[0].linha, tem_fluxo: false }] }) };
  const itemLegado = (await listarContratosPaginados(legado as never, EMPRESA, { filtro: 'todas', busca: interpretarBusca(null), cursor: null, hoje: '2026-12-01' })).itens[0];
  assert.deepEqual([itemLegado.semVersao, itemLegado.cancelado, itemLegado.referencia.diagnostico], [false, false, true]);
  // A página lê a coluna do fluxo (sem ela, todo contrato pareceria legado).
  assert.match(sqls.find(s => s.includes('FROM base b WHERE'))!, /b\.tem_fluxo/);
  assert.match(sqls[0], /\(cf\.contrato_id IS NOT NULL\) AS tem_fluxo/);
  // Filtros: só o contrato CANCELADO vai para Canceladas; Todas e Aguardando não olham a edição da referência.
  for (const filtro of ['todas', 'aguardando', 'canceladas'] as const) {
    sqls.length = 0;
    await listarContratosPaginados(tx as never, EMPRESA, { filtro, busca: interpretarBusca(null), cursor: null, hoje: '2026-12-01' });
    const pagina = sqls.find(s => s.includes('FROM base b WHERE'))!;
    assert.doesNotMatch(pagina, /estado_referencia[^\n]*'CANCELADA'/, filtro);
    assert.match(pagina, filtro === 'canceladas' ? /FROM base b WHERE \(b\.status = 'CANCELADO'\)/ : /NOT \(b\.status = 'CANCELADO'\)/, filtro);
  }
  // Contrato sem nenhuma versão (prioridade nula) não é "sem versão utilizável" (a regra SQL exige versão).
  const vazio = { query: async (sql: string) => ({ rows: sql.includes('count(*) FILTER') || sql.includes('FROM pg JOIN qtd') ? [] : [{ id: UUID, status: 'AGUARDANDO_ASSINATURA', prioridade: null, snapshot: null }] }) };
  assert.equal((await listarContratosPaginados(vazio as never, EMPRESA, { filtro: 'todas', busca: interpretarBusca(null), cursor: null, hoje: '2026-12-01' })).itens[0].semVersao, false);
});

test('F4b (r1, Fable P2): a rota da lista junta o prazo da reserva só nos contratos que têm reserva aberta', async () => {
  const pedidas: unknown[] = [];
  const tenant = { empresaComprovada: EMPRESA, papelAtual: 'REPRESENTANTE_AUTORIZADO' };
  const reserva = { texto: 'Horário reservado até 11/12 12:00', selo: 'Vence amanhã', vencida: false };
  const rota = carregarModulo('app/api/admin/contratos/lista/route.ts', {
    'next/server': { NextResponse: Response },
    'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'contratos/services/lista-contratos': { ...listaContratos, listarContratosPaginados: async () => ({ itens: [{ id: 'k1', contratante: 'A' }, { id: 'k2', contratante: 'B' }], proximoCursor: null, contagens: {} }) },
    'contratos/importados': { listarContratosImportados: async () => [] },
    'fechamentos/contratacoes': { listarContratacoesParaGerar: async () => [] },
    'financeiro/calculos': { hojeBrasilia: () => '2026-12-05' },
    'http/api-response': { apiErrorResponse: (e: Error) => Response.json({ erro: e.message }, { status: 500 }) },
    'saas/provar-tenant': { withTenantTransaction: (_s: unknown, _e: unknown, work: (tx: unknown, t: typeof tenant) => unknown) => work({}, tenant) },
    'oportunidades/cancelar-fechamento': { podeCancelarFechamentoNaEmpresa: async () => false },
    'contratos/reservas/leitura-tela': { reservasDaLista: async (_tx: unknown, empresa: string, ids: string[]) => { pedidas.push({ empresa, ids }); return new Map([['k1', reserva]]); } },
  });
  const body = await (await (rota.GET as (r: { nextUrl: URL }) => Promise<Response>)({ nextUrl: new URL('http://localhost/api/admin/contratos/lista') })).json();
  assert.deepEqual(pedidas, [{ empresa: EMPRESA, ids: ['k1', 'k2'] }], 'uma leitura por página, presa à empresa comprovada');
  assert.deepEqual(body.data.itens[0].reserva, reserva);
  assert.equal('reserva' in body.data.itens[1], false, 'sem reserva, sem a chave');
});
