// Testes SEM REDE do roteiro do sandbox do Asaas: o fetch é sempre o simulador (lib/pagamentos/pix/provedor/falso.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarSimuladorAsaas } from '../lib/pagamentos/pix/provedor/falso.ts';
import type { FetchPix } from '../lib/pagamentos/pix/provedor/asaas.ts';
import { classeDocumento, executarRoteiro, gerarCpfFicticio, LIMITE_CHAMADAS, type Item } from './pix-asaas-sandbox-roteiro.ts';

const CHAVE = '$aact_hmlg_000000000000chave-de-teste-do-roteiro';
const AGORA = () => new Date('2027-01-10T15:00:00Z');

type Chamada = { metodo: string; url: string };
/** Simulador com registro das chamadas, do documento enviado e do copia-e-cola devolvido; `trocar` altera respostas. */
function montar(trocar?: (metodo: string, u: URL, r: Response) => Promise<Response>) {
  const sim = criarSimuladorAsaas({ hoje: () => '2027-01-10', validadeQrDias: 1 });
  const chamadas: Chamada[] = [];
  const vistos = { documentos: [] as string[], copiaECola: [] as string[] };
  const fetch: FetchPix = async (url, init) => {
    const metodo = String(init.method ?? 'GET');
    chamadas.push({ metodo, url });
    if (metodo === 'POST' && init.body) {
      const corpo = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (typeof corpo.cpfCnpj === 'string') vistos.documentos.push(corpo.cpfCnpj);
    }
    const u = new URL(url);
    const docBusca = u.searchParams.get('cpfCnpj');
    if (docBusca) vistos.documentos.push(docBusca);
    let r = await sim.fetch(url, init);
    if (u.pathname.endsWith('/pixQrCode')) {
      const corpo = await r.clone().json() as { payload?: string };
      if (corpo.payload) vistos.copiaECola.push(corpo.payload);
    }
    if (trocar) r = await trocar(metodo, u, r);
    return r;
  };
  return { sim, fetch, chamadas, vistos };
}
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const itemN = (itens: readonly Item[] | undefined, n: number) => {
  const i = itens?.find((x) => x.n === n);
  assert.ok(i, 'item ' + n);
  return i;
};

