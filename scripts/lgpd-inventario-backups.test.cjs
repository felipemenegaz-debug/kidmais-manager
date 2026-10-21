/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const inv = require('./lgpd-inventario-backups.cjs');

const AGORA = new Date('2026-10-21T12:00:00Z');
const DIA = 86400000;
const CONTEUDO_SECRETO = 'CONTEUDO-QUE-NUNCA-PODE-APARECER-0f3c';

/** fs que só permite readdirSync e lstatSync: qualquer outra chamada (abrir/ler/apagar) derruba o teste. */
function fsSoMetadados(chamadas = []) {
  return new Proxy({}, {
    get(_alvo, nome) {
      if (nome === 'readdirSync' || nome === 'lstatSync') return (...args) => { chamadas.push(nome); return fs[nome](...args); };
      throw new Error('ACESSO_PROIBIDO ' + String(nome));
    },
  });
}

function criar(raiz, rel, { idadeDias = 0, bytes = 64 } = {}) {
  const caminho = path.join(raiz, rel);
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  fs.writeFileSync(caminho, CONTEUDO_SECRETO + 'x'.repeat(Math.max(0, bytes - CONTEUDO_SECRETO.length)));
  const t = new Date(AGORA.getTime() - idadeDias * DIA);
  fs.utimesSync(caminho, t, t);
  return caminho;
}

function arvore() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'lgpd-inv-'));
  criar(raiz, 'antigo/backup-1.dump', { idadeDias: 120, bytes: 100 });
  criar(raiz, 'antigo/backup-11111111-2222-3333-4444-555555555555.json', { idadeDias: 120 });
  criar(raiz, 'recente/export-staging.tar.gz', { idadeDias: 3, bytes: 50 });
  // Exportação do Render: pasta com toc.dat; a data do nome (mais antiga que a cópia) define a idade.
  criar(raiz, '2026-07-01T10_27Z.dir/kidmais/toc.dat', { idadeDias: 1, bytes: 40 });
  criar(raiz, '2026-07-01T10_27Z.dir/kidmais/3001.dat.gz', { idadeDias: 1, bytes: 60 });
  // Cluster PostgreSQL local: medido como um item só.
  criar(raiz, 'ambientes-locais/pg-x/PG_VERSION', { idadeDias: 10, bytes: 40 });
  criar(raiz, 'ambientes-locais/pg-x/base/1/1259', { idadeDias: 10, bytes: 200 });
  // Não são cópias de banco.
  criar(raiz, 'clone/database/migrations/20261021_088.sql', { idadeDias: 200 });
  criar(raiz, 'clone/node_modules/pacote/teste.dump', { idadeDias: 200 });
  criar(raiz, 'clone/.git/objects/x.bak', { idadeDias: 200 });
  criar(raiz, 'fotos/ferias.zip', { idadeDias: 200 });
  criar(raiz, 'notas.md', { idadeDias: 200 });
  return raiz;
}

test('classifica arquivos só pelo nome e tamanho', () => {
  assert.equal(inv.classificarArquivo('qualquer.dump', 1), 'DUMP');
  assert.equal(inv.classificarArquivo('BASE.BACKUP', 1), 'DUMP');
  assert.equal(inv.classificarArquivo('profile.settings.bak', 1), null);
  assert.equal(inv.classificarArquivo('banco-backup.bak', 1), 'DUMP');
  assert.equal(inv.classificarArquivo('grande.bak', 6 * 1024 * 1024), 'DUMP');
  assert.equal(inv.classificarArquivo('backup-9fe5b220.json', 1), 'REGISTRO_DE_BACKUP');
  assert.equal(inv.classificarArquivo('config.json', 1), null);
  assert.equal(inv.classificarArquivo('2026-09-13T07_19Z.dir.tar.gz', 1), 'COMPACTADO');
  assert.equal(inv.classificarArquivo('kidmais-manager-producao-handoff.zip', 1), null);
  assert.equal(inv.classificarArquivo('estado-gate2.sql', 100), null);
  assert.equal(inv.classificarArquivo('estado-gate2.sql', 6 * 1024 * 1024), 'SQL');
  assert.equal(inv.classificarArquivo('dump-local.sql', 10), 'SQL');
  assert.equal(inv.classificarDiretorio(['toc.dat', '3001.dat.gz']), 'EXPORTACAO_EM_PASTA');
  assert.equal(inv.classificarDiretorio(['PG_VERSION', 'base', 'global']), 'CLUSTER_POSTGRES');
  assert.equal(inv.classificarDiretorio(['PG_VERSION']), null);
});

