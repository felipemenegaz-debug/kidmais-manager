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
import { exportarPacoteCompleto } from '../exportacao/servico.ts';
import { respostaDeErroAtendimento } from '../whatsapp/atendimento/erros.ts';
import { closeDatabasePool, db, observarErrosDoPool } from '../db/postgres.ts';
// Namespace: no código anterior à 6a o export não existia, e cada teste falha sozinho em vez de o arquivo não carregar.
import * as instrumentacao from '../../instrumentation.ts';

const req = createRequire(import.meta.url);
const { NextRequest, NextResponse } = req('next/server') as typeof import('next/server');
// Pelo namespace: no código anterior à r2 estes exports não existiam, e cada teste falha sozinho.
const { copiaSeguraDoErro, protegerConsoleDeErros, registrarFalhaDeServico, ROTA_SEM_MODELO } = errosDoServidor as Partial<typeof errosDoServidor> as typeof errosDoServidor;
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

test('cópia segura do erro: mesmo protótipo, nome, código, digest e marca do React; mensagem mascarada; sem detail/where; original intacto', () => {
  const original = Object.assign(erroDoPg(), { digest: 'abc123', $$typeof: Symbol.for('react.postpone') });
  original.message = `falhou para ${EMAIL} e 98765 4321`;
  const copia = copiaSeguraDoErro(Object.assign(original, { cause: Object.assign(new Error(`causa ${EMAIL}`), { detail: EMAIL }) }));
  assert.ok(copia instanceof Error);
  assert.equal(Object.getPrototypeOf(copia), Object.getPrototypeOf(original));
  assert.equal((copia as { $$typeof?: symbol }).$$typeof, Symbol.for('react.postpone'), 'o filtro de postpone do Next continua reconhecendo');
  const impresso = format(copia);
  assert.ok(!impresso.includes(EMAIL) && !impresso.includes('98765') && !/detail|where|hint|internalQuery/.test(impresso), impresso);
  assert.match(impresso, /code: '23505'/);
  assert.match(impresso, /constraint: 'clientes_email_uk'/);
  assert.match(impresso, /digest: 'abc123'/);
  assert.match(impresso, /\n\s+at /, 'os quadros da pilha (arquivo:linha) ficam');
  assert.equal((original as { detail?: string }).detail, `Key (email)=(${EMAIL}) already exists.`, 'o original não é mutado');
  const agregado = copiaSeguraDoErro(new AggregateError([erroDoPg(), `texto ${EMAIL}`], 'varios'));
  assert.ok(!format(agregado).includes(EMAIL), format(agregado));
  const hostil = Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => copiaSeguraDoErro(hostil));
  assert.doesNotThrow(() => copiaSeguraDoErro(new Proxy(new Error('x'), { getPrototypeOf() { throw new Error('boom'); } })));
});

