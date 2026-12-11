import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS } from "../config/flags.ts";
import { repositorioDoDisco } from "./fronteiras-analise.ts";
import { analisarAmbiente, ARQUIVO_LINHA_DE_BASE_FLAGS, linhaDeBaseFlagsDe, serializarLinhaDeBaseFlags, type LinhaDeBaseFlags } from "./flags-analise.ts";

/**
 * Gerador da linha de base da catraca de variáveis de ambiente. Só roda quando chamado de propósito:
 *   node --experimental-strip-types lib/arquitetura/flags-gerar.ts            (imprime)
 *   node --experimental-strip-types lib/arquitetura/flags-gerar.ts --gravar   (grava o JSON)
 * Gravar aceita o estado atual, menos uma coisa: "flagsLidasDireto" da linha de base gravada é o teto (regra 8). Flag do
 * registro lida direto fora dela faz o gerador falhar, sem gravar; migre a leitura para lib/config/ler.ts.
 * Confira o diff do JSON antes de propor (entrada nova = variável ou arquivo novo).
 * As flags (lib/config/flags.ts) não entram em "variaveis".
 */

const raiz = join(import.meta.dirname, "..", "..");
const caminhoBase = join(raiz, ARQUIVO_LINHA_DE_BASE_FLAGS);
const anterior = existsSync(caminhoBase) ? (JSON.parse(readFileSync(caminhoBase, "utf8")) as LinhaDeBaseFlags) : null;
let texto: string;
try {
  texto = serializarLinhaDeBaseFlags(linhaDeBaseFlagsDe(analisarAmbiente(repositorioDoDisco(raiz)), FLAGS, anterior));
} catch (erro) {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
}
if (process.argv.includes("--gravar")) {
  writeFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_FLAGS), texto);
  console.log(`gravado ${ARQUIVO_LINHA_DE_BASE_FLAGS}`);
} else {
  process.stdout.write(texto);
}
