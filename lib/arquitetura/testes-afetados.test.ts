import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analisar,
  arestasDoArquivo,
  arvoreDoDisco,
  arvoreEmMemoria,
  EXECUCOES_POR_PARTE,
  EXECUTOR,
  lerCaminhos,
  LISTAS_DE_CAMINHOS,
  normalizarAlterados,
  partesPara,
  RODADA_COMPLETA,
  SELECAO,
  selecionar,
  suitesComEstadoMudado,
  type Analise,
} from "./testes-afetados.ts";
import { execucoesDeclaradas, formatar, resultadoDe } from "./testes-afetados-cli.ts";

/**
 * Seletor dos testes com banco da PR (docs/CI_POSTGRES.md, seção 14). As travas sobre a árvore real garantem que nenhum
 * *.postgres.test.ts fica sem rodar quando ele mesmo muda, que o que o executor lê leva à rodada completa e que o fecho
 * de cada teste não explode (lista de caminhos seguida por engano).
 */

const RAIZ = join(import.meta.dirname, "..", "..");

// ---------------------------------------------------------------------------------------------------------------------
// Leitura de caminhos
// ---------------------------------------------------------------------------------------------------------------------

test("lerCaminhos: literais, moldes e listagem de pastas", () => {
  const lido = lerCaminhos("lib/x/a.postgres.test.ts", [
    'import { readFileSync, readdirSync } from "node:fs";',
    'const a = readFileSync(join(raiz, "lib/oportunidades/fila-comercial.ts"), "utf8");',
    "const b = join(raiz, `scripts/migration-${n}-staging.cjs`);",
    'const frase = "isto não é caminho";',
    'for (const p of ["lib", "app"]) readdirSync(p);',
  ].join("\n"));
  assert.ok(lido.textos.includes("lib/oportunidades/fila-comercial.ts"));
  assert.ok(lido.textos.includes("lib"));
  assert.ok(!lido.textos.includes("isto não é caminho"));
  assert.deepEqual(lido.moldes, [["scripts/migration-", "-staging.cjs"]]);
  assert.equal(lido.listaPastas, true);
  assert.equal(lerCaminhos("lib/x/b.ts", 'export const x = "lib";').listaPastas, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// Árvore em memória
// ---------------------------------------------------------------------------------------------------------------------

const MEMORIA = {
  [EXECUTOR]: 'const s = require("./regressao-v1-selecao.cjs");\nconst g = require("./guarda-salao-harness.cjs");',
  "scripts/regressao-v1-selecao.cjs": 'const fs = require("node:fs");\nfor (const p of ["app", "components", "lib"]) fs.readdirSync(p);\nconst ESTADO_POSTGRES = { "lib/a/a.postgres.test.ts": {} };',
  "scripts/guarda-salao-harness.cjs": "module.exports = {};",
  "scripts/guarda-salao-excecoes.cjs": 'module.exports = ["lib/z/z.ts"];',
  "scripts/migration-120-staging.cjs": 'require("./migration-120-comum.cjs");',
  "scripts/migration-120-comum.cjs": "module.exports = {};",
  "scripts/apoio-varre.cjs": 'const fs = require("node:fs");\nfs.readdirSync("lib");\nfs.readdirSync("scripts/contratos");',
  "scripts/contratos/modelo.txt": "",
  "lib/a/a.postgres.test.ts": 'import { a } from "./a.ts";\nimport { comum } from "../comum/comum.ts";',
  "lib/a/a.ts": 'export const a = 1;',
  "lib/b/b.postgres.test.ts": 'import { comum } from "@/lib/comum/comum.ts";\nconst t = readFileSync(join(raiz, "lib/c/c.ts"), "utf8");',
  "lib/c/c.ts": 'import { d } from "./d.ts";',
  "lib/c/d.ts": "export const d = 1;",
  "lib/e/e.postgres.test.ts": 'import "../comum/comum.ts";\nconst m = join(raiz, `scripts/migration-${n}-staging.cjs`);\nconst x = require("../../scripts/guarda-salao-excecoes.cjs");',
  "lib/f/f.postgres.test.ts": 'import "../comum/comum.ts";\nimport fs from "node:fs";\nfor (const p of ["app"]) fs.readdirSync(p);\nrequire("../../scripts/apoio-varre.cjs");\nconst outro = "lib/a/a.postgres.test.ts";',
  "lib/g/g.postgres.test.ts": 'import "../comum/comum.ts";\nrequire("../../scripts/regressao-v1-selecao.cjs");',
  "lib/comum/comum.ts": "export const comum = 1;",
  "lib/z/z.ts": "export const z = 1;",
  "lib/solto.ts": "export const solto = 1;",
  "app/pagina.tsx": "export default function P() { return null; }",
  "docs/leia.md": "# doc",
};

const memoria = () => analisar(arvoreEmMemoria(MEMORIA));
const lista = (s: ReturnType<typeof selecionar>) => (s.tipo === "lista" ? s.testes : s.tipo);

test("fecho: imports, caminho lido, molde e as paradas (teste citado, lista de caminhos, executor)", () => {
  const a = memoria();
  assert.deepEqual(a.testes, ["lib/a/a.postgres.test.ts", "lib/b/b.postgres.test.ts", "lib/e/e.postgres.test.ts", "lib/f/f.postgres.test.ts", "lib/g/g.postgres.test.ts"]);
  const b = a.dependencias.get("lib/b/b.postgres.test.ts")!;
  assert.ok(b.arquivos.has("lib/c/c.ts") && b.arquivos.has("lib/c/d.ts"), "arquivo lido por caminho é seguido");
  const e = a.dependencias.get("lib/e/e.postgres.test.ts")!;
  assert.ok(e.arquivos.has("scripts/migration-120-staging.cjs") && e.arquivos.has("scripts/migration-120-comum.cjs"), "molde casa e é seguido");
  assert.ok(e.arquivos.has("scripts/guarda-salao-excecoes.cjs") && !e.arquivos.has("lib/z/z.ts"), "lista de caminhos não é seguida");
  const f = a.dependencias.get("lib/f/f.postgres.test.ts")!;
  assert.ok(f.arquivos.has("lib/a/a.postgres.test.ts") && !f.arquivos.has("lib/a/a.ts"), "teste citado por caminho não é seguido");
  assert.deepEqual(f.pastas, ["app", "scripts/contratos"], "pasta raiz só conta listada pelo próprio teste; subpasta conta do apoio");
  const g = a.dependencias.get("lib/g/g.postgres.test.ts")!;
  assert.ok(g.arquivos.has(SELECAO) && g.pastas.length === 0, "arquivo do executor é folha: as pastas dele não contam");
  assert.deepEqual([...a.executor].sort(), [EXECUTOR, "scripts/guarda-salao-harness.cjs", SELECAO].sort());
});

test("selecionar: nenhum, lista, completa por regra, por executor e por limiar", () => {
  const a = memoria();
  assert.equal(selecionar(["docs/leia.md"], a).tipo, "nenhum");
  assert.equal(selecionar([], a).tipo, "nenhum");
  assert.equal(selecionar(["lib/solto.ts"], a).tipo, "nenhum");
  assert.deepEqual(lista(selecionar(["lib/a/a.ts"], a)), ["lib/a/a.postgres.test.ts"]);
  assert.deepEqual(lista(selecionar(["lib/c/d.ts", "docs/leia.md"], a)), ["lib/b/b.postgres.test.ts"]);
  assert.deepEqual(lista(selecionar(["app/pagina.tsx"], a)), ["lib/f/f.postgres.test.ts"], "pasta listada pelo teste");
  assert.deepEqual(lista(selecionar(["scripts/contratos/modelo.txt"], a)), ["lib/f/f.postgres.test.ts"]);
  assert.deepEqual(lista(selecionar(["lib/z/z.ts"], a)), "nenhum");
  assert.deepEqual(lista(selecionar(["lib/a/a.postgres.test.ts"], a)), ["lib/a/a.postgres.test.ts", "lib/f/f.postgres.test.ts"]);
  assert.equal(selecionar(["database/migrations/x.sql"], a).tipo, "completa");
  assert.equal(selecionar(["scripts/guarda-salao-harness.cjs"], a).tipo, "completa");
  assert.equal(selecionar(["lib/comum/comum.ts"], a).tipo, "completa", "alcançado pelos 5 testes: apoio comum");
  assert.deepEqual(lista(selecionar(["lib/a/a.ts", "lib/c/d.ts"], a)), ["lib/a/a.postgres.test.ts", "lib/b/b.postgres.test.ts"]);
  assert.equal(selecionar(["lib/a/a.ts", "lib/c/d.ts"], a, { limiar: 0.4 }).tipo, "completa", "2 de 5 passa do limiar de 40%");
  assert.deepEqual(normalizarAlterados(["lib\\a\\a.ts", "./lib/a/a.ts", "", " docs/leia.md "]), ["docs/leia.md", "lib/a/a.ts"]);
});

test("suitesComEstadoMudado: só a tabela muda → suítes mudadas; fora dela → completa", () => {
  const texto = (tabela: string, resto = "function f() {}") => `const x = 1;\nconst ESTADO_POSTGRES = {\n${tabela}\n};\n${resto}\n`;
  const antes = texto('  "lib/a/a.postgres.test.ts": { descartavel: "1" },');
  const depois = texto('  "lib/a/a.postgres.test.ts": { descartavel: "2" },\n  "lib/b/b.postgres.test.ts": {},');
  const ea = { "lib/a/a.postgres.test.ts": { descartavel: "1" }, "lib/x.postgres.test.ts": {} };
  const ed = { "lib/a/a.postgres.test.ts": { descartavel: "2" }, "lib/b/b.postgres.test.ts": {} };
  assert.deepEqual(suitesComEstadoMudado(antes, depois, ea, ed), ["lib/a/a.postgres.test.ts", "lib/b/b.postgres.test.ts"]);
  assert.deepEqual(suitesComEstadoMudado(antes, antes.replace(/\n/g, "\r\n"), ea, ea), []);
  assert.equal(suitesComEstadoMudado(antes, texto('  "lib/a/a.postgres.test.ts": { descartavel: "1" },', "function g() {}"), ea, ea), null);
  assert.equal(suitesComEstadoMudado("sem tabela", depois, {}, ed), null);

  const a = memoria();
  assert.equal(selecionar([SELECAO], a).tipo, "completa");
  assert.equal(selecionar([SELECAO], a, { suitesDaSelecao: null }).tipo, "completa");
  assert.deepEqual(lista(selecionar([SELECAO], a, { suitesDaSelecao: ["lib/b/b.postgres.test.ts", "lib/sumiu.postgres.test.ts"] })), ["lib/b/b.postgres.test.ts"]);
  assert.equal(selecionar([SELECAO], a, { suitesDaSelecao: [] }).tipo, "nenhum");
  assert.equal(selecionar([SELECAO, "package.json"], a, { suitesDaSelecao: [] }).tipo, "completa");
});

test("partes e saída do CLI", () => {
  assert.equal(partesPara({ tipo: "nenhum", motivos: [] }, 0), 0);
  assert.equal(partesPara({ tipo: "completa", motivos: [] }, 1), 6);
  assert.equal(partesPara({ tipo: "lista", testes: ["x"], motivos: [] }, 1), 1);
  assert.equal(partesPara({ tipo: "lista", testes: ["x"], motivos: [] }, EXECUCOES_POR_PARTE + 1), 2);
  assert.equal(partesPara({ tipo: "lista", testes: ["x"], motivos: [] }, 10_000), 6);

  const r = resultadoDe({ tipo: "lista", testes: ["a.postgres.test.ts", "b.postgres.test.ts"], motivos: ["m"] }, [], new Map([["a.postgres.test.ts", 3]]));
  assert.deepEqual([r.execucoes, r.total, r.partes, r.somente], [4, 1, [1], "a.postgres.test.ts,b.postgres.test.ts"]);
  assert.equal(formatar(r, "github"), "tipo=lista\ntotal=1\npartes=[1]\nexecucoes=4\nsomente=a.postgres.test.ts,b.postgres.test.ts\n");
  const nada = resultadoDe({ tipo: "nenhum", motivos: ["m"] }, ["a"], new Map());
  assert.equal(formatar(nada, "github"), "tipo=nenhum\ntotal=0\npartes=[]\nexecucoes=0\nsomente=\n");
  const tudo = resultadoDe({ tipo: "completa", motivos: ["m"] }, ["a", "b"], new Map());
  assert.deepEqual([tudo.total, tudo.somente, tudo.execucoes], [6, "", 2]);
  assert.match(formatar(tudo, "texto"), /rodada completa/);
  assert.throws(() => formatar(tudo, "yaml"), /formato desconhecido/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Árvore real
// ---------------------------------------------------------------------------------------------------------------------

let real: Analise | undefined;
const analiseReal = () => (real ??= analisar(arvoreDoDisco(RAIZ)));

type Plano = { arquivo: string; estado: { relativo: string; descartavel?: string; rollback?: string; tambem?: string[] } };
type Selecao = {
  listarTestesPostgres(raiz: string): string[];
  estadoDaSuite(raiz: string, arquivo: string): Plano["estado"];
  filtrarSuites(planos: Plano[], env: Record<string, string>): Plano[];
  parteDaRodada(planos: Plano[], env: Record<string, string>): Plano[];
};
const selecaoCjs = () => createRequire(import.meta.url)("../../scripts/regressao-v1-selecao.cjs") as Selecao;

test("árvore real: os testes são os mesmos que o executor lista", () => {
  const s = selecaoCjs();
  const doExecutor = s.listarTestesPostgres(RAIZ).map((a) => s.estadoDaSuite(RAIZ, a).relativo).sort();
  assert.deepEqual([...analiseReal().testes].sort(), doExecutor);
});

test("árvore real: todo *.postgres.test.ts roda quando ele mesmo muda", () => {
  const a = analiseReal();
  const fora = a.testes.filter((t) => {
    const s = selecionar([t], a);
    return s.tipo === "nenhum" || (s.tipo === "lista" && !s.testes.includes(t));
  });
  assert.deepEqual(fora, []);
});

test("árvore real: o fecho do executor está todo em RODADA_COMPLETA e as regras apontam para arquivos que existem", () => {
  const a = analiseReal();
  const casa = (arq: string) => RODADA_COMPLETA.some((r) => (r.padrao.endsWith("/") ? arq.startsWith(r.padrao) : arq === r.padrao));
  assert.deepEqual([...a.executor].filter((c) => !casa(c)), [], "arquivo novo no fecho do executor: acrescente a RODADA_COMPLETA com o motivo");
  const existe = (p: string) => (p.endsWith("/") ? a.arvore.pastas.has(p.slice(0, -1)) : a.arvore.repo.existe(p));
  assert.deepEqual(RODADA_COMPLETA.map((r) => r.padrao).filter((p) => !existe(p)), []);
  for (const c of Object.keys(LISTAS_DE_CAMINHOS)) assert.ok(a.arvore.repo.existe(c), c);

  // O próprio seletor (linha de comando e o que ela importa) também leva à rodada completa: erro nele esconderia testes.
  const doSeletor = new Set(["lib/arquitetura/testes-afetados-cli.ts"]);
  for (const c of doSeletor) for (const d of arestasDoArquivo(c, a.arvore).imports) doSeletor.add(d);
  assert.deepEqual([...doSeletor].filter((c) => !casa(c)), [], "arquivo novo importado pelo seletor: acrescente a RODADA_COMPLETA");
});

test("árvore real: casos conhecidos (produto, guarda textual, migration, apoio comum, doc)", () => {
  const a = analiseReal();
  const fila = selecionar(["lib/oportunidades/fila-comercial.ts"], a);
  assert.equal(fila.tipo, "lista");
  for (const t of ["lib/oportunidades/fila-comercial.postgres.test.ts", "lib/assinatura/kidmais-gratuidade.postgres.test.ts"]) {
    // kidmais-gratuidade varre lib/ e app/ como texto (falhou na 7a por um comentário em fila-comercial.ts).
    assert.ok(fila.tipo === "lista" && fila.testes.includes(t), t);
  }
  assert.equal(selecionar(["database/migrations/20261210_158_importacao_ia.sql"], a).tipo, "completa");
  assert.equal(selecionar(["lib/comercial/alvo-descartavel.ts"], a).tipo, "completa", "apoio de todas as suítes com banco");
  assert.equal(selecionar(["scripts/regressao-v1-postgres-falhas.cjs"], a).tipo, "completa");
  assert.equal(selecionar(["docs/CI_POSTGRES.md"], a).tipo, "nenhum");
  assert.equal(selecionar(["components/admin/WhatsappConfiguracao.tsx", "README.md"], a).tipo, "nenhum");
});

test("árvore real: nenhum fecho de teste explode (lista de caminhos seguida por engano)", () => {
  // Medido em 11/12/2026: média ~180 arquivos, maior ~710. Passar de 1500 quase sempre é um arquivo que cita centenas de
  // caminhos como dado: acrescente-o a LISTAS_DE_CAMINHOS com o motivo.
  const a = analiseReal();
  const grandes = a.testes.filter((t) => a.dependencias.get(t)!.arquivos.size > 1500);
  assert.deepEqual(grandes, []);
});

test("árvore real: a seleção passa pelo filtro e pelas partes do executor sem perder nem repetir execução", () => {
  const a = analiseReal();
  const s = selecaoCjs();
  const execucoes = execucoesDeclaradas(RAIZ);
  const planos = s.listarTestesPostgres(RAIZ).flatMap((arquivo) => {
    const estado = s.estadoDaSuite(RAIZ, arquivo);
    return [estado, ...(estado.tambem ?? []).map((m) => ({ ...estado, descartavel: m }))].map((e) => ({ arquivo, estado: e }));
  });
  for (const alterados of [["lib/oportunidades/fila-comercial.ts"], ["lib/contratos/reservas/gravar.ts"], ["database/migrations/x.sql"]]) {
    const r = resultadoDe(selecionar(alterados, a), a.testes, execucoes);
    const filtrados = s.filtrarSuites(planos, { KIDMAIS_POSTGRES_SOMENTE: r.somente });
    assert.equal(filtrados.length, r.execucoes, alterados[0]);
    const vistos = r.partes.flatMap((k) => s.parteDaRodada(filtrados, { KIDMAIS_POSTGRES_PARTE: `${k}/${r.total}` }));
    assert.equal(vistos.length, filtrados.length);
    assert.equal(new Set(vistos).size, filtrados.length);
  }
});

test("workflow: a PR passa pela seleção e o noturno, o push e o manual continuam como estavam", () => {
  const yml = readFileSync(join(RAIZ, ".github/workflows/postgres.yml"), "utf8");
  for (const trecho of [
    "cron: '0 6 * * *'",
    "  push:\n    branches: [staging]",
    "  pull_request:\n    branches: [staging, main, production]",
    "  workflow_dispatch:",
    "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    "git diff --no-renames --name-only HEAD^1 HEAD",
    "lib/arquitetura/testes-afetados-cli.ts",
    "--github=\"$GITHUB_OUTPUT\"",
    "parte: ${{ fromJSON(needs.selecao.outputs.partes) }}",
    "if: needs.selecao.outputs.total != '0'",
    "KIDMAIS_POSTGRES_PARTE: ${{ matrix.parte }}/${{ needs.selecao.outputs.total }}",
    "KIDMAIS_POSTGRES_SOMENTE: ${{ needs.selecao.outputs.somente }}",
    "    name: postgres-pr\n",
  ]) assert.ok(yml.includes(trecho), trecho);
});
