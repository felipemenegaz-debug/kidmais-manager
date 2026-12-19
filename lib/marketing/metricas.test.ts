import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { sqlMotivoExclusaoTriagem } from './auditoria-triagem.ts';
import { montarPainel, periodoPadrao, validarPeriodo } from './metricas.ts';
import { percentual, reais, rotuloDominio, centavosDeTexto } from './apresentacao.ts';

const periodo = { de: '2026-10-01', ate: '2026-10-31', unidadeId: null };
const camp = '11111111-1111-4111-8111-111111111111';

test('painel: clique, contato, negociação e contrato são contagens separadas; receita por campanha sem duplicar', () => {
  const p = montarPainel(periodo, {
    cliques: [{ campanha_id: camp, tipo: 'CLIQUE_LINK_CAMPANHA', n: '40' }, { campanha_id: null, tipo: 'CLIQUE_WHATSAPP', n: '7' }],
    contatos: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '4', bruto: '8', extra: '1' }, { campanha_id: null, origem_codigo: 'DESCONHECIDA', n: '3', bruto: '3', extra: '0' }],
    negociacoes: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '2' }, { campanha_id: null, origem_codigo: null, n: '5' }],
    contratos: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '1', valor: '450000' }],
    cancelados: [],
    recebido: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '1', valor: '100000' }],
    campanhas: [{ id: camp, nome: 'Novembro Centro', origem_codigo: 'INSTAGRAM', orcamento_centavos: '80000' }],
    negociacoesSemOrigem: 5,
  });
  const c = p.linhas.find((l) => l.campanhaId === camp)!;
  assert.equal(c.campanhaNome, 'Novembro Centro');
  assert.equal(c.cliquesLink, 40);
  assert.equal(c.contatos, 4);
  assert.equal(c.contatosBrutos, 8);
  assert.equal(c.negociacoes, 2);
  assert.equal(c.contratos, 1);
  assert.equal(c.receitaContratadaCentavos, 450000);
  assert.equal(c.receitaRecebidaCentavos, 100000);
  assert.equal(c.conversao, 0.25);
  assert.equal(c.orcamentoCentavos, 80000);
  // Receita aparece uma vez no total (toque único).
  assert.equal(p.total.receitaContratadaCentavos, 450000);
  assert.equal(p.total.cliquesWhatsapp, 7);
  assert.equal(p.total.contatos, 7);
  assert.equal(p.total.contatosBrutos, 11);
  const desconhecida = p.linhas.find((l) => l.origemCodigo === 'DESCONHECIDA')!;
  assert.equal(desconhecida.conversao, 0, 'tem contatos: conversão calculada (0%)');
  const semRegistro = p.linhas.find((l) => l.origemCodigo === 'SEM_REGISTRO')!;
  assert.equal(semRegistro.negociacoes, 5);
  assert.equal(semRegistro.conversao, null, 'sem contato na linha: indisponível, não zero');
  assert.equal(p.linhas[0].campanhaId, camp, 'campanhas primeiro');
  assert.equal(p.negociacoesSemOrigem, 5);
});


