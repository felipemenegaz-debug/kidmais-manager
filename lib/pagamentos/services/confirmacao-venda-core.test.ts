import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { avaliarVenda, classificarFinanceiroVenda, parcelaDeConfirmacaoRecebida, type FatosDaVenda } from './confirmacao-venda-core.ts';
import { posicaoEconomica } from './alteracao-financeira-core.ts';

type Posicao = NonNullable<FatosDaVenda['posicao']>;
function fatos({ recebido = 30n, estornado = 0n, parcelaStatus = 'PENDENTE' } = {}): FatosDaVenda {
  const posicao: Posicao = {
    pagamento: { status: 'AGUARDANDO_PAGAMENTO' },
    original: { status: 'ASSINADA' },
    planos: [{ id: 'ativo', status: 'ATIVO' }],
    parcelas: [{
      id: 'sinal', plano_id: 'ativo', confirma_reserva: true, status: parcelaStatus, valor_previsto: '0.30',
      recebido: '0.' + recebido.toString().padStart(2, '0'), estornado: '0.' + estornado.toString().padStart(2, '0'),
    }],
    cronograma: null,
    futuro: [{ parcelaId: 'sinal', valorCentavos: (30n - recebido + estornado).toString() }],
    posicao: posicaoEconomica(100n, 0n, recebido, estornado, 0n, 0n),
    motivos: [], estornos: [], devolucoes: [],
  };
  return { status: 'AGUARDANDO_PAGAMENTO', dataPassada: false, importada: false, cancelada: false,
    contratoValido: true, bilateral: true, totalObrigacoes: 1, reserva: 'PENDENTE', posicao };
}

test('sinal já recebido permite concluir com projeção em atraso e saldo das demais parcelas em aberto', () => {
  const venda = fatos();
  assert.equal(avaliarVenda(venda), 'A_CONFERIR');
  assert.equal(avaliarVenda({ ...venda, status: 'CONTRATO_ASSINADO' }), 'A_CONFERIR');
  assert.equal(classificarFinanceiroVenda(venda.posicao!), 'PARCIAL');
});

test('uma parcela cadastrada, paga só na projeção, parcial ou estornada não qualifica', () => {
  assert.equal(avaliarVenda(fatos({ recebido: 0n, parcelaStatus: 'PAGA' })), 'AGUARDANDO_SINAL');
  assert.equal(avaliarVenda(fatos({ recebido: 29n })), 'AGUARDANDO_SINAL');
  assert.equal(avaliarVenda(fatos({ estornado: 1n })), 'AGUARDANDO_SINAL');
  const outro = fatos();
  outro.posicao!.parcelas[0].confirma_reserva = false;
  assert.equal(avaliarVenda(outro), 'AGUARDANDO_SINAL');
});

test('cronograma exige sinal líquido inclusive com item zerado ou já retirado da programação', () => {
  const venda = fatos();
  const posicao = venda.posicao!;
  posicao.cronograma = { id: 'cronograma' };
  assert.equal(parcelaDeConfirmacaoRecebida(posicao), 'sinal');
  posicao.futuro = [];
  assert.equal(parcelaDeConfirmacaoRecebida(posicao), 'sinal');
  posicao.parcelas[0].recebido = '0.00';
  assert.equal(parcelaDeConfirmacaoRecebida(posicao), null);
  posicao.futuro = [{ parcelaId: 'sinal', valorCentavos: '0' }];
  assert.equal(parcelaDeConfirmacaoRecebida(posicao), null);
});

test('classes B a F, isolamento entre versões, cancelamento e contestação financeira registrada', () => {
  const venda = fatos();
  assert.equal(avaliarVenda({ ...venda, totalObrigacoes: 0, posicao: null }), 'SEM_PLANO_ATIVO');
  assert.equal(avaliarVenda({ ...venda, reserva: 'CONFLITO' }), 'CONFLITO_AGENDA');
  assert.equal(avaliarVenda({ ...venda, importada: true }), 'NAO_ELEGIVEL');
  assert.equal(avaliarVenda({ ...venda, dataPassada: true }), 'REVISAO_HUMANA');
  assert.equal(avaliarVenda({ ...venda, totalObrigacoes: 2 }), 'NAO_ELEGIVEL');
  assert.equal(avaliarVenda({ ...venda, cancelada: true }), 'NAO_ELEGIVEL');
  assert.equal(avaliarVenda({ ...venda, bilateral: false }), 'AGUARDANDO_ASSINATURAS');
  assert.equal(avaliarVenda({ ...venda, contratoValido: false }), 'NAO_ELEGIVEL');
  const posicao = venda.posicao!;
  posicao.motivos.push('VALOR');
  assert.equal(avaliarVenda(venda), 'NAO_ELEGIVEL');
  posicao.motivos.length = 0;
  posicao.estornos.push({ status: 'SOLICITADO' });
  assert.equal(avaliarVenda(venda), 'NAO_ELEGIVEL');
});

test('estorno total altera o financeiro sem retirar a confirmação do histórico', () => {
  const venda = fatos({ estornado: 30n });
  assert.equal(avaliarVenda({ ...venda, status: 'CONFIRMADO' }), 'CONFIRMADA');
  assert.equal(classificarFinanceiroVenda(venda.posicao!), 'ESTORNADO');
});

test('assinatura OTP e papel verificam depois da promoção da vigência, fora da opção de criar plano', () => {
  for (const [arquivo, marco] of [
    ['contrato-publico.service.ts', 'await concluirFluxoCliente('],
    ['assinatura-papel-cliente.service.ts', 'await promoverVigencia('],
  ]) {
    const fonte = readFileSync('lib/contratos/services/' + arquivo, 'utf8');
    const chamada = fonte.indexOf('await verificarVendaDoGatilho(');
    assert.ok(chamada > fonte.indexOf(marco));
    assert.match(fonte.slice(fonte.lastIndexOf('if (', chamada - 16), chamada), /planoFinanceiroAutomaticoLigado|if \(empresa\)/);
    assert.match(fonte.slice(fonte.indexOf('planoFinanceiroAutomaticoLigado())'), chamada), /await criarPlanoFinanceiroAutomatico[\s\S]*?\n\s*\}/);
  }
});

test('a data passada exige confirmação humana explícita e 100% da obrigação liquidada', () => {
  const venda = { ...fatos(), dataPassada: true };
  assert.equal(avaliarVenda(venda, true), 'REVISAO_HUMANA', 'sinal recebido com parcelas ainda abertas');
  venda.posicao!.posicao = posicaoEconomica(100n, 0n, 100n, 0n, 0n, 0n);
  assert.equal(avaliarVenda(venda), 'REVISAO_HUMANA', 'pagamento integral não autoriza o automático');
  assert.equal(avaliarVenda(venda, true), 'A_CONFERIR');
  assert.equal(avaliarVenda({ ...venda, reserva: 'CONFLITO' }, true), 'CONFLITO_AGENDA');
  assert.equal(avaliarVenda({ ...venda, bilateral: false }, true), 'AGUARDANDO_ASSINATURAS');
});
