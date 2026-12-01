/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Trava "termos fora da URL". Passo próprio do CI: fora do check estático, para o Render não executar este Program.
// Só lê. Nunca atualiza marca: quem muda código com exceção roda o gerador à mão e revisa o diff da política.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { ts, raiz, opcoes, analisar, avaliar, validarPolitica, novoPrograma, lerPolitica, raizes } = require('./termos-fora-da-url.nucleo.cjs');
const { arquivosDoCheckEstatico } = require('./regressao-v1-selecao.cjs');
const BATERIA = require('./termos-fora-da-url.bateria.cjs');

const politica = lerPolitica();
const t0 = Date.now();
const programa = novoPrograma();
const ocorrencias = analisar(programa, politica.construtoresFechados);
const msAnalise = Date.now() - t0;
const resultado = avaliar(ocorrencias, politica);
const mostrar = (lista) => JSON.stringify(lista.slice(0, 30).map((o) => ({ arq: o.linha ? `${o.arq}:${o.linha}` : o.arq, escopo: o.escopo, op: o.op, chave: o.chave, naoResolvida: o.naoResolvida, metodo: o.metodo, excesso: o.excesso, esperado: o.esperado, achadas: o.achadas, trecho: (o.trecho ?? '').slice(0, 120) })), null, 1);
const COMO = 'Se a mudança for intencional, revise, rode à mão node scripts/termos-fora-da-url.gerar.cjs e revise o diff da política. Regenerar não é a correção.';

test('inventário: parâmetros de produção', (t) => {
  t.diagnostic(JSON.stringify({ node: process.version, typescript: ts.version, arquivos: raizes().length, ocorrencias: ocorrencias.length, excecoes: politica.excecoes.length, marcas: politica.excecoes.reduce((s, e) => s + e.marcas.length, 0), msAnalise }));
  assert.ok(ocorrencias.length > 500, 'o detector viu o projeto');
});
test('nenhuma ocorrência fora da política', () => assert.equal(resultado.falhas.length, 0, `${mostrar(resultado.falhas)}\n${COMO}`));
test('nenhuma exceção sem uso', () => assert.equal(resultado.semUso.length, 0, `${mostrar(resultado.semUso)}\nRetire da política o que perdeu uso.`));
test('cada marca confere com a contagem aprovada, inclusive zero', () => assert.equal(resultado.orfas.length, 0, `${mostrar(resultado.orfas)}\nMarca órfã é permissão sobrando.`));

test('política válida, sem previsão, com as 64 chaves classificadas', () => {
  assert.deepEqual(validarPolitica(politica), []);
  assert.equal(politica.operacionais.length, 64);
  assert.ok(politica.excecoes.every((e) => e.previsao === undefined));
  assert.equal(politica.classes.arte, 'FLAG', 'arte=1, comparado com 1 no servidor');
  assert.deepEqual(politica.construtoresFechados, [{ nome: 'parametrosDaVoltaAosSaloes', arq: 'components/fechamento/salao-preferido.ts' }], 'a única confiança declarada');
});

test('periodo é ENUM ou ID por local: todo uso em local declarado, e todo local em uso', () => {
  const locais = politica.classesPorLocal.periodo;
  assert.deepEqual(Object.keys(locais).sort(), ['ENUM', 'ID']);
  const declarados = new Set(Object.values(locais).flat());
  const usados = new Set(ocorrencias.filter((o) => o.chave === 'periodo').map((o) => o.arq));
  assert.deepEqual([...usados].filter((a) => !declarados.has(a)), [], 'uso de periodo fora dos locais revisados');
  assert.deepEqual([...declarados].filter((a) => !usados.has(a)), [], 'local revisado sem uso');
});

test('validarPolitica recusa', async (t) => {
  const base = () => JSON.parse(JSON.stringify(politica));
  const casos = {
    'chave global proibida': (p) => { p.operacionais.push('busca'); p.classes.busca = 'ID'; },
    'chave operacional sem classe': (p) => { p.operacionais.push('novaChave'); },
    'exceção sem marca': (p) => { delete p.excecoes[0].marcas; },
    'marca com contagem zero': (p) => { p.excecoes[0].marcas[0].n = 0; },
    'previsão': (p) => { p.excecoes[0].previsao = true; },
    'exceção de FORM_GET': (p) => { p.excecoes[0].op = 'FORM_GET'; },
    'exceção de ACESSO_INDIRETO': (p) => { p.excecoes[0].op = 'ACESSO_INDIRETO'; },
    'corpo sem destino BODY': (p) => { const e = p.excecoes.find((x) => x.tipo === 'CORPO' && x.op === 'ESCRITA'); delete e.destino; },
    'classe por local sem locais': (p) => { delete p.classesPorLocal.periodo; },
  };
  for (const [nome, estragar] of Object.entries(casos)) await t.test(nome, () => { const p = base(); estragar(p); assert.ok(validarPolitica(p).length > 0); });
});

