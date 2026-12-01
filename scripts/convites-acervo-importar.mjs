// Importação offline da seleção baixada das fontes oficiais; não busca recursos em runtime.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const entrada = '.local-convites-qa/acervo-originais';
const destino = 'lib/convites/acervo';
await mkdir(destino, { recursive: true });
const elementos = {}, registro = [];
for (const nome of ['leaf', 'star', 'balloon']) {
  const bytes = await readFile(`${entrada}/${nome}.svg`);
  const svg = bytes.toString('utf8');
  if (bytes.length > 10000 || /<(?:script|foreignObject|image|use|style)\b|\bon\w+\s*=|(?:href|url)\s*[=(]/i.test(svg)) throw new Error(`SVG recusado: ${nome}`);
  const caminhos = [...svg.matchAll(/<path\s+d="([^"]+)"\s*\/>/g)].map(m => m[1]);
  if (!caminhos.length || caminhos.some(d => !/^[a-zA-Z0-9.,\s+-]+$/.test(d))) throw new Error(`Caminho inválido: ${nome}`);
  elementos[nome] = caminhos;
  await copyFile(`${entrada}/${nome}.svg`, `${destino}/${nome}.svg`);
  registro.push({ id: nome, fonte: `https://github.com/tabler/tabler-icons/blob/main/icons/outline/${nome}.svg`, download: `https://raw.githubusercontent.com/tabler/tabler-icons/main/icons/outline/${nome}.svg`, licenca: 'MIT', autor: 'Paweł Kuna / Tabler Icons', sha256: createHash('sha256').update(bytes).digest('hex'), uso: 'Elemento de composição; não exibido como opção individual' });
}
await copyFile(`${entrada}/TABLER-LICENSE.txt`, `${destino}/LICENSE-Tabler.txt`);
await writeFile(`${destino}/fontes.json`, JSON.stringify({ importadoEm: '2026-10-11', elementos: registro }, null, 2));
await writeFile(`${destino}/elementos.ts`, `// Gerado por scripts/convites-acervo-importar.mjs. Caminhos validados; licença MIT em LICENSE-Tabler.txt.\nexport const elementosAcervo = ${JSON.stringify(elementos, null, 2)} as const;\n`);
console.log('3 elementos validados e registrados.');