async function rodar(argv: string[], fetch: FetchPix, env: Record<string, string | undefined> = { ASAAS_SANDBOX_API_KEY: CHAVE }) {
  const dir = mkdtempSync(join(tmpdir(), 'roteiro-sandbox-'));
  const linhas: string[] = [];
  try {
    const r = await executarRoteiro({ env, argv, fetch, agora: AGORA, dirRelatorio: dir, escrever: (l) => linhas.push(l) });
    const texto = r.caminhoRelatorio ? readFileSync(r.caminhoRelatorio, 'utf8') : '';
    return { ...r, linhas, texto };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('sem a variável: sai com código 2 e nenhuma chamada', async () => {
  const m = montar();
  for (const env of [{}, { ASAAS_SANDBOX_API_KEY: '' }]) {
    const r = await rodar([], m.fetch, env);
    assert.equal(r.codigo, 2);
    assert.match(r.linhas.join('\n'), /ASAAS_SANDBOX_API_KEY/);
  }
  assert.equal(m.chamadas.length, 0);
});

test('chave de produção ou fora do formato do sandbox: recusa sem chamada e sem mostrar a chave', async () => {
  const m = montar();
  for (const chave of ['$aact_prod_000000000000chave-de-producao', 'aact_hmlg_semcifrao', '_hmlg_000', '$aact_hmlg_ com espaço', '$aact_hmlg_' + 'x'.repeat(300), 'qualquer']) {
    const r = await rodar(['--confirmo-sandbox'], m.fetch, { ASAAS_SANDBOX_API_KEY: chave });
    assert.equal(r.codigo, 2, chave.slice(0, 12));
    assert.equal(r.linhas.join('\n').includes(chave), false, 'a chave nunca é impressa');
    if (chave.startsWith('$aact_prod_')) assert.match(r.linhas.join('\n'), /PRODUÇÃO recusada/);
  }
  assert.equal(m.chamadas.length, 0);
});

test('argumentos: desconhecido, id inválido e --cobranca com --confirmo-sandbox saem com 2 sem chamada', async () => {
  const m = montar();
  for (const argv of [['--producao'], ['--cobranca', 'cus_123'], ['--cobranca', 'pay_1;x'], ['--cobranca', 'pay_1', '--confirmo-sandbox'], ['--cobranca']])
    assert.equal((await rodar(argv, m.fetch)).codigo, 2, argv.join(' '));
  assert.equal(m.chamadas.length, 0);
});

test('sem --confirmo-sandbox: só GET no host do sandbox, zero POST, e diz o que ficou de fora', async () => {
  const m = montar();
  const r = await rodar([], m.fetch);
  assert.equal(r.codigo, 0);
  assert.ok(m.chamadas.length > 0);
  assert.deepEqual([...new Set(m.chamadas.map((c) => c.metodo))], ['GET']);
  assert.ok(m.chamadas.every((c) => c.url.startsWith('https://api-sandbox.asaas.com/v3/')));
  assert.equal(r.relatorio?.posts, 0);
  assert.match(r.linhas.join('\n'), /ficaram de fora/);
  assert.equal(itemN(r.relatorio?.itens, 1).resultado, 'NÃO VISTO');
  assert.equal(itemN(r.relatorio?.itens, 10).resultado, 'CONFERE');
  assert.equal(itemN(r.relatorio?.itens, 11).resultado, 'CONFERE');
  assert.equal(itemN(r.relatorio?.itens, 4).resultado, 'CONFERE');
  assert.equal(r.texto.includes(CHAVE), false);
  for (const d of m.vistos.documentos) assert.equal(r.texto.includes(d), false, 'documento pesquisado fora do relatório');
});

test('com --confirmo-sandbox no simulador: tudo confere, até 25 chamadas, e o relatório não leva chave, documento, nome nem copia-e-cola', async () => {
  const m = montar();
  const r = await rodar(['--confirmo-sandbox'], m.fetch);
  assert.equal(r.codigo, 0);
  assert.ok(m.chamadas.length <= LIMITE_CHAMADAS);
  assert.equal(m.chamadas.filter((c) => c.metodo === 'POST').length, 2, 'um cliente e uma cobrança');
  const veredito = Object.fromEntries((r.relatorio?.itens ?? []).map((i) => [i.n, i.resultado]));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) assert.equal(veredito[n], 'CONFERE', `item ${n}: ${itemN(r.relatorio?.itens, n).visto}`);
  assert.equal(veredito[12], 'NÃO VISTO');
  assert.match(r.relatorio?.criado?.cobranca ?? '', /^pay_/);
  assert.ok(m.vistos.documentos.length > 0 && m.vistos.copiaECola.length === 1);
  const tudo = r.texto + '\n' + r.linhas.join('\n');
  assert.equal(tudo.includes(CHAVE), false, 'chave');
  assert.equal(tudo.includes('aact_hmlg_000'), false, 'pedaço da chave');
  for (const d of m.vistos.documentos) assert.equal(tudo.includes(d), false, 'documento');
  assert.equal(tudo.includes(m.vistos.copiaECola[0]), false, 'copia-e-cola inteiro');
  assert.equal(tudo.includes('pix.invalid/'), false, 'URL de localização inteira');
  assert.equal(r.texto.includes('Teste iA.Fest Sandbox'), false, 'nome do cliente fora do relatório');
  assert.equal(/access_token|user-agent/i.test(r.texto), false, 'cabeçalhos do pedido nunca são gravados');
  assert.match(r.linhas.join('\n'), /--cobranca pay_/);
});

test('201 na criação: o item 1 marca DIVERGE (e nada segue sem o cliente)', async () => {
  const m = montar(async (metodo, _u, r) => (metodo === 'POST' ? new Response(await r.text(), { status: 201, headers: { 'content-type': 'application/json' } }) : r));
  const r = await rodar(['--confirmo-sandbox'], m.fetch);
  const i1 = itemN(r.relatorio?.itens, 1);
  assert.equal(i1.resultado, 'DIVERGE');
  assert.match(i1.visto, /201/);
  assert.ok(r.relatorio?.adaptador.some((a) => a.passo === 'garantirCliente 1' && a.resultado === 'INCERTO'));
  assert.equal(r.relatorio?.criado?.cobranca, undefined);
});

test('cpfCnpj mascarado na resposta de clientes: o item 7 marca DIVERGE', async () => {
  const mascarar = async (_m: string, u: URL, r: Response) => {
    if (!u.pathname.startsWith('/v3/customers')) return r;
    const corpo = await r.json() as Record<string, unknown> & { data?: Array<Record<string, unknown>> };
    const tirar = (c: Record<string, unknown>) => ('cpfCnpj' in c ? { ...c, cpfCnpj: '***.456.789-**' } : c);
    return json(r.status, Array.isArray(corpo.data) ? { ...corpo, data: corpo.data.map(tirar) } : tirar(corpo));
  };
  const m = montar(mascarar);
  const r = await rodar(['--confirmo-sandbox'], m.fetch);
  const i7 = itemN(r.relatorio?.itens, 7);
  assert.equal(i7.resultado, 'DIVERGE');
  assert.match(i7.visto, /MASCARADO/);
});

test('--cobranca: cobrança pendente = item 12 NÃO VISTO; paga no simulador = CONFERE com a decisão real PRONTO; só GET', async () => {
  const m = montar();
  const criou = await rodar(['--confirmo-sandbox'], m.fetch);
  const id = criou.relatorio?.criado?.cobranca ?? '';
  assert.match(id, /^pay_/);
  const antes = m.chamadas.length;
  const pendente = await rodar(['--cobranca', id], m.fetch);
  assert.equal(itemN(pendente.relatorio?.itens, 12).resultado, 'NÃO VISTO');
  m.sim.pagar(CHAVE, id);
  const paga = await rodar(['--cobranca', id], m.fetch);
  const i12 = itemN(paga.relatorio?.itens, 12);
  assert.equal(i12.resultado, 'CONFERE', i12.visto);
  assert.deepEqual(paga.relatorio?.decisao && 'acao' in paga.relatorio.decisao ? paga.relatorio.decisao.acao : null, 'PRONTO');
  assert.equal(itemN(paga.relatorio?.itens, 6).resultado, 'CONFERE');
  assert.ok(m.chamadas.slice(antes).every((c) => c.metodo === 'GET'), 'modo --cobranca só lê');
  assert.equal(paga.texto.includes(CHAVE), false);
});

test('--cobranca: busca que lê a cobrança diferente do GET = item 12 DIVERGE e a decisão real não dá PRONTO', async () => {
  const m = montar(async (metodo, u, r) => {
    if (metodo !== 'GET' || u.pathname !== '/v3/payments' || !u.searchParams.has('externalReference')) return r;
    const corpo = await r.json() as { data: Array<Record<string, unknown>> };
    return json(200, { ...corpo, data: corpo.data.map((p) => ({ ...p, invoiceNumber: '999' })) });
  });
  const criou = await rodar(['--confirmo-sandbox'], m.fetch);
  const id = criou.relatorio?.criado?.cobranca ?? '';
  m.sim.pagar(CHAVE, id);
  const paga = await rodar(['--cobranca', id], m.fetch);
  assert.equal(itemN(paga.relatorio?.itens, 12).resultado, 'DIVERGE');
  assert.equal(itemN(paga.relatorio?.itens, 6).resultado, 'DIVERGE');
  const d = paga.relatorio?.decisao;
  assert.notEqual(d && 'acao' in d ? d.acao : null, 'PRONTO');
});

test('sem chave Pix ativa: explica em uma linha e não cria nada', async () => {
  const m = montar();
  m.sim.semChavePix(CHAVE);
  const r = await rodar(['--confirmo-sandbox'], m.fetch);
  assert.equal(m.chamadas.filter((c) => c.metodo === 'POST').length, 0);
  assert.match(r.linhas.join('\n'), /crie uma chave Pix aleatória/);
  assert.equal(itemN(r.relatorio?.itens, 11).resultado, 'NÃO VISTO');
});

test('host e limite: o roteiro nunca passa de 25 chamadas', async () => {
  // Listas sem fim (hasMore sempre true) forçam o adaptador a paginar ao máximo e esbarram no teto do roteiro.
  const m = montar(async (metodo, u, r) => {
    if (metodo !== 'GET') return r;
    const offset = Number(u.searchParams.get('offset') ?? 0);
    const limit = Number(u.searchParams.get('limit') ?? 100);
    return json(200, { object: 'list', hasMore: true, totalCount: 100_000, offset, limit, data: Array.from({ length: limit }, (_, i) => ({ id: `w${offset + i}` })) });
  });
  const r = await rodar([], m.fetch);
  assert.equal(m.chamadas.length, LIMITE_CHAMADAS, 'chegou ao teto e parou nele');
  assert.equal(r.relatorio?.chamadas, LIMITE_CHAMADAS);
  assert.ok(r.relatorio?.adaptador.some((a) => a.resultado === 'INCERTO'), 'a chamada barrada pelo teto vira INCERTO no adaptador');
  assert.equal(r.codigo, 0);
});

test('CPF fictício: dígitos verificadores válidos, nunca todos iguais; classificação do documento', () => {
  const valido = (c: string) => {
    const d = [...c].map(Number);
    const dv = (n: number) => { const s = d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0) % 11; return s < 2 ? 0 : 11 - s; };
    return d.length === 11 && dv(9) === d[9] && dv(10) === d[10] && new Set(d).size > 1;
  };
  for (let i = 0; i < 200; i += 1) assert.ok(valido(gerarCpfFicticio()));
  let k = 0;
  const repetidos = [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
  assert.ok(valido(gerarCpfFicticio(() => repetidos[k++ % repetidos.length])));
  assert.equal(classeDocumento('12345678909'), 'DIGITOS');
  assert.equal(classeDocumento('123.456.789-09'), 'PONTUADO');
  assert.equal(classeDocumento('***.456.789-**'), 'MASCARADO');
  assert.equal(classeDocumento(undefined), 'AUSENTE');
});
