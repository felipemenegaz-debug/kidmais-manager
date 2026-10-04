// Hooks de resolução para rodar o código real do módulo fora do Next (só na demonstração local).
// '@/x' -> <raiz>/x; especificador relativo ou '@/' sem extensão -> tenta .ts, .tsx e /index.ts.
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const raiz = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const candidatos = (base) => [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')];
const arquivo = (p) => existsSync(p) && statSync(p).isFile();

export async function resolve(especificador, contexto, proximo) {
  let base = null;
  if (especificador.startsWith('@/')) base = path.join(raiz, especificador.slice(2));
  else if ((especificador.startsWith('./') || especificador.startsWith('../')) && contexto.parentURL?.startsWith('file:')) {
    base = path.resolve(path.dirname(fileURLToPath(contexto.parentURL)), especificador);
  }
  if (base) {
    const achado = candidatos(base).find(arquivo);
    if (achado) return { url: pathToFileURL(achado).href, shortCircuit: true };
  }
  return proximo(especificador, contexto);
}
