import assert from 'node:assert/strict';
import test from 'node:test';
import type { DbExecutor } from '../db/contracts.ts';
import { executorFalso } from '../acessos/teste-carregador.ts';
import { calcularCondicaoComercial, calcularDaCondicao, textoPercentualDaForma, type FormaComercial, type PartesDaTabela } from './condicao-pagamento.ts';
import { formaSomaDia, opcaoSomaDia, REGRAS_LEGADAS, REGRAS_NEUTRAS, RegrasPagamentoMudaramError, lerRegrasPagamento, regraConferidaNaCriacao, regraNaCondicao, regraNaRevisao } from './regras-pagamento.ts';
import { calcularTotalPagamento, pagamentoSomaDia } from '../../components/fechamento/calculos.ts';
import { valorFinalContrato } from '../contratos/services/snapshot-core.ts';

/**
 * Pix à vista somado ao desconto do dia (177; decisão de Felipe em 22/12/2026): na KidMais, 15% do dia e 10% do Pix = 25% da tabela.
 * Festa do exemplo: Completa, 50 pagantes, dia de semana: tabela 9.190,00, 15% = 1.378,50, total 7.811,50. Valores feitos à mão.
 */
const COMPLETA: PartesDaTabela = { valorPacoteBase: 9190, valorDescontoPacote: 1378.5, valorAdicionais: 0 };
const total = (p: PartesDaTabela) => Math.round((p.valorPacoteBase - p.valorDescontoPacote + p.valorAdicionais) * 100) / 100;
const LIGADA = { ...REGRAS_LEGADAS, pixAvistaSomaDia: true as const };
const brl = (v: number) => `R$ ${v.toFixed(2)}`;

test('Completa 50 pagantes em dia de semana: R$ 6.892,50 com a soma, R$ 7.030,35 sem ela', () => {
  const soma = calcularCondicaoComercial(total(COMPLETA), 'PIX_AVISTA', 10, COMPLETA);
  assert.deepEqual(soma, { valorBaseComercial: 7811.5, descontoFormaPagamentoPercentual: 10, valorDescontoFormaPagamento: 919,
    valorFinalContrato: 6892.5, baseDescontoFormaPagamento: 9190 });
  assert.deepEqual(calcularCondicaoComercial(total(COMPLETA), 'PIX_AVISTA', 10), { valorBaseComercial: 7811.5, descontoFormaPagamentoPercentual: 10,
    valorDescontoFormaPagamento: 781.15, valorFinalContrato: 7030.35 });
});

test('adicionais recebem só o Pix; promoção também soma; o teto de 50% vale para a soma no pacote', () => {
  const casos: Array<[string, PartesDaTabela, number, number, number]> = [
    // nome, partes, percentual, final com a soma, final de antes
    ['R$ 1.000 de adicionais', { ...COMPLETA, valorAdicionais: 1000 }, 10, 7792.5, 7930.35],
    ['promoção de 10% no pacote (25% + 10%)', { ...COMPLETA, valorDescontoPacote: 2297.5 }, 10, 5973.5, 6203.25],
    ['45% no pacote + 10% para em 50%', { valorPacoteBase: 1000, valorDescontoPacote: 450, valorAdicionais: 0 }, 10, 500, 495],
    ['o teto não alcança os adicionais', { valorPacoteBase: 1000, valorDescontoPacote: 450, valorAdicionais: 200 }, 10, 680, 675],
    ['desconto do pacote acima de 50% fica como está', { valorPacoteBase: 1000, valorDescontoPacote: 600, valorAdicionais: 0 }, 10, 400, 360],
    ['centavos', { valorPacoteBase: 999.99, valorDescontoPacote: 150, valorAdicionais: 0.05 }, 10, 750.04, 765.04],
  ];
  for (const [nome, partes, pct, final, antes] of casos) {
    const v = calcularCondicaoComercial(total(partes), 'PIX_AVISTA', pct, partes);
    assert.equal(v.valorFinalContrato, final, nome);
    assert.equal(Math.round((v.valorFinalContrato + v.valorDescontoFormaPagamento) * 100), Math.round(v.valorBaseComercial * 100), `${nome}: as partes fecham`);
    assert.equal(calcularCondicaoComercial(total(partes), 'PIX_AVISTA', pct).valorFinalContrato, antes, `${nome}: antes`);
  }
});

