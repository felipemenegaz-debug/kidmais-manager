/**
 * 166 C1 (desenho reduzido): propriedade da classificação pura por enumeração. A tabela esperada (oraculo) é escrita aqui a
 * partir do desenho, sem usar nada da implementação além dos tipos: estados × status (conhecidos + inventado + nenhum
 * pagamento) × excluída × valor × forma × devolução × outros × principal × referência × idade × busca × versão da busca.
 * Só CRIANDO, INCERTA e ATIVA têm caminho normal; a leitura diz NADA, PRONTO, CONFERIR, APOSENTAR (ATIVA excluída) ou as
 * ações de leitura (esperar, ligar, buscar o QR, inconclusivo); o padrão é CONFERIR e PRONTO só existe no caminho exato.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscaDaCobranca, dadosDoCredito, decidir, decidirEncerrada, evidenciasDe, fatosNovos, idsDaCobranca, valorDevolvidoDe, type CobrancaObservada, type Observacao } from './decisao.ts';
import type { CobrancaProvedor } from '../provedor/contrato.ts';

const AGORA = new Date('2026-12-17T15:00:00.000Z');
const ONTEM = '2026-12-16';
const NOSSA = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const OUTRA_REF = '0a0a0a0a-0b0b-4c0c-8d0d-0e0e0e0e0e0e';
const VALOR = 15_000;

const ESTADOS = ['CRIANDO', 'INCERTA', 'ATIVA', 'PAGA', 'CANCELADA', 'EXPIRADA', 'FALHOU', 'ESTADO_INVENTADO'];
const STATUS = ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'DUNNING_REQUESTED', 'AWAITING_RISK_ANALYSIS',
  'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'PARTIALLY_REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL',
  'STATUS_INVENTADO', 'NENHUM'];
// Escrito aqui: quem já recebeu (pede a lista de devoluções). Disputa e devolução contam como crédito recebido.
const CREDITO = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS',
  'PARTIALLY_REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const EM_ABERTO = new Set(['PENDING', 'OVERDUE']);

type Caso = {
  estado: string; status: string; excluida: boolean; difere: 'NADA' | 'VALOR' | 'VENCIMENTO'; pix: boolean; devolucao: boolean | 'FALHOU';
  outros: 0 | 1 | 'MUITOS'; principal: 'PRESENTE' | '404' | '404_MESMO' | 'FALHOU' | 'SEM_ID'; mesmaRef: boolean; velha: boolean; buscaFalhou: boolean;
  /** O mesmo id na busca: igual à consulta direta, em disputa, pendente (não excluída) ou ausente da busca completa (r10 nº 1). */
  buscaVe: 'IGUAL' | 'DISPUTA' | 'PENDENTE' | 'SEM';
};

function montar(k: Caso) {
  const p: CobrancaProvedor | null = k.status === 'NENHUM' ? null : {
    id: 'pay_P', status: k.status, billingType: k.pix ? 'PIX' : 'BOLETO', valorCentavos: k.difere !== 'VALOR' ? VALOR : VALOR + 1,
    liquidoCentavos: (k.difere !== 'VALOR' ? VALOR : VALOR + 1) - 99, referencia: k.mesmaRef ? NOSSA : OUTRA_REF,
    // r10 nº 4: vencimento mudado no provedor (nas duas fontes) nunca é o caminho normal.
    vencimento: k.difere === 'VENCIMENTO' ? '2026-12-20' : ONTEM, pagoEm: ONTEM, pagoClienteEm: ONTEM, pagoProvedorEm: ONTEM, excluida: k.excluida,
  };
  const q: CobrancaProvedor = { id: 'pay_Q', status: 'PENDING', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: null, referencia: NOSSA,
    vencimento: ONTEM, pagoEm: null, pagoClienteEm: null, pagoProvedorEm: null, excluida: false };
  // '404_MESMO' (r9 nº 1): a consulta do id gravado dá 404 e a busca mostra esse MESMO id.
  const idExterno = k.principal === 'SEM_ID' ? null : k.principal === '404' ? 'pay_X' : p ? 'pay_P' : 'pay_X';
  const principal: Observacao['principal'] = k.principal === 'SEM_ID' ? null : k.principal === '404' || k.principal === '404_MESMO' ? 'AUSENTE' : k.principal === 'FALHOU' ? 'FALHOU'
    : p ?? 'AUSENTE';
  // A busca devolve o SEU objeto (nunca o mesmo da consulta direta), igual ou divergente.
  const pb: CobrancaProvedor | null = !p || k.buscaVe === 'SEM' ? null : k.buscaVe === 'IGUAL' ? { ...p }
    : k.buscaVe === 'DISPUTA' ? { ...p, status: p.status === 'CHARGEBACK_DISPUTE' ? 'RECEIVED' : 'CHARGEBACK_DISPUTE' }
    : { ...p, status: p.status === 'PENDING' ? 'OVERDUE' : 'PENDING', excluida: false };
  const lista = [...(pb ? [pb] : []), ...(k.outros === 1 ? [q] : [])];
  const busca: Observacao['busca'] = k.buscaFalhou ? 'FALHOU' : k.outros === 'MUITOS' ? 'LISTA_LONGA' : lista;
  const devolucao = new Map<string, number | 'FALHOU'>();
  if (p) devolucao.set(p.id, k.devolucao === 'FALHOU' ? 'FALHOU' : k.devolucao ? 1 : 0);
  if (k.outros === 1) devolucao.set(q.id, 0);
  const c: CobrancaObservada = { id: NOSSA, estado: k.estado, idExterno, valorCentavos: VALOR,
    criadaEm: new Date(AGORA.getTime() - (k.velha ? 25 * 3600_000 : 3 * 60_000)), temQr: true, vencimento: ONTEM };
  return { c, o: { principal, busca, devolucao } as Observacao, p };
}

