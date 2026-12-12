// Observabilidade 6a-2: a linha crua do próprio Next sem dado pessoal. Formatador de Error por lista de permissão e
// invólucros dos ouvintes de processo (lib/http/erros-do-processo.ts), só em produção; vida e morte iguais ao controle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inspect, types } from 'node:util';
import vm from 'node:vm';
import * as processo from './erros-do-processo.ts';

const {
  ajustarOuvintesDoProcesso, deveInstalar, instalarErrosDoProcesso, instalarFormatadorDeErro, marcarComoNosso, MARCA_DO_PROCESSO,
  ORIGINAL_DO_INVOLUCRO, PREFIXO_VALOR_NAO_ERROR, valorParaOuvinte,
} = processo as Partial<typeof processo> as typeof processo;
const req = createRequire(import.meta.url);
const INSPECIONAR = Symbol.for('nodejs.util.inspect.custom');
const EMAIL = 'sintetico@example.test';
const erroPg = () => Object.assign(new Error(`duplicate key value violates unique constraint "clientes_email_uk" ${EMAIL}`), {
  name: 'error', code: '23505', severity: 'ERROR', detail: `Key (email)=(${EMAIL}) already exists.`, where: `SQL ${EMAIL}`,
  schema: 'public', table: 'clientes', constraint: 'clientes_email_uk',
});
const semDado = (texto: string) => assert.ok(!texto.includes(EMAIL) && !/Key \(email\)|duplicate key|already exists/.test(texto), texto);

test('só instala no next start: runtime Node e NODE_ENV=production', () => {
  assert.equal(deveInstalar({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }), true);
  for (const ambiente of [
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'development' }, { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'test' }, { NEXT_RUNTIME: 'nodejs' },
    { NEXT_RUNTIME: 'edge', NODE_ENV: 'production' }, { NODE_ENV: 'production' }, {},
  ]) {
    assert.equal(deveInstalar(ambiente), false, JSON.stringify(ambiente));
    let tocou = false;
    const espiao = new Proxy({}, { get() { tocou = true; return () => []; } });
    assert.equal(instalarErrosDoProcesso(ambiente, espiao as never, () => false), null);
    assert.equal(tocou, false, 'fora de produção nem olha os ouvintes');
  }
  // Neste processo de teste (sem NEXT_RUNTIME) o formatador do Node segue o de sempre.
  assert.equal(Object.getOwnPropertySymbols(Error.prototype).includes(INSPECIONAR), false, 'nada instalado nos testes');
  assert.match(inspect(new Error('m')), /^Error: m\n\s+at /);
});

