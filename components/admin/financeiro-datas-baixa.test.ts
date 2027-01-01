import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, achar, texto, type Elemento } from './teste-componente.ts';
import * as calculos from '../../lib/financeiro/calculos.ts';
import * as submissao from '../../lib/financeiro/submissao.ts';
import * as apresentacao from './financeiro-apresentacao.ts';
import * as pixEstado from './pix-a-confirmar-estado.ts';

// 21:30 de 30/11 em Brasília: em UTC já é 01/12.
const NOITE_DO_ULTIMO_DIA = new Date('2026-12-01T00:30:00.000Z');
const DIA_ESPERADO = '2026-11-30';

function telas() {
  return carregarComponente('components/admin/FinanceiroTelas.tsx', {
    'next/link': { default: function Link() {} },
    '@/lib/http/admin-fetch': { adminFetch: async () => { throw new Error('não acessar rede'); } },
    '@/lib/financeiro/calculos': calculos,
    '@/lib/financeiro/submissao': submissao,
    './AdminPrimaryButton': { AdminPrimaryButton: 'button' },
    './financeiro.module.css': cssFalso,
    './financeiro-apresentacao': apresentacao,
    './PixParcela': { PixParcela: 'div' },
    './PixAConfirmar': { PixAConfirmar: 'div' },
    './pix-a-confirmar-estado': pixEstado,
  });
}

function sugestaoDoDialogo(tela: 'receber' | 'pagar', amostra: object) {
  const carregado = telas();
  const antes = carregado.render('default', { tela, amostra }) as Elemento;
  const tabela = elementos(antes).find((e) => (e.type as { name?: string }).name === 'Tabela');
  assert(tabela);
  (tabela.props.linhas as Array<{ acao: () => void }>)[0].acao();
  const depois = carregado.render('default', { tela, amostra });
  const campo = elementos(depois).find((e) => (e.type as { name?: string }).name === 'Campo' && e.props.nome === 'data');
  assert(campo, 'campo Data do diálogo');
  return campo.props.padrao;
}

test('às 21:30 de Brasília no último dia do mês, recebimento e pagamento sugerem o próprio dia', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOITE_DO_ULTIMO_DIA });
  assert.equal(new Date().toISOString().slice(0, 10), '2026-12-01', 'o relógio do caso já virou em UTC');
  assert.equal(sugestaoDoDialogo('receber', { recebiveis: [
    { id: 'p', cliente: 'Ana', pacote: 'Premium', vencimento: '2026-11-30', valorCentavos: 1000, saldoCentavos: 1000, status: 'A receber' },
  ] }), DIA_ESPERADO);
  assert.equal(sugestaoDoDialogo('pagar', { contas: [
    { id: 'c', descricao: 'Aluguel', favorecido: null, categoria: 'Fixos', vencimento: '2026-11-30', valorCentavos: 1000, saldoCentavos: 1000, status: 'A pagar' },
  ] }), DIA_ESPERADO);
});

test('na festa, o recebimento sugere o dia de Brasília', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOITE_DO_ULTIMO_DIA });
  const festa = carregarComponente('components/festas/FestaFinanceiro.tsx', {
    'next/link': { default: 'a' },
    '@/lib/http/admin-fetch': { adminFetch: async () => { throw new Error('não acessar rede'); } },
    '@/lib/financeiro/calculos': calculos,
    '@/lib/financeiro/submissao': submissao,
    './festa.module.css': cssFalso,
    '@/components/admin/PixParcela': { PixParcela: 'div' },
    '@/components/admin/financeiro-apresentacao': apresentacao,
  });
  const amostra = {
    contratadoCentavos: 1000, recebidoCentavos: 0, saldoCentavos: 1000, custosCentavos: null, margemEstimadaCentavos: null, resultadoCaixaCentavos: null,
    recebimentos: [{ id: 'p', parcela: 1, vencimento: '2026-11-30', valorCentavos: 1000, status: 'A receber' }], despesas: [],
  };
  const antes = festa.render('default', { festaId: 'f', amostra });
  (achar(antes, 'button', 'Registrar recebimento').props.onClick as () => void)();
  const depois = festa.render('default', { festaId: 'f', amostra });
  assert.equal(achar(depois, 'input', 'Data').props.defaultValue, DIA_ESPERADO);
});