test('lê a data do nome das exportações do Render, inclusive com o dois-pontos convertido pelo Windows', () => {
  assert.equal(inv.dataDoNome('2026-09-21T10_27Z.dir').toISOString(), '2026-09-21T10:27:00.000Z');
  assert.equal(inv.dataDoNome('2026-10-19T07\uF03A57Z.dir.tar.gz').toISOString(), '2026-10-19T07:57:00.000Z');
  assert.equal(inv.dataDoNome('sem-data.dump'), null);
});

test('inventaria por metadados, aplica 90 dias e ignora o que não é cópia', () => {
  const raiz = arvore();
  try {
    const chamadas = [];
    const r = inv.inventariar([raiz], { fsImpl: fsSoMetadados(chamadas), agora: AGORA });
    const porNome = Object.fromEntries(r.itens.map((i) => [path.relative(raiz, i.caminho).split(path.sep).join('/'), i]));
    assert.deepEqual(Object.keys(porNome).sort(), [
      '2026-07-01T10_27Z.dir/kidmais', 'ambientes-locais/pg-x', 'antigo/backup-1.dump',
      'antigo/backup-11111111-2222-3333-4444-555555555555.json', 'recente/export-staging.tar.gz',
    ]);
    assert.equal(porNome['antigo/backup-1.dump'].situacao, 'VENCIDO');
    assert.equal(porNome['antigo/backup-1.dump'].idadeDias, 120);
    assert.equal(porNome['antigo/backup-1.dump'].bytes, 100);
    assert.equal(porNome['recente/export-staging.tar.gz'].situacao, 'NO_PRAZO');
    const exp = porNome['2026-07-01T10_27Z.dir/kidmais'];
    assert.equal(exp.tipo, 'EXPORTACAO_EM_PASTA');
    assert.equal(exp.bytes, 100);
    assert.equal(exp.arquivos, 2);
    assert.equal(exp.situacao, 'VENCIDO', 'a data do nome (julho) prevalece sobre a cópia recente');
    assert.equal(porNome['ambientes-locais/pg-x'].tipo, 'CLUSTER_POSTGRES');
    assert.equal(porNome['ambientes-locais/pg-x'].bytes, 240);
    assert.equal(r.resumo.vencidos, 3);
    assert.ok(chamadas.length > 0);
    const saida = JSON.stringify(r) + inv.formatarTexto(r) + inv.formatarMarkdown(r);
    assert.ok(!saida.includes(CONTEUDO_SECRETO), 'nenhum conteúdo de arquivo aparece na saída');
    assert.equal(fs.readFileSync(path.join(raiz, 'antigo/backup-1.dump'), 'utf8').startsWith(CONTEUDO_SECRETO), true, 'nada foi alterado');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('limite de dias configurável e raiz inexistente registrada como erro, sem exceção', () => {
  const raiz = arvore();
  try {
    const r = inv.inventariar([raiz, path.join(raiz, 'nao-existe')], { fsImpl: fsSoMetadados(), agora: AGORA, limiteDias: 2 });
    assert.equal(r.limiteDias, 2);
    assert.equal(r.itens.find((i) => i.caminho.endsWith('export-staging.tar.gz')).situacao, 'VENCIDO');
    assert.equal(r.erros.length, 1);
    assert.equal(r.erros[0].codigo, 'ENOENT');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('não segue atalhos (symlink/junção) para fora da raiz', (t) => {
  const raiz = arvore();
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'lgpd-fora-'));
  try {
    criar(fora, 'segredo.dump', { idadeDias: 400 });
    try { fs.symlinkSync(fora, path.join(raiz, 'atalho'), 'junction'); }
    catch { t.skip('sem permissão para criar junção neste sistema'); return; }
    const r = inv.inventariar([raiz], { fsImpl: fsSoMetadados(), agora: AGORA });
    assert.ok(!r.itens.some((i) => i.caminho.includes('segredo.dump')));
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); fs.rmSync(fora, { recursive: true, force: true }); }
});

test('main: formatos, código 3 com vencido e argumentos inválidos recusados', () => {
  const raiz = arvore();
  try {
    let saida = '';
    const codigo = inv.main(['--raiz', raiz, '--json', '--agora', AGORA.toISOString(), '--falhar-se-vencido'], (s) => { saida = s; });
    assert.equal(codigo, 3);
    assert.equal(JSON.parse(saida).resumo.vencidos, 3);
    assert.equal(inv.main(['--raiz', raiz, '--markdown', '--agora', AGORA.toISOString()], (s) => { saida = s; }), 0);
    assert.match(saida, /^\| VENCIDO \| 120 \|/m);
    assert.equal(inv.main(['--raiz', path.join(raiz, 'recente'), '--agora', AGORA.toISOString(), '--falhar-se-vencido'], (s) => { saida = s; }), 0);
    assert.match(saida, /vencidos: 0/);
    for (const args of [['--dias', '0'], ['--dias'], ['--agora', 'ontem'], ['--apagar'], ['--profundidade', '-1']]) assert.throws(() => inv.lerArgumentos(args));
    assert.equal(inv.lerArgumentos([]).padrao, true);
    assert.equal(inv.lerArgumentos(['--raiz', 'x']).padrao, false);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('raízes padrão: só pastas existentes, inclusive kidmais-tmp-* na raiz dos discos', () => {
  const existentes = new Set([path.join('C:/Users/Teste', 'kidmais-backups-staging'), path.join('D:/', 'kidmais-tmp-20261019')]);
  const falso = {
    readdirSync: (disco) => (disco === 'D:/' ? ['kidmais-tmp-20261019', 'outra'] : []),
    lstatSync: (p) => { if (existentes.has(p)) return { isDirectory: () => true }; const e = new Error('x'); e.code = 'ENOENT'; throw e; },
  };
  assert.deepEqual(inv.raizesPadrao({ USERPROFILE: 'C:/Users/Teste' }, falso), [...existentes]);
});

test('arquivo gravado durante a varredura (data futura) fica com idade 0, não negativa', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'lgpd-futuro-'));
  try {
    const caminho = criar(raiz, 'novo.dump', { idadeDias: -1 });
    const r = inv.inventariar([raiz], { fsImpl: fsSoMetadados(), agora: AGORA });
    assert.equal(r.itens.length, 1);
    assert.equal(r.itens[0].caminho, caminho);
    assert.equal(r.itens[0].idadeDias, 0);
    assert.equal(r.itens[0].situacao, 'NO_PRAZO');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('markdown escapa barra vertical e tamanho legível', () => {
  const r = { geradoEm: AGORA.toISOString(), limiteDias: 90, itens: [{ situacao: 'NO_PRAZO', idadeDias: 1, modificadoEm: AGORA.toISOString(), dataNoNome: null, bytes: 5704292, tipo: 'COMPACTADO', caminho: 'a|b.tar.gz' }], resumo: { itens: 1, vencidos: 0, bytes: 5704292 } };
  assert.match(inv.formatarMarkdown(r), /`a\\\|b\.tar\.gz`/);
  assert.equal(inv.tamanhoLegivel(5704292), '5,4 MB');
  assert.equal(inv.tamanhoLegivel(10), '10 B');
});