/** O que o desenho reduzido manda, escrito sem a implementação: só CRIANDO, INCERTA e ATIVA têm caminho normal. */
function oraculo({ c, o }: ReturnType<typeof montar>): { acao: string } {
  const versoes: CobrancaProvedor[] = [];
  if (o.principal && typeof o.principal === 'object') versoes.push(o.principal);
  if (Array.isArray(o.busca)) versoes.push(...o.busca);
  const vistos: CobrancaProvedor[] = [];
  for (const x of versoes) if (!vistos.some((v) => v.id === x.id)) vistos.push(x);
  const divergente = versoes.some((x) => versoes.some((y) => y.id === x.id && (y.status !== x.status || y.excluida !== x.excluida)));
  const respondeu = (x: CobrancaProvedor) => !CREDITO.has(x.status) || typeof o.devolucao.get(x.id) === 'number';
  const completa = o.principal !== 'FALHOU' && o.busca !== 'FALHOU' && versoes.every(respondeu);
  const exato = (x: CobrancaProvedor) => x.referencia === NOSSA && x.billingType === 'PIX' && x.valorCentavos === VALOR && x.vencimento === c.vencimento;
  const ehPrincipal = (x: CobrancaProvedor) => exato(x) && x.id === c.idExterno;
  const cabe = (x: CobrancaProvedor) => {
    if (c.estado === 'CRIANDO' || c.estado === 'INCERTA') return exato(x) && !x.excluida && ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED'].includes(x.status);
    if (c.estado === 'ATIVA') return ehPrincipal(x) && (EM_ABERTO.has(x.status) || (!x.excluida && (x.status === 'RECEIVED' || x.status === 'CONFIRMED')));
    // Fora da leitura (terminais e desconhecidos): nenhum pagamento é normal.
    return false;
  };
  const contradito = o.principal === 'AUSENTE' && versoes.some((x) => x.id === c.idExterno);
  const anormal = o.busca === 'LISTA_LONGA' || vistos.length > 1 || (o.principal === 'AUSENTE' && c.estado !== 'ATIVA') || divergente || contradito
    || versoes.some((x) => Number(o.devolucao.get(x.id)) > 0 || !cabe(x));
  if (anormal) return { acao: 'CONFERIR' };
  if (!completa) return { acao: 'INCONCLUSIVO' };
  const x = vistos[0];
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA': return { acao: x ? 'LIGAR' : 'INCONCLUSIVO' };
    case 'ATIVA':
      if (!x || x.excluida) return { acao: 'APOSENTAR' };
      // r10 nº 1: PRONTO só com o id na consulta direta E na busca completa.
      if (x.status === 'RECEIVED') return Array.isArray(o.busca) && o.busca.some((b) => b.id === x.id) && typeof o.principal === 'object' && o.principal?.id === x.id
        ? { acao: 'PRONTO' } : { acao: 'CONFERIR' };
      if (x.status === 'CONFIRMED') return { acao: 'INCONCLUSIVO' };
      return { acao: 'NADA' };
    default: return { acao: 'CONFERIR' };
  }
}

function* casos(): Generator<Caso> {
  for (const estado of ESTADOS) for (const status of STATUS) for (const excluida of [false, true]) for (const difere of ['NADA', 'VALOR', 'VENCIMENTO'] as const)
    for (const pix of [true, false]) for (const devolucao of [false, true, 'FALHOU'] as const) for (const outros of [0, 1, 'MUITOS'] as const)
      for (const principal of ['PRESENTE', '404', '404_MESMO', 'FALHOU', 'SEM_ID'] as const) for (const mesmaRef of [true, false]) for (const velha of [false, true])
        for (const buscaFalhou of [false, true]) for (const buscaVe of ['IGUAL', 'DISPUTA', 'PENDENTE', 'SEM'] as const)
          yield { estado, status, excluida, difere, pix, devolucao, outros, principal, mesmaRef, velha, buscaFalhou, buscaVe };
}

const EVIDENCIA_VALIDA = /^[^\u0000-\u001f\u007f-\u009f]{1,200}$/;

