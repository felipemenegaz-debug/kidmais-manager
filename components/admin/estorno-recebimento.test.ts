import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as apresentacao from './financeiro-apresentacao.ts';
import * as projecao from '../../lib/pagamentos/services/projecao-tratamento.ts';
import * as prazoQuitacao from '../../lib/pagamentos/services/prazo-quitacao.ts';
import * as contratoTela from './contrato-tela.ts';
import type { PedidoEstorno } from './EstornoRecebimento.tsx';

/** Estorno em um clique com confirmação: nada a digitar no caso comum. */
const limpo = (n: unknown) => texto(n).replace(/\s/g, ' ');
const origem = (id: string, centavos: string, meio = 'PIX') => ({ id, recebimento_id: `r-${id}`, parcela_id: `p-${id}`, disponivel_centavos: centavos, recebido_em: '2026-12-22 12:12:00+00', meio_pagamento: meio });
const lerValor = (v: string) => { const m = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(v.trim()); if (!m) throw Error('Informe reais com até duas casas decimais, sem separador de milhar.'); return (BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'))).toString(); };
const botoes = (n: unknown) => elementos(n).filter(e => e.type === 'button').map(limpo);

function montar(origens: unknown[], respostas: boolean[] = [], cobrancaUnica = false) {
  const pedidos: PedidoEstorno[] = []; let fechou = 0;
  const tela = carregarComponente('components/admin/EstornoRecebimento.tsx', { './financeiro-apresentacao': apresentacao, './financeiro.module.css': cssFalso });
  const render = () => tela.render('default', { origens, ocupado: false, cobrancaUnica, vencimentoInicial: '2027-01-21', lerValor, avisoVencimento: () => null, aoFechar: () => { fechou++; }, aoEstornar: async (p: PedidoEstorno) => { pedidos.push(p); return respostas.shift() ?? false; } });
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
  for (const ruim of ['7200,01', '0', 'abc', '1.000,00', '7.200']) { m.escrever(0, ruim); await m.clicar('Estornar'); assert.equal(m.pedidos.length, 0, ruim); assert.ok(elementos(m.render()).some(e => e.props.role === 'alert'), ruim); }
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
test('mudar o valor depois da recusa volta ao estorno simples, sem vencimento', async () => {
  const m = montar([origem('a', '15000')], [true]);
  await m.clicar('Estornar R$ 150,00'); m.escrever(1, '50');
  assert.equal(elementos(m.render()).some(e => e.props.type === 'date'), false);
  await m.clicar('Estornar R$ 50,00');
  assert.deepEqual(m.pedidos.map(p => [p.valorCentavos, p.vencimento]), [['15000', undefined], ['5000', undefined]]);
});
test('Pix à vista: diz que o saldo fica numa cobrança só', async () => {
  const m = montar([origem('a', '4000')], [true], true); await m.clicar('Estornar R$ 40,00');
  assert.match(limpo(m.render()), /numa cobrança só.*Vencimento da cobrança única/);
});
test('data em Brasília na tela e na descrição; recebimento dividido em parcelas é identificado', async () => {
  const noite = { ...origem('a', '4000'), recebido_em: '2026-12-23 01:30:00+00' };
  const m = montar([noite]); await m.clicar('Estornar R$ 40,00');
  assert.equal(m.pedidos[0].motivo, 'Estorno do recebimento de 22/12/2026');
  const partes = ['a', 'b'].map(i => ({ ...origem(i, '4000'), recebimento_id: 'r', valor_bruto: '80.00' }));
  assert.equal(limpo(montar(partes).render()).match(/parte de um recebimento de R\$ 80,00/g)?.length, 2);
});
test('sem recebimento disponível: explica e não oferece estorno', () => {
  assert.deepEqual(botoes(montar([origem('a', '0')]).render()), ['Fechar']);
});

function Filho() { return null; }
function financeiro(cronograma: boolean, respostas: Array<{ ok: boolean; codigo?: string; erro?: string }>, { forma = 'PIX_PARCELADO', parcelas = 1, chavesGuardadas = undefined as { current: Map<string, string> } | undefined } = {}) {
  const rede = { cai: false }, falhas: unknown[][] = [];
  const base = { numero_versao: 1, id: 'v1', snapshot: { evento: { data: '2027-02-20' }, comercial: { valorFinalContrato: 1000, condicaoPagamento: { forma } } } };
  const painel = { valorVigente: '100000', motivos: [], posicao: { obrigacao: '100000', recebido: '40000', estornado: '0', devolvido: '0', liquido: '40000', saldo: '60000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '60000', acertoAdministrativoPendente: false }, futuro: Array.from({ length: parcelas }, (_, i) => ({ parcelaId: `p${i + 2}`, numero: i + 2, valorCentavos: String(60000 / parcelas), vencimento: '2027-01-10' })), pagamento: { id: 'pg', status: 'PARCIAL', valor_total_contratado: '1000.00' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), devolucoes: [], pendencias: [], origens: [origem('a', '40000')], provas: [], timeline: [], cronograma: cronograma ? { id: 'cr' } : null };
  const enviados: Array<{ url: string; corpo: Record<string, unknown> }> = [];
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    './EstornoRecebimento': { default: Filho }, './financeiro.module.css': cssFalso, './financeiro-apresentacao': apresentacao,
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao, '@/lib/pagamentos/services/projecao-tratamento': projecao,
    '@/lib/http/admin-fetch': { adminFetch: async (url: string, init?: RequestInit) => { if (init?.method !== 'POST' && rede.cai) throw Error('rede'); if (init?.method !== 'POST') return Response.json({ ok: true, data: { painel, papel: 'X' } }); enviados.push({ url, corpo: JSON.parse(String(init.body)) }); return Response.json(respostas.shift() ?? { ok: true, data: {} }); } },
  });
  const onFalha = (...a: unknown[]) => { falhas.push(a); };
  const render = () => tela.render('default', { contratoId: 'c1', onFalha, chavesGuardadas });
  const abrir = async () => { render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique(); (achar(render(), 'button', 'Estornar recebimento').props.onClick as () => void)(); return elementos(render()).find(e => e.type === Filho)!.props.aoEstornar as (p: PedidoEstorno) => Promise<boolean>; };
  return { render, abrir, enviados, rede, falhas };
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
test('envio: gravou e a releitura caiu: a aba recebe a falha com o aviso de que gravou', async () => {
  const f = financeiro(false, []); const enviar = await f.abrir(); f.rede.cai = true;
  assert.equal(await enviar(pedido()), false);
  assert.deepEqual(f.falhas, [[0, undefined, 'Estorno confirmado.']]);
  assert.match(limpo(f.render()), /Estorno confirmado\. Não foi possível atualizar os valores/);
  // Atualizou e fez outro parcial igual: é um estorno novo, com chave nova.
  f.rede.cai = false; (achar(f.render(), 'button', 'Atualizar posição').props.onClick as () => void)(); for (let n = 0; n < 6; n++) await tique();
  await enviar(pedido()); assert.notEqual(f.enviados[0].corpo.chaveIdempotencia, f.enviados[1].corpo.chaveIdempotencia);
});
test('aba Pagamentos: releitura recusada (409) ou caída depois de gravar tira os valores e avisa até ler de novo', async () => {
  const boa = () => Response.json({ ok: true, data: { painel: { valorVigente: '100000', posicao: { obrigacao: '100000', liquido: '40000', saldo: '60000', credito: '0', reservado: '0' }, cobranca: { encerrada: false, saldoACobrar: '60000' }, futuro: [] } } });
  const respostas: Array<Response | null> = [boa()];
  const tela = carregarComponente('components/admin/PagamentosResumo.tsx', { '@/lib/http/admin-fetch': { adminFetch: async () => { const r = respostas.shift(); if (!r) throw Error('rede'); return r; } },
    '@/lib/pagamentos/futuro-ordem': { proximaParcelaEmAberto: () => undefined }, './FinanceiroContrato': { default: Filho }, './contrato-tela': contratoTela, './contratos-ux.module.css': cssFalso });
  const render = () => tela.render('default', { contratoId: 'c1', temVigente: true });
  const ler = async () => { render(); tela.efeitos(); for (let n = 0; n < 6; n++) await tique(); return render(); };
  const painel = elementos(await ler()).find(e => e.type === Filho)!, chaves = painel.props.chavesGuardadas; assert.ok(chaves);
  const falhar = painel.props.onFalha as (s: number, c?: string, g?: string) => void;
  falhar(409, 'POSICAO_INCONSISTENTE', 'Estorno confirmado.');
  assert.match(limpo(render()), /^Estorno confirmado\. Não repita o movimento/); assert.doesNotMatch(limpo(render()), /R\$/);
  falhar(0, undefined, 'Estorno confirmado.');
  (achar(render(), 'button', 'Tentar de novo').props.onClick as () => void)();
  assert.match(limpo(render()), /^Estorno confirmado\..*Carregando pagamentos/, 'o aviso fica enquanto a leitura não responde');
  assert.match(limpo(await ler()), /^Estorno confirmado\./, 'nova falha mantém o aviso');
  (achar(render(), 'button', 'Tentar de novo').props.onClick as () => void)(); respostas.push(boa()); const lido = await ler();
  assert.doesNotMatch(limpo(lido), /Estorno confirmado/); assert.match(limpo(lido), /A cobrar/);
  assert.equal(elementos(lido).find(e => e.type === Filho)!.props.chavesGuardadas, chaves, 'as chaves sobrevivem à saída do painel');
});
async function receber(f: ReturnType<typeof financeiro>) {
    (achar(f.render(), 'button', 'Registrar recebimento').props.onClick as () => void)();
    const campo = (tipo: string, i = 0) => elementos(elementos(f.render()).filter(e => e.type === 'fieldset').at(-1)).filter(e => e.type === tipo)[i];
    const por = (e: ReturnType<typeof campo>, value: string) => (e.props.onChange as (x: object) => void)({ target: { value } });
    por(campo('select'), 'p2'); por(campo('input'), '100'); por(campo('textarea'), 'x'); por(campo('input', 1), '2026-12-22T10:00');
    (achar(f.render(), 'button', 'Confirmar movimento financeiro').props.onClick as () => void)(); for (let i = 0; i < 6; i++) await tique();
}
test('recebimento: dois envios idênticos continuam com a mesma chave', async () => {
  const f = financeiro(false, []); await f.abrir(); await receber(f); await receber(f);
  assert.equal(f.enviados.length, 2); assert.equal(f.enviados[0].corpo.chaveIdempotencia, f.enviados[1].corpo.chaveIdempotencia);
});
test('recebimento gravado com releitura caída: o painel remontado reenvia o idêntico com a chave original', async () => {
  const chavesGuardadas = { current: new Map<string, string>() };
  const antes = financeiro(false, [], { chavesGuardadas }); await antes.abrir(); antes.rede.cai = true; await receber(antes);
  assert.deepEqual(antes.falhas, [[0, undefined, 'Recebimento confirmado.']]);
  const depois = financeiro(false, [], { chavesGuardadas }); await depois.abrir(); await receber(depois);
  assert.ok(antes.enviados[0].corpo.chaveIdempotencia); assert.equal(depois.enviados[0].corpo.chaveIdempotencia, antes.enviados[0].corpo.chaveIdempotencia);
});
test('envio: Pix à vista usa a data confirmada na cobrança única', async () => {
  const f = financeiro(true, [{ ok: false, codigo: 'ESTORNO_EXIGE_REPROGRAMACAO' }], { forma: 'PIX_AVISTA' }); const enviar = await f.abrir();
  assert.equal(elementos(f.render()).find(e => e.type === Filho)!.props.vencimentoInicial, '2027-01-10', 'começa na data da cobrança atual');
  await enviar(pedido()); await enviar(pedido('2027-01-08'));
  assert.deepEqual((f.enviados[1].corpo.reprogramacao as { parcelas: unknown }).parcelas, [{ valorCentavos: '100000', vencimento: '2027-01-08' }]);
});
test('envio: com 60 parcelas em aberto, explica em vez de pedir data', async () => {
  const f = financeiro(true, [{ ok: false, codigo: 'ESTORNO_EXIGE_REPROGRAMACAO' }], { parcelas: 60 });
  assert.equal(await (await f.abrir())(pedido()), false);
  assert.match(limpo(f.render()), /Nada foi estornado\. Este contrato já tem 60 parcelas/);
});
test('envio: quando o servidor exige, preserva as parcelas atuais e cria só a do valor estornado', async () => {
  const f = financeiro(true, [{ ok: false, codigo: 'ESTORNO_EXIGE_REPROGRAMACAO', erro: 'x' }]);
  const enviar = await f.abrir();
  assert.equal(await enviar(pedido()), true);
  assert.equal(elementos(f.render()).some(e => e.props.role === 'alert'), false, 'pedir a data não é erro');
  assert.equal(await enviar(pedido('2027-01-21')), false);
  assert.deepEqual(f.enviados[1].corpo.reprogramacao, { posicaoHash: 'a'.repeat(64), modo: 'MANTER_E_COMPLEMENTAR', parcelas: [{ parcelaId: 'p2', valorCentavos: '60000', vencimento: '2027-01-10' }, { valorCentavos: '40000', vencimento: '2027-01-21' }], credito: 'NAO_SE_APLICA', decisaoContratante: 'NAO_SE_APLICA', justificativa: 'm' });
});
