import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SELO, semAcento, semAcentoSql, situacaoDoContrato, type EntradaSituacao } from './situacao-contrato.ts';
import { abaPadrao, listaDaUrl, urlContratosDaCliente, urlDaLista, urlSemCliente } from '../../components/admin/contrato-url.ts';

/** F5 (05/12/2026): um só cálculo de situação para lista, ficha da cliente e tela do contrato; busca sem acento. */
const base: EntradaSituacao = {
  status: 'EM_ELABORACAO', origem: 'VIGENTE_FLUXO', temVersao: true, temFluxo: true, temVigente: false,
  estadoPreparacao: null, estadoReferencia: 'EM_ELABORACAO',
};
const selo = (x: Partial<EntradaSituacao>) => situacaoDoContrato({ ...base, ...x }).selo;

test('D-F5-1: tabela de estados → um selo, na ordem cancelado, sem versão, conferir, alteração, etapa, assinado', () => {
  const casos: [string, Partial<EntradaSituacao>, string, string][] = [
    ['em preparação', {}, SELO.EM_PREPARACAO, 'neutro'],
    ['assinado', { status: 'ASSINADO', temVigente: true, estadoReferencia: 'CONCLUIDA' }, SELO.ASSINADO, 'ok'],
    ['falta o buffet', { status: 'AGUARDANDO_ASSINATURA', estadoReferencia: 'EM_ELABORACAO' }, SELO.BUFFET, 'info'],
    ['falta liberar', { status: 'AGUARDANDO_ASSINATURA', estadoReferencia: 'ASSINADA_KIDMAIS' }, SELO.LIBERAR, 'info'],
    ['falta a cliente', { status: 'AGUARDANDO_ASSINATURA', estadoReferencia: 'AGUARDANDO_CLIENTE' }, SELO.CLIENTE, 'info'],
    ['V2 liberada sobre assinado', { status: 'ASSINADO', temVigente: true, estadoPreparacao: 'AGUARDANDO_CLIENTE' }, SELO.ALTERACAO, 'alerta'],
    ['V2 em elaboração sobre assinado', { status: 'ASSINADO', temVigente: true, estadoPreparacao: 'EM_ELABORACAO' }, SELO.ALTERACAO, 'alerta'],
    ['referência inválida', { origem: 'SEM_VERSAO_VALIDA' }, SELO.CONFERIR, 'alerta'],
    ['sem versões (contrato antigo)', { origem: 'SEM_VERSAO_VALIDA', temVersao: false, temFluxo: false }, SELO.CONFERIR, 'alerta'],
    ['cancelado vence tudo', { status: 'CANCELADO', origem: 'SEM_VERSAO_VALIDA', temVigente: true, estadoPreparacao: 'EM_ELABORACAO' }, SELO.CANCELADO, 'neutro'],
  ];
  for (const [nome, x, texto, tom] of casos) assert.deepEqual(selo(x), { texto, tom }, nome);
  assert.equal(SELO.CLIENTE, 'Falta a cliente assinar');
  assert.ok(!Object.values(SELO).includes('Com a cliente' as never), 'o texto antigo saiu');
});

test('D-F5-1: alteração não vale sem vigente nem em contrato cancelado; etapa só quando aguarda assinatura', () => {
  assert.equal(selo({ estadoPreparacao: 'EM_ELABORACAO' }).texto, SELO.EM_PREPARACAO, 'sem vigente não é alteração');
  assert.equal(selo({ status: 'ASSINADO', temVigente: true, estadoPreparacao: 'CANCELADA' }).texto, SELO.ASSINADO, 'edição descartada não é alteração');
  const s = situacaoDoContrato({ ...base, status: 'AGUARDANDO_ASSINATURA', estadoReferencia: 'AGUARDANDO_CLIENTE' });
  assert.equal(s.aguardandoCliente, true); assert.equal(s.etapaAssinatura, 'CLIENTE');
  assert.equal(situacaoDoContrato({ ...base, status: 'CANCELADO' }).aguardandoCliente, false);
  // A preparação tem prioridade sobre a referência para a etapa.
  assert.equal(selo({ status: 'AGUARDANDO_ASSINATURA', estadoPreparacao: 'ASSINADA_KIDMAIS', estadoReferencia: 'EM_ELABORACAO' }).texto, SELO.LIBERAR);
});

test('D-F5-1: lista, ficha da cliente e tela do contrato usam a mesma função', () => {
  for (const arquivo of ['lib/contratos/services/lista-contratos.ts', 'lib/fechamentos/contratacoes.ts', 'components/admin/contrato-tela.ts']) {
    assert.match(readFileSync(arquivo, 'utf8'), /situacaoDoContrato\(/, arquivo);
  }
  assert.doesNotMatch(readFileSync('components/admin/ListaContratos.tsx', 'utf8'), /Com a cliente/);
  assert.match(readFileSync('components/admin/ContratoAdmin.tsx', 'utf8'), /seloDaTela\(data, referencia\)/);
});

test('D-F5-3: semAcento e semAcentoSql usam a mesma tabela, com o mesmo comprimento dos dois lados', () => {
  assert.equal(semAcento('JOÃO Cecília Ñandú ÿ'), 'joao cecilia nandu y');
  assert.equal(semAcento('Conceição'), 'conceicao');
  assert.equal(semAcento('Conceição'), 'conceicao', 'forma decomposta (NFD) também');
  const sql = semAcentoSql('x.nome');
  const [, de, para] = sql.match(/^translate\(lower\(normalize\(x\.nome, NFC\)\), '([^']+)', '([^']+)'\)$/) ?? [];
  assert.ok(de && para, sql);
  assert.equal([...de].length, [...para].length, 'tabelas do translate com o mesmo comprimento');
  for (const [i, c] of [...de].entries()) assert.equal(semAcento(c), para[i], `JS e SQL concordam em ${c}`);
});

test('D-F5-2: link da ficha abre Contratos filtrado pela cliente, em "Todas", sem termo de busca', () => {
  const ID = '00000000-0000-4000-8000-0000000000c1';
  assert.equal(urlContratosDaCliente(ID), `/admin/contratos?clienteId=${ID}`);
  const p = new URLSearchParams(`clienteId=${ID.toUpperCase()}`);
  assert.deepEqual(listaDaUrl(p), { aba: 'todas', emUso: false, clienteId: ID });
  assert.equal(abaPadrao(p), 'todas');
  assert.equal(listaDaUrl(new URLSearchParams('clienteId=nao-e-uuid')).clienteId, null, 'id inválido é ignorado');
  assert.equal(abaPadrao(new URLSearchParams('clienteId=nao-e-uuid')), 'proximas');
  assert.equal(urlDaLista('/admin/contratos', p, 'todas', false), `/admin/contratos?clienteId=${ID.toUpperCase()}`, '"Todas" é o padrão com cliente');
  assert.equal(urlDaLista('/admin/contratos', p, 'proximas', false), `/admin/contratos?clienteId=${ID.toUpperCase()}&filtro=proximas`);
  // "Ver todos os contratos": tira a cliente e volta ao padrão sem cliente.
  assert.equal(urlSemCliente('/admin/contratos', p, 'proximas', false), '/admin/contratos');
  assert.equal(urlSemCliente('/admin/contratos', new URLSearchParams(`clienteId=${ID}&filtro=todas`), 'todas', true), '/admin/contratos?filtro=todas');
});
