import test from 'node:test';
import assert from 'node:assert/strict';
import { derivarPlanoAutomatico as derivar, somarMesesCivis, type ResultadoPlanoAutomatico } from './plano-automatico.ts';
import { validarPlanoPagamento } from './financeiro-core.ts';

function ok(r: ResultadoPlanoAutomatico) {
  assert.equal(r.ok, true, r.ok ? '' : `${r.motivo}: ${r.mensagem}`);
  if (!r.ok) throw new Error('inalcançável');
  return r;
}
function recusa(r: ResultadoPlanoAutomatico) {
  assert.equal(r.ok, false);
  if (r.ok) throw new Error('inalcançável');
  return r;
}
const centavos = (r: ReturnType<typeof ok>) => r.plano.parcelas.map(p => Math.round(p.valor * 100));
const datas = (r: ReturnType<typeof ok>) => r.plano.parcelas.map(p => p.vencimento);
function reconcilia(r: ReturnType<typeof ok>, totalCentavos: number, dataFesta: string) {
  assert.equal(centavos(r).reduce((a, b) => a + b, 0), totalCentavos);
  assert(r.plano.parcelas.every(p => p.valor > 0 && p.vencimento <= dataFesta));
  assert.deepEqual(r.plano.parcelas.map(p => p.confirmaReserva), r.plano.parcelas.map((_, i) => i === 0));
  validarPlanoPagamento(totalCentavos / 100, r.plano, dataFesta);
}

test('D-FA-1 PIX à vista: uma parcela em referência + 3 dias', () => {
  const r = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 970001, dataReferencia: '2026-12-07', dataFesta: '2027-03-20' }));
  assert.equal(r.regra, 'D-FA-1');
  assert.equal(r.plano.meioPagamento, 'PIX'); assert.equal(r.plano.modalidade, 'AVISTA');
  assert.deepEqual(datas(r), ['2026-12-10']); assert.deepEqual(centavos(r), [970001]);
  reconcilia(r, 970001, '2027-03-20');
});

test('D-FA-1 limita o vencimento à data da festa (festa em 1 dia e no mesmo dia)', () => {
  const amanha = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 50000, dataReferencia: '2026-12-30', dataFesta: '2026-12-31' }));
  assert.deepEqual(datas(amanha), ['2026-12-31']);
  const mesmoDia = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 50000, dataReferencia: '2026-12-31', dataFesta: '2026-12-31' }));
  assert.deepEqual(datas(mesmoDia), ['2026-12-31']);
  const exato = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 50000, dataReferencia: '2026-12-28', dataFesta: '2026-12-31' }));
  assert.deepEqual(datas(exato), ['2026-12-31']);
});

test('D-FA-1 vira o ano e o mês civis sem fuso', () => {
  const r = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 100, dataReferencia: '2026-12-30', dataFesta: '2027-02-01' }));
  assert.deepEqual(datas(r), ['2027-01-02']);
  const fev = ok(derivar({ forma: 'PIX_AVISTA', totalCentavos: 100, dataReferencia: '2028-02-27', dataFesta: '2028-05-01' }));
  assert.deepEqual(datas(fev), ['2028-03-01']);
});

test('D-FA-3 cartão: uma parcela à vista com o mesmo vencimento da D-FA-1', () => {
  const r = ok(derivar({ forma: 'CARTAO_CIELO', totalCentavos: 1234567, dataReferencia: '2026-12-07', dataFesta: '2027-03-20' }));
  assert.equal(r.regra, 'D-FA-3');
  assert.equal(r.plano.meioPagamento, 'CARTAO'); assert.equal(r.plano.modalidade, 'AVISTA');
  assert.deepEqual(datas(r), ['2026-12-10']); reconcilia(r, 1234567, '2027-03-20');
  const perto = ok(derivar({ forma: 'CARTAO_CIELO', totalCentavos: 1234567, dataReferencia: '2026-12-07', dataFesta: '2026-12-08' }));
  assert.deepEqual(datas(perto), ['2026-12-08']);
});

test('D-FA-2 sem aprovada: mensais iguais, primeira na assinatura e última até a festa', () => {
  const r = ok(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 970000, dataReferencia: '2026-12-07', dataFesta: '2027-03-20' }));
  assert.equal(r.regra, 'D-FA-2-MENSAL');
  assert.equal(r.plano.meioPagamento, 'PIX'); assert.equal(r.plano.modalidade, 'PARCELADO');
  assert.deepEqual(datas(r), ['2026-12-07', '2027-01-07', '2027-02-07', '2027-03-07']);
  assert.deepEqual(centavos(r), [242500, 242500, 242500, 242500]);
  reconcilia(r, 970000, '2027-03-20');
});

