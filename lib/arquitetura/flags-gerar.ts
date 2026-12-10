import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS } from "../config/flags.ts";
import { repositorioDoDisco } from "./fronteiras-analise.ts";
import { analisarAmbiente, ARQUIVO_LINHA_DE_BASE_FLAGS, linhaDeBaseFlagsDe, serializarLinhaDeBaseFlags } from "./flags-analise.ts";

/**
 * Gerador da linha de base da catraca de variáveis de ambiente. Só roda quando chamado de propósito:
 *   node --experimental-strip-types lib/arquitetura/flags-gerar.ts            (imprime)
 *   node --experimental-strip-types lib/arquitetura/flags-gerar.ts --gravar   (grava o JSON)
 * Gravar aceita o estado atual inteiro: confira o diff do JSON antes de propor (entrada nova = variável ou arquivo novo).
 * As flags (lib/config/flags.ts) não entram em "variaveis".
 */

const raiz = join(import.meta.dirname, "..", "..");
const texto = serializarLinhaDeBaseFlags(linhaDeBaseFlagsDe(analisarAmbiente(repositorioDoDisco(raiz)), FLAGS));
if (process.argv.includes("--gravar")) {
  writeFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_FLAGS), texto);
  console.log(`gravado ${ARQUIVO_LINHA_DE_BASE_FLAGS}`);
} else {
  process.stdout.write(texto);
}
