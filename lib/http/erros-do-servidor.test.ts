// Observabilidade 6a: cada funil de erro do servidor registra o erro sanitizado (nunca o `detail` do pg com e-mail),
// mantém prefixo e referência na linha, e devolve a mesma resposta de antes.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { format } from 'node:util';
import ts from 'typescript';
import * as errosDoServidor from './erros-do-servidor.ts';
import { instalarRegistroDeRejeicoes, linhaDoErroDaRequisicao, PREFIXO_ERRO_DA_REQUISICAO, PREFIXO_REJEICAO } from './erros-do-servidor.ts';
import { respostaDeErroAtendimento } from '../whatsapp/atendimento/erros.ts';
import { closeDatabasePool, db, observarErrosDoPool } from '../db/postgres.ts';
// Namespace: no código anterior à 6a o export não existia, e cada teste falha sozinho em vez de o arquivo não carregar.
import * as instrumentacao from '../../instrumentation.ts';

const req = createRequire(import.meta.url);
const EMAIL = 'fulano@exemplo.com';
const erroDoPg = () => Object.assign(new Error('duplicate key value violates unique constraint "clientes_email_uk"'), {
  name: 'error', code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, where: `contexto ${EMAIL}`, hint: EMAIL, internalQuery: `SELECT '${EMAIL}'`,
  schema: 'public', table: 'clientes', constraint: 'clientes_email_uk',
});

/** Captura console.error e console.warn como o Node os imprimiria (util.format), para ver o que de fato iria ao log. */
function capturar(t: TestContext) {
  const linhas: string[] = [];
  for (const nivel of ['error', 'warn'] as const) t.mock.method(console, nivel, (...args: unknown[]) => { linhas.push(format(...args)); });
  return linhas;
}
function semDadoDoPg(linhas: string[]) {
  assert.ok(linhas.length > 0, 'registrou');
  for (const linha of linhas) {
    assert.ok(!linha.includes(EMAIL), `e-mail do detail no log: ${linha}`);
    assert.ok(!/Key \(email\)|already exists|internalQuery|\n\s+at /.test(linha), `objeto cru no log: ${linha}`);
    assert.match(linha, /"codigo":"23505"/, 'o SQLSTATE continua no log');
    assert.match(linha, /"restricao":"clientes_email_uk"/, 'a restrição continua no log');
  }
}

/** Carrega um arquivo real transpilado, com dublês por especificador; o sanitizador é o de verdade. */
function carregar(arquivo: string, dubles: Record<string, unknown>) {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const nenhum = new Proxy({}, { get: () => function falso() { return false; } });
  new Function('require', 'exports', code)((nome: string) => {
    if (nome in dubles) return dubles[nome];
    if (/erros-do-servidor(\.ts)?$/.test(nome)) return errosDoServidor;
    if (nome === 'next/server' || nome === 'zod') return req(nome);
    return nenhum;
  }, exports);
  return exports;
}
async function corpo(r: Response) { return { status: r.status, cache: r.headers.get('cache-control'), json: await r.json() }; }

test('apiErrorResponse: 500 com referência na resposta e na mesma linha do log, sem o detail', async (t) => {
  const linhas = capturar(t);
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {}) as { apiErrorResponse: (e: unknown) => Response };
  const r = await corpo(apiErrorResponse(erroDoPg()));
  assert.equal(r.status, 500);
  assert.equal(r.cache, 'no-store');
  assert.match(r.json.referencia, /^[0-9A-F]{8}$/);
  assert.deepEqual(r.json, { ok: false, erro: `Erro interno ao processar a solicitação. Código de referência: ${r.json.referencia}.`, codigo: 'ERRO_INTERNO', referencia: r.json.referencia });
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith(`[Kidmais CRM API] erro não tratado (ref ${r.json.referencia}) {`), linhas[0]);
});

