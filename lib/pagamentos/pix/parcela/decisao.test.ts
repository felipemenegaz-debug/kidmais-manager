/**
 * 166 C1 (confirmar com um clique): propriedade da classificação pura por enumeração. A tabela esperada (oraculo) é escrita
 * aqui a partir do desenho, sem usar nada da implementação além dos tipos: estados × status (conhecidos + inventado +
 * nenhum pagamento) × excluída × valor × forma × devolução × outros × principal × referência × idade × busca × versão da
 * busca. A leitura só diz NADA, PRONTO ou CONFERIR (mais as ações de leitura: esperar, ligar, buscar o QR, inconclusivo);
 * o padrão é CONFERIR e PRONTO só existe no caminho exato.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscaDaCobranca, decidir, idsDaCobranca, type CobrancaObservada, type Observacao } from './decisao.ts';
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
const APOSENTADA = new Set(['CANCELADA', 'EXPIRADA']);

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
    vencimento: k.difere === 'VENCIMENTO' ? '2026-12-20' : ONTEM, pagoEm: ONTEM, excluida: k.excluida,
  };
  const q: CobrancaProvedor = { id: 'pay_Q', status: 'PENDING', billingType: 'PIX', valorCentavos: VALOR, liquidoCentavos: null, referencia: NOSSA,
    vencimento: ONTEM, pagoEm: null, excluida: false };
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

/** O que o desenho manda, escrito sem a implementação. */
function oraculo(k: Caso, { c, o }: ReturnType<typeof montar>): { acao: string; encerrar?: boolean } {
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
    if (c.estado === 'PAGA') return ehPrincipal(x) && !x.excluida && x.status === 'RECEIVED';
    // Aposentada: crédito nela é sempre da equipe.
    if (APOSENTADA.has(c.estado)) return (c.idExterno ? ehPrincipal(x) : exato(x)) && EM_ABERTO.has(x.status);
    return false;
  };
  const pagavelVisto = o.busca === 'LISTA_LONGA' || versoes.some((x) => !x.excluida && (x.referencia === NOSSA ? !CREDITO.has(x.status) : x.id === c.idExterno));
  // r11 nº 3: só com evidência de encerramento remoto (id gravado 404 ou final, e toda versão da nossa referência
  // excluída ou final); sem id nunca, a qualquer idade; CONFIRMED não é final.
  const FINAL = new Set(['RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUNDED']);
  const fim = (x: CobrancaProvedor) => x.excluida || FINAL.has(x.status);
  const principalFechada = o.principal === 'AUSENTE' || (typeof o.principal === 'object' && o.principal !== null && fim(o.principal));
  const encerrar = APOSENTADA.has(c.estado) && completa && !pagavelVisto && c.idExterno !== null && principalFechada
    && versoes.filter((x) => x.referencia === NOSSA).every(fim);
  const ausenteNormal = APOSENTADA.has(c.estado) || c.estado === 'FALHOU' || c.estado === 'ATIVA';
  const contradito = o.principal === 'AUSENTE' && versoes.some((x) => x.id === c.idExterno);
  const anormal = o.busca === 'LISTA_LONGA' || vistos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal) || divergente || contradito
    || versoes.some((x) => Number(o.devolucao.get(x.id)) > 0 || !cabe(x));
  if (anormal) return { acao: 'CONFERIR', encerrar };
  if (!completa) return { acao: 'INCONCLUSIVO' };
  const x = vistos[0];
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA': return { acao: x ? 'LIGAR' : 'INCONCLUSIVO' };
    case 'ATIVA':
      if (!x || x.excluida) return { acao: 'NADA', encerrar: true };
      // r10 nº 1: PRONTO só com o id na consulta direta E na busca completa.
      if (x.status === 'RECEIVED') return Array.isArray(o.busca) && o.busca.some((b) => b.id === x.id) && typeof o.principal === 'object' && o.principal?.id === x.id
        ? { acao: 'PRONTO' } : { acao: 'CONFERIR', encerrar: false };
      if (x.status === 'CONFIRMED') return { acao: 'INCONCLUSIVO' };
      return { acao: 'NADA', encerrar: false };
    case 'PAGA': return x ? { acao: 'NADA', encerrar: false } : { acao: 'CONFERIR', encerrar: false };
    case 'CANCELADA': case 'EXPIRADA':
      return x && !c.idExterno ? { acao: 'LIGAR' } : { acao: 'NADA', encerrar };
    case 'FALHOU': return x ? { acao: 'CONFERIR', encerrar: false } : { acao: 'NADA', encerrar: false };
    default: return { acao: 'CONFERIR', encerrar: false };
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