test('D-FA-2 sem aprovada: centavos que não dividem ficam nas primeiras parcelas, soma exata', () => {
  const r = ok(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 100001, dataReferencia: '2026-12-07', dataFesta: '2027-02-07' }));
  assert.deepEqual(datas(r), ['2026-12-07', '2027-01-07', '2027-02-07']);
  assert.deepEqual(centavos(r), [33334, 33334, 33333]);
  reconcilia(r, 100001, '2027-02-07');
});

test('D-FA-2 sem aprovada: dia 31 não deriva (31/jan → 28/fev → 31/mar) e respeita a festa no mesmo dia', () => {
  const r = ok(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 90000, dataReferencia: '2027-01-31', dataFesta: '2027-03-31' }));
  assert.deepEqual(datas(r), ['2027-01-31', '2027-02-28', '2027-03-31']);
  reconcilia(r, 90000, '2027-03-31');
  assert.equal(somarMesesCivis('2028-01-31', 1), '2028-02-29');
});

test('D-FA-2 sem aprovada: menos de duas datas até a festa é recusa (fica o botão manual)', () => {
  const r = recusa(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 90000, dataReferencia: '2026-12-07', dataFesta: '2027-01-06' }));
  assert.equal(r.motivo, 'PARCELAMENTO_INVIAVEL');
  const mesmoDia = recusa(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 90000, dataReferencia: '2026-12-07', dataFesta: '2026-12-07' }));
  assert.equal(mesmoDia.motivo, 'PARCELAMENTO_INVIAVEL');
});

test('D-FA-2 sem aprovada: limite de 60 parcelas e nunca parcela de zero centavo', () => {
  const longe = ok(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 6000000, dataReferencia: '2026-12-07', dataFesta: '2033-12-07' }));
  assert.equal(longe.plano.parcelas.length, 60); reconcilia(longe, 6000000, '2033-12-07');
  const poucos = ok(derivar({ forma: 'PIX_PARCELADO', totalCentavos: 3, dataReferencia: '2026-12-07', dataFesta: '2027-12-07' }));
  assert.deepEqual(centavos(poucos), [1, 1, 1]);
});

test('D-FA-2 aprovada com entrada e parcela: usa a regra da tela (sugerirParcelamentoPix)', () => {
  const r = ok(derivar({
    forma: 'PIX_PARCELADO', totalCentavos: 970000, dataReferencia: '2026-09-20', dataFesta: '2027-01-20',
    aprovada: { entradaCentavos: 200000, parcelaCentavos: 300000, quantidadeParcelas: null },
  }));
  assert.equal(r.regra, 'D-FA-2-APROVADA');
  assert.deepEqual(centavos(r), [200000, 300000, 300000, 170000]);
  assert.deepEqual(datas(r), ['2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20']);
  reconcilia(r, 970000, '2027-01-20');
});

test('D-FA-2 aprovada que não cabe no calendário é recusa com motivo', () => {
  const r = recusa(derivar({
    forma: 'PIX_PARCELADO', totalCentavos: 970000, dataReferencia: '2026-12-07', dataFesta: '2027-02-20',
    aprovada: { entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: 10 },
  }));
  assert.equal(r.motivo, 'CONDICAO_APROVADA_INVIAVEL');
});

test('D-FA-2 aprovada que vira uma parcela só não troca a modalidade contratada', () => {
  const r = recusa(derivar({
    forma: 'PIX_PARCELADO', totalCentavos: 970000, dataReferencia: '2026-12-07', dataFesta: '2027-02-20',
    aprovada: { entradaCentavos: 970000, parcelaCentavos: null, quantidadeParcelas: null },
  }));
  assert.equal(r.motivo, 'CONDICAO_APROVADA_INVIAVEL');
});

test('D-FA-2 aprovada toda nula conta como sem aprovada', () => {
  const r = ok(derivar({
    forma: 'PIX_PARCELADO', totalCentavos: 970000, dataReferencia: '2026-12-07', dataFesta: '2027-03-20',
    aprovada: { entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: null },
  }));
  assert.equal(r.regra, 'D-FA-2-MENSAL');
});