test('SQL da triagem avalia o motivo do último evento do contato na própria empresa', () => {
  const sql = sqlMotivoExclusaoTriagem('k');
  assert.match(sql, /WHEN k\.fechamento_id IS NOT NULL THEN NULL/);
  assert.match(sql, /WHEN k\.status IN \('SPAM', 'DUPLICADO'\) THEN k\.status/);
  assert.match(sql, /WHEN k\.status IN \('ARQUIVADO', 'ARQUIVADO_ATENDIMENTO'\) THEN \([\s\S]*SELECT CASE WHEN au\.dados_depois->>'motivo' IN \('TESTE', 'FORNECEDOR', 'ENGANO'\)/);
  assert.match(sql, /WHERE au\.entidade_tipo = 'MARKETING_CONTATO' AND au\.entidade_id = k\.id\s+AND au\.acao = 'OPORTUNIDADE_TRIAGEM' AND au\.dados_depois->>'empresaId' = k\.empresa_id::text\s+ORDER BY au\.criado_em DESC, au\.id DESC LIMIT 1/);
});

test('painel: negociações herdadas do cliente são informadas à parte (padrão 0 quando a consulta não informa)', () => {
  const vazio = { cliques: [], contatos: [], negociacoes: [], contratos: [], cancelados: [], recebido: [], campanhas: [], negociacoesSemOrigem: 0 };
  assert.equal(montarPainel(periodo, { ...vazio, negociacoesHerdadas: 2 }).negociacoesHerdadas, 2);
  assert.equal(montarPainel(periodo, vazio).negociacoesHerdadas, 0);
});

test('origem da negociação: uma só regra de herança (primeira negociação, sem desconhecida) no painel; festa mostra o painel', () => {
  const atrib = readFileSync('lib/marketing/atribuicao.ts', 'utf8');
  assert.ok(atrib.includes("AND a1.origem_codigo <> '${ORIGEM_DESCONHECIDA}'"), 'desconhecida não é herdada');
  assert.ok(atrib.includes('AND (f0.iniciado_em, f0.id) < (f.iniciado_em, f.id))'), 'só a primeira negociação do cliente');
  // Desde 03/12/2026 a regra única é a atribuição EFETIVA da oportunidade, que começa pela da negociação (com a herança).
  assert.ok(atrib.includes('FROM (${SQL_ORIGEM_NEGOCIACAO}) n JOIN marketing_atribuicoes an ON an.id = n.id'), 'a efetiva parte da negociação com herança');
  // Conversão por campanha (rodada 3, simplificação 1): a trilha lista as correções de qualquer nível ligado à oportunidade
  // sem reconstruir o crédito de cada data, então não há junções paralelas por nível (fa/ca/ka). O crédito vem só da efetiva (alias a).
  const SO_TRILHA = /^\s*LEFT JOIN marketing_atribuicoes (fa|ca|ka) ON .*$/gm;
  assert.ok(atrib.includes('FROM (${SQL_ATRIBUICAO_OPORTUNIDADE}) y) v`;'), 'a visível envolve a efetiva');
  assert.ok(atrib.includes('(com132 ? sqlAtribuicaoOportunidadeVisivelCom132(ambiente) : SQL_ATRIBUICAO_OPORTUNIDADE_SEM_132)'), 'sem a 132, a efetiva só com o corte da cadeia (motivo c)');
  assert.ok(readFileSync('lib/marketing/metricas.ts', 'utf8').includes('const ATRIB = sqlAtribuicaoOportunidadeVisivel(com132);'), 'metricas: regra pela base');
  for (const arquivo of ['lib/marketing/metricas.ts', 'lib/marketing/conversao-campanha.ts']) {
    const fonte = readFileSync(arquivo, 'utf8');
    // Rodada 5: a mesma efetiva, pela regra única de visibilidade (sqlAtribuicaoOportunidadeVisivelCom132 envolve a efetiva).
    // Painel legado: a mesma regra pela base (sqlAtribuicaoOportunidadeVisivel: sem a 132, só o corte da cadeia).
    const atribUsada = arquivo.endsWith('metricas.ts') ? '${ATRIB}' : '${sqlAtribuicaoOportunidadeVisivelCom132(ambiente)}';
    assert.ok(fonte.includes('LEFT JOIN LATERAL (' + atribUsada + ') a ON true'), arquivo);
    assert.equal((fonte.match(SO_TRILHA) ?? []).length, 0, `${arquivo}: nenhuma junção por nível paralela à efetiva`);
    assert.doesNotMatch(fonte.replace(SO_TRILHA, ''), /alvo_tipo = 'FECHAMENTO'/, `${arquivo}: nenhuma junção paralela que ignore a herança`);
  }
  // Rodada 3 (P2): a receita do painel usa a mesma data civil de recebimento do Financeiro e da conversão.
  const metricas = readFileSync('lib/marketing/metricas.ts', 'utf8');
  assert.ok(metricas.includes('${sqlDataRecebimento("r", "v")} BETWEEN $2::date AND $3::date'), 'metricas: sqlDataRecebimento');
  assert.doesNotMatch(metricas, /recebido_em AT TIME ZONE/, 'metricas: nenhuma data de recebimento própria');
  assert.ok(readFileSync('components/festas/FestaConsole.tsx', 'utf8')
    .includes('<OrigemPainel key={data.contrato.fechamento_id} alvoTipo="FECHAMENTO" alvoId={data.contrato.fechamento_id}/>'), 'festa mostra a origem da negociação');
});

test('painel vazio: totais zerados e conversão indisponível (nunca número ilustrativo)', () => {
  const p = montarPainel(periodo, { cliques: [], contatos: [], negociacoes: [], contratos: [], cancelados: [], recebido: [], campanhas: [], negociacoesSemOrigem: 0 });
  assert.deepEqual(p.linhas, []);
  assert.equal(p.total.conversao, null);
  assert.equal(percentual(p.total.conversao), 'indisponível');
});

test('período: padrão de 30 dias e limite de 2 anos', () => {
  assert.deepEqual(periodoPadrao('2026-10-14'), { de: '2026-09-15', ate: '2026-10-14' });
  assert.equal(validarPeriodo('2026-10-01', '2026-10-31'), true);
  assert.equal(validarPeriodo('2026-10-31', '2026-10-01'), false);
  assert.equal(validarPeriodo('2020-01-01', '2026-10-01'), false);
  assert.equal(validarPeriodo('2026-13-01', '2026-10-01'), false);
  // Revisão adversarial da classe 7: data inexistente e ano zero são 400 no painel, não erro do PostgreSQL.
  assert.equal(validarPeriodo('2026-02-01', '2026-02-31'), false);
  assert.equal(validarPeriodo('0000-01-01', '0000-01-31'), false);
  assert.equal(validarPeriodo('2028-02-01', '2028-02-29'), true, 'bissexto');
});

test('apresentação: valor desconhecido é "indisponível"; domínio simulado nunca aparece como ativo real', () => {
  assert.equal(reais(null), 'indisponível');
  assert.match(reais(450000), /4\.500,00/);
  assert.equal(rotuloDominio('ATIVO', true), 'Ativo (simulado)');
  assert.equal(rotuloDominio('ATIVO', false), 'Ativo');
  assert.equal(centavosDeTexto('1.500,50'), 150050);
  assert.equal(centavosDeTexto('abc'), null);
});

test('painel sem valores: receitas e orçamento saem como null; contagens iguais', async () => {
  const { painelSemValores } = await import('./metricas.ts');
  const p = montarPainel(periodo, {
    cliques: [{ campanha_id: camp, tipo: 'CLIQUE_LINK_CAMPANHA', n: '3' }],
    contatos: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '2', extra: '1' }],
    negociacoes: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '1' }],
    contratos: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '1', valor: '450000' }],
    cancelados: [],
    recebido: [{ campanha_id: camp, origem_codigo: 'INSTAGRAM', n: '1', valor: '100000' }],
    campanhas: [{ id: camp, nome: 'Novembro Centro', origem_codigo: 'INSTAGRAM', orcamento_centavos: '80000' }],
    negociacoesSemOrigem: 0,
  });
  assert.equal(p.total.receitaRecebidaCentavos, 100000);
  const s = painelSemValores(p);
  for (const l of [...s.linhas, s.total]) {
    assert.equal(l.orcamentoCentavos, null);
    assert.equal(l.receitaContratadaCentavos, null);
    assert.equal(l.receitaRecebidaCentavos, null);
    assert.equal(l.receitaContratadaSituacao, 'INDISPONIVEL');
  }
  const contagem = (x: typeof p) => x.linhas.map((l) => [l.chave, l.cliquesLink, l.contatos, l.negociacoes, l.contratos, l.conversao]);
  assert.deepEqual(contagem(s), contagem(p));
  assert.ok(!JSON.stringify(s).includes('450000') && !JSON.stringify(s).includes('80000'));
});

test('rota do resumo legado passa o painel pela porta financeira', () => {
  const rota = readFileSync(new URL('../../app/api/admin/marketing/resumo/route.ts', import.meta.url), 'utf8');
  assert.match(rota, /podeLerFinanceiro\(tenant\) \? bruto : painelSemValores\(bruto\)/);
  assert.ok(!/painel = await painelMarketing/.test(rota), 'o painel bruto não sai direto');
});
