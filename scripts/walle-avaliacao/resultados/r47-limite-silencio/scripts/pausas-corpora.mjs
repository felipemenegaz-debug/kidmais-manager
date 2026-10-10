// Conta, nos corpora de avaliação, as mensagens que o reconhecimento determinístico trata como PAUSA (opt-out ambíguo):
// são as que a correção passa a capturar na recepção (antes iam ao Wall-e/modelo, à fase B ou ao limite).
// Uso: node --experimental-strip-types pausas-corpora.mjs <raiz-da-worktree> <arquivo-de-saída>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const raiz = process.argv[2], saida = process.argv[3];
const { pausaPedidaNaRecepcao } = await import(pathToFileURL(path.join(raiz, 'lib', 'whatsapp', 'atendimento', 'core.ts')).href);
const dir = path.join(raiz, 'scripts', 'walle-avaliacao');
const linhas = [];
let total = 0, pausas = 0;
for (const arq of readdirSync(dir).filter((f) => /^corpus-.*\.json$/.test(f)).sort()) {
  const itens = JSON.parse(readFileSync(path.join(dir, arq), 'utf8')).itens ?? [];
  for (const i of itens) {
    total++;
    if (pausaPedidaNaRecepcao(i.texto)) { pausas++; linhas.push(`${arq} ${i.id}: ${JSON.stringify(i.texto).slice(0, 160)}`); }
  }
}
linhas.unshift(`mensagens nos corpora: ${total}; reconhecidas como pausa pelas regras: ${pausas}`);
writeFileSync(saida, linhas.join('\n') + '\n');
console.log(linhas[0]);
