/* eslint-disable @typescript-eslint/no-require-imports */
// B-16 (plano rev. 4.1, §8 item 3, parte sem banco): inventário de iniciadores e regras do verificador da barreira.
// Sem banco e sem rede: julgamento de intervalos, serialização canônica do catálogo, validade de amostra, fechamento,
// prazos, conferência de processos com /proc simulado, travas de alvo, argumentos e a cadeia de leituras (estados e
// bloqueio) com um cliente PostgreSQL simulado, em pasta temporária. Rodada 2: contraprovas da revisão do Astra.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const inv = require('./barreira-escritores-inventario.cjs');
const b = require('./barreira-drenagem.cjs');

const RAIZ = path.resolve(__dirname, '..');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// ---------------------------------------------------------------- inventário

test('inventário: toda ocorrência da árvore de trabalho está classificada, com classe conhecida e motivo', () => {
  const r = inv.comparar(inv.inventariar(), inv.lerClassificacao());
  assert.equal(r.resultado, 'CLASSIFICADO', JSON.stringify(r.novas, null, 1));
  assert.ok(r.total >= 150);
  for (const classe of ['APOS_RESPOSTA', 'PROCESSADOR_WORKER', 'ENTRADA_HTTP']) assert.ok(r.porClasse[classe] > 0, classe);
  // Regressão do scanner: toda chave classificada como presente na árvore de trabalho continua sendo encontrada.
  const doHead = Object.entries(inv.lerClassificacao().ocorrencias).filter(([, v]) => v.arvores?.includes('HEAD')).map(([k]) => k);
  assert.deepEqual(doHead.filter((k) => r.ausentes.includes(k)), []);
  assert.ok(doHead.some((k) => k.startsWith('arquivo-inicializacao|scripts/init-staging-data.cjs|')));
});

test('inventário: a árvore de production (21f86be8) também está classificada', (t) => {
  try { execFileSync('git', ['cat-file', '-e', '21f86be8^{commit}'], { cwd: RAIZ, stdio: 'ignore' }); } catch { t.skip('commit 21f86be8 ausente neste clone (checkout raso do CI)'); return; }
  const r = inv.comparar(inv.inventariar({ ref: '21f86be8' }), inv.lerClassificacao());
  assert.equal(r.resultado, 'CLASSIFICADO', JSON.stringify(r.novas, null, 1));
});

const padroes = (arquivo, codigo) => inv.varrerCodigo(arquivo, codigo).map((x) => x.padrao);

test('inventário (P2-02): contraprovas do Astra — inicializador, temporizador com espaço e IIFE são detectados', () => {
  const a = inv.varrerCodigo('lib/start.ts', 'const job = iniciarEscritor();\nconst timer = setInterval (() => gravar(), 1000);\n(async () => { await gravar(); })();');
  assert.deepEqual(a.filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]),
    ['iniciarEscritor()', 'setInterval (() => gravar(), 1000)', '(async () => { await gravar(); })()']);
  assert.ok(a.some((x) => x.padrao === 'setInterval'));
});

test('inventário: temporizadores em qualquer forma (alias, propriedade, índice, desestruturação); tipo não conta', () => {
  assert.deepEqual(padroes('lib/a.ts', 'function f() { const t = setTimeout; t(g, 1); }'), ['setTimeout']);
  assert.deepEqual(padroes('lib/a.ts', 'function f() { globalThis.setInterval(g, 1); }'), ['setInterval']);
  assert.deepEqual(padroes('lib/a.ts', "function f() { globalThis['setImmediate'](g); }"), ['setImmediate']);
  assert.deepEqual(padroes('lib/a.ts', 'function f() { const { queueMicrotask: q } = globalThis; q(g); }'), ['queueMicrotask']);
  assert.deepEqual(padroes('lib/a.ts', 'function f() { process.nextTick(g); }'), ['nextTick']);
  assert.deepEqual(padroes('lib/a.ts', 'let t: ReturnType<typeof setTimeout> | undefined;'), [], 'posição só de tipo');
  assert.deepEqual(padroes('lib/a.ts', 'const o = { setTimeout: 1 };'), [], 'chave de objeto não é referência');
});

test('inventário: after só quando importado (com alias ou namespace); Worker, módulos sensíveis, dinâmico e register', () => {
  assert.deepEqual(padroes('lib/a.ts', 'function f() { after(g); }'), [], 'after sem import é outro nome');
  assert.deepEqual(padroes('lib/a.ts', "import { after as depois } from 'next/server';\nfunction f() { depois(g); }"), ['after']);
  assert.deepEqual(padroes('lib/a.ts', "import * as srv from 'next/server';\nfunction f() { srv.after(g); }"), ['after']);
  assert.deepEqual(padroes('lib/a.ts', 'function f() { return new Worker(u); }'), ['Worker']);
  assert.deepEqual(padroes('lib/a.ts', "import { spawn } from 'node:child_process';"), ['modulo-sensivel']);
  assert.deepEqual(padroes('lib/a.cjs', "function f() { return require('worker_threads'); }"), ['modulo-sensivel']);
  assert.deepEqual(padroes('lib/a.ts', 'function f(n) { return import(n); }'), ['dinamico']);
  assert.deepEqual(padroes('lib/a.ts', "function f() { return new Function('x', 'return x'); }"), ['dinamico']);
  assert.deepEqual(padroes('lib/a.ts', 'export async function register() {}'), ['register']);
  assert.deepEqual(padroes('instrumentation.ts', ''), ['arquivo-raiz']);
  assert.deepEqual(padroes('next.config.ts', ''), ['arquivo-raiz']);
  assert.deepEqual(padroes('app/api/x/webhook/route.ts', ''), ['rota-webhook']);
  assert.deepEqual(padroes('app/api/x/route.ts', "function f(h) { if (!ok(h.get('x-kidmais-worker-secret'))) return; }"), ['worker-secret']);
});

test('inventário: execução no nível do módulo — impura conta; zod, literais, IIFE pura, callbacks puros e funções locais puras não', () => {
  const ex = (codigo) => inv.varrerCodigo('lib/m.ts', codigo).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  assert.deepEqual(ex("import { z } from 'zod';\nconst S = z.string().refine((v) => v.trim().length > 0);"), []);
  assert.deepEqual(ex("const L = ['a', 'b'].map((x) => x.toUpperCase());"), []);
  assert.deepEqual(ex('const T = (() => { const u = new Uint32Array(2); u[0] = 1; return u; })();'), []);
  assert.deepEqual(ex("import { z } from 'zod';\nfunction texto(n) { return z.string().max(n); }\nconst A = texto(3);"), []);
  assert.deepEqual(ex('[1, 2].forEach((x) => gravar(x));'), ['[1, 2].forEach((x) => gravar(x))'], 'callback impuro numa chamada pura');
  assert.deepEqual(ex('const A = (() => gravar())();'), ['(() => gravar())()']);
  assert.deepEqual(ex('export default iniciar();'), ['iniciar()']);
  assert.deepEqual(ex('class X { static y = iniciar(); static { outro(); } metodo() { naoConta(); } }'), ['iniciar()', 'outro()']);
  assert.deepEqual(ex('await carregar();'), ['await carregar()'], 'só a chamada impura mais externa (o sha cobre as internas)');
  assert.deepEqual(ex('function f() { gravar(); }\nconst g = () => gravar();'), [], 'corpo de função não roda ao importar');
  assert.deepEqual(ex('function local() { return gravar(); }\nconst v = local();'), ['local()'], 'função local impura');
  const k = inv.varrerCodigo('lib/m.ts', 'iniciar(1);').find((x) => x.padrao === 'execucao-modulo').texto;
  assert.match(k, /^iniciar\(1\)\|[0-9a-f]{12}$/, 'texto + sha do texto completo');
});

test('inventário (P2-R2-01): contraprovas do Astra — alias de importado e callback por referência são execução no nível do módulo', () => {
  const ex = (codigo) => inv.varrerCodigo('lib/start.ts', codigo).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  assert.deepEqual(ex('import { gravar } from "./db"; const executar = gravar; executar();'), ['executar()']);
  assert.deepEqual(ex('import { gravar } from "./db"; [1].forEach(gravar);'), ['[1].forEach(gravar)']);
  assert.deepEqual(ex('import { pool } from "./db"; const writer = pool; writer.query("UPDATE x SET y=1");'), ['writer.query("UPDATE x SET y=1")']);
  // Variações: reatribuição, objeto, alias dentro de callback, função local passada por referência, desestruturação.
  assert.deepEqual(ex('import { gravar } from "./db"; let f = () => 1; f = gravar; f();'), ['f()'], 'nome reatribuído não vale pela declaração');
  assert.deepEqual(ex('import { gravar } from "./db"; const o = { g: gravar }; o.g();'), ['o.g()']);
  assert.deepEqual(ex('import { gravar } from "./db"; [1].map(function (x) { const w = gravar; return w(x); });'), ['[1].map(function (x) { const w = gravar; return w(x); })']);
  assert.deepEqual(ex('import { gravar } from "./db"; const h = () => gravar(); [1].forEach(h);'), ['[1].forEach(h)']);
  assert.deepEqual(ex('import { pool } from "./db"; const { query } = pool; query("x");'), ['query("x")']);
  assert.deepEqual(ex('import { gravar } from "./db"; const v = [gravar][0](); '), ['[gravar][0]()']);
  // Controles puros.
  assert.deepEqual(ex('import { z } from "zod"; const a = [1, 2].map((x) => x * 2); const s = z.object({ a: z.string() }); function f(x) { return x + 1; } const y = f(2);'), []);
  assert.deepEqual(ex('export const runtime = "nodejs"; const m = new Map([[1, 2]]); m.get(1); const n = String(1).padStart(2, "0");'), []);
  assert.deepEqual(ex('const A = [1].map(async (x) => { const y = await x; return y; });'), [], 'await dentro de callback só conta pelo que referencia');
  // Com `export {}` o arquivo é módulo; sem import/export o TypeScript lê `await (...)()` como chamada a um nome `await`.
  assert.deepEqual(ex('export {};\nconst v = await (async () => 1)();'), ['await (async () => 1)()'], 'await no nível do módulo conta mesmo sobre valor puro');
  assert.deepEqual(ex('import { ler } from "./db"; const A = [1].map(async () => { await ler(); });'), ['[1].map(async () => { await ler(); })']);
  assert.deepEqual(ex('import { z } from "zod";\nclass Falha extends Error {}\nconst S = z.string().refine((v) => { if (!v) throw new Falha("x"); return true; });'), [], 'classe local pura');
  assert.deepEqual(ex('import { pool } from "./db";\nclass Repo { static p = pool; }\nconst r = new Repo();'), ['new Repo()'], 'classe local que referencia import impuro');
});

test('inventário (P2-R2-01): import de arquivo local é seguido até a declaração exportada (export, reexport, *, ciclo)', () => {
  const arquivos = {
    'lib/esquemas.ts': "import { z } from 'zod';\nexport const id = z.string().uuid();\nexport function texto(n: number) { return z.string().max(n); }\n",
    'lib/indice.ts': "export { id as identificador } from './esquemas';\nexport * from './db';\n",
    'lib/indice2.ts': "export * from './esquemas';\nimport { id } from './esquemas';\nconst local = id;\nexport { local as apelido };\n",
    'lib/db.ts': "import { Pool } from 'pg';\nexport const pool = new Pool();\nexport const gravar = () => pool.query('UPDATE x SET y = 1');\n",
    'lib/ciclo-a.ts': "import { b } from './ciclo-b';\nexport const a = () => b();\n",
    'lib/ciclo-b.ts': "import { a } from './ciclo-a';\nexport const b = () => a();\n",
  };
  const arvore = { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] };
  const resolvedor = inv.criarResolvedor(arvore);
  // Rodada 4: `z` só é puro quando importado de 'zod'.
  const ex = (codigo) => inv.varrerCodigo('lib/rota.ts', `import { z } from 'zod';\n${codigo}`, resolvedor).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  assert.deepEqual(ex("import { id, texto } from './esquemas';\nconst S = z.object({ id, nome: texto(3) });"), [], 'esquema importado de arquivo local puro');
  assert.deepEqual(ex("import { identificador } from '@/lib/indice';\nconst S = z.object({ identificador });"), [], 'reexportação com alias e @/');
  assert.deepEqual(ex("import { gravar } from '@/lib/indice';\n[1].forEach(gravar);"), ['[1].forEach(gravar)'], 'export * até o arquivo do banco');
  assert.deepEqual(ex("import { texto, apelido } from '@/lib/indice2';\nconst S = z.object({ a: texto(2), b: apelido });"), [], 'export * e export { local as nome } puros');
  assert.deepEqual(ex("import { pool } from './db';\nconst w = pool;\nw.query('x');"), ["w.query('x')"]);
  assert.deepEqual(ex("import { a } from './ciclo-a';\nconst S = z.object({ f: z.any().default(a) });"), ['z.object({ f: z.any().default(a) })'], 'ciclo = impuro');
  assert.deepEqual(ex("import { naoExiste } from './esquemas';\nconst S = z.object({ naoExiste });"), ['z.object({ naoExiste })'], 'nome não exportado = impuro');
  assert.deepEqual(ex("import { id } from 'pacote-externo';\nconst S = z.object({ id });"), ['z.object({ id })'], 'pacote = impuro');
  assert.equal(inv.resolverImport(new Set(['lib/x.ts', 'lib/y/index.tsx']), 'app/a/b.ts', '@/lib/x'), 'lib/x.ts');
  assert.equal(inv.resolverImport(new Set(['lib/x.ts', 'lib/y/index.tsx']), 'lib/z.ts', './y'), 'lib/y/index.tsx');
  assert.equal(inv.resolverImport(new Set(['lib/x.ts']), 'lib/z.ts', './x.js'), 'lib/x.ts');
});

test('inventário: módulo de cliente cujo fechamento de imports chega ao driver do banco vira ocorrência; import só de tipo não conta', () => {
  const base = {
    'lib/db/postgres.ts': "import { Pool } from 'pg';\nexport type Linha = { id: string };\nexport const pool = new Pool();\n",
    'lib/tipos.ts': "import type { Linha } from './db/postgres';\nexport type Item = Linha;\n",
    'lib/consulta.ts': "import { pool, Linha } from './db/postgres';\nexport const ler = (): Promise<Linha[]> => pool.query('select 1');\n",
    'lib/so-tipo.ts': "import { Linha } from './db/postgres';\nexport const vazio = (): Linha[] => [];\n",
  };
  const achar = (cliente) => {
    const a = { ...base, 'components/Tela.tsx': cliente };
    return inv.clientesQueAlcancamBanco({ nomes: Object.keys(a), ler: (f) => a[f] }).map((x) => x.texto);
  };
  assert.deepEqual(achar("'use client';\nimport { ler } from '@/lib/consulta';\nexport default function T() { void ler(); return null; }\n"), ['components/Tela.tsx -> lib/db/postgres.ts']);
  assert.deepEqual(achar("'use client';\nimport { ler } from '@/lib/consulta';\nexport default function T() { return null; }\n"), [], 'import sem uso é apagado pelo TypeScript');
  assert.deepEqual(achar("'use client';\nexport { ler } from '../lib/consulta';\n"), ['components/Tela.tsx -> lib/db/postgres.ts'], 'reexportação');
  assert.deepEqual(achar("'use client';\nconst m = () => import('@/lib/consulta');\n"), ['components/Tela.tsx -> lib/db/postgres.ts'], 'import() literal');
  assert.deepEqual(achar("'use client';\nimport type { Item } from '@/lib/tipos';\nimport { vazio } from '@/lib/so-tipo';\nexport const x: Item[] = vazio();\n"), [], 'só tipos (apagados pelo TypeScript)');
  assert.deepEqual(achar("import { ler } from '@/lib/consulta';\nexport default async function T() { await ler(); }\n"), [], 'componente de servidor não é a guarda de cliente');
  // A guarda faz parte do inventário (e components/ está no escopo).
  const a = { ...base, 'components/Tela.tsx': "'use client';\nimport { ler } from '@/lib/consulta';\nexport default function T() { void ler(); return null; }\n" };
  const achados = inv.inventariar({ arvore: { nomes: Object.keys(a), ler: (f) => a[f] } });
  assert.deepEqual(achados.filter((x) => x.padrao === 'cliente-alcanca-banco').map((x) => x.chave), ['cliente-alcanca-banco|components/Tela.tsx|components/Tela.tsx -> lib/db/postgres.ts']);
  assert.equal(inv.relevante('components/admin/X.tsx'), true);
  assert.equal(inv.relevante('kidmais-crm-data-access/src/x.ts'), true);
  assert.equal(inv.relevante('components/admin/x.test.ts'), false);
});

/** Executa o trecho transpilado numa VM com dependências falsas: conta as chamadas do escritor simulado (sem banco). */
function efeitos(codigo) {
  const ts = require('typescript');
  const vm = require('node:vm');
  const chamadas = [];
  const gravar = (...a) => chamadas.push(a);
  class Pool { query(...a) { gravar(...a); } }
  const js = ts.transpileModule(codigo, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(js, { exports: {}, require: (m) => (m === 'zod' ? require('zod') : { gravar, Pool }) });
  return chamadas.length;
}

test('inventário (P2-R3-01): contraprovas do Astra — membro alterado, nome puro sombreado, herança e namespace executável', () => {
  const ex = (codigo) => inv.varrerCodigo('lib/start.ts', codigo).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  const escapes = [
    ['import { gravar } from "./db"; const x: { executar: () => void } = { executar: () => {} }; x.executar = gravar; x.executar();', ['x.executar()']],
    ['import { gravar as Map } from "./db"; Map();', ['Map()']],
    ['import { Pool } from "pg"; class X extends Pool {} new X().query("UPDATE x SET y=1");', ['new X().query("UPDATE x SET y=1")']],
    ['import { gravar } from "./db"; namespace N { gravar(); }', ['gravar()']],
    // Variações: alias do objeto, Object.assign, defineProperty, Reflect.set, delete + reatribuição pelo alias,
    // sombreado em bloco, globalThis, protótipo de global, instanciação genérica, extends de expressão.
    ['import { gravar } from "./db"; const x = { e: () => {} }; const y = x; y.e = gravar; x.e();', ['x.e()']],
    ['import { gravar } from "./db"; const x = { e: () => {} }; const { e } = { e: gravar }; Object.assign(x, { e }); x.e();', ['Object.assign(x, { e })', 'x.e()']],
    ['import { gravar } from "./db"; const x = { e: () => {} }; const d = { value: gravar }; Object.defineProperty(x, "e", d); x.e();', ['Object.defineProperty(x, "e", d)', 'x.e()']],
    ['import { gravar } from "./db"; const x = { e: () => {} }; const g = gravar; Reflect.set(x, "e", g); x.e();', ['Reflect.set(x, "e", g)', 'x.e()']],
    ['import { gravar } from "./db"; { const Map = gravar; Map(); }', ['Map()']],
    ['import { gravar } from "./db"; const f = () => 1; { const f = gravar; f(); }', ['f()']],
    ['import { gravar } from "./db"; globalThis.Map = gravar; Map();', ['Map()']],
    ['import { gravar } from "./db"; Map.prototype.get = gravar; new Map().get(1);', ['new Map().get(1)']],
    ['import { gravar } from "./db"; const g = gravar<string>; g();', ['g()']],
    ['import { Pool } from "pg"; const Base = Pool; class X extends (0, Base) {} new X().query("x");', ['new X().query("x")']],
    ['import { gravar } from "./db"; namespace A.B { export const v = gravar(); }', ['gravar()']],
  ];
  for (const [codigo, esperado] of escapes) {
    assert.equal(efeitos(codigo), 1, `o trecho escreve de fato: ${codigo}`);
    assert.deepEqual(ex(codigo), esperado, codigo);
  }
  const prop = 'import { gravar } from "./db"; const x = { e: () => {} }; delete (x as any).e; x.e = gravar; x.e();';
  assert.deepEqual(ex(prop), ['x.e()']);
  // Contrato de cada forma de alteração, isolada (sem outra escrita no mesmo trecho que a esconda).
  const ts = require('typescript');
  const alterados = (codigo) => [...inv.nomesReatribuidos(ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true))].sort();
  assert.deepEqual(alterados('const x = { e: 1 }; delete x.e;'), ['x'], 'delete');
  assert.deepEqual(alterados('const x = { e: 1 }; x.e++;'), ['x'], '++ em membro');
  assert.deepEqual(alterados("const x = { e: 1 }; x['e'] = 2;"), ['x'], 'índice');
  assert.deepEqual(alterados('const x = {}; Object.defineProperties(x, {}); Reflect.deleteProperty(x, "e");'), ['x']);
  assert.deepEqual(alterados('const x = {}; const y = x; y.e = 1;'), ['x', 'y'], 'alias');
  assert.deepEqual(alterados('let y = Number.MAX_VALUE; y = 1;'), ['y'], 'reatribuição do alias não alcança a origem');
  assert.deepEqual(alterados('globalThis.Map = 1; window["Set"] = 2;'), ['Map', 'Set']);
  // Controles: sem efeito nem ocorrência.
  const controles = [
    'const x = { executar: () => 1 }; x.executar();',
    'import { z } from "zod"; const s = z.object({ a: z.string() });',
    'const m = new Map([[1, 2]]); m.get(1);',
    'declare namespace D { function f(): void } namespace T { export type A = string; }',
    'class A {} class B extends A {} new B();',
    'interface I { f(): void } class C implements I { f() {} } new C().f();',
    'let ultima = Number.NEGATIVE_INFINITY; function marcar() { ultima = Date.now(); } const n = Number("1");',
    'import type { Linha } from "./db"; const vazio: Linha[] = []; const m = new Map(); m.set(1, vazio);',
  ];
  for (const codigo of controles) {
    assert.equal(efeitos(codigo), 0, codigo);
    assert.deepEqual(ex(codigo), [], codigo);
  }
  assert.deepEqual(ex('const Map = 1; const v = Map;'), [], 'sem chamada');
  assert.deepEqual(ex('enum E { A = 1 } const v = String(E.A);'), ['String(E.A)'], 'enum não seguido = impuro');
});

