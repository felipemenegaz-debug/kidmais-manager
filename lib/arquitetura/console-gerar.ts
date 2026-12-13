import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  analisarConsole,
  ARQUIVO_LINHA_DE_BASE_CONSOLE,
  entradasDoDisco,
  linhaDeBaseConsoleDe,
  serializarLinhaDeBaseConsole,
  totaisConsole,
  type LinhaDeBaseConsole,
} from "./console-analise.ts";

/**
 * Gerador da linha de base da catraca do console.* no servidor. Só roda quando chamado de propósito:
 *   node --experimental-strip-types lib/arquitetura/console-gerar.ts            (imprime a linha de base)
 *   node --experimental-strip-types lib/arquitetura/console-gerar.ts --gravar   (grava o JSON)
 *   node --experimental-strip-types lib/arquitetura/console-gerar.ts --totais   (totais, por método e referências)
 * Gravar aceita a contagem atual de cada arquivo: confira o diff do JSON antes de propor (número maior ou arquivo novo
 * = linha de log nova, que precisa de justificativa na PR). As exceções permanentes são copiadas da linha de base
 * gravada sem mudança; entram e saem só por edição manual do JSON. Acesso ao console que não dá para contar faz o
 * gerador falhar, sem gravar. Escreve por process.stdout/stderr, sem console.* (fica fora da própria catraca).
 */

const raiz = join(import.meta.dirname, "..", "..");
const caminhoBase = join(raiz, ARQUIVO_LINHA_DE_BASE_CONSOLE);
const anterior = existsSync(caminhoBase) ? (JSON.parse(readFileSync(caminhoBase, "utf8")) as LinhaDeBaseConsole) : null;
const analise = analisarConsole(entradasDoDisco(raiz));

if (process.argv.includes("--totais")) {
  process.stdout.write(`${JSON.stringify(totaisConsole(analise, anterior?.excecoes ?? []), null, 2)}\n`);
  process.exit(0);
}

let texto: string;
try {
  texto = serializarLinhaDeBaseConsole(linhaDeBaseConsoleDe(analise, anterior));
} catch (erro) {
  process.stderr.write(`${erro instanceof Error ? erro.message : String(erro)}\n`);
  process.exit(1);
}
if (process.argv.includes("--gravar")) {
  writeFileSync(caminhoBase, texto);
  process.stdout.write(`gravado ${ARQUIVO_LINHA_DE_BASE_CONSOLE}\n`);
} else {
  process.stdout.write(texto);
}
