// Comprovante do sinal (plano r3.1, 145), sem banco: teto do corpo, formulário com três campos, tipo pelos primeiros
// bytes, cabeçalhos do download, rota da família (chave desligada e ordem sessão → corpo) e o que o diff não pode tocar.
import assert from 'node:assert/strict';
import * as cripto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { carregarComponente } from '../../components/admin/teste-componente.ts';

class ErroFalso extends Error {
  code: string;
  httpStatus: number;
  constructor(code: string, mensagem: string, httpStatus: number) { super(mensagem); this.code = code; this.httpStatus = httpStatus; }
}

const comp = carregarComponente('lib/pre-reserva/comprovante.ts', {
  'node:crypto': cripto,
  '../agenda/trava-configuracao.ts': { travarConfiguracaoAgenda: async () => undefined },
  '../comercial/pacotes-admin.ts': { PacoteAdminError: ErroFalso },
  '../saas/provar-tenant.ts': { exigirGestaoNoTenant: () => undefined },
  './acesso-pedido.ts': { exigirSessaoMeuPedido: (s: unknown) => s, travarContatoDaSessao: async () => undefined },
  './meu-pedido.ts': { lerPedidosDoTitular: async () => [] },
}).modulo as typeof import('./comprovante.ts');

const PDF = Buffer.from('%PDF-1.7\n%%EOF\n');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const CHAVE = 'chave-sintetica-0123456789';

function formulario(campos: Array<[string, string | Blob]>) {
  const f = new FormData();
  for (const [nome, valor] of campos) f.append(nome, valor);
  return f;
}
const padrao = (arquivo: Blob = new Blob([PDF])): Array<[string, string | Blob]> =>
  [['arquivo', arquivo], ['aceiteSequencia', '1'], ['chaveIdempotencia', CHAVE]];

async function pedido(corpo: FormData | null, cabecalhos: Record<string, string> = {}) {
  if (!corpo) return new Request('http://teste.local/', { method: 'POST', headers: cabecalhos });
  const base = new Request('http://teste.local/', { method: 'POST', body: corpo });
  const bytes = new Uint8Array(await base.arrayBuffer());
  return new Request('http://teste.local/', {
    method: 'POST', body: bytes,
    headers: { 'content-type': base.headers.get('content-type')!, 'content-length': String(bytes.byteLength), ...cabecalhos },
  });
}

/** Corpo em fluxo, sem Content-Length: o teto vale pela soma lida. */
function emFluxo(total: number, pedaco = 1 << 20) {
  let enviados = 0;
  let cancelado = false;
  const corpo = new ReadableStream<Uint8Array>({
    pull(controle) {
      if (enviados >= total) { controle.close(); return; }
      const n = Math.min(pedaco, total - enviados);
      enviados += n;
      controle.enqueue(new Uint8Array(n));
    },
    cancel() { cancelado = true; },
  });
  const request = new Request('http://teste.local/', { method: 'POST', body: corpo, duplex: 'half' } as RequestInit);
  return { request, foiCancelado: () => cancelado, lidos: () => enviados };
}

test('teto do corpo: Content-Length acima recusa antes de ler; sem ele, a soma em fluxo corta e cancela', async () => {
  const acima = new Request('http://teste.local/', { method: 'POST', body: new Uint8Array(10), headers: { 'content-length': '999999999' } });
  await assert.rejects(comp.lerCorpoComTeto(acima, 100), { code: 'ARQUIVO_GRANDE', httpStatus: 413 });
  const torto = new Request('http://teste.local/', { method: 'POST', body: new Uint8Array(10), headers: { 'content-length': '10abc' } });
  await assert.rejects(comp.lerCorpoComTeto(torto, 100), { code: 'DADOS_INVALIDOS', httpStatus: 400 });
  await assert.rejects(comp.lerCorpoComTeto(new Request('http://teste.local/', { method: 'POST' }), 100), { httpStatus: 400 });

  const grande = emFluxo(comp.TETO_CORPO + 1);
  await assert.rejects(comp.lerCorpoComTeto(grande.request), { code: 'ARQUIVO_GRANDE' });
  assert.ok(grande.lidos() <= comp.TETO_CORPO + (1 << 20), 'não lê o corpo inteiro depois do teto');
  const exato = emFluxo(comp.TETO_CORPO);
  assert.equal((await comp.lerCorpoComTeto(exato.request)).byteLength, comp.TETO_CORPO);
});

