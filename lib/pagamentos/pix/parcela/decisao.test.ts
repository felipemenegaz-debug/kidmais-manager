/**
 * 166 r7: propriedade da decisão pura por enumeração. A tabela esperada (oraculo) é escrita aqui a partir do desenho r7,
 * sem usar nada da implementação além dos tipos: estados × status (conhecidos + inventado + nenhum pagamento) ×
 * excluída × valor × forma × devolução × outros × principal × referência × idade × busca.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { decidir, type CobrancaObservada, type Observacao } from './decisao.ts';
import type { CobrancaProvedor } from '../provedor/contrato.ts';

const AGORA = new Date('2026-12-17T15:00:00.000Z');
const ONTEM = '2026-12-16';
const NOSSA = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const OUTRA_REF = '0a0a0a0a-0b0b-4c0c-8d0d-0e0e0e0e0e0e';
const VALOR = 15_000;

const ESTADOS = ['CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO', 'PAGA', 'CANCELADA', 'EXPIRADA', 'FALHOU', 'CONFERIR', 'ESTADO_INVENTADO'];
const STATUS = ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'DUNNING_REQUESTED', 'AWAITING_RISK_ANALYSIS',
  'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'PARTIALLY_REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL',
  'STATUS_INVENTADO', 'NENHUM'];
// Escrito aqui: quem já recebeu (pede a lista de devoluções). Disputa e devolução contam como crédito recebido.
const CREDITO = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS',
  'PARTIALLY_REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const EM_ABERTO = new Set(['PENDING', 'OVERDUE']);

type Caso = {
  estado: string; status: string; excluida: boolean; valorIgual: boolean; pix: boolean; devolucao: boolean | 'FALHOU';
  outros: 0 | 1 | 'MUITOS'; principal: 'PRESENTE' | '404' | 'FALHOU' | 'SEM_ID'; mesmaRef: boolean; velha: boolean; buscaFalhou: boolean;
};

function montar(k: Caso) {
  const p: CobrancaProvedor | null = k.status === 'NENHUM' ? null : {
    id: 'pay_P', status: k.status, billingType: k.pix ? 'PIX' : 'BOLETO', valorCentavos: k.valorIgual ? VALOR : VALOR + 1,
    liquidoCentavos: (k.valorIgual ? VALOR : VALOR + 1) - 99, referencia: k.mesmaRef ? NOSSA : OUTRA_REF, vencimento: ONTEM, pagoEm: ONTEM, excluida: k.excluida,
  };
  const q: CobrancaProvedor = { id: 'pay_Q', status: 'PENDING', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: null, referencia: NOSSA,
    vencimento: ONTEM, pagoEm: null, excluida: false };
  const idExterno = k.principal === 'SEM_ID' ? null : k.principal === '404' ? 'pay_X' : p ? 'pay_P' : 'pay_X';
  const principal: Observacao['principal'] = k.principal === 'SEM_ID' ? null : k.principal === '404' ? 'AUSENTE' : k.principal === 'FALHOU' ? 'FALHOU'
    : p ?? 'AUSENTE';
  const lista = [...(p ? [p] : []), ...(k.outros === 1 ? [q] : [])];
  const busca: Observacao['busca'] = k.buscaFalhou ? 'FALHOU' : k.outros === 'MUITOS' ? 'LISTA_LONGA' : lista;
  const devolucao = new Map<string, number | 'FALHOU'>();
  if (p) devolucao.set(p.id, k.devolucao === 'FALHOU' ? 'FALHOU' : k.devolucao ? 1 : 0);
  if (k.outros === 1) devolucao.set(q.id, 0);
  const c: CobrancaObservada = { id: NOSSA, estado: k.estado, idExterno, valorCentavos: VALOR, cancelar: false,
    criadaEm: new Date(AGORA.getTime() - (k.velha ? 25 * 3600_000 : 3 * 60_000)), qrVencido: false, temQr: true };
  return { c, o: { principal, busca, devolucao } as Observacao, p, q };
}

/** O que o desenho manda, escrito sem a implementação. */
function oraculo(k: Caso, { c, o, p, q }: ReturnType<typeof montar>): { acao: string; encerrar?: boolean | null } {
  const vistos: CobrancaProvedor[] = [];
  if (o.principal && typeof o.principal === 'object') vistos.push(o.principal);
  if (Array.isArray(o.busca)) for (const x of o.busca) if (!vistos.some((v) => v.id === x.id)) vistos.push(x);
  const respondeu = (x: CobrancaProvedor) => !CREDITO.has(x.status) || typeof o.devolucao.get(x.id) === 'number';
  const completa = o.principal !== 'FALHOU' && o.busca !== 'FALHOU' && vistos.every(respondeu);
  if (c.estado === 'CONFERIR') {
    const principalAlheiaViva = !!p && o.principal === p && !k.mesmaRef && !k.excluida;
    const pagavel = !completa || o.busca === 'LISTA_LONGA' || principalAlheiaViva
      || vistos.some((x) => x.referencia === NOSSA && !x.excluida && !CREDITO.has(x.status));
    const semProva = c.idExterno === null && vistos.length === 0 && !k.velha;
    return { acao: 'CONFERIR', encerrar: pagavel ? (completa ? false : null) : semProva ? null : true };
  }
  const exato = (x: CobrancaProvedor) => x.referencia === NOSSA && x.billingType === 'PIX' && x.valorCentavos === VALOR;
  const ehPrincipal = (x: CobrancaProvedor) => exato(x) && x.id === c.idExterno;
  const cabe = (x: CobrancaProvedor) => {
    if (c.estado === 'CRIANDO' || c.estado === 'INCERTA') return exato(x) && !x.excluida && ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED'].includes(x.status);
    if (c.estado === 'ATIVA' || c.estado === 'CANCELANDO')
      return ehPrincipal(x) && (EM_ABERTO.has(x.status) || (!x.excluida && (x.status === 'RECEIVED' || x.status === 'CONFIRMED')));
    if (c.estado === 'PAGA') return ehPrincipal(x) && !x.excluida && x.status === 'RECEIVED';
    if (c.estado === 'CANCELADA' || c.estado === 'EXPIRADA') return ehPrincipal(x) && x.excluida && EM_ABERTO.has(x.status);
    return false;
  };
  const ausenteNormal = ['CANCELADA', 'EXPIRADA', 'FALHOU'].includes(c.estado);
  const anormal = o.busca === 'LISTA_LONGA' || vistos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal)
    || vistos.some((x) => Number(o.devolucao.get(x.id)) > 0 || !cabe(x));
  if (anormal) return { acao: 'AVISAR' };
  if (!completa) return { acao: 'INCONCLUSIVO' };
  const x = vistos[0];
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA': return { acao: x ? 'LIGAR' : 'INCONCLUSIVO' };
    case 'ATIVA': case 'CANCELANDO':
      if (!x) return { acao: 'AVISAR' };
      if (x.status === 'RECEIVED') return { acao: 'BAIXAR' };
      if (x.status === 'CONFIRMED') return { acao: 'INCONCLUSIVO' };
      if (x.excluida) return { acao: 'ENCERRAR' };
      return { acao: c.estado === 'CANCELANDO' ? 'EXCLUIR' : 'NORMAL' };
    case 'PAGA': return { acao: x ? 'NORMAL' : 'AVISAR' };
    case 'CANCELADA': case 'EXPIRADA': return { acao: x || o.principal === 'AUSENTE' ? 'NORMAL' : 'AVISAR' };
    case 'FALHOU': return { acao: x ? 'AVISAR' : 'NORMAL' };
    default: void q; return { acao: 'AVISAR' };
  }
}