test('pagamentos: mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { erroPagamentoApi } = carregar('lib/http/pagamentos-api.ts', {}) as { erroPagamentoApi: (e: unknown) => Response };
  const r = await corpo(erroPagamentoApi(erroDoPg()));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível processar Pagamentos agora.', codigo: 'ERRO_PAGAMENTO' } });
  semDadoDoPg(linhas);
  assert.ok(linhas[0].startsWith('[Kidmais Pagamentos API] erro não tratado {'), linhas[0]);
});

test('contrato público: mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { erroContratoPublico } = carregar('app/api/contratos/route-utils.ts', {}) as { erroContratoPublico: (e: unknown) => Response };
  const erro = Object.assign(erroDoPg(), { code: '22001' });
  const r = await corpo(erroContratoPublico(erro));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível processar o Contrato agora.', codigo: 'ERRO_CONTRATO_PUBLICO' } });
  assert.ok(linhas.length === 1 && !linhas[0].includes(EMAIL) && linhas[0].startsWith('[Kidmais Contrato Público] erro não tratado {'), linhas[0]);
  assert.match(linhas[0], /"codigo":"22001"/);
});

test('identidade (confirmar código): mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { POST } = carregar('app/api/identidade/confirmar-codigo/route.ts', {
    '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null },
    '@/lib/area-familia/limites': { LIMITES: {} },
    '@/lib/identidade/services': { criarIdentityServiceComAmbiente: () => ({ confirmarCodigo: async () => { throw erroDoPg(); } }), isIdentityServiceError: () => false },
  }) as { POST: (r: unknown) => Promise<Response> };
  const pedido = { json: async () => ({ validacaoId: '11111111-1111-4111-8111-111111111111', codigo: '123456' }) };
  const r = await corpo(await POST(pedido));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível confirmar a validação agora.', codigo: 'ERRO_CONFIRMAR_VALIDACAO' } });
  semDadoDoPg(linhas);
  assert.ok(linhas[0].startsWith('[Kidmais Identidade API] erro não tratado ao confirmar código {'), linhas[0]);
});

test('atendimento: falha inesperada passa a ser registrada (sanitizada); resposta igual; recusa de negócio não registra', (t) => {
  const linhas = capturar(t);
  assert.deepEqual(respostaDeErroAtendimento(erroDoPg()), {
    status: 503, corpo: { ok: false, erro: 'Atendimento indisponível ou acesso não autorizado. Confira a configuração do piloto.', codigo: 'ATENDIMENTO_INDISPONIVEL' },
  });
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Atendimento WhatsApp] falha na rota do painel {'), linhas[0]);
  assert.equal(respostaDeErroAtendimento(new Error('ATENDIMENTO_DESATUALIZADO')).status, 409);
  assert.equal(respostaDeErroAtendimento(new Error('ATENDIMENTO_ACESSO_NEGADO')).status, 403);
  assert.equal(linhas.length, 1, 'recusa de negócio não vira linha de erro');
});