test('166 C1: a classificação segue a tabela do desenho reduzido em todas as combinações; PRONTO só no caminho exato; o padrão é CONFERIR', () => {
  let total = 0, prontos = 0, conferir = 0;
  const contagem = new Map<string, number>();
  for (const k of casos()) {
    total += 1;
    const m = montar(k);
    const d = decidir(m.c, m.o, AGORA);
    const esperado = oraculo(m);
    const rotulo = JSON.stringify(k);
    assert.equal(d.acao, esperado.acao, rotulo);
    contagem.set(d.acao, (contagem.get(d.acao) ?? 0) + 1);
    if (d.acao === 'CONFERIR' || d.acao === 'PRONTO') for (const e of d.evidencias) assert.match(e, EVIDENCIA_VALIDA, rotulo);
    if (d.acao === 'CONFERIR') { conferir += 1; assert.ok(d.evidencias.length > 0, rotulo); }
    if (d.acao === 'PRONTO') {
      prontos += 1;
      // Caminho exato, conferido aqui de novo sem o oráculo: ATIVA com id, principal RECEIVED nossa, PIX, valor, não
      // excluída, sem devolução, sem outros, observação completa.
      assert.ok(k.estado === 'ATIVA' && k.status === 'RECEIVED' && !k.excluida && k.difere === 'NADA' && k.pix && k.devolucao === false
        && k.outros === 0 && k.principal === 'PRESENTE' && k.mesmaRef && !k.buscaFalhou && k.buscaVe === 'IGUAL', rotulo);
      assert.equal(d.pagamento.id, 'pay_P');
      assert.equal(d.pagamento.pagoEm, ONTEM);
      assert.equal(d.dados.taxaCentavos, 99);
    }
    // Fora da leitura nunca há ação que escreva na cobrança (ligar, aposentar) nem PRONTO.
    if (!['CRIANDO', 'INCERTA', 'ATIVA'].includes(k.estado)) assert.ok(d.acao === 'CONFERIR' || d.acao === 'INCONCLUSIVO', rotulo);
  }
  assert.equal(total, ESTADOS.length * STATUS.length * 2 * 3 * 2 * 3 * 3 * 5 * 2 * 2 * 2 * 4);
  // Só a ATIVA, nas duas idades: o caminho exato existe e é único.
  assert.equal(prontos, 2);
  assert.ok(conferir > total / 2, 'o padrão é CONFERIR');
  for (const acao of ['CONFERIR', 'INCONCLUSIVO', 'LIGAR', 'NADA', 'PRONTO', 'APOSENTAR']) assert.ok((contagem.get(acao) ?? 0) > 0, acao);
  assert.equal(contagem.get('BAIXAR') ?? 0, 0, 'a leitura nunca baixa');
});

