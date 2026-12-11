import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARQUIVO_LINHA_DE_BASE_ORFAOS,
  comandosDoWorkflow,
  compararOrfaos,
  entradaDoDisco,
  inventariar,
  linhaDeBaseOrfaosDe,
  serializarLinhaDeBaseOrfaos,
  testesDoComando,
  type EntradaInventario,
  type LinhaDeBaseOrfaos,
} from "./testes-orfaos-analise.ts";

/**
 * Catraca de testes órfãos (fatia 7c, 11/12/2026). Proteção contra teste escrito e nunca executado, não prova de que o
 * teste roda verde: só que algum comando real o chama.
 *
 * Regras:
 * 1. Todo arquivo de teste do repositório (`*.test.{ts,tsx,mts,cts,js,mjs,cjs}`) é executado por um comando (passo `run:`
 *    de .github/workflows, `npm run` expandido, check:v1:static, check:v1:postgres ou script do package.json) ou está
 *    nas exceções de testes-orfaos-linha-de-base.json com classe (B, C, D, E) e motivo.
 * 2. Exceção que já é executada, ou cujo arquivo sumiu, reprova pedindo a remoção: a lista só diminui (o gerador
 *    testes-orfaos-gerar.ts --gravar recusa entrada nova).
 * 3. Comando que cita arquivo de teste inexistente reprova.
 * O que conta como "executado" e os limites estão no cabeçalho de testes-orfaos-analise.ts.
 */

const raiz = join(import.meta.dirname, "..", "..");
const entrada = entradaDoDisco(raiz);
const inventario = inventariar(entrada);
const textoBase = readFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_ORFAOS), "utf8").replaceAll("\r\n", "\n");
const base = JSON.parse(textoBase) as LinhaDeBaseOrfaos;
const comparacao = compararOrfaos(inventario, base);

const vazia = (lista: string[], titulo: string) => assert.equal(lista.length, 0, `${titulo}:\n- ${lista.join("\n- ")}`);

test("inventário real: arquivos de teste, executores e workflows lidos", (t) => {
  const porClasse = new Map<string, number>();
  for (const ex of Object.values(base.excecoes)) porClasse.set(ex.classe, (porClasse.get(ex.classe) ?? 0) + 1);
  t.diagnostic(`${inventario.origens.size} arquivos de teste; ${inventario.orfaos.length} sem comando; exceções por classe: ${[...porClasse].sort().map(([k, n]) => `${k} ${n}`).join(", ")}`);
  t.diagnostic(`rodam só por script do package.json fora dos workflows: ${inventario.soPackageJson.join(", ") || "nenhum"}`);
  assert.ok(inventario.origens.size >= 1000, `só ${inventario.origens.size} arquivos de teste; a varredura quebrou?`);
  assert.ok(entrada.checkEstatico.length >= 700, `só ${entrada.checkEstatico.length} testes no check:v1:static; a seleção mudou?`);
  assert.ok(entrada.postgres.length >= 200, `só ${entrada.postgres.length} testes PostgreSQL; a seleção mudou?`);
  assert.ok(entrada.checkEstatico.includes("scripts/staging-smoke/smoke.test.mjs"), "a etapa do harness de staging sumiu do check");
  assert.ok(Object.keys(entrada.workflows).includes(".github/workflows/ci.yml"), "ci.yml não lido");
});

test("linha de base: formato estável (gerador)", () => {
  assert.equal(textoBase, serializarLinhaDeBaseOrfaos(base), `${ARQUIVO_LINHA_DE_BASE_ORFAOS} fora do formato do gerador; rode testes-orfaos-gerar.ts --gravar`);
  vazia(comparacao.malFormadas, "exceções mal formadas");
});

test("regra 1: todo teste é executado por um comando ou está nas exceções", () => {
  vazia(comparacao.novos, "testes órfãos novos");
});

test("regra 2: exceção que já roda ou que sumiu sai da lista (só diminui)", () => {
  vazia(comparacao.jaExecutados, "exceções que já são executadas");
  vazia(comparacao.inexistentes, "exceções de arquivo inexistente");
});

