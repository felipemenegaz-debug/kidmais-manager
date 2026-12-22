// Observabilidade 6a: cada funil de erro do servidor registra o erro sanitizado (nunca o `detail` do pg com e-mail),
// mantém prefixo e referência na linha, e devolve a mesma resposta de antes.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { format } from 'node:util';
import ts from 'typescript';
import * as errosDoServidor from './erros-do-servidor.ts';
import { linhaDoErroDaRequisicao, PREFIXO_ERRO_DA_REQUISICAO } from './erros-do-servidor.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { tabelaAusente } from '../acessos/erros.ts';
import { exportarPacoteCompleto } from '../exportacao/servico.ts';
import { respostaDeErroAtendimento } from '../whatsapp/atendimento/erros.ts';
import { closeDatabasePool, db, observarErrosDoPool } from '../db/postgres.ts';
// Namespace: no código anterior à 6a o export não existia, e cada teste falha sozinho em vez de o arquivo não carregar.
import * as instrumentacao from '../../instrumentation.ts';
// Observabilidade 6b-1: as rotas carregadas aqui passam pelo invólucro rota() de verdade.
import * as rotaObservada from '../log/rota.ts';
// Observabilidade 6b-2b: as rotas do piloto registram pelo logger de verdade (lib/log/registro.ts).
import * as registroDoLog from '../log/registro.ts';

const req = createRequire(import.meta.url);
const { NextRequest, NextResponse } = req('next/server') as typeof import('next/server');
// Pelo namespace: no código anterior à r2 estes exports não existiam, e cada teste falha sozinho.
const { instalarRegistroDeRejeicoes, PREFIXO_REJEICAO, registrarErroDaRequisicao, registrarFalhaDeServico, ROTA_SEM_MODELO } = errosDoServidor as Partial<typeof errosDoServidor> as typeof errosDoServidor;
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
    if (nome === '@/lib/log/rota') return rotaObservada;
    // 6b-2c: lib/area-familia/http.ts importa o logger por caminho relativo.
    if (nome === '@/lib/log/registro' || nome === '../log/registro.ts') return registroDoLog;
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

test('onRequestError do instrumentation.ts: prefixo fixo, digest, método, MODELO da rota (nunca o caminho concreto), tipo e erro sanitizado', async (t) => {
  const linhas = capturar(t);
  const erro = Object.assign(erroDoPg(), { digest: '1234567890' });
  const { onRequestError } = instrumentacao as Partial<typeof instrumentacao>;
  assert.equal(typeof onRequestError, 'function', 'instrumentation.ts exporta onRequestError');
  const contexto = { routerKind: 'App Router', routePath: '/api/convites/publico/[token]', routeType: 'route', revalidateReason: undefined } as const;
  // Segmento curto, e-mail codificado no caminho, query e cabeçalhos: nada disso pode aparecer.
  for (const path of ['/api/convites/publico/ab12?email=x', '/api/convites/ana%40exemplo.com', `/api/convites/publico/abcdefghijklmnopqrstuvwxyz0123?email=${EMAIL}&cpf=12345678909`]) {
    await onRequestError!(erro, { path, method: 'POST', headers: { cookie: 'sessao=segredo' } }, contexto);
  }
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 3);
  for (const linha of linhas) {
    assert.ok(linha.startsWith(`${PREFIXO_ERRO_DA_REQUISICAO} {`), linha);
    const dados = JSON.parse(linha.slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1));
    assert.deepEqual({ ...dados, erro: undefined }, { digest: '1234567890', metodo: 'POST', rota: '/api/convites/publico/[token]', tipo: 'route', erro: undefined });
    assert.equal(dados.erro.codigo, '23505');
    assert.ok(!/segredo|cpf=|12345678909|abcdefghijklmnop|ab12|ana%40|exemplo\.com|caminho/.test(linha), `sem caminho concreto, query nem cabeçalhos: ${linha}`);
  }
  // Sem modelo de rota: marcador fixo, nunca o caminho.
  linhas.length = 0;
  await onRequestError!(erro, { path: '/api/convites/ana%40exemplo.com', method: 'GET', headers: {} }, { ...contexto, routePath: undefined as never });
  assert.equal(JSON.parse(linhas[0].slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1)).rota, ROTA_SEM_MODELO);
  assert.ok(!linhas[0].includes('ana'), linhas[0]);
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
  assert.doesNotMatch(fonte, /uncaughtException|process\.on\(/);
});

test('6a-1: o console não é interceptado (nenhuma linha legítima muda); referência e digest numéricos saem legíveis nas nossas linhas', async (t) => {
  // Nada no funil troca métodos do console: a linha de quem loga (JSON com URL e query, número longo) sai como foi escrita.
  for (const arquivo of ['instrumentation.ts', 'lib/http/erros-do-servidor.ts', 'lib/db/erro-seguro.ts']) {
    assert.doesNotMatch(readFileSync(arquivo, 'utf8'), /console\s*\[|console\.(error|warn|log|info|debug)\s*=[^=]|defineProperty\(\s*console/, arquivo);
  }
  const linhas = capturar(t);
  // Referência só com dígitos (o hexadecimal pode sair assim): a mesma na resposta e na linha.
  t.mock.method(globalThis.crypto, 'randomUUID', () => '12345678-9abc-4def-8000-000000000000');
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {}) as { apiErrorResponse: (e: unknown) => Response };
  const r = await corpo(apiErrorResponse(erroDoPg()));
  assert.equal(r.json.referencia, '12345678');
  assert.ok(linhas[0].startsWith('[Kidmais CRM API] erro não tratado (ref 12345678) {'), linhas[0]);
  // Digest numérico do Next: legível no campo digest.
  registrarErroDaRequisicao(Object.assign(erroDoPg(), { digest: '1234567890' }), { method: 'GET' }, { routePath: '/api/teste', routeType: 'route' });
  assert.equal(JSON.parse(linhas[1].slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1)).digest, '1234567890');
  semDadoDoPg(linhas);
});

/**
 * Processo filho com os ouvintes REAIS do Next e um DatabaseError do pg-protocol com e-mail no detail/where.
 * O erro de requisição passa pelo manipulador REAL do Next (RouteModule.prototype.onRequestError de
 * next/dist/server/route-modules/route-module.js), que imprime o erro com console.error e depois carrega
 * <projeto>/<distDir>/server/instrumentation.js e chama o onRequestError dele. Esse arquivo, num projeto temporário,
 * reexporta o instrumentation.ts real do app: o gancho da aplicação é o de verdade.
 * Não chega a: servidor HTTP, roteamento e build do Next (o RouteModule é montado à mão), nem register() (ele importa
 * módulos sem extensão que só o bundler resolve); no modo "app" o registro das rejeições é instalado como register() faz.
 *
 * Este teste roda SEM a 6a-2 (não chama instalarErrosDoProcesso): a linha que o próprio Next imprime sai crua aqui, e
 * ele confere só as linhas do NOSSO código. A linha do Next com a 6a-2 instalada é provada em
 * lib/http/erros-do-processo.test.ts (e, fora da CI, em scripts/evidencia-erros-next-start.cjs).
 */
const CENARIO_DO_NEXT = `
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const raiz = process.argv[1];
const req = createRequire(path.join(raiz, 'package.json'));
req('next/dist/server/node-environment');
req('next/dist/server/node-environment-extensions/process-error-handlers').installProcessErrorHandlers(false);
const { RouteModule } = req('next/dist/server/route-modules/route-module');
const { DatabaseError } = req('pg-protocol');
const projeto = mkdtempSync(path.join(tmpdir(), 'kidmais-instr-'));
mkdirSync(path.join(projeto, 'dist-teste', 'server'), { recursive: true });
writeFileSync(path.join(projeto, 'dist-teste', 'server', 'instrumentation.js'), 'module.exports = require(' + JSON.stringify(path.join(raiz, 'instrumentation.ts')) + ');\\n');
process.chdir(projeto);
process.on('exit', () => { process.chdir(raiz); rmSync(projeto, { recursive: true, force: true }); });
if (process.argv[2] === 'app') (await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-servidor.ts')).href)).instalarRegistroDeRejeicoes(process);
function erroPg() {
  const e = new DatabaseError('duplicate key value violates unique constraint "clientes_email_uk"', 0, 'error');
  return Object.assign(e, { severity: 'ERROR', code: '23505', detail: 'Key (email)=(ana.vazou@example.com) already exists.', schema: 'public', table: 'clientes', constraint: 'clientes_email_uk', where: 'SQL ana.vazou@example.com' });
}
const modulo = new RouteModule({ userland: {}, definition: { kind: 'APP_ROUTE', page: '/api/clientes/[id]/route', pathname: '/api/clientes/[id]', filename: '', bundlePath: '' }, distDir: 'dist-teste', relativeProjectDir: '' });
console.log(JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true }));
Promise.reject(erroPg());
Promise.reject({ code: '23505', detail: 'Key (email)=(ana.vazou@example.com) already exists.', severity: 'ERROR' });
Promise.reject('falhou para ana.vazou@example.com');
setTimeout(async () => {
  await modulo.onRequestError({ url: '/api/clientes/ana%40exemplo.com?x=ana.vazou@example.com', method: 'POST', headers: {} }, Object.assign(erroPg(), { digest: '1234567890' }), { routerKind: 'App Router', routePath: '/api/clientes/[id]', routeType: 'route', revalidateReason: undefined }, false, undefined);
  setTimeout(() => { throw erroPg(); }, 10);
  setTimeout(() => { console.log('VIVO'); }, 60);
}, 30);
`;

