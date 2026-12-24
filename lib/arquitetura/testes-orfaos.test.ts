import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ARQUIVO_LINHA_DE_BASE_ORFAOS,
  arquivosDeTesteRastreados,
  comandosDoWorkflow,
  compararOrfaos,
  entradaDoDisco,
  inventariar,
  linhaDeBaseOrfaosDe,
  serializarLinhaDeBaseOrfaos,
  temRepositorioGit,
  testesDoCheckEstatico,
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
 *    nas exceções de testes-orfaos-linha-de-base.json com classe (B, C, D, E, F) e motivo.
 * 2. Exceção que já é executada, ou cujo arquivo sumiu, reprova pedindo a remoção: a lista só diminui (o gerador
 *    testes-orfaos-gerar.ts --gravar recusa entrada nova).
 * 3. Comando que cita arquivo de teste inexistente reprova.
 * O que conta como "executado" e os limites estão no cabeçalho de testes-orfaos-analise.ts.
 */

const raiz = join(import.meta.dirname, "..", "..");
// Sem .git (build do Render), a árvore real não é lida: a mesma revisão passou pela catraca no GitHub. Os autotestes rodam.
const comGit = temRepositorioGit(raiz);
const real = comGit ? { skip: false } : { skip: "sem metadados do git (build do Render): a catraca da árvore real roda no GitHub" };
const entrada = comGit ? entradaDoDisco(raiz) : (null as unknown as EntradaInventario);
const inventario = comGit ? inventariar(entrada) : (null as unknown as ReturnType<typeof inventariar>);
const textoBase = readFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_ORFAOS), "utf8").replaceAll("\r\n", "\n");
const base = JSON.parse(textoBase) as LinhaDeBaseOrfaos;
const comparacao = comGit ? compararOrfaos(inventario, base) : (null as unknown as ReturnType<typeof compararOrfaos>);

const vazia = (lista: string[], titulo: string) => assert.equal(lista.length, 0, `${titulo}:\n- ${lista.join("\n- ")}`);

test("inventário real: arquivos de teste, executores e workflows lidos", real, (t) => {
  const porClasse = new Map<string, number>();
  for (const ex of Object.values(base.excecoes)) porClasse.set(ex.classe, (porClasse.get(ex.classe) ?? 0) + 1);
  t.diagnostic(`${inventario.origens.size} arquivos de teste; ${inventario.orfaos.length} sem comando; exceções por classe: ${[...porClasse].sort().map(([k, n]) => `${k} ${n}`).join(", ")}`);
  t.diagnostic(`rodam só por script do package.json fora dos workflows: ${inventario.soPackageJson.join(", ") || "nenhum"}`);
  assert.ok(inventario.origens.size >= 1000, `só ${inventario.origens.size} arquivos de teste; a varredura quebrou?`);
  const doCheck = testesDoCheckEstatico(entrada.etapasDoCheckEstatico);
  assert.ok(doCheck.length >= 700, `só ${doCheck.length} testes no check:v1:static; a seleção mudou?`);
  assert.ok(entrada.postgres.length >= 200, `só ${entrada.postgres.length} testes PostgreSQL; a seleção mudou?`);
  assert.ok(doCheck.includes("scripts/staging-smoke/smoke.test.mjs"), "a etapa do harness de staging sumiu do check");
  assert.ok(inventario.origens.has("lib/arquitetura/testes-orfaos.test.ts"), "a lista do git não trouxe este teste");
  assert.ok(Object.keys(entrada.workflows).includes(".github/workflows/ci.yml"), "ci.yml não lido");
});

test("linha de base: formato estável (gerador)", () => {
  assert.equal(textoBase, serializarLinhaDeBaseOrfaos(base), `${ARQUIVO_LINHA_DE_BASE_ORFAOS} fora do formato do gerador; rode testes-orfaos-gerar.ts --gravar`);
});

test("linha de base: toda exceção tem classe e motivo", real, () => {
  vazia(comparacao.malFormadas, "exceções mal formadas");
});

test("regra 1: todo teste é executado por um comando ou está nas exceções", real, () => {
  vazia(comparacao.novos, "testes órfãos novos");
});

test("regra 2: exceção que já roda ou que sumiu sai da lista (só diminui)", real, () => {
  vazia(comparacao.jaExecutados, "exceções que já são executadas");
  vazia(comparacao.inexistentes, "exceções de arquivo inexistente");
});

