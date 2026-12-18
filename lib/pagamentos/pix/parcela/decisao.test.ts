/**
 * 166 r7: propriedade da decisão pura por enumeração. A tabela esperada (oraculo) é escrita aqui a partir do desenho r7,
 * sem usar nada da implementação além dos tipos: estados × status (conhecidos + inventado + nenhum pagamento) ×
 * excluída × valor × forma × devolução × outros × principal × referência × idade × busca × versão da busca (r7 Astra achado
 * 1: o pagamento da consulta direta e o da busca são montados separados; a busca pode ver o mesmo id em disputa ou pendente).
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
  /** O mesmo id na busca: igual à consulta direta, em disputa ou pendente (não excluída). */
  buscaVe: 'IGUAL' | 'DISPUTA' | 'PENDENTE';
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
  // A busca devolve o SEU objeto (nunca o mesmo da consulta direta), igual ou divergente.
  const pb: CobrancaProvedor | null = !p ? null : k.buscaVe === 'IGUAL' ? { ...p }
    : k.buscaVe === 'DISPUTA' ? { ...p, status: p.status === 'CHARGEBACK_DISPUTE' ? 'RECEIVED' : 'CHARGEBACK_DISPUTE' }
    : { ...p, status: p.status === 'PENDING' ? 'OVERDUE' : 'PENDING', excluida: false };
  const lista = [...(pb ? [pb] : []), ...(k.outros === 1 ? [q] : [])];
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
  // Todas as respostas, sem deduplicar: a consulta direta e cada item da busca.
  const versoes: CobrancaProvedor[] = [];
  if (o.principal && typeof o.principal === 'object') versoes.push(o.principal);
  if (Array.isArray(o.busca)) versoes.push(...o.busca);
  const vistos: CobrancaProvedor[] = [];
  for (const x of versoes) if (!vistos.some((v) => v.id === x.id)) vistos.push(x);
  const divergente = versoes.some((x) => versoes.some((y) => y.id === x.id && (y.status !== x.status || y.excluida !== x.excluida)));
  const respondeu = (x: CobrancaProvedor) => !CREDITO.has(x.status) || typeof o.devolucao.get(x.id) === 'number';
  const completa = o.principal !== 'FALHOU' && o.busca !== 'FALHOU' && versoes.every(respondeu);
  if (c.estado === 'CONFERIR') {
    // Pagável visto por QUALQUER fonte limpa a marca, mesmo com outra fonte sem resposta (r7 Astra achado 4).
    const principalAlheiaViva = versoes.some((x) => x.id === c.idExterno && x.referencia !== NOSSA && !x.excluida);
    const visto = o.busca === 'LISTA_LONGA' || principalAlheiaViva
      || versoes.some((x) => x.referencia === NOSSA && !x.excluida && !CREDITO.has(x.status));
    const semProva = c.idExterno === null && vistos.length === 0 && !k.velha;
    return { acao: 'CONFERIR', encerrar: visto ? false : !completa || semProva ? null : true };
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
  const anormal = o.busca === 'LISTA_LONGA' || vistos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal) || divergente
    || versoes.some((x) => Number(o.devolucao.get(x.id)) > 0 || !cabe(x));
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
        for (const buscaFalhou of [false, true]) for (const buscaVe of ['IGUAL', 'DISPUTA', 'PENDENTE'] as const)
          yield { estado, status, excluida, valorIgual, pix, devolucao, outros, principal, mesmaRef, velha, buscaFalhou, buscaVe };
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
        && k.outros === 0 && k.principal === 'PRESENTE' && k.mesmaRef && !k.buscaFalhou && k.buscaVe === 'IGUAL', rotulo);
      assert.equal(d.pagamento.id, 'pay_P');
      assert.equal(d.dados.taxaCentavos, 99);
    }
  }
  assert.equal(total, ESTADOS.length * STATUS.length * 2 * 2 * 2 * 3 * 3 * 4 * 2 * 2 * 2 * 3);
  // 2 estados × 2 idades: o caminho exato existe e é único por estado e idade.
  assert.equal(baixas, 4);
  assert.ok(avisos > total / 2, 'o padrão é avisar');
  for (const acao of ['AVISAR', 'INCONCLUSIVO', 'LIGAR', 'NORMAL', 'ENCERRAR', 'EXCLUIR', 'CONFERIR']) assert.ok((contagem.get(acao) ?? 0) > 0, acao);
});