test('processo com os ouvintes reais do Next: as linhas do NOSSO código (gancho do erro de requisição pelo manipulador real, rejeições) saem sanitizadas; linha legítima intacta; saída do processo igual', () => {
  const rodar = (modo: string) => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', CENARIO_DO_NEXT, process.cwd(), modo], {
      encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' }, timeout: 30_000,
    });
    return { status: r.status, linhas: `${r.stdout}\n${r.stderr}`.split('\n') };
  };
  const soNext = rodar('so-next');
  const app = rodar('app');
  assert.equal(app.status, soNext.status, 'mesmo código de saída');
  assert.equal(app.status, 0);
  const legitima = JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true });
  for (const r of [soNext, app]) {
    assert.ok(r.linhas.includes('VIVO'), 'o processo sobrevive igual');
    assert.ok(r.linhas.includes(legitima), 'a linha JSON legítima sai igual (o console não é interceptado)');
    // O gancho do app rodou pelo manipulador real do Next: uma linha, modelo da rota, digest legível, sem caminho nem e-mail.
    const ganchos = r.linhas.filter((l) => l.startsWith(PREFIXO_ERRO_DA_REQUISICAO));
    assert.equal(ganchos.length, 1, r.linhas.join('\n'));
    assert.ok(!/ana|@example|exemplo/.test(ganchos[0]), ganchos[0]);
    const dados = JSON.parse(ganchos[0].slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1));
    assert.deepEqual({ ...dados, erro: undefined }, { digest: '1234567890', metodo: 'POST', rota: '/api/clientes/[id]', tipo: 'route', erro: undefined });
    assert.equal(dados.erro.codigo, '23505');
  }
  // Rejeições: só no modo do app, uma linha sanitizada por rejeição, além da linha do Next (sem a 6a-2 neste teste).
  assert.equal(soNext.linhas.filter((l) => l.startsWith(PREFIXO_REJEICAO)).length, 0);
  const rejeicoes = app.linhas.filter((l) => l.startsWith(PREFIXO_REJEICAO)).map((l) => JSON.parse(l.slice(PREFIXO_REJEICAO.length + 1)));
  assert.deepEqual(rejeicoes, [
    // Erro do Postgres (SQLSTATE): sem a mensagem (r4).
    { nome: 'error', codigo: '23505', severidade: 'ERROR', schema: 'public', tabela: 'clientes', restricao: 'clientes_email_uk' },
    { nome: 'object', codigo: '23505', severidade: 'ERROR' },
    // String lançada é texto livre: só o tipo (r5).
    { nome: 'string' },
  ]);
});

test('erro de serviço 5xx (FALHA_ENVIO_OTP 503 no receber-por-email): uma linha sanitizada; status, corpo e cabeçalhos iguais', async (t) => {
  const linhas = capturar(t);
  class ErroIdentidade extends Error {
    code = 'FALHA_ENVIO_OTP'; httpStatus = 503; details = { causa: `provedor recusou ${EMAIL}` };
  }
  const { POST } = carregar('app/api/identidade/receber-por-email/route.ts', {
    '@/lib/identidade/services': {
      criarIdentityServiceComAmbiente: () => ({ receberCodigoPorEmail: async () => { throw new ErroIdentidade(`Não foi possível enviar o código para ${EMAIL}.`); } }),
      isIdentityServiceError: (e: unknown) => e instanceof ErroIdentidade,
    },
    '@/lib/http/limite-publico': { limitarPublico: async () => null },
    '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null },
    '@/lib/area-familia/limites': { LIMITES: {} },
  }) as { POST: (r: unknown) => Promise<Response> };
  const resposta = await POST(new NextRequest('https://local.test/api/identidade/receber-por-email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ validacaoId: '11111111-1111-4111-8111-111111111111' }),
  }));
  assert.equal(resposta.status, 503);
  assert.deepEqual([...resposta.headers], [['cache-control', 'no-store'], ['content-type', 'application/json']]);
  assert.deepEqual(await resposta.json(), { ok: false, erro: `Não foi possível enviar o código para ${EMAIL}.`, codigo: 'FALHA_ENVIO_OTP' });
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Kidmais Identidade API] falha de serviço (status 503) {'), linhas[0]);
  assert.match(linhas[0], /"codigo":"FALHA_ENVIO_OTP"/);
  assert.ok(!linhas[0].includes(EMAIL), linhas[0]);
  // 4xx é recusa de negócio: não vira linha; e o registro de serviço que lança não muda a resposta.
  registrarFalhaDeServico('[x]', new Error('y'), 429);
  registrarFalhaDeServico('[x]', new Error('y'), undefined);
  assert.equal(linhas.length, 1);
});

test('apiErrorResponse: erro de serviço 5xx registra; 4xx não; resposta igual', async (t) => {
  const linhas = capturar(t);
  class Erro5xx extends Error { code = 'INDISPONIVEL'; httpStatus = 503; details = null; }
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {
    '../clientes/services': { isClienteServiceError: (e: unknown) => e instanceof Erro5xx },
  }) as { apiErrorResponse: (e: unknown) => Response };
  const r = await corpo(apiErrorResponse(Object.assign(new Erro5xx(`fora do ar para ${EMAIL}`), { detail: EMAIL })));
  assert.equal(r.status, 503);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Kidmais CRM API] falha de serviço (status 503) {') && !linhas[0].includes(EMAIL), linhas[0]);
  const quatro = Object.assign(new Erro5xx('recusado'), { httpStatus: 409 });
  assert.equal(apiErrorResponse(quatro).status, 409);
  assert.equal(linhas.length, 1, '4xx não registra');
});