test('proteção do console: Error vira cópia segura em error/warn/log/info; texto passa igual; uma vez só; nunca lança', () => {
  const saida: unknown[][] = [];
  const falso = {
    error: (...a: unknown[]) => { saida.push(a); }, warn: (...a: unknown[]) => { saida.push(a); },
    log: (...a: unknown[]) => { saida.push(a); }, info: (...a: unknown[]) => { saida.push(a); },
  };
  assert.equal(protegerConsoleDeErros(falso), true);
  const embrulhado = falso.error;
  assert.equal(protegerConsoleDeErros(falso), false, 'segunda chamada (hot reload) não embrulha de novo');
  assert.equal(falso.error, embrulhado);
  const erro = erroDoPg();
  for (const metodo of ['error', 'warn', 'log', 'info'] as const) falso[metodo]('⨯', erro, 'texto', 7);
  assert.equal(saida.length, 4);
  for (const args of saida) {
    assert.equal(args[0], '⨯');
    assert.notEqual(args[1], erro);
    assert.deepEqual(args.slice(2), ['texto', 7]);
    assert.ok(!format(...args).includes(EMAIL), format(...args));
  }
  assert.equal(erro.detail, `Key (email)=(${EMAIL}) already exists.`, 'o erro original continua igual para quem o tratar');
  const hostil = new Proxy(new Error('x'), { getPrototypeOf() { throw new Error('boom'); }, get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => falso.error(hostil));
  assert.doesNotThrow(() => protegerConsoleDeErros(new Proxy({}, { get() { throw new Error('boom'); } }) as never));
  // register(): só no runtime node, sem ouvinte novo no processo.
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  const register = fonte.slice(fonte.indexOf('export async function register()'));
  assert.ok(register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;") < register.indexOf('protegerConsoleDeErros();'), 'só no runtime node');
  assert.doesNotMatch(fonte, /uncaughtException|unhandledRejection'|process\.on\(/);
});

test('proteção do console: todo argumento é unknown (texto, objeto simples, parecido com erro, formato %s/%o, JSON); marcador fixo na falha', () => {
  const { argumentosSegurosDoConsole, ARGUMENTO_OMITIDO } = errosDoServidor as Partial<typeof errosDoServidor> as typeof errosDoServidor;
  const saida: unknown[][] = [];
  const falso = { error: (...a: unknown[]) => { saida.push(a); }, debug: (...a: unknown[]) => { saida.push(a); } };
  protegerConsoleDeErros(falso);
  // Texto e string de formato: a máscara vale no texto e o formato fica (nunca é descartado).
  falso.error('falhou %s para %o em ' + EMAIL, `usuário ${EMAIL}`, { detail: EMAIL, codigo: 'X' });
  const [formato, texto, objeto] = saida[0];
  assert.equal(formato, 'falhou %s para %o em <email>');
  assert.equal(texto, 'usuário <email>');
  assert.ok(!format(...saida[0]).includes(EMAIL), format(...saida[0]));
  assert.match(format(...saida[0]), /^falhou usuário <email> para /);
  assert.ok(!('detail' in (objeto as object)));
  // Rejeição com objeto simples {code, detail}: o resumo seguro.
  falso.debug({ code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, severity: 'ERROR' });
  assert.deepEqual(saida[1], [{ nome: 'object', codigo: '23505' }]);
  // Objeto simples comum: estrutura igual, textos mascarados, chaves perigosas fora, sem mutar o original.
  const simples = { rota: '/api/x', tentativas: 3, ok: false, dono: EMAIL, query: `SELECT '${EMAIL}'`, parameters: [EMAIL], aninhado: { lista: [EMAIL, 2], hint: EMAIL } };
  const [copia] = argumentosSegurosDoConsole([simples]);
  assert.deepEqual(copia, { rota: '/api/x', tentativas: 3, ok: false, dono: '<email>', aninhado: { lista: ['<email>', 2] } });
  assert.equal(simples.dono, EMAIL, 'o original não é mutado');
  // Linha JSON: continua JSON válido, sem o e-mail nem o número longo; dados sem PII passam iguais.
  const json = JSON.stringify({ evento: 'pedido', email: EMAIL, telefone: '+55 61 99999-8888', data: '2026-12-11', total: 4500 });
  const [linhaJson] = argumentosSegurosDoConsole([json]) as string[];
  assert.deepEqual(JSON.parse(linhaJson), { evento: 'pedido', email: '<email>', telefone: '<numero>', data: '2026-12-11', total: 4500 });
  assert.deepEqual(argumentosSegurosDoConsole(['sem dado nenhum', 42, true, null, undefined]), ['sem dado nenhum', 42, true, null, undefined]);
  // Circular e instância de classe: não quebram; Map passa igual (fora do escopo, ver README).
  const circular: Record<string, unknown> = { nome: 'a' };
  circular.eu = circular;
  assert.deepEqual(argumentosSegurosDoConsole([circular]), [{ nome: 'a', eu: '[circular]' }]);
  const mapa = new Map();
  assert.equal(argumentosSegurosDoConsole([mapa])[0], mapa);
  // Falha dentro da proteção: marcador fixo, nunca o original; a chamada segue.
  const hostil = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); }, has() { throw new Error('boom'); } });
  assert.deepEqual(argumentosSegurosDoConsole(['ok', hostil]), ['ok', ARGUMENTO_OMITIDO]);
  falso.error(hostil);
  assert.deepEqual(saida.at(-1), [ARGUMENTO_OMITIDO]);
});