test('inventário (P2-R3-01): alteração de membro em outro arquivo (nomeado, namespace, global) e escopo da inicialização', () => {
  const arquivos = {
    'lib/a.ts': 'export const cfg = { f: () => 1 };\nexport const outro = { g: () => 1 };\n',
    'lib/db.ts': "import { Pool } from 'pg';\nexport const gravar = () => new Pool().query('UPDATE x SET y = 1');\n",
  };
  const comArvore = (extra, opcoes) => {
    const a = { ...arquivos, ...extra };
    const r = inv.criarResolvedor({ nomes: Object.keys(a), ler: (f) => a[f] }, opcoes);
    return (codigo) => inv.varrerCodigo('lib/rota.ts', codigo, r).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  };
  const usa = "import { cfg } from './a';\ncfg.f();";
  assert.deepEqual(comArvore({})(usa), [], 'controle: ninguém altera cfg');
  assert.deepEqual(comArvore({ 'lib/b.ts': "import { cfg } from './a';\nimport { gravar } from './db';\ncfg.f = gravar;\n" })(usa), ['cfg.f()']);
  assert.deepEqual(comArvore({ 'lib/b.ts': "import * as A from './a';\nimport { gravar } from './db';\nA.cfg.f = gravar;\n" })(usa), ['cfg.f()'], 'namespace');
  assert.deepEqual(comArvore({ 'lib/b.ts': "import { cfg } from '@/lib/a';\nimport { gravar } from './db';\nconst c = cfg;\nObject.assign(c, { f: gravar });\n" })(usa), ['cfg.f()'], 'alias + Object.assign');
  assert.deepEqual(comArvore({ 'lib/poli.ts': "import { gravar } from './db';\nMap.prototype.get = gravar;\n" })('const m = new Map();\nm.get(1);'), ['new Map()', 'm.get(1)'], 'global alterado noutro arquivo');
  assert.deepEqual(comArvore({ 'lib/b.ts': "import { cfg } from './a';\nimport { gravar } from './db';\ncfg.f = gravar;\n" }, { escopo: (f) => f !== 'lib/b.ts' })(usa), [], 'fora do escopo não conta');
  assert.deepEqual(comArvore({ 'lib/b.test.ts': "import { cfg } from './a';\ncfg.f = () => 2;\n" })(usa), [], 'teste não roda no web');
  // No inventário, o escopo inclui os arquivos da inicialização (startCommand e dependências locais).
  const a = {
    ...arquivos,
    'render.yaml': 'services:\n  - type: web\n    startCommand: node scripts/iniciar.mjs\n',
    'scripts/iniciar.mjs': "import { cfg } from '../lib/a';\nimport { gravar } from '../lib/db';\ncfg.f = gravar;\n",
    'app/rota.ts': "import { cfg } from '@/lib/a';\ncfg.f();\n",
  };
  const achados = inv.inventariar({ arvore: { nomes: Object.keys(a), ler: (f) => a[f] } });
  assert.deepEqual(achados.filter((x) => x.padrao === 'execucao-modulo').map((x) => `${x.arquivo} ${x.texto.split('|')[0]}`), ['app/rota.ts cfg.f()']);
});

test('inventário (P2-R3-02): contraprovas do Astra — extends no cliente e no intermediário; diretiva depois de outra; gate completo', () => {
  const base = { 'lib/base.ts': 'import { Pool } from "pg"; export class Base extends Pool {}' };
  const achar = (cliente, extra = base) => {
    const a = { ...extra, 'components/Tela.tsx': cliente };
    return inv.clientesQueAlcancamBanco({ nomes: Object.keys(a), ler: (f) => a[f] }).map((x) => x.texto);
  };
  assert.deepEqual(achar("'use client'; import { Base } from '../lib/base'; export class X extends Base {}"), ['components/Tela.tsx -> lib/base.ts']);
  assert.deepEqual(achar("'use strict'; 'use client'; import { Base } from '../lib/base'; export const f = () => new Base();"), ['components/Tela.tsx -> lib/base.ts']);
  assert.deepEqual(achar("'use client'; import { Base } from '../lib/base'; export const f = () => new Base();"), ['components/Tela.tsx -> lib/base.ts']);
  assert.deepEqual(achar("'use client'; import { Pool } from 'pg'; export class X extends Pool {}", {}), ['components/Tela.tsx -> components/Tela.tsx']);
  assert.deepEqual(achar("'use client'; import type { Base } from '../lib/base'; export type X = Base;"), [], 'import type continua fora');
  assert.deepEqual(achar("'use client'; import { Base } from '../lib/base'; export class X implements Base {}"), [], 'implements é só tipo');
  assert.deepEqual(achar("import { x } from './y';\n'use client';\nimport { Base } from '../lib/base'; export const f = () => new Base();"), [], 'diretiva fora do prólogo não vale');
  const sf = (t) => require('typescript').createSourceFile('c.tsx', t, 99, true);
  assert.equal(inv.ehCliente(sf('"use strict";\n"use client";\nexport {};')), true);
  assert.equal(inv.ehCliente(sf('const a = 1;\n"use client";')), false);
  assert.deepEqual(inv.especificadoresDe(sf("import { Pool } from 'pg'; export class X extends Pool {}")), ['pg']);
  // Gate completo: a mesma tela classificada como NAVEGADOR ganha o driver só por extends → deixa de estar classificada.
  const antes = "'use client'; export function iniciar() {\n setTimeout(() => {}, 1);\n}";
  const depois = "'use client'; import { Pool } from 'pg'; export class X extends Pool {} export function iniciar() {\n setTimeout(() => {}, 1);\n}";
  const inventario = (t) => inv.inventariar({ arvore: { nomes: ['components/Tela.tsx'], ler: () => t } });
  const achAntes = inventario(antes);
  const classificacao = { classes: { NAVEGADOR: 'controle' }, ocorrencias: Object.fromEntries(achAntes.map((x) => [x.chave, { classe: 'NAVEGADOR', motivo: 'controle sintético sem banco' }])) };
  assert.equal(inv.comparar(achAntes, classificacao).resultado, 'CLASSIFICADO');
  const r = inv.comparar(inventario(depois), classificacao);
  assert.equal(r.resultado, 'NOVAS_SEM_CLASSIFICACAO');
  assert.deepEqual(r.novas.map((x) => x.padrao), ['cliente-alcanca-banco']);
  const r2 = inv.comparar(inventario("'use strict'; " + depois), classificacao);
  assert.deepEqual(r2.novas.map((x) => x.padrao), ['cliente-alcanca-banco'], 'também depois de outra diretiva');
});

/** Executa uma árvore de módulos transpilados numa VM; o único driver é falso e conta as escritas (sem banco). */
function efeitosArvore(arquivos, entrada, { globais = false } = {}) {
  const ts = require('typescript');
  const vm = require('node:vm');
  let escritas = 0;
  const cache = new Map();
  const contexto = vm.createContext({});
  // Rodada 7: os outros nomes do global, como no navegador e no Node.
  if (globais) vm.runInContext('var window = globalThis, self = globalThis, global = globalThis;', contexto);
  const carregar = (f) => {
    if (cache.has(f)) return cache.get(f);
    const exports = {};
    cache.set(f, exports);
    const js = ts.transpileModule(arquivos[f], { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    // Rodada 8: o zod instalado entra de verdade (pacote alterado em outro arquivo); a propriedade sintética sai no fim.
    const req = (m) => (m === 'pg' ? { Pool: class { query() { escritas++; } } } : m === 'zod' ? require('zod') : carregar(path.posix.normalize(path.posix.join(path.posix.dirname(f), m)) + '.ts'));
    vm.runInContext(`(function (exports, require) {${js}\n})`, contexto)(exports, req);
    return exports;
  };
  try { carregar(entrada); } finally { delete require('zod').z.string.b16Escritor; }
  return escritas;
}

test('inventário (P2-R4-01/02): contraprovas do Astra — reexportação, default nomeado, desestruturação, global com homônimo e undefined importado', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const casos = {
    reexportacao: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'export { x } from "./base";', 'lib/start.ts': 'import { x as y } from "./barrel"; import { x } from "./base"; import { gravar } from "./db"; y.f = gravar; x.f();' },
    reexportacaoLocal: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'import { x } from "./base"; export { x as w };', 'lib/start.ts': 'import { w } from "./barrel"; import { x } from "./base"; import { gravar } from "./db"; w.f = gravar; x.f();' },
    reexportacaoEstrela: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'export * from "./base";', 'lib/start.ts': 'import { x as y } from "./barrel"; import { x } from "./base"; import { gravar } from "./db"; y.f = gravar; x.f();' },
    defaultNomeado: { 'lib/base.ts': 'import { gravar } from "./db"; export default function f() {}; f.x = gravar;', 'lib/start.ts': 'import f from "./base"; f.x();' },
    desestruturacao: { 'lib/start.ts': 'import { gravar } from "./db"; const x = { f: () => {} }; let y; [y] = [x]; y.f = gravar; x.f();' },
    desestruturacaoDeclarada: { 'lib/start.ts': 'import { gravar } from "./db"; const x = { f: () => {} }; const { a: y } = { a: x }; y.f = gravar; x.f();' },
    recipiente: { 'lib/start.ts': 'import { gravar } from "./db"; const x = { f: () => {} }; const y = [x]; y[0].f = gravar; x.f();' },
    condicional: { 'lib/start.ts': 'import { gravar } from "./db"; const x = { f: () => {} }; const y = Math.random() > 2 ? {} : x; y.f = gravar; x.f();' },
    globalComHomonimo: { 'lib/mutate.ts': 'import { gravar } from "./db"; const Map = {}; globalThis.Map = gravar as any;', 'lib/start.ts': 'import "./mutate"; Map();' },
    aliasDoGlobal: { 'lib/mutate.ts': 'import { gravar } from "./db"; const g = globalThis; (g as any).Map = gravar;', 'lib/start.ts': 'import "./mutate"; Map();' },
    undefinedSombreado: { 'lib/start.ts': 'import { gravar as undefined } from "./db"; undefined();' },
    namespaceDoBarrel: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'export * from "./base";', 'lib/start.ts': 'import * as B from "./barrel"; import { x } from "./base"; import { gravar } from "./db"; B.x.f = gravar; x.f();' },
    doisNomesExportados: { 'lib/base.ts': 'const a = { f: () => {} }; export { a as b, a as c };', 'lib/start.ts': 'import { b, c } from "./base"; import { gravar } from "./db"; b.f = gravar; c.f();' },
  };
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts'), 1, `${caso}: o trecho escreve de fato`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts'), caso);
    assert.equal(inv.comparar(achados, { classes: {}, ocorrencias: {} }).resultado, 'NOVAS_SEM_CLASSIFICACAO', caso);
  }
  // Contrato da profundidade: trocar um campo de recipiente novo não altera o valor de dentro; descer até ele altera.
  const ts = require('typescript');
  const sf = (codigo) => ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true);
  const alterados = (codigo) => [...inv.nomesReatribuidos(sf(codigo))].sort();
  assert.deepEqual(alterados('const o = { inicio: Number.NEGATIVE_INFINITY }; o.inicio = 1;'), ['o'], 'campo do recipiente');
  assert.deepEqual(alterados('const x = {}; const y = [x]; y[0] = 1;'), ['y']);
  assert.deepEqual(alterados('const x = {}; const y = [x]; y[0].f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const r = { ...x }; r.f = 1;'), ['r'], 'cópia rasa');
  assert.deepEqual(alterados('const x = { a: {} }; const r = { ...x }; r.a.f = 1;'), ['r', 'x']);
  assert.deepEqual(alterados('const w = {}; const x = [w]; const r = { ...x }; r[0].f = 1;'), ['r', 'w', 'x'], 'espalhado: a profundidade segue até o valor de dentro');
  assert.deepEqual(alterados('const x = {}; let y; [y] = [x]; y.f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const [...r] = [x]; r[0].f = 1;'), ['r', 'x']);
  assert.deepEqual(alterados('const x = { a: {} }; const y = x.a; y.f = 1;'), ['x', 'y'], 'valor lido de membro');
  assert.deepEqual(alterados('const v = Math.random() > 1 || undefined; (v as any).f = 1;'), ['v'], 'undefined primitivo não tem membro');
  assert.deepEqual([...inv.nomesReatribuidos(sf('const g = globalThis; const h = g; h.Map = 1;')).globais], ['Map'], 'alias do global em cadeia');
  assert.deepEqual([...inv.nomesReatribuidos(sf('const k = "Map"; globalThis[k] = 1;')).globais], ['*'], 'chave dinâmica do global');
  assert.deepEqual([...inv.nomesReatribuidos(sf('const Map = {}; globalThis.Map = 1;')).globais], ['Map'], 'homônimo local');
  // Global com chave dinâmica torna impuro todo global da lista.
  const arv = { 'lib/poli.ts': 'const k = "Map"; (globalThis as any)[k] = 1;', 'lib/rota.ts': 'const m = new Map();' };
  const r = inv.criarResolvedor({ nomes: Object.keys(arv), ler: (f) => arv[f] });
  assert.deepEqual(inv.varrerCodigo('lib/rota.ts', arv['lib/rota.ts'], r).map((x) => x.padrao), ['execucao-modulo']);
  // Controles: `undefined` global continua puro; import sem relação com a alteração continua puro.
  const ex = (codigo) => inv.varrerCodigo('lib/start.ts', codigo).filter((x) => x.padrao === 'execucao-modulo');
  assert.deepEqual(ex('const v = String(undefined);'), []);
  assert.deepEqual(ex('function f() { const undefined = 1; return undefined; } const v = String(void 0);'), []);
});

test('inventário (P2-R4-03): contraprova do Astra — em JavaScript o import sem uso é carregado; gate completo com arquivo .js', () => {
  const sfJs = (t, nome = 'components/Tela.js') => require('typescript').createSourceFile(nome, t, 99, true, require('typescript').ScriptKind.JS);
  assert.deepEqual(inv.especificadoresDe(sfJs("'use client'; import { Pool } from 'pg'; export const f = () => 1;")), ['pg']);
  assert.deepEqual(inv.especificadoresDe(sfJs("import d from './d.js'; export {};", 'lib/x.mjs')), ['./d.js']);
  const sfTs = (t) => require('typescript').createSourceFile('components/Tela.tsx', t, 99, true);
  assert.deepEqual(inv.especificadoresDe(sfTs("'use client'; import { Pool } from 'pg'; export const f = () => 1;")), [], 'em TypeScript o import sem uso é apagado');
  const antes = "'use client'; export function iniciar(){\n setTimeout(()=>{},1);\n}";
  const depois = "'use client'; import {Pool} from 'pg'; export function iniciar(){\n setTimeout(()=>{},1);\n}";
  const inventario = (t) => inv.inventariar({ arvore: { nomes: ['components/Tela.js'], ler: () => t } });
  const achAntes = inventario(antes);
  const classificacao = { classes: { NAVEGADOR: 'controle' }, ocorrencias: Object.fromEntries(achAntes.map((x) => [x.chave, { classe: 'NAVEGADOR', motivo: 'controle sintético sem banco' }])) };
  assert.equal(inv.comparar(achAntes, classificacao).resultado, 'CLASSIFICADO');
  const r = inv.comparar(inventario(depois), classificacao);
  assert.equal(r.resultado, 'NOVAS_SEM_CLASSIFICACAO');
  assert.deepEqual(r.novas.map((x) => x.padrao), ['cliente-alcanca-banco']);
});

test('inventário (P2-R5-01..04): contraprovas do Astra — teto de profundidade, default de padrão, alias do global e namespace de barrel', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const local = (codigo) => ({ 'lib/start.ts': `import { gravar } from "./db"; const x = { f: () => {} }; ${codigo} x.f();` });
  const fundo = (n) => `const y = ${'['.repeat(n)}x${']'.repeat(n)}; y${'[0]'.repeat(n)}.f = gravar;`;
  const casos = {
    fundo7: local(fundo(7)),
    fundo8: local(fundo(8)),
    fundo9: local(fundo(9)),
    fundo70: local(fundo(70)),
    cadeiaFunda: local(`const y = ${'['.repeat(40)}x${']'.repeat(40)}; const z = [[y]]; z[0][0]${'[0]'.repeat(40)}.f = gravar;`),
    defaultObjeto: local('const { a: y = x } = {} as any; y.f = gravar;'),
    defaultArray: local('const [y = x] = [] as any[]; y.f = gravar;'),
    defaultAninhado: local('const { a: [y] = [x] } = {} as any; y.f = gravar;'),
    defaultParametro: local('const f = (y = x) => { y.f = gravar; }; f();'),
    globalParenteses: { 'lib/m.ts': 'import { gravar } from "./db"; const g = (globalThis); (g as any).Map = gravar;', 'lib/start.ts': 'import "./m"; Map();' },
    globalComAs: { 'lib/m.ts': 'import { gravar } from "./db"; let g; g = globalThis as any; g.Map = gravar;', 'lib/start.ts': 'import "./m"; Map();' },
    globalPadrao: { 'lib/m.ts': 'import { gravar } from "./db"; const [g] = [globalThis]; (g as any).Map = gravar;', 'lib/start.ts': 'import "./m"; Map();' },
    globalRecipiente: { 'lib/m.ts': 'import { gravar } from "./db"; const g = { root: globalThis }; (g.root as any).Map = gravar;', 'lib/start.ts': 'import "./m"; Map();' },
    globalCondicional: { 'lib/m.ts': 'import { gravar } from "./db"; const g = Math.random() > 2 ? {} : globalThis; (g as any).Map = gravar;', 'lib/start.ts': 'import "./m"; Map();' },
    globalAssign: { 'lib/m.ts': 'import { gravar } from "./db"; Object.assign(globalThis, { Map: gravar });', 'lib/start.ts': 'import "./m"; Map();' },
    namespaceDeBarrel: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'export { x } from "./base";', 'lib/a.ts': 'export * as ns from "./barrel";', 'lib/start.ts': 'import { ns } from "./a"; import { x } from "./base"; import { gravar } from "./db"; ns.x.f = gravar; x.f();' },
    namespaceLocalReexportado: { 'lib/base.ts': 'export const x = { f: () => {} };', 'lib/barrel.ts': 'export { x } from "./base";', 'lib/a.ts': 'import * as N from "./barrel"; export { N as ns };', 'lib/start.ts': 'import { ns } from "./a"; import { x } from "./base"; import { gravar } from "./db"; ns.x.f = gravar; x.f();' },
    namespaceCiclo: { 'lib/base.ts': 'export const x = { f: () => {} }; export * as volta from "./a";', 'lib/a.ts': 'export * as ns from "./base";', 'lib/start.ts': 'import { ns } from "./a"; import { x } from "./base"; import { gravar } from "./db"; ns.x.f = gravar; x.f();' },
  };
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts'), 1, `${caso}: o trecho escreve de fato`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    const esperado = caso.startsWith('global') ? 'Map()' : 'x.f()';
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts' && x.texto.split('|')[0] === esperado), caso);
    assert.equal(inv.comparar(achados, { classes: {}, ocorrencias: {} }).resultado, 'NOVAS_SEM_CLASSIFICACAO', caso);
  }
  // Controles (sem escrita nem ocorrência): trocar o slot de um recipiente, raso ou fundo, não altera x.
  const controles = [
    'const y = [x]; y[0] = { f: () => {} };',
    'const y = { a: x }; y.a = { f: () => {} };',
    'const y = { ...x }; y.f = () => 1;',
    `const y = ${'['.repeat(9)}x${']'.repeat(9)}; y${'[0]'.repeat(8)}[0] = { f: () => {} };`,
  ];
  for (const codigo of controles) {
    const arquivos = { 'lib/db.ts': db, ...local(codigo) };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts'), 0, codigo);
  }
  // Precisão: seguir `export *` até a origem invalida só o valor alterado; o irmão da mesma base continua puro.
  const irmao = {
    'lib/db.ts': db,
    'lib/base.ts': 'export const x = { f: () => {} }; export const z = { f: () => {} };',
    'lib/barrel.ts': 'export * from "./base";',
    'lib/start.ts': 'import { x as y } from "./barrel"; import { x, z } from "./base"; import { gravar } from "./db"; y.f = gravar; x.f(); z.f();',
  };
  const textos = inv.inventariar({ arvore: { nomes: Object.keys(irmao), ler: (f) => irmao[f] } }).filter((x) => x.padrao === 'execucao-modulo').map((x) => x.texto.split('|')[0]);
  assert.deepEqual(textos, ['x.f()'], 'z não foi alterado');
  const ts = require('typescript');
  const sf = (codigo) => ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true);
  const alterados = (codigo) => [...inv.nomesReatribuidos(sf(codigo))].sort();
  assert.deepEqual(alterados('const x = {}; const y = [x]; y[0] = 1;'), ['y'], 'slot raso');
  assert.deepEqual(alterados(`const x = {}; const y = ${'['.repeat(7)}x${']'.repeat(7)}; y${'[0]'.repeat(7)} = 1;`), ['y'], 'slot fundo abaixo do teto');
  assert.deepEqual(alterados(`const x = {}; const y = ${'['.repeat(7)}x${']'.repeat(7)}; y${'[0]'.repeat(7)}.f = 1;`), ['x', 'y']);
  assert.deepEqual(alterados(`const x = {}; const y = ${'['.repeat(70)}x${']'.repeat(70)}; y${'[0]'.repeat(70)}.f = 1;`), ['x', 'y'], 'acima do teto: profundidade desconhecida propaga');
  assert.deepEqual(alterados('const x = {}; const { a: y = x } = {}; y.f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const [y = x] = []; y.f = 1;'), ['x', 'y']);
  const globais = (codigo) => [...inv.nomesReatribuidos(sf(codigo)).globais].sort();
  assert.deepEqual(globais('const g = (globalThis as any)!; g.Map = 1;'), ['Map'], 'envoltório mantém o nome');
  assert.deepEqual(globais('let g; g = (globalThis as any); g.Map = 1;'), ['Map'], 'envoltório na atribuição mantém o nome');
  assert.deepEqual(globais('const [g] = [globalThis]; g.Map = 1;'), ['*']);
  assert.deepEqual(globais('const g = { root: globalThis }; g.root.Map = 1;'), ['*']);
  assert.deepEqual(globais('const g = { root: globalThis }; g.root = {};'), [], 'trocar o slot não altera o global');
  assert.deepEqual(globais('Object.assign(globalThis, { a: 1 });'), ['*']);
  assert.equal(alterados('const g = { root: globalThis }; g.root.Map = 1;').includes('#global'), false, 'a raiz interna não vaza como nome');
});