function* casos(): Generator<Caso> {
  for (const estado of ESTADOS) for (const status of STATUS) for (const excluida of [false, true]) for (const valorIgual of [true, false])
    for (const pix of [true, false]) for (const devolucao of [false, true, 'FALHOU'] as const) for (const outros of [0, 1, 'MUITOS'] as const)
      for (const principal of ['PRESENTE', '404', 'FALHOU', 'SEM_ID'] as const) for (const mesmaRef of [true, false]) for (const velha of [false, true])
        for (const buscaFalhou of [false, true])
          yield { estado, status, excluida, valorIgual, pix, devolucao, outros, principal, mesmaRef, velha, buscaFalhou };
}

const EVIDENCIA_VALIDA = /^[^\u0000-\u001f\u007f-\u009f]{1,200}$/;

test('166 r7: decidir segue a tabela do desenho em todas as combinações; baixa só no caminho exato; o resto avisa', () => {
  let total = 0, baixas = 0, avisos = 0;
  const contagem = new Map<string, number>();
  for (const k of casos()) {
    total += 1;
    const m = montar(k);
    const d = decidir(m.c, m.o, AGORA);
    const esperado = oraculo(k, m);
    const rotulo = JSON.stringify(k);
    assert.equal(d.acao, esperado.acao, rotulo);
    contagem.set(d.acao, (contagem.get(d.acao) ?? 0) + 1);
    if (d.acao === 'CONFERIR') assert.equal(d.encerrar, esperado.encerrar, rotulo);
    if (d.acao === 'AVISAR' || d.acao === 'CONFERIR')
      for (const e of d.evidencias) assert.match(e, EVIDENCIA_VALIDA, rotulo);
    if (d.acao === 'AVISAR') { avisos += 1; assert.ok(d.evidencias.length > 0, rotulo); }
    if (d.acao === 'BAIXAR') {
      baixas += 1;
      // Caminho exato, conferido aqui de novo sem o oráculo: estado aberto com id, principal RECEIVED nossa, PIX, valor,
      // não excluída, sem devolução, sem outros, observação completa.
      assert.ok(['ATIVA', 'CANCELANDO'].includes(k.estado) && k.status === 'RECEIVED' && !k.excluida && k.valorIgual && k.pix && k.devolucao === false
        && k.outros === 0 && k.principal === 'PRESENTE' && k.mesmaRef && !k.buscaFalhou, rotulo);
      assert.equal(d.pagamento.id, 'pay_P');
      assert.equal(d.dados.taxaCentavos, 99);
    }
  }
  assert.equal(total, ESTADOS.length * STATUS.length * 2 * 2 * 2 * 3 * 3 * 4 * 2 * 2 * 2);
  // 2 estados × 2 idades: o caminho exato existe e é único por estado e idade.
  assert.equal(baixas, 4);
  assert.ok(avisos > total / 2, 'o padrão é avisar');
  for (const acao of ['AVISAR', 'INCONCLUSIVO', 'LIGAR', 'NORMAL', 'ENCERRAR', 'EXCLUIR', 'CONFERIR']) assert.ok((contagem.get(acao) ?? 0) > 0, acao);
});