test('sem desconto no pacote, valor combinado diferente da tabela ou 0% no Pix: a conta de sempre', () => {
  const semDia = { valorPacoteBase: 9190, valorDescontoPacote: 0, valorAdicionais: 1000 };
  assert.deepEqual(calcularCondicaoComercial(10190, 'PIX_AVISTA', 10, semDia), calcularCondicaoComercial(10190, 'PIX_AVISTA', 10));
  for (const combinado of [7000, 7811.49, 7811.51, 9190]) assert.deepEqual(calcularCondicaoComercial(combinado, 'PIX_AVISTA', 10, COMPLETA), calcularCondicaoComercial(combinado, 'PIX_AVISTA', 10), String(combinado));
  assert.equal('baseDescontoFormaPagamento' in calcularCondicaoComercial(7811.5, 'PIX_AVISTA', 0, COMPLETA), false);
});

test('condição gravada: sem a marca nada muda; com a marca, contrato, página pública e prévia dão o mesmo valor', () => {
  const condicao = (somaDescontoDia?: true) => ({ schemaVersao: 1 as const, forma: 'PIX_AVISTA' as FormaComercial, pretendida: null, aprovada: null,
    revisaoStatus: 'DISPENSADA' as const, descontoPercentual: 10, ...(somaDescontoDia ? { somaDescontoDia } : {}) });
  const fechamento = { valorAprovado: null, valorTabela: 7811.5, ...COMPLETA };
  assert.equal(valorFinalContrato({ ...fechamento, condicaoPagamento: condicao() }), 7030.35, 'fechamento antigo intacto');
  assert.equal(valorFinalContrato({ ...fechamento, condicaoPagamento: condicao(true) }), 6892.5);
  assert.equal(valorFinalContrato({ ...fechamento, valorAprovado: 7000, condicaoPagamento: condicao(true) }), 6300, 'valor negociado: Pix sobre o combinado');
  assert.equal(calcularDaCondicao(condicao(true), 7811.5, COMPLETA).valorFinalContrato, 6892.5);
  assert.equal(calcularTotalPagamento(7811.5, 'pix_avista', LIGADA, COMPLETA).total, 6892.5);
  // Faltar uma parte numa condição que soma é erro de leitura, nunca outro preço em silêncio.
  assert.throws(() => valorFinalContrato({ valorAprovado: null, valorTabela: 7811.5, condicaoPagamento: condicao(true) }), /exige a conta de tabela/);
  // Condição antiga não precisa das partes.
  assert.equal(valorFinalContrato({ valorAprovado: null, valorTabela: 7811.5, condicaoPagamento: condicao() }), 7030.35);
});

test('página pública: só o Pix à vista soma; parcelado e cartão seguem iguais; buffet desligado não muda', () => {
  assert.equal(calcularTotalPagamento(7811.5, 'pix_parcelado', LIGADA, COMPLETA).total, 7577.16);
  assert.equal(calcularTotalPagamento(7811.5, 'cartao_cielo', LIGADA, COMPLETA).total, 7811.5);
  assert.equal(calcularTotalPagamento(7811.5, 'pix_avista', REGRAS_LEGADAS, COMPLETA).total, 7030.35);
  assert.deepEqual([pagamentoSomaDia('pix_avista', LIGADA), pagamentoSomaDia('pix_parcelado', LIGADA), pagamentoSomaDia('', LIGADA), pagamentoSomaDia('pix_avista', REGRAS_LEGADAS)], [true, false, false, false]);
  assert.equal(formaSomaDia({ ...LIGADA, pixAvistaPercentual: 0 }, 'PIX_AVISTA'), false);
});