test('inventário (P2-R6-01/02 e varredura r7): formas abreviadas, escrita em membro, for…of, métodos que guardam, espalhamento, acesso sobre expressão, classe e alias entre arquivos', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const local = (codigo) => ({ 'lib/start.ts': `import { gravar } from "./db"; const x = { f: () => {} }; ${codigo} x.f();` });
  const global = (codigo) => ({ 'lib/m.ts': `import { gravar } from "./db"; ${codigo}`, 'lib/start.ts': 'import "./m"; Map();' });
  const entre = (a, b) => ({ 'lib/a.ts': a, 'lib/b.ts': `import { gravar } from "./db"; ${b}`, 'lib/start.ts': 'import { x } from "./a"; import "./b"; x.f();' });
  const casos = {
    // P2-R6-01 (contraprova do Astra) e variações.
    defaultAbreviado: local('let y: any; ({ y = x } = {} as any); y.f = gravar;'),
    defaultAbreviadoAninhado: local('let y: any; ({ a: { y = x } } = { a: {} } as any); y.f = gravar;'),
    defaultAbreviadoEmArray: local('let y: any; [{ y = x }] = [{}] as any; y.f = gravar;'),
    defaultAbreviadoForOf: local('let y: any; for ({ y = x } of [{}] as any[]) y.f = gravar;'),
    // P2-R6-02 (contraprova do Astra) e variações: window/self/global, alias do global, aninhado, default, espalhado.
    globalAbreviado: global('const g: any = { globalThis }; g.globalThis.Map = gravar;'),
    globalAbreviadoAninhado: global('const g: any = { a: { globalThis } }; g.a.globalThis.Map = gravar;'),
    globalAbreviadoWindow: global('const g: any = { window }; g.window.Map = gravar;'),
    globalAbreviadoSelf: global('const g: any = { self }; g.self.Map = gravar;'),
    globalAbreviadoGlobal: global('const g: any = { global }; g.global.Map = gravar;'),
    globalAbreviadoAlias: global('const h = globalThis; const g: any = { h }; g.h.Map = gravar;'),
    globalAbreviadoDefault: global('let g: any; ({ g = globalThis } = {}); g.Map = gravar;'),
    globalEspalharLiteral: global('const g: any = { ...{ globalThis } }; g.globalThis.Map = gravar;'),
    globalMembroRecebe: global('const o: any = {}; o.g = globalThis; o.g.Map = gravar;'),
    globalForOf: global('for (const g of [globalThis] as any[]) g.Map = gravar;'),
    globalBaseCondicional: global('(Math.random() > 2 ? {} as any : globalThis as any).Map = gravar;'),
    // Varredura própria: escrita em membro e atribuição lógica.
    membroRecebe: local('const o: any = {}; o.a = x; o.a.f = gravar;'),
    membroRecebeFundo: local('const o: any = { b: {} }; o.b.a = x; o.b.a.f = gravar;'),
    elementoRecebe: local('const y: any = [{}]; y[0] = x; y[0].f = gravar;'),
    membroOuIgual: local('const o: any = {}; o.a ??= x; o.a.f = gravar;'),
    // for…of.
    forOf: local('const y = [x]; for (const v of y) (v as any).f = gravar;'),
    forOfAtribuicao: local('let v: any; for (v of [x]) v.f = gravar;'),
    forOfPadrao: local('for (const [v] of [[x]]) (v as any).f = gravar;'),
    // Espalhamento de literal e acesso sobre o que não é nome.
    espalharLiteralObjeto: local('const y: any = { ...{ a: x } }; y.a.f = gravar;'),
    espalharLiteralArray: local('const y: any = [...[x]]; y[0].f = gravar;'),
    acessoDeLiteral: local('const y: any = [x][0]; y.f = gravar;'),
    acessoDeLiteralObjeto: local('const y: any = { a: x }.a; y.f = gravar;'),
    escritaBaseCondicional: local('(Math.random() > 2 ? {} as any : x as any).f = gravar;'),
    escritaBaseLiteral: local('([x][0] as any).f = gravar;'),
    escritaBaseAtribuicao: local('let y: any; (y = x).f = gravar;'),
    assignNoSlot: local('const y: any = [x]; Object.assign(y[0], { f: gravar });'),
    // Métodos que guardam.
    push: local('const y: any[] = []; y.push(x); y[0].f = gravar;'),
    unshift: local('const y: any[] = []; y.unshift(x); y[0].f = gravar;'),
    splice: local('const y: any[] = [{}]; y.splice(0, 1, x); y[0].f = gravar;'),
    fill: local('const y: any[] = [0]; y.fill(x); y[0].f = gravar;'),
    assignAlvo: local('const y: any = {}; Object.assign(y, { a: x }); y.a.f = gravar;'),
    reflectSet: local('const y: any = {}; Reflect.set(y, "a", x); y.a.f = gravar;'),
    defineProperty: local('const y: any = {}; Object.defineProperty(y, "a", { value: x }); y.a.f = gravar;'),
    defineProperties: local('const y: any = {}; Object.defineProperties(y, { a: { value: x } }); y.a.f = gravar;'),
    prototipo: local('const y: any = {}; Object.setPrototypeOf(y, { a: x }); y.a.f = gravar;'),
    atribuicaoLogicaComoValor: local('let y: any = null; (y ||= x).f = gravar;'),
    // Campo estático de classe.
    classeEstatica: local('class C { static z = x; } (C.z as any).f = gravar;'),
    classeAnonimaEstatica: local('const C = class { static z = x; }; (C.z as any).f = gravar;'),
    // Alias e recipiente entre arquivos (semente com profundidade no arquivo de origem).
    entreArquivosAlias: entre('export const x = { f: () => {} }; export const z = x;', 'import { z } from "./a"; (z as any).f = gravar;'),
    entreArquivosRecipiente: entre('export const x = { f: () => {} }; export const z = [x];', 'import { z } from "./a"; (z[0] as any).f = gravar;'),
    entreArquivosFundo: entre('export const x = { f: () => {} }; export const z = { a: { b: x } };', 'import { z } from "./a"; (z.a.b as any).f = gravar;'),
    entreArquivosCadeia: { 'lib/c.ts': 'export const w = { f: () => {} };', ...entre('import { w } from "./c"; export const x = w; export const z = [w];', 'import { z } from "./a"; (z[0] as any).f = gravar;') },
    funcaoDoProprioArquivo: { 'lib/a.ts': 'export const x = { f: () => {} }; export function run() { x.f(); }', 'lib/b.ts': 'import { x } from "./a"; import { gravar } from "./db"; (x as any).f = gravar;', 'lib/start.ts': 'import { run } from "./a"; import "./b"; run();' },
  };
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 1, `${caso}: o trecho escreve de fato`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    const esperado = caso === 'funcaoDoProprioArquivo' ? 'run()' : caso.startsWith('global') ? 'Map()' : 'x.f()';
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts' && x.texto.split('|')[0] === esperado), caso);
    assert.equal(inv.comparar(achados, { classes: {}, ocorrencias: {} }).resultado, 'NOVAS_SEM_CLASSIFICACAO', caso);
  }
  // Controles (sem escrita nem ocorrência): trocar o slot onde o valor foi guardado não altera x (nem o global).
  const controles = {
    defaultAbreviado: local('let y: any; ({ y = x } = {} as any); y = { f: () => {} };'),
    membro: local('const o: any = {}; o.a = x; o.a = { f: () => {} };'),
    forOf: local('for (const v of [x]) { const w = v; }'),
    push: local('const y: any[] = []; y.push(x); y[0] = { f: () => {} };'),
    assign: local('const y: any = {}; Object.assign(y, { a: x }); y.a = { f: () => {} };'),
    espalhar: local('const y: any = { ...{ a: x } }; y.a = { f: () => {} };'),
    classe: local('class C { static z: any = x; } C.z = { f: () => {} };'),
    entreArquivos: entre('export const x = { f: () => {} }; export const z: any[] = [x];', 'import { z } from "./a"; z[0] = { f: gravar };'),
    globalAbreviado: { ...global('const g: any = { globalThis }; g.globalThis = {};'), 'lib/start.ts': 'import "./m"; new Map();' },
  };
  for (const [caso, extra] of Object.entries(controles)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 0, caso);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    // O recipiente alterado pode virar ocorrência (regra conservadora: `y.push(x)` depois de `y[0] = …`); x e Map, não.
    const proibidos = caso.startsWith('global') ? ['new Map()', 'Map()'] : ['x.f()'];
    assert.deepEqual(achados.filter((x) => x.arquivo === 'lib/start.ts' && proibidos.includes(x.texto.split('|')[0])), [], `${caso}: sem ocorrência`);
  }
  // Profundidade dos novos alias.
  const ts = require('typescript');
  const sf = (codigo) => ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true);
  const alterados = (codigo, sementes) => [...inv.nomesReatribuidos(sf(codigo), sementes)].sort();
  assert.deepEqual(alterados('const x = {}; let y; ({ y = x } = {}); y.f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const o = {}; o.a = x; o.a.f = 1;'), ['o', 'x']);
  assert.deepEqual(alterados('const x = {}; const o = {}; o.a = x; o.a = 1;'), ['o'], 'trocar o membro não altera x');
  assert.deepEqual(alterados('const x = {}; const y = []; y.push(x); y[0].f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const m = new Map(); m.set(1, x);'), [], 'guardar não altera nada');
  assert.deepEqual(alterados('const x = {}; async function f() { const y = await x; y.f = 1; }'), ['x', 'y'], 'await de valor que não é promessa é o próprio valor');
  assert.deepEqual(alterados('const x = {}; const y = [x]; Object.assign(y[0], {});'), ['x', 'y'], 'Object.assign altera os membros do alvo');
  assert.deepEqual(alterados('const x = {}; const y = [x]; Object.assign(y, {});'), ['y'], 'só o recipiente');
  assert.deepEqual(alterados('const x = {}; const z = [x];', new Map([['z', 2]])), ['x', 'z'], 'semente funda chega à raiz');
  assert.deepEqual(alterados('const x = {}; const z = [x];', new Map([['z', 1]])), ['z'], 'semente rasa fica no recipiente');
  const globais = (codigo) => [...inv.nomesReatribuidos(sf(codigo)).globais].sort();
  assert.deepEqual(globais('const g = { globalThis }; g.globalThis.Map = 1;'), ['*']);
  assert.deepEqual(globais('const g = { window }; g.window = {};'), [], 'trocar o slot não altera o global');
  assert.deepEqual(globais('const g = { undefined }; g.undefined.a = 1;'), [], 'undefined primitivo abreviado não é raiz');
});