test('avaliar confere excesso e déficit por marca', () => {
  const o = (a) => ({ arq: 'x.ts', escopo: 'f', op: 'COPIA', assinatura: a });
  const p = { operacionais: [], excecoes: [{ arq: 'x.ts', escopo: 'f', op: 'COPIA', marcas: [{ a: 'A', n: 1 }, { a: 'B', n: 2 }] }] };
  const certo = avaliar([o('A'), o('B'), o('B')], p);
  assert.deepEqual([certo.falhas.length, certo.orfas.length, certo.semUso.length], [0, 0, 0]);
  const excesso = avaliar([o('A'), o('A'), o('B'), o('B')], p);
  assert.ok(excesso.falhas.some((f) => f.excesso && f.assinatura === 'A'));
  const umaMarcaSumiu = avaliar([o('B'), o('B')], p);
  assert.deepEqual([umaMarcaSumiu.falhas.length, umaMarcaSumiu.semUso.length], [0, 0], 'a exceção segue em uso');
  assert.deepEqual(umaMarcaSumiu.orfas.map((m) => [m.marca, m.esperado, m.achadas]), [['A', 1, 0]]);
  const contagemMenor = avaliar([o('A'), o('B')], p);
  assert.deepEqual(contagemMenor.orfas.map((m) => [m.marca, m.esperado, m.achadas]), [['B', 2, 1]]);
  const nada = avaliar([], p);
  assert.equal(nada.semUso.length, 1);
  assert.equal(nada.orfas.length, 2);
});

test('a trava fica fora do check estático e tem passo próprio no CI', () => {
  const noCheck = arquivosDoCheckEstatico(raiz).map((a) => path.relative(raiz, a).split(path.sep).join('/'));
  assert.deepEqual(noCheck.filter((a) => a.includes('termos-fora-da-url')), []);
  const ci = fs.readFileSync(path.join(raiz, '.github/workflows/ci.yml'), 'utf8');
  const i = ci.indexOf('run: node --test scripts/termos-fora-da-url.test.cjs');
  assert.ok(i > 0, 'passo próprio no CI');
  const passo = ci.slice(ci.lastIndexOf('- name:', i), ci.indexOf('- name:', i));
  assert.doesNotMatch(passo, /continue-on-error/);
  const pacote = fs.readFileSync(path.join(raiz, 'package.json'), 'utf8');
  assert.doesNotMatch(`${pacote}\n${ci}`, /termos-fora-da-url\.gerar/, 'o gerador é manual');
});

// Bateria em programas em memória. Só lê as fontes reais; nada é escrito.
const STUB = `declare module 'next/server' { export class NextRequest extends Request { nextUrl: URL; } export const NextResponse: any; }
declare module 'next/navigation' { export function useSearchParams(): URLSearchParams; }`;
const anfitriao = ts.createCompilerHost(opcoes, true);
const cacheFontes = new Map();
const normal = (f) => f.split(path.sep).join('/');
const lerReal = (a) => fs.readFileSync(`${raiz}/${a}`, 'utf8');

function rodarCaso(m) {
  const arquivos = { ...m.arquivos };
  if (m.real) {
    const fonte = lerReal(m.alvo);
    arquivos[m.alvo] = m.editar ? m.editar(fonte) : fonte;
    if (m.editar) assert.notEqual(arquivos[m.alvo], fonte, 'a edição não se aplicou: a fonte mudou');
    for (const [a, editar] of Object.entries(m.outros ?? {})) {
      const f = lerReal(a);
      arquivos[a] = editar(f);
      assert.notEqual(arquivos[a], f, `a edição não se aplicou em ${a}`);
    }
  }
  const virtuais = new Map(Object.entries({ '__stub__.d.ts': STUB, ...arquivos }).map(([k, v]) => [`${raiz}/${k}`, v]));
  const host = {
    ...anfitriao,
    fileExists: (f) => virtuais.has(normal(f)) || anfitriao.fileExists(f),
    readFile: (f) => virtuais.get(normal(f)) ?? anfitriao.readFile(f),
    getSourceFile(f, v) {
      const n = normal(f);
      if (virtuais.has(n)) return ts.createSourceFile(f, virtuais.get(n), v, true, /\.tsx$/.test(n) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      if (!cacheFontes.has(f)) cacheFontes.set(f, anfitriao.getSourceFile(f, v));
      return cacheFontes.get(f);
    },
  };
  const p2 = ts.createProgram([...virtuais.keys()], opcoes, host);
  const oc = analisar(p2, politica.construtoresFechados);
  const av = avaliar(oc, politica, m.real ? [m.alvo] : []);
  // Em arquivo real, só o próprio arquivo: os importados não têm no programa pequeno todos os chamadores.
  const noAlvo = av.falhas.filter((x) => x.arq === m.alvo);
  const lista = (l) => l.map((o) => `${o.op}:${o.chave ?? o.naoResolvida ?? ''}${o.excesso ? ':excesso' : ''}`).slice(0, 6).join(', ');
  if (m.sonda) return assert.ok(av.falhas.length > 0, 'a sonda devia reprovar');
  if (m.esperado === 'reprova') return assert.ok(noAlvo.some((x) => (!m.op || x.op === m.op) && (!m.chave || x.chave === m.chave)), `devia reprovar ${m.op ?? ''}:${m.chave ?? ''}; achou: ${lista(noAlvo)}`);
  const conta = m.real ? noAlvo : av.falhas;
  if (m.esperado === 'orfa') {
    assert.equal(conta.length, 0, `não devia ter falha: ${lista(conta)}`);
    return assert.ok(av.orfas.length > 0, 'a marca retirada devia aparecer como órfã');
  }
  assert.equal(conta.length, 0, `devia passar: ${lista(conta)}`);
  assert.equal(av.orfas.length, 0, `marca órfã num arquivo intacto: ${JSON.stringify(av.orfas.slice(0, 3))}`);
}

test('bateria', async (t) => {
  for (const m of BATERIA) await t.test(m.rotulo, () => rodarCaso(m));
  t.diagnostic(JSON.stringify({ casos: BATERIA.length, reais: BATERIA.filter((m) => m.real).length, sondas: BATERIA.filter((m) => m.sonda).length, controles: BATERIA.filter((m) => m.esperado === 'passa').length, rssMaxMiB: Math.round(process.resourceUsage().maxRSS / 1024) }));
});