test('vencimento e data aparecem como dia/mês/ano nas telas do financeiro, sem deslocar o dia', () => {
  const celulas = (tela: 'receber' | 'pagar' | 'fluxo', amostra: object) => {
    const tabela = elementos(telas().render('default', { tela, amostra })).find((e) => (e.type as { name?: string }).name === 'Tabela');
    assert(tabela);
    return (tabela.props.linhas as Array<{ celulas: unknown[] }>)[0].celulas;
  };
  assert.equal(celulas('receber', { recebiveis: [
    { id: 'p', cliente: 'Ana', pacote: 'Premium', vencimento: '2026-12-10', valorCentavos: 1000, saldoCentavos: 1000, status: 'A receber' },
  ] })[2], '10/12/2026');
  assert.equal(celulas('pagar', { contas: [
    { id: 'c', descricao: 'Aluguel', favorecido: null, categoria: 'Fixos', vencimento: '2026-12-01', valorCentavos: 1000, saldoCentavos: 1000, status: 'A pagar' },
  ] })[3], '01/12/2026');
  assert.equal(celulas('fluxo', { fluxo: { versao: calculos.VERSAO_RESUMO_FINANCEIRO, saldoInicialCentavos: null, entradasCentavos: 0, saidasCentavos: 0, saldoFinalCentavos: null, linhas: [
    { data: '2026-11-30', descricao: 'A receber — Ana', entrada: 1000, saida: 0, saldo: null, tipo: 'previsto' },
  ] } })[0], '30/11/2026');
  const visao = telas().render('default', { tela: 'visao', amostra: {
    recebiveis: [{ id: 'p', cliente: 'Ana', pacote: 'Premium', vencimento: '2026-12-10', valorCentavos: 1000, saldoCentavos: 1000, status: 'A receber' }],
    contas: [{ id: 'c', descricao: 'Aluguel', favorecido: null, categoria: 'Fixos', vencimento: '2026-12-01', valorCentavos: 1000, saldoCentavos: 1000, status: 'A pagar' }],
  } });
  const listas = elementos(visao).filter((e) => (e.type as { name?: string }).name === 'Lista');
  assert.deepEqual(listas.map((l) => (l.props.itens as Array<{ detalhe: string }>)[0].detalhe), ['10/12/2026', '01/12/2026']);
  const fluxo = telas().render('default', { tela: 'fluxo', amostra: { fluxo: {
    versao: calculos.VERSAO_RESUMO_FINANCEIRO, saldoInicialCentavos: null, entradasCentavos: 0, saidasCentavos: 0, saldoFinalCentavos: null,
    motivoSaldo: 'ATRAVESSA_ABERTURA', abertura: { versao: 1, dataBase: '2026-11-01', saldoCentavos: 0 }, linhas: [
      { data: '2026-11-30', descricao: 'A receber — Ana', entrada: 1000, saida: 0, saldo: null, tipo: 'previsto' },
    ],
  } } });
  const aviso = elementos(fluxo).find((e) => (e.type as { name?: string }).name === 'AvisoSaldo');
  assert(aviso, 'aviso do saldo de abertura');
  assert.match(texto((aviso.type as (p: unknown) => unknown)(aviso.props)),/O saldo começa em 01\/11\/2026, data do saldo de abertura\./);
});

test('na festa, o vencimento da parcela aparece como dia/mês/ano', () => {
  const festa = carregarComponente('components/festas/FestaFinanceiro.tsx', {
    'next/link': { default: 'a' },
    '@/lib/http/admin-fetch': { adminFetch: async () => { throw new Error('não acessar rede'); } },
    '@/lib/financeiro/calculos': calculos,
    '@/lib/financeiro/submissao': submissao,
    './festa.module.css': cssFalso,
    '@/components/admin/PixParcela': { PixParcela: 'div' },
    '@/components/admin/financeiro-apresentacao': apresentacao,
  });
  const amostra = {
    contratadoCentavos: 1000, recebidoCentavos: 0, saldoCentavos: 1000, custosCentavos: null, margemEstimadaCentavos: null, resultadoCaixaCentavos: null,
    recebimentos: [{ id: 'p', parcela: 1, vencimento: '2026-11-30', valorCentavos: 1000, status: 'A receber' }], despesas: [],
  };
  const pagina = texto(festa.render('default', { festaId: 'f', amostra }));
  assert.match(pagina, /Parcela 1 · 30\/11\/2026 ·/);
  assert.doesNotMatch(pagina, /2026-11-30/);
});