const EMPRESA = '00000000-0000-4000-8000-000000000001';
const banco = (soma: boolean | null, pix = 10) => executorFalso([
  [/to_regclass\('public\.empresa_regras_pagamento'\)/, () => [{ ok: true }]],
  [/FROM public\.empresa_regras_pagamento r WHERE empresa_id = \$1::uuid/, () => [{ pix_avista_percentual: pix, pix_parcelado_percentual: 3, cartao_rotulo: 'Cielo', desconto_dia_util: true, soma_dia: soma }]],
]) as unknown as DbExecutor;

test('a marca nasce só no Pix à vista do buffet que ligou, e a revisão mantém a da condição', async () => {
  assert.equal((await lerRegrasPagamento(banco(true), EMPRESA))?.pixAvistaSomaDia, true);
  assert.deepEqual(await lerRegrasPagamento(banco(false), EMPRESA), REGRAS_LEGADAS);
  assert.deepEqual(await regraNaCondicao(banco(true), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 10, somaDescontoDia: true });
  assert.deepEqual(await regraNaCondicao(banco(true), EMPRESA, 'PIX_PARCELADO'), { descontoPercentual: 3 });
  assert.deepEqual(await regraNaCondicao(banco(false), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 10 });
  assert.equal('pixAvistaSomaDia' in REGRAS_NEUTRAS, false);
  // Mesma forma: opção ligada depois não entra em fechamento antigo; desligada depois não sai do que já somava.
  assert.deepEqual(await regraNaRevisao(banco(true), EMPRESA, 'PIX_AVISTA', { forma: 'PIX_AVISTA', descontoPercentual: 10 }), { descontoPercentual: 10 });
  assert.deepEqual(await regraNaRevisao(banco(true), EMPRESA, 'PIX_AVISTA', { forma: 'PIX_AVISTA' }), {});
  assert.deepEqual(await regraNaRevisao(banco(false), EMPRESA, 'PIX_AVISTA', { forma: 'PIX_AVISTA', descontoPercentual: 10, somaDescontoDia: true }), { descontoPercentual: 10, somaDescontoDia: true });
  // Forma nova: a regra do dia, como já era.
  assert.deepEqual(await regraNaRevisao(banco(true), EMPRESA, 'PIX_AVISTA', { forma: 'PIX_PARCELADO', descontoPercentual: 3 }), { descontoPercentual: 10, somaDescontoDia: true });
});

