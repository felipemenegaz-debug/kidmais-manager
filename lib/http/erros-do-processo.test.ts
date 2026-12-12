// Observabilidade 6a-2: a linha crua do próprio Next sem dado pessoal quando o valor é um Error. Formatador de Error por
// lista de permissão (lib/http/erros-do-processo.ts), só em produção; ouvintes de processo e vida/morte iguais ao controle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inspect } from 'node:util';
import * as processo from './erros-do-processo.ts';

const { AVISO_SEM_FORMATADOR, deveInstalar, instalarErrosDoProcesso, instalarFormatadorDeErro } = processo;
const req = createRequire(import.meta.url);
const INSPECIONAR = Symbol.for('nodejs.util.inspect.custom');
const EMAIL = 'sintetico@example.test';
const semDado = (texto: string) => assert.ok(!texto.includes(EMAIL) && !/Key \(email\)|duplicate key|already exists/.test(texto), texto);

test('só instala no next start: runtime Node e NODE_ENV=production; fora disso não toca em nada', () => {
  assert.equal(deveInstalar({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }), true);
  for (const ambiente of [
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'development' }, { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'test' }, { NEXT_RUNTIME: 'nodejs' },
    { NEXT_RUNTIME: 'edge', NODE_ENV: 'production' }, { NODE_ENV: 'production' }, {},
  ]) {
    assert.equal(deveInstalar(ambiente), false, JSON.stringify(ambiente));
    const avisos: string[] = [];
    assert.equal(instalarErrosDoProcesso(ambiente, (l) => avisos.push(l)), null);
    assert.deepEqual(avisos, []);
  }
  const hostil = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.equal(deveInstalar(hostil as never), false, 'nunca lança');
  // Neste processo de teste (sem NEXT_RUNTIME) o formatador do Node segue o de sempre.
  assert.equal(Object.getOwnPropertySymbols(Error.prototype).includes(INSPECIONAR), false, 'nada instalado nos testes');
  assert.match(inspect(new Error('m')), /^Error: m\n\s+at /);
});