test('formulário: exatamente arquivo, aceiteSequencia e chaveIdempotencia; tipo pelos primeiros bytes', async () => {
  for (const [bytes, tipo] of [[PDF, 'application/pdf'], [JPEG, 'image/jpeg'], [PNG, 'image/png']] as const) {
    // O tipo declarado pelo navegador não conta: um PDF com nome .png e type image/png continua PDF.
    const lido = await comp.lerFormularioComprovante(await pedido(formulario(padrao(new Blob([bytes], { type: 'image/png' })))));
    assert.equal(lido.tipo, tipo);
    assert.ok(lido.arquivo.equals(bytes));
    assert.equal(lido.aceiteSequencia, 1);
    assert.equal(lido.chave, CHAVE);
  }
  const recusa = async (campos: Array<[string, string | Blob]>, esperado: object) =>
    assert.rejects(comp.lerFormularioComprovante(await pedido(formulario(campos))), esperado);
  await recusa([...padrao(), ['extra', 'x']], { httpStatus: 400 });
  await recusa([...padrao(), ['arquivo', new Blob([PDF])]], { httpStatus: 400 });
  await recusa(padrao().slice(1), { httpStatus: 400 });
  await recusa([['arquivo', new Blob([PDF])], ['aceiteSequencia', '0'], ['chaveIdempotencia', CHAVE]], { httpStatus: 400 });
  await recusa([['arquivo', new Blob([PDF])], ['aceiteSequencia', '1'], ['chaveIdempotencia', 'curta']], { httpStatus: 400 });
  await recusa([['arquivo', 'texto'], ['aceiteSequencia', '1'], ['chaveIdempotencia', CHAVE]], { httpStatus: 400 });
  await recusa(padrao(new Blob([])), { httpStatus: 400 });
  await recusa(padrao(new Blob(['<html><script>'])), { code: 'TIPO_NAO_ACEITO', httpStatus: 415 });
  await recusa(padrao(new Blob([Buffer.from('GIF89a')])), { httpStatus: 415 });

  // 10 MiB + 1 cabe no envelope (teto do corpo), mas o arquivo passa do teto do arquivo.
  const umAMais = Buffer.concat([PDF, Buffer.alloc(comp.TETO_ARQUIVO + 1 - PDF.byteLength)]);
  await recusa(padrao(new Blob([umAMais])), { code: 'ARQUIVO_GRANDE', httpStatus: 413 });
  const noTeto = Buffer.concat([PDF, Buffer.alloc(comp.TETO_ARQUIVO - PDF.byteLength)]);
  assert.equal((await comp.lerFormularioComprovante(await pedido(formulario(padrao(new Blob([noTeto])))))).arquivo.byteLength,
    comp.TETO_ARQUIVO);

  const json = new Request('http://teste.local/', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  await assert.rejects(comp.lerFormularioComprovante(json), { httpStatus: 400 });
  const quebrado = new Request('http://teste.local/', {
    method: 'POST', body: 'lixo', headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
  });
  await assert.rejects(comp.lerFormularioComprovante(quebrado), { httpStatus: 400 });
});

test('download sempre como anexo, sem cache e sem execução', () => {
  assert.deepEqual(comp.cabecalhosDoArquivo('comprovante-2026-12-01.pdf', 42), {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="comprovante-2026-12-01.pdf"',
    'Content-Length': '42',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  });
  assert.equal(comp.comprovanteLigado({}), false);
  assert.equal(comp.comprovanteLigado({ PRE_RESERVA_COMPROVANTE: 'true' }), false);
  assert.equal(comp.comprovanteLigado({ PRE_RESERVA_COMPROVANTE: 'on' }), true);
});

test('rota da família: chave desligada responde 404; ligada, a sessão vem antes de ler o corpo', async () => {
  const ordem: string[] = [];
  const naoEncontrada = () => new Response(null, { status: 404 });
  let ligado = false;
  const rota = carregarComponente('app/api/meu-pedido/[pedidoId]/comprovante/route.ts', {
    '@/lib/area-familia/http': { naoEncontrada, responderArea: (corpo: unknown, status = 200) => Response.json(corpo, { status }) },
    '@/lib/db/postgres': { withTransaction: (fn: (tx: unknown) => unknown) => fn({}) },
    '@/lib/pre-reserva/http-familia': {
      idDoPedido: (id: string) => id,
      abrirSessaoDaRequisicao: () => { ordem.push('sessao'); return { clienteId: 'c' }; },
      rotaMeuPedido: async (_r: unknown, fn: (ctx: unknown) => Promise<Response>, grupo?: string) => {
        ordem.push('grupo:' + grupo);
        return fn({ empresaId: 'e', pepper: 'p' });
      },
    },
    '@/lib/pre-reserva/comprovante': {
      comprovanteLigado: () => ligado,
      lerFormularioComprovante: async () => { ordem.push('corpo'); return {}; },
      enviarComprovante: async () => { ordem.push('enviar'); return { recebido: true, mensagem: comp.FRASE_RECEBIDO }; },
      listarComprovantesDaFamilia: async () => ({ envios: [] }),
    },
  }).modulo as typeof import('../../app/api/meu-pedido/[pedidoId]/comprovante/route.ts');
  const ctx = { params: Promise.resolve({ pedidoId: 'p1' }) };
  const req = new Request('http://teste.local/') as never;
  assert.equal((await rota.POST(req, ctx)).status, 404);
  assert.equal((await rota.GET(req, ctx)).status, 404);
  assert.deepEqual(ordem, []);
  ligado = true;
  const r = await rota.POST(req, ctx);
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { ok: true, data: { recebido: true, mensagem: comp.FRASE_RECEBIDO } });
  assert.deepEqual(ordem, ['grupo:PEDIDO', 'sessao', 'corpo', 'enviar']);
});