test('166 C1: estado desconhecido é CONFERIR; CRIANDO recente espera; crédito sem dados conclusivos vai a CONFERIR; QR', () => {
  const exata: Caso = { estado: 'ATIVA', status: 'RECEIVED', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 0,
    principal: 'PRESENTE', mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' };
  const m = montar(exata);
  assert.equal(decidir(m.c, m.o, AGORA).acao, 'PRONTO');
  for (const estado of ['CANCELANDO', 'CONFERIR', 'X']) assert.equal(decidir({ ...m.c, estado }, m.o, AGORA).acao, 'CONFERIR', estado);
  assert.equal(decidir({ ...m.c, estado: 'CRIANDO', criadaEm: new Date(AGORA.getTime() - 60_000) }, m.o, AGORA).acao, 'ESPERAR');
  for (const ruim of [{ liquidoCentavos: null }, { liquidoCentavos: 0 }, { liquidoCentavos: VALOR + 1 }, { pagoEm: null }, { pagoEm: '2026-12-18' }, { pagoEm: '2026-02-30' }]) {
    const p = { ...m.p!, ...ruim };
    assert.equal(decidir(m.c, { ...m.o, principal: p, busca: [p] }, AGORA).acao, 'CONFERIR', JSON.stringify(ruim));
  }
  const hoje = { ...m.p!, pagoEm: '2026-12-17' };
  const d = decidir(m.c, { ...m.o, principal: hoje, busca: [hoje] }, AGORA);
  assert.ok(d.acao === 'PRONTO' && d.dados.recebidoEm === '2026-12-17T00:00:00.000Z', 'r25: a data civil do Asaas, nunca a hora da conferência');
  const pendente = montar({ ...exata, status: 'PENDING' });
  assert.equal(decidir({ ...pendente.c, temQr: false }, pendente.o, AGORA).acao, 'BUSCAR_QR');
  assert.deepEqual(decidir(pendente.c, pendente.o, AGORA), { acao: 'NADA' });
  // ATIVA excluída no provedor (ou 404 sem nada na busca): aposenta do nosso lado.
  const excluida = montar({ ...exata, status: 'PENDING', excluida: true });
  assert.deepEqual(decidir(excluida.c, excluida.o, AGORA), { acao: 'APOSENTAR' });
});

test('166 C1: evidências curtas e estáveis (o mesmo fato gera o mesmo texto; fato novo, texto novo)', () => {
  const base = montar({ estado: 'PAGA', status: 'RECEIVED', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 1, principal: 'PRESENTE',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  const a = decidir(base.c, base.o, AGORA);
  const b = decidir(base.c, base.o, new Date(AGORA.getTime() + 3600_000));
  assert.ok(a.acao === 'CONFERIR' && b.acao === 'CONFERIR');
  assert.deepEqual(a.evidencias, ['pay_P:RECEIVED:15000', 'pay_Q:SEM_PAGAMENTO']);
  assert.deepEqual(b.evidencias, a.evidencias);
  const devolvida = new Map(base.o.devolucao); devolvida.set('pay_P', 2);
  const c = decidir(base.c, { ...base.o, devolucao: devolvida }, AGORA);
  assert.ok(c.acao === 'CONFERIR' && c.evidencias.includes('pay_P:RECEIVED:15000:DEVOLUCAO_2'), 'o número de devoluções entra na evidência');
  const longa = montar({ estado: 'ATIVA', status: 'NENHUM', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 'MUITOS', principal: '404',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  const e = decidir(longa.c, longa.o, AGORA);
  assert.ok(e.acao === 'CONFERIR' && e.evidencias.includes('LISTA_LONGA'));
});

test('166 C1: divergência, avisado, busca parcial e estado fora da leitura vão a CONFERIR; CRIANDO/INCERTA sem id ligam pela busca', () => {
  const k: Caso = { estado: 'ATIVA', status: 'RECEIVED', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 0, principal: 'PRESENTE',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' };
  const m = montar(k);
  // O GET vê RECEIVED e a busca vê o MESMO id em disputa: nada de PRONTO, as duas versões na evidência.
  const disputa = { ...m.p!, status: 'CHARGEBACK_DISPUTE' };
  const d1 = decidir(m.c, { ...m.o, busca: [disputa] }, AGORA);
  assert.ok(d1.acao === 'CONFERIR');
  assert.deepEqual(d1.evidencias, ['pay_P:RECEIVED:15000', 'pay_P:CHARGEBACK_DISPUTE:15000', 'pay_P:DIVERGENTE']);
  const d1b = decidir(m.c, { ...m.o, busca: [{ ...m.p!, liquidoCentavos: 1 }] }, AGORA);
  assert.ok(d1b.acao === 'CONFERIR' && d1b.evidencias.includes('pay_P:DIVERGENTE'), 'divergência fora do texto também');
  // r13 vizinho a (G3): pagoEm derivado igual, campos crus diferentes (A: cliente=ONTEM e provedor=outro dia; B: só provedor=ONTEM),
  // ou uma fonte omite um campo que a outra traz: divergente, nunca PRONTO.
  for (const [ga, bu] of [
    [{ pagoClienteEm: ONTEM, pagoProvedorEm: '2026-12-16' }, { pagoClienteEm: null, pagoProvedorEm: ONTEM }],
    [{ pagoClienteEm: ONTEM, pagoProvedorEm: ONTEM }, { pagoClienteEm: null, pagoProvedorEm: ONTEM }],
    [{ pagoClienteEm: ONTEM, pagoProvedorEm: ONTEM }, { pagoClienteEm: ONTEM, pagoProvedorEm: null }],
  ]) {
    const dd = decidir(m.c, { ...m.o, principal: { ...m.p!, ...ga }, busca: [{ ...m.p!, ...bu }] }, AGORA);
    assert.ok(dd.acao === 'CONFERIR' && dd.evidencias.includes('pay_P:DIVERGENTE'), JSON.stringify([ga, bu]));
  }
  assert.equal(decidir(m.c, { ...m.o, principal: { ...m.p!, pagoProvedorEm: '2026-12-16' }, busca: [{ ...m.p!, pagoProvedorEm: '2026-12-16' }] }, AGORA).acao,
    'PRONTO', 'as duas fontes iguais nos dois campos: segue PRONTO (pagoEm continua o derivado)');
  // Id conhecido B além do gravado: outro pagamento com a nossa referência.
  const b = { ...m.p!, id: 'pay_B', status: 'PENDING', liquidoCentavos: null, pagoEm: null };
  const d3 = decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: b }] }, AGORA);
  assert.ok(d3.acao === 'CONFERIR' && d3.evidencias.includes('pay_B:SEM_PAGAMENTO'));
  assert.equal(decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: 'FALHOU' }] }, AGORA).acao, 'INCONCLUSIVO', 'conhecido sem resposta: incompleta');
  const d3c = decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: 'AUSENTE' }] }, AGORA);
  assert.ok(d3c.acao === 'CONFERIR' && d3c.evidencias.includes('pay_B:NAO_ENCONTRADA'));
  const d3e = decidir(m.c, { ...m.o, avisadosDemais: true }, AGORA);
  assert.ok(d3e.acao === 'CONFERIR' && d3e.evidencias.includes('AVISADOS_DEMAIS'));
  // Busca que parou no meio (r8 nº7): o já lido é evidência; PRONTO bloqueado até a busca terminar.
  assert.equal(decidir(m.c, { ...m.o, busca: 'FALHOU', buscaParcial: [{ ...m.p! }] }, AGORA).acao, 'INCONCLUSIVO');
  const d7 = decidir(m.c, { ...m.o, busca: 'FALHOU', buscaParcial: [{ ...m.p! }, b] }, AGORA);
  assert.ok(d7.acao === 'CONFERIR' && d7.evidencias.includes('pay_B:SEM_PAGAMENTO'));
  // Desenho reduzido: estado fora da leitura (terminal) nunca tem caminho normal; o que for visto nele é CONFERIR.
  for (const estado of ['CANCELADA', 'EXPIRADA', 'PAGA', 'FALHOU']) {
    const ap = { ...m.c, estado };
    assert.deepEqual(decidir(ap, m.o, AGORA), { acao: 'CONFERIR', evidencias: ['pay_P:RECEIVED:15000'] }, estado);
    const pendente = { ...m.p!, status: 'PENDING', liquidoCentavos: null, pagoEm: null };
    assert.equal(decidir(ap, { ...m.o, principal: pendente, busca: [pendente] }, AGORA).acao, 'CONFERIR', estado);
    assert.equal(decidir({ ...ap, idExterno: null }, { principal: null, busca: [], devolucao: new Map() }, AGORA).acao, 'CONFERIR', estado);
  }
  // CRIANDO/INCERTA sem id: a busca acha o pagamento e liga; busca vazia é inconclusiva (o id pode aparecer tarde).
  for (const estado of ['CRIANDO', 'INCERTA']) {
    const semId = { ...m.c, estado, idExterno: null };
    assert.deepEqual(decidir(semId, { principal: null, busca: [], devolucao: new Map() }, AGORA), { acao: 'INCONCLUSIVO' }, estado);
    const pendente = { ...m.p!, status: 'PENDING', liquidoCentavos: null, pagoEm: null };
    assert.deepEqual(decidir(semId, { principal: null, busca: [pendente], devolucao: new Map() }, AGORA), { acao: 'LIGAR', id: 'pay_P' }, estado);
  }
});

