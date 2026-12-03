import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('histórico inclui revisão publicada que altera só um módulo e lê o agregador antigo', async (t) => {
  const agregador = 'lib/cadastro/documentos-legais.ts';
  const termos = 'lib/cadastro/documentos-legais-termos.ts';
  const caminhos = [agregador, termos, ...['comum', 'privacidade', 'dpa'].map(sufixo => `lib/cadastro/documentos-legais-${sufixo}.ts`)];
  const versao = (numero) => `export const TERMOS = { documento: 'TERMOS_USO', versao: '${numero}' };`;
  const funcoes = `export const textoCanonico = (d) => d.versao;
export const hashDocumento = (d) => d.versao;
export const DOCUMENTOS = { TERMOS };`;
  const commits = [
    { id: '22222222', alterados: [termos], arquivos: { [agregador]: `import { TERMOS } from './documentos-legais-termos.ts';\n${funcoes}`, [termos]: versao('nova') } },
    { id: '11111111', alterados: [agregador], arquivos: { [agregador]: `${versao('antiga')}\n${funcoes}` } },
  ];
  const git = t.mock.method(childProcess, 'execFileSync', (cmd, [operacao, ...args]) => {
    assert.equal(cmd, 'git');
    if (operacao === 'log') {
      const selecionados = args.slice(args.indexOf('--') + 1);
      assert.deepEqual([...selecionados].sort(), caminhos.sort());
      return commits.filter(c => c.alterados.some(p => selecionados.includes(p))).map(c => c.id).join('\n');
    }
    if (operacao === 'ls-tree') return Object.keys(commits.find(c => c.id === args[1]).arquivos).join('\n');
    assert.equal(operacao, 'show');
    const [id, arquivo] = args[0].split(':');
    return commits.find(c => c.id === id).arquivos[arquivo];
  });
  syncBuiltinESMExports();
  const cwd = process.cwd();
  const pasta = mkdtempSync(join(tmpdir(), 'gerador-textos-legais-'));
  try {
    mkdirSync(join(pasta, 'lib', 'cadastro'), { recursive: true });
    process.chdir(pasta);
    await import('./gerar-documentos-legais-historico.mjs');
    const saida = readFileSync('lib/cadastro/documentos-legais-historico-termos.ts', 'utf8');
    assert.match(saida, /"versao": "antiga"[^}]+"commit": "11111111"/);
    assert.match(saida, /"versao": "nova"[^}]+"commit": "22222222"/);
  } finally {
    git.mock.restore();
    syncBuiltinESMExports();
    process.chdir(cwd);
    rmSync(pasta, { recursive: true, force: true });
  }
});