test('166 r7: CRIANDO recente espera sem olhar nada; dados do crédito inconclusivos não baixam; QR e cancelamento da ATIVA', () => {
  const k: Caso = { estado: 'CRIANDO', status: 'RECEIVED', excluida: true, valorIgual: false, pix: false, devolucao: true, outros: 'MUITOS',
    principal: 'SEM_ID', mesmaRef: false, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' };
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
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  const a = decidir(base.c, base.o, AGORA);
  const b = decidir(base.c, base.o, new Date(AGORA.getTime() + 3600_000));
  assert.ok(a.acao === 'AVISAR' && b.acao === 'AVISAR');
  assert.deepEqual(a.evidencias, ['pay_P:RECEIVED:15000', 'pay_Q:SEM_PAGAMENTO']);
  assert.deepEqual(b.evidencias, a.evidencias);
  const devolvida = new Map(base.o.devolucao); devolvida.set('pay_P', 2);
  const c = decidir(base.c, { ...base.o, devolucao: devolvida }, AGORA);
  assert.ok(c.acao === 'AVISAR' && c.evidencias.includes('pay_P:RECEIVED:15000:DEVOLUCAO_2'), "r9 ponto 9: o número de devoluções entra na evidência");
  const ausente = montar({ estado: 'ATIVA', status: 'NENHUM', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 0, principal: '404',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  const d = decidir(ausente.c, ausente.o, AGORA);
  assert.ok(d.acao === 'AVISAR' && d.evidencias.join() === 'pay_X:SEM_PAGAMENTO');
  const longa = montar({ estado: 'ATIVA', status: 'NENHUM', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 'MUITOS', principal: '404',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  const e = decidir(longa.c, longa.o, AGORA);
  assert.ok(e.acao === 'AVISAR' && e.evidencias.includes('LISTA_LONGA'));
});

test('r7 Astra achados 1, 3, 4, 6 e 7: toda resposta fica; divergência, avisado e busca parcial são evidência; pagável visto limpa a marca', () => {
  const k: Caso = { estado: 'ATIVA', status: 'RECEIVED', excluida: false, valorIgual: true, pix: true, devolucao: false, outros: 0, principal: 'PRESENTE',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' };
  const m = montar(k);
  assert.equal(decidir(m.c, m.o, AGORA).acao, 'BAIXAR');
  // Achado 1: o GET vê RECEIVED e a busca vê o MESMO id em disputa: nada de baixa, as duas versões na evidência.
  const disputa = { ...m.p!, status: 'CHARGEBACK_DISPUTE' };
  const d1 = decidir(m.c, { ...m.o, busca: [disputa] }, AGORA);
  assert.ok(d1.acao === 'AVISAR');
  assert.deepEqual(d1.evidencias, ['pay_P:RECEIVED:15000', 'pay_P:CHARGEBACK_DISPUTE:15000', 'pay_P:DIVERGENTE']);
  // Divergência em campo que não aparece no texto (líquido) também avisa, com a marca.
  const d1b = decidir(m.c, { ...m.o, busca: [{ ...m.p!, liquidoCentavos: 1 }] }, AGORA);
  assert.ok(d1b.acao === 'AVISAR' && d1b.evidencias.includes('pay_P:DIVERGENTE'));
  // Achado 3: id avisado B (além do gravado) consultado direto entra; pagável ou não, é outro pagamento com a nossa referência.
  const b = { ...m.p!, id: 'pay_B', status: 'PENDING', liquidoCentavos: null, pagoEm: null };
  const d3 = decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: b }] }, AGORA);
  assert.ok(d3.acao === 'AVISAR' && d3.evidencias.includes('pay_B:SEM_PAGAMENTO'));
  assert.equal(decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: 'FALHOU' }] }, AGORA).acao, 'INCONCLUSIVO', 'avisado sem resposta: incompleta');
  const d3c = decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: 'AUSENTE' }] }, AGORA);
  assert.ok(d3c.acao === 'AVISAR' && d3c.evidencias.includes('pay_B:NAO_ENCONTRADA'), 'avisado que o provedor não acha: anormal');
  const d3d = decidir(m.c, { ...m.o, avisados: [{ id: 'pay_B', r: { ...b, status: 'RECEIVED', referencia: OUTRA_REF } }] }, AGORA);
  assert.ok(d3d.acao === 'AVISAR' && d3d.evidencias.some((e) => e.startsWith('pay_B:RECEIVED:15000') && e.endsWith(':OUTRA_REFERENCIA')), 'referência devolvida conferida');
  const d3e = decidir(m.c, { ...m.o, avisadosDemais: true }, AGORA);
  assert.ok(d3e.acao === 'AVISAR' && d3e.evidencias.includes('AVISADOS_DEMAIS'));
  // Achado 7: busca que parou no meio: o já lido é evidência; baixa bloqueada até a busca terminar.
  assert.equal(decidir(m.c, { ...m.o, busca: 'FALHOU', buscaParcial: [{ ...m.p! }] }, AGORA).acao, 'INCONCLUSIVO');
  const d7 = decidir(m.c, { ...m.o, busca: 'FALHOU', buscaParcial: [{ ...m.p! }, b] }, AGORA);
  assert.ok(d7.acao === 'AVISAR' && d7.evidencias.includes('pay_B:SEM_PAGAMENTO'));
  // Achado 4: CONFERIR já encerrada; a busca vê o pagamento PENDING e o GET falha: limpa a marca (false), nunca mantém.
  const conferir = { ...m.c, estado: 'CONFERIR' };
  const pendente = { ...m.p!, status: 'PENDING', liquidoCentavos: null, pagoEm: null };
  const d4 = decidir(conferir, { ...m.o, principal: 'FALHOU', busca: [pendente] }, AGORA);
  assert.ok(d4.acao === 'CONFERIR' && d4.encerrar === false);
  const d4b = decidir(conferir, { ...m.o, principal: 'FALHOU', busca: 'FALHOU', buscaParcial: [pendente] }, AGORA);
  assert.ok(d4b.acao === 'CONFERIR' && d4b.encerrar === false, 'parcial pagável também limpa');
  const d4c = decidir(conferir, { ...m.o, principal: { ...m.p!, status: 'PENDING', excluida: true }, busca: 'FALHOU' }, AGORA);
  assert.ok(d4c.acao === 'CONFERIR' && d4c.encerrar === null, 'resposta que falta nunca conta como "não pagável"');
  // Achado 6: sem id, dois avisados excluídos e busca vazia completa: nenhum pagável, encerra.
  const semId = { ...conferir, idExterno: null };
  const ex = (id: string) => ({ ...pendente, id, excluida: true });
  const d6 = decidir(semId, { principal: null, avisados: [{ id: 'pay_A', r: ex('pay_A') }, { id: 'pay_B', r: ex('pay_B') }], busca: [], devolucao: new Map() }, AGORA);
  assert.ok(d6.acao === 'CONFERIR' && d6.encerrar === true);
  const d6b = decidir(semId, { principal: null, avisados: [{ id: 'pay_A', r: ex('pay_A') }, { id: 'pay_B', r: { ...pendente, id: 'pay_B' } }], busca: [], devolucao: new Map() }, AGORA);
  assert.ok(d6b.acao === 'CONFERIR' && d6b.encerrar === false);
});