/**
 * Processo filho com os ouvintes REAIS do Next e um DatabaseError do pg-protocol com e-mail no detail/where.
 * O erro de requisição passa pelo manipulador REAL do Next (RouteModule.prototype.onRequestError de
 * next/dist/server/route-modules/route-module.js), que imprime o erro com console.error e depois carrega
 * <projeto>/<distDir>/server/instrumentation.js e chama o onRequestError dele. Esse arquivo, num projeto temporário,
 * reexporta o instrumentation.ts real do app: o gancho da aplicação é o de verdade.
 * Não chega a: servidor HTTP, roteamento e build do Next (o RouteModule é montado à mão), nem register() (ele importa
 * módulos sem extensão que só o bundler resolve); no modo protegido a proteção é instalada como register() faria.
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
if (process.argv[2] === 'protegido') (await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-servidor.ts')).href)).protegerConsoleDeErros();
function erroPg(mensagem = 'duplicate key value violates unique constraint "clientes_email_uk"') {
  const e = new DatabaseError(mensagem, 0, 'error');
  return Object.assign(e, { severity: 'ERROR', code: '23505', detail: 'Key (email)=(ana.vazou@example.com) already exists.', schema: 'public', table: 'clientes', constraint: 'clientes_email_uk', where: 'SQL ana.vazou@example.com' });
}
const modulo = new RouteModule({ userland: {}, definition: { kind: 'APP_ROUTE', page: '/api/clientes/[id]/route', pathname: '/api/clientes/[id]', filename: '', bundlePath: '' }, distDir: 'dist-teste', relativeProjectDir: '' });
Promise.reject(erroPg());
Promise.reject({ code: '23505', detail: 'Key (email)=(ana.vazou@example.com) already exists.', severity: 'ERROR' });
Promise.reject('falhou para ana.vazou@example.com');
Promise.reject(erroPg('falhou\\n    at sint@example.test (origem.js:1:1)'));
setTimeout(async () => {
  await modulo.onRequestError({ url: '/api/clientes/ana%40exemplo.com?x=ana.vazou@example.com', method: 'POST', headers: {} }, erroPg(), { routerKind: 'App Router', routePath: '/api/clientes/[id]', routeType: 'route', revalidateReason: undefined }, false, undefined);
  setTimeout(() => { throw erroPg(); }, 10);
  setTimeout(() => { console.log('VIVO'); }, 60);
}, 30);
`;

test('processo com os ouvintes reais do Next: rejeições (erro, objeto simples, texto, mensagem com quadro forjado), manipulador real do erro de requisição com o gancho do app e exceção não capturada saem sem o e-mail; saída do processo igual', () => {
  const rodar = (modo: string) => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', CENARIO_DO_NEXT, process.cwd(), modo], {
      encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' }, timeout: 30_000,
    });
    return { status: r.status, saida: `${r.stdout}\n${r.stderr}` };
  };
  const cru = rodar('cru');
  assert.ok(cru.saida.includes('ana.vazou@example.com'), `sem a proteção o Next imprime o detail (a reprodução vale): ${cru.saida}`);
  assert.match(cru.saida, /unhandledRejection: falhou para ana\.vazou@example\.com/, 'a rejeição com texto vaza sem a proteção');
  assert.match(cru.saida, /\n {4}at sint@example\.test \(origem\.js:1:1\)/, 'o quadro forjado na mensagem vaza sem a proteção');
  const protegido = rodar('protegido');
  // Saída completa (stdout + stderr): nenhum e-mail, nem do detail, nem do texto, nem do quadro forjado.
  assert.ok(!/ana\.vazou|sint@|@example/.test(protegido.saida), protegido.saida);
  assert.equal(protegido.status, cru.status, 'mesmo código de saída');
  assert.equal(protegido.status, 0);
  for (const r of [cru, protegido]) {
    assert.match(r.saida, /VIVO/, 'o processo sobrevive igual');
    // O gancho do app rodou pelo manipulador real do Next: uma linha, modelo da rota, sem caminho nem query.
    const ganchos = r.saida.split('\n').filter((l) => l.startsWith(PREFIXO_ERRO_DA_REQUISICAO));
    assert.equal(ganchos.length, 1, r.saida);
    const dados = JSON.parse(ganchos[0].slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1));
    assert.deepEqual({ ...dados, erro: undefined }, { digest: null, metodo: 'POST', rota: '/api/clientes/[id]', tipo: 'route', erro: undefined });
    assert.equal(dados.erro.codigo, '23505');
  }
  assert.match(protegido.saida, /unhandledRejection: error: duplicate key value violates unique constraint "clientes_email_uk"/);
  assert.match(protegido.saida, /unhandledRejection: \{ nome: 'object', codigo: '23505' \}/, 'objeto simples vira o resumo seguro');
  assert.match(protegido.saida, /unhandledRejection: falhou para <email>/, 'texto mascarado, linha mantida');
  assert.match(protegido.saida, /unhandledRejection: error: falhou at <email> \(origem\.js:1:1\)\n {4}at erroPg /, 'a mensagem fica no cabeçalho, mascarada; o quadro forjado não vira quadro');
  assert.equal(protegido.saida.match(/code: '23505'/g)?.length, 4, 'as linhas do Next com o erro continuam, com o SQLSTATE');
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
    nome: 'revisão administrativa', prefixo: '[Revisão comercial] {', status: 500, cache: 'no-store',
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