test('recusas de entrada: forma sem regra, valor, datas e festa antes da referência', () => {
  assert.equal(recusa(derivar({ forma: 'BOLETO', totalCentavos: 100, dataReferencia: '2026-12-07', dataFesta: '2027-01-01' })).motivo, 'FORMA_SEM_REGRA');
  assert.equal(recusa(derivar({ forma: null, totalCentavos: 100, dataReferencia: '2026-12-07', dataFesta: '2027-01-01' })).motivo, 'FORMA_SEM_REGRA');
  assert.equal(recusa(derivar({ forma: 'PIX_AVISTA', totalCentavos: 0, dataReferencia: '2026-12-07', dataFesta: '2027-01-01' })).motivo, 'VALOR_INVALIDO');
  assert.equal(recusa(derivar({ forma: 'PIX_AVISTA', totalCentavos: 10.5, dataReferencia: '2026-12-07', dataFesta: '2027-01-01' })).motivo, 'VALOR_INVALIDO');
  assert.equal(recusa(derivar({ forma: 'PIX_AVISTA', totalCentavos: 100, dataReferencia: '2026-02-30', dataFesta: '2027-01-01' })).motivo, 'DATA_INVALIDA');
  assert.equal(recusa(derivar({ forma: 'CARTAO_CIELO', totalCentavos: 100, dataReferencia: '2026-12-07', dataFesta: '2026-12-06' })).motivo, 'FESTA_ANTES_DA_REFERENCIA');
});

test('D-BX-5 plano mensal: vai até o prazo gravado, com menos parcelas e o mesmo total', () => {
  const base = { forma: 'PIX_PARCELADO', totalCentavos: 970001, dataReferencia: '2026-12-07', dataFesta: '2027-04-10' };
  const antigo = ok(derivar(base)), nulo = ok(derivar({ ...base, prazoDias: null })), com = ok(derivar({ ...base, prazoDias: 7 }));
  assert.deepEqual(nulo, antigo, 'contrato antigo não muda');
  assert.deepEqual(datas(antigo), ['2026-12-07', '2027-01-07', '2027-02-07', '2027-03-07', '2027-04-07']);
  assert.deepEqual(datas(com), ['2026-12-07', '2027-01-07', '2027-02-07', '2027-03-07']);
  reconcilia(com, 970001, '2027-04-10');
});

test('D-BX-5 plano mensal: só a assinatura cabe, o restante vence no prazo; prazo vencido volta à regra da festa', () => {
  const base = { forma: 'PIX_PARCELADO', totalCentavos: 100001, dataReferencia: '2026-12-07' };
  const curto = ok(derivar({ ...base, dataFesta: '2027-01-10', prazoDias: 7 }));
  assert.deepEqual(datas(curto), ['2026-12-07', '2027-01-03']); reconcilia(curto, 100001, '2027-01-10');
  const vencido = ok(derivar({ ...base, dataFesta: '2026-12-12', prazoDias: 7 }));
  assert.deepEqual(datas(vencido), ['2026-12-07', '2026-12-12'], 'prazo já passou: o limite é o dia da festa'); reconcilia(vencido, 100001, '2026-12-12');
  const noDia = ok(derivar({ ...base, dataFesta: '2026-12-14', prazoDias: 7 }));
  assert.deepEqual(datas(noDia), ['2026-12-07', '2026-12-07'], 'assinatura no dia do prazo: as duas metades nesse dia'); reconcilia(noDia, 100001, '2026-12-14');
  assert.equal(recusa(derivar({ ...base, totalCentavos: 1, dataFesta: '2026-12-14', prazoDias: 7 })).motivo, 'PARCELAMENTO_INVIAVEL', 'um centavo não se divide');
  assert.equal(recusa(derivar({ ...base, dataFesta: '2026-12-12' })).motivo, 'PARCELAMENTO_INVIAVEL', 'sem a regra, como antes');
});

test('D-BX-5 condição aprovada que não cabe no prazo é recusada; Pix à vista e cartão ignoram o prazo', () => {
  const base = { totalCentavos: 970000, dataReferencia: '2026-12-07', dataFesta: '2027-04-10' };
  const aprovada = { entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: 4 };
  ok(derivar({ ...base, forma: 'PIX_PARCELADO', aprovada }));
  assert.equal(recusa(derivar({ ...base, forma: 'PIX_PARCELADO', aprovada, prazoDias: 7 })).motivo, 'CONDICAO_APROVADA_INVIAVEL');
  for (const forma of ['PIX_AVISTA', 'CARTAO_CIELO']) assert.deepEqual(derivar({ ...base, forma, prazoDias: 30 }), derivar({ ...base, forma }));
});