const pedidoJson = (url: string, corpoDoPedido: unknown, metodo = 'POST') => new NextRequest(`https://local.test${url}`, {
  method: metodo, headers: { 'Content-Type': 'application/json' }, ...(metodo === 'GET' ? {} : { body: JSON.stringify(corpoDoPedido) }),
});
const falhaDoPg = async () => { throw erroDoPg(); };
const DOCUMENTO = '00000000191';
const real = (arquivo: string) => carregarModulo(arquivo, {});
class ErroDeDisponibilidade extends Error { code = 'HORARIO_INDISPONIVEL'; httpStatus = 409; }
const FECHAMENTO = {
  identidadeTipo: 'NOVO_CLIENTE', dataFesta: '2026-11-14', horarioBase: 'almoco', ajusteHorario: '0', horarioInicio: '12:00', horarioFim: '16:00',
  statusDisponibilidade: 'disponivel', convidadosPagantes: 40, buffetDefinicao: 'depois', adicionaisSelecionados: [], valorCombinado: '4500,00',
  formaPagamento: 'pix_avista', nomeCliente: 'Cliente Sintético', cpf: DOCUMENTO, email: 'cliente@buffet.test', cep: '70000000',
  logradouro: 'Rua Sintética', numero: '1', bairro: 'Centro', cidade: 'Brasília', uf: 'DF', nomeAniversariante: 'Aniversariante', idadeAniversariante: 6,
  pacote: 'P_9F2C4E1A7B3D4C5E8F6A0B1C2D3E4F5A',
};
function dublesDoFechamento(caso: { revalidar: () => Promise<unknown>; buscar: () => Promise<unknown>; criar: () => Promise<unknown> }) {
  return {
    '@/lib/fechamentos/comercial-schema': real('lib/fechamentos/comercial-schema.ts'),
    '@/lib/fechamentos/comercial-input': real('lib/fechamentos/comercial-input.ts'),
    '@/lib/comercial/pacotes-v1': real('lib/comercial/pacotes-v1.ts'),
    '@/lib/marketing/meta/clique': real('lib/marketing/meta/clique.ts'),
    '@/lib/http/limite-publico': { limitarPublico: async () => null },
    '@/lib/comercial/cotacao-publica': {
      codigoEmpresaDoPedido: (u: URL) => u.searchParams.get('empresa') || null,
      escopoCotacaoPublica: async () => ({ empresaId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', estabelecimentoId: null, porCodigo: true }),
    },
    '@/lib/disponibilidade/escopo': { escopoDaEmpresa: async () => ({ estabelecimentoId: 'unidade-1' }) },
    '@/lib/disponibilidade/services': { isAvailabilityServiceError: (e: unknown) => e instanceof ErroDeDisponibilidade, revalidarHorarioSelecionado: caso.revalidar },
    '@/lib/agenda/combinados-publicos': { combinadosPublicos: async () => true },
    '@/lib/comercial/repositories': { buscarPacoteVigenteDaEmpresaPorCodigo: caso.buscar },
    '@/lib/fechamentos/services': { isFechamentoServiceError: () => false, criarFechamentoPublicoComIdentidade: caso.criar },
  };
}
const horarioRevalidado = async () => ({ periodo: { configuracaoId: 'turno-1' }, candidato: { inicio: '12:00', fim: '16:00' } });
const identidadeQueFalha = (metodo: string) => ({
  '@/lib/identidade/services': { criarIdentityServiceComAmbiente: () => ({ [metodo]: falhaDoPg }), consultarCpfPublico: falhaDoPg, isIdentityServiceError: () => false },
  '@/lib/identidade/documento-rota': real('lib/identidade/documento-rota.ts'),
  '@/lib/http/limite-publico': { limitarPublico: async () => null, respostaRecusaPublica: () => assert.fail('o escopo não falha neste cenário') },
  '@/lib/comercial/cotacao-publica': { escopoIdentidadePublica: async () => ({ empresaId: 'e' }) },
});
const semCache = (r: Response) => r.headers.get('cache-control');

/**
 * Cada funil restante, com o mesmo erro sintético do pg: exige a linha, o e-mail do detail ausente e a resposta de antes
 * (status, corpo e cache). Tirar a chamada de log de qualquer funil reprova o caso dele.
 */
const FUNIS: Array<{ nome: string; prefixo: string; rodar: () => Promise<Response | unknown>; status?: number; corpo?: unknown; cache?: string | null }> = [
  {
    nome: 'identidade (consultar CPF)', prefixo: '[Kidmais Identidade API] erro não tratado {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível consultar a identidade agora.', codigo: 'ERRO_CONSULTA_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/consultar-cpf/route.ts', identidadeQueFalha('x')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/consultar-cpf', { documento: DOCUMENTO })),
  },
  {
    nome: 'identidade (contexto)', prefixo: '[Kidmais Identidade API] erro ao carregar contexto validado {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível carregar o cadastro validado.', codigo: 'ERRO_CONTEXTO_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/contexto/route.ts', identidadeQueFalha('resolverClientePorProva')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/contexto', { provaToken: 'p'.repeat(40) })),
  },
  {
    nome: 'identidade (solicitar recuperação)', prefixo: '[Kidmais Identidade API] erro ao solicitar recuperação {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível registrar a validação pendente agora.', codigo: 'ERRO_RECUPERACAO_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/solicitar-recuperacao/route.ts', identidadeQueFalha('solicitarRecuperacao')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/solicitar-recuperacao', { documento: DOCUMENTO })),
  },
  {
    nome: 'identidade (iniciar desafio)', prefixo: '[Kidmais Identidade API] erro não tratado ao iniciar desafio {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível iniciar a validação agora.', codigo: 'ERRO_INICIAR_VALIDACAO' },
    rodar: () => (carregar('app/api/identidade/iniciar-desafio/route.ts', identidadeQueFalha('iniciarDesafio')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/iniciar-desafio', { documento: DOCUMENTO, canal: 'WHATSAPP' })),
  },
  {
    nome: 'identidade (receber por e-mail)', prefixo: '[Kidmais Identidade API] erro não tratado ao enviar o código por e-mail {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível enviar o código por e-mail agora.', codigo: 'ERRO_RECEBER_POR_EMAIL' },
    rodar: () => (carregar('app/api/identidade/receber-por-email/route.ts', {
      ...identidadeQueFalha('receberCodigoPorEmail'), '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null }, '@/lib/area-familia/limites': { LIMITES: {} },
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/receber-por-email', { validacaoId: '11111111-1111-4111-8111-111111111111' })),
  },
  {
    nome: 'CEP', prefixo: '[Kidmais Endereço API] erro ao consultar CEP {', status: 503, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.', codigo: 'SERVICO_CEP_INDISPONIVEL' },
    rodar: () => (carregar('app/api/endereco/consultar-cep/route.ts', {
      '@/lib/endereco/consulta-cep-externa': { consultaCepExternaLigada: () => { throw erroDoPg(); } },
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/endereco/consultar-cep', { cep: '70000-000' })),
  },
  {
    nome: 'disponibilidade', prefixo: '[Kidmais Disponibilidade API] erro não tratado {', status: 500, cache: null,
    corpo: { ok: false, erro: 'Não foi possível consultar a disponibilidade agora. Tente novamente.', codigo: 'ERRO_CONSULTA_DISPONIBILIDADE' },
    rodar: () => (carregar('app/api/disponibilidade/route.ts', {
      '@/lib/http/limite-publico': { limitarPublico: async () => null, carregarEmpresasAtivasPor: async () => [] },
      '@/lib/disponibilidade/limite-consultas': {
        limiteDaDisponibilidade: { entrarPedido: () => ({ executor: () => ({ query: falhaDoPg }), encerrar() {} }) }, consultaCancelada: () => false,
      },
      '@/lib/fechamentos/convidados-consulta': { convidadosDaConsulta: () => undefined },
      '@/lib/agenda/combinados-publicos': { combinadosPublicos: falhaDoPg },
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/disponibilidade?data=2026-11-14', null, 'GET')),
  },
  {
    nome: 'fechamentos (criação)', prefixo: '[Kidmais Fechamentos API] erro não tratado {', status: 500, cache: null,
    corpo: { ok: false, erro: 'Não foi possível concluir o Fechamento agora.', codigo: 'ERRO_FECHAMENTO' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', dublesDoFechamento({ revalidar: horarioRevalidado, buscar: async () => ({ id: 'pacote-1' }), criar: falhaDoPg }))
      .POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', FECHAMENTO)),
  },
  {
    // A busca do pacote no diagnóstico não engole mais a falha do banco (antes: .catch(() => null), sem linha).
    nome: 'fechamentos (diagnóstico da preferência)', prefixo: '[Kidmais Fechamentos API] diagnóstico da preferência falhou {', status: 409, cache: null,
    corpo: { ok: false, erro: 'Horário indisponível.', codigo: 'HORARIO_INDISPONIVEL' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', dublesDoFechamento({
      revalidar: async () => { throw new ErroDeDisponibilidade('Horário indisponível.'); }, buscar: falhaDoPg, criar: async () => assert.fail('não grava'),
    })).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', {
      ...FECHAMENTO, configuracaoId: '22222222-2222-4222-8222-222222222222', salaoPreferido: '33333333-3333-4333-8333-333333333333',
    })),
  },
  {
    // 6b-2b: a linha sem evento ganhou o evento "erro não tratado" (tabela de lib/log/eventos.ts); o prefixo é o mesmo.
    nome: 'revisão administrativa', prefixo: '[Revisão comercial] erro não tratado {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível processar a revisão.' },
    rodar: () => (carregar('app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: falhaDoPg },
      '@/lib/http/condicao-pagamento-schema': real('lib/http/condicao-pagamento-schema.ts'),
    }).POST as (r: unknown, c: unknown) => Promise<Response>)(pedidoJson('/api/admin/fechamentos/x/revisao', {}), { params: Promise.resolve({ fechamentoId: 'x' }) }),
  },
  ...([
    ['contratos administrativos (PDF)', 'app/api/admin/contratos/pdf/route.ts', '[Kidmais Contratos PDF Admin] erro não tratado {', { ok: false, erro: 'Não foi possível gerar o PDF.', codigo: 'ERRO_PDF_CONTRATO' }],
    ['contratos administrativos (resumo)', 'app/api/admin/contratos/resumo/route.ts', '[Kidmais Resumo Contratação PDF Admin] erro não tratado {', { ok: false, erro: 'Não foi possível gerar o Resumo da Contratação.', codigo: 'ERRO_PDF_RESUMO' }],
    ['contratos administrativos (consulta)', 'app/api/admin/contratos/route.ts', '[Kidmais Contratos API] erro não tratado {', { ok: false, erro: 'Não foi possível processar o Contrato agora.', codigo: 'ERRO_CONTRATO' }],
  ] as const).map(([nome, arquivo, prefixo, corpoEsperado]) => ({
    nome, prefixo, status: 500, cache: 'no-store', corpo: corpoEsperado,
    rodar: () => (carregar(arquivo, { '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: falhaDoPg } }).GET as (r: unknown) => Promise<Response>)(
      pedidoJson('/api/admin/contratos?fechamentoId=11111111-1111-4111-8111-111111111111', null, 'GET')),
  })),
  {
    nome: 'exportação (auditoria da recusa)', prefixo: '[exportacao] falha ao auditar recusa {',
    rodar: async () => {
      let chamadas = 0;
      await assert.rejects(exportarPacoteCompleto({ usuario_id: '11111111-1111-4111-8111-111111111111' } as never, null, {}, {
        transacao: async () => {
          chamadas += 1;
          if (chamadas === 1) throw new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão não comprova a empresa.', 403);
          throw erroDoPg();
        },
      }), (e: unknown) => (e as { code?: string }).code === 'TENANT_NAO_COMPROVADO', 'a recusa continua a mesma');
      assert.equal(chamadas, 2);
    },
  },
];

/** Erro de serviço reconhecido 5xx, com e-mail na mensagem e num campo do pg (nenhum dos dois pode ir ao log). */
class Erro503 extends Error {
  code = 'SERVICO_FORA'; httpStatus = 503; status = 503; details = null; detail = `Key (email)=(${EMAIL})`;
  constructor() { super(`Serviço fora do ar para ${EMAIL}.`); }
}
class ErroDisp503 extends ErroDeDisponibilidade { override code = 'AGENDA_FORA'; override httpStatus = 503; detail = EMAIL; }
const pacote503 = () => Object.assign(new PacoteAdminError('PRE_RESERVA_INDISPONIVEL', 'Indisponível no momento.', 503), { detail: EMAIL });
/** Módulo dublê parcial: o que não foi dado responde como o dublê padrão (função que devolve false). */
const parcial = (o: Record<string, unknown>) => new Proxy(o, { get: (alvo, k) => (k in alvo ? alvo[k as string] : function falso() { return false; }) });
const lancar = (e: () => unknown) => async () => { throw e(); };
const JSON_NO_STORE = [['cache-control', 'no-store'], ['content-type', 'application/json']];
const PUBLICOS = [['cache-control', 'no-store'], ['content-type', 'application/json'], ['referrer-policy', 'no-referrer'], ['x-robots-tag', 'noindex, nofollow, noarchive']];
const corpoServico = (extra: Record<string, unknown> = {}) => ({ ok: false, erro: `Serviço fora do ar para ${EMAIL}.`, codigo: 'SERVICO_FORA', ...extra });

/**
 * Ramos que devolvem o status do próprio erro de serviço: com 5xx reconhecido, uma linha `<prefixo> falha de serviço
 * (status 503)` sanitizada, e a resposta exatamente a de antes (status, corpo e todos os cabeçalhos, escritos aqui à
 * mão a partir do código anterior). Tirar a chamada de qualquer ramo reprova o caso dele.
 */
const RAMOS_5XX: Array<{ nome: string; prefixo: string; rodar: () => Promise<Response> | Response; corpo: unknown; cabecalhos: string[][] }> = [
  {
    nome: 'revisão comercial (PacoteAdminError 503)', prefixo: '[Kidmais Revisão Comercial API]', cabecalhos: JSON_NO_STORE,
    corpo: { ok: false, erro: 'Indisponível no momento.', codigo: 'PRE_RESERVA_INDISPONIVEL' },
    rodar: () => (carregar('app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(pacote503) },
      '@/lib/comercial/pacotes-admin': { PacoteAdminError },
      '@/lib/http/condicao-pagamento-schema': real('lib/http/condicao-pagamento-schema.ts'),
    }).POST as (r: unknown, c: unknown) => Promise<Response>)(pedidoJson('/api/admin/fechamentos/x/revisao', {}), { params: Promise.resolve({ fechamentoId: 'x' }) }),
  },
  ...([
    ['contratos administrativos PDF (isContratoServiceError)', 'app/api/admin/contratos/pdf/route.ts', '[Kidmais Contratos PDF Admin]'],
    ['contratos administrativos resumo (isContratoServiceError)', 'app/api/admin/contratos/resumo/route.ts', '[Kidmais Resumo Contratação PDF Admin]'],
    ['contratos administrativos consulta (isContratoServiceError)', 'app/api/admin/contratos/route.ts', '[Kidmais Contratos API]'],
  ] as const).map(([nome, arquivo, prefixo]) => ({
    nome, prefixo, cabecalhos: JSON_NO_STORE, corpo: corpoServico({ detalhes: null }),
    rodar: () => (carregar(arquivo, {
      '@/lib/http/admin-crm-api': parcial({ exigirApiAdminCrmDisponivel: lancar(() => new Erro503()) }),
      '@/lib/contratos/services': parcial({ isContratoServiceError: (e: unknown) => e instanceof Erro503 }),
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/contratos?fechamentoId=11111111-1111-4111-8111-111111111111', null, 'GET')),
  })),
  {
    nome: 'disponibilidade pública (isAvailabilityServiceError)', prefixo: '[Kidmais Disponibilidade API]', cabecalhos: [['content-type', 'application/json']],
    corpo: { ok: false, erro: 'Horário indisponível.', codigo: 'AGENDA_FORA', detalhes: null },
    rodar: () => (carregar('app/api/disponibilidade/route.ts', {
      '@/lib/http/limite-publico': { limitarPublico: async () => null, carregarEmpresasAtivasPor: async () => [] },
      '@/lib/disponibilidade/limite-consultas': {
        limiteDaDisponibilidade: { entrarPedido: () => ({ executor: () => ({ query: falhaDoPg }), encerrar() {} }) }, consultaCancelada: () => false,
      },
      '@/lib/disponibilidade/services': parcial({ isAvailabilityServiceError: (e: unknown) => e instanceof ErroDeDisponibilidade }),
      '@/lib/fechamentos/convidados-consulta': { convidadosDaConsulta: () => undefined },
      '@/lib/agenda/combinados-publicos': { combinadosPublicos: lancar(() => new ErroDisp503('Horário indisponível.')) },
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/disponibilidade?data=2026-11-14', null, 'GET')),
  },
  {
    nome: 'fechamentos: código de empresa do pedido', prefixo: '[Kidmais Fechamentos API]', cabecalhos: [['content-type', 'application/json']],
    corpo: { ok: false, erro: 'Horário indisponível.', codigo: 'AGENDA_FORA' },
    rodar: () => {
      const base = dublesDoFechamento({ revalidar: horarioRevalidado, buscar: async () => ({ id: 'pacote-1' }), criar: async () => assert.fail('não grava') });
      const dubles = { ...base, '@/lib/comercial/cotacao-publica': { ...base['@/lib/comercial/cotacao-publica'], codigoEmpresaDoPedido: () => { throw new ErroDisp503('Horário indisponível.'); } } };
      return (carregar('app/api/fechamentos/route.ts', dubles).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', FECHAMENTO));
    },
  },
  {
    nome: 'fechamentos: revalidação do horário (sem preferência)', prefixo: '[Kidmais Fechamentos API]', cabecalhos: [['content-type', 'application/json']],
    corpo: { ok: false, erro: 'Horário indisponível.', codigo: 'AGENDA_FORA' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', dublesDoFechamento({
      revalidar: lancar(() => new ErroDisp503('Horário indisponível.')), buscar: async () => assert.fail('não lê'), criar: async () => assert.fail('não grava'),
    })).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', FECHAMENTO)),
  },
  {
    nome: 'fechamentos: busca do pacote (PacoteAdminError 503)', prefixo: '[Kidmais Fechamentos API]', cabecalhos: JSON_NO_STORE,
    corpo: { ok: false, erro: 'Indisponível no momento.', codigo: 'PRE_RESERVA_INDISPONIVEL' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', {
      ...dublesDoFechamento({ revalidar: horarioRevalidado, buscar: lancar(pacote503), criar: async () => assert.fail('não grava') }),
      '@/lib/comercial/pacotes-admin': { PacoteAdminError },
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', FECHAMENTO)),
  },
  {
    nome: 'proposta pública (isIdentityServiceError)', prefixo: '[Kidmais Proposta Pública API]', cabecalhos: JSON_NO_STORE, corpo: corpoServico({ detalhes: null }),
    rodar: () => (carregar('lib/fechamentos/propostas/http-publico.ts', {
      './http.ts': { fechamentoNegociadoLigado: () => true, corpoJson: async () => ({}), respostaErroProposta: () => assert.fail('o ramo da identidade responde antes') },
      '../../http/limite-publico.ts': { limitarPublico: async () => null },
      './empresa-publica.ts': { codigoDaPropostaNoPedido: () => 'CODIGO' },
      '../../acessos/http.ts': { ipDaRequisicao: () => null },
      '../../db/postgres.ts': { withTransacaoLeitura: lancar(() => new Erro503()) },
      '../../identidade/services/index.ts': { isIdentityServiceError: (e: unknown) => e instanceof Erro503 },
      '../../http/api-response.ts': carregar('lib/http/api-response.ts', {}),
    }).rotaPublicaDaProposta as (r: unknown, g: string, m: string, e: unknown) => Promise<Response>)(pedidoJson('/api/propostas/publica', {}), 'LEITURA', 'LEITURA', () => null),
  },
  {
    nome: 'meu pedido (PacoteAdminError 503)', prefixo: '[Meu pedido]', cabecalhos: PUBLICOS,
    corpo: { ok: false, codigo: 'PRE_RESERVA_INDISPONIVEL', erro: 'Indisponível no momento.' },
    rodar: () => (carregar('lib/pre-reserva/http-familia.ts', {
      '../area-familia/http.ts': parcial({
        leituraPermitida: () => true,
        responderArea: (c: unknown, s: number) => NextResponse.json(c, { status: s, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive' } }),
      }),
      '../http/limite-publico.ts': { limitarPublico: async () => null },
      './meu-pedido.ts': { exigirSchemaMeuPedido: lancar(pacote503) },
      '../comercial/pacotes-admin.ts': { PacoteAdminError },
    }).rotaMeuPedido as (r: unknown, e: unknown) => Promise<Response>)(pedidoJson('/api/meu-pedido', null, 'GET'), async () => assert.fail('não executa')),
  },
  {
    nome: 'meu pedido: recusa do escopo público (respostaRecusaPublica)', prefixo: '[Kidmais escopo público]', cabecalhos: JSON_NO_STORE,
    corpo: { ok: false, erro: 'Indisponível no momento.', codigo: 'AGENDA_FORA' },
    rodar: () => (carregar('lib/http/limite-publico.ts', {}).respostaRecusaPublica as (e: unknown) => Response)(new ErroDisp503('Horário indisponível.')),
  },
  {
    nome: 'pesquisa de satisfação (isSatisfacaoError)', prefixo: '[satisfacao]', cabecalhos: PUBLICOS, corpo: corpoServico(),
    rodar: () => (carregar('lib/satisfacao/http.ts', { './erros.ts': parcial({ isSatisfacaoError: (e: unknown) => e instanceof Erro503 }) }).falharPublico as (e: unknown) => Response)(new Erro503()),
  },
  {
    nome: 'WhatsApp (isWhatsappOnboardingError)', prefixo: '[Kidmais WhatsApp API]', cabecalhos: JSON_NO_STORE, corpo: corpoServico(),
    rodar: () => (carregar('lib/whatsapp/http.ts', { './errors.ts': { isWhatsappOnboardingError: (e: unknown) => e instanceof Erro503 } }).erroWhatsapp as (e: unknown, m: string) => Response)(new Erro503(), 'padrão'),
  },
  {
    nome: 'convites (httpStatus do erro)', prefixo: '[Kidmais Convites API]', cabecalhos: PUBLICOS,
    corpo: { ok: false, erro: 'Não foi possível concluir. Tente novamente mais tarde.' },
    rodar: () => (carregar('lib/convites/http.ts', {}).responder as (f: () => Promise<unknown>) => Promise<Response>)(lancar(() => new Erro503())),
  },
  {
    nome: 'pagamentos (AlteracaoFinanceiraError 503)', prefixo: '[Kidmais Pagamentos API]', cabecalhos: JSON_NO_STORE, corpo: corpoServico(),
    rodar: () => (carregar('lib/http/pagamentos-api.ts', { '../pagamentos/services/alteracao-financeira-core': { AlteracaoFinanceiraError: Erro503 } }).erroPagamentoApi as (e: unknown) => Response)(new Erro503()),
  },
  {
    nome: 'acessos (isAcessoServiceError)', prefixo: '[Kidmais Acessos API]', cabecalhos: JSON_NO_STORE, corpo: corpoServico({ detalhes: null }),
    rodar: () => (carregar('lib/acessos/http.ts', { './erros.ts': parcial({ isAcessoServiceError: (e: unknown) => e instanceof Erro503 }) }).falhar as (e: unknown) => Response)(new Erro503()),
  },
];

for (const ramo of RAMOS_5XX) {
  test(`ramo 5xx ${ramo.nome}: uma linha sanitizada; status, corpo e cabeçalhos de antes`, async (t) => {
    const linhas = capturar(t);
    const resposta = await ramo.rodar();
    assert.equal(resposta.status, 503);
    assert.deepEqual([...resposta.headers], ramo.cabecalhos);
    assert.deepEqual(await resposta.json(), ramo.corpo);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    assert.ok(linhas[0].startsWith(`${ramo.prefixo} falha de serviço (status 503) {`), linhas[0]);
    assert.ok(!linhas[0].includes(EMAIL) && !/Key \(email\)|\n\s+at /.test(linhas[0]), linhas[0]);
  });
}

/** Tabela ausente (42P01) com `detail` sintético: o SQLSTATE vai ao log, o detail não. */
const erroTabelaAusente = () => Object.assign(new Error('relation "convites_acesso" does not exist'), {
  name: 'error', code: '42P01', detail: `Key (email)=(${EMAIL}) faltando.`, where: `contexto ${EMAIL}`,
});
/** Erros de infraestrutura do MCP (dublês com e-mail na mensagem e no detail; nenhum dos dois pode ir ao log). */
class CanalOcupadoDuble extends Error { detail = EMAIL; constructor() { super(`canal ocupado ${EMAIL}`); } }
class PrazoVencidoDuble extends Error { detail = EMAIL; constructor() { super(`prazo vencido ${EMAIL}`); } }
class SchemaMcpAusenteDuble extends Error { detail = EMAIL; constructor() { super(`schema ausente ${EMAIL}`); } }
const dublesMcp = (erro: () => unknown) => ({
  '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(erro) },
  '@/lib/http/api-response': carregar('lib/http/api-response.ts', {}),
  '@/lib/integracoes/mcp/admissao': { CanalOcupado: CanalOcupadoDuble },
  '@/lib/db/transacao-com-prazo': { PrazoDaTransacaoVencido: PrazoVencidoDuble },
  '@/lib/integracoes/oauth/postgres': { SchemaMcpAusente: SchemaMcpAusenteDuble },
});
const SEGREDO_WORKER = 's'.repeat(40);
function comAmbiente(t: TestContext, valores: Record<string, string>) {
  const antes = Object.fromEntries(Object.keys(valores).map((k) => [k, process.env[k]]));
  Object.assign(process.env, valores);
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const pedidoDoWorker = (url: string) => new NextRequest(`https://local.test${url}`, { method: 'POST', headers: { 'x-kidmais-worker-secret': SEGREDO_WORKER } });
const SO_NO_STORE = [['cache-control', 'no-store']];
const LOGO = [['cache-control', 'no-store'], ['content-type', 'application/json'], ['x-content-type-options', 'nosniff']];

/**
 * 6a-1 (P2 de registro da r3 e varredura dos 500/503 fixos): cada ramo que engolia a exceção sem linha passa a
 * registrar uma linha sanitizada `<prefixo> falha de serviço (status N)`; a resposta é exatamente a de antes (status,
 * corpo e cabeçalhos escritos à mão a partir do código anterior). Tirar a chamada de qualquer ramo reprova o caso dele.
 */
const REGISTROS_6A1: Array<{
  nome: string; prefixo: string; status: number; cabecalhos: string[][]; corpo: unknown; codigo?: string;
  rodar: (t: TestContext) => Promise<Response> | Response;
}> = [
  {
    nome: 'logo do perfil: 500 inesperado', prefixo: '[Kidmais Perfil API]', status: 500, cabecalhos: LOGO, codigo: '23505',
    corpo: { ok: false, erro: 'Não foi possível preparar a logo.' },
    rodar: () => (carregar('app/api/admin/configuracoes/perfil-empresa/logo/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: falhaDoPg },
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/configuracoes/perfil-empresa/logo', null, 'GET')),
  },
  ...([
    ['CanalOcupado', () => new CanalOcupadoDuble(), 'Não foi possível concluir agora. Tente de novo em instantes.'],
    ['PrazoDaTransacaoVencido', () => new PrazoVencidoDuble(), 'Não foi possível concluir agora. Tente de novo em instantes.'],
    ['SchemaMcpAusente', () => new SchemaMcpAusenteDuble(), null],
  ] as const).flatMap(([nome, erro, mensagem]) => [
    {
      nome: `MCP consentimento: ${nome} (503)`, prefixo: '[Kidmais MCP consentimento]', status: 503, cabecalhos: JSON_NO_STORE,
      corpo: { ok: false, erro: mensagem ?? 'Conexão com assistentes externos indisponível.', codigo: 'INDISPONIVEL' },
      rodar: () => (carregar('app/api/admin/mcp/consentimento/route.ts', dublesMcp(erro)).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/mcp/consentimento?pedido=x', null, 'GET')),
    },
    {
      nome: `MCP conexões: ${nome} (503)`, prefixo: '[Kidmais MCP conexões]', status: 503, cabecalhos: JSON_NO_STORE,
      corpo: { ok: false, erro: mensagem ?? 'Conexões com assistentes ainda não estão disponíveis neste ambiente.', codigo: 'INDISPONIVEL' },
      rodar: () => (carregar('app/api/admin/mcp/conexoes/route.ts', dublesMcp(erro)).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/mcp/conexoes', null, 'GET')),
    },
  ]),
  {
    nome: 'proposta: tabela ausente (42P01 → NAO_INSTALADO)', prefixo: '[Kidmais Proposta API]', status: 503, cabecalhos: JSON_NO_STORE, codigo: '42P01',
    corpo: { ok: false, codigo: 'NAO_INSTALADO', erro: 'O fechamento negociado ainda não está instalado.', detalhes: null },
    rodar: () => (carregar('lib/fechamentos/propostas/http.ts', { '../../http/api-response.ts': carregar('lib/http/api-response.ts', {}) })
      .respostaErroProposta as (e: unknown) => Response)(erroTabelaAusente()),
  },
  {
    nome: 'acessos: tabela ausente (42P01 → PAINEL_INDISPONIVEL)', prefixo: '[Kidmais Acessos API]', status: 503, cabecalhos: JSON_NO_STORE, codigo: '42P01',
    corpo: { ok: false, erro: 'Recurso indisponível neste ambiente: a migration 063 ainda não foi aplicada.', codigo: 'PAINEL_INDISPONIVEL' },
    rodar: () => (carregar('lib/acessos/http.ts', { './erros.ts': parcial({ tabelaAusente }) }).falhar as (e: unknown) => Response)(erroTabelaAusente()),
  },
  {
    nome: 'usuários: tabela ausente (42P01 → CONVITES_INDISPONIVEIS)', prefixo: '[Kidmais Usuários API]', status: 503, cabecalhos: JSON_NO_STORE, codigo: '42P01',
    corpo: { ok: false, erro: 'Convites ainda não estão disponíveis neste ambiente.', codigo: 'CONVITES_INDISPONIVEIS' },
    rodar: () => (carregar('app/api/admin/configuracoes/usuarios/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(erroTabelaAusente) },
      '@/lib/acessos/erros': parcial({ tabelaAusente }),
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/configuracoes/usuarios', null, 'GET')),
  },
  {
    // A linha sai no início do ramo: a recusa do salão (409) não esconde mais a falha de servidor original.
    nome: 'fechamentos: 5xx da revalidação + preferência recusada (mesmo 409)', prefixo: '[Kidmais Fechamentos API]', status: 409,
    cabecalhos: [['content-type', 'application/json']],
    corpo: { ok: false, erro: 'Escolha outro salão.', codigo: 'SALAO_INDISPONIVEL', detalhes: { voltarParaSaloes: true } },
    rodar: () => (carregar('app/api/fechamentos/route.ts', {
      ...dublesDoFechamento({
        revalidar: lancar(() => new ErroDisp503('Horário indisponível.')), buscar: async () => ({ id: 'pacote-1' }), criar: async () => assert.fail('não grava'),
      }),
      '@/lib/db/postgres': { db: () => ({}), withTransaction: async () => ({ resultado: 'RECUSA' }) },
      '@/lib/fechamentos/services': parcial({
        isFechamentoServiceError: () => false,
        salaoIndisponivelE2b: () => ({ message: 'Escolha outro salão.', code: 'SALAO_INDISPONIVEL', details: { voltarParaSaloes: true }, httpStatus: 409 }),
      }),
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', {
      ...FECHAMENTO, configuracaoId: '22222222-2222-4222-8222-222222222222', salaoPreferido: '33333333-3333-4333-8333-333333333333',
    })),
  },
  {
    nome: 'tabela de pacotes pública (HEAD): 503 fixo', prefixo: '[Kidmais Tabela de pacotes]', status: 503, cabecalhos: SO_NO_STORE, codigo: '23505', corpo: null,
    rodar: () => (carregar('app/api/fechamentos/tabela-pacotes/route.ts', { '@/lib/catalogo/documento-publico': { documentoVigente: falhaDoPg } })
      .HEAD as (r: unknown) => Promise<Response>)(new Request('https://local.test/api/fechamentos/tabela-pacotes', { method: 'HEAD' })),
  },
  {
    nome: 'tabela de pacotes pública (GET): 503 fixo', prefixo: '[Kidmais Tabela de pacotes]', status: 503, cabecalhos: JSON_NO_STORE, codigo: '23505',
    corpo: { erro: 'Tabela indisponível no momento.' },
    rodar: () => (carregar('app/api/fechamentos/tabela-pacotes/route.ts', { '@/lib/catalogo/documento-publico': { lerPdfVigente: falhaDoPg } })
      .GET as (r: unknown) => Promise<Response>)(new Request('https://local.test/api/fechamentos/tabela-pacotes')),
  },
  {
    nome: 'resumo diário de oportunidades (worker): 500 fixo', prefixo: '[Kidmais Resumo de oportunidades]', status: 500, cabecalhos: JSON_NO_STORE, codigo: '23505',
    corpo: { ok: false, codigo: 'RESUMO_FALHOU' },
    rodar: (t) => {
      comAmbiente(t, { OPORTUNIDADES_RESUMO_SECRET: SEGREDO_WORKER, OPORTUNIDADES_RESUMO_EMAIL: 'true' });
      return (carregar('app/api/integracoes/oportunidades/resumo/route.ts', {
        '@/lib/integracoes/gupshup/webhook': { secretMatches: (a: string, b: string) => a === b },
        '@/lib/oportunidades/resumo': { enviarResumosDiarios: falhaDoPg },
      }).POST as (r: unknown) => Promise<Response>)(pedidoDoWorker('/api/integracoes/oportunidades/resumo'));
    },
  },
  {
    nome: 'avisos do comprovante (worker): 500 fixo', prefixo: '[Kidmais Avisos do comprovante]', status: 500, cabecalhos: JSON_NO_STORE, codigo: '23505',
    corpo: { ok: false, codigo: 'AVISOS_FALHARAM' },
    rodar: (t) => {
      comAmbiente(t, { PRE_RESERVA_COMPROVANTE_AVISOS_SECRET: SEGREDO_WORKER });
      return (carregar('app/api/integracoes/pre-reserva/comprovantes/avisos/route.ts', {
        '@/lib/integracoes/gupshup/webhook': { secretMatches: (a: string, b: string) => a === b },
        '@/lib/pre-reserva/comprovante-avisos': { processarAvisosComprovantes: falhaDoPg },
      }).POST as (r: unknown) => Promise<Response>)(pedidoDoWorker('/api/integracoes/pre-reserva/comprovantes/avisos'));
    },
  },
  {
    nome: 'pesquisa de satisfação: catch-all 500', prefixo: '[satisfacao]', status: 500, cabecalhos: PUBLICOS, codigo: '23505',
    corpo: { ok: false, erro: 'Não foi possível concluir agora. Tente de novo em instantes.', codigo: 'ERRO_INTERNO' },
    rodar: () => (carregar('lib/satisfacao/http.ts', { './erros.ts': parcial({ isSatisfacaoError: () => false }) }).falharPublico as (e: unknown) => Response)(erroDoPg()),
  },
  {
    nome: 'meu pedido: catch-all 503', prefixo: '[Meu pedido]', status: 503, cabecalhos: PUBLICOS, codigo: '23505',
    corpo: { ok: false, codigo: 'PRE_RESERVA_INDISPONIVEL', erro: 'Meu pedido está indisponível no momento.' },
    rodar: () => (carregar('lib/pre-reserva/http-familia.ts', {
      '../area-familia/http.ts': parcial({
        leituraPermitida: () => true,
        responderArea: (c: unknown, s: number) => NextResponse.json(c, { status: s, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive' } }),
      }),
      '../http/limite-publico.ts': { limitarPublico: async () => null },
      './meu-pedido.ts': { exigirSchemaMeuPedido: falhaDoPg },
      '../comercial/pacotes-admin.ts': { PacoteAdminError },
    }).rotaMeuPedido as (r: unknown, e: unknown) => Promise<Response>)(pedidoJson('/api/meu-pedido', null, 'GET'), async () => assert.fail('não executa')),
  },
];

for (const ramo of REGISTROS_6A1) {
  test(`6a-1 ${ramo.nome}: uma linha sanitizada; status, corpo e cabeçalhos de antes`, async (t) => {
    const linhas = capturar(t);
    const resposta = await ramo.rodar(t);
    assert.equal(resposta.status, ramo.status);
    assert.deepEqual([...resposta.headers], ramo.cabecalhos);
    if (ramo.corpo === null) assert.equal(await resposta.text(), '');
    else assert.deepEqual(await resposta.json(), ramo.corpo);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    const status = ramo.status === 409 ? 503 : ramo.status;
    assert.ok(linhas[0].startsWith(`${ramo.prefixo} falha de serviço (status ${status}) {`), linhas[0]);
    assert.ok(!linhas[0].includes(EMAIL) && !/Key \(email\)|faltando|\n\s+at /.test(linhas[0]), linhas[0]);
    if (ramo.codigo) assert.ok(linhas[0].includes(`"codigo":"${ramo.codigo}"`), linhas[0]);
  });
}

/**
 * Varredura de app/api e lib/**\/http*.ts: todo `status` tirado do próprio erro (httpStatus/status) num retorno tem
 * registrarFalhaDeServico logo antes (até 12 linhas). As exceções são as listadas no README (observabilidade 6a).
 */
test('varredura: ramo que devolve o status do erro registra a falha de serviço; exceções nomeadas', () => {
  const { readdirSync } = req('node:fs') as typeof import('node:fs');
  const andar = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = `${d}/${e.name}`;
    return e.isDirectory() ? andar(p) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
  const arquivos = [...andar('app/api'), ...andar('lib').filter((p) => /\/http[^/]*\.ts$/.test(p))];
  const statusDoErro = /status:\s*(error|erro|e)\.(httpStatus|status)\b|,\s*(error|erro|e|conhecido)\.(httpStatus|status)\)/;
  // Recusa montada pela própria rota (salão da preferência, sempre 409) e conversões para erro 4xx (throw, não resposta).
  const EXCECOES = [/salaoIndisponivelE2b|detalhes: erro\.details \}, \{ status: erro\.httpStatus \}/, /^\s*throw new|throw new InteligenciaError/];
  const faltando: string[] = [];
  for (const arquivo of arquivos) {
    const linhas = readFileSync(arquivo, 'utf8').split('\n');
    linhas.forEach((linha, i) => {
      if (!statusDoErro.test(linha) || EXCECOES.some((r) => r.test(linha))) return;
      if (!linhas.slice(Math.max(0, i - 12), i + 1).some((l) => l.includes('registrarFalhaDeServico'))) faltando.push(`${arquivo}:${i + 1}: ${linha.trim()}`);
    });
  }
  assert.deepEqual(faltando, []);
});

for (const funil of FUNIS) {
  test(`funil ${funil.nome}: linha sanitizada com o mesmo erro do pg; resposta de antes`, async (t) => {
    const linhas = capturar(t);
    const r = await funil.rodar();
    if (funil.status !== undefined) {
      const resposta = r as Response;
      assert.equal(resposta.status, funil.status);
      assert.equal(semCache(resposta), funil.cache);
      assert.deepEqual(await resposta.json(), funil.corpo);
    }
    semDadoDoPg(linhas);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    assert.ok(linhas[0].startsWith(funil.prefixo), linhas[0]);
  });
}

/**
 * r4 (Astra 0/1/4/1): os catch-alls que imprimiam `error.name`/`error.code` sem validação passam pelo sanitizador
 * (prefixo mantido). O erro hostil tem `code` objeto com `detail`, `name` com CPF e mensagem com e-mail: nada disso sai.
 */
const CPF_FORMATADO = '123.456.789-09';
const erroHostil = () => Object.assign(new Error(`falhou para ${EMAIL}`), { name: CPF_FORMATADO, code: { detail: `Key (email)=(${EMAIL})` } });
/**
 * 6b-2b: `[Festa]` e `[UsuariosAdmin]` passaram ao logger (evento "erro não tratado", erro na chave `erro`, contexto da
 * rota em volta); `[acessos]` (lib, fora do piloto) continua como antes. `pelaTabela` diz em qual dos dois formatos.
 */
const CATCH_ALLS_R4: Array<{ nome: string; prefixo: string; status: number; corpo: unknown; pelaTabela?: true; rodar: () => Promise<Response> | Response }> = [
  {
    nome: 'festas: 500 genérico', prefixo: '[Festa] erro não tratado', pelaTabela: true, status: 500, corpo: { ok: false, erro: 'Não foi possível concluir a operação.' },
    rodar: () => (carregar('app/api/admin/festas/route.ts', { '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(erroHostil), tokenAdmin: () => 't' } })
      .GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/festas', null, 'GET')),
  },
  {
    nome: 'usuários: 500 genérico', prefixo: '[UsuariosAdmin] erro não tratado', pelaTabela: true, status: 500, corpo: { ok: false, erro: 'Não foi possível concluir a operação.' },
    rodar: () => (carregar('app/api/admin/configuracoes/usuarios/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(erroHostil) },
      '@/lib/acessos/erros': parcial({ tabelaAusente }),
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/admin/configuracoes/usuarios', null, 'GET')),
  },
  {
    nome: 'acessos: erro não tratado', prefixo: '[acessos] erro não tratado', status: 500,
    corpo: { ok: false, erro: 'Não foi possível concluir a operação. Nada foi alterado além do que a tela mostrar.', codigo: 'ERRO_INTERNO' },
    rodar: () => (carregar('lib/acessos/http.ts', { './erros.ts': parcial({ tabelaAusente }) }).falhar as (e: unknown) => Response)(erroHostil()),
  },
];
for (const caso of CATCH_ALLS_R4) {
  test(`r4 ${caso.nome}: linha pelo sanitizador (code objeto com detail, name com CPF); resposta igual`, async (t) => {
    const linhas = capturar(t);
    const resposta = await caso.rodar();
    assert.equal(resposta.status, caso.status);
    assert.deepEqual(await resposta.json(), caso.corpo);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    assert.ok(linhas[0].startsWith(`${caso.prefixo} {`), linhas[0]);
    // r5: sem mensagem. Sem `onde` também: o cabeçalho da pilha leva o name com CPF, que não é identificador, então
    // a pilha inteira é recusada.
    const dados = JSON.parse(linhas[0].slice(linhas[0].indexOf('{')));
    if (caso.pelaTabela) {
      assert.deepEqual(semContexto(dados), { erro: { nome: 'Error' } });
    } else {
      assert.deepEqual(dados, { nome: 'Error' });
    }
    assert.ok(!/fulano|123\.456|Key \(email\)|object Object|falhou/.test(linhas[0]), linhas[0]);
  });
}

test('r4 configuração ausente (pepper da área da família): uma linha com código fixo, sem segredo; mesma resposta', async (t) => {
  const linhas = capturar(t);
  const api = carregar('lib/http/api-response.ts', {});
  const rota = carregar('app/api/admin/festas/[festaId]/area-familia/route.ts', {
    '@/lib/area-familia/http': { areaFamiliaLigada: () => true, pepperIdentidade: () => undefined },
    '@/lib/http/api-response': api,
    '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({ usuarioId: 'u' }) },
  });
  const resposta = await (rota.POST as (r: unknown, c: unknown) => Promise<Response>)(
    pedidoJson('/api/admin/festas/f/area-familia', { acao: 'DESCONECTAR_TODOS' }), { params: Promise.resolve({ festaId: 'f' }) });
  const antes = (api.jsonNoStore as (d: unknown, i: unknown) => Response)({ ok: false, erro: 'Indisponível agora.', codigo: 'CONFIGURACAO_INDISPONIVEL' }, { status: 503 });
  assert.equal(resposta.status, 503);
  assert.deepEqual([...resposta.headers], [...antes.headers]);
  assert.deepEqual(await resposta.json(), await antes.json());
  // 6b-2b: status e código saíram do texto para chaves próprias (evento "configuração ausente").
  assert.equal(linhas.length, 1, linhas.join('\n'));
  assert.deepEqual(semContexto(camposDaLinha(linhas[0], '[Kidmais Área da família] configuração ausente')), { status: 503, codigo: 'CONFIGURACAO_INDISPONIVEL' });
});

/** 6b-2b: JSON de uma linha do logger, depois de conferir que ela começa por `<prefixo> <evento> {`. */
function camposDaLinha(linha: string, prefixoEvento: string): Record<string, unknown> {
  assert.ok(linha.startsWith(`${prefixoEvento} {`), linha);
  return JSON.parse(linha.slice(prefixoEvento.length + 1)) as Record<string, unknown>;
}
/** Tira req, rota e empresa (do contexto aberto por rota(); conferidos nos testes de lib/log) e confere os nomes. */
function semContexto(dados: Record<string, unknown>): Record<string, unknown> {
  const { req, rota, empresa, ...resto } = dados;
  if (req !== undefined) assert.match(String(req), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  if (rota !== undefined) assert.match(String(rota), /^\/api\//);
  if (empresa !== undefined) assert.ok(empresa === null || /^[0-9a-f-]{36}$/.test(String(empresa)));
  return resto;
}

test('r5 configuração ausente (segredo do Marketing simulado): uma linha de código fixo por resposta; mesma resposta', async (t) => {
  const antes = process.env.MARKETING_SIMULADO_CALLBACK_SECRET;
  delete process.env.MARKETING_SIMULADO_CALLBACK_SECRET;
  t.after(() => { if (antes !== undefined) process.env.MARKETING_SIMULADO_CALLBACK_SECRET = antes; });
  const linhas = capturar(t);
  const rota = carregar('app/api/integracoes/marketing/simulado/status/route.ts', {});
  for (let i = 0; i < 3; i++) {
    const resposta = await (rota.POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/integracoes/marketing/simulado/status', {}));
    assert.equal(resposta.status, 503);
    assert.deepEqual([...resposta.headers], [['cache-control', 'no-store'], ['content-type', 'application/json'], ['x-robots-tag', 'noindex']]);
    assert.deepEqual(await resposta.json(), { ok: false, codigo: 'INDISPONIVEL' });
  }
  assert.equal(linhas.length, 3, '3 respostas 503 = 3 linhas');
  for (const linha of linhas) {
    assert.deepEqual(semContexto(camposDaLinha(linha, '[marketing-simulado] configuração ausente')), { status: 503, codigo: 'INDISPONIVEL' });
  }
});

test('r5 disponibilidade: fila cheia (503) e cancelamentos (500) com uma linha de motivo fixo por resposta; respostas iguais', async (t) => {
  const linhas = capturar(t);
  const CANCELADA = new Error('cancelada');
  const rota = (entrarPedido: () => unknown, convidados: () => unknown = () => { throw CANCELADA; }) => carregar('app/api/disponibilidade/route.ts', {
    '@/lib/disponibilidade/limite-consultas': { limiteDaDisponibilidade: { entrarPedido }, consultaCancelada: (e: unknown) => e === CANCELADA },
    '@/lib/fechamentos/convidados-consulta': { convidadosDaConsulta: convidados },
    '@/lib/http/limite-publico': { limitarPublico: async () => null, carregarEmpresasAtivasPor: async () => [] },
  }).GET as (r: unknown) => Promise<Response>;
  const url = 'https://local.test/api/disponibilidade?data=2027-01-10';
  // Fila cheia: rajada de 3 recusas = 3 linhas (sem limitador, r5).
  const cheia = rota(() => null);
  for (let i = 0; i < 3; i++) {
    const r = await cheia(new NextRequest(url));
    assert.equal(r.status, 503);
    assert.deepEqual([...r.headers], [['cache-control', 'no-store'], ['content-type', 'application/json'], ['retry-after', '5']]);
    assert.equal(((await r.json()) as { codigo: string }).codigo, 'DISPONIBILIDADE_OCUPADA');
  }
  // Cancelado antes da admissão e cancelado durante a consulta: 500 de sempre, uma linha de motivo fixo cada.
  const pedido = { executor: () => ({}), encerrar: () => {} };
  const cancelada = rota(() => pedido);
  const abortado = new AbortController();
  abortado.abort();
  for (const r of [await cancelada(new NextRequest(url, { signal: abortado.signal })), await cancelada(new NextRequest(url))]) {
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { ok: false, erro: 'Não foi possível consultar a disponibilidade agora. Tente novamente.', codigo: 'ERRO_CONSULTA_DISPONIBILIDADE' });
  }
  // 6b-2b: evento "recusa"; o motivo (enumeração da tabela), o status e o código saíram do texto para chaves próprias.
  assert.deepEqual(linhas.map((l) => semContexto(camposDaLinha(l, '[Kidmais Disponibilidade API] recusa'))), [
    { motivo: 'fila cheia', status: 503, codigo: 'DISPONIBILIDADE_OCUPADA' },
    { motivo: 'fila cheia', status: 503, codigo: 'DISPONIBILIDADE_OCUPADA' },
    { motivo: 'fila cheia', status: 503, codigo: 'DISPONIBILIDADE_OCUPADA' },
    { motivo: 'pedido cancelado antes da admissão', status: 500 },
    { motivo: 'consulta cancelada pelo cliente', status: 500 },
  ]);
  // Erro real da consulta: continua a linha própria (sem duplicar com a de recusa).
  linhas.length = 0;
  const falha = await rota(() => pedido, () => { throw erroDoPg(); })(new NextRequest(url));
  assert.equal(falha.status, 500);
  assert.equal(linhas.length, 1, linhas.join('\n'));
  assert.ok(linhas[0].startsWith('[Kidmais Disponibilidade API] erro não tratado {'), linhas[0]);
});

/** r5 P2: 5xx montado pelo serviço do webhook (sem segredo/configuração) sai com linha de motivo fixo; a resposta é a MESMA instância. */
const WEBHOOKS_R5 = [
  { nome: 'Resend', arquivo: 'app/api/integracoes/resend/webhook/route.ts', modulo: '@/lib/assinatura/renovacao-entrega', funcao: 'receberWebhookResend', prefixo: '[Resend webhook]' },
  { nome: 'Asaas', arquivo: 'app/api/integracoes/asaas/webhook/route.ts', modulo: '@/lib/assinatura/webhook-asaas', funcao: 'receberWebhookAsaas', prefixo: '[Asaas webhook]' },
] as const;
for (const w of WEBHOOKS_R5) {
  test(`r5 webhook ${w.nome}: sem configuração (503 do serviço) e com exceção, uma linha em cada; resposta igual`, async (t) => {
    const linhas = capturar(t);
    const doServico = new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    const semConfig = carregar(w.arquivo, { [w.modulo]: { [w.funcao]: async () => doServico } });
    const r1 = await (semConfig.POST as (r: unknown) => Promise<Response>)(new Request('https://local.test/webhook', { method: 'POST', body: '{}' }));
    assert.equal(r1, doServico, 'a mesma instância devolvida pelo serviço');
    // 6b-2b: o status saiu do texto para a chave `status`.
    assert.equal(linhas.length, 1, linhas.join('\n'));
    assert.deepEqual(semContexto(camposDaLinha(linhas[0], `${w.prefixo} serviço respondeu`)), { status: 503 });
    // 2xx/4xx do serviço: nenhuma linha.
    linhas.length = 0;
    for (const status of [200, 401]) {
      const ok = new Response(null, { status });
      assert.equal(await (carregar(w.arquivo, { [w.modulo]: { [w.funcao]: async () => ok } }).POST as (r: unknown) => Promise<Response>)(new Request('https://local.test/webhook', { method: 'POST', body: '{}' })), ok);
    }
    assert.deepEqual(linhas, []);
    // Exceção: o 500 de sempre e uma linha sanitizada (sem a mensagem nem o detail do pg).
    const comErro = carregar(w.arquivo, { [w.modulo]: { [w.funcao]: lancar(erroDoPg) } });
    const r2 = await (comErro.POST as (r: unknown) => Promise<Response>)(new Request('https://local.test/webhook', { method: 'POST', body: '{}' }));
    assert.equal(r2.status, 500);
    assert.deepEqual([...r2.headers], [['cache-control', 'no-store']]);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    const linha = (linhas as string[])[0];
    assert.ok(linha.startsWith(`${w.prefixo} falha ao registrar {`), linha);
    semDadoDoPg(linhas);
  });
}

test('r5 P2 pool das origens: código vindo do sanitizador (SQLSTATE sai; CPF e objeto viram "sem código"), prefixo mantido', (t) => {
  const linhas = capturar(t);
  const falso = { ouvinte: null as null | ((e: Error) => void), on(_e: 'error', o: (e: Error) => void) { this.ouvinte = o; } };
  observarErrosDoPool(falso);
  falso.ouvinte!(Object.assign(new Error(`terminating connection ${EMAIL}`), { code: '57P01' }));
  falso.ouvinte!(Object.assign(new Error('x'), { code: '123.456.789-09' }));
  falso.ouvinte!(Object.assign(new Error('x'), { code: { detail: EMAIL } }));
  falso.ouvinte!(new Error('x'));
  assert.deepEqual(linhas, [
    '[pagina-embutida] conexão parada do pool das origens caiu (57P01)',
    '[pagina-embutida] conexão parada do pool das origens caiu (sem código)',
    '[pagina-embutida] conexão parada do pool das origens caiu (sem código)',
    '[pagina-embutida] conexão parada do pool das origens caiu (sem código)',
  ]);
});

// r6 P1: as rotas de leitura da IA passam o erro ao console só pelo sanitizador comum (name não textual com detail e
// código com CPF embutido não chegam ao console); a resposta HTTP é a de antes.
const ROTAS_IA_R6 = [
  { arquivo: 'app/api/admin/inteligencia/tabela-precos/route.ts', falhou: '[Kidmais IA] leitura da tabela falhou', indisponivel: '[Kidmais IA] leitura da tabela indisponível', erro: 'Não foi possível ler a tabela agora.' },
  { arquivo: 'app/api/admin/inteligencia/modelo-contrato/route.ts', falhou: '[Kidmais IA] leitura do contrato falhou', indisponivel: '[Kidmais IA] leitura do contrato indisponível', erro: 'Não foi possível ler o contrato agora.' },
];
// 6b-2b: a linha vai inteira num argumento só (registrar), com o erro sanitizado na chave `erro` e o status em `status`.
for (const rota of ROTAS_IA_R6) {
  test(`r6 P1 ${rota.arquivo}: name não textual e código com CPF não chegam ao console; resposta igual`, async (t) => {
    const argumentos: unknown[][] = [];
    t.mock.method(console, 'error', (...args: unknown[]) => { argumentos.push(args); });
    const jsonNoStore = (d: unknown, init?: ResponseInit) => { const r = NextResponse.json(d, init); r.headers.set('Cache-Control', 'no-store'); return r; };
    const comErro = (erro: () => unknown) => carregar(rota.arquivo, {
      '@/lib/importacao-contrato/multipart': { criarSemaforo: () => ({ tentar: () => () => {} }), TEMPO_PADRAO: {}, lerMultipartLimitado: async () => ({ ok: false }), limitesUpload: () => ({}) },
      '@/lib/http/api-response': { jsonNoStore },
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: lancar(erro) },
    }).POST as (r: unknown) => Promise<Response>;
    const pedido = () => new NextRequest('https://local.test/api/admin/inteligencia/x', { method: 'POST' });
    // name = array com detail: RegExp.test aprovaria ("Error"), e o console receberia o array.
    const nomeArray = Object.assign(new Error(`falhou ${EMAIL}`), { name: Object.assign(['Error'], { detail: EMAIL }), code: `ERRO_${'12345678901'}` });
    const r1 = await (comErro(() => nomeArray))(pedido());
    assert.equal(r1.status, 500);
    assert.deepEqual([...r1.headers].filter(([k]) => k === 'cache-control'), [['cache-control', 'no-store']]);
    assert.deepEqual(await r1.json(), { ok: false, erro: rota.erro, codigo: 'ERRO_INTERNO' });
    assert.equal(argumentos.length, 1);
    assert.equal(argumentos[0].length, 1, 'um argumento só: a linha inteira');
    assert.equal(typeof argumentos[0][0], 'string', 'só string vai ao console, nunca o valor original');
    const d1 = semContexto(camposDaLinha(argumentos[0][0] as string, rota.falhou));
    assert.deepEqual(Object.keys(d1), ['erro']);
    assert.deepEqual(semOnde(d1.erro), { nome: 'Error' });
    assert.ok(!format(...argumentos[0]).includes(EMAIL) && !format(...argumentos[0]).includes('12345678901'), format(...argumentos[0]));
    // 5xx conhecido com código que embute CPF: a resposta continua a mesma; o log não leva o código.
    argumentos.length = 0;
    const conhecido = Object.assign(new Error('Inteligência desligada.'), { code: 'IA_12345678901', httpStatus: 503 });
    const r2 = await (comErro(() => conhecido))(pedido());
    assert.equal(r2.status, 503);
    assert.deepEqual(await r2.json(), { ok: false, erro: 'Inteligência desligada.', codigo: 'IA_12345678901' });
    assert.equal(argumentos.length, 1);
    assert.equal(argumentos[0].length, 1, 'um argumento só: a linha inteira');
    const d2 = semContexto(camposDaLinha(argumentos[0][0] as string, rota.indisponivel));
    assert.deepEqual(Object.keys(d2), ['status', 'erro']);
    assert.equal(d2.status, 503);
    assert.deepEqual(semOnde(d2.erro), { nome: 'Error' });
    assert.ok(!format(...argumentos[0]).includes('12345678901'), format(...argumentos[0]));
    // 4xx conhecido: sem linha.
    argumentos.length = 0;
    const r3 = await (comErro(() => Object.assign(new Error('Sessão expirada.'), { code: 'SESSAO_EXPIRADA', httpStatus: 401 })))(pedido());
    assert.equal(r3.status, 401);
    assert.deepEqual(argumentos, []);
  });
}
function semOnde(erro: unknown) {
  const s = { ...(erro as Record<string, unknown>) };
  delete s.onde;
  return s;
}

// r6 P2: 503 montados pela rota da área da família (pepper ausente, envio de código desligado, migration ausente):
// uma linha de motivo fixo por resposta; corpo e cabeçalhos iguais aos de responderArea; 4xx sem linha.
test('r6 P2 área da família: uma linha de motivo fixo por 503 montado pela rota; resposta igual; 4xx sem linha', async (t) => {
  const linhas = capturar(t);
  const http = carregar('lib/area-familia/http.ts', {}) as Record<string, unknown> & {
    responderArea: (c: unknown, s?: number) => Response;
  };
  const tokens = { '@/lib/area-familia/tokens': { CODIGO_EMPRESA_AREA: /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/ } };
  const rota = (arquivo: string, ajustes: Record<string, unknown>) => carregar(arquivo, {
    ...tokens, '@/lib/area-familia/http': { ...http, areaFamiliaLigada: () => true, origemPublicaValida: () => true, ...ajustes },
  }).POST as (r: unknown, c: unknown) => Promise<Response>;
  const contexto = { params: Promise.resolve({ empresa: 'buffet-x' }) };
  const pedido = () => new Request('https://local.test/b/buffet-x/minha-festa/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const igual = async (r: Response, codigo: string, erro: string) => {
    const esperado = http.responderArea({ ok: false, erro, codigo }, 503);
    assert.equal(r.status, 503);
    assert.deepEqual([...r.headers].sort(), [...esperado.headers].sort());
    assert.deepEqual(await r.json(), await esperado.json());
  };
  const iniciar = 'app/b/[empresa]/minha-festa/api/iniciar/route.ts';
  const CODIGO_OFF = 'O envio de código está indisponível agora. Tente mais tarde.';
  await igual(await rota(iniciar, { pepperIdentidade: () => null, codigoIndisponivel: () => false })(pedido(), contexto), 'CODIGO_INDISPONIVEL', CODIGO_OFF);
  await igual(await rota(iniciar, { pepperIdentidade: () => 'p', codigoIndisponivel: () => true })(pedido(), contexto), 'CODIGO_INDISPONIVEL', CODIGO_OFF);
  for (const arquivo of ['confirmar']) {
    await igual(await rota(`app/b/[empresa]/minha-festa/api/${arquivo}/route.ts`, { pepperIdentidade: () => null })(pedido(), contexto), 'INDISPONIVEL', 'Indisponível agora. Tente mais tarde.');
  }
  // 6b-2c: linha do logger; o motivo (tipo fechado MotivoIndisponivelArea) e o status saíram do texto para as chaves.
  // req/rota/empresa (do contexto, se houver) ficam de fora da comparação.
  const semCtx = (l: string) => {
    const resto = JSON.parse(l.slice(l.indexOf('{'))) as Record<string, unknown>;
    for (const chave of ['req', 'rota', 'empresa']) delete resto[chave];
    return `${l.slice(0, l.indexOf('{'))}${JSON.stringify(resto)}`;
  };
  assert.deepEqual(linhas.map(semCtx), [
    '[Kidmais Área da família] indisponível {"motivo":"pepper da identidade ausente","status":503}',
    '[Kidmais Área da família] indisponível {"motivo":"envio de código indisponível","status":503}',
    '[Kidmais Área da família] indisponível {"motivo":"pepper da identidade ausente","status":503}',
  ]);
  // 4xx (origem recusada) não registra.
  linhas.length = 0;
  const r403 = await rota(iniciar, { origemPublicaValida: () => false, pepperIdentidade: () => null })(pedido(), contexto);
  assert.equal(r403.status, 403);
  assert.deepEqual(linhas, []);
  // Toda resposta 503 das sete rotas: ou passa por indisponivelArea (motivo fixo), ou é a única do catch, que já
  // registra o erro sanitizado logo antes.
  for (const nome of ['acao', 'confirmar', 'documento', 'iniciar', 'pix', 'sair', 'trocar']) {
    const fonte = readFileSync(`app/b/[empresa]/minha-festa/api/${nome}/route.ts`, 'utf8');
    // C2 (21/12/2026): no máximo uma por handler exportado (a rota do Pix tem GET e POST, cada um com o seu catch);
    // cada linha é conferida pela própria posição (linhas iguais em handlers diferentes).
    const handlers = (fonte.match(/^export const (GET|POST|PUT|PATCH|DELETE)\b/gm) ?? []).length || 1;
    const posicoes: number[] = [];
    let desloc = 0;
    for (const l of fonte.split('\n')) {
      if (/\b50\d\)/.test(l) && !l.includes('indisponivelArea(')) posicoes.push(desloc);
      desloc += l.length + 1;
    }
    assert.ok(posicoes.length <= handlers, `${nome}: ${posicoes.length} respostas 5xx sem motivo fixo para ${handlers} handler(s)`);
    for (const i of posicoes) {
      const antes = fonte.slice(fonte.lastIndexOf('} catch (error) {', i), i);
      assert.match(antes, /registrar\("\[Kidmais Área da família\]", "[^"]+", \{ erro: error \}, "erro"\);/, `${nome}: 5xx sem linha`);
    }
  }
  for (const [nome, motivo] of [['acao', 'ações da família indisponíveis - migration 125 ausente'], ['trocar', 'troca de festa indisponível - migration 156 ausente']]) {
    assert.ok(readFileSync(`app/b/[empresa]/minha-festa/api/${nome}/route.ts`, 'utf8').includes(`indisponivelArea("${motivo}"`), nome);
  }
});

// Observabilidade 6b-1: os três funis da 6a ganham req, rota e empresa quando há contexto; prefixo e texto não mudam.
test('6b-1: linha do onRequestError leva req só do cabeçalho no formato exato; sem id, idêntica à da 6a', () => {
  const ID = '0f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b';
  const contexto = { routePath: '/api/clientes/[id]', routeType: 'route' };
  const erro = Object.assign(new Error('x'), { digest: 'abc' });
  const base = linhaDoErroDaRequisicao(erro, { path: '/api/clientes/1', method: 'GET' }, contexto);
  const comId = linhaDoErroDaRequisicao(erro, { path: '/api/clientes/1', method: 'GET', headers: { 'x-kidmais-requisicao': ID } }, contexto);
  assert.equal(comId, base.replace('"tipo":"route",', () => `"tipo":"route","req":"${ID}",`));
  const comHeaders = linhaDoErroDaRequisicao(erro, { method: 'GET', headers: new Headers({ 'x-kidmais-requisicao': ID }) }, contexto);
  assert.ok(comHeaders.includes(`"req":"${ID}"`), comHeaders);
  for (const ruim of ['texto livre', ID.toUpperCase(), `${ID} x`, 'fulano@exemplo.com', '', 12])
    assert.equal(linhaDoErroDaRequisicao(erro, { path: '/api/clientes/1', method: 'GET', headers: { 'x-kidmais-requisicao': ruim } }, contexto), base, String(ruim));
});

test('6b-1 r1: rota do onRequestError: modelo do contexto aberto; senão routePath do Next; marcador só sem os dois', async () => {
  const ID = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
  const { comContexto } = await import('../log/contexto.ts');
  const erro = Object.assign(new Error('x'), { digest: 'abc' });
  const pedido = { path: '/api/x/cliente-sintetico', method: 'GET' };
  const rotaDe = (linha: string) => JSON.parse(linha.slice(linha.indexOf('{'), linha.indexOf(',"erro":')) + '}').rota;
  const dentro = (contexto: { routePath?: unknown; routeType?: unknown }) =>
    comContexto({ req: ID, rota: '/api/x/[id]', metodo: 'GET' }, () => linhaDoErroDaRequisicao(erro, pedido, contexto));
  // Dentro do contexto, sem routePath: o modelo do contexto (antes saía o marcador).
  assert.equal(rotaDe(dentro({ routeType: 'route' })), '/api/x/[id]');
  // Dentro do contexto, com routePath do Next: continua o do contexto (só escolhe a fonte, não normaliza).
  assert.equal(rotaDe(dentro({ routePath: '/api/x/[id]/route', routeType: 'route' })), '/api/x/[id]');
  // Fora do contexto: routePath validado do Next, como chega; inválido ou ausente, o marcador.
  assert.equal(rotaDe(linhaDoErroDaRequisicao(erro, pedido, { routePath: '/api/x/[id]/route' })), '/api/x/[id]/route');
  assert.equal(rotaDe(linhaDoErroDaRequisicao(erro, pedido, { routePath: '/api/clientes/12345678901' })), '<sem modelo>');
  assert.equal(rotaDe(linhaDoErroDaRequisicao(erro, pedido, {})), '<sem modelo>');
  for (const l of [dentro({}), linhaDoErroDaRequisicao(erro, pedido, {})]) assert.ok(!l.includes('cliente-sintetico'), l);
});

test('6b-1: dentro de rota(), falha de serviço e erro não tratado ganham o terceiro argumento com req, rota e empresa', async (t) => {
  const linhas = capturar(t);
  const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
  const EMPRESA = 'aaaaaaaa-0000-4000-8000-00000000000a';
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {}) as { apiErrorResponse: (e: unknown) => Response };
  const { anotarEmpresa } = await import('../log/contexto.ts');
  const pedido = new Request('http://teste.local/api/x/123?email=fulano@exemplo.com', { headers: { 'x-kidmais-requisicao': ID } });
  const r = await rotaObservada.rota<(req: Request) => Promise<Response>>('/api/x/[id]', async () => {
    anotarEmpresa(EMPRESA);
    registrarFalhaDeServico('[Kidmais Teste]', erroDoPg(), 503);
    return apiErrorResponse(erroDoPg());
  })(pedido);
  assert.equal(r.status, 500);
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 2);
  const campos = `{"req":"${ID}","rota":"/api/x/[id]","empresa":"${EMPRESA}"}`;
  assert.ok(linhas[0].startsWith('[Kidmais Teste] falha de serviço (status 503) {') && linhas[0].endsWith(`} ${campos}`), linhas[0]);
  assert.match(linhas[1], new RegExp(`^\\[Kidmais CRM API\\] erro não tratado \\(ref [0-9A-F]{8}\\) \\{.*\\} ${campos.replace(/[[\]]/g, '\\$&')}$`));
  for (const l of linhas) assert.ok(!l.includes('/api/x/123') && !l.includes('email='), l);
  // Fora de rota(), as mesmas chamadas não levam o terceiro argumento (linha da 6a).
  linhas.length = 0;
  registrarFalhaDeServico('[Kidmais Teste]', erroDoPg(), 503);
  apiErrorResponse(erroDoPg());
  assert.ok(linhas.every((l) => l.endsWith('}') && !l.includes('"req"')), linhas.join('\n'));
});
