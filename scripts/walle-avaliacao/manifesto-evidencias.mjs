// Manifesto da branch de evidências do Wall-e (só leitura do Git; escreve apenas o arquivo do manifesto ao gerar).
//   node manifesto-evidencias.mjs gerar <raiz-da-worktree-de-evidências>
//   node manifesto-evidencias.mjs conferir <raiz-da-worktree-de-evidências> [pasta-de-origem ...]
// O manifesto lista, para cada arquivo versionado em scripts/walle-avaliacao/resultados (no commit HEAD), o sha256 do
// conteúdo gravado no Git (blob, não a cópia de trabalho, que pode ter CRLF) e o id do blob. SEM AUTORREFERÊNCIA: o
// próprio manifesto não entra na lista, e o cabeçalho cita só o commit que o manifesto descreve (o anterior a ele), nunca
// o commit que o contém.
// Conferir: (1) o manifesto não se lista; (2) os arquivos versionados em resultados (menos o manifesto) são exatamente os
// listados; (3) cada sha256 e id de blob confere; (4) cada arquivo das pastas de origem está listado com o mesmo sha256.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PASTA = 'scripts/walle-avaliacao/resultados';
const MANIFESTO = `${PASTA}/MANIFESTO-EVIDENCIAS.txt`;
const [modo, raiz, ...origens] = process.argv.slice(2);
if (!['gerar', 'conferir'].includes(modo) || !raiz) { console.error('uso: gerar|conferir <raiz> [origens...]'); process.exit(2); }
const git = (args, input) => execFileSync('git', ['-C', raiz, ...args], { input, maxBuffer: 1 << 30 });
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** Arquivos versionados em resultados no HEAD: [{ caminho, blob }], sem o manifesto. */
function arvore() {
  return git(['ls-tree', '-r', '-z', 'HEAD', '--', PASTA]).toString('utf8').split('\0').filter(Boolean)
    .map((l) => { const [meta, caminho] = l.split('\t'); const [, tipo, blob] = meta.split(' '); return { tipo, blob, caminho }; })
    .filter((x) => x.tipo === 'blob' && x.caminho !== MANIFESTO)
    .sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));
}
/** Conteúdo dos blobs em lote (cat-file --batch). */
function conteudos(blobs) {
  const saida = git(['cat-file', '--batch'], blobs.join('\n') + '\n');
  const r = new Map(); let i = 0;
  while (i < saida.length) {
    const fim = saida.indexOf(0x0a, i); const cab = saida.subarray(i, fim).toString('utf8').split(' ');
    const tam = Number(cab[2]); r.set(cab[0], saida.subarray(fim + 1, fim + 1 + tam)); i = fim + 1 + tam + 1;
  }
  return r;
}

if (modo === 'gerar') {
  const itens = arvore();
  const blobs = conteudos(itens.map((x) => x.blob));
  const commit = git(['rev-parse', 'HEAD']).toString().trim();
  const linhas = [
    '# Manifesto das evidências do Wall-e — sha256 do conteúdo gravado no Git (blob), id do blob e caminho.',
    `# Descreve os arquivos de ${PASTA} no commit ${commit}. Não lista a si mesmo.`,
    `# Arquivos: ${itens.length}`,
    ...itens.map((x) => `${sha256(blobs.get(x.blob))}  ${x.blob}  ${x.caminho}`),
  ];
  fs.writeFileSync(path.join(raiz, MANIFESTO), linhas.join('\n') + '\n');
  console.log(`manifesto gerado: ${itens.length} arquivos (commit descrito ${commit.slice(0, 7)})`);
} else {
  const texto = git(['cat-file', 'blob', `HEAD:${MANIFESTO}`]).toString('utf8');
  const entradas = texto.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const [hash, blob, ...c] = l.split('  '); return { hash, blob, caminho: c.join('  ') }; });
  const problemas = [];
  if (entradas.some((e) => e.caminho === MANIFESTO)) problemas.push('o manifesto lista a si mesmo');
  const declarado = Number(/# Arquivos: (\d+)/.exec(texto)?.[1]);
  if (declarado !== entradas.length) problemas.push(`cabeçalho diz ${declarado}, há ${entradas.length} linhas`);
  const itens = arvore();
  const porCaminho = new Map(entradas.map((e) => [e.caminho, e]));
  const naArvore = new Set(itens.map((x) => x.caminho));
  for (const x of itens) if (!porCaminho.has(x.caminho)) problemas.push(`versionado e fora do manifesto: ${x.caminho}`);
  for (const e of entradas) if (!naArvore.has(e.caminho)) problemas.push(`no manifesto e não versionado: ${e.caminho}`);
  const blobs = conteudos(itens.map((x) => x.blob));
  for (const x of itens) { const e = porCaminho.get(x.caminho); if (e && (e.blob !== x.blob || e.hash !== sha256(blobs.get(x.blob)))) problemas.push(`conteúdo difere: ${x.caminho}`); }
  const porNome = new Map(entradas.filter((e) => e.caminho.startsWith(`${PASTA}/v4/`)).map((e) => [path.posix.basename(e.caminho), e]));
  let cobertos = 0;
  for (const d of origens) for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n); if (!fs.statSync(p).isFile()) continue;
    const e = porNome.get(n);
    if (!e) problemas.push(`origem sem cobertura: ${p}`); else if (e.hash !== sha256(fs.readFileSync(p))) problemas.push(`origem difere do manifesto: ${p}`); else cobertos++;
  }
  console.log(`manifesto: ${entradas.length} arquivos; versionados (sem o manifesto): ${itens.length}; origens cobertas: ${cobertos}`);
  if (problemas.length) { console.log(problemas.join('\n')); process.exit(1); }
  console.log('conferido: sem autorreferência, conjunto e conteúdo iguais ao Git, todas as origens cobertas');
}
