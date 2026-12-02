// Gera lib/cadastro/documentos-legais-historico.ts (e as partes -dpa, -privacidade e -termos): catálogo das versões PUBLICADAS (commits ancestrais da base staging)
// dos documentos legais, com o texto canônico e o hash de cada versão calculados pelo módulo da própria época
// (revisão 00cecac, P2-B2). Só lê o Git e escreve o arquivo; não conecta a nada.
//   node --experimental-strip-types scripts/gerar-documentos-legais-historico.mjs [base]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ARQ = 'lib/cadastro/documentos-legais.ts';
const CAMINHOS = [ARQ, ...['comum', 'termos', 'privacidade', 'dpa'].map((sufixo) => `lib/cadastro/documentos-legais-${sufixo}.ts`)];
const BASE = process.argv[2] ?? '326895e';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const commits = git('log', '--format=%H', BASE, '--', ...CAMINHOS).trim().split('\n').filter(Boolean);
const dir = mkdtempSync(join(tmpdir(), 'hist-docs-'));
const vistos = new Map();
let n = 0;
try {
  for (const c of commits) {
    // Desde 01/12/2026 os textos ficam em módulos irmãos (documentos-legais-comum/-dpa/-termos/-privacidade.ts, para caber
    // nos blocos do B-14): grava o módulo e os irmãos daquele commit numa pasta própria (o catálogo -historico fica fora).
    const sub = join(dir, `d${n++}`);
    mkdirSync(sub);
    const irmaos = git('ls-tree', '--name-only', c, 'lib/cadastro/').split('\n')
      .filter((p) => /^lib\/cadastro\/documentos-legais(?:-[a-z]+)?\.ts$/.test(p) && !p.includes('-historico'));
    for (const p of irmaos) writeFileSync(join(sub, p.slice('lib/cadastro/'.length)), git('show', `${c}:${p}`));
    const f = join(sub, 'documentos-legais.ts');
    const m = await import(pathToFileURL(f).href);
    for (const d of Object.values(m.DOCUMENTOS ?? {})) {
      const conteudo = m.textoCanonico(d), hash = m.hashDocumento(d), chave = `${d.documento}|${d.versao}`;
      const antes = vistos.get(chave);
      if (antes && antes.hash !== hash) throw new Error(`versão publicada com dois textos: ${chave} (${antes.commit} e ${c.slice(0, 8)})`);
      if (!antes) vistos.set(chave, { documento: d.documento, versao: d.versao, hash, commit: c.slice(0, 8), conteudo });
    }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
const lista = [...vistos.values()].sort((a, b) => (a.documento + a.versao).localeCompare(b.documento + b.versao));
const cab = `/**
 * Catálogo das versões PUBLICADAS dos documentos legais anteriores às vigentes (grupo B, revisão 00cecac, P2-B2): texto
 * canônico e SHA-256 de cada versão, reconstruídos do histórico do Git da base staging ${BASE} com o módulo de cada
 * commit (gerado; não editar à mão). Permite recuperar o texto exato de aceites antigos, conferido pelo hash. Versões
 * locais nunca publicadas ficam fora. Versão sem texto aqui nem no banco é lacuna explícita (404), nunca trocada.
 */
export type VersaoPublicada = { documento: 'TERMOS_USO' | 'PRIVACIDADE' | 'DPA'; versao: string; hash: string; commit: string; conteudo: string };
`;
// Um arquivo por documento (18/11/2026): o arquivo único passou de 32 KB comprimido e não cabia numa parte do B-14.
const PARTES = [['DPA', 'dpa', 'VERSOES_DPA'], ['PRIVACIDADE', 'privacidade', 'VERSOES_PRIVACIDADE'], ['TERMOS_USO', 'termos', 'VERSOES_TERMOS_USO']];
for (const [doc, suf, nome] of PARTES) {
  writeFileSync(`lib/cadastro/documentos-legais-historico-${suf}.ts`,
    `// Versões PUBLICADAS de ${doc} (parte de documentos-legais-historico.ts, separada por documento para caber nos blocos do B-14).\n` +
    "import type { VersaoPublicada } from './documentos-legais-historico.ts';\n" +
    `export const ${nome}: readonly VersaoPublicada[] = ` + JSON.stringify(lista.filter((v) => v.documento === doc), null, 1) + ';\n');
}
writeFileSync('lib/cadastro/documentos-legais-historico.ts', cab.replace(/^export type/m, PARTES.map(([, suf, nome]) => `import { ${nome} } from './documentos-legais-historico-${suf}.ts';`).join('\n') + '\n\nexport type')
  + 'export const VERSOES_PUBLICADAS: readonly VersaoPublicada[] = [...VERSOES_DPA, ...VERSOES_PRIVACIDADE, ...VERSOES_TERMOS_USO];\n');
console.error(`commits ${commits.length}; versões ${lista.length}`);