test('formatador: lista de permissão para Error, subclasse, objeto que herda de Error.prototype e chamada direta', (t) => {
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
  for (const texto of [inspect(e), inspect(new Map([['k', e]])), inspect({ a: [e] }), inspect(e, { depth: 0 }), inspect(e, { showHidden: true })]) {
    semDado(texto);
    assert.match(texto, /\[erro \{"nome":"Error","codigo":"23505","onde":"lib\/http\/erros-do-processo\.test\.ts:\d+","causa":\{"nome":"Error","codigo":"CAUSA_X"/);
  }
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
  // Protótipo congelado: não lança, devolve falso.
  assert.equal(instalarFormatadorDeErro(Object.freeze(Object.create(null))), false);
  assert.equal(instalarFormatadorDeErro(null as never), false);
});

test('valor para o ouvinte: Error e postpone iguais; resto vira texto pela lista de permissão; nunca lança', () => {
  const e = erroPg();
  assert.equal(valorParaOuvinte(e, types.isProxy), e, 'Error passa igual (o formatador cuida)');
  const agregado = new AggregateError([e], 'varios');
  assert.equal(valorParaOuvinte(agregado, types.isProxy), agregado);
  const postpone = { $$typeof: Symbol.for('react.postpone'), detail: EMAIL };
  assert.equal(valorParaOuvinte(postpone, types.isProxy), postpone, 'postpone do React passa igual');
  const outroRealm = vm.runInNewContext('Object.assign(new Error("m"), { code: "23505", detail: "x" })');
  const casos: Array<[unknown, string | RegExp]> = [
    [{ code: '23505', detail: `Key (email)=(${EMAIL})`, severity: 'ERROR' }, '{"nome":"object","codigo":"23505","severidade":"ERROR"}'],
    [`falhou para ${EMAIL}`, '{"nome":"string"}'],
    [new Map([['k', e]]), '{"nome":"object"}'],
    [undefined, '{"nome":"undefined"}'],
    [null, '{"nome":"null"}'],
    [42, '{"nome":"number"}'],
    // Error de outro realm não usa o nosso formatador: vira texto.
    [outroRealm, /^\[valor não-Error\] \{"nome":"Error","codigo":"23505"(,"onde":"[^"]+")?\}$/],
    // Proxy que diz ser Error (getPrototypeOf): o inspect do Node imprimiria o alvo cru; vira texto.
    [new Proxy({ detail: EMAIL }, { getPrototypeOf: () => Error.prototype }), '{"nome":"Error"}'],
    [new Proxy({ detail: EMAIL }, { getPrototypeOf() { throw new Error(EMAIL); } }), '{"nome":"object"}'],
  ];
  for (const [valor, esperado] of casos) {
    const r = valorParaOuvinte(valor, types.isProxy);
    if (esperado instanceof RegExp) assert.match(String(r), esperado);
    else assert.equal(r, `${PREFIXO_VALOR_NAO_ERROR} ${esperado}`);
  }
  assert.equal(valorParaOuvinte(e, () => { throw new Error('x'); }), `${PREFIXO_VALOR_NAO_ERROR} {"nome":"ERRO_ILEGIVEL"}`, 'nunca lança');
  // `$$typeof` que não se deixa ler: passa igual, para o isPostpone do Next lançar como hoje (vida e morte iguais).
  const armadilha = new Proxy({ detail: EMAIL }, { get() { throw new Error('armadilha'); } });
  assert.equal(valorParaOuvinte(armadilha, types.isProxy), armadilha);
  const getter = Object.defineProperty({ detail: EMAIL }, '$$typeof', { get() { throw new Error('armadilha'); } });
  assert.equal(valorParaOuvinte(getter, types.isProxy), getter);
});

function nomes(emissor: EventEmitter, evento: string) {
  return emissor.listeners(evento).map((l) => {
    const original = (l as unknown as Record<symbol, unknown>)[ORIGINAL_DO_INVOLUCRO] as { name: string } | undefined;
    return original ? `inv:${original.name}` : l.name;
  });
}

test('ouvintes: mesmo número e ordem; os nossos ficam; once preservado; idempotente; o original recebe o valor ajustado', () => {
  const emissor = new EventEmitter();
  const recebidos: unknown[] = [];
  function primeiro(v: unknown) { recebidos.push(['primeiro', v]); }
  const nossoOuvinte = marcarComoNosso(function nossoRegistro(v: unknown) { recebidos.push(['nosso', v]); });
  function vezUnica(v: unknown) { recebidos.push(['vezUnica', v]); }
  function comThis(this: unknown, v: unknown, promessa: unknown) { recebidos.push(['comThis', this === emissor, v, promessa]); }
  emissor.on('unhandledRejection', primeiro);
  emissor.on('unhandledRejection', nossoOuvinte);
  emissor.once('unhandledRejection', vezUnica);
  emissor.on('unhandledRejection', comThis);
  emissor.on('unhandledRejection', primeiro); // duplicado
  emissor.on('uncaughtException', primeiro);
  const r = ajustarOuvintesDoProcesso(emissor as never, types.isProxy);
  assert.deepEqual(r, { unhandledRejection: 4, uncaughtException: 1 });
  assert.deepEqual(nomes(emissor, 'unhandledRejection'), ['inv:primeiro', 'nossoRegistro', 'inv:vezUnica', 'inv:comThis', 'inv:primeiro']);
  assert.deepEqual(nomes(emissor, 'uncaughtException'), ['inv:primeiro']);
  assert.deepEqual(ajustarOuvintesDoProcesso(emissor as never, types.isProxy), { unhandledRejection: 0, uncaughtException: 0 }, 'idempotente');
  const e = erroPg();
  emissor.emit('unhandledRejection', { detail: EMAIL }, 'promessa');
  const texto = `${PREFIXO_VALOR_NAO_ERROR} {"nome":"object"}`;
  assert.deepEqual(recebidos, [['primeiro', texto], ['nosso', { detail: EMAIL }], ['vezUnica', texto], ['comThis', true, texto, 'promessa'], ['primeiro', texto]]);
  assert.equal(emissor.listenerCount('unhandledRejection'), 4, 'o once saiu depois de disparar, como antes');
  recebidos.length = 0;
  emissor.emit('unhandledRejection', e);
  assert.equal((recebidos[0] as unknown[])[1], e, 'Error chega igual');
  // O que o original lança continua lançando (vida e morte iguais).
  const outro = new EventEmitter();
  outro.on('uncaughtException', () => { throw new Error('do original'); });
  ajustarOuvintesDoProcesso(outro as never, types.isProxy);
  assert.throws(() => outro.emit('uncaughtException', 'x'), /do original/);
});

test('segunda passada (depois): envolve o ouvinte que chegou depois da primeira; agendador que lança não derruba', () => {
  const emissor = new EventEmitter();
  function primeiro() {}
  emissor.on('uncaughtException', primeiro);
  let passada: (() => void) | undefined;
  const ambiente = { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' };
  const proto = Error.prototype as unknown as Record<symbol, unknown>;
  const antes = Object.getOwnPropertyDescriptor(Error.prototype, INSPECIONAR);
  try {
    const r = instalarErrosDoProcesso(ambiente, emissor as never, types.isProxy, (p) => { passada = p; });
    assert.deepEqual(r?.ouvintes, { unhandledRejection: 0, uncaughtException: 1 });
    function logError() {}
    emissor.on('uncaughtException', logError);
    assert.deepEqual(nomes(emissor, 'uncaughtException'), ['inv:primeiro', 'logError']);
    passada?.();
    assert.deepEqual(nomes(emissor, 'uncaughtException'), ['inv:primeiro', 'inv:logError']);
    assert.notEqual(instalarErrosDoProcesso(ambiente, new EventEmitter() as never, types.isProxy, () => { throw new Error('x'); }), null);
  } finally {
    if (antes) Object.defineProperty(Error.prototype, INSPECIONAR, antes);
    else delete proto[INSPECIONAR];
  }
});

test('ouvintes: troca que falha volta ao que era; nunca lança; nada acrescentado nem retirado', () => {
  const emissor = new EventEmitter();
  function a() {}
  function b() {}
  emissor.on('uncaughtException', a);
  emissor.on('uncaughtException', b);
  let chamadas = 0;
  const quebrado = new Proxy(emissor, {
    get(alvo, chave) {
      if (chave === 'on') return (ev: string, o: () => void) => { if (++chamadas === 2) throw new Error('falhou'); return alvo.on(ev, o); };
      const v = Reflect.get(alvo, chave);
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
  assert.deepEqual(ajustarOuvintesDoProcesso(quebrado as never, types.isProxy), { unhandledRejection: 0, uncaughtException: -1 });
  assert.deepEqual(emissor.listeners('uncaughtException'), [a, b], 'restaurado na ordem');
  const hostil = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => ajustarOuvintesDoProcesso(hostil as never, types.isProxy));
});

test('instrumentation.ts: register() instala só no runtime Node, depois do registro de rejeições, com process.env', () => {
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  const register = fonte.slice(fonte.indexOf('export async function register()'));
  const runtime = register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;");
  const rejeicoes = register.indexOf('instalarRegistroDeRejeicoes(process);');
  const nova = register.indexOf('instalarErrosDoProcesso(process.env, process, ehProxy, (passada) => setImmediate(passada));');
  assert.ok(runtime >= 0 && runtime < rejeicoes && rejeicoes < nova, 'ordem: runtime, rejeições (marcadas como nossas), 6a-2');
  assert.match(register, /const ehProxy = await import\('node:util'\)\.then\(\(util\) => util\.types\.isProxy, \(\) => \(\) => true\);/);
  // Nada embrulha o console nem acrescenta ouvinte.
  for (const arquivo of ['instrumentation.ts', 'lib/http/erros-do-processo.ts']) {
    const texto = readFileSync(arquivo, 'utf8');
    assert.doesNotMatch(texto, /console\s*\[|console\.(error|warn|log|info|debug)\s*=[^=]|defineProperty\(\s*console|process\.emit\s*=|process\.on\s*=|prependListener|process\.exit/, arquivo);
  }
  assert.equal(typeof MARCA_DO_PROCESSO, 'symbol');
});

/**
 * Trava de versão: o desenho depende de onde o Next 16.3.4 instala o formatador, os ouvintes e o filtro, e de como os
 * bundles de rota reinstalam o ouvinte de rejeição. Mudou o next ou um destes arquivos: refazer a prova
 * (scripts/evidencia-erros-next-start.cjs) e o mapa antes de atualizar os hashes.
 */
const VERSAO_DO_NEXT = '16.3.4';
const ARQUIVOS_DO_NEXT: Record<string, string> = {
  'dist/server/patch-error-inspect.js': '7827c52811c9e79838881ec81dc22933682d26e36500d75f5e2184732317914b',
  'dist/server/node-environment.js': '1500225cd66cc845582598a75fe0d456939499fe271aa4cc8b4da6f86c03f9a4',
  'dist/server/node-environment-extensions/error-inspect.js': 'f5e551691ea19fb978ca652f94c4d56d1a653b45f74f24ff96751230e3583777',
  'dist/server/node-environment-extensions/process-error-handlers.js': '73faa454558215a4d15c0cf89ad0067da9444d73d392c49dc9c4359fe5afb20a',
  'dist/server/node-environment-extensions/unhandled-rejection.external.js': '6eefd7b3029c4db6b5f2ae7f95a66fc07021575170192edb379f0e305bdf8cbe',
  'dist/server/lib/router-utils/is-postpone.js': 'f6a719167cc2f5fb9021ba402547bef16230941446fd3cc07cd5c70e42dad7e4',
  'dist/server/lib/router-utils/instrumentation-globals.external.js': 'e989508c9687f206db03311c8c5c4eab121d07887113fbeb2e28a7685b513c83',
  'dist/server/lib/router-server.js': '3b07e8ff37540617545d46fb48963b5ceda9197ea0f7025f6d980e37ec2e7b52',
  'dist/server/lib/render-server.js': 'fce73f9a2b887b4a481a5f71fdcd80075f970d73c5e8332caa4dad9e525ceefe',
  'dist/server/lib/start-server.js': 'e159ce0a01c778638e47d292dc55042e85339a7dd0ce87ddffef166b63c7378e',
  'dist/server/next.js': '7f5e6d550be3bfb73ca7f0668bf82dcf1130f63202c15e4d282ee5f130f75bc6',
  'dist/server/next-server.js': '10cf10253de1a5c5542c78696ec5bdfe9bf00436b670d3ec64b6f27ae0ac4e0c',
  'dist/server/base-server.js': '71e7624564bcb802bb8a0d6f1759c5d1e002eb5f3730d512b738a9bd1768ed75',
  'dist/server/route-modules/route-module.js': '3a5a3648ddf08070f2ca37aa5f3f5852a13f4b966401e4daeb425d4134f62a57',
  'dist/server/after/after-context.js': 'e699f0698851f97a436a13586d9d43ad1221c851cf65800431b2f45c5e733689',
  'dist/build/output/log.js': 'fb7f9b2b2e88fc6a83b129b8d7f133b4af8a1251ae3ba288f2d0b1b463a1fee3',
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
 * onRequestError do instrumentation.ts real) e um filho de CONTROLE sem a 6a-2. No modo "app" a instalação é a do
 * register(): registro de rejeições da 6a-1 e instalarErrosDoProcesso com NEXT_RUNTIME=nodejs e NODE_ENV=production.
 * Depois, os módulos do servidor e os bundles de rota de produção são carregados e installProcessErrorHandlers roda de
 * novo (como o manipulador de rota faz a cada requisição): o formatador continua o nosso e os ouvintes não mudam.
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
const morte = process.argv[3] === 'morte';
const lancarProxy = process.argv[3] === 'proxy';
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
const mod = await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-processo.ts')).href);
// Ouvinte de terceiro que lança, antes da instalação (no modo app ele é envolvido): o processo morre igual nos dois.
if (morte) process.on('uncaughtException', function terceiro() { throw new Error('ouvinte de terceiro que lança'); });
if (modo === 'app') {
  (await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-servidor.ts')).href)).instalarRegistroDeRejeicoes(process);
  const r = mod.instalarErrosDoProcesso({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }, process, util.types.isProxy, (passada) => setImmediate(passada));
  console.log('INSTALOU ' + JSON.stringify(r));
}
// Como o logError do router-server (Log.error('uncaughtException: ', err)), que no next start pode chegar depois da
// primeira passada: no modo app a segunda passada (setImmediate) o envolve. Nos dois modos, para comparar.
const isPostpone = req('next/dist/server/lib/router-utils/is-postpone').isPostpone;
process.on('uncaughtException', function logError(e) { if (isPostpone(e)) return; console.error('uncaughtException: ', e); });
await new Promise((r) => setImmediate(r));
const I = Symbol.for('nodejs.util.inspect.custom');
const formatador = Error.prototype[I];
const ouvintes = () => ['unhandledRejection', 'uncaughtException'].map((ev) => ev + '=' + process.listeners(ev).map((l) => {
  const o = l[mod.ORIGINAL_DO_INVOLUCRO];
  return (o ? 'inv:' : '') + ((o || l).name || 'anonimo');
}).join(',') + ' count=' + process.listenerCount(ev)).join(' | ');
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
const casos = {
  pg: () => pg(),
  objeto: () => ({ code: '23505', detail: 'Key (email)=(' + EMAIL + ') already exists.', severity: 'ERROR' }),
  texto: () => 'falhou para ' + EMAIL,
  mapa: () => new Map([['erro', pg()]]),
  causa: () => new Error('envolto ' + EMAIL, { cause: pg() }),
  agregado: () => new AggregateError([pg(), { detail: EMAIL }], 'varios ' + EMAIL),
  postpone: () => ({ $$typeof: Symbol.for('react.postpone'), detail: EMAIL }),
  proxy: () => new Proxy({ detail: EMAIL }, { get() { throw new Error('armadilha'); }, getPrototypeOf() { throw new Error('armadilha'); } }),
  proxyErro: () => new Proxy({ detail: EMAIL }, { getPrototypeOf: () => Error.prototype }),
};
console.log('ONDE ' + JSON.stringify([fabrica.semMensagem().stack.split('\\n')[0], util.inspect(fabrica.semMensagem()), util.inspect(fabrica.comMensagem('m ' + EMAIL))]));
console.log(JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true }));
console.error('prefixo', pg(), new Map([['k', pg()]]));
Log.error(casos.causa());
console.error('%O %o %s', pg(), pg(), pg());
const modulo = new RouteModule({ userland: {}, definition: { kind: 'APP_ROUTE', page: '/api/clientes/[id]/route', pathname: '/api/clientes/[id]', filename: '', bundlePath: '' }, distDir: 'dist-teste', relativeProjectDir: '' });
await modulo.onRequestError({ url: '/api/clientes/1', method: 'POST', headers: {} }, Object.assign(pg(), { digest: '1234567890' }), { routerKind: 'App Router', routePath: '/api/clientes/[id]', routeType: 'route', revalidateReason: undefined }, false, undefined);
const nomes = Object.keys(casos);
for (const nome of nomes) Promise.reject(casos[nome]());
// Proxy cujo get lança: o isPostpone do Next lança no uncaughtException e derruba o processo (no controle também); só
// na variante "proxy", por último.
const lancados = nomes.filter((nome) => nome !== 'proxy');
let i = 0;
const lancar = () => {
  if (i < lancados.length) { const nome = lancados[i++]; setTimeout(() => { throw casos[nome](); }, 5); setTimeout(lancar, 10); return; }
  if (lancarProxy) setTimeout(() => { throw casos.proxy(); }, 5);
  setTimeout(() => { console.log('OUVINTES3 ' + ouvintes()); console.log('VIVO'); }, 30);
};
setTimeout(lancar, 20);
`;

function rodar(modo: string, extra = '') {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', CENARIO, process.cwd(), modo, extra], {
    encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' }, timeout: 60_000,
  });
  return { status: r.status, saida: `${r.stdout}\n${r.stderr}`, linhas: `${r.stdout}\n${r.stderr}`.split('\n') };
}
const linha = (linhas: string[], prefixo: string) => linhas.find((l) => l.startsWith(prefixo))?.slice(prefixo.length);

test('processo com os módulos reais do Next: saída inteira sem e-mail nem detail; vida, código de saída e ouvintes iguais ao controle', () => {
  const controle = rodar('controle');
  const app = rodar('app');
  // O controle mostra que o cenário vaza sem a 6a-2 (senão o teste não provaria nada).
  assert.ok(controle.saida.includes(EMAIL) && controle.saida.includes('Key (email)'), 'controle vaza o detail');
  // App: nada do e-mail, do detail nem da mensagem em lugar nenhum da saída.
  assert.ok(!app.saida.includes(EMAIL), app.saida);
  assert.ok(!/Key \(email\)|duplicate key|already exists|varios|envolto/.test(app.saida), app.saida);
  assert.equal(app.status, controle.status, 'mesmo código de saída');
  assert.equal(app.status, 0);
  for (const r of [controle, app]) assert.ok(r.linhas.includes('VIVO'), 'vivo nos dois');
  assert.deepEqual(JSON.parse(linha(app.linhas, 'INSTALOU ') ?? 'null'), { formatador: true, ouvintes: { unhandledRejection: 1, uncaughtException: 1 } });
  // Ouvintes: mesmos originais, mesma ordem e contagem do controle (fora o registro de rejeições da 6a-1, já existente).
  const semNossos = (s: string | undefined) => (s ?? '').replace(/inv:/g, '').replace(/,anonimo(?= count)/, '');
  for (const etapa of ['OUVINTES1 ', 'OUVINTES2 ', 'OUVINTES3 ']) {
    assert.equal(linha(controle.linhas, etapa), 'unhandledRejection=filteringUnhandledRejectionHandler,unhandledRejectionListener count=1 | uncaughtException=anonimo,logError count=2', etapa);
    assert.equal(linha(app.linhas, etapa), 'unhandledRejection=filteringUnhandledRejectionHandler,inv:unhandledRejectionListener,anonimo count=1 | uncaughtException=inv:anonimo,inv:logError count=2', etapa);
    assert.equal(semNossos(linha(app.linhas, etapa)), linha(controle.linhas, etapa));
  }
  assert.equal(linha(app.linhas, 'FORMATADOR_MANTIDO '), 'true', 'os módulos do Next carregados depois não reinstalam o formatador');
  // onde continua com o prepareStackTrace do Next ativo (com e sem mensagem).
  const onde = JSON.parse(linha(app.linhas, 'ONDE ') ?? '[]');
  assert.equal(onde[0], 'Error: ', 'o prepareStackTrace do Next está ativo');
  assert.equal(onde[1], '[erro {"nome":"Error","onde":"fabrica.cjs:1"}]');
  assert.equal(onde[2], '[erro {"nome":"Error","onde":"fabrica.cjs:2"}]');
  // Linha legítima intacta; gancho do app pelo manipulador real.
  assert.ok(app.linhas.includes(JSON.stringify({ evento: 'legitimo', url: 'https://example.test/p?q=x&r=1', ref: '12345678', ok: true })));
  assert.equal(app.linhas.filter((l) => l.startsWith('[Kidmais requisição] erro não tratado')).length, 1);
  // Rejeições pelo ouvinte do Next: Error formatado, o resto como texto; postpone ignorado igual ao controle.
  const doNext = (r: typeof app) => r.linhas.filter((l) => l.includes('unhandledRejection:'));
  assert.equal(doNext(app).length, doNext(controle).length, 'mesmo número de linhas do ouvinte do Next');
  assert.equal(doNext(app).length, 7, 'nove casos; o postpone ignorado; o Proxy cujo get lança faz o ouvinte do Next lançar antes de imprimir (igual)');
  assert.ok(app.linhas.some((l) => l.endsWith('unhandledRejection: [valor não-Error] {"nome":"object","codigo":"23505","severidade":"ERROR"}')));
  assert.ok(app.linhas.some((l) => l.endsWith('unhandledRejection: [valor não-Error] {"nome":"string"}')));
  assert.ok(app.linhas.some((l) => l.endsWith('unhandledRejection: [erro {"nome":"AggregateError"}]')));
  assert.ok(app.linhas.some((l) => /unhandledRejection: \[erro \{"nome":"error","codigo":"23505","severidade":"ERROR","schema":"public","tabela":"clientes","restricao":"clientes_email_uk"/.test(l)));
  // Exceções não capturadas pelo ouvinte do Next (console.error do valor ajustado).
  assert.ok(app.linhas.includes('[valor não-Error] {"nome":"string"}'));
  assert.ok(app.linhas.includes('uncaughtException:  [valor não-Error] {"nome":"string"}'), 'o ouvinte que chegou depois também recebe o valor ajustado');
  assert.ok(controle.linhas.some((l) => l.startsWith('uncaughtException:  falhou para ')), 'no controle ele imprime cru');
  assert.ok(app.linhas.includes('[valor não-Error] {"nome":"Error"}'), 'Proxy que diz ser Error');
});

test('processo com ouvinte de terceiro que lança: morre igual ao controle (o invólucro não engole o que o original lança)', () => {
  const controle = rodar('controle', 'morte');
  const app = rodar('app', 'morte');
  assert.match(linha(app.linhas, 'OUVINTES1 ') ?? '', /uncaughtException=inv:anonimo,inv:terceiro,inv:logError count=3/, 'o ouvinte de terceiro foi envolvido');
  assert.notEqual(controle.status, 0);
  assert.equal(app.status, controle.status, 'mesmo código de saída');
  for (const r of [controle, app]) {
    assert.ok(!r.linhas.includes('VIVO'));
    assert.ok(r.saida.includes('ouvinte de terceiro que lança'), 'a exceção do ouvinte de terceiro derrubou o processo');
  }
  assert.ok(!app.saida.includes(EMAIL), app.saida);
});

test('processo com Proxy cujo get lança no uncaughtException: morre igual ao controle (o isPostpone do Next lança nos dois)', () => {
  const controle = rodar('controle', 'proxy');
  const app = rodar('app', 'proxy');
  assert.notEqual(controle.status, 0);
  assert.equal(app.status, controle.status, 'mesmo código de saída');
  for (const r of [controle, app]) {
    assert.ok(!r.linhas.includes('VIVO'));
    assert.ok(r.saida.includes('armadilha'), 'caiu pela armadilha do Proxy');
  }
  assert.ok(!app.saida.includes(EMAIL), app.saida);
});