test("regra 3: comando não cita teste inexistente", () => {
  vazia(comparacao.citadosInexistentes, "testes citados que não existem");
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes sintéticos
// ---------------------------------------------------------------------------------------------------------------------

const YAML = [
  "jobs:",
  "  ci:",
  "    steps:",
  "      - name: Testes de scripts/nome-no-titulo.test.cjs",
  "        run: node --test scripts/a.test.cjs",
  "      # comentário cita scripts/comentado.test.cjs",
  "      - name: Bloco",
  "        run: >-",
  "          node --test",
  "          scripts/b.test.cjs",
  "          ./scripts/c.test.mjs # cita scripts/d.test.cjs no comentário",
  "      - run: |",
  "          set -o pipefail",
  "          npm run check:x 2>&1 | tee log",
  "      - name: depois",
  "        run: 'npm run check:estatico'",
].join("\n");

const entradaSintetica = (extra: Partial<EntradaInventario> = {}): EntradaInventario => ({
  arquivosDeTeste: ["lib/a/um.test.ts", "lib/a/um.postgres.test.ts", "scripts/a.test.cjs", "scripts/b.test.cjs", "scripts/c.test.mjs", "scripts/x.test.cjs", "scripts/manual.test.cjs", "scripts/orfao.test.cjs"],
  workflows: { ".github/workflows/ci.yml": YAML },
  packageJson: JSON.stringify({ scripts: { "check:x": "npm run check:y", "check:y": "node --test scripts/x.test.cjs && node scripts/regressao-v1-postgres.cjs", "check:estatico": "node scripts/regressao-v1-estatica.cjs", "manual": "node --test scripts/manual.test.cjs" } }),
  checkEstatico: ["lib/a/um.test.ts"],
  postgres: ["lib/a/um.postgres.test.ts"],
  ...extra,
});

test("autoteste: só o comando do run conta (título e comentários não), blocos > e | e aspas", () => {
  const comandos = comandosDoWorkflow(YAML);
  assert.equal(comandos.length, 4);
  const testes = comandos.flatMap((c) => testesDoComando(c, {}, {}).testes).sort();
  assert.deepEqual(testes, ["scripts/a.test.cjs", "scripts/b.test.cjs", "scripts/c.test.mjs"]);
});

test("autoteste: npm run expandido em cadeia, executores e script só do package.json", () => {
  const inv = inventariar(entradaSintetica());
  assert.deepEqual(inv.orfaos, ["scripts/orfao.test.cjs"]);
  assert.deepEqual(inv.origens.get("scripts/x.test.cjs"), ["ci.yml"]);
  assert.deepEqual(inv.origens.get("lib/a/um.postgres.test.ts"), ["ci.yml"]);
  assert.deepEqual(inv.origens.get("lib/a/um.test.ts"), ["ci.yml"]);
  assert.deepEqual(inv.origens.get("scripts/manual.test.cjs"), ["package.json:manual"]);
  assert.deepEqual(inv.soPackageJson, ["scripts/manual.test.cjs"]);
  assert.deepEqual(inv.citadosInexistentes, []);
});

const baseSintetica: LinhaDeBaseOrfaos = { leiaMe: "x", excecoes: { "scripts/orfao.test.cjs": { classe: "E", motivo: "precisa de navegador real" } } };

test("autoteste (mutação): órfão novo reprova; exceção certa passa", () => {
  assert.deepEqual(compararOrfaos(inventariar(entradaSintetica()), baseSintetica), { novos: [], jaExecutados: [], inexistentes: [], malFormadas: [], citadosInexistentes: [] });
  const comNovo = entradaSintetica({ arquivosDeTeste: [...entradaSintetica().arquivosDeTeste, "lib/b/esquecido.test.tsx"] });
  const c = compararOrfaos(inventariar(comNovo), baseSintetica);
  assert.equal(c.novos.length, 1);
  assert.match(c.novos[0], /^lib\/b\/esquecido\.test\.tsx: nenhum comando executa/);
});

test("autoteste (mutação): tirar exceção sem ligar o teste reprova; exceção que já roda ou sumiu reprova", () => {
  assert.equal(compararOrfaos(inventariar(entradaSintetica()), { leiaMe: "x", excecoes: {} }).novos.length, 1);
  const sobrando: LinhaDeBaseOrfaos = { leiaMe: "x", excecoes: { ...baseSintetica.excecoes, "scripts/a.test.cjs": { classe: "C", motivo: "aplicador já executado" }, "scripts/sumiu.test.cjs": { classe: "D", motivo: "exige PostgreSQL real" } } };
  const c = compararOrfaos(inventariar(entradaSintetica()), sobrando);
  assert.equal(c.jaExecutados.length, 1);
  assert.match(c.jaExecutados[0], /^scripts\/a\.test\.cjs: .*já é executado por ci\.yml/);
  assert.equal(c.inexistentes.length, 1);
});

test("autoteste: exceção sem classe válida ou sem motivo reprova; comando com teste inexistente reprova", () => {
  const ruim = { leiaMe: "x", excecoes: { "scripts/orfao.test.cjs": { classe: "Z", motivo: "PREENCHER" } } } as unknown as LinhaDeBaseOrfaos;
  assert.equal(compararOrfaos(inventariar(entradaSintetica()), ruim).malFormadas.length, 1);
  const semArquivo = entradaSintetica({ arquivosDeTeste: entradaSintetica().arquivosDeTeste.filter((a) => a !== "scripts/b.test.cjs") });
  assert.deepEqual(compararOrfaos(inventariar(semArquivo), baseSintetica).citadosInexistentes, ["scripts/b.test.cjs: citado por um comando, mas o arquivo não existe."]);
});

test("autoteste: gerador só diminui (recusa órfão fora do teto, tira o que passou a rodar, preserva motivo)", () => {
  const inv = inventariar(entradaSintetica());
  assert.throws(() => linhaDeBaseOrfaosDe(inv, { leiaMe: "x", excecoes: {} }), /só diminui[\s\S]*scripts\/orfao\.test\.cjs/);
  const gerada = linhaDeBaseOrfaosDe(inv, { leiaMe: "x", excecoes: { ...baseSintetica.excecoes, "scripts/a.test.cjs": { classe: "C", motivo: "aplicador já executado" } } });
  assert.deepEqual(gerada.excecoes, baseSintetica.excecoes);
  assert.deepEqual(linhaDeBaseOrfaosDe(inv, null).excecoes, { "scripts/orfao.test.cjs": { classe: "E", motivo: "PREENCHER" } });
});