test('inventário (P2-R7-01/02/03, P3-R7-01 e varredura r8): construtores e fábricas, chave de Map, chamada por índice/envoltório/alias e pacote alterado em outro arquivo', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const local = (codigo) => ({ 'lib/start.ts': `import { gravar } from "./db"; const x: any = { f: () => {} }; ${codigo} x.f();` });
  const ESCRITOR = '(z.string as any).b16Escritor';
  const casos = {
    // P2-R7-01 (contraprovas do Astra) e vizinhos: construtores e fábricas de recipiente.
    setConstrutor: local('const m = new Set([x]); for (const v of m) (v as any).f = gravar;'),
    mapConstrutor: local('const m = new Map([[1, x]]); for (const [, v] of m) (v as any).f = gravar;'),
    mapConstrutorChave: local('const m = new Map([[x, 1]]); for (const [k] of m) (k as any).f = gravar;'),
    setConstrutorNome: local('const a = [x]; const m = new Set(a); for (const v of m) (v as any).f = gravar;'),
    setConstrutorEspalhado: local('const m = new Set([x]); const y: any = [...m]; y[0].f = gravar;'),
    setConstrutorGlobal: local('const m = new globalThis.Set([x]); for (const v of m) (v as any).f = gravar;'),
    arrayConstrutor: local('const y: any = new Array(x, 1); y[0].f = gravar;'),
    arraySemNew: local('const y: any = Array(x, 1); y[0].f = gravar;'),
    arrayOf: local('const y: any = Array.of(x); y[0].f = gravar;'),
    arrayFrom: local('const y: any = Array.from([x]); y[0].f = gravar;'),
    arrayFromSet: local('const y: any = Array.from(new Set([x])); y[0].f = gravar;'),
    objectValues: local('const y: any = Object.values({ a: x }); y[0].f = gravar;'),
    objectEntries: local('const y: any = Object.entries({ a: x }); y[0][1].f = gravar;'),
    objectFromEntries: local('const y: any = Object.fromEntries([["a", x]]); y.a.f = gravar;'),
    objectAssignRetorno: local('const y: any = Object.assign({}, { a: x }); y.a.f = gravar;'),
    objectFreezeRetorno: local('const y: any = Object.freeze({ a: x }); y.a.f = gravar;'),
    construtorProprio: local('class C { v: any; constructor(v: any) { this.v = v; } } const c: any = new C(x); c.v.f = gravar;'),
    // P2-R7-02 (contraprovas do Astra) e vizinhos: a chave do Map.
    mapChave: local('const m = new Map(); m.set(x, 1); for (const [k] of m) (k as any).f = gravar;'),
    mapChaveEspalhada: local('const m = new Map(); m.set(x, 1); const y: any = [...m]; y[0][0].f = gravar;'),
    mapChavePorIndice: local('const m = new Map(); m["set"](x, 1); for (const [k] of m) (k as any).f = gravar;'),
    // P2-R7-03 (contraprovas do Astra) e vizinhos: forma da chamada.
    indiceAssign: local('const y: any = {}; Object["assign"](y, { a: x }); y.a.f = gravar;'),
    indicePush: local('const y: any = []; y["push"](x); y[0].f = gravar;'),
    indiceReflect: local('const y: any = {}; Reflect["set"](y, "a", x); y.a.f = gravar;'),
    envoltorioAssign: local('const y: any = {}; (Object.assign)(y, { a: x }); y.a.f = gravar;'),
    virgulaAssign: local('const y: any = {}; (0, Object.assign)(y, { a: x }); y.a.f = gravar;'),
    gabaritoAssign: local('const y: any = {}; Object[`assign`](y, { a: x }); y.a.f = gravar;'),
    globalObjectAssign: local('const y: any = {}; globalThis.Object.assign(y, { a: x }); y.a.f = gravar;'),
    aliasObject: local('const O = Object; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    aliasReflect: local('const R = Reflect; const y: any = {}; R.set(y, "a", x); y.a.f = gravar;'),
    dinamicoObject: local('const k = "assign"; const y: any = {}; (Object as any)[k](y, { a: x }); y.a.f = gravar;'),
    dinamicoPush: local('const k = "push"; const y: any = []; y[k](x); y[0].f = gravar;'),
    // Rodada 10: com um argumento só, o mutador oculto já marca x; a partir do segundo, só a ligação do método dinâmico o alcança.
    dinamicoSplice: local('const k = "splice"; const y: any = []; y[k](0, 0, x); y[0].f = gravar;'),
    // Rodada 10: função do próprio arquivo chamada por expressão ou índice: o DESCONHECIDO já recua por ocultaNoMembro; o PROPRIO só por esta regra.
    calleeFuncaoLocal: local('const y: any = ((a: any) => a)(x); y.f = gravar;'),
    calleeNoRecipiente: local('const fns = [(a: any) => a]; const y: any = fns[0](x); y.f = gravar;'),
    envoltorioPush: local('const y: any = []; (y.push)(x); y[0].f = gravar;'),
    indiceMutadorNoAlvo: local('Object["assign"](x, { f: gravar });'),
    envoltorioMutadorNoAlvo: local('(Object.assign)(x, { f: gravar });'),
    indiceReflectNoAlvo: local('Reflect["set"](x, "f", gravar);'),
    // P3-R7-01 (contraprova do Astra) e vizinhos: valor de pacote alterado em outro arquivo.
    pacoteReexportadoLocal: { 'lib/a.ts': `import { z } from "zod"; export { z }; export function run() { ${ESCRITOR}?.(); }`, 'lib/m.ts': `import { z } from "./a"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`, 'lib/start.ts': 'import { run } from "./a"; import "./m"; run();' },
    pacoteReexportadoLocalDireto: { 'lib/a.ts': 'import { z } from "zod"; export { z };', 'lib/m.ts': `import { z } from "./a"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`, 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
    pacoteDireto: { 'lib/m.ts': `import { z } from "zod"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`, 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
    pacoteExportFrom: { 'lib/a.ts': 'export { z } from "zod";', 'lib/m.ts': `import { z } from "./a"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`, 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
    pacoteNamespace: { 'lib/m.ts': 'import * as zz from "zod"; import { gravar } from "./db"; (zz.z.string as any).b16Escritor = gravar;', 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
    pacoteAlias: { 'lib/m.ts': 'import { z } from "zod"; import { gravar } from "./db"; const s: any = [z]; s[0].string.b16Escritor = gravar;', 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
  };
  const esperado = (caso) => (caso === 'pacoteReexportadoLocal' ? 'run()' : caso.startsWith('pacote') ? `${ESCRITOR}?.()` : 'x.f()');
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 1, `${caso}: o trecho escreve de fato`);
    const sem = Object.fromEntries(Object.entries(arquivos).map(([f, s]) => [f, s.split('= gravar').join('= () => {}').split('f: gravar').join('f: () => {}').split('"f", gravar').join('"f", () => {}')]));
    assert.equal(efeitosArvore(sem, 'lib/start.ts', { globais: true }), 0, `${caso}: sem a escrita, nada escreve`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts' && x.texto.split('|')[0] === esperado(caso)), caso);
    assert.equal(inv.comparar(achados, { classes: {}, ocorrencias: {} }).resultado, 'NOVAS_SEM_CLASSIFICACAO', caso);
  }
  // Controles (sem escrita nem ocorrência): guardar num recipiente, trocar o slot ou só ler o pacote não altera nada.
  const controles = {
    mapChave: local('const m = new Map(); m.set(x, 1); for (const [k] of m) { const w = k; }'),
    setConstrutor: local('const m = new Set([x]); for (const v of m) { const w = v; }'),
    mapConstrutorTroca: local('const m: any = new Map([[1, x]]); m.set(1, { f: () => {} });'),
    indicePushTroca: local('const y: any[] = []; y["push"](x); y[0] = { f: () => {} };'),
    arrayFromTroca: local('const y: any = Array.from([x]); y[0] = { f: () => {} };'),
    entriesTroca: local('const y: any = Object.entries({ a: x }); y[0][1] = { f: () => {} };'),
    freeze: local('const y = Object.freeze({ a: x });'),
    pacoteSoLeitura: { 'lib/m.ts': 'import { z } from "zod"; const s = z.string;', 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` },
  };
  for (const [caso, extra] of Object.entries(controles)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 0, caso);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.equal(achados.some((x) => x.arquivo === 'lib/start.ts' && [`x.f()`, `${ESCRITOR}?.()`].includes(x.texto.split('|')[0])), false, `${caso}: sem ocorrência`);
  }
  // Profundidade: guardar (chave ou valor) não altera; construtor sem modelo liga em nível desconhecido.
  const ts = require('typescript');
  const sf = (codigo) => ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true);
  const alterados = (codigo) => [...inv.nomesReatribuidos(sf(codigo))].sort();
  assert.deepEqual(alterados('const x = {}; const m = new Map(); m.set(x, 1);'), [], 'guardar a chave não altera');
  assert.deepEqual(alterados('const x = {}; const m = new Set([x]); for (const v of m) v.f = 1;'), ['m', 'v', 'x']);
  assert.deepEqual(alterados('const x = {}; const m = new Set([x]); m.add(1);'), [], 'acrescentar ao Set não altera x');
  assert.deepEqual(alterados('const x = {}; const c = new Foo(x); c.a = 1;'), ['c', 'x'], 'construtor sem modelo: nível desconhecido');
  assert.deepEqual(alterados('const x = {}; Object["assign"](x, {});'), ['x']);
  assert.deepEqual(alterados('const x = {}; const y = Object.entries({ a: x }); y[0][1] = 1;'), ['y'], 'trocar o slot do par não altera x');
  assert.deepEqual(alterados('const x = {}; const y = Object.entries({ a: x }); y[0][1].f = 1;'), ['x', 'y']);
  assert.deepEqual(alterados('const x = {}; const m = new Map([[1, x]]); for (const e of m) e[1] = 1;'), ['e', 'm'], 'Map com modelo: trocar o valor do par não altera x');
  assert.deepEqual(alterados('const x = {}; const y = new Array(x, 1); y[0] = 1;'), ['y'], 'Array com modelo: trocar o elemento não altera x');
  assert.deepEqual(alterados('const x = {}; const y = [...new Foo(x)]; y.a = 1;'), ['x', 'y'], 'espalhar o que está em nível desconhecido segue desconhecido');
  assert.deepEqual(alterados('const x = {}; const y = new Foo(x).a; y.b = 1;'), ['x', 'y'], 'acesso sobre nível desconhecido segue desconhecido');
});

test('inventário (P2-R8-01/02/03 e varredura r9): candidatos do valor do callee, donos qualificados/ambíguos, recipientes e pacote por export * e namespace', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const local = (codigo) => ({ 'lib/start.ts': `import { gravar } from "./db"; const x: any = { f: () => {} }; ${codigo} x.f();` });
  const ESCRITOR = '(z.string as any).b16Escritor';
  const pacote = (a, m = `import { z } from "./a"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`) => ({ 'lib/a.ts': a, 'lib/m.ts': m, 'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();` });
  const casos = {
    // P2-R8-01 (contraprovas do Astra): Array sem new por vírgula/envoltório e pelo global qualificado.
    virgulaArray: local('const y: any = (0, Array)(x); y[0].f = gravar;'),
    virgulaArrayEnvolto: local('const y: any = ((0, Array) as any)(x); y[0].f = gravar;'),
    globalArray: local('const y: any = globalThis.Array(x); y[0].f = gravar;'),
    // Vizinhos: fábricas pelo global qualificado, Object como função, callee dinâmico.
    globalArrayOf: local('const y: any = globalThis.Array.of(x); y[0].f = gravar;'),
    globalMap: local('const m = new globalThis.Map([[1, x]]); for (const [, v] of m) (v as any).f = gravar;'),
    objectFuncao: local('const y: any = Object(x); y.f = gravar;'),
    objectNew: local('const y: any = new Object(x); y.f = gravar;'),
    calleeEmRecipiente: local('const fns: any[] = [Array]; const y: any = fns[0](x); y[0].f = gravar;'),
    calleeCondicional: local('const y: any = (x ? Array : Array)(x); y[0].f = gravar;'),
    // P2-R8-02 (contraprovas do Astra): alias de global qualificado e dono reatribuído.
    aliasGlobalObject: local('const O = globalThis.Object; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    donoReatribuido: local('let A: any = Object; A = Array; const y: any = A.of(x); y[0].f = gravar;'),
    // Vizinhos: alias por raiz do global, índice, vírgula, condicional, atribuição, desestruturação e recipiente.
    aliasRaizGlobal: local('const g = globalThis; const O = g.Object; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    aliasGlobalIndice: local('const O = globalThis["Object"]; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    aliasVirgula: local('const A = (0, Array); const y: any = A(x); y[0].f = gravar;'),
    aliasCondicional: local('const O = x ? Object : Reflect; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    aliasAtribuido: local('let O: any; O = globalThis.Object; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    metodoDesestruturado: local('const { assign } = Object; const y: any = {}; assign(y, { a: x }); y.a.f = gravar;'),
    metodoDesestruturadoRenomeado: local('const { entries: e } = Object; const y: any = e({ a: x }); y[0][1].f = gravar;'),
    metodoComoValor: local('const set = Reflect.set; const y: any = {}; set(y, "a", x); y.a.f = gravar;'),
    donoEmRecipiente: local('const O: any = [Object][0]; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    donoAmbiguoMutador: local('let O: any = Array; O = Object; const y: any = {}; O.assign(y, { a: x }); y.a.f = gravar;'),
    fabricaEmRecipiente: local('const A: any = [Array][0]; const y: any = A.of(x); y[0].f = gravar;'),
    metodoDinamicoRetorno: local('const k: any = "at"; const y: any = ([x] as any)[k](0); y.f = gravar;'),
    novoComDonoAlias: local('const A = globalThis.Array; const y: any = new A(x, 1); y[0].f = gravar;'),
    // Leituras de Object/Reflect e métodos de recipiente que devolvem o que está guardado.
    reflectGet: local('const y: any = Reflect.get({ a: x }, "a"); y.f = gravar;'),
    descritor: local('const y: any = Object.getOwnPropertyDescriptor({ a: x }, "a"); y.value.f = gravar;'),
    recipienteAt: local('const y: any = [x].at(0); y.f = gravar;'),
    recipienteFind: local('[x].find(() => true).f = gravar;'),
    recipienteSlice: local('const y: any = [x].slice(); y[0].f = gravar;'),
    recipienteGet: local('const m = new Map([[1, x]]); (m.get(1) as any).f = gravar;'),
    recipienteNext: local('const it = [x].values(); it.next().value.f = gravar;'),
    recipienteEntries: local('const y: any = [...new Map([[1, x]]).entries()]; y[0][1].f = gravar;'),
    recipienteEntriesArray: local('const y: any = [...[x].entries()]; y[0][1].f = gravar;'),
    recipienteValoresMap: local('const m = new Map([[1, x]]); const y: any = [...m.values()]; y[0].f = gravar;'),
    recipienteReverse: local('const y: any = [x].reverse(); y[0].f = gravar;'),
    recipienteConcat: local('const y: any = ([] as any[]).concat([x]); y[0].f = gravar;'),
    recipienteSetGet: local('const m = new Map(); m.set(1, x); (m.get(1) as any).f = gravar;'),
    // Varredura r9: argumento espalhado em mutador e em método que guarda; desestruturação do global.
    espalhaAlvoMutador: local('const y: any = {}; Object.assign(...([y, { a: x }] as [any, any])); y.a.f = gravar;'),
    espalhaSplice: local('const y: any = []; y.splice(...([0, 0, x] as [number, number, any])); y[0].f = gravar;'),
    desestruturaGlobalArray: local('const { Array: A } = globalThis as any; const y: any = A(x); y[0].f = gravar;'),
    // P2-R8-03 (contraprovas do Astra): pacote por export *, export * as e import * as.
    pacoteExportEstrela: pacote('export * from "zod";'),
    pacoteExportNamespace: pacote('export * as Z from "zod";', `import { Z } from "./a"; import { gravar } from "./db"; (Z.z.string as any).b16Escritor = gravar;`),
    pacoteImportNamespace: pacote('import { z } from "zod"; export { z };', `import * as A from "./a"; import { gravar } from "./db"; (A.z.string as any).b16Escritor = gravar;`),
    // Vizinhos: duas reexportações, require do pacote e require do arquivo local.
    pacoteDuasEstrelas: { ...pacote('export * from "./b";'), 'lib/b.ts': 'export * from "zod";' },
    pacoteRequire: pacote('export {};', `const zz = require("zod"); import { gravar } from "./db"; zz.z.string.b16Escritor = gravar;`),
    pacoteImportRequire: pacote('export {};', `import zz = require("zod"); import { gravar } from "./db"; (zz.z.string as any).b16Escritor = gravar;`),
    pacoteRequireLocal: pacote('export * from "zod";', `const A = require("./a"); import { gravar } from "./db"; A.z.string.b16Escritor = gravar;`),
    pacoteRequireDesestruturado: pacote('export {};', `const { z: zz } = require("zod"); import { gravar } from "./db"; zz.string.b16Escritor = gravar;`),
    pacoteRequireNoNamespace: pacote('const zz = require("zod"); export const w = zz;', `import * as A from "./a"; import { gravar } from "./db"; (A as any).w.z.string.b16Escritor = gravar;`),
  };
  const esperado = (caso) => (caso.startsWith('pacote') ? `${ESCRITOR}?.()` : 'x.f()');
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 1, `${caso}: o trecho escreve de fato`);
    const sem = Object.fromEntries(Object.entries(arquivos).map(([f, s]) => [f, s.split('= gravar').join('= () => {}')]));
    assert.equal(efeitosArvore(sem, 'lib/start.ts', { globais: true }), 0, `${caso}: sem a escrita, nada escreve`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts' && x.texto.split('|')[0] === esperado(caso)), caso);
    assert.equal(inv.comparar(achados, { classes: {}, ocorrencias: {} }).resultado, 'NOVAS_SEM_CLASSIFICACAO', caso);
  }
  // Controles: cópia que não guarda, troca do slot e callback que devolve outro objeto não ligam x.
  const controles = {
    callbackOutroObjeto: local('const y: any = [x].map(() => ({ f: () => {} })); y[0].f = () => {};'),
    sliceTroca: local('const y: any = [x].slice(); y[0] = { f: () => {} };'),
    copiaJson: local('const y: any = JSON.parse(JSON.stringify({ a: 1 })); y.a = 2;'),
    pacoteSoLeituraEstrela: pacote('export * from "zod";', 'import { z } from "./a"; const s = z.string;'),
  };
  for (const [caso, extra] of Object.entries(controles)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 0, caso);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.equal(achados.some((x) => x.arquivo === 'lib/start.ts' && ['x.f()', `${ESCRITOR}?.()`].includes(x.texto.split('|')[0])), false, `${caso}: sem ocorrência`);
  }
  // Profundidade: modelos precisos de recipiente; recuo só onde não há modelo.
  const ts = require('typescript');
  const sf = (codigo) => ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true);
  const alterados = (codigo) => [...inv.nomesReatribuidos(sf(codigo))].sort();
  assert.deepEqual(alterados('const x = {}; const m = new Map([[1, x]]); const b = m.get(1); b.a = 1;'), ['b', 'm', 'x'], 'get devolve o elemento');
  assert.deepEqual(alterados('const x = {}; const r = { j: x }; const a = [r]; const b = a.at(0); b.a = 1;'), ['a', 'b', 'r'], 'at: escrita rasa no elemento não desce ao que ele guarda');
  assert.deepEqual(alterados('const x = {}; const y = [x].map((v) => ({ v })); y[0].a = 1;'), ['y'], 'map: callback é lacuna declarada');
  assert.deepEqual(alterados('function f(v) { return {}; } const x = {}; const y = f(x); y.a = 1;'), ['y'], 'função própria: lacuna declarada');
  assert.deepEqual(alterados('const x = {}; const y = livre(x); y.a = 1;'), ['x', 'y'], 'função global livre sem modelo: recuo');
  assert.deepEqual(alterados('const x = {}; const y = Buffer.from(x); y.a = 1;'), ['x', 'y'], 'método de global sem modelo: recuo');
  assert.deepEqual(alterados('const x = {}; const y = structuredClone(x); y.a = 1;'), ['y'], 'cópia: sem recuo');
  assert.deepEqual(alterados('let A = Object; A = Array; const y = A.of(x); y[0].f = 1;'), ['A', 'x', 'y'], 'dono ambíguo: todos os modelos');
  assert.deepEqual(alterados('function g(O) { O.assign(y, { a: 1 }); }'), ['y'], 'mutador próprio sobre valor desconhecido');
  assert.deepEqual(alterados('function h(fn) { const x = {}; const y = fn(x); y.a = 1; }'), ['y'], 'parâmetro não é global livre');
  assert.deepEqual(alterados('const x = {}; const r = { j: x }; const m = new Map(); m.set(1, r); const b = m.get(1); b.a = 1;'), ['b', 'm', 'r'], 'set e get no mesmo nível do par');
  // Modelos precisos (não o recuo): escrita rasa no valor devolvido não desce ao que o argumento guarda dois níveis abaixo.
  const precisos = {
    'Object(o)': ['o', 'y'], 'Reflect.get(o, "a")': ['o', 'y'], 'Object.getPrototypeOf(o)': ['o', 'y'],
    'Object.getOwnPropertyDescriptor(o, "a")': ['y'], 'Object.getOwnPropertyDescriptors(o)': ['y'], 'Object.groupBy([o], (v) => v)': ['y'],
    'Array.from([o])': ['y'], 'Array.of(o)': ['y'], 'Array(o)': ['y'], 'Object.values({ k: o })': ['y'], 'Object.entries({ k: o })': ['y'],
    'new Map([[1, o]])': ['y'], 'new Set([o])': ['y'], 'Object.freeze(o)': ['o', 'y'], 'Object.assign({}, { k: o })': ['y'],
    '[o].at(0)': ['o', 'y'], '[o].reverse()': ['y'], '[o].slice()': ['y'], '[o].entries()': ['y'], '[o].values()': ['o', 'y'] /* união com Map.values (um nível acima): conservador */, '[o].values().next()': ['y'],
    // Global qualificado e condicional resolvidos (não o recuo do valor desconhecido).
    'globalThis.Object(o)': ['o', 'y'], 'globalThis.Object.freeze(o)': ['o', 'y'], '(x ? Object : Object).freeze(o)': ['o', 'y'],
  };
  for (const [valor, esperadoNomes] of Object.entries(precisos)) {
    assert.deepEqual(alterados(`const x = {}; const o = { a: { b: x } }; const y = ${valor}; y.c = 1;`), esperadoNomes, valor);
  }
  const objetoAninhado = 'const x = {}; const o = { a: { b: x } };';
  assert.deepEqual(alterados(`${objetoAninhado} const O = globalThis.Object; const y = O.freeze(o); y.c = 1;`), ['o', 'y'], 'alias do global qualificado');
  assert.deepEqual(alterados(`${objetoAninhado} const O = x ? Object : Object; const y = O.freeze(o); y.c = 1;`), ['o', 'y'], 'alias condicional');
  // next devolve { value: elemento }: a escrita em value alcança o elemento; a escrita rasa, não.
  assert.deepEqual(alterados(`${objetoAninhado} const v = [o].values().next(); v.value.c = 1;`), ['o', 'v'], 'next: value é o elemento');
});

test('inventário (P2-R9-01/02/03 e varredura r10): nativa tirada de recipiente/padrão/membro, keys e add/set encadeados, pacote na união de reexportações', () => {
  const db = 'import { Pool } from "pg"; export function gravar() { new Pool().query("UPDATE sintético"); }';
  const local = (codigo) => ({ 'lib/start.ts': `import { gravar } from "./db"; const x: any = { f: () => {} }; ${codigo} x.f();` });
  const ESCRITOR = '(z.string as any).b16Escritor';
  const pacote = (a, extra = {}, m = `import { z } from "./a"; import { gravar } from "./db"; ${ESCRITOR} = gravar;`) => ({
    'lib/a.ts': a, 'lib/b.ts': 'export const z = { string: {} }; export const outro = 1;', 'lib/m.ts': m,
    'lib/start.ts': `import { z } from "zod"; import "./m"; ${ESCRITOR}?.();`, ...extra,
  });
  const casos = {
    // P2-R9-01 (contraprovas do Astra) e vizinhas: padrão, índice, aninhado, laço, espalhamento, membro escrito depois,
    // guardada por chamada, Map, campo estático, fábricas, global refletido, `.constructor`, throw/catch, chave dinâmica.
    arrayAlias: local('const A: any = [Array][0]; const y = A(x); y[0].f = gravar;'),
    arrayPadrao: local('const [A]: any = [Array]; const y = A(x); y[0].f = gravar;'),
    objectAlias: local('const { A }: any = { A: Object }; const y = A(x); y.f = gravar;'),
    assignAlias: local('const [assign]: any = [Object.assign]; const y: any = {}; assign(y, { a: x }); y.a.f = gravar;'),
    padraoIndice: local('const { 0: A }: any = [Array]; const y = A(x); y[0].f = gravar;'),
    padraoAninhado: local('const [[A]]: any = [[Array]]; const y = A(x); y[0].f = gravar;'),
    atribuicaoPadrao: local('let A: any; [A] = [Array]; const y = A(x); y[0].f = gravar;'),
    lacoDeRecipiente: local('let y: any; for (const A of [Array] as any[]) y = A(x); y[0].f = gravar;'),
    espalhadoNoRecipiente: local('const fs0 = [Array]; const [A]: any = [...fs0]; const y = A(x); y[0].f = gravar;'),
    membroEscritoDepois: local('const o: any = {}; o.f = Object.assign; const y: any = {}; o.f(y, { a: x }); y.a.f = gravar;'),
    membroSobrescrito: local('const o: any = { f: () => {} }; o.f = Object.assign; const y: any = {}; o.f(y, { a: x }); y.a.f = gravar;'),
    guardadoPorPush: local('const fns: any[] = []; fns.push(Array); const y = fns[0](x); y[0].f = gravar;'),
    guardadoPorFabrica: local('const y: any = {}; (Array.of(Object.assign) as any)[0](y, { a: x }); y.a.f = gravar;'),
    guardadoNoMap: local('const m = new Map<number, any>([[1, Object.assign]]); const y: any = {}; m.get(1)(y, { a: x }); y.a.f = gravar;'),
    campoEstatico: local('class K { static f: any = Object.assign; } const y: any = {}; K.f(y, { a: x }); y.a.f = gravar;'),
    descritorValue: local('const A: any = Object.getOwnPropertyDescriptor({ a: Array }, "a")!.value; const y = A(x); y[0].f = gravar;'),
    reflexoDoGlobal: local('const A: any = Reflect.get(globalThis, "Array"); const y = A(x); y[0].f = gravar;'),
    construtorDoArray: local('const y: any = ([] as any).constructor(x); y[0].f = gravar;'),
    construtorPorAlias: local('const A: any = ([] as any).constructor; const y = A(x); y[0].f = gravar;'),
    throwCatch: local('let A: any; try { throw Array; } catch (e) { A = e; } const y = A(x); y[0].f = gravar;'),
    reflexoDoMetodo: local('const assign: any = Reflect.get(Object, "assign"); const y: any = {}; assign(y, { a: x }); y.a.f = gravar;'),
    reflexoGlobalAssign: local('const assign: any = Reflect.get(globalThis, "Object").assign; const y: any = {}; assign(y, { a: x }); y.a.f = gravar;'),
    reflectResultadoDireto: local('const o = { f: Object.assign }; const y: any = {}; Reflect.get(o, "f")(y, { a: x }); y.a.f = gravar;'),
    funcaoPorConstrutor: local('const F: any = ({} as any).constructor.constructor; const A = F("return Array")(); const y = A(x); y[0].f = gravar;'),
    funcaoPorTemplate: local('const F: any = ({} as any).constructor.constructor; const A = F`return Array`(); const y = A(x); y[0].f = gravar;'),
    descritorDoMetodo: local('const assign: any = Object.getOwnPropertyDescriptor(Object, "assign")!.value; const y: any = {}; assign(y, { a: x }); y.a.f = gravar;'),
    dinamicoNoRecipiente: local('const k = "constructor"; const [A]: any = [([] as any)[k]]; const y = A(x); y[0].f = gravar;'),
    membroEscritoDinamico: local('const k = "constructor"; const o: any = {}; o.f = ([] as any)[k]; const A = o.f; const y = A(x); y[0].f = gravar;'),
    pushDinamico: local('const k = "constructor"; const fns: any[] = []; fns.push(([] as any)[k]); const A = fns[0]; const y = A(x); y[0].f = gravar;'),
    fabricaDinamica: local('const k = "constructor"; const A: any = Array.of(([] as any)[k])[0]; const y = A(x); y[0].f = gravar;'),
    templateGuarda: local('const y: any = {}; (Array.of`${Object.assign}` as any)[1](y, { a: x }); y.a.f = gravar;'),
    // Análise dos sobreviventes da r10 (I172): DESCONHECIDO dentro de recipiente literal passado a nativa ou membro, e
    // nativa escondida chamada POR NOME (`o.f(x)`): recuo; mutador quando guardada sob esse nome (membro, literal, campo).
    recipienteNaNativa: local('const k = "constructor"; const o: any = Object.assign({}, { f: ([] as any)[k] }); const y = o.f(x); y[0].f = gravar;'),
    recipienteAninhadoNaNativa: local('const k = "constructor"; const o: any = Object.assign({}, { g: [{ f: ([] as any)[k] }] }); const y = o.g[0].f(x); y[0].f = gravar;'),
    recipienteNoMembro: local('const k = "constructor"; const o: any = {}; o.a = [([] as any)[k]]; const y = o.a[0](x); y[0].f = gravar;'),
    desconhecidoNaNativa: local('const k = "constructor"; const o: any = {}; Object.defineProperty(o, "f", { value: ([] as any)[k] }); const y = o.f(x); y[0].f = gravar;'),
    mutadorOcultoNoMembro: local('const k = "constructor"; const o: any = {}; o.f = (({} as any)[k]).assign; const y: any = {}; o.f(y, { a: x }); y.a.f = gravar;'),
    mutadorOcultoNoLiteral: local('const k = "constructor"; const o: any = { f: (({} as any)[k]).assign }; const y: any = {}; o.f(y, { a: x }); y.a.f = gravar;'),
    // Rodada 11 (P2-R10-01): o objeto que recebeu o DESCONHECIDO fica marcado; o nome externo não basta.
    constructorBaseViavel: local('const u = "__proto__"; const r: any = ([] as any)[u]; const z: any = r.constructor(x); z[0].f = gravar;'),
    mutadorChaveDinamica: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const o: any = {}; o[j] = q; o.f(y, { a: x }); y.a.f = gravar;'),
    mutadorLiteralNaNativa: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const b: any = Object.assign({}, { f: q }); b.f(y, { a: x }); y.a.f = gravar;'),
    mutadorLiteralNoMembro: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { f: q }; a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorLiteralMesmoNome: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.f = { g: q }; a.f.g(y, { a: x }); y.a.f = gravar;'),
    mutadorPushLiteral: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any[] = []; a.push({ f: q }); a[0].f(y, { a: x }); y.a.f = gravar;'),
    mutadorDescritor: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; Object.defineProperty(a, "f", { value: q }); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorCampoAninhado: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; class A { static n = { f: q }; } A.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorBaseJsonChave: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = JSON.parse("{}"); a[j] = q; a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorBaseJsonLiteral: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = JSON.parse("{}"); a.n = { f: q }; a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorPadraoArray: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; [a.f] = [q]; a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorPadraoObjeto: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; ({ g: a.f } = { g: q }); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorLaco: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; for (a.f of [q]); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorReflectSet: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; Reflect.set(a, "f", q); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorAssignAninhado: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; Object.assign(a, { n: { f: q } }); a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorEspalhado: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { ...{ f: q } }; a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorFromEntries: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = Object.fromEntries([["f", q]]); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorSobreGlobal: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const G: any = Array; G.f = q; G.f(y, { a: x }); y.a.f = gravar;'),
    mutadorSobreObject: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; (Object as any).f = q; (Object as any).f(y, { a: x }); y.a.f = gravar;'),
    mutadorSobreGlobalThis: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; (globalThis as any).f = q; (globalThis as any).f(y, { a: x }); y.a.f = gravar;'),
    mutadorSobreConsole: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; (console as any).f = q; (console as any).f(y, { a: x }); y.a.f = gravar;'),
    mutadorChaveNoGlobal: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; (Array as any)[j] = q; (Array as any).f(y, { a: x }); y.a.f = gravar;'),
    mutadorChaveComputada: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { [j]: q }; a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorPrototipo: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; Object.setPrototypeOf(a, { f: q }); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorCreate: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = Object.create({ f: q }); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorArrayFrom: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = Array.from([{ f: q }]); a[0].f(y, { a: x }); y.a.f = gravar;'),
    mutadorDescritores: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; Object.defineProperties(a, { f: { value: q } }); a.f(y, { a: x }); y.a.f = gravar;'),
    mutadorProfundo: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { m: { p: [{ f: q }] } }; a.n.m.p[0].f(y, { a: x }); y.a.f = gravar;'),
    mutadorPelaVariavel: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const b = { f: q }; const a: any = {}; a.n = b; a.n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorAliasDoMembro: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { f: q }; const n = a.n; n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorDesestruturado: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { f: q }; const { n } = a; n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorLancado: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; try { throw { f: q }; } catch (e: any) { e.f(y, { a: x }); } y.a.f = gravar;'),
    mutadorLacoDoPush: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const fns: any[] = []; fns.push({ f: q }); for (const o of fns) o.f(y, { a: x }); y.a.f = gravar;'),
    mutadorNoMap: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const m = new Map(); m.set(0, { f: q }); m.get(0).f(y, { a: x }); y.a.f = gravar;'),
    mutadorEspalhadoNaChamada: local('const k = "constructor", j = "f"; const q: any = (({} as any)[k]).assign; const y: any = {}; const a: any = {}; a.n = { f: q }; a.n.f(...[y, { a: x }]); y.a.f = gravar;'),
    mutadorRetornoDaNativa: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = q({}, { f: q }); r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorRetornoEncadeado: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; q({}, { f: q }).f(y, { a: x }); y.a.f = gravar;'),
    mutadorRetornoAninhado: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; q({}, { n: { f: q } }).n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorRetornoAlias: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = q({}, { n: { f: q } }); const n = r.n; n.f(y, { a: x }); y.a.f = gravar;'),
    mutadorYield: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; function* g() { const p: any = yield 1; p.f(y, { a: x }); } const it = g(); it.next(); it.next({ f: q }); y.a.f = gravar;'),
    mutadorYieldAninhado: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; function* g() { const p: any = yield 1; p.n.f(y, { a: x }); } const it = g(); it.next(); it.next({ n: { f: q } }); y.a.f = gravar;'),
    mutadorGeradorThrow: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; function* g() { try { yield 1; } catch (e: any) { e.f(y, { a: x }); } } const it = g(); it.next(); it.throw({ f: q }); y.a.f = gravar;'),
    mutadorGeradorReturn: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; function* g() { yield 1; } const it = g(); it.next(); const r: any = it.return({ f: q }).value; r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorArrayAt: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = [{ f: q }].at(0); r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorArrayPop: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = [{ f: q }].pop(); r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorArraySlice: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = [{ f: q }].slice()[0]; r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorArrayAlias: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const l = [{ f: q }]; const r: any = l.at(0); r.f(y, { a: x }); y.a.f = gravar;'),
    mutadorRetornoCallback: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; const r: any = [{ f: q }].map((o: any) => o)[0]; r.f(y, { a: x }); y.a.f = gravar;'),
    regexPrototipo: local('const k = "constructor"; const q: any = (({} as any)[k]).setPrototypeOf; const y: any = {}; (RegExp.prototype as any).a = x; q(y, /a/); y.a.f = gravar;'),
    literalAtIndice: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; [{ f: q }]["at"](0).f(y, { a: x }); y.a.f = gravar;'),
    literalPopIndice: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; [{ f: q }]["pop"]().f(y, { a: x }); y.a.f = gravar;'),
    literalAtOpcional: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; [{ f: q }]?.at(0).f(y, { a: x }); y.a.f = gravar;'),
    literalSliceIndice: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; [{ f: q }]["slice"]()[0].f(y, { a: x }); y.a.f = gravar;'),
    geradorNextIndice: local('const k = "constructor"; const q: any = (({} as any)[k]).assign; const y: any = {}; function* g() { const p: any = yield 1; p.f(y, { a: x }); } const it = g(); it.next(); it["next"]({ f: q }); y.a.f = gravar;'),
    // Rodada 12 (P2-R11-01, transporte): valor guardado em protótipo ou global é alcançável por herança.
    protoNaLista: local('const q: any = [Object.prototype]; q[0].a = x; ({} as any).a.f = gravar;'),
    protoNoObjeto: local('const q: any = { p: Object.prototype }; q.p.a = x; ({} as any).a.f = gravar;'),
    protoNaListaAssign: local('const q: any = [Object.prototype]; Object.assign(q[0], { a: x }); ({} as any).a.f = gravar;'),
    protoNoObjetoAssign: local('const q: any = { p: Object.prototype }; Object.assign(q.p, { a: x }); ({} as any).a.f = gravar;'),
    protoPorPush: local('const q: any = []; q.push(Object.prototype); q[0].a = x; ({} as any).a.f = gravar;'),
    protoDesestruturado: local('const { p }: any = { p: Object.prototype }; p.a = x; ({} as any).a.f = gravar;'),
    protoDesestruturadoLista: local('const [p]: any = [Object.prototype]; p.a = x; ({} as any).a.f = gravar;'),
    protoAninhado: local('const q: any = { r: { p: Object.prototype } }; q.r.p.a = x; ({} as any).a.f = gravar;'),
    protoValues: local('Object.values({ p: Object.prototype } as any)[0].a = x; ({} as any).a.f = gravar;'),
    getNaLista: local('const q: any = [Object.getPrototypeOf({})]; q[0].a = x; ({} as any).a.f = gravar;'),
    getPorIndice: local('Object["getPrototypeOf"]({}).a = x; ({} as any).a.f = gravar;'),
    getAlias: local('const g: any = Object.getPrototypeOf; g({}).a = x; ({} as any).a.f = gravar;'),
    getOculto: local('const k = "constructor"; const g: any = ({} as any)[k].getPrototypeOf; g({}).a = x; ({} as any).a.f = gravar;'),
    getOcultoNaLista: local('const k = "constructor"; const g: any = ({} as any)[k].getPrototypeOf; const q: any = [g({})]; q[0].a = x; ({} as any).a.f = gravar;'),
    getReatribuido: local('let p: any; p = Object.getPrototypeOf({}); p.a = x; ({} as any).a.f = gravar;'),
    getPorPush: local('const q: any = []; q.push(Object.getPrototypeOf({})); q[0].a = x; ({} as any).a.f = gravar;'),
    getReflectNaLista: local('const q: any = [Reflect.getPrototypeOf({})]; q[0].a = x; ({} as any).a.f = gravar;'),
    protoNoLiteral: local('const y: any = { __proto__: { a: x } }; y.a.f = gravar;'),
    protoRegexNomeado: local('const y: any = {}; (RegExp.prototype as any).a = x; Object.setPrototypeOf(y, /a/); y.a.f = gravar;'),
    protoRegexDireto: local('(RegExp.prototype as any).a = x; (/a/ as any).a.f = gravar;'),
    protoObject: local('(Object.prototype as any).a = x; ({} as any).a.f = gravar;'),
    protoArray: local('(Array.prototype as any).a = x; ([] as any).a.f = gravar;'),
    protoString: local('(String.prototype as any).a = x; ("s" as any).a.f = gravar;'),
    protoFuncao: local('(Function.prototype as any).a = x; ((() => {}) as any).a.f = gravar;'),
    protoAlias: local('const p: any = Object.prototype; p.a = x; ({} as any).a.f = gravar;'),
    protoAssign: local('Object.assign(Object.prototype, { a: x }); ({} as any).a.f = gravar;'),
    protoReflect: local('Reflect.set(Object.prototype, "a", x); ({} as any).a.f = gravar;'),
    protoDefine: local('Object.defineProperty(Object.prototype, "a", { value: x }); ({} as any).a.f = gravar;'),
    protoEmFuncao: local('function p() { (Object.prototype as any).a = x; } p(); ({} as any).a.f = gravar;'),
    protoSemNome: local('const k = "constructor"; (({} as any)[k].prototype as any).a = x; ({} as any).a.f = gravar;'),
    protoLiteral: local('(({} as any).__proto__ as any).a = x; ({} as any).a.f = gravar;'),
    protoChaveDinamica: local('const u = "__proto__"; ({} as any)[u].a = x; ({} as any).a.f = gravar;'),
    protoGetPrototypeOf: local('const p: any = Object.getPrototypeOf({}); p.a = x; ({} as any).a.f = gravar;'),
    protoGetDireto: local('Object.getPrototypeOf({}).a = x; ({} as any).a.f = gravar;'),
    protoAssignGet: local('Object.assign(Object.getPrototypeOf({}), { a: x }); ({} as any).a.f = gravar;'),
    protoClasse: local('class C {} (C.prototype as any).a = x; (new C() as any).a.f = gravar;'),
    mutadorOcultoNoCampo: local('const k = "constructor"; class K { static f: any = (({} as any)[k]).assign; } const y: any = {}; K.f(y, { a: x }); y.a.f = gravar;'),
    // P2-R9-02 (contraprovas do Astra) e vizinhas: keys, add/set sem nome e encadeados, fill.
    mapKeys: local('const m = new Map([[x, 1]]); const y = [...m.keys()][0]; y.f = gravar;'),
    setKeys: local('const s = new Set([x]); const y = [...s.keys()][0]; y.f = gravar;'),
    setAdd: local('const s = new Set(); const y = s.add(x); for (const v of y) (v as any).f = gravar;'),
    mapSet: local('const m = new Map(); const y = m.set(1, x); y.get(1).f = gravar;'),
    mapSetSemNome: local('const y: any = new Map().set(1, x).get(1); y.f = gravar;'),
    addEncadeado: local('const s = new Set(); s.add({}).add(x); for (const v of s) (v as any).f = gravar;'),
    arrayFill: local('const y: any = Array(1).fill(x); y[0].f = gravar;'),
    mapKeysNext: local('const it = new Map([[x, 1]]).keys(); (it.next().value as any).f = gravar;'),
    // P2-R9-03 (contraprovas do Astra) e vizinhas: pacote reexportado junto com reexportação local.
    pacoteMisto: pacote('export { z } from "zod"; export * from "./b";'),
    pacoteMistoInverso: pacote('export * from "./b"; export { z } from "zod";'),
    pacoteMistoNomeado: pacote('export { z } from "zod"; export { outro } from "./b";'),
    pacoteMistoRenomeado: pacote('export { z as zz } from "zod"; export * from "./b";', {}, `import { zz } from "./a"; import { gravar } from "./db"; (zz.string as any).b16Escritor = gravar;`),
    pacoteMistoNamespace: pacote('export * as Z from "zod"; export * from "./b";', {}, `import { Z } from "./a"; import { gravar } from "./db"; (Z.z.string as any).b16Escritor = gravar;`),
    pacoteMistoTresNiveis: pacote('export * from "./c"; export * from "./b";', { 'lib/c.ts': 'export { z } from "zod";' }),
    pacoteMistoEstrelaDupla: pacote('export * from "zod"; export * from "./b";'),
    pacoteNamespaceSombra: pacote('export * as Z from "zod"; export * from "./b";', { 'lib/b.ts': 'export const Z = { z: { string: {} } };' }, `import { Z } from "./a"; import { gravar } from "./db"; (Z.z.string as any).b16Escritor = gravar;`),
  };
  const esperado = (caso) => (caso.startsWith('pacote') ? `${ESCRITOR}?.()` : 'x.f()');
  for (const [caso, extra] of Object.entries(casos)) {
    const arquivos = { 'lib/db.ts': db, ...extra };
    assert.equal(efeitosArvore(arquivos, 'lib/start.ts', { globais: true }), 1, `${caso}: o trecho escreve de fato`);
    const sem = Object.fromEntries(Object.entries(arquivos).map(([f, s]) => [f, s.split('= gravar').join('= () => {}')]));
    assert.equal(efeitosArvore(sem, 'lib/start.ts', { globais: true }), 0, `${caso}: sem a escrita, nada escreve`);
    const achados = inv.inventariar({ arvore: { nomes: Object.keys(arquivos), ler: (f) => arquivos[f] } });
    assert.ok(achados.some((x) => x.padrao === 'execucao-modulo' && x.arquivo === 'lib/start.ts' && x.texto.split('|')[0] === esperado(caso)), caso);
  }
  // Precisão: modelo da nativa resolvida através do recipiente (não o recuo); PRÓPRIO × DESCONHECIDO; ponto fixo sem
  // DESCONHECIDO preso; nativa de inicial minúscula não escapa; add/set/fill no nível em que guardam; `super` é PRÓPRIO.
  const ts = require('typescript');
  const alterados = (codigo) => [...inv.nomesReatribuidos(ts.createSourceFile('m.ts', codigo, ts.ScriptTarget.Latest, true))].sort();
  assert.deepEqual(alterados('const x = {}; const [A] = [Array]; const y = A(x); y.a = 1;'), ['y'], 'Array pelo recipiente: x um nível dentro');
  assert.deepEqual(alterados('const x = {}; const [A] = [Array]; const y = A(x); y[0].a = 1;'), ['x', 'y'], 'Array pelo recipiente: elemento');
  assert.deepEqual(alterados('const x = {}; const y = B(x); y.a = 1; var B = A; var A = Array;'), ['y'], 'ordem das declarações: sem DESCONHECIDO preso');
  assert.deepEqual(alterados('const x = {}; const [A] = Reflect.get(globalThis, "k"); const y = A(x); y.a = 1;'), ['x', 'y'], 'global refletido: DESCONHECIDO recua');
  assert.deepEqual(alterados('const x = {}; const [A] = Reflect.get({ k: [] }, "k"); const y = A(x); y.a = 1;'), ['y'], 'sem nativa guardada: PRÓPRIO');
  assert.deepEqual(alterados('const x = {}; const o = {}; o.f = fetch; const y = o.f(x); y.a = 1;'), ['o', 'y'], 'global de inicial minúscula não escapa');
  assert.deepEqual(alterados('const x = {}; const o = {}; o.f = Array.of; const y = o.f(x); y[0].a = 1;'), ['o', 'x', 'y'], 'nativa escapada pelo membro');
  assert.deepEqual(alterados('const x = {}; const y = new Map().set(1, x); y.a = 1;'), ['y'], 'set sem nome: par (dois níveis)');
  assert.deepEqual(alterados('const x = {}; const y = new Map().set(1, x); y.get(1).a = 1;'), ['x', 'y'], 'set sem nome: get alcança o valor');
  assert.deepEqual(alterados('const x = {}; const y = Array(1).fill(x); y[0].a = 1;'), ['x', 'y'], 'fill: o valor guardado');
  assert.deepEqual(alterados('const x = {}; class E extends Error { constructor() { super(x); } }'), [], 'super: PRÓPRIO, sem mutador');
  assert.deepEqual(alterados('const x = {}; const y = [].constructor(x); y.a = 1;'), ['x', 'y'], '.constructor: recuo');
  assert.deepEqual(alterados('const x = {}; const { f } = { a: 1 }; const y = f(x); y.a = 1;'), ['y'], 'chave não encontrada: PRÓPRIO');
  assert.deepEqual(alterados('const x = {}; const at = [1].at; const y = at(x); y.a = 1;'), ['y'], 'método de array pelo nome: PRÓPRIO');
  assert.deepEqual(alterados('try { } catch (e) { const x = {}; const y = e(x); y.a = 1; }'), ['y'], 'catch sem nativa lançada: PRÓPRIO');
  assert.deepEqual(alterados('async function g() { const x = {}; const { f } = await import("m"); const y = f(x); y.a = 1; }'), ['y'], 'import(): lacuna declarada');
  assert.deepEqual(alterados('const o = [Array]; const x = {}; const f = require("m"); const y = f(x); y[0].a = 1;'), ['y'], 'require: lacuna declarada, sem os escapados');
  // Sobreviventes da r10: padrão na atribuição, recuo do nome DESCONHECIDO em qualquer argumento, fábrica sobre
  // DESCONHECIDO, par do set sem nome, e o escopo do recuo/mutador por nome de método.
  const K = 'const k = "constructor"; ';
  assert.deepEqual(alterados('const j = "z"; const x = {}; const r: any = ([] as any)[j]; const y = r.constructor(x); y.a = 1;'), ['x', 'y'], '.constructor sobre base DESCONHECIDA: recuo');
  assert.deepEqual(alterados('const x = {}; const y = ((a: any) => a)(x); y.a = 1;'), ['x', 'y'], 'callee por expressão com função local: recuo');
  assert.deepEqual(alterados('const x = {}; const fns = [(a: any) => a]; const y = fns[0](x); y.a = 1;'), ['x', 'y'], 'callee por índice com função local: recuo');
  assert.deepEqual(alterados('const j = "splice"; const x = {}; const y: any = []; y[j](0, 0, x); y[0].a = 1;'), ['x', 'y'], 'método dinâmico: argumento além do primeiro fica ligado à base');
  assert.deepEqual(alterados('let A: any; const x = {}; [A] = [Array]; const y = A(x); y.a = 1;'), ['A', 'y'], 'padrão na atribuição: Array pelo recipiente');
  assert.deepEqual(alterados(`${K}const x = {}; const A = ([] as any)[k]; const y = A(0, x); y.a = 1;`), ['x', 'y'], 'nome DESCONHECIDO: recuo em todo argumento');
  assert.deepEqual(alterados(`${K}const x = {}; const A = ([] as any)[k]; const y = A.of(x); y.a = 1;`), ['x', 'y'], 'fábrica sobre DESCONHECIDO: recuo');
  assert.deepEqual(alterados('const x = {}; const y = new Map().set(1, x); [...y][0].a = 1;'), ['y'], 'set sem nome: o par, não o valor');
  const O = `${K}const o: any = {}; o.f = ({} as any)[k]; const y = {}; const w = {}; `;
  assert.deepEqual(alterados(`${O}o.f(y, w);`), ['o', 'w', 'y'], 'mutador: DESCONHECIDO guardado sob o nome');
  assert.deepEqual(alterados(`${O}o.g(y, w);`), ['o', 'w', 'y'], 'mutador: objeto marcado vale para qualquer nome (r11)');
  assert.deepEqual(alterados(`${K}const j = "f"; const o: any = {}; o[j] = ({} as any)[k]; const y = {}; const w = {}; o.f(y, w);`), ['o', 'w', 'y'], 'mutador: chave dinâmica (r11)');
  // Rodada 11: nativa mutadora só muda o que o alvo executa com alvo e outro argumento que possa guardar função.
  assert.deepEqual(alterados(`${O}o.f(y);`), ['o'], 'mutador: um argumento só não');
  assert.deepEqual(alterados(`${O}o.f("a", w);`), ['o'], 'mutador: alvo primitivo não');
  for (const v of ['1', '"a"', '`a${1}`', 'true', 'false', 'null', '-1']) assert.deepEqual(alterados(`${O}o.f(y, ${v});`), ['o'], `mutador: valor primitivo ${v} não`);
  // Rodada 12: regex é objeto: pode ser o protótipo do alvo (P2-R11-01).
  assert.deepEqual(alterados(`${O}o.f(y, /a/);`), ['o', 'y'], 'mutador: regex não é primitivo');
  assert.deepEqual(alterados(`${O}o.f(y, 1, w);`), ['o', 'w', 'y'], 'mutador: basta um valor não primitivo depois do alvo');
  assert.deepEqual(alterados(`${O}o.f(...[y, w]);`), ['o', 'w', 'y'], 'mutador: argumento espalhado conta');
  // Rodada 11: base EXTERNA (import, parâmetro, retorno de função própria) não recebe o mutador pelos ESCAPADOS…
  const B = `${K}const b: any = {}; b.h = ({} as any)[k]; const y = {}; const w = {}; `;
  assert.deepEqual(alterados(`import { z } from "z"; ${B}z.m(y, w);`), ['b'], 'mutador: base importada não');
  assert.deepEqual(alterados(`${B}function p(z: any) { z.m(y, w); }`), ['b'], 'mutador: base em parâmetro não');
  assert.deepEqual(alterados(`${B}function g() { return {}; } g().m(y, w);`), ['b'], 'mutador: retorno de função própria não');
  assert.deepEqual(alterados(`${B}class C { m() {} } new C().m(y, w);`), ['b', 'w', 'y'], 'mutador: instância de classe própria é objeto local');
  assert.deepEqual(alterados(`${B}const c: any = {}; c.m(y, w);`), ['b', 'w', 'y'], 'mutador: objeto local recebe pelos ESCAPADOS');
  assert.deepEqual(alterados(`import { z } from "z"; ${K}const j = "f"; const b: any = {}; b[j] = ({} as any)[k]; const y = {}; const w = {}; z.m(y, w);`), ['b'], 'mutador: chave dinâmica não vira nome para a base importada');
  // … exceto sob o nome em que foi guardado ou se ela própria foi marcada.
  assert.deepEqual(alterados(`import { z } from "z"; ${K}const b: any = {}; b.m = ({} as any)[k]; const y = {}; const w = {}; z.m(y, w);`), ['b', 'w', 'y'], 'mutador: base importada sob o nome guardado');
  assert.deepEqual(alterados(`import { z } from "z"; ${K}z.h = ({} as any)[k]; const y = {}; const w = {}; z.m(y, w);`), ['w', 'y', 'z'], 'mutador: base importada marcada');
  // Rodada 11: marcação: alcança alias e global, mas não o namespace da nativa nem quem só repassa.
  const Q = `${K}const q: any = ({} as any)[k]; const y = {}; const w = {}; `;
  assert.deepEqual(alterados(`${Q}(console as any).f = q; console.log(y, w);`), ['console', 'q', 'w', 'y'], 'marcação: global marcado');
  assert.deepEqual(alterados(`${Q}const a: any = {}; Object.assign(a, { f: q }); Object.keys(y, w);`), ['a'], 'marcação: namespace da nativa não é o alvo');
  assert.deepEqual(alterados(`${Q}console.log({ f: q }); const a: any = {}; a.f(y, w);`), [], 'marcação: função sem efeito não guarda');
  assert.deepEqual(alterados(`${K}const y = {}; const w = {}; const a: any = {}; a.n = { f: 1 }; a.n.f(y, w);`), ['a'], 'marcação: sem DESCONHECIDO, não');
  assert.deepEqual(alterados(`import { R } from "r"; ${Q}const a: any = {}; R.json(a, { f: q }); a.g(y, w);`), [], 'marcação: base EXTERNA só com os ESCAPADOS não marca');
  const Z = `import { z } from "z"; ${Q}`;
  assert.deepEqual(alterados(`${Z}class A { static m = q; } z.m(y, w);`), ['w', 'y'], 'mutador: nome do campo vale para outra base');
  assert.deepEqual(alterados(`${Q}class A { static n = { f: q }; } A.x().m(y, w);`), ['w', 'y'], 'mutador: membro da classe com o campo guardado');
  assert.deepEqual(alterados(`${Z}({ g: z.f } = { g: q }); z.m(y, w);`), ['w', 'y', 'z'], 'marcação: padrão de objeto');
  assert.deepEqual(alterados(`${Z}[z.f = 1] = [q]; z.m(y, w);`), ['w', 'y', 'z'], 'marcação: padrão com default');
  assert.deepEqual(alterados(`${Z}({ ...z.r } = { f: q }); z.m(y, w);`), ['w', 'y', 'z'], 'marcação: resto no padrão de objeto');
  assert.deepEqual(alterados(`${Z}Object.assign(z, { f: q }); z.m(y, w);`), ['w', 'y', 'z'], 'marcação: primeiro argumento');
  assert.deepEqual(alterados(`${Z}z.push({ f: q }); z.m(y, w);`), ['w', 'y'], 'marcação: base do método que guarda');
  assert.deepEqual(alterados(`${Z}z["push"]({ f: q }); z.m(y, w);`), ['w', 'y'], 'marcação: método que guarda por índice');
  // Rodada 12: valor guardado em global ou protótipo fica alterado; só o valor, e só nesse caso.
  const X = 'const x: any = {}; const u = "k"; ';
  for (const [c, e] of [
    ['console.a = x;', ['console', 'x']], ['globalThis.a = x;', ['a', 'x']], ['Object.prototype.a = x;', ['Object', 'x']],
    ['const p: any = Object.prototype; p.a = x;', ['Object', 'p', 'x']], ['const p: any = Object; const r: any = p; r.a = x;', ['Object', 'p', 'r', 'x']],
    ['Object.assign(Object.prototype, { a: x });', ['Object', 'x']], ['class C {} C.prototype.a = x;', ['C', 'x']], ['const o: any = {}; o.__proto__.a = x;', ['o', 'x']],
    ['const o: any = {}; o[u].a = x;', ['o', 'x']], ['const o: any = {}; o["prototype"].a = x;', ['o', 'x']], ['const o: any = {}; o["__proto__"].a = x;', ['o', 'x']],
    ['Object.getPrototypeOf(x0).a = x;', ['x', 'x0']], ['const p: any = Object.getPrototypeOf(x0); p.a = x;', ['p', 'x', 'x0']], ['Object.assign(Object.getPrototypeOf(x0), { a: x });', ['x', 'x0']],
    // Sem protótipo nem global, x não é alterado.
    ['const o: any = {}; o.a = x;', ['o']], ['const o: any = {}; o["k"].a = x;', ['o']], ['const o: any = {}; o.n.a = x;', ['o']], ['const o: any = [x];', []],
    ['const o: any = {}; const r: any = o; r.a = x;', ['o', 'r']], ['import { z } from "z"; z.a = x;', ['z']], ['function g(p: any) { p.a = x; }', ['p']],
    ['const p: any = Object.prototype;', []], ['const p: any = x; const r: any = Object.prototype;', []],
    // O global dentro de recipiente: quem o contém aponta para ele; o recipiente só contê-lo não altera o global.
    ['const q: any = [Object.prototype]; q[0].a = x;', ['Object', 'q', 'x']], ['const q: any = { p: Object }; q.p.a = x;', ['Object', 'q', 'x']],
    ['const q: any = [Object]; q.a = x;', ['q', 'x']], ['const [p]: any = [Object.prototype]; p.a = x;', ['Object', 'p', 'x']],
    ['const q: any = []; q.push(Object.prototype); q[0].a = x;', ['Object', 'q', 'x']], ['const q: any = [Object]; q.a = console;', ['console', 'q']],
    ['const q: any = [Object]; const y: any = {}; y.a = x;', ['y']], ['const q: any = [Object];', []], ['const q: any = [x0]; q[0].a = x;', ['q', 'x0']], ['const y: any = { p: x0 }; y.p.a = x;', ['x0', 'y']],
    // getPrototypeOf por qualquer grafia, dentro ou fora de recipiente.
    ['const q: any = [Object.getPrototypeOf(x0)]; q[0].a = x;', ['q', 'x', 'x0']], ['Object["getPrototypeOf"](x0).a = x;', ['x', 'x0']],
    ['const g: any = Object.getPrototypeOf; g(x0).a = x;', ['x', 'x0']], ['let p: any; p = Object.getPrototypeOf(x0); p.a = x;', ['p', 'x', 'x0']],
    ['const k = "constructor"; const g: any = ({} as any)[k].getPrototypeOf; const q: any = [g(x0)]; q[0].a = x;', ['q', 'x', 'x0']],
    ['import { h } from "h"; const q: any = [h(x0)]; q[0].a = x;', ['q']],
    // A cadeia continua depois de um acesso comum.
    ['const o: any = {}; o.__proto__.k.a = x;', ['o', 'x']], ['const o: any = {}; o.__proto__["k"].a = x;', ['o', 'x']],
    ['Object.prototype.valueOf().a = x;', ['x']], ['const o: any = {}; o.__proto__.m().k.a = x;', ['x']],
    // Método que guarda chamado no protótipo; o mesmo método em membro comum não altera x.
    ['const o: any = {}; o.__proto__.push(x);', ['x']], ['const o: any = {}; o[u].push(x);', ['x']], ['const o: any = {}; o.a.push(x);', []],
    // O guardado fica alterado em qualquer nível: o que ele contém também.
    ['const c: any = {}; const v: any = { r: { s: c } }; const o: any = {}; o.__proto__.a = v;', ['c', 'o', 'v']], ['const c: any = {}; const v: any = { r: { s: c } }; console.a = v;', ['c', 'console', 'v']],
    ['const c: any = {}; const v: any = { r: { s: c } }; const o: any = {}; o.a = v;', ['o']],
    // Base desconhecida com nome de método conhecido segue o modelo pelo nome: não é a raiz do protótipo.
    ['const d: any = (x0 as any)[u]; d.m().a = x;', []], ['const d: any = (x0 as any)[u]; const q: any = [d.m()]; q[0].a = x;', ['q']],
    // getPrototypeOf de base local, por ponto e por índice, com método que guarda.
    ['const n: any = {}; n.getPrototypeOf(x0).push(x);', ['x']], ['const n: any = {}; n["getPrototypeOf"](x0).push(x);', ['x']],
    // Declaração que já passa pelo protótipo aponta para global.
    ['const o: any = {}; const p: any = o.__proto__; p.a = x;', ['o', 'p', 'x']], ['const o: any = {}; const p: any = o.__proto__; p.push(x);', ['x']],
    // Ler de global por padrão não escreve nele; guardar o global que o recipiente já contém também não o altera.
    ['let q: any = [Object]; [q] = console;', ['q']], ['const q: any = [Object]; q.a = Object;', ['q']],
    // Rodada 13 (P2-R12-01): o protótipo segue o valor na reatribuição, no recipiente, no padrão e na base sem nome.
    ['class C {} let p: any; p = C.prototype; p.a = x;', ['C', 'p', 'x']], ['class C {} const q: any = [C.prototype]; q[0].a = x;', ['C', 'q', 'x']],
    ['class C {} const q: any = { p: C.prototype }; q.p.a = x;', ['C', 'q', 'x']], ['class C {} let p: any; [p] = [C.prototype]; p.a = x;', ['C', 'p', 'x']],
    ['let p: any; p = x0.__proto__; p.push(x);', ['p', 'x']], ['class C {} (Math.random() < 2 ? C.prototype : x0).a = x;', ['C', 'x', 'x0']],
    ['let p: any; p = x0[u].m(); p.a = x;', ['p', 'x']],
    // P2-R12-02: o alvo efetivo da escrita em padrão, for…of e na própria troca do protótipo.
    ['class C {} [(C.prototype as any).a] = [x];', ['C', 'x']], ['class C {} ({ k: (C.prototype as any).a } = { k: x });', ['C', 'x']],
    ['class C {} for ((C.prototype as any).a of [x]) {}', ['C', 'x']], ['const o: any = {}; [o.__proto__.a] = [x];', ['o', 'x']],
    ['function F() {} (F as any).prototype = { a: x };', ['F', 'x']], ['function F() {} [(F as any).prototype] = [{ a: x }];', ['F', 'x']],
    ['x0[u] = x;', ['x', 'x0']],
    // Guardar no protótipo por método ou mutador também leva o valor ao teto: o que ele contém fica alterado.
    ['const c: any = {}; const v: any = { r: { s: c } }; const o: any = {}; o.__proto__.push(v);', ['c', 'v']], ['const c: any = {}; const v: any = { r: { s: c } }; const o: any = {}; Object.assign(o.__proto__, { a: v });', ['c', 'o', 'v']],
    // Padrão que só lê não guarda o alias do global no recipiente que já continha outro global.
    ['const c: any = Object; let q: any = [Object]; [q] = [[c]];', ['q']], ['const c: any = Object; let q: any = [Object]; for (q of [[c]]) {}', ['q']],
    // No protótipo, o mesmo nível também guarda: o elemento de y vai para C.prototype.a.
    ['const y: any = [x]; class C {} for ((C.prototype as any).a of y) {}', ['C', 'x', 'y']], ['const y: any = [x]; class C {} [(C.prototype as any).a] = y;', ['C', 'x', 'y']],
    // P2-R12-03: destino explicitamente global com local homônimo; o local sozinho não leva o valor ao global.
    ['const b16slot: any = {}; (globalThis as any).b16slot = { a: x };', ['b16slot', 'x']], ['const b16slot: any = {}; [(globalThis as any).b16slot] = [{ a: x }];', ['b16slot', 'x']],
    ['const b16slot: any = {}; for ((globalThis as any).b16slot of [{ a: x }]) {}', ['b16slot', 'x']], ['const b16slot: any = {}; b16slot.a = x;', ['b16slot']],
    // Ler um elemento não guarda nada no nome que recebe (`y` passa a ser x; x não vai ao protótipo).
    ['let y: any = Object.prototype; [y] = [x];', ['y']], ['const p: any = { a: [x] }; for (const c of p[u]) c.k = x;', ['c', 'p', 'x']],
    // Rodada 14 (P2-R13-01): destino por alias do protótipo, origem em recipiente nomeado; o elemento de y vai para p.a.
    ['class C {} const p: any = C.prototype; const y: any = [x]; [p.a] = y;', ['C', 'p', 'x', 'y']], ['class C {} const p: any = C.prototype; const y: any = [x]; for (p.a of y) {}', ['C', 'p', 'x', 'y']],
    ['class C {} const p: any = C.prototype; const y: any = { k: x }; ({ k: p.a } = y);', ['C', 'p', 'x', 'y']], ['class C {} const p: any = C.prototype; const y: any = [[x]]; [[p.a]] = y;', ['C', 'p', 'x', 'y']],
    ['const p: any = x0.__proto__; const y: any = [x]; [p.a] = y;', ['p', 'x', 'x0', 'y']], ['class C {} const p: any = C.prototype; const y: any = [x]; [p[0]] = y;', ['C', 'p', 'x', 'y']],
    // Recipiente local comum no mesmo padrão: nada vai a global.
    ['const p: any = { a: 1 }; const y: any = [x]; [p.a] = y;', ['p', 'y']],
    // P2-R13-02: protótipo obtido por padrão (chave `prototype`, `__proto__` ou dinâmica, em qualquer nível), por Reflect.get e por descritor.
    ['class C {} const { prototype: p }: any = C; p.a = x;', ['C', 'p', 'x']], ['class C {} let p: any; ({ prototype: p } = C as any); p.a = x;', ['C', 'p', 'x']],
    ['class C {} const { k: { prototype: p } }: any = { k: C }; p.a = x;', ['C', 'p', 'x']], ['const kp = "prototype"; class C {} const { [kp]: p }: any = C; p.a = x;', ['C', 'p', 'x']],
    ['const { __proto__: p }: any = {}; p.a = x;', ['p', 'x']], ['class C {} for (const { prototype: p } of [C] as any[]) p.a = x;', ['C', 'p', 'x']],
    ['class C {} const { prototype }: any = C; prototype.a = x;', ['C', 'prototype', 'x']], ['class C {} const [{ prototype: p }]: any = [C]; p.a = x;', ['C', 'p', 'x']],
    ['class C {} let p: any; ({ k: { prototype: p } } = { k: C } as any); p.a = x;', ['C', 'p', 'x']], ['class C {} let prototype: any; ({ prototype } = C as any); prototype.a = x;', ['C', 'prototype', 'x']],
    ['class C {} let p: any; [{ prototype: p }] = [C] as any; p.a = x;', ['C', 'p', 'x']], ['class C {} let p: any; [...{ prototype: p }] = [C] as any; p.a = x;', ['C', 'p', 'x']],
    ['class C {} let p: any; ({ k: { prototype: p } = C } = {} as any); p.a = x;', ['C', 'p', 'x']], ['class C {} let p: any; [{ prototype: p } = C] = [] as any; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = Reflect.get(C, "prototype"); p.a = x;', ['C', 'p', 'x']], ['class C {} Reflect.get(C, "prototype").a = x;', ['C', 'x']],
    ['class C {} const g = Reflect.get; const p: any = g(C, "prototype"); p.a = x;', ['C', 'p', 'x']], ['class C {} const p: any = Reflect.get(C, u); p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = (Object.getOwnPropertyDescriptor(C, "prototype") as any).value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = (Reflect.getOwnPropertyDescriptor(C, "prototype") as any).value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const d: any = Object.getOwnPropertyDescriptor(C, "prototype"); d.value.a = x;', ['C', 'd', 'x']],
    ['class C {} const { value: p }: any = Object.getOwnPropertyDescriptor(C, "prototype"); p.a = x;', ['C', 'p', 'x']],
    // Outra chave fixa não é protótipo.
    ['class C {} const p: any = Reflect.get(C, "name"); p.a = x;', ['C', 'p']], ['const { a: p }: any = x0; p.k = x;', ['p', 'x0']],
    ['class C {} const p: any = Object.getOwnPropertyDescriptor(C, "name"); p.a = x;', ['p']],
    // Rodada 15 (P2-R14-01): leitor por método dinâmico de Reflect/Object (índice, padrão, alias, membro de literal).
    ['class C {} const k = "get"; const g: any = (Reflect as any)[k]; const p: any = g(C, "prototype"); p.a = x;', ['C', 'p', 'x']], ['class C {} const g: any = (Reflect as any)[u]; const p: any = g(C, "prototype"); p.a = x;', ['C', 'p', 'x']],
    ['class C {} const { [u]: g }: any = Reflect; const p: any = g(C, "prototype"); p.a = x;', ['C', 'p', 'x']], ['class C {} const g: any = (Reflect as any)[u]; const h = g; const p: any = h(C, u); p.a = x;', ['C', 'p', 'u', 'x']],
    ['class C {} const k = "getOwnPropertyDescriptor"; const d: any = (Object as any)[k]; const p: any = d(C, "prototype").value; p.a = x;', ['C', 'p', 'x']], ['class C {} const { [u]: d }: any = Reflect; const p: any = d(C, "prototype").value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const o: any = { g: (Reflect as any)[u] }; const p: any = o.g(C, "prototype"); p.a = x;', ['C', 'p', 'x']],
    // P2-R14-02: coleção de descritores (por nome, alias ou método dinâmico), lida por Object.values/entries, Array.from,
    // espalhado, Map, laço, padrão, .at/.find.
    ['class C {} const p: any = (Object.values(Object.getOwnPropertyDescriptors(C))[2] as any).value; p.a = x;', ['C', 'p', 'x']], ['class C {} (Object.values(Object.getOwnPropertyDescriptors(C))[2] as any).value.a = x;', ['C', 'x']],
    ['class C {} for (const d of Object.values(Object.getOwnPropertyDescriptors(C)) as any) d.value.a = x;', ['C', 'd', 'x']], ['class C {} const [, , d]: any = Object.values(Object.getOwnPropertyDescriptors(C)); d.value.a = x;', ['C', 'd', 'x']],
    ['class C {} const gd = Object.getOwnPropertyDescriptors; const p: any = (Object.values(gd(C))[2] as any).value; p.a = x;', ['C', 'p', 'x']], ['class C {} const { getOwnPropertyDescriptors: gd } = Object; const p: any = (Object.entries(gd(C))[2] as any)[1].value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = (Object.values(Object.getOwnPropertyDescriptors(C)).at(2) as any).value; p.a = x;', ['C', 'p', 'x']], ['class C {} const p: any = ([...Object.values(Object.getOwnPropertyDescriptors(C))][2] as any).value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = (Array.from(Object.values(Object.getOwnPropertyDescriptors(C)))[2] as any).value; p.a = x;', ['C', 'p', 'x']], ['class C {} const p: any = new Map(Object.entries(Object.getOwnPropertyDescriptors(C))).get("prototype").value; p.a = x;', ['C', 'p', 'x']],
    ['class C {} const p: any = Object.values(Object.getOwnPropertyDescriptors(C)).find((d: any) => d.writable === false); p.value.a = x;', ['C', 'p', 'x']], ['class C {} const g: any = (Object as any)[u]; const ds: any = g(C); (Object.values(ds)[2] as any).value.a = x;', ['C', 'ds', 'x']],
    ['function F() {} const p: any = (Object.values(Object.getOwnPropertyDescriptors(F))[3] as any).value; p.a = x;', ['F', 'p', 'x']],
    // Outra nativa de Object sobre o mesmo valor não lê protótipo.
    ['const p: any = Object.keys(x0); p.a = x;', ['p']], ['const p: any = (Object as any).keys(x0); const q: any = [x]; p.k = q;', ['p']],
    // A coleção e cada descritor são objetos novos: escrever neles direto não guarda nada no protótipo (só `.value` dois
    // níveis dentro é o protótipo).
    ['class C {} Object.getOwnPropertyDescriptors(C).z = x;', []], ['class C {} (Object.values(Object.getOwnPropertyDescriptors(C))[2] as any).z = x;', []],
    ['class C {} Object.assign(Object.getOwnPropertyDescriptors(C), { z: x });', []],
    // Dois campos comuns de recipiente local: nenhum dos globais é alterado.
    ['const q: any = {}; q.a = Array; q.b = console;', ['q']],
    // __proto__ em literal: os membros são lidos direto no objeto.
    ['const y: any = { __proto__: { a: x } }; y.a.f = 1;', ['x', 'y']], ['const y: any = { p: { a: x } }; y.a.f = 1;', ['y']], ['const y: any = { p: { a: x } }; y.p.a.f = 1;', ['x', 'y']],
  ]) assert.deepEqual(alterados(`${X}const x0: any = {}; ${c}`), e.sort(), `guardado em global ou protótipo: ${c}`);
  assert.deepEqual(alterados(`${Z}z.a.b.c = q; z.m(y, w);`), ['w', 'y', 'z'], 'marcação: raiz da cadeia inteira');
  assert.deepEqual(alterados(`${Q}const G: any = console; G.f = q; console.log(y, w);`), ['G', 'console', 'q', 'w', 'y'], 'marcação: global marcado pelo alias');
  assert.deepEqual(alterados(`${Z}const d: any = {}; const b: any = {}; const a: any = z; const c: any = a; a.n = b.h; b.h = d.n; d.n = q; c.m(y, w);`), ['a', 'b', 'd', 'w', 'y', 'z'], 'marcação: reabre o ponto fixo');
  assert.deepEqual(alterados(`import { R, z } from "z"; ${Q}const b: any = {}; b.h = q; R.json(z, { f: q }); z.m(y, w);`), ['b'], 'marcação: DESCONHECIDO só dos ESCAPADOS não marca');
  assert.deepEqual(alterados(`${Z}const b: any = {}; b.h = q; z.a.m(y, w);`), ['b', 'w', 'y'], 'mutador: membro de base EXTERNA com DESCONHECIDO guardado é conservador');
  assert.deepEqual(alterados(`${Z}const b: any = {}; b.h = q; z.h().m(y, w);`), ['b', 'w', 'y'], 'mutador: chamada de base EXTERNA com DESCONHECIDO guardado é conservador');
  // Rodada 11: base DESCONHECIDA: o membro pode ser a nativa guardada; sem nada guardado, não.
  const G = `${K}const y = {}; const w = {}; function* g() { const p: any = yield 1; p.m(y, w); } const it = g(); `;
  assert.deepEqual(alterados(`${G}it.next({ f: 1 });`), [], 'mutador: base DESCONHECIDA sem nada guardado não');
  assert.deepEqual(alterados(`${G}it.next({ f: ({} as any)[k] });`), ['w', 'y'], 'mutador: base DESCONHECIDA com DESCONHECIDO guardado');
  // Rodada 11: método de recipiente literal devolve ele próprio ou o que contém.
  assert.deepEqual(alterados(`${K}const y = {}; const w = {}; [{ f: 1 }].at(0).m(y, w);`), [], 'recipiente: sem DESCONHECIDO, não');
  assert.deepEqual(alterados(`${K}const o: any = {}; o.f = ({} as any)[k]; const x = {}; const y = o.g(x); y.a = 1;`), ['o', 'x', 'y'], 'recuo: DESCONHECIDO nos ESCAPADOS vale para qualquer nome');
  assert.deepEqual(alterados('const x = {}; const o: any = {}; const y = o.g(x); y.a = 1;'), ['y'], 'recuo: sem DESCONHECIDO guardado, não');
  assert.deepEqual(alterados(`${K}const x = {}; const o: any = Object.assign({}, { f: ([] as any)[k] }); const y = o.g(x); y.a = 1;`), ['x', 'y'], 'recipiente com DESCONHECIDO passado a nativa: escapa');
  assert.deepEqual(alterados('const x = {}; const o: any = Object.assign({}, { f: 1 }); const y = o.g(x); y.a = 1;'), ['y'], 'recipiente sem DESCONHECIDO: não');
  assert.deepEqual(alterados(`${K}const r: any = ([] as any)[k]; const x = {}; const y = r.g(x); y.a = 1;`), ['y'], 'base DESCONHECIDA: o modelo pelo nome do método');
  assert.deepEqual(alterados(`${K}const x = {}; const q: any = ([] as any)[k]; const s = new Set([q]); const y = ({} as any).g(x); y.a = 1;`), ['x', 'y'], 'DESCONHECIDO em argumento de nativa escapa');
  assert.deepEqual(alterados(`${K}const x = {}; const fns: any[] = []; fns.push(([] as any)[k]); const y = ({} as any).g(x); y.a = 1;`), ['x', 'y'], 'DESCONHECIDO por push escapa');
  assert.deepEqual(alterados(`${K}const x = {}; const m = new Map(); m.set(1, ([] as any)[k]); const y = ({} as any).g(x); y.a = 1;`), ['x', 'y'], 'DESCONHECIDO por Map.set escapa');
});

test('inventário: chaves estáveis (sem linha) e repetições numeradas; nova reprova; testes e prévias ficam fora', () => {
  const imp = "import { after } from 'next/server';\n";
  const a = inv.comChaves([...inv.varrerCodigo('lib/a.ts', `${imp}function x() {\nafter(f);\nafter(f);\n}`), ...inv.varrerCodigo('lib/a.ts', `${imp}\n\n\nfunction y() { after(g); }`)]);
  assert.deepEqual(a.map((x) => x.chave), ['after|lib/a.ts|after(f);', 'after|lib/a.ts|after(f);#2', 'after|lib/a.ts|function y() { after(g); }']);
  const r = inv.comparar(a, { classes: { X: 'x' }, ocorrencias: {} });
  assert.equal(r.resultado, 'NOVAS_SEM_CLASSIFICACAO');
  assert.equal(r.novas.length, a.length);
  assert.equal(inv.relevante('lib/a.test.ts'), false);
  assert.equal(inv.relevante('lib/x/harness-postgres.ts'), false);
  assert.equal(inv.relevante('app/preview-ux/x/page.tsx'), false);
  assert.equal(inv.relevante('lib/a.ts'), true);
  assert.equal(inv.relevante('proxy.ts'), true);
  const npm = inv.varrerPackage(JSON.stringify({ scripts: { start: 'next start', prestart: 'node worker.js', postinstall: 'x', lint: 'eslint' } }));
  assert.deepEqual(npm.map((x) => x.texto).sort(), ['postinstall = x', 'prestart = node worker.js', 'start = next start']);
  assert.ok(inv.varrerRender('services:\n  - type: worker\n    preDeployCommand: node migrar.cjs\n').some((x) => /preDeployCommand/.test(x.texto)));
});

test('inventário (P2-02): gate de inicialização — arquivo executado pelo startCommand e suas dependências locais entram com sha', () => {
  const arquivos = {
    'render.yaml': 'services:\n  - type: web\n    buildCommand: npm ci && npm run verificar\n    startCommand: node scripts/init.cjs && npm start\n',
    'package.json': JSON.stringify({ scripts: { start: 'next start', verificar: 'node scripts/checar.cjs --rapido' } }),
    'scripts/init.cjs': "const u = require('./util.cjs');\nu.preparar();\n",
    'scripts/util.cjs': 'exports.preparar = () => 1;\n',
    'scripts/checar.cjs': "require('node:fs');\nrequire('@/lib/apoio');\nimport('./dinamico.mjs');\n",
    'lib/apoio.ts': 'export const x = 1;\n',
    'scripts/dinamico.mjs': 'export default 1;\n',
    'scripts/outro.cjs': 'x();\n',
  };
  const arvore = (over = {}) => { const a = { ...arquivos, ...over }; return { nomes: Object.keys(a), ler: (f) => a[f] }; };
  assert.deepEqual(inv.arquivosDeInicializacao(arvore()), ['lib/apoio.ts', 'scripts/checar.cjs', 'scripts/dinamico.mjs', 'scripts/init.cjs', 'scripts/util.cjs'], 'segue @/, .ts e import() literal');
  const antes = inv.varrerInicializacao(arvore()).map((x) => x.texto);
  const depois = inv.varrerInicializacao(arvore({ 'scripts/util.cjs': 'exports.preparar = () => gravarNoBanco();\n' })).map((x) => x.texto);
  assert.notDeepEqual(antes, depois, 'mudar a dependência do startCommand muda a chave (reclassificação obrigatória)');
  assert.deepEqual(antes.filter((x) => !depois.includes(x)).map((x) => x.split('|')[0]), ['scripts/util.cjs']);
});

test('classificação recusa classe desconhecida e motivo vazio', () => {
  const d = tmp('b16-inv-');
  try {
    fs.writeFileSync(path.join(d, 'a.json'), JSON.stringify({ classes: { A: 'a' }, ocorrencias: { k: { classe: 'B', motivo: 'motivo longo' } } }));
    assert.throws(() => inv.lerClassificacao(path.join(d, 'a.json')), /CLASSE_DESCONHECIDA/);
    fs.writeFileSync(path.join(d, 'b.json'), JSON.stringify({ classes: { A: 'a' }, ocorrencias: { k: { classe: 'A', motivo: '' } } }));
    assert.throws(() => inv.lerClassificacao(path.join(d, 'b.json')), /MOTIVO_AUSENTE/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

/** Estados permitidos da coluna `estado` de uma tabela: o último CHECK (estado IN (...)) do CREATE TABLE ou de um ALTER TABLE. */
function estadosDaTabela(tabela) {
  const dir = path.join(RAIZ, 'database/migrations');
  let ultimo = null;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const ocorrencias = [];
    const cria = new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?(?:public\\.)?${tabela}\\s*\\(`, 'g');
    for (let m; (m = cria.exec(sql));) {
      let nivel = 1, i = m.index + m[0].length;
      for (; i < sql.length && nivel; i++) nivel += sql[i] === '(' ? 1 : sql[i] === ')' ? -1 : 0;
      const corpo = sql.slice(m.index, i);
      const c = /CHECK\s*\(\s*estado\s+IN\s*\(([^)]*)\)\s*\)/.exec(corpo);
      if (c) ocorrencias.push([m.index, c[1]]);
    }
    const altera = new RegExp(`ALTER TABLE (?:IF EXISTS )?(?:public\\.)?${tabela}\\b[^;]*?CHECK\\s*\\(\\s*estado\\s+IN\\s*\\(([^)]*)\\)\\s*\\)`, 'g');
    for (let m; (m = altera.exec(sql));) ocorrencias.push([m.index, m[1]]);
    for (const [, lista] of ocorrencias.sort((x, y) => x[0] - y[0])) ultimo = { arquivo: f, estados: [...lista.matchAll(/'([^']+)'/g)].map((x) => x[1]) };
  }
  return ultimo;
}

test('filas da §4.1: cada estado "em processamento" pertence ao CHECK de estado da PRÓPRIA tabela (última definição)', () => {
  for (const f of b.FILAS) {
    assert.equal(f.esquema, 'public', f.tabela);
    const d = estadosDaTabela(f.tabela);
    assert.ok(d, `${f.tabela}: CHECK de estado não encontrado`);
    for (const e of f.estados) assert.ok(d.estados.includes(e), `${f.tabela}.${e} fora do CHECK (${d.arquivo}: ${d.estados.join(',')})`);
  }
  assert.ok(estadosDaTabela('convite_geracoes').estados.includes('NAO_ENVIADA'), 'a 084 redefine o CHECK de convite_geracoes');
  const sql = fs.readdirSync(path.join(RAIZ, 'database/migrations')).filter((f) => f.endsWith('.sql')).map((f) => fs.readFileSync(path.join(RAIZ, 'database/migrations', f), 'utf8')).join('\n');
  assert.match(sql, /CREATE TABLE (IF NOT EXISTS )?(public\.)?ia_credito_notificacoes\b/);
});

test('filas (P2-04): to_regclass e a contagem sempre qualificadas em public; sessão do verificador com search_path = pg_catalog', async () => {
  const consultas = [];
  const db = { query: async (sql, params) => {
    consultas.push([sql, params]);
    if (sql.startsWith('SELECT to_regclass')) return { rows: [{ existe: params[0] !== 'public.whatsapp_atendimento_retencao_execucoes' }] };
    return { rows: [{ n: 1 }] };
  } };
  const r = await b.filas(db);
  assert.deepEqual(consultas.filter(([s]) => s.startsWith('SELECT to_regclass')).map(([, p]) => p[0]), b.FILAS.map((f) => `public.${f.tabela}`));
  assert.ok(consultas.filter(([s]) => s.startsWith('SELECT count')).every(([s]) => / FROM public\.[a-z_]+ WHERE /.test(s)));
  assert.equal(r.whatsapp_atendimento_retencao_execucoes.ausente, true);
  assert.equal(r.marketing_automacao_execucoes.emProcessamento, 1);
  const sets = [];
  await b.conectar({}, class { on() {} async connect() {} async query(s) { sets.push(s); return {}; } });
  assert.equal(sets[0], 'SET search_path = pg_catalog');
  const p = { versao: 180000, track_counts: 'on', track_activities: 'on', consistencia: 'none', somente_leitura: 'on', caminho: '"$user", public', banco: 'x', servidor_desde: '2026-10-31T00:00:00Z' };
  assert.throws(() => b.exigirPrecondicoes(p), (e) => e.motivo === 'SESSAO_DO_VERIFICADOR_INVALIDA');
  assert.equal(b.exigirPrecondicoes({ ...p, caminho: 'pg_catalog' }).banco, 'x');
});

// ---------------------------------------------------------------- impressão de catálogo (§5.3)

test('impressão canônica: ordem pela chave numérica, independente da ordem lida; texto exato', () => {
  const a = b.impressao('pg_attribute', [[10, 2, '700'], [9, 1, '5'], [10, 1, '700']]);
  const c = b.impressao('pg_attribute', [[10, 1, '700'], [10, 2, '700'], [9, 1, '5']]);
  assert.equal(a.sha256, c.sha256);
  assert.equal(a.sha256, sha('pg_attribute|9,1|5\npg_attribute|10,1|700\npg_attribute|10,2|700'));
  assert.deepEqual(a.linhas.map((l) => l[0]), ['9,1', '10,1', '10,2']);
  assert.notEqual(b.impressao('pg_proc', [[1, '5']]).sha256, b.impressao('pg_proc', [[1, '6']]).sha256);
  assert.notEqual(b.impressao('pg_proc', [[1, '5']]).sha256, b.impressao('pg_type', [[1, '5']]).sha256, 'o nome do catálogo entra na linha');
});

test('catálogo ilegível (não lista) = INCONCLUSIVO, nunca omissão', () => {
  const r = linhaBruta();
  delete r.pg_policy;
  assert.throws(() => b.lerContadores(r), (e) => e.resultado === 'INCONCLUSIVO' && e.motivo === 'CATALOGO_ILEGIVEL');
});

// ---------------------------------------------------------------- amostra, fechamento e prazos (§5.2, §5.4, §7)

const sess = (pid, estado = 'idle', mudanca = '2026-10-31T10:00:00.000Z', inicio = '2026-10-31T09:00:00.000Z') => ({ pid, estado, mudanca, inicio, app: 'kidmais-web' });

test('amostra: invisível, ativa, em transação e mudança entre A1 e A2 invalidam; mesmas ociosas valem', () => {
  assert.equal(b.validarAmostra({ sessoes: [sess(1, null)] }, { sessoes: [] }).visibilidade, false);
  assert.equal(b.validarAmostra({ sessoes: [sess(1, 'disabled')] }, { sessoes: [] }).visibilidade, false);
  for (const estado of ['active', 'idle in transaction', 'idle in transaction (aborted)', 'fastpath function call'])
    assert.equal(b.validarAmostra({ sessoes: [sess(1, estado)] }, { sessoes: [] }).motivo, 'SESSAO_ESTRANHA_ATIVA', estado);
  assert.equal(b.validarAmostra({ sessoes: [sess(1)] }, { sessoes: [sess(1, 'idle', '2026-10-31T10:00:05.000Z')] }).motivo, 'SESSOES_MUDARAM_DURANTE_A_AMOSTRA');
  assert.equal(b.validarAmostra({ sessoes: [] }, { sessoes: [sess(2)] }).motivo, 'SESSOES_MUDARAM_DURANTE_A_AMOSTRA', 'sessão nasceu durante a amostra');
  assert.equal(b.validarAmostra({ sessoes: [sess(1), sess(2)] }, { sessoes: [sess(2), sess(1)] }).valida, true);
});

test('fechamento: só fecha com toda estranha ociosa há ≥ L no tempo da leitura de contadores', () => {
  const s = { t: '2026-10-31T10:00:10.000Z', a2: { sessoes: [sess(1, 'idle', '2026-10-31T10:00:00.000Z'), sess(2, 'idle', '2026-10-31T10:00:08.000Z')] } };
  assert.equal(b.fechamento(s, 2000).fecha, true);
  const f = b.fechamento(s, 5000);
  assert.equal(f.fecha, false);
  assert.deepEqual(f.recentes, [2]);
  assert.equal(f.esperarMs, 3050);
  assert.equal(b.fechamento({ t: s.t, a2: { sessoes: [] } }, 60000).fecha, true);
});

test('amostra dentro de transação explícita é recusada (N-3, sem banco)', async () => {
  const db = { query: async () => ({ rows: [{ t: new Date().toISOString(), autocommit: false, sem_xid: true, sessoes: [] }] }) };
  await assert.rejects(b.amostra(db), (e) => e.resultado === 'RECUSADO' && e.motivo === 'AMOSTRA_EM_TRANSACAO');
});

test('amostra com xid atribuído na sessão do verificador (transação que já escreveu) é recusada já na atividade', async () => {
  const db = { query: async (sql) => sql === b.SQL_ATIVIDADE
    ? { rows: [{ t: new Date().toISOString(), autocommit: true, sem_xid: false, sessoes: [] }] }
    : { rows: [linhaBruta()] } };
  await assert.rejects(b.amostra(db), (e) => e.resultado === 'RECUSADO' && e.motivo === 'AMOSTRA_EM_TRANSACAO');
});

test('renovação: fecha quando a estranha está ociosa há ≥ L; até 2 renovações, depois INCONCLUSIVO; teto da etapa respeitado', async () => {
  // Leitura de contadores sempre no mesmo instante T0; a estranha mudou em T0 + `atraso` (constante em A1 e A2).
  const T0 = Date.parse('2026-10-31T10:00:00.000Z');
  const banco = (atraso) => {
    const r = { amostras: 0, db: null };
    r.db = { query: async (sql) => {
      if (sql === b.SQL_ATIVIDADE) return { rows: [{ t: new Date(T0).toISOString(), autocommit: true, sem_xid: true, sessoes: [sess(7, 'idle', new Date(T0 + atraso).toISOString())] }] };
      r.amostras++;
      return { rows: [{ ...linhaBruta(), t: new Date(T0).toISOString() }] };
    } };
    return r;
  };
  const fecha = banco(-1000);
  assert.equal((await b.leituraComFechamento(fecha.db, { lMs: 50, prazo: Date.now() + 60000 })).renovacoes, 0);
  const nunca = banco(100);
  await assert.rejects(b.leituraComFechamento(nunca.db, { lMs: 50, prazo: Date.now() + 60000 }), (e) => e.resultado === 'INCONCLUSIVO' && e.motivo === 'FECHAMENTO_NAO_ALCANCADO' && e.detalhe.renovacoes === b.RENOVACOES);
  assert.equal(nunca.amostras, 1 + b.RENOVACOES, 'uma leitura e duas renovações');
  await assert.rejects(b.leituraComFechamento(banco(100).db, { lMs: 50, prazo: Date.now() + 100 }), (e) => e.motivo === 'TETO_EXCEDIDO');
});

test('prazo (P2-03): amostra válida obtida com o prazo vencido não fecha; consulta lenta estoura o teto', async () => {
  const fecha = { query: async (sql) => (sql === b.SQL_ATIVIDADE ? { rows: [{ t: new Date().toISOString(), autocommit: true, sem_xid: true, sessoes: [] }] } : { rows: [linhaBruta()] }) };
  await assert.rejects(b.leituraComFechamento(fecha, { lMs: 21000, prazo: Date.now() - 10000 }), (e) => e.resultado === 'INCONCLUSIVO' && e.motivo === 'TETO_EXCEDIDO');
  const lenta = { query: async (sql) => { await new Promise((r) => setTimeout(r, 120)); return fecha.query(sql); } };
  await assert.rejects(b.leituraComFechamento(lenta, { lMs: 0, prazo: Date.now() + 200 }), (e) => e.motivo === 'TETO_EXCEDIDO');
  assert.equal((await b.leituraComFechamento(fecha, { lMs: 0, prazo: Date.now() + 5000 })).renovacoes, 0, 'controle: dentro do prazo fecha');
});

// ---------------------------------------------------------------- julgamento (§5.3, §5.5)

function leitura(over = {}) {
  const base = {
    t: '2026-10-31T10:00:00.000Z',
    dml: { 100: { nome: 'public.a', ins: '5', upd: '1', del: '0' }, 200: { nome: 'public.b', ins: '0', upd: '0', del: '0' } },
    reescrita: { 100: '100', 200: '200' },
    banco: { stats_reset: null, abandonadas: '0', fatais: '0', mortas: '0' },
    preparadas: [],
    sequencias: { 'public.a_id_seq': '5' },
    catalogo: Object.fromEntries(b.CATALOGOS.map((c) => [c, b.impressao(c, [[100, '700']])])),
  };
  return { ...base, ...over, dml: { ...base.dml, ...(over.dml ?? {}) }, catalogo: { ...base.catalogo, ...(over.catalogo ?? {}) } };
}
function linhaBruta() {
  const r = { t: new Date().toISOString(), autocommit: true, dml: [], reescrita: [], banco: { stats_reset: null, abandonadas: '0', fatais: '0', mortas: '0' }, preparadas: [], sequencias: [] };
  for (const c of b.CATALOGOS) r[c] = [];
  return r;
}
const motivos = (j) => [...j.falhas, ...j.inconclusivos].map((x) => x.motivo);
const dmlB = (ins, upd = '0', del = '0') => ({ 200: { nome: 'public.b', ins, upd, del } });

test('julgar: intervalo sem mudança = PASS', () => {
  assert.equal(b.julgar(leitura(), leitura()).resultado, 'PASS');
});

test('julgar: DML (inclusive desfeito, que conta), relação nova/removida, TRUNCATE, DDL, sequência e preparada = FALHA', () => {
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ dml: dmlB('1') }))), ['DML_NO_INTERVALO']);
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ dml: { 300: { nome: 'public.c', ins: '0', upd: '0', del: '0' } } }))), ['RELACAO_NOVA']);
  const semB = leitura(); delete semB.dml[200];
  assert.deepEqual(motivos(b.julgar(leitura(), semB)), ['RELACAO_REMOVIDA']);
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ reescrita: { 100: '999', 200: '200' } }))), ['REESCRITA']);
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ catalogo: { pg_proc: b.impressao('pg_proc', [[100, '700'], [101, '800']]) } }))), ['CATALOGO']);
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ sequencias: { 'public.a_id_seq': '6' } }))), ['SEQUENCIA_AVANCOU']);
  assert.deepEqual(motivos(b.julgar(leitura(), leitura({ preparadas: ['gx'] }))), ['TRANSACAO_PREPARADA']);
});

test('julgar: reset, sessões anormais e queda de contador = INCONCLUSIVO', () => {
  const j1 = b.julgar(leitura(), leitura({ banco: { stats_reset: '2026-10-31T10:00:01Z', abandonadas: '0', fatais: '0', mortas: '0' } }));
  assert.deepEqual([j1.resultado, motivos(j1)], ['INCONCLUSIVO', ['STATS_RESET']]);
  for (const k of ['abandonadas', 'fatais', 'mortas']) {
    const j = b.julgar(leitura(), leitura({ banco: { stats_reset: null, abandonadas: '0', fatais: '0', mortas: '0', [k]: '1' } }));
    assert.deepEqual([j.resultado, motivos(j)], ['INCONCLUSIVO', ['SESSOES_ENCERRADAS_ANORMALMENTE']], k);
  }
  const j2 = b.julgar(leitura(), leitura({ dml: { 100: { nome: 'public.a', ins: '4', upd: '1', del: '0' } } }));
  assert.deepEqual([j2.resultado, motivos(j2)], ['INCONCLUSIVO', ['QUEDA_DE_CONTADOR']]);
});

test('contadores (P3-01): texto exato e BigInt — +1 acima de 2^53 é DML; queda nessa faixa é INCONCLUSIVO; número sem precisão recusado', () => {
  const grande = (n) => leitura({ dml: dmlB(n) });
  assert.deepEqual(motivos(b.julgar(grande('9007199254740992'), grande('9007199254740993'))), ['DML_NO_INTERVALO']);
  assert.equal(b.julgar(grande('9007199254740992'), grande('9007199254740993')).falhas[0].delta.ins, '1');
  assert.deepEqual(motivos(b.julgar(grande('9223372036854775807'), grande('9223372036854775806'))), ['QUEDA_DE_CONTADOR']);
  assert.equal(b.julgar(grande('9007199254740993'), grande('9007199254740993')).resultado, 'PASS');
  const r = linhaBruta();
  r.dml = [[200, 'public.b', '9007199254740993', '0', '0']];
  assert.equal(b.lerContadores(r).dml[200].ins, '9007199254740993', 'texto preservado');
  r.dml = [[200, 'public.b', 9007199254740993, 0, 0]];
  assert.throws(() => b.lerContadores(r), (e) => e.motivo === 'CONTADOR_SEM_PRECISAO');
  assert.match(b.SQL_CONTADORES, /n_tup_ins::text, n_tup_upd::text, n_tup_del::text/);
  assert.match(b.SQL_CONTADORES, /sessions_abandoned::text/);
});

test('julgar (P3-02): mudança de xmin para 2 no catálogo é mudança (sem exceção de congelamento)', () => {
  const j = b.julgar(leitura(), leitura({ catalogo: { pg_class: b.impressao('pg_class', [[100, '2']]) } }));
  assert.deepEqual([j.resultado, motivos(j)], ['FALHA', ['CATALOGO']]);
  assert.deepEqual(j.falhas[0].diferencas, [{ chave: '100', antes: '700', depois: '2' }]);
  assert.equal(b.julgar(leitura({ catalogo: { pg_class: b.impressao('pg_class', [[100, '2']]) } }), leitura({ catalogo: { pg_class: b.impressao('pg_class', [[100, '2']]) } })).resultado, 'PASS', 'xmin 2 que não muda não é diferença');
});

test('julgar aplicador (a) limitada ao DML: fora do conjunto FALHA; dentro resíduo; catálogo/reescrita/sequência/tabela nova/removida como lacuna listada', () => {
  const novo = leitura({
    dml: { 100: { nome: 'public.a', ins: '9', upd: '1', del: '0' }, 300: { nome: 'public.nova', ins: '3', upd: '0', del: '0' } },
    reescrita: { 100: '100', 200: '201', 300: '300' },
    catalogo: { pg_proc: b.impressao('pg_proc', [[100, '700'], [101, '900']]), pg_trigger: b.impressao('pg_trigger', [[100, '700'], [102, '900']]) },
    sequencias: { 'public.a_id_seq': '9' },
  });
  const j = b.julgar(leitura(), novo, { aplicador: { conjunto: ['public.a', 'public.nova'] } });
  assert.equal(j.resultado, 'PASS', JSON.stringify(j));
  assert.deepEqual(j.residuo.map((x) => x.relacao).sort(), ['public.a', 'public.nova']);
  const info = j.informacao.map((x) => x.motivo);
  for (const m of ['CATALOGO_NO_APLICADOR_LACUNA', 'REESCRITA_NO_APLICADOR_LACUNA', 'SEQUENCIA_NO_APLICADOR']) assert.ok(info.includes(m), m);
  assert.ok(j.informacao.find((x) => x.catalogo === 'pg_proc').diferencas.some((d) => d.chave === '101' && d.antes === null), 'diferença por chave listada');
  const fora = b.julgar(leitura(), leitura({ dml: dmlB('1') }), { aplicador: { conjunto: ['public.a'] } });
  assert.deepEqual(motivos(fora), ['DML_FORA_DO_CONJUNTO']);
  const nova = b.julgar(leitura(), leitura({ dml: { 400: { nome: 'public.estranha', ins: '1', upd: '0', del: '0' } } }), { aplicador: { conjunto: ['public.a'] } });
  assert.equal(nova.resultado, 'PASS');
  assert.equal(nova.informacao[0].motivo, 'RELACAO_NOVA_FORA_DO_CONJUNTO_LACUNA');
  const removida = leitura(); delete removida.dml[200];
  assert.equal(b.julgar(leitura(), removida, { aplicador: { conjunto: [] } }).informacao[0].motivo, 'RELACAO_REMOVIDA_LACUNA');
});

test('julgar aplicador: sessões anormais, reset, preparadas e queda seguem julgados; regra (c) só deixa o DML como resíduo', () => {
  const ap = { aplicador: { conjunto: ['public.a'] } };
  assert.equal(b.julgar(leitura(), leitura({ banco: { stats_reset: null, abandonadas: '0', fatais: '0', mortas: '1' } }), ap).resultado, 'INCONCLUSIVO');
  assert.equal(b.julgar(leitura(), leitura({ banco: { stats_reset: 'x', abandonadas: '0', fatais: '0', mortas: '0' } }), ap).resultado, 'INCONCLUSIVO');
  assert.equal(b.julgar(leitura(), leitura({ preparadas: ['g'] }), ap).resultado, 'FALHA');
  assert.equal(b.julgar(leitura(), leitura({ dml: { 100: { nome: 'public.a', ins: '1', upd: '1', del: '0' } } }), ap).resultado, 'INCONCLUSIVO');
  const c = b.julgar(leitura(), leitura({ dml: dmlB('1') }), { aplicador: { conjunto: null } });
  assert.deepEqual([c.resultado, c.residuo[0].motivo], ['PASS', 'DML_SEM_CONJUNTO_REGRA_C']);
});

// ---------------------------------------------------------------- processos (§3)

function procFalso(processos) {
  const d = tmp('b16-proc-');
  for (const [pid, ppid, cmd] of processos) {
    fs.mkdirSync(path.join(d, String(pid)));
    fs.writeFileSync(path.join(d, String(pid), 'stat'), `${pid} (node) S ${ppid} 1 1`);
    fs.writeFileSync(path.join(d, String(pid), 'cmdline'), cmd.split(' ').join('\0') + '\0');
  }
  fs.mkdirSync(path.join(d, 'self'));
  return d;
}

test('processos: escritor conhecido e desconhecido = FALHA; só permitidos e a própria cadeia de pais = PASS', () => {
  const permitidos = [/^node .*next start$/, /^next-server/, /^bash$/];
  const base = [[1, 0, 'tini -- npm start'], [10, 1, 'node /opt/render/project/src/node_modules/.bin/next start'], [11, 10, 'next-server (v16)'], [50, 1, 'bash'], [60, 50, 'node scripts/barreira-drenagem.cjs rechecar']];
  let d = procFalso(base);
  try { assert.equal(b.conferirProcessos({ raiz: d, permitidos: [...permitidos, /^tini/], eu: 60 }).resultado, 'PASS'); } finally { fs.rmSync(d, { recursive: true, force: true }); }
  d = procFalso([...base, [70, 1, 'node scripts/marketing-automacoes-worker.mjs']]);
  try {
    const r = b.conferirProcessos({ raiz: d, permitidos: [...permitidos, /^tini/, /^node /], eu: 60 });
    assert.deepEqual([r.resultado, r.achados[0].motivo], ['FALHA', 'PROCESSO_ESCRITOR'], 'escritor conhecido reprova mesmo se a lista permitir node');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  d = procFalso([...base, [80, 1, 'python3 fila.py']]);
  try { assert.equal(b.conferirProcessos({ raiz: d, permitidos: [...permitidos, /^tini/], eu: 60 }).achados[0].motivo, 'PROCESSO_DESCONHECIDO'); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- alvo e argumentos

const URL_PROD = 'postgresql://u:p@dpg-dak750gae00c73fudmg0-a/kidmais_production';
const envProd = (extra = {}) => ({ RENDER: 'true', RENDER_SERVICE_ID: b.ALVOS.production.servico, DATABASE_SSL: 'true', DATABASE_URL: URL_PROD, ...extra });

test('alvo: production/staging só no serviço e banco exatos com TLS; descartável só 127.0.0.1 com autorização', () => {
  assert.equal(b.alvo(envProd(), 'production').connectionString, URL_PROD);
  const motivo = (env, nome) => { try { b.alvo(env, nome); return 'ACEITO'; } catch (e) { return e.motivo; } };
  assert.equal(motivo(envProd({ RENDER: undefined }), 'production'), 'FORA_DO_RENDER');
  assert.equal(motivo(envProd({ RENDER_SERVICE_ID: b.ALVOS.staging.servico }), 'production'), 'SERVICO_RECUSADO');
  assert.equal(motivo(envProd({ DATABASE_SSL: 'false' }), 'production'), 'TLS_OBRIGATORIO');
  assert.equal(motivo(envProd({ DATABASE_URL: URL_PROD.replace('kidmais_production', 'outro') }), 'production'), 'BANCO_RECUSADO');
  assert.equal(motivo(envProd({ DATABASE_URL: URL_PROD.replace('dpg-dak750gae00c73fudmg0-a', 'dpg-dak750gae00c73fudmg0-a.oregon-postgres.render.com') }), 'production'), 'HOST_RECUSADO');
  assert.equal(motivo(envProd({ DATABASE_URL: URL_PROD + '?sslmode=disable' }), 'production'), 'CONNECTION_QUERY_REJECTED');
  assert.equal(motivo(envProd(), 'staging'), 'SERVICO_RECUSADO');
  assert.equal(motivo({}, 'descartavel'), 'DESCARTAVEL_SEM_AUTORIZACAO');
  assert.equal(motivo({ KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:5432/kidmais_manager' }, 'descartavel'), 'DESCARTAVEL_SEM_AUTORIZACAO');
  assert.equal(motivo({ KIDMAIS_BARREIRA_DESCARTAVEL: '10.0.0.1:55710/b16' }, 'descartavel'), 'DESCARTAVEL_SEM_AUTORIZACAO');
  assert.equal(b.alvo({ KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:55710/b16', DATABASE_URL: URL_PROD }, 'descartavel').host, '127.0.0.1');
});

test('argumentos: modo, alvo, pasta, L, k, conjunto exclusivo e opções só do descartável', () => {
  const m = (argv) => { try { b.argumentos(argv); return 'ACEITO'; } catch (e) { return e.motivo; } };
  assert.equal(m(['apagar']), 'MODO_RECUSADO');
  assert.equal(m(['rechecar', '--alvo', 'prod', '--dir', 'd', '--l-ms', '1000']), 'ALVO_RECUSADO');
  assert.equal(m(['rechecar', '--alvo', 'staging', '--l-ms', '1000']), 'DIR_OBRIGATORIO');
  assert.equal(m(['rechecar', '--alvo', 'staging', '--dir', 'd']), 'L_MS_OBRIGATORIO');
  assert.equal(m(['aplicador-pre', '--alvo', 'staging', '--dir', 'd', '--l-ms', '1000']), 'K_OBRIGATORIO');
  assert.equal(m(['aplicador-pos', '--alvo', 'staging', '--dir', 'd', '--l-ms', '1000', '--k', '1']), 'CONJUNTO_OU_SEM_CONJUNTO');
  assert.equal(m(['aplicador-pos', '--alvo', 'staging', '--dir', 'd', '--l-ms', '1000', '--k', '1', '--conjunto', 'c.json', '--sem-conjunto']), 'CONJUNTO_OU_SEM_CONJUNTO');
  assert.equal(m(['rechecar', '--alvo', 'staging', '--dir', 'd', '--l-ms', '1000', '--instancia-desde', '2026-10-31T00:00:00Z']), 'INSTANCIA_DESDE_RECUSADA');
  assert.equal(m(['rechecar', '--alvo', 'production', '--dir', 'd', '--l-ms', '1000', '--proc-raiz', '/tmp/x']), 'PROC_RAIZ_SO_NO_DESCARTAVEL');
  assert.equal(m(['rechecar', '--alvo', 'staging', '--dir', 'd', '--l-ms', '1000', '--extra']), 'ARGUMENTO_RECUSADO');
});

test('tetos (P2-03): máximo por etapa, --teto-s só reduz; janela de DRENAGEM fixa em 120 s fora do descartável', () => {
  const m = (argv) => { try { return b.argumentos(argv); } catch (e) { return e.motivo; } };
  assert.equal(m(['natural', '--alvo', 'staging', '--teto-s', '900']), 'TETO_RECUSADO', 'contraprova do Astra');
  assert.equal(m(['natural', '--alvo', 'staging', '--teto-s', '121']), 'TETO_RECUSADO');
  assert.equal(m(['natural', '--alvo', 'staging']).tetoS, 120);
  assert.equal(m(['natural', '--alvo', 'staging', '--teto-s', '30']).tetoS, 30);
  for (const modo of ['rechecar', 'fechar', 'aplicador-pre']) {
    const extra = modo === 'aplicador-pre' ? ['--k', '1'] : [];
    assert.equal(m([modo, '--alvo', 'staging', '--dir', 'd', '--l-ms', '21000', ...extra]).tetoS, 180, modo);
    assert.equal(m([modo, '--alvo', 'staging', '--dir', 'd', '--l-ms', '21000', '--teto-s', '181', ...extra]), 'TETO_RECUSADO', modo);
  }
  const d = m(['drenagem', '--alvo', 'staging', '--dir', 'd', '--l-ms', '21000']);
  assert.deepEqual([d.janelaS, d.tetoS], [120, 120 + 63 + 30], 'janela + 3·L + coletas');
  assert.equal(m(['drenagem', '--alvo', 'staging', '--dir', 'd', '--l-ms', '21000', '--teto-s', '214']), 'TETO_RECUSADO');
  assert.equal(m(['drenagem', '--alvo', 'production', '--dir', 'd', '--l-ms', '21000', '--janela-s', '0']), 'JANELA_RECUSADA');
  assert.equal(m(['rechecar', '--alvo', 'descartavel', '--dir', 'd', '--l-ms', '1000', '--janela-s', '0']), 'JANELA_RECUSADA');
  assert.equal(m(['drenagem', '--alvo', 'descartavel', '--dir', 'd', '--l-ms', '1000', '--janela-s', '121']), 'JANELA_RECUSADA');
  assert.equal(m(['drenagem', '--alvo', 'descartavel', '--dir', 'd', '--l-ms', '1000', '--janela-s', '0']).janelaS, 0);
});

test('production/staging exigem a lista de processos permitidos do E1 (sem ela: recusa antes de conectar)', async () => {
  let conectou = false;
  class Client { constructor() { conectou = true; } }
  const r = await b.principal(['rechecar', '--alvo', 'production', '--dir', os.tmpdir(), '--l-ms', '1000'], envProd(), { Client });
  // Sem cadeia na pasta: recusa antes de conectar, qualquer que seja o motivo.
  assert.equal(r.codigo, 1);
  assert.equal(conectou, false);
  const r2 = await b.principal(['natural', '--alvo', 'production'], envProd(), { Client });
  assert.deepEqual([r2.codigo, r2.saida.motivo, conectou], [1, 'PROCESSOS_PERMITIDOS_OBRIGATORIO', false]);
});

// ---------------------------------------------------------------- cadeia (§5.1) com cliente simulado

/** PostgreSQL simulado: um contador de UPDATE em public.b que o teste altera entre as leituras. */
function bancoSimulado() {
  const estado = { upd: 0, emProcessamento: 0, atrasoMs: 0, atrasoFilasMs: 0 };
  class Client {
    on() {}
    async connect() {}
    async end() {}
    async query(sql) {
      if (estado.atrasoMs) await new Promise((r) => setTimeout(r, estado.atrasoMs));
      if (sql.startsWith('SET ')) return { rows: [] };
      if (sql === b.SQL_PRECONDICOES) return { rows: [{ versao: 180000, track_counts: 'on', track_activities: 'on', consistencia: 'none', somente_leitura: 'on', caminho: 'pg_catalog', banco: 'b16', servidor_desde: '2026-10-31T00:00:00Z' }] };
      if (sql === b.SQL_ATIVIDADE) return { rows: [{ t: new Date(), autocommit: true, sem_xid: true, sessoes: [] }] };
      if (sql === b.SQL_CONTADORES) return { rows: [{ ...linhaBruta(), dml: [[200, 'public.b', '5', String(estado.upd), '0']] }] };
      if (sql.startsWith('SELECT to_regclass')) return { rows: [{ existe: true }] };
      if (sql.startsWith('SELECT count')) { await new Promise((r) => setTimeout(r, estado.atrasoFilasMs)); return { rows: [{ n: estado.emProcessamento }] }; }
      throw new Error(`SQL inesperado: ${sql.slice(0, 40)}`);
    }
  }
  return { estado, Client };
}
function cadeiaSimulada() {
  const dir = tmp('b16-cadeia-');
  const sim = bancoSimulado();
  const env = { KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:55716/b16' };
  const rodar = (modo, extra = [], deps = {}) => b.principal([modo, '--alvo', 'descartavel', '--dir', dir, '--l-ms', '0', ...(modo === 'drenagem' ? ['--janela-s', '0'] : []), ...extra], env, { Client: sim.Client, ...deps });
  return { dir, sim, rodar, limpar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const resumo = (r) => [r.codigo, r.saida.resultado, r.saida.motivo ?? null];

test('cadeia (P2-01): contraprova do Astra — depois de uma FALHA, rechecar e fechar são recusados (cadeia BLOQUEADA)', async () => {
  const c = cadeiaSimulada();
  try {
    assert.deepEqual(resumo(await c.rodar('drenagem')), [0, 'PASS', null]);
    const falha = await c.rodar('rechecar', [], { entreLeituras: async () => { c.sim.estado.upd = 1; } });
    assert.deepEqual([falha.codigo, falha.saida.resultado], [1, 'FALHA']);
    assert.deepEqual(resumo(await c.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
    assert.deepEqual(resumo(await c.rodar('fechar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
    assert.deepEqual(resumo(await c.rodar('aplicador-pre', ['--k', '1'])), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
    const cad = JSON.parse(fs.readFileSync(path.join(c.dir, 'cadeia.json'), 'utf8'));
    assert.deepEqual([cad.estado, cad.bloqueio.modo, cad.bloqueio.resultado], ['BLOQUEADA', 'rechecar', 'FALHA']);
    assert.ok(fs.existsSync(path.join(c.dir, 'bloqueio.json')));
    assert.equal(cad.leituras.length, 3, 'leituras preservadas para auditoria');
  } finally { c.limpar(); }
});

test('cadeia: INCONCLUSIVO (item em processamento, teto ou erro) também bloqueia', async () => {
  for (const [rotulo, preparar, extra] of [
    ['filas', (s) => { s.estado.emProcessamento = 1; }, []],
    ['teto', (s) => { s.estado.atrasoMs = 400; }, ['--teto-s', '1']],
    ['teto só nas filas, depois da leitura', (s) => { s.estado.atrasoFilasMs = 300; }, ['--teto-s', '1']],
  ]) {
    const c = cadeiaSimulada();
    try {
      assert.equal((await c.rodar('drenagem')).codigo, 0, rotulo);
      const lidas = () => JSON.parse(fs.readFileSync(path.join(c.dir, 'cadeia.json'), 'utf8')).leituras;
      const antes = lidas().length;
      preparar(c.sim);
      const r = await c.rodar('rechecar', extra);
      assert.equal(r.codigo, 3, `${rotulo}: ${JSON.stringify(r.saida)}`);
      // A leitura gravada na cadeia (auditoria) também não pode constar como PASS fora do prazo ou com fila presa.
      assert.deepEqual(lidas().slice(antes).filter((x) => x.resultado === 'PASS'), [], `${rotulo}: leitura gravada como PASS`);
      Object.assign(c.sim.estado, { emProcessamento: 0, atrasoMs: 0, atrasoFilasMs: 0 });
      assert.deepEqual(resumo(await c.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA'], rotulo);
    } finally { c.limpar(); }
  }
  const c = cadeiaSimulada();
  try {
    assert.equal((await c.rodar('drenagem')).codigo, 0);
    const r = await c.rodar('rechecar', [], { entreLeituras: async () => { throw new Error('queda'); } });
    assert.equal(r.codigo, 1);
    assert.deepEqual(resumo(await c.rodar('fechar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA'], 'erro depois de ler a cadeia');
  } finally { c.limpar(); }
});

test('cadeia: aplicador-pos FALHA bloqueia (o próximo aplicador-pre é recusado); recusa de argumento depois de lida também', async () => {
  const c = cadeiaSimulada();
  try {
    assert.equal((await c.rodar('drenagem')).codigo, 0);
    assert.equal((await c.rodar('aplicador-pre', ['--k', '1'])).codigo, 0);
    const conj = path.join(c.dir, 'conjunto.json');
    fs.writeFileSync(conj, JSON.stringify({ tabelas: ['public.a'] }));
    const r = await c.rodar('aplicador-pos', ['--k', '1', '--conjunto', conj], { entreLeituras: async () => { c.sim.estado.upd = 1; } });
    assert.deepEqual([r.codigo, r.saida.julgamento.falhas[0].motivo], [1, 'DML_FORA_DO_CONJUNTO']);
    assert.deepEqual(resumo(await c.rodar('aplicador-pre', ['--k', '2'])), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
  } finally { c.limpar(); }
  const c2 = cadeiaSimulada();
  try {
    assert.equal((await c2.rodar('drenagem')).codigo, 0);
    assert.deepEqual(resumo(await c2.rodar('aplicador-pos', ['--k', '9', '--sem-conjunto'])), [1, 'RECUSADO', 'APLICADOR_NAO_ABERTO']);
    assert.deepEqual(resumo(await c2.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
  } finally { c2.limpar(); }
});

test('cadeia: drenagem interrompida (só Sa gravada) não é utilizável; drenagem sem PASS nunca abre a cadeia', async () => {
  const c = cadeiaSimulada();
  try {
    // Interrupção simulada: o processo morre depois de gravar Sa (nenhum código de bloqueio roda).
    const cad = { versao: b.VERSAO, alvo: 'descartavel', identidade: {}, leituras: [], aplicadorAberto: null, estado: b.ESTADOS_CADEIA.ABRINDO, bloqueio: null };
    b.gravarLeitura(c.dir, cad, { modo: 'drenagem', papel: 'base', leitura: leitura(), julgamento: null });
    assert.deepEqual(resumo(await c.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_NAO_CONCLUIDA']);
    assert.deepEqual(resumo(await c.rodar('fechar')), [1, 'RECUSADO', 'CADEIA_NAO_CONCLUIDA']);
  } finally { c.limpar(); }
  const c2 = cadeiaSimulada();
  try {
    const r = await c2.rodar('drenagem', [], { entreLeituras: async () => { c2.sim.estado.upd = 1; } });
    assert.equal(r.codigo, 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(c2.dir, 'cadeia.json'), 'utf8')).estado, 'BLOQUEADA');
    assert.deepEqual(resumo(await c2.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_BLOQUEADA']);
  } finally { c2.limpar(); }
});

test('cadeia: adulteração — leitura alterada, bloqueio apagado com estado reescrito, ou cadeia fechada = recusa', async () => {
  const c = cadeiaSimulada();
  try {
    assert.equal((await c.rodar('drenagem')).codigo, 0);
    assert.equal((await c.rodar('rechecar', [], { entreLeituras: async () => { c.sim.estado.upd = 1; } })).codigo, 1);
    // Contrato (e não erro de disco): a FALHA grava o bloqueio, que a adulteração apaga em seguida.
    assert.ok(fs.existsSync(path.join(c.dir, 'bloqueio.json')), 'FALHA sem bloqueio gravado');
    fs.rmSync(path.join(c.dir, 'bloqueio.json'));
    const f = path.join(c.dir, 'cadeia.json');
    const cad = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...cad, estado: 'ABERTA', bloqueio: null }));
    assert.deepEqual(resumo(await c.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_COM_LEITURA_SEM_PASS'], 'o resultado está nas próprias leituras');
  } finally { c.limpar(); }
  const c2 = cadeiaSimulada();
  try {
    assert.equal((await c2.rodar('drenagem')).codigo, 0);
    const cad = JSON.parse(fs.readFileSync(path.join(c2.dir, 'cadeia.json'), 'utf8'));
    const arq = path.join(c2.dir, cad.leituras[0].arquivo);
    fs.appendFileSync(arq, ' ');
    assert.deepEqual(resumo(await c2.rodar('rechecar')).slice(0, 3), [1, 'RECUSADO', 'BASE_ALTERADA'], 'toda leitura é conferida, não só a última');
  } finally { c2.limpar(); }
  const c3 = cadeiaSimulada();
  try {
    assert.equal((await c3.rodar('drenagem')).codigo, 0);
    assert.equal((await c3.rodar('rechecar')).codigo, 0);
    assert.equal((await c3.rodar('fechar')).codigo, 0);
    assert.deepEqual(resumo(await c3.rodar('rechecar')), [1, 'RECUSADO', 'CADEIA_FECHADA']);
    assert.deepEqual(resumo(await c3.rodar('drenagem')), [1, 'RECUSADO', 'CADEIA_JA_EXISTE']);
  } finally { c3.limpar(); }
});

test('natural (P2-03): amostra válida e filas zeradas obtidas depois do prazo não dão PASS', async () => {
  const sim = bancoSimulado();
  const env = { KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:55716/b16' };
  sim.estado.atrasoFilasMs = 300;
  const r = await b.principal(['natural', '--alvo', 'descartavel', '--teto-s', '1'], env, { Client: sim.Client });
  assert.deepEqual([r.codigo, r.saida.resultado, r.saida.motivo], [3, 'INCONCLUSIVO', 'NAO_DRENOU_NO_PRAZO']);
  sim.estado.atrasoFilasMs = 0;
  assert.equal((await b.principal(['natural', '--alvo', 'descartavel', '--teto-s', '5'], env, { Client: sim.Client })).codigo, 0, 'controle');
});

/** Relógio de teste: cada leitura de Date.now devolve o próximo valor da lista (o último se repete). */
async function comRelogio(valores, fn) {
  const real = Date.now;
  let i = 0;
  Date.now = () => valores[Math.min(i++, valores.length - 1)];
  try { return await fn(); } finally { Date.now = real; }
}

test('filas (P2-R2-02): contraprova do Astra — contagens que estouram o teto não dão PASS', async () => {
  const sim = bancoSimulado();
  const env = { KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:55716/b16' };
  sim.estado.atrasoFilasMs = 30;
  const r = await b.principal(['filas', '--alvo', 'descartavel', '--teto-s', '0.01'], env, { Client: sim.Client });
  assert.deepEqual([r.codigo, r.saida.resultado, r.saida.motivo, r.saida.etapa], [3, 'INCONCLUSIVO', 'TETO_EXCEDIDO', 'filas']);
  assert.equal((await b.principal(['filas', '--alvo', 'descartavel'], env, { Client: sim.Client })).codigo, 0, 'controle');
});

test('processos (P2-R2-02): leitura de /proc que termina depois do teto não dá PASS; controle no prazo = PASS', async () => {
  const d = procFalso([[1, 0, 'tini -- npm start'], [50, 1, 'bash'], [60, 50, 'node scripts/barreira-drenagem.cjs processos']]);
  const lista = path.join(d, 'permitidos.json');
  fs.writeFileSync(lista, JSON.stringify(['^tini', '^bash$']));
  const argv = ['processos', '--processos-permitidos', lista, '--proc-raiz', d];
  try {
    const controle = await b.principal(argv, {}, { pid: 60 });
    assert.deepEqual([controle.codigo, controle.saida.resultado], [0, 'PASS'], JSON.stringify(controle.saida));
    // Cada leitura do relógio avança 1000 s: o prazo do modo já passou quando a leitura de /proc termina.
    const T = 1e12;
    const atrasado = await comRelogio(Array.from({ length: 20 }, (_, n) => T + n * 1e6), () => b.principal(argv, {}, { pid: 60 }));
    assert.deepEqual([atrasado.codigo, atrasado.saida.resultado, atrasado.saida.motivo, atrasado.saida.etapa], [3, 'INCONCLUSIVO', 'TETO_EXCEDIDO', 'processos']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('teto geral (P2-R2-02): nenhum modo sai com PASS depois do teto, mesmo sem a conferência própria do modo', async () => {
  const d = procFalso([[1, 0, 'tini -- npm start'], [50, 1, 'bash'], [60, 50, 'node scripts/barreira-drenagem.cjs processos']]);
  const lista = path.join(d, 'permitidos.json');
  fs.writeFileSync(lista, JSON.stringify(['^tini', '^bash$']));
  try {
    // 1ª leitura = prazo geral; da 2ª em diante o relógio está 1000 s à frente, mas o prazo do próprio modo começa ali.
    const T = 1e12;
    const r = await comRelogio([T, T + 1e6], () => b.principal(['processos', '--processos-permitidos', lista, '--proc-raiz', d], {}, { pid: 60 }));
    assert.deepEqual([r.codigo, r.saida.resultado, r.saida.motivo, r.saida.etapa], [3, 'INCONCLUSIVO', 'TETO_EXCEDIDO', 'fim']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('drenagem (P2-03): sem sessões estranhas, ainda espera a janela antes de Sb', async () => {
  const c = cadeiaSimulada();
  // Timer que dispara 100 ms antes (deriva entre o relógio do timer e o de parede, vista sob carga): a janela medida
  // pelas leituras continua inteira.
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => original(fn, ms >= 500 && ms <= 2000 ? ms - 100 : ms, ...a);
  try {
    const inicio = Date.now();
    const r = await b.principal(['drenagem', '--alvo', 'descartavel', '--dir', c.dir, '--l-ms', '0', '--janela-s', '1'], { KIDMAIS_BARREIRA_DESCARTAVEL: '127.0.0.1:55716/b16' }, { Client: c.sim.Client });
    assert.equal(r.codigo, 0, JSON.stringify(r.saida));
    assert.ok(Date.now() - inicio >= 1000, `durou ${Date.now() - inicio} ms`);
    const leituras = JSON.parse(fs.readFileSync(path.join(c.dir, 'cadeia.json'), 'utf8')).leituras;
    assert.ok(Date.parse(leituras[1].t) - Date.parse(leituras[0].t) >= 1000, 'Sa e Sb separadas pela janela');
  } finally { globalThis.setTimeout = original; c.limpar(); }
});

test('autossuficiente para o código antigo (B-4): só requer pg e módulos do Node', () => {
  const texto = fs.readFileSync(path.join(__dirname, 'barreira-drenagem.cjs'), 'utf8');
  const req = [...texto.matchAll(/require\((['"])([^'"]+)\1\)/g)].map((m) => m[2]);
  assert.deepEqual([...new Set(req.filter((x) => !x.startsWith('node:')))], ['pg']);
});

test('atividade: linha sem privilégio (backend_type nulo) conta e acusa visibilidade; não some do filtro', () => {
  assert.match(b.SQL_ATIVIDADE, /backend_type = 'client backend' OR backend_type IS NULL/);
  assert.match(b.SQL_ATIVIDADE, /pid <> pg_backend_pid\(\)/);
});

test('plano: não conecta e declara a garantia, a afirmação, a cadeia e as lacunas', async () => {
  const r = await b.principal(['plano'], {});
  assert.equal(r.codigo, 0);
  assert.equal(r.saida.conecta, false);
  assert.match(r.saida.afirma, /nada publicado/);
  assert.match(r.saida.cadeia, /BLOQUEIA/);
  assert.ok(r.saida.lacunas.some((x) => /aplicador/.test(x)));
  assert.ok(r.saida.lacunas.some((x) => /FECHAR de uma cadeia/.test(x)));
});