test('pool principal: nasce com ouvinte de error; conexão que cai vira aviso sanitizado, sem exceção', async (t) => {
  const linhas = capturar(t);
  const antes = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://ninguem@127.0.0.1:1/descartavel';
  try {
    db(); // só cria o pool (não conecta)
    const pool = (globalThis as { __kidmaisPgPool?: { listenerCount(e: string): number; emit(e: string, x: unknown): boolean } }).__kidmaisPgPool!;
    assert.equal(pool.listenerCount('error'), 1, 'o pool principal tem ouvinte de error');
    assert.doesNotThrow(() => pool.emit('error', erroDoPg()), 'sem ouvinte, emit("error") lançaria');
    semDadoDoPg(linhas);
    assert.ok(linhas[0].startsWith('[db] conexão parada do pool principal caiu {'), linhas[0]);
  } finally {
    await closeDatabasePool();
    if (antes === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = antes;
  }
  // O aviso que lança não derruba: o ouvinte o engole.
  const falso = { ouvinte: null as null | ((e: Error) => void), on(_e: 'error', o: (e: Error) => void) { this.ouvinte = o; } };
  observarErrosDoPool(falso, () => { throw new Error('aviso quebrado'); });
  assert.doesNotThrow(() => falso.ouvinte!(new Error('x')));
});

test('onRequestError do instrumentation.ts: prefixo fixo, digest, método, caminho sem query, rota, tipo e erro sanitizado', async (t) => {
  const linhas = capturar(t);
  const erro = Object.assign(erroDoPg(), { digest: '1234567890' });
  const { onRequestError } = instrumentacao as Partial<typeof instrumentacao>;
  assert.equal(typeof onRequestError, 'function', 'instrumentation.ts exporta onRequestError');
  await onRequestError!(erro, { path: `/api/convites/publico/abcdefghijklmnopqrstuvwxyz0123?email=${EMAIL}&cpf=12345678909`, method: 'POST', headers: { cookie: 'sessao=segredo' } },
    { routerKind: 'App Router', routePath: '/api/convites/publico/[token]', routeType: 'route', revalidateReason: undefined });
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 1);
  const linha = linhas[0];
  assert.ok(linha.startsWith(`${PREFIXO_ERRO_DA_REQUISICAO} {`), linha);
  const dados = JSON.parse(linha.slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1));
  assert.deepEqual({ ...dados, erro: undefined }, {
    digest: '1234567890', metodo: 'POST', caminho: '/api/convites/publico/<segmento>', rota: '/api/convites/publico/[token]', tipo: 'route', erro: undefined,
  });
  assert.equal(dados.erro.codigo, '23505');
  assert.ok(!/segredo|cpf=|12345678909|abcdefghijklmnop/.test(linha), 'sem query, cabeçalhos nem token do caminho');
  // Nunca lança, nem com entrada estranha.
  assert.doesNotThrow(() => linhaDoErroDaRequisicao(new Proxy({}, { get() { throw new Error('boom'); } }), null as never, undefined as never));
});

test('rejeição não tratada: só instala se já houver ouvinte (o do Next), uma vez por processo, linha sanitizada', (t) => {
  const linhas = capturar(t);
  const chave = Symbol.for('kidmais.registroDeRejeicoes');
  const global = globalThis as Record<symbol, unknown>;
  delete global[chave];
  const semOuvinte = { on: () => assert.fail('não pode acrescentar ouvinte: mudaria a saída do processo'), listenerCount: () => 0 };
  assert.equal(instalarRegistroDeRejeicoes(semOuvinte), false, 'sem ouvinte nenhum, não registra (o Node derrubaria; nós não mudamos isso)');
  const ouvintes: Array<(m: unknown) => void> = [];
  const comOuvinte = { on: (_e: 'unhandledRejection', o: (m: unknown) => void) => { ouvintes.push(o); }, listenerCount: () => 1 + ouvintes.length };
  assert.equal(instalarRegistroDeRejeicoes(comOuvinte), true);
  assert.equal(instalarRegistroDeRejeicoes(comOuvinte), false, 'segunda chamada (hot reload) não duplica');
  assert.equal(ouvintes.length, 1);
  ouvintes[0](erroDoPg());
  semDadoDoPg(linhas);
  assert.ok(linhas[0].startsWith(`${PREFIXO_REJEICAO} {`), linhas[0]);
  // O ouvinte nunca lança, mesmo com log quebrado (no filtro do Next, ouvinte que lança vira exceção não capturada).
  delete global[chave];
  const outros: Array<(m: unknown) => void> = [];
  instalarRegistroDeRejeicoes({ on: (_e, o) => { outros.push(o); }, listenerCount: () => 1 }, () => { throw new Error('log quebrado'); });
  assert.doesNotThrow(() => outros[0](new Error('x')));
  delete global[chave];
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  const register = fonte.slice(fonte.indexOf('export async function register()'));
  assert.ok(register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;") < register.indexOf('instalarRegistroDeRejeicoes(process);'), 'só no runtime node');
  assert.doesNotMatch(fonte, /uncaughtException/);
});