test('r9 nº 1: 404 na consulta do id gravado e o MESMO id RECEIVED na busca = CONFERIR (nunca PRONTO), também fora da leitura', () => {
  const m = montar({ estado: 'ATIVA', status: 'RECEIVED', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 0, principal: '404_MESMO',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  assert.equal(m.c.idExterno, 'pay_P');
  const d = decidir(m.c, m.o, AGORA);
  assert.ok(d.acao === 'CONFERIR', JSON.stringify(d));
  assert.ok(d.evidencias.includes('pay_P:SEM_PAGAMENTO') && d.evidencias.includes('pay_P:DIVERGENTE') && d.evidencias.includes('pay_P:RECEIVED:15000'));
  // Mesmo dado com o GET presente: PRONTO (o caminho exato segue existindo).
  assert.equal(decidir(m.c, { ...m.o, principal: { ...m.p! } }, AGORA).acao, 'PRONTO');
  // 404 com a busca vazia segue o normal da ATIVA (excluída por outra pessoa): aposenta.
  assert.deepEqual(decidir(m.c, { ...m.o, busca: [] }, AGORA), { acao: 'APOSENTAR' });
  for (const estado of ['CANCELADA', 'EXPIRADA', 'PAGA']) {
    const pendente = { ...m.p!, status: estado === 'PAGA' ? 'RECEIVED' : 'PENDING' };
    const x = decidir({ ...m.c, estado }, { ...m.o, busca: [pendente] }, AGORA);
    assert.ok(x.acao === 'CONFERIR' && x.evidencias.includes('pay_P:DIVERGENTE'), estado);
  }
});

test('r9 nº 6: id com outra referência na busca não vira vínculo; só compara versão de id já ligado; filtro violado = busca inconclusiva', () => {
  const p = (id: string, status: string, referencia: string): CobrancaProvedor => ({ id, status, billingType: 'PIX', valorCentavos: VALOR,
    liquidoCentavos: status === 'RECEIVED' ? VALOR - 99 : null, referencia, vencimento: ONTEM, pagoEm: status === 'RECEIVED' ? ONTEM : null,
    pagoClienteEm: status === 'RECEIVED' ? ONTEM : null, pagoProvedorEm: status === 'RECEIVED' ? ONTEM : null, excluida: false });
  const ligados = new Set(['pay_A']);
  // A (ligada) volta na busca com outra referência e outro status (conflito) e B alheia vem junto.
  const aAlheia = p('pay_A', 'PENDING', OUTRA_REF), bAlheia = p('pay_B', 'RECEIVED', OUTRA_REF);
  const r = buscaDaCobranca(NOSSA, ligados, [aAlheia, bAlheia], []);
  assert.equal(r.busca, 'FALHOU', 'filtro violado: busca inconclusiva');
  assert.deepEqual(r.buscaParcial.map((x) => x.id), ['pay_A'], 'só a versão do id já ligado fica para comparar');
  const c: CobrancaObservada = { id: NOSSA, estado: 'ATIVA', idExterno: 'pay_A', valorCentavos: VALOR, criadaEm: new Date(AGORA.getTime() - 3 * 60_000), temQr: true, vencimento: ONTEM };
  const o: Observacao = { principal: p('pay_A', 'RECEIVED', NOSSA), busca: r.busca, buscaParcial: r.buscaParcial, devolucao: new Map([['pay_A', 0]]) };
  const d = decidir(c, o, AGORA);
  assert.ok(d.acao === 'CONFERIR' && d.evidencias.includes('pay_A:DIVERGENTE'), JSON.stringify(d));
  assert.ok(!d.evidencias.some((e) => e.startsWith('pay_B')), 'a alheia nunca vira evidência');
  assert.deepEqual(idsDaCobranca(NOSSA, o), ['pay_A'], 'a alheia nunca vira vínculo');
  // Busca toda da nossa referência: passa inteira; parcial guarda só os nossos e os ligados.
  const nossa = [p('pay_A', 'RECEIVED', NOSSA), p('pay_C', 'PENDING', NOSSA)];
  assert.deepEqual(buscaDaCobranca(NOSSA, ligados, nossa, []).busca, nossa);
  assert.deepEqual(buscaDaCobranca(NOSSA, ligados, 'FALHOU', [p('pay_C', 'PENDING', NOSSA), bAlheia, aAlheia]).buscaParcial.map((x) => x.id), ['pay_C', 'pay_A']);
  assert.equal(buscaDaCobranca(NOSSA, ligados, 'LISTA_LONGA', []).busca, 'LISTA_LONGA');
  // idsDaCobranca: avisado com outra referência também fica fora.
  assert.deepEqual(idsDaCobranca(NOSSA, { principal: null, busca: [], avisados: [{ id: 'pay_B', r: bAlheia }, { id: 'pay_C', r: nossa[1] }], devolucao: new Map() }), ['pay_C']);
});

test('r25 P2: data efetiva = data civil do Asaas na convenção da baixa manual; a hora do clique nunca muda o dia', () => {
  const credito = (pagoEm: string): CobrancaProvedor => ({
    id: 'pay_P', status: 'RECEIVED', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: VALOR - 99, referencia: NOSSA, vencimento: pagoEm,
    pagoEm, pagoClienteEm: pagoEm, pagoProvedorEm: pagoEm, excluida: false,
  });
  // Brasília = UTC-3 (sem horário de verão): 21h00, 23h59 e 00h01 de Brasília em UTC.
  const casos: Array<[string, string, string]> = [
    ['2026-12-31', '2027-01-01T00:00:00.000Z', 'virada do ano, clique às 21h00 de 31/12'],
    ['2026-12-31', '2027-01-01T02:59:00.000Z', 'virada do ano, clique às 23h59 de 31/12'],
    ['2026-12-31', '2027-01-01T03:01:00.000Z', 'virada do ano, clique às 00h01 de 01/01'],
    ['2026-11-30', '2026-12-01T00:00:00.000Z', 'virada do mês, clique às 21h00 de 30/11'],
    ['2026-11-30', '2026-12-01T02:59:00.000Z', 'virada do mês, clique às 23h59 de 30/11'],
    ['2026-11-30', '2026-12-01T03:01:00.000Z', 'virada do mês, clique às 00h01 de 01/12'],
    ['2026-12-15', '2026-12-15T15:00:00.000Z', 'meio do mês, no mesmo dia'],
    ['2026-12-15', '2026-12-20T15:00:00.000Z', 'meio do mês, dias depois'],
  ];
  for (const [pagoEm, clique, rotulo] of casos) {
    const d = dadosDoCredito(credito(pagoEm), new Date(clique));
    assert.deepEqual(d, { taxaCentavos: 99, recebidoEm: `${pagoEm}T00:00:00.000Z` }, rotulo);
    // A leitura do Financeiro (dataCivilSql): meia-noite UTC exata = a própria data (conferida no banco na suíte PG).
    assert.equal(d!.recebidoEm.slice(0, 10), pagoEm, rotulo);
  }
  // Data depois de hoje em Brasília não é conclusiva: às 21h de 31/12 (já 01/01 em UTC), 01/01 ainda é amanhã.
  assert.equal(dadosDoCredito(credito('2027-01-01'), new Date('2027-01-01T00:00:00.000Z')), null);
  assert.equal(dadosDoCredito(credito('2027-01-01'), new Date('2027-01-01T02:59:00.000Z')), null);
  assert.ok(dadosDoCredito(credito('2027-01-01'), new Date('2027-01-01T03:00:00.000Z')));
  for (const invalida of ['2026-02-29', '2026-13-01', '2026-12-32']) assert.equal(dadosDoCredito(credito(invalida), new Date('2027-06-01T12:00:00Z')), null, invalida);
});

test('releitura das encerradas e pagas: só NADA ou CONFERIR; em aberto e leitura incompleta não dizem nada', () => {
  const pg = (campos: Partial<CobrancaProvedor> = {}): CobrancaProvedor => ({ id: 'pay_P', status: 'RECEIVED', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: VALOR - 99,
    referencia: NOSSA, vencimento: ONTEM, pagoEm: ONTEM, pagoClienteEm: ONTEM, pagoProvedorEm: ONTEM, excluida: false, ...campos });
  const c = (estado: string): CobrancaObservada => ({ id: NOSSA, estado, idExterno: 'pay_P', valorCentavos: VALOR, criadaEm: new Date('2026-12-01T00:00:00Z'), temQr: true, vencimento: ONTEM });
  const o = (p: CobrancaProvedor | null, extra: Partial<Observacao> = {}): Observacao => ({ principal: p ?? 'AUSENTE', busca: p ? [{ ...p }] : [],
    devolucao: new Map(p && CREDITO.has(p.status) ? [[p.id, 0]] : []), ...extra });
  const acao = (estado: string, obs: Observacao) => decidirEncerrada(c(estado), obs).acao;
  for (const estado of ['CANCELADA', 'EXPIRADA', 'PAGA']) for (const status of STATUS.filter((s) => s !== 'NENHUM')) for (const excluida of [false, true]) {
    const esperado = estado === 'PAGA' ? (status === 'RECEIVED' && !excluida ? 'NADA' : 'CONFERIR') : EM_ABERTO.has(status) ? 'NADA' : 'CONFERIR';
    assert.equal(acao(estado, o(pg({ status, excluida }))), esperado, `${estado} ${status} ${excluida}`);
  }
  // Sumiu do provedor: normal na encerrada, estranho na paga (e só com todas as fontes respondidas).
  assert.equal(acao('CANCELADA', o(null)), 'NADA');
  assert.deepEqual(decidirEncerrada(c('PAGA'), o(null)), { acao: 'CONFERIR', evidencias: ['pay_P:CREDITO_SUMIU'] });
  assert.equal(acao('PAGA', o(null, { busca: 'FALHOU' })), 'NADA');
  const fora: Observacao = { principal: 'FALHOU', busca: 'FALHOU', devolucao: new Map() };
  for (const estado of ['CANCELADA', 'PAGA']) assert.equal(acao(estado, fora), 'NADA');
  // Devolução por qualquer das duas vias; com uma fonte fora, espera a leitura inteira (o texto do fato não muda entre voltas).
  assert.equal(acao('PAGA', o(pg(), { devolucao: new Map([['pay_P', 1]]) })), 'CONFERIR');
  assert.equal(acao('PAGA', o(pg({ devolucoesVistas: 'SIM' }))), 'CONFERIR');
  assert.equal(acao('CANCELADA', o(pg(), { busca: 'FALHOU' })), 'NADA');
  assert.equal(acao('PAGA', o(pg({ status: 'REFUNDED', devolucoesVistas: 'SIM' }), { devolucao: new Map([['pay_P', 'FALHOU' as const]]) })), 'NADA');
  // O crédito confirmado sumiu e só resta outro, já conhecido: o sumiço tem evidência própria.
  assert.deepEqual(decidirEncerrada(c('PAGA'), o(null, { busca: [pg({ id: 'pay_Q' })], devolucao: new Map([['pay_Q', 0]]) })),
    { acao: 'CONFERIR', evidencias: ['pay_P:CREDITO_SUMIU', 'pay_Q:RECEIVED:15000'] });
  // Paga com valor diferente ou com um segundo crédito na mesma referência.
  assert.equal(acao('PAGA', o(pg({ valorCentavos: VALOR + 1 }))), 'CONFERIR');
  const segundo = pg({ id: 'pay_Q' });
  assert.equal(acao('PAGA', o(pg(), { busca: [pg(), segundo], devolucao: new Map([['pay_P', 0], ['pay_Q', 0]]) })), 'CONFERIR');
  // Outra cobrança ainda em aberto ao lado do crédito não entra nas evidências (não reabriria por um fato sem novidade).
  const ladoAberto = decidirEncerrada(c('CANCELADA'), o(pg(), { busca: [pg(), pg({ id: 'pay_Q', status: 'PENDING' })] }));
  assert.deepEqual(ladoAberto, { acao: 'CONFERIR', evidencias: ['pay_P:RECEIVED:15000'] });
});

test('fatos novos: a mesma devolução é uma só em qualquer status e fonte; contagem maior, disputa e o resto são novos', () => {
  const descricoes = ['p:REFUNDED:100:DEVOLUCAO_1', 'p:REFUNDED:100:DEVOLUCAO_1:DEVOLUCAO_NA_COBRANCA', 'p:REFUNDED:100:DEVOLUCAO_1:DEVOLUCAO_ILEGIVEL', 'p:REFUND_IN_PROGRESS:100',
    'p:RECEIVED:100:DEVOLUCAO_1', 'p:RECEIVED:100:DEVOLUCAO_NA_COBRANCA'];
  for (const visto of descricoes) assert.deepEqual(fatosNovos(descricoes, [visto]), [], visto);
  for (const visto of descricoes) assert.deepEqual(fatosNovos(['p:DEVOLUCAO_1'], [visto]), [], visto);
  // Devolução já conferida não cala mudança no próprio pagamento: valor, apagada, crédito que só agora entrou.
  for (const [antes, agora] of [['p:RECEIVED:100:DEVOLUCAO_1', 'p:RECEIVED:90:DEVOLUCAO_1'], ['p:RECEIVED:100:DEVOLUCAO_1', 'p:RECEIVED:100:EXCLUIDA:DEVOLUCAO_1'],
    ['p:CONFIRMED:100:DEVOLUCAO_1', 'p:RECEIVED:100:DEVOLUCAO_1'], ['p:DEVOLUCAO_1', 'p:RECEIVED:100:DEVOLUCAO_1'], ['p:CHARGEBACK_REQUESTED:100', 'p:CHARGEBACK_REQUESTED:90']]) {
    assert.deepEqual(fatosNovos([agora], [antes]), [agora], agora);
    assert.deepEqual(fatosNovos([agora], [antes, agora]), []);
  }
  assert.deepEqual(fatosNovos(['p:RECEIVED:100'], ['p:RECEIVED:100:DEVOLUCAO_1']), []);
  // Contagem 2, depois 1, depois 3: só a 3 avisa.
  assert.deepEqual(fatosNovos(['p:RECEIVED:100:DEVOLUCAO_1'], ['p:RECEIVED:100:DEVOLUCAO_2']), []);
  assert.deepEqual(fatosNovos(['p:RECEIVED:100:DEVOLUCAO_3'], ['p:RECEIVED:100:DEVOLUCAO_2']), ['p:RECEIVED:100:DEVOLUCAO_3']);
  assert.equal(fatosNovos(['q:DEVOLUCAO_1'], ['p:DEVOLUCAO_2']).length, 1, 'outro pagamento');
  // Disputa sobre um pagamento já devolvido em parte avisa uma vez.
  const disputa = 'p:CHARGEBACK_REQUESTED:100:DEVOLUCAO_2';
  assert.deepEqual(fatosNovos([disputa], ['p:PARTIALLY_REFUNDED:100:DEVOLUCAO_2']), [disputa]);
  assert.deepEqual(fatosNovos(['p:CHARGEBACK_DISPUTE:100:DEVOLUCAO_2'], [disputa]), []);
  assert.deepEqual(fatosNovos(['p:RECEIVED:100:DEVOLUCAO_ILEGIVEL'], ['p:RECEIVED:100']), []);
  for (const f of ['p:RECEIVED:101', 'p:CREDITO_SUMIU', 'LISTA_LONGA']) assert.deepEqual(fatosNovos([f], ['p:RECEIVED:100']), [f]);
  // Devolução mostrada numa cobrança em aberto: evidência própria (nunca uma lista vazia, que não abriria a linha).
  const p: CobrancaProvedor = { id: 'pay_P', status: 'PENDING', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: null, referencia: NOSSA, vencimento: ONTEM,
    pagoEm: null, pagoClienteEm: null, pagoProvedorEm: null, excluida: false, devolucoesVistas: 'SIM' };
  // O mesmo texto na ATIVA e na encerrada: conferida antes de encerrar, não volta.
  const aberta = { id: NOSSA, estado: 'CANCELADA', idExterno: 'pay_P', valorCentavos: VALOR, criadaEm: AGORA, temQr: true, vencimento: ONTEM };
  const vista = { principal: p, busca: [{ ...p }], devolucao: new Map() };
  assert.deepEqual(decidirEncerrada(aberta, vista), { acao: 'CONFERIR', evidencias: ['pay_P:DEVOLUCAO_1'] });
  assert.deepEqual(decidir({ ...aberta, estado: 'ATIVA' }, vista, AGORA), { acao: 'CONFERIR', evidencias: ['pay_P:DEVOLUCAO_1'] });
});

test('valor devolvido: só com o pagamento visto igual nas duas fontes, inteiro e legível; decisão e evidências não mudam', () => {
  const p: CobrancaProvedor = { id: 'pay_P', status: 'RECEIVED', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: VALOR - 99, referencia: NOSSA, vencimento: ONTEM,
    pagoEm: ONTEM, pagoClienteEm: ONTEM, pagoProvedorEm: ONTEM, excluida: false, devolucoesVistas: 'SIM', devolvidoNaCobranca: '1:921' };
  const c = { id: NOSSA, estado: 'PAGA', idExterno: 'pay_P', valorCentavos: VALOR, criadaEm: AGORA, temQr: true, vencimento: ONTEM };
  const base: Observacao = { principal: p, busca: [{ ...p }], devolucao: new Map([['pay_P', 1]]) };
  const com: Observacao = { ...base, devolvido: new Map([['pay_P', 921]]) };
  assert.deepEqual(valorDevolvidoDe(com), { pagamentoId: 'pay_P', marca: 'VALOR_DEVOLVIDO:1:921' });
  assert.equal(valorDevolvidoDe(base), null);
  assert.deepEqual(decidirEncerrada(c, com), decidirEncerrada(c, base));
  for (const estado of ['ATIVA', 'INCERTA']) assert.deepEqual(decidir({ ...c, estado }, com, AGORA), decidir({ ...c, estado }, base, AGORA), estado);
  assert.deepEqual(evidenciasDe(c, com), evidenciasDe(c, base));
  // O pagamento conhecido por aviso também vale, com a consulta direta dele.
  assert.deepEqual(valorDevolvidoDe({ ...com, principal: null, avisados: [{ id: 'pay_P', r: p }] }), { pagamentoId: 'pay_P', marca: 'VALOR_DEVOLVIDO:1:921' });
  const q: CobrancaProvedor = { ...p, id: 'pay_Q' };
  const devolvidoSoNoStatus: CobrancaProvedor = { ...q, status: 'REFUNDED', devolucoesVistas: undefined, devolvidoNaCobranca: undefined };
  // Cobrança que não mostra as próprias devoluções (como no simulador): vale a lista.
  const calada = { ...p, devolucoesVistas: undefined, devolvidoNaCobranca: undefined };
  assert.deepEqual(valorDevolvidoDe({ ...com, principal: calada, busca: [{ ...calada }] }), { pagamentoId: 'pay_P', marca: 'VALOR_DEVOLVIDO:1:921' });
  const duvidas: [string, Partial<Observacao>][] = [
    ['busca vazia', { busca: [] }], ['busca que falhou', { busca: 'FALHOU', buscaParcial: [{ ...p }] }], ['lista longa', { busca: 'LISTA_LONGA', buscaParcial: [{ ...p }] }],
    ['avisados demais', { avisadosDemais: true }], ['consulta direta sem o pagamento', { principal: null }], ['consulta direta 404', { principal: 'AUSENTE' }],
    ['fontes diferentes', { busca: [{ ...p, status: 'REFUNDED' }] }], ['campo ilegível numa fonte', { busca: [{ ...p, devolucoesVistas: 'ILEGIVEL' }] }],
    ['campo só numa fonte', { busca: [{ ...p, devolucoesVistas: undefined }] }], ['mais do que foi pago', { devolvido: new Map([['pay_P', VALOR + 1]]) }],
    ['lista de devoluções que falhou', { devolucao: new Map([['pay_P', 'FALHOU']]) }], ['contagem zero', { devolucao: new Map([['pay_P', 0]]) }],
    ['uma fonte mostra a devolução cancelada', { busca: [{ ...p, devolvidoNaCobranca: null }] }], ['uma fonte mostra a mesma soma em duas devoluções', { principal: { ...p, devolvidoNaCobranca: '2:921' } }], ['uma fonte mostra outro valor', { principal: { ...p, devolvidoNaCobranca: '1:900' } }],
    ['outro pagamento só com o status de devolvido', { avisados: [{ id: 'pay_Q', r: devolvidoSoNoStatus }], busca: [{ ...p }, { ...devolvidoSoNoStatus }], devolucao: new Map([['pay_P', 1], ['pay_Q', 0]]) }],
    ['dois pagamentos devolvidos', { avisados: [{ id: 'pay_Q', r: q }], busca: [{ ...p }, { ...q }], devolucao: new Map([['pay_P', 1], ['pay_Q', 1]]) }],
  ];
  for (const status of ['REFUND_REQUESTED', 'REFUND_IN_PROGRESS']) duvidas.push([status, { principal: { ...p, status }, busca: [{ ...p, status }] }]);
  for (const [rotulo, muda] of duvidas) assert.equal(valorDevolvidoDe({ ...com, ...muda }), null, rotulo);
});