test('formatador: lista de permissão para Error, subclasse, causa, Map, objeto que herda de Error.prototype e chamada direta', (t) => {
  // Num protótipo de mentira com o mesmo formato: o do processo de teste não é tocado.
  class Base extends Error {}
  const proto = Base.prototype as unknown as Record<symbol, unknown>;
  t.after(() => { delete proto[INSPECIONAR]; });
  assert.equal(instalarFormatadorDeErro(proto), true);
  const formatador = proto[INSPECIONAR];
  assert.equal(instalarFormatadorDeErro(proto), true, 'idempotente');
  assert.equal(proto[INSPECIONAR], formatador, 'a segunda chamada não troca de novo');
  class Sub extends Base { code = '23505'; detail = `Key (email)=(${EMAIL})`; }
  const e = new Sub(`mensagem ${EMAIL}`, { cause: Object.assign(new Error(EMAIL), { code: 'CAUSA_X' }) });
  for (const texto of [inspect(e), inspect(new Map([['k', e]])), inspect({ a: [e] }), inspect(e, { depth: 0 }), inspect(e, { showHidden: true }), inspect(new Proxy(e, {}))]) {
    semDado(texto);
    assert.match(texto, /\[erro \{"nome":"Error","codigo":"23505",("onde":"lib\/http\/erros-do-processo\.test\.ts:\d+",)?"causa":\{"nome":"Error","codigo":"CAUSA_X"/);
  }
  const herdado = Object.assign(Object.create(Base.prototype), { detail: EMAIL, message: EMAIL });
  semDado(inspect(herdado));
  assert.match(inspect(herdado), /^\[erro \{"nome":"Error"/);
  // `this` que não é Error (chamada direta do método): só o tipo.
  assert.equal((formatador as (this: unknown) => string).call({ detail: EMAIL }), '[erro {"nome":"object"}]');
  assert.equal((formatador as (this: unknown) => string).call(undefined), '[erro {"nome":"undefined"}]');
  // Getter hostil: nunca lança.
  const hostil = Object.defineProperty(new Sub('x'), 'code', { get() { throw new Error(EMAIL); } });
  assert.doesNotThrow(() => inspect(hostil));
  semDado(inspect(hostil));
  // Subclasse com formatador próprio mantém o dela (resíduo documentado: não há como ver todos sem embrulhar o console).
  class ComProprio extends Base { [INSPECIONAR]() { return 'proprio'; } }
  assert.equal(inspect(new ComProprio('x')), 'proprio');
  // Protótipo congelado ou inválido: não lança, devolve falso.
  assert.equal(instalarFormatadorDeErro(Object.freeze(Object.create(null))), false);
  assert.equal(instalarFormatadorDeErro(null as never), false);
});

test('instrumentation.ts: register() instala só no runtime Node, depois do registro de rejeições, com chamada simples', () => {
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  const register = fonte.slice(fonte.indexOf('export async function register()'));
  const runtime = register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;");
  const rejeicoes = register.indexOf('instalarRegistroDeRejeicoes(process);');
  const nova = register.indexOf('instalarErrosDoProcesso(process.env);');
  assert.ok(runtime >= 0 && runtime < rejeicoes && rejeicoes < nova, 'ordem: runtime, rejeições (6a-1), 6a-2');
  assert.doesNotMatch(register, /node:util|setImmediate/);
  // Nada embrulha o console, nada toca em ouvinte de processo nem em chave global do Next.
  for (const arquivo of ['instrumentation.ts', 'lib/http/erros-do-processo.ts']) {
    const texto = readFileSync(arquivo, 'utf8');
    assert.doesNotMatch(texto, /console\s*\[|console\.(error|warn|log|info|debug)\s*=[^=]|defineProperty\(\s*console|process\.emit\s*=|process\.on\s*=|prependListener|process\.exit/, arquivo);
  }
  const modulo = readFileSync('lib/http/erros-do-processo.ts', 'utf8');
  assert.doesNotMatch(modulo, /\bprocess\b|listeners|rawListeners|removeListener|\.on\(|\.once\(|Symbol\.for\("next\./);
});

/**
 * Trava de versão: o desenho depende de onde o Next 16.3.4 instala o formatador de Error (e de que ele seja o que copia
 * mensagem, causa e propriedades) e de quais pontos imprimem o erro cru pelo console (mapa da 6a-2). Mudou o next ou um
 * destes arquivos: refazer a prova (scripts/evidencia-erros-next-start.cjs) e o mapa antes de atualizar os hashes.
 */
const VERSAO_DO_NEXT = '16.3.4';
const ARQUIVOS_DO_NEXT: Record<string, string> = {
  'dist/server/patch-error-inspect.js': '7827c52811c9e79838881ec81dc22933682d26e36500d75f5e2184732317914b',
  'dist/server/node-environment.js': '1500225cd66cc845582598a75fe0d456939499fe271aa4cc8b4da6f86c03f9a4',
  'dist/server/node-environment-extensions/error-inspect.js': 'f5e551691ea19fb978ca652f94c4d56d1a653b45f74f24ff96751230e3583777',
  'dist/server/node-environment-extensions/process-error-handlers.js': '73faa454558215a4d15c0cf89ad0067da9444d73d392c49dc9c4359fe5afb20a',
  'dist/server/node-environment-extensions/unhandled-rejection.external.js': '6eefd7b3029c4db6b5f2ae7f95a66fc07021575170192edb379f0e305bdf8cbe',
  'dist/server/lib/router-server.js': '3b07e8ff37540617545d46fb48963b5ceda9197ea0f7025f6d980e37ec2e7b52',
  'dist/server/route-modules/route-module.js': '3a5a3648ddf08070f2ca37aa5f3f5852a13f4b966401e4daeb425d4134f62a57',
  'dist/server/after/after-context.js': 'e699f0698851f97a436a13586d9d43ad1221c851cf65800431b2f45c5e733689',
  'dist/build/output/log.js': 'fb7f9b2b2e88fc6a83b129b8d7f133b4af8a1251ae3ba288f2d0b1b463a1fee3',
  // Carregados pelo cenário (servidor e bundles de produção de página e rota) e o isPostpone dos ouvintes reais.
  'dist/server/next-server.js': '10cf10253de1a5c5542c78696ec5bdfe9bf00436b670d3ec64b6f27ae0ac4e0c',
  'dist/server/lib/render-server.js': 'fce73f9a2b887b4a481a5f71fdcd80075f970d73c5e8332caa4dad9e525ceefe',
  'dist/server/lib/router-utils/is-postpone.js': 'f6a719167cc2f5fb9021ba402547bef16230941446fd3cc07cd5c70e42dad7e4',
  'dist/compiled/next-server/app-page.runtime.prod.js': 'abc5e77b7a9831270ed26077ec7d543135f605bef1fbf6f67a60ef9c2a87a7e3',
  'dist/compiled/next-server/app-page-turbo.runtime.prod.js': '56b1210d60af80a4431ebe9138d4fc65b6ff592adb6fbc87ee07100dc46609d0',
  'dist/compiled/next-server/app-route.runtime.prod.js': '0dbfc4a41b3bbff3c714cf8d2bb701ec95e0dfb9022cb72696e259d2b5e52eb2',
  'dist/compiled/next-server/app-route-turbo.runtime.prod.js': '0f5bc287e3df73f3d56cf3fffe195b121b64ee212442372b705d5e15d5132a69',
};

test('trava de versão: next 16.3.4 e os arquivos que sustentam o desenho, por hash', () => {
  const raizDoNext = path.dirname(req.resolve('next/package.json'));
  assert.equal(JSON.parse(readFileSync(path.join(raizDoNext, 'package.json'), 'utf8')).version, VERSAO_DO_NEXT);
  const atuais = Object.fromEntries(Object.keys(ARQUIVOS_DO_NEXT).map((arquivo) => [arquivo, createHash('sha256').update(readFileSync(path.join(raizDoNext, arquivo))).digest('hex')]));
  assert.deepEqual(atuais, ARQUIVOS_DO_NEXT);
});

/**
 * Processo filho com os módulos REAIS do Next (node-environment com o formatador e o filtro de rejeições dele,
 * installProcessErrorHandlers, build/output/log e RouteModule.prototype.onRequestError, que imprime o erro e chama o
 * onRequestError do instrumentation.ts real) e um filho de CONTROLE. Os dois instalam o registro de rejeições da 6a-1
 * (como o register()); só o "app" chama instalarErrosDoProcesso com NEXT_RUNTIME=nodejs e NODE_ENV=production. Depois,
 * os módulos do servidor e os bundles de rota de produção são carregados e installProcessErrorHandlers roda de novo
 * (como o manipulador de rota faz a cada requisição): o formatador continua o nosso.
 *
 * Fase 1 (Error): impressões diretas e rejeições/exceções com Error; nada do dado sai no app. Fase 2 (resíduo): valor
 * não-Error (objeto, texto, Proxy que finge ser Error) em rejeição/exceção: sai igual ao controle.
 * Não chega a: servidor HTTP, build e o ouvinte do router-server (ver o roteiro de next start).
 */
const CENARIO = `
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import util from 'node:util';
const raiz = process.argv[1];
const modo = process.argv[2];
const variante = process.argv[3];
const req = createRequire(path.join(raiz, 'package.json'));
req('next/dist/server/node-environment');
const peh = req('next/dist/server/node-environment-extensions/process-error-handlers');
peh.installProcessErrorHandlers(false);
const Log = req('next/dist/build/output/log');
const { RouteModule } = req('next/dist/server/route-modules/route-module');
const { DatabaseError } = req('pg-protocol');
const EMAIL = 'sintetico@example.test';
const projeto = mkdtempSync(path.join(tmpdir(), 'kidmais-6a2-'));
mkdirSync(path.join(projeto, 'dist-teste', 'server'), { recursive: true });
writeFileSync(path.join(projeto, 'dist-teste', 'server', 'instrumentation.js'), 'module.exports = require(' + JSON.stringify(path.join(raiz, 'instrumentation.ts')) + ');\\n');
// Erros criados em código "do projeto" (cwd): o onde do erroParaLog lê a pilha montada pelo prepareStackTrace do Next.
writeFileSync(path.join(projeto, 'fabrica.cjs'), 'exports.semMensagem = () => new Error("");\\nexports.comMensagem = (m) => new Error(m);\\n');
process.chdir(projeto);
process.on('exit', () => { process.chdir(raiz); rmSync(projeto, { recursive: true, force: true }); });
const fabrica = req(path.join(projeto, 'fabrica.cjs'));
if (variante === 'semFormatador') {
  // Descritor não gravável: instalarFormatadorDeErro devolve falso.
  const I0 = Symbol.for('nodejs.util.inspect.custom');
  Object.defineProperty(Error.prototype, I0, { value: Error.prototype[I0], writable: false, configurable: false });
}
(await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-servidor.ts')).href)).instalarRegistroDeRejeicoes(process);
if (modo === 'app') {
  const mod = await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-processo.ts')).href);
  console.log('INSTALOU ' + JSON.stringify(mod.instalarErrosDoProcesso({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' })));
}
// Como o logError do router-server (Log.error('uncaughtException: ', err)), nos dois modos.
const isPostpone = req('next/dist/server/lib/router-utils/is-postpone').isPostpone;
process.on('uncaughtException', function logError(e) { if (isPostpone(e)) return; console.error('uncaughtException: ', e); });
await new Promise((r) => setImmediate(r));
const I = Symbol.for('nodejs.util.inspect.custom');
const formatador = Error.prototype[I];
// Identidade (nome), ordem e contagem (listeners() mostra a fila do filtro do Next); SEM normalização: tem de ser igual ao controle.
const ouvintes = () => ['unhandledRejection', 'uncaughtException'].map((ev) => ev + '=' + process.listeners(ev).map((l) => l.name || 'anonimo').join(',') + ' count=' + process.listenerCount(ev)).join(' | ');
console.log('OUVINTES1 ' + ouvintes());
for (const m of ['next/dist/server/next-server', 'next/dist/server/lib/router-server', 'next/dist/server/lib/render-server',
  'next/dist/compiled/next-server/app-page.runtime.prod.js', 'next/dist/compiled/next-server/app-page-turbo.runtime.prod.js',
  'next/dist/compiled/next-server/app-route.runtime.prod.js', 'next/dist/compiled/next-server/app-route-turbo.runtime.prod.js']) req(m);
peh.installProcessErrorHandlers(false);
console.log('FORMATADOR_MANTIDO ' + (Error.prototype[I] === formatador));
console.log('OUVINTES2 ' + ouvintes());
function pg() {
  const e = new DatabaseError('duplicate key value violates unique constraint "clientes_email_uk" ' + EMAIL, 0, 'error');
  return Object.assign(e, { severity: 'ERROR', code: '23505', detail: 'Key (email)=(' + EMAIL + ') already exists.', schema: 'public', table: 'clientes', constraint: 'clientes_email_uk', where: 'SQL ' + EMAIL });
}
class ErroDoDominio extends Error { constructor(m) { super(m); this.name = 'ErroDoDominio'; this.detail = 'Key (email)=(' + EMAIL + ')'; } }
const comErro = {
  pg: () => pg(),
  mapa: () => new Map([['erro', pg()]]),
  causa: () => new Error('envolto ' + EMAIL, { cause: pg() }),
  agregado: () => new AggregateError([pg(), { detail: EMAIL }], 'varios ' + EMAIL),
  subclasse: () => new ErroDoDominio('dominio ' + EMAIL),
  proxyDeErro: () => new Proxy(pg(), {}),
  herdaErro: () => Object.assign(Object.create(Error.prototype), { message: 'herda ' + EMAIL, detail: 'Key (email)=(' + EMAIL + ')' }),
};
const residuo = {
  objeto: () => ({ code: '23505', detail: 'Key (email)=(' + EMAIL + ') already exists.', severity: 'ERROR' }),
  texto: () => 'falhou para ' + EMAIL,
  proxyFalso: () => new Proxy({ detail: EMAIL }, { getPrototypeOf: () => Error.prototype }),
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function disparar(casos) {
  for (const nome of Object.keys(casos)) Promise.reject(casos[nome]());
  await espera(20);
  for (const nome of Object.keys(casos)) { setTimeout(() => { throw casos[nome](); }, 1); await espera(10); }
}
console.log('ONDE ' + JSON.stringify([fabrica.semMensagem().stack.split('\\n')[0], util.inspect(fabrica.semMensagem()), util.inspect(fabrica.comMensagem('m ' + EMAIL))]));
console.log(JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true }));
console.error('prefixo', pg(), new Map([['k', pg()]]));
Log.error(comErro.causa());
console.error('%O %o %s', pg(), pg(), pg());
console.error(comErro.agregado(), comErro.subclasse(), comErro.proxyDeErro(), comErro.herdaErro());
const modulo = new RouteModule({ userland: {}, definition: { kind: 'APP_ROUTE', page: '/api/clientes/[id]/route', pathname: '/api/clientes/[id]', filename: '', bundlePath: '' }, distDir: 'dist-teste', relativeProjectDir: '' });
await modulo.onRequestError({ url: '/api/clientes/1', method: 'POST', headers: {} }, Object.assign(pg(), { digest: '1234567890' }), { routerKind: 'App Router', routePath: '/api/clientes/[id]', routeType: 'route', revalidateReason: undefined }, false, undefined);
Promise.reject({ $$typeof: Symbol.for('react.postpone'), detail: EMAIL });
await disparar(comErro);
await espera(20);
console.log('FASE_RESIDUO');
console.error('FASE_RESIDUO');
await disparar(residuo);
await espera(30);
console.log('OUVINTES3 ' + ouvintes());
console.log('VIVO');
`;

function rodar(modo: string, extra = '') {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', CENARIO, process.cwd(), modo, extra], {
    encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' }, timeout: 60_000,
  });
  const saida = `${r.stdout}\n${r.stderr}`;
  return { status: r.status, saida, linhas: saida.split('\n'), stdout: r.stdout.split('\n'), stderr: r.stderr.split('\n') };
}
const linha = (linhas: string[], prefixo: string) => linhas.find((l) => l.startsWith(prefixo))?.slice(prefixo.length);
const vaza = (l: string) => l.includes(EMAIL) || /Key \(email\)|duplicate key|already exists|varios |envolto |dominio |herda /.test(l);
/** Fase do Error: o stdout inteiro (o resíduo não imprime nele) e o stderr até o marcador FASE_RESIDUO. */
const fase1 = (r: ReturnType<typeof rodar>) => {
  const fim = r.stderr.indexOf('FASE_RESIDUO');
  assert.ok(fim > 0, 'marcador de fase no stderr');
  return [...r.stdout, ...r.stderr.slice(0, fim)].join('\n');
};

test('processo com os módulos reais do Next: Error sem e-mail nem detail; resíduo não-Error igual ao controle; ouvintes e vida iguais', () => {
  const controle = rodar('controle');
  const app = rodar('app');
  assert.equal(linha(app.linhas, 'INSTALOU '), 'true');
  assert.equal(app.linhas.filter((l) => l.includes('formatador de erro indisponível')).length, 0, 'com o formatador, nenhum aviso');
  // Vida/morte e ouvintes: mesmo código de saída, vivos, mesma lista (nome, ordem, contagem) sem normalização.
  assert.equal(app.status, 0);
  assert.equal(app.status, controle.status, 'mesmo código de saída');
  for (const r of [controle, app]) assert.ok(r.linhas.includes('VIVO'), 'vivo nos dois');
  for (const etapa of ['OUVINTES1 ', 'OUVINTES2 ', 'OUVINTES3 ']) {
    assert.equal(linha(app.linhas, etapa), linha(controle.linhas, etapa), etapa);
    assert.equal(linha(app.linhas, etapa), 'unhandledRejection=filteringUnhandledRejectionHandler,unhandledRejectionListener,anonimo count=1 | uncaughtException=anonimo,logError count=2', etapa);
  }
  assert.equal(linha(app.linhas, 'FORMATADOR_MANTIDO '), 'true', 'os módulos do Next carregados depois não reinstalam o formatador');
  // O controle vaza na fase do Error (senão o teste não provaria nada).
  assert.ok(vaza(fase1(controle)), 'controle vaza o detail na fase do Error');
  // App, fase do Error: nada do e-mail, do detail nem da mensagem.
  assert.ok(!vaza(fase1(app)), fase1(app));
  // Resíduo (fase 2, valor não-Error): as linhas que vazam no app são exatamente as do controle.
  const vazadas = (r: typeof app) => r.stderr.slice(r.stderr.indexOf('FASE_RESIDUO')).filter(vaza).sort();
  const doResiduo = (l: string) => /falhou para|detail: 'Key|detail: 'sintetico/.test(l);
  assert.ok(vazadas(app).length > 0, 'o resíduo existe e é visível');
  assert.ok(vazadas(app).every(doResiduo), vazadas(app).join('\n'));
  assert.deepEqual(vazadas(app), vazadas(controle), 'resíduo igual ao controle');
  // onde continua com o prepareStackTrace do Next ativo (com e sem mensagem).
  const onde = JSON.parse(linha(app.linhas, 'ONDE ') ?? '[]');
  assert.equal(onde[0], 'Error: ', 'o prepareStackTrace do Next está ativo');
  assert.equal(onde[1], '[erro {"nome":"Error","onde":"fabrica.cjs:1"}]');
  assert.equal(onde[2], '[erro {"nome":"Error","onde":"fabrica.cjs:2"}]');
  // Linha legítima intacta; gancho do app pelo manipulador real.
  assert.ok(app.linhas.includes(JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true })));
  assert.equal(app.linhas.filter((l) => l.startsWith('[Kidmais requisição] erro não tratado')).length, 1);
  // Mesmo número de linhas do ouvinte do Next e do logError nos dois (o postpone ignorado nos dois).
  for (const marca of ['unhandledRejection:', 'uncaughtException: ']) {
    assert.equal(app.linhas.filter((l) => l.includes(marca)).length, controle.linhas.filter((l) => l.includes(marca)).length, marca);
  }
  // Error pelos ouvintes do Next, formatado pela lista de permissão.
  assert.ok(app.linhas.some((l) => /unhandledRejection: \[erro \{"nome":"error","codigo":"23505","severidade":"ERROR","schema":"public","tabela":"clientes","restricao":"clientes_email_uk"/.test(l)));
  assert.ok(app.linhas.some((l) => l.endsWith('unhandledRejection: [erro {"nome":"AggregateError"}]')));
  assert.ok(app.linhas.some((l) => /^uncaughtException: {2}\[erro \{"nome":"ErroDoDominio"/.test(l)));
  assert.ok(app.linhas.some((l) => /^\[erro \{"nome":"Error"/.test(l)), 'objeto que herda de Error.prototype');
});

test('processo sem o formatador (descritor não gravável): UMA linha fixa de aviso e nada mais muda (ouvintes, vida, saída)', () => {
  const app = rodar('app', 'semFormatador');
  const controle = rodar('controle', 'semFormatador');
  assert.equal(linha(app.linhas, 'INSTALOU '), 'false');
  assert.equal(app.linhas.filter((l) => l === AVISO_SEM_FORMATADOR).length, 1);
  assert.equal(controle.linhas.filter((l) => l === AVISO_SEM_FORMATADOR).length, 0);
  assert.equal(app.status, 0);
  assert.equal(app.status, controle.status);
  for (const etapa of ['OUVINTES1 ', 'OUVINTES2 ', 'OUVINTES3 ']) assert.equal(linha(app.linhas, etapa), linha(controle.linhas, etapa), etapa);
  // Sem proteção: as linhas de erro saem como no controle (o aviso existe justamente para isso).
  const sem = (r: typeof app) => r.linhas.filter(vaza).length;
  assert.ok(sem(controle) > 0);
  assert.equal(sem(app), sem(controle));
});

test('trava de versão: todo módulo do Next que o cenário carrega está na tabela de hashes', () => {
  const carregados = [...new Set([...CENARIO.matchAll(/'next\/(dist\/[A-Za-z0-9/._-]+)'/g)].map((m) => (m[1].endsWith('.js') ? m[1] : m[1] + '.js')))];
  assert.ok(carregados.length >= 12, String(carregados.length));
  assert.deepEqual(carregados.filter((arquivo) => !(arquivo in ARQUIVOS_DO_NEXT)), []);
});