test('criação: tela que mostrou outra conta é recusada antes de gravar; página antiga (sem o campo) nunca grava acima do que mostrou', async () => {
  for (const [ligado, exibida] of [[true, false], [false, true]] as const) {
    await assert.rejects(regraConferidaNaCriacao(banco(ligado), EMPRESA, 'PIX_AVISTA', 10, exibida), (e) => {
      assert.ok(e instanceof RegrasPagamentoMudaramError);
      assert.match(e.message, /A conta do desconto desta forma de pagamento mudou/);
      assert.equal(e.regras.pixAvistaSomaDia === true, ligado, 'devolve a regra vigente para a tela');
      return true;
    });
  }
  assert.deepEqual(await regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA', 10, true), { descontoPercentual: 10, somaDescontoDia: true });
  // Página antiga: 7.030,35 na tela e 6.892,50 no contrato passa; 495,00 na tela e 500,00 no contrato (teto da soma) não.
  assert.deepEqual(await regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA', 10, undefined, { base: 7811.5, partes: COMPLETA }), { descontoPercentual: 10, somaDescontoDia: true });
  const caro = { base: 550, partes: { valorPacoteBase: 1000, valorDescontoPacote: 450, valorAdicionais: 0 } };
  for (const conta of [caro, undefined]) await assert.rejects(regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA', 10, undefined, conta), (e) => e instanceof RegrasPagamentoMudaramError && /Atualize a página/.test(e.message));
  assert.deepEqual(await regraConferidaNaCriacao(banco(false), EMPRESA, 'PIX_AVISTA', 10, undefined, caro), { descontoPercentual: 10 });
  // Só a opção informada, sem o percentual: também é conferida.
  for (const [ligado, exibida] of [[false, true], [true, false]] as const) await assert.rejects(regraConferidaNaCriacao(banco(ligado), EMPRESA, 'PIX_AVISTA', undefined, exibida), RegrasPagamentoMudaramError);
  assert.deepEqual(await regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA', undefined, true), { descontoPercentual: 10, somaDescontoDia: true });
  assert.deepEqual(await regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 10, somaDescontoDia: true }, 'sem nada mostrado, a regra vigente');
  assert.deepEqual(await regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_PARCELADO', 3, false), { descontoPercentual: 3 });
  await assert.rejects(regraConferidaNaCriacao(banco(true), EMPRESA, 'PIX_AVISTA', 5, true), /mudou de 5% para 10%/);
});

test('Pix de 0%: a opção que mudou no meio também pede nova conferência, e a condição nasce sem a marca (Astra r4, P2)', async () => {
  assert.deepEqual([opcaoSomaDia({ ...LIGADA, pixAvistaPercentual: 0 }, 'PIX_AVISTA'), opcaoSomaDia(LIGADA, 'PIX_PARCELADO'), opcaoSomaDia(REGRAS_LEGADAS, 'PIX_AVISTA')], [true, false, false]);
  const conta = { base: 850, partes: { valorPacoteBase: 1000, valorDescontoPacote: 150, valorAdicionais: 0 }, exibidoCentavos: 85000 };
  for (const [ligado, exibida] of [[true, false], [false, true]] as const)
    await assert.rejects(regraConferidaNaCriacao(banco(ligado, 0), EMPRESA, 'PIX_AVISTA', 0, exibida, conta), RegrasPagamentoMudaramError);
  for (const ligado of [true, false])
    assert.deepEqual(await regraConferidaNaCriacao(banco(ligado, 0), EMPRESA, 'PIX_AVISTA', 0, ligado, conta), { descontoPercentual: 0 });
});

test('texto do percentual: igual ao de hoje sem a soma; com ela diz o valor cheio e, no teto, o limite', () => {
  assert.equal(textoPercentualDaForma(calcularCondicaoComercial(7811.5, 'PIX_AVISTA', 10), brl), '10%');
  assert.equal(textoPercentualDaForma(calcularCondicaoComercial(7811.5, 'PIX_AVISTA', 10, COMPLETA), brl), '10% do valor cheio de R$ 9190.00, somado ao desconto do pacote');
  const teto = { valorPacoteBase: 1000, valorDescontoPacote: 450, valorAdicionais: 0 };
  assert.match(textoPercentualDaForma(calcularCondicaoComercial(550, 'PIX_AVISTA', 10, teto), brl), /somado ao desconto do pacote, até o limite de 50% no pacote$/);
  // Teto que tira um centavo só: 1,00 − 0,45, Pix de 6% dá 0,05 em vez de 0,06 (Astra r2, P3). Arredondamento sem teto não fala em limite.
  const centavo = calcularCondicaoComercial(0.55, 'PIX_AVISTA', 6, { valorPacoteBase: 1, valorDescontoPacote: 0.45, valorAdicionais: 0 });
  assert.equal(centavo.valorDescontoFormaPagamento, 0.05);
  assert.match(textoPercentualDaForma(centavo, brl), /até o limite de 50% no pacote$/);
  for (let c = 1; c <= 400; c++) for (const pct of [3, 7, 10]) {
    const v = calcularCondicaoComercial((1000 + c - 100) / 100, 'PIX_AVISTA', pct, { valorPacoteBase: (1000 + c) / 100, valorDescontoPacote: 1, valorAdicionais: 0 });
    assert.doesNotMatch(textoPercentualDaForma(v, brl), /limite/, `${c} ${pct}`);
  }
});
