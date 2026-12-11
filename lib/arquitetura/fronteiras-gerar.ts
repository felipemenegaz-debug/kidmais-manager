import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { analisarProjeto, ARQUIVO_LINHA_DE_BASE, linhaDeBaseDe, repositorioDoDisco, serializarLinhaDeBase } from "./fronteiras-analise.ts";

/**
 * Gerador da linha de base da catraca de imports. Só roda quando chamado de propósito:
 *   node --experimental-strip-types lib/arquitetura/fronteiras-gerar.ts            (imprime)
 *   node --experimental-strip-types lib/arquitetura/fronteiras-gerar.ts --gravar   (grava o JSON)
 * Gravar aceita o estado atual inteiro: confira o diff do JSON antes de propor (entrada nova = dependência nova).
 */

const raiz = join(import.meta.dirname, "..", "..");
const texto = serializarLinhaDeBase(linhaDeBaseDe(analisarProjeto(repositorioDoDisco(raiz))));
if (process.argv.includes("--gravar")) {
  writeFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE), texto);
  console.log(`gravado ${ARQUIVO_LINHA_DE_BASE}`);
} else {
  process.stdout.write(texto);
}