test("regra 3: comando não cita teste inexistente", real, () => {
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
  etapasDoCheckEstatico: [
    { nome: "Lint", argumentos: ["node_modules/eslint/bin/eslint.js", "lib/a/fora-do-test.test.ts"] },
    { nome: "Testes unitários", argumentos: ["--experimental-strip-types", "--test", "lib/a/um.test.ts"] },
  ],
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

test("autoteste (P1 r1): só a invocação do node executa; citar o caminho em outro programa não conta", () => {
  const t = (c: string) => testesDoComando(c, {}, {}).testes.sort();
  assert.deepEqual(t("echo scripts/novo.test.cjs"), []);
  assert.deepEqual(t("cat scripts/novo.test.cjs && ls ./scripts/novo.test.cjs | tee scripts/novo.test.cjs"), []);
  assert.deepEqual(t("node scripts/gerar.cjs scripts/novo.test.cjs"), [], "argumento de outro programa");
  assert.deepEqual(t("node scripts/novo.test.cjs --test scripts/outro.test.cjs"), ["scripts/novo.test.cjs"], "sem --test antes, só o programa roda");
  assert.deepEqual(t('node -e "require(\'./scripts/novo.test.cjs\')"'), []);
  assert.deepEqual(t("node --test scripts/novo.test.cjs"), ["scripts/novo.test.cjs"]);
  assert.deepEqual(t("FOO=1 env -u DATABASE_URL timeout 60 node --require ./x.cjs --experimental-strip-types --test --test-reporter spec ./scripts/a.test.cjs \\\n  scripts/b.test.mjs 2>&1 | tee log.txt"), ["scripts/a.test.cjs", "scripts/b.test.mjs"]);
  assert.deepEqual(t("set -e\necho inicio # node --test scripts/c.test.cjs\nnode --test 'scripts/d.test.cjs' > saida.log"), ["scripts/d.test.cjs"]);
  assert.deepEqual(testesDoComando("npm run x", { x: "echo scripts/a.test.cjs" }, {}).testes, []);
  assert.deepEqual(testesDoComando("echo scripts/regressao-v1-postgres.cjs", {}, { "scripts/regressao-v1-postgres.cjs": ["lib/p.postgres.test.ts"] }).testes, []);
  assert.deepEqual(testesDoComando("node scripts/regressao-v1-postgres.cjs --parte 2", {}, { "scripts/regressao-v1-postgres.cjs": ["lib/p.postgres.test.ts"] }).testes, ["lib/p.postgres.test.ts"]);
  // Mutação: trocar node --test por echo no workflow faz o arquivo voltar a órfão.
  const comEcho = entradaSintetica({ workflows: { ".github/workflows/ci.yml": YAML.replace("run: node --test scripts/a.test.cjs", "run: echo scripts/a.test.cjs") } });
  assert.deepEqual(inventariar(comEcho).orfaos, ["scripts/a.test.cjs", "scripts/orfao.test.cjs"]);
});

test("autoteste (P2 r1): a cobertura do check estático vem das etapas que executam teste, não da seleção", real, () => {
  const semUnitaria = entrada.etapasDoCheckEstatico.filter((e) => !(e.argumentos.includes("--test") && e.argumentos.some((a) => a.startsWith("lib/"))));
  // No Windows a lista vai em lotes ("Testes unitários V1 (1 de 2)"); no CI é uma etapa só.
  const unitarias = entrada.etapasDoCheckEstatico.filter((e) => e.nome.startsWith("Testes unitários V1"));
  assert.ok(unitarias.length >= 1);
  assert.equal(semUnitaria.length, entrada.etapasDoCheckEstatico.length - unitarias.length, "etapa unitária não identificada");
  const inv = inventariar({ ...entrada, etapasDoCheckEstatico: semUnitaria });
  assert.ok(inv.orfaos.length >= inventario.orfaos.length + 600, `sem a etapa unitária só ${inv.orfaos.length} órfãos`);
  assert.ok(inv.orfaos.includes("lib/arquitetura/testes-orfaos.test.ts"));
  assert.ok(!inv.orfaos.includes("scripts/staging-smoke/smoke.test.mjs"), "a etapa do harness continua");
  assert.ok(compararOrfaos(inv, base).novos.length >= 600);
  assert.deepEqual(inventariar(entradaSintetica()).origens.get("lib/a/fora-do-test.test.ts"), undefined, "argumento do lint não é teste");
});

test("autoteste (P1 r1): a lista vem do git — pasta com ponto rastreada entra, rascunho não rastreado fica fora", () => {
  const pasta = mkdtempSync(join(tmpdir(), "testes-orfaos-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", pasta, ...args], { encoding: "utf8" });
  const escrever = (c: string) => {
    mkdirSync(join(pasta, dirname(c)), { recursive: true });
    writeFileSync(join(pasta, c), "x\n");
  };
  try {
    git("init", "-q");
    escrever(".github/scripts/exemplo.test.cjs");
    escrever("scripts/rastreado.test.cjs");
    escrever("scripts/apagado.test.cjs");
    escrever("scripts/nao-teste.cjs");
    git("add", "-A");
    rmSync(join(pasta, "scripts/apagado.test.cjs"));
    escrever("scripts/rascunho.test.cjs");
    assert.deepEqual(arquivosDeTesteRastreados(pasta), [".github/scripts/exemplo.test.cjs", "scripts/rastreado.test.cjs"]);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("autoteste: sem metadados do git a árvore real é pulada; com eles, a raiz é repositório", () => {
  const pasta = mkdtempSync(join(tmpdir(), "testes-orfaos-sem-git-"));
  try {
    assert.equal(temRepositorioGit(pasta), false);
    mkdirSync(join(pasta, ".git"));
    assert.equal(temRepositorioGit(join(pasta, "sub")), true);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