test('rota de download da Gestão: responde com os cabeçalhos de anexo, nunca com o tipo do arquivo', async () => {
  const arquivo = Buffer.from('%PDF-1.4\n<script>alert(1)</script>\n%%EOF\n');
  const fechamento = '11111111-1111-4111-8111-111111111111', comprovante = '22222222-2222-4222-8222-222222222222';
  const rota = carregarComponente('app/api/admin/fechamentos/[fechamentoId]/comprovantes/[comprovanteId]/arquivo/route.ts', {
    zod: { z },
    '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({ usuarioId: 'u' }) },
    '@/lib/http/api-response': { apiErrorResponse: () => new Response(null, { status: 500 }) },
    '@/lib/saas/provar-tenant': { withTenantTransaction: (_s: unknown, _e: unknown, fn: (tx: unknown, t: unknown) => unknown) => fn({}, {}) },
    '@/lib/pre-reserva/comprovante': {
      baixarComprovante: async (_tx: unknown, _t: unknown, f: string, c: string) => {
        assert.deepEqual([f, c], [fechamento, comprovante]);
        return { arquivo, nome: 'comprovante-2026-12-01.pdf' };
      },
      cabecalhosDoArquivo: comp.cabecalhosDoArquivo,
    },
  }).modulo as typeof import('../../app/api/admin/fechamentos/[fechamentoId]/comprovantes/[comprovanteId]/arquivo/route.ts');
  const r = await rota.GET(new Request('http://teste.local/') as never, { params: Promise.resolve({ fechamentoId: fechamento, comprovanteId: comprovante }) });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.fromEntries(r.headers), Object.fromEntries(Object.entries(comp.cabecalhosDoArquivo('comprovante-2026-12-01.pdf', arquivo.byteLength))
    .map(([k, v]) => [k.toLowerCase(), v])));
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), arquivo);
  const invalido = await rota.GET(new Request('http://teste.local/') as never, { params: Promise.resolve({ fechamentoId: 'x', comprovanteId: comprovante }) });
  assert.equal(invalido.status, 500, 'id fora do formato não chega ao banco');
});

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
function arquivosDeCodigo(pasta: string, saida: string[] = []) {
  for (const item of fs.readdirSync(path.join(RAIZ, pasta), { withFileTypes: true })) {
    const rel = path.join(pasta, item.name);
    if (item.isDirectory()) { if (item.name !== 'node_modules' && !item.name.startsWith('.')) arquivosDeCodigo(rel, saida); }
    else if (/\.(ts|tsx|cjs|mjs|js)$/.test(item.name) && !/\.test\.(ts|tsx|cjs|mjs)$/.test(item.name)) saida.push(rel.split(path.sep).join('/'));
  }
  return saida;
}

