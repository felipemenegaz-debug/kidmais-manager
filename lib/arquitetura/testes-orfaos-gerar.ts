import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARQUIVO_LINHA_DE_BASE_ORFAOS, entradaDoDisco, inventariar, linhaDeBaseOrfaosDe, serializarLinhaDeBaseOrfaos, type LinhaDeBaseOrfaos } from "./testes-orfaos-analise.ts";

/**
 * Gerador da linha de base da catraca de testes órfãos. Só roda quando chamado de propósito:
 *   node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts              (imprime a linha de base)
 *   node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts --gravar     (grava o JSON)
 *   node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts --inventario (cada teste e quem o executa)
 * A lista gravada é o teto: regenerar só tira exceções (teste que passou a rodar ou arquivo que sumiu) e preserva
 * classe e motivo. Órfão novo faz o gerador falhar sem gravar: ligue o teste num comando.
 */

const raiz = join(import.meta.dirname, "..", "..");
const caminhoBase = join(raiz, ARQUIVO_LINHA_DE_BASE_ORFAOS);
const anterior = existsSync(caminhoBase) ? (JSON.parse(readFileSync(caminhoBase, "utf8")) as LinhaDeBaseOrfaos) : null;
const inventario = inventariar(entradaDoDisco(raiz));

if (process.argv.includes("--inventario")) {
  const contagem = new Map<string, number>();
  for (const origens of inventario.origens.values()) for (const o of origens) contagem.set(o, (contagem.get(o) ?? 0) + 1);
  console.log(`arquivos de teste: ${inventario.origens.size}; órfãos: ${inventario.orfaos.length}; só package.json: ${inventario.soPackageJson.length}`);
  for (const [o, n] of [...contagem].sort()) console.log(`  ${o}: ${n}`);
  for (const [arquivo, origens] of inventario.origens) console.log(`${arquivo}\t${origens.join(", ") || "ÓRFÃO"}`);
  process.exit(0);
}

let texto: string;
try {
  texto = serializarLinhaDeBaseOrfaos(linhaDeBaseOrfaosDe(inventario, anterior));
} catch (erro) {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
}
if (process.argv.includes("--gravar")) {
  writeFileSync(caminhoBase, texto);
  console.log(`gravado ${ARQUIVO_LINHA_DE_BASE_ORFAOS}`);
} else {
  process.stdout.write(texto);
}