test('166 r7: CRIANDO recente espera sem olhar nada; dados do crédito inconclusivos não baixam; QR e cancelamento da ATIVA', () => {
  const k: Caso = { estado: 'CRIANDO', status: 'RECEIVED', excluida: true, valorIgual: false, pix: false, devolucao: true, outros: 'MUITOS',
    principal: 'SEM_ID', mesmaRef: false, velha: false, buscaFalhou: false };
  const m = montar(k);
  assert.equal(decidir({ ...m.c, criadaEm: new Date(AGORA.getTime() - 60_000) }, m.o, AGORA).acao, 'ESPERAR');

  const exata = montar({ ...k, estado: 'ATIVA', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 0, principal: 'PRESENTE', mesmaRef: true });
  assert.equal(decidir(exata.c, exata.o, AGORA).acao, 'BAIXAR');
  for (const ruim of [{ liquidoCentavos: null }, { liquidoCentavos: 0 }, { liquidoCentavos: VALOR + 1 }, { pagoEm: null }, { pagoEm: '2026-12-18' }, { pagoEm: '2026-02-30' }]) {
    const p = { ...exata.p!, ...ruim };
    assert.equal(decidir(exata.c, { ...exata.o, principal: p, busca: [p] }, AGORA).acao, 'INCONCLUSIVO', JSON.stringify(ruim));
  }
  const hoje = { ...exata.p!, pagoEm: '2026-12-17' };
  const d = decidir(exata.c, { ...exata.o, principal: hoje, busca: [hoje] }, AGORA);
  assert.ok(d.acao === 'BAIXAR' && d.dados.recebidoEm === AGORA.toISOString());

  const pendente = montar({ ...k, estado: 'ATIVA', status: 'PENDING', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 0, principal: 'PRESENTE', mesmaRef: true });
  assert.equal(decidir({ ...pendente.c, temQr: false }, pendente.o, AGORA).acao, 'BUSCAR_QR');
  assert.equal(decidir({ ...pendente.c, qrVencido: true }, pendente.o, AGORA).acao, 'EXCLUIR');
  assert.equal(decidir({ ...pendente.c, cancelar: true }, pendente.o, AGORA).acao, 'EXCLUIR');
});

test('166 r7: evidências curtas e estáveis (o mesmo fato gera o mesmo texto; fato novo, texto novo)', () => {
  const base = montar({ estado: 'PAGA', status: 'RECEIVED', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 1, principal: 'PRESENTE',
    mesmaRef: true, velha: false, buscaFalhou: false });
  const a = decidir(base.c, base.o, AGORA);
  const b = decidir(base.c, base.o, new Date(AGORA.getTime() + 3600_000));
  assert.ok(a.acao === 'AVISAR' && b.acao === 'AVISAR');
  assert.deepEqual(a.evidencias, ['pay_P:RECEIVED:15000', 'pay_Q:SEM_PAGAMENTO']);
  assert.deepEqual(b.evidencias, a.evidencias);
  const devolvida = new Map(base.o.devolucao); devolvida.set('pay_P', 2);
  const c = decidir(base.c, { ...base.o, devolucao: devolvida }, AGORA);
  assert.ok(c.acao === 'AVISAR' && c.evidencias.includes('pay_P:RECEIVED:15000:DEVOLUCAO_2'), "r9 ponto 9: o número de devoluções entra na evidência");
  const ausente = montar({ estado: 'ATIVA', status: 'NENHUM', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 0, principal: '404',
    mesmaRef: true, velha: false, buscaFalhou: false });
  const d = decidir(ausente.c, ausente.o, AGORA);
  assert.ok(d.acao === 'AVISAR' && d.evidencias.join() === 'pay_X:SEM_PAGAMENTO');
  const longa = montar({ estado: 'ATIVA', status: 'NENHUM', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 'MUITOS', principal: '404',
    mesmaRef: true, velha: false, buscaFalhou: false });
  const e = decidir(longa.c, longa.o, AGORA);
  assert.ok(e.acao === 'AVISAR' && e.evidencias.includes('LISTA_LONGA'));
});