test('166 C1: a classificação segue a tabela do desenho em todas as combinações; PRONTO só no caminho exato; o padrão é CONFERIR', () => {
  let total = 0, prontos = 0, conferir = 0;
  const contagem = new Map<string, number>();
  for (const k of casos()) {
    total += 1;
    const m = montar(k);
    const d = decidir(m.c, m.o, AGORA);
    const esperado = oraculo(k, m);
    const rotulo = JSON.stringify(k);
    assert.equal(d.acao, esperado.acao, rotulo);
    contagem.set(d.acao, (contagem.get(d.acao) ?? 0) + 1);
    if (d.acao === 'CONFERIR' || d.acao === 'NADA') assert.equal(d.encerrar, esperado.encerrar, rotulo);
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
  }
  assert.equal(total, ESTADOS.length * STATUS.length * 2 * 3 * 2 * 3 * 3 * 5 * 2 * 2 * 2 * 4);
  // Só a ATIVA, nas duas idades: o caminho exato existe e é único.
  assert.equal(prontos, 2);
  assert.ok(conferir > total / 2, 'o padrão é CONFERIR');
  for (const acao of ['CONFERIR', 'INCONCLUSIVO', 'LIGAR', 'NADA', 'PRONTO']) assert.ok((contagem.get(acao) ?? 0) > 0, acao);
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
  assert.ok(d.acao === 'PRONTO' && d.dados.recebidoEm === AGORA.toISOString());
  const pendente = montar({ ...exata, status: 'PENDING' });
  assert.equal(decidir({ ...pendente.c, temQr: false }, pendente.o, AGORA).acao, 'BUSCAR_QR');
  assert.deepEqual(decidir(pendente.c, pendente.o, AGORA), { acao: 'NADA', encerrar: false });
  // ATIVA excluída no provedor (ou 404 sem nada na busca): aposenta do nosso lado, já encerrada.
  const excluida = montar({ ...exata, status: 'PENDING', excluida: true });
  assert.deepEqual(decidir(excluida.c, excluida.o, AGORA), { acao: 'NADA', encerrar: true });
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

test('166 C1: divergência, avisado, busca parcial e aposentada creditada vão a CONFERIR; encerrar só com leitura completa sem pagável', () => {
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
  // Aposentada (só do nosso lado) que recebe crédito: CONFERIR; encerra a leitura só com observação completa.
  for (const estado of ['CANCELADA', 'EXPIRADA']) {
    const ap = { ...m.c, estado };
    assert.deepEqual(decidir(ap, m.o, AGORA), { acao: 'CONFERIR', evidencias: ['pay_P:RECEIVED:15000'], encerrar: true }, estado);
    const parcial = decidir(ap, { ...m.o, principal: 'FALHOU' }, AGORA);
    assert.ok(parcial.acao === 'CONFERIR' && parcial.encerrar === false, 'resposta que falta nunca conta como "não pagável"');
    const pendente = { ...m.p!, status: 'PENDING', liquidoCentavos: null, pagoEm: null };
    assert.deepEqual(decidir(ap, { ...m.o, principal: pendente, busca: [pendente] }, AGORA), { acao: 'NADA', encerrar: false }, 'segue pagável: segue lida');
    const fechada = { ...pendente, excluida: true };
    assert.deepEqual(decidir(ap, { ...m.o, principal: fechada, busca: [fechada] }, AGORA), { acao: 'NADA', encerrar: true }, 'excluída no provedor: encerra');
    // r11 nº 3: CONFIRMED (ainda vira RECEIVED) não é encerramento remoto; disputa e devolução parcial também não.
    for (const status of ['CONFIRMED', 'CHARGEBACK_REQUESTED', 'PARTIALLY_REFUNDED', 'REFUND_REQUESTED']) {
      const v = { ...m.p!, status };
      const r = decidir(ap, { ...m.o, principal: v, busca: [{ ...v }] }, AGORA);
      assert.ok(r.acao === 'CONFERIR' && r.encerrar === false, `${estado} ${status}: segue lida`);
    }
    const devolvida = { ...m.p!, status: 'REFUNDED' };
    assert.equal((decidir(ap, { ...m.o, principal: devolvida, busca: [{ ...devolvida }] }, AGORA) as { encerrar: boolean }).encerrar, true, 'devolvida inteira: final');
    // O id gravado final, mas outra versão da nossa referência ainda CONFIRMED: segue lida.
    const outra = { ...m.p!, id: 'pay_C', status: 'CONFIRMED' };
    assert.equal((decidir(ap, { ...m.o, busca: [{ ...m.p! }, outra], devolucao: new Map([['pay_P', 0], ['pay_C', 0]]) }, AGORA) as { encerrar: boolean }).encerrar,
      false, 'versão CONFIRMED com a nossa referência');
  }
  // Aposentada sem id (POST incerto): busca vazia NUNCA encerra, a qualquer idade (r11 nº 3; o id pode aparecer tarde).
  const semId = { ...m.c, estado: 'CANCELADA', idExterno: null };
  assert.deepEqual(decidir(semId, { principal: null, busca: [], devolucao: new Map() }, AGORA), { acao: 'NADA', encerrar: false });
  assert.deepEqual(decidir({ ...semId, criadaEm: new Date(AGORA.getTime() - 25 * 3600_000) }, { principal: null, busca: [], devolucao: new Map() }, AGORA),
    { acao: 'NADA', encerrar: false });
  assert.deepEqual(decidir({ ...semId, criadaEm: new Date(AGORA.getTime() - 400 * 24 * 3600_000) }, { principal: null, busca: [], devolucao: new Map() }, AGORA),
    { acao: 'NADA', encerrar: false });
  const pendente = { ...m.p!, status: 'PENDING', liquidoCentavos: null, pagoEm: null };
  assert.deepEqual(decidir(semId, { principal: null, busca: [pendente], devolucao: new Map() }, AGORA), { acao: 'LIGAR', id: 'pay_P' });
});

test('r9 nº 1: 404 na consulta do id gravado e o MESMO id RECEIVED na busca = CONFERIR (nunca PRONTO), nas aposentadas e na PAGA também', () => {
  const m = montar({ estado: 'ATIVA', status: 'RECEIVED', excluida: false, difere: 'NADA', pix: true, devolucao: false, outros: 0, principal: '404_MESMO',
    mesmaRef: true, velha: false, buscaFalhou: false, buscaVe: 'IGUAL' });
  assert.equal(m.c.idExterno, 'pay_P');
  const d = decidir(m.c, m.o, AGORA);
  assert.ok(d.acao === 'CONFERIR', JSON.stringify(d));
  assert.ok(d.evidencias.includes('pay_P:SEM_PAGAMENTO') && d.evidencias.includes('pay_P:DIVERGENTE') && d.evidencias.includes('pay_P:RECEIVED:15000'));
  // Mesmo dado com o GET presente: PRONTO (o caminho exato segue existindo).
  assert.equal(decidir(m.c, { ...m.o, principal: { ...m.p! } }, AGORA).acao, 'PRONTO');
  // 404 com a busca vazia segue o normal da ATIVA (excluída por outra pessoa): NADA e encerra.
  assert.deepEqual(decidir(m.c, { ...m.o, busca: [] }, AGORA), { acao: 'NADA', encerrar: true });
  for (const estado of ['CANCELADA', 'EXPIRADA', 'PAGA']) {
    const pendente = { ...m.p!, status: estado === 'PAGA' ? 'RECEIVED' : 'PENDING' };
    const x = decidir({ ...m.c, estado }, { ...m.o, busca: [pendente] }, AGORA);
    assert.ok(x.acao === 'CONFERIR' && x.evidencias.includes('pay_P:DIVERGENTE'), estado);
  }
});

test('r9 nº 6: id com outra referência na busca não vira vínculo; só compara versão de id já ligado; filtro violado = busca inconclusiva', () => {
  const p = (id: string, status: string, referencia: string): CobrancaProvedor => ({ id, status, billingType: 'PIX', valorCentavos: VALOR,
    liquidoCentavos: status === 'RECEIVED' ? VALOR - 99 : null, referencia, vencimento: ONTEM, pagoEm: status === 'RECEIVED' ? ONTEM : null, excluida: false });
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