test('só comprovante.ts escreve nos comprovantes; a 145 não muda confirmação, devolução, destinação nem a rota pix', () => {
  const escritores = ['app', 'components', 'lib', 'scripts'].flatMap(p => arquivosDeCodigo(p)).filter(f =>
    /(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+pre_reserva_comprovantes\b/i.test(fs.readFileSync(path.join(RAIZ, f), 'utf8')));
  assert.deepEqual(escritores, ['lib/pre-reserva/comprovante.ts']);
  const intocados = ['lib/pre-reserva/confirmacao.ts', 'lib/pre-reserva/devolucao.ts', 'lib/pre-reserva/destinacao.ts',
    'app/api/meu-pedido/[pedidoId]/pix/route.ts'];
  for (const f of intocados) assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /comprovante/i, f);
  // Além da palavra, o conteúdo: sha256 (fim de linha LF) de cada arquivo na base revisada, staging e6e58c4a. Não depende
  // do histórico do git, então vale igual num clone raso (CI). Se a base mudar de propósito, o hash novo passa por revisão.
  const base: Record<string, string> = {
    // U2r passo 4 (LOCAL 02/12/2026): I4 na confirmação (PEDIDO_INELEGIVEL em B no regime), sem tocar em comprovantes.
    'lib/pre-reserva/confirmacao.ts': '65551a716a4cb9c97a54ef92b06a45aa056c3f9ea21091e94f170ebc1c52c0e3',
    'lib/pre-reserva/devolucao.ts': '246748dd8eb0900d260398175ad6628ca7fd7e5e6d8815f26a0c5fe6e42ef2e4',
    'lib/pre-reserva/destinacao.ts': '609ae635a4ea4fdec3b346b731bc95c55b10818adf972c1b7b9b9578bedbdc5b',
    // Observabilidade 6b-1 (12/12/2026): só o invólucro rota() e o import, por scripts/aplicar-rota-observada.mjs (antes 9ff25791...).
    'app/api/meu-pedido/[pedidoId]/pix/route.ts': 'd6f9a532dff068418420792e1bd69e53b054c7baa0fe583c5a3b9a846e6e8994',
  };
  assert.deepEqual(Object.keys(base), intocados);
  for (const f of intocados) {
    const lf = fs.readFileSync(path.join(RAIZ, f), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(cripto.createHash('sha256').update(lf).digest('hex'), base[f], 'arquivo protegido mudou desde a base: ' + f);
  }
  const novo = fs.readFileSync(path.join(RAIZ, 'lib/pre-reserva/comprovante.ts'), 'utf8');
  assert.doesNotMatch(novo, /from '\.\/(confirmacao|devolucao|destinacao)\.ts'/);
  assert.doesNotMatch(novo, /pre_reserva_recebimentos\s+SET|INSERT\s+INTO\s+pre_reserva_recebimentos/i);
});

test('postcheck da 145: toda lista ordenada por texto usa COLLATE "C" (staging ordena com en_US, que ignora o sublinhado)', () => {
  const sql = fs.readFileSync(path.join(RAIZ, 'database/checks/20261201_145_postcheck.sql'), 'utf8');
  const ordens = [...sql.matchAll(/ORDER BY ([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(ordens.length >= 4, 'esperava as quatro listas do postcheck');
  for (const ordem of ordens) {
    // Colunas do catálogo do tipo name (relname, conname, tgname) já comparam em "C"; ::text segue a collation do banco.
    if (/::text/.test(ordem)) assert.match(ordem, /::text COLLATE "C"/, 'ordem por texto sem COLLATE "C": ' + ordem);
  }
});
