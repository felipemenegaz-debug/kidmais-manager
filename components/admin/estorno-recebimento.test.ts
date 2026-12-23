import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as apresentacao from './financeiro-apresentacao.ts';
import * as projecao from '../../lib/pagamentos/services/projecao-tratamento.ts';
import * as prazoQuitacao from '../../lib/pagamentos/services/prazo-quitacao.ts';
import type { PedidoEstorno } from './EstornoRecebimento.tsx';

/** Estorno em um clique com confirmação: nada a digitar no caso comum. */
const limpo = (n: unknown) => texto(n).replace(/\s/g, ' ');
const origem = (id: string, centavos: string, meio = 'PIX') => ({ id, recebimento_id: `r-${id}`, parcela_id: `p-${id}`, disponivel_centavos: centavos, recebido_em: '2026-12-22 12:12:00+00', meio_pagamento: meio });
const lerValor = (v: string) => { const m = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(v.trim()); if (!m) throw Error('Informe reais com até duas casas decimais, sem separador de milhar.'); return (BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'))).toString(); };
const botoes = (n: unknown) => elementos(n).filter(e => e.type === 'button').map(limpo);

function montar(origens: unknown[], respostas: boolean[] = []) {
  const pedidos: PedidoEstorno[] = []; let fechou = 0;
  const tela = carregarComponente('components/admin/EstornoRecebimento.tsx', { './financeiro-apresentacao': apresentacao, './financeiro.module.css': cssFalso });
  const render = () => tela.render('default', { origens, ocupado: false, vencimentoInicial: '2027-01-21', lerValor, avisoVencimento: () => null, aoFechar: () => { fechou++; }, aoEstornar: async (p: PedidoEstorno) => { pedidos.push(p); return respostas.shift() ?? false; } });
  const clicar = async (rotulo: string) => { const b = elementos(render()).find(e => e.type === 'button' && limpo(e) === rotulo); assert.ok(b, `botão ${rotulo}`); (b.props.onClick as () => void)(); await tique(); };
  const escrever = (indice: number, value: string) => (elementos(render()).filter(e => e.type === 'input')[indice].props.onChange as (e: object) => void)({ target: { value } });
  return { render, clicar, escrever, pedidos, fechou: () => fechou };
}

test('um recebimento: confirma o valor inteiro sem digitar nada, com descrição pronta', async () => {
  const m = montar([origem('a', '720000'), origem('zerada', '0')]);
  assert.match(limpo(m.render()), /Estornar R\$ 7\.200,00\?Recebido em 22\/12\/2026 por Pix\./);
  await m.clicar('Estornar R$ 7.200,00');
  assert.deepEqual(m.pedidos.map(p => ({ ...p, origem: p.origem.id })), [{ origem: 'a', valorCentavos: '720000', motivo: 'Estorno do recebimento de 22/12/2026' }]);
  await m.clicar('Voltar'); assert.equal(m.fechou(), 1);
});
test('vários recebimentos: escolher não estorna; só a confirmação estorna', async () => {
  const m = montar([origem('a', '68600'), origem('b', '100000', 'DINHEIRO')]);
  await m.clicar('Estornar R$ 1.000,00');
  assert.equal(m.pedidos.length, 0);
  assert.match(limpo(m.render()), /22\/12\/2026 em dinheiro/);
  await m.clicar('Voltar'); assert.equal(m.fechou(), 0); assert.deepEqual(botoes(m.render()), ['Estornar R$ 686,00', 'Estornar R$ 1.000,00', 'Fechar']);
  await m.clicar('Estornar R$ 686,00'); await m.clicar('Estornar R$ 686,00');
  assert.deepEqual(m.pedidos.map(p => p.origem.id), ['a']);
});
test('valor parcial: o botão mostra a parte; acima do disponível, zero ou ilegível não envia', async () => {
  const m = montar([origem('a', '720000')]);
  for (const ruim of ['7200,01', '0', 'abc', '1.000,00']) { m.escrever(0, ruim); await m.clicar('Estornar'); assert.equal(m.pedidos.length, 0, ruim); assert.ok(elementos(m.render()).some(e => e.props.role === 'alert'), ruim); }
  m.escrever(0, '200,50'); m.escrever(1, ' Combinado com a família '); await m.clicar('Estornar R$ 200,50');
  assert.deepEqual(m.pedidos.map(p => [p.valorCentavos, p.motivo]), [['20050', 'Combinado com a família']]);
});
test('vencimento só aparece quando o servidor pede, e vai na segunda confirmação', async () => {
  const m = montar([origem('a', '4000')], [true]);
  const data = () => elementos(m.render()).find(e => e.props.type === 'date');
  assert.equal(data(), undefined); await m.clicar('Estornar R$ 40,00');
  assert.equal(data()!.props.value, '2027-01-21'); assert.match(limpo(m.render()), /Nada foi registrado ainda/);
  await m.clicar('Estornar R$ 40,00');
  assert.deepEqual(m.pedidos.map(p => p.vencimento), [undefined, '2027-01-21']);
});
test('sem recebimento disponível: explica e não oferece estorno', () => {
  assert.deepEqual(botoes(montar([origem('a', '0')]).render()), ['Fechar']);
});

function Filho() { return null; }
function financeiro(cronograma: boolean, respostas: Array<{ ok: boolean; codigo?: string; erro?: string }>) {
  const base = { numero_versao: 1, id: 'v1', snapshot: { evento: { data: '2027-02-20' }, comercial: { valorFinalContrato: 1000, condicaoPagamento: { forma: 'PIX_PARCELADO' } } } };
  const painel = { valorVigente: '100000', motivos: [], posicao: { obrigacao: '100000', recebido: '40000', estornado: '0', devolvido: '0', liquido: '40000', saldo: '60000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '60000', acertoAdministrativoPendente: false }, futuro: [{ parcelaId: 'p2', numero: 2, valorCentavos: '60000', vencimento: '2027-01-10' }], pagamento: { id: 'pg', status: 'PARCIAL', valor_total_contratado: '1000.00' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), devolucoes: [], pendencias: [], origens: [origem('a', '40000')], provas: [], timeline: [], cronograma: cronograma ? { id: 'cr' } : null };
  const enviados: Array<{ url: string; corpo: Record<string, unknown> }> = [];
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    './EstornoRecebimento': { default: Filho }, './financeiro.module.css': cssFalso, './financeiro-apresentacao': apresentacao,
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao, '@/lib/pagamentos/services/projecao-tratamento': projecao,
    '@/lib/http/admin-fetch': { adminFetch: async (url: string, init?: RequestInit) => { if (init?.method !== 'POST') return Response.json({ ok: true, data: { painel, papel: 'X' } }); enviados.push({ url, corpo: JSON.parse(String(init.body)) }); return Response.json(respostas.shift() ?? { ok: true, data: {} }); } },
  });
  const render = () => tela.render('default', { contratoId: 'c1' });
  const abrir = async () => { render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique(); (achar(render(), 'button', 'Estornar recebimento').props.onClick as () => void)(); return elementos(render()).find(e => e.type === Filho)!.props.aoEstornar as (p: PedidoEstorno) => Promise<boolean>; };
  return { render, abrir, enviados };
}
const pedido = (vencimento?: string): PedidoEstorno => ({ origem: origem('a', '40000'), valorCentavos: '40000', motivo: 'm', ...(vencimento ? { vencimento } : {}) });

test('envio: estorno simples grava sem reprogramação; repetir depois de concluído usa chave nova', async () => {
  const f = financeiro(false, []);
  assert.equal(await (await f.abrir())(pedido()), false);
  assert.match(limpo(f.render()), /Estorno confirmado\./);
  await (await f.abrir())(pedido());
  const [a, b] = f.enviados;
  assert.equal(a.url, '/api/admin/pagamentos/pg/estornos');
  const { chaveIdempotencia: c1, ...corpo } = a.corpo;
  assert.deepEqual(corpo, { recebimentoId: 'r-a', parcelaId: 'p-a', valor: 400, motivo: 'm' });
  assert.notEqual(c1, b.corpo.chaveIdempotencia);
});
test('envio: falha mantém a mesma chave na repetição e mostra o erro', async () => {
  const f = financeiro(false, [{ ok: false, codigo: 'X', erro: 'Recusado.' }]);
  const enviar = await f.abrir();
  assert.equal(await enviar(pedido()), false); assert.match(limpo(f.render()), /Recusado\./);
  await enviar(pedido());
  assert.equal(f.enviados[0].corpo.chaveIdempotencia, f.enviados[1].corpo.chaveIdempotencia);
});
test('envio: quando o servidor exige, preserva as parcelas atuais e cria só a do valor estornado', async () => {
  const f = financeiro(true, [{ ok: false, codigo: 'ESTORNO_EXIGE_REPROGRAMACAO', erro: 'x' }]);
  const enviar = await f.abrir();
  assert.equal(await enviar(pedido()), true);
  assert.equal(elementos(f.render()).some(e => e.props.role === 'alert'), false, 'pedir a data não é erro');
  assert.equal(await enviar(pedido('2027-01-21')), false);
  assert.deepEqual(f.enviados[1].corpo.reprogramacao, { posicaoHash: 'a'.repeat(64), modo: 'MANTER_E_COMPLEMENTAR', parcelas: [{ parcelaId: 'p2', valorCentavos: '60000', vencimento: '2027-01-10' }, { valorCentavos: '40000', vencimento: '2027-01-21' }], credito: 'NAO_SE_APLICA', decisaoContratante: 'NAO_SE_APLICA', justificativa: 'm' });
});
