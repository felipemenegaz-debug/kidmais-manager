/* eslint-disable @typescript-eslint/no-require-imports */
// Build enxuto do Render e portão do deploy (docs/DEPLOY_ENXUTO_20261230.md). Sem rede: API simulada.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { principal, REPOSITORIO, WORKFLOW } = require("./ci-verde.cjs");
const render = require("./build-render.cjs");
const { etapasDoCheck, concorrenciaDosTestes } = require("./regressao-v1-estatica.cjs");

const raiz = path.resolve(__dirname, "..");
const ler = (relativo) => fs.readFileSync(path.join(raiz, relativo), "utf8");
const [SHA, OUTRO] = ["a", "b"].map((letra) => letra.repeat(40));
const push = (mais = {}) => ({
  id: 7, run_number: 7, event: "push", path: WORKFLOW, status: "completed", conclusion: "success", html_url: "https://exemplo/7",
  head_sha: SHA, head_branch: "staging", head_repository: { full_name: REPOSITORIO }, ...mais,
});
const nova = (mais) => push({ id: 8, run_number: 8, ...mais });
const rodar = (argumentos, api) => principal(argumentos, { api, registrar: () => {} });
const conferir = (lista, total = lista.length) => rodar(["--sha", SHA], async (caminho) => {
  assert.equal(caminho, `actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&per_page=100`);
  return { total_count: total, workflow_runs: lista };
});

test("portão do deploy: passa só se a última execução de push do commit terminou com sucesso", async () => {
  assert.equal(await conferir([push()]), 0);
  assert.equal(await conferir([push({ head_branch: "production" })]), 0, "production");
  assert.equal(await conferir([push({ conclusion: "failure" }), nova()]), 0, "falha antiga, última verde");
  const recusados = {
    "sem execução": [],
    "falhou": [push({ conclusion: "failure" })],
    "cancelada": [push({ conclusion: "cancelled" })],
    "em andamento": [push({ status: "in_progress", conclusion: null })],
    "reexecução em andamento": [push({ status: "in_progress", conclusion: "success" })],
    "verde antiga, última com falha": [push(), nova({ conclusion: "failure" })],
    "verde antiga, última em andamento": [push(), nova({ status: "queued", conclusion: null })],
    "execução de PR": [push({ event: "pull_request" })],
    "outro commit": [push({ head_sha: OUTRO })],
    "outra branch": [push({ head_branch: "claude/x" })],
    "outro workflow": [push({ path: ".github/workflows/postgres.yml" })],
    "outro repositório": [push({ head_repository: { full_name: "x/y" } })],
    "verde antiga, última sem repositório": [push(), nova({ conclusion: "failure", head_repository: null })],
    "verde sem número para ordenar": [push({ run_number: undefined })],
  };
  for (const [nome, lista] of Object.entries(recusados)) assert.equal(await conferir(lista), 1, nome);
  assert.equal(await conferir([push()], 2), 1, "lista cortada");
  assert.equal(await conferir([push()], null), 1, "sem contagem");
});

test("portão do deploy: erro ou uso inválido sai 1", async () => {
  const verde = async () => ({ total_count: 1, workflow_runs: [push()] });
  assert.equal(await rodar(["--sha", SHA], verde), 0);
  for (const argumentos of [[], ["--sha"], ["--sha", SHA, "x"], ["--sha", SHA.slice(0, 8)], ["--pr", "12"], ["toString", SHA]]) {
    assert.equal(await rodar(argumentos, verde), 1, argumentos.join(" "));
  }
  assert.equal(await rodar(["--sha", SHA], async () => ({})), 1, "resposta vazia");
  assert.equal(await rodar(["--sha", SHA], async () => { throw new Error("rede"); }), 1, "erro de rede");
});

test("ci.yml: o push testa staging e production, e o job ci nunca é pulado", () => {
  const yaml = ler(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
  const job = yaml.slice(yaml.indexOf("\n  ci:\n"), yaml.indexOf("\n  b23-bases:\n"));
  assert.match(yaml, /\n  push:\n    branches: \[staging, production\]\n/);
  assert.match(job, /\n    name: ci\n/);
  assert.doesNotMatch(job, /\n    (if|needs|continue-on-error):|\n        continue-on-error:/);
  assert.match(job, /run: npm run check:v1:static\n/);
});

test("build do Render: ordem, parada na primeira falha e cache do Next fora da entrega", () => {
  const rodarCom = (falha) => {
    const passos = [];
    const anotar = (nome) => { passos.push(nome); return nome === falha ? 9 : 0; };
    const codigo = render.principal({ rodar: ([script]) => anotar(script), build: () => anotar("build"), remover: (p) => anotar(`rm ${p.replace(/\\/g, "/")}`) }, () => {});
    return { codigo, passos };
  };
  const completo = ["scripts/gerar-pdf-worker.cjs", "rm .next", "build", "scripts/verificar-pdf-worker-build.cjs", "rm .next/cache"];
  assert.deepEqual(rodarCom(null), { codigo: 0, passos: completo });
  assert.deepEqual(rodarCom("build"), { codigo: 9, passos: completo.slice(0, 3) });
  assert.deepEqual(rodarCom("scripts/verificar-pdf-worker-build.cjs"), { codigo: 9, passos: completo.slice(0, 4) });
});

test("build:render existe e o render.yaml só usa um dos dois comandos conhecidos", () => {
  assert.equal(JSON.parse(ler("package.json")).scripts["build:render"], "node scripts/build-render.cjs");
  assert.match(ler("render.yaml"), /buildCommand: npm ci --include=dev && npm run (check:v1:static|build:render)\r?\n/);
});

test("testes do check: dois arquivos por vez em máquina de até 2 CPUs; acima disso, o padrão do Node", () => {
  assert.deepEqual([1, 2, 3, 16].map((cpus) => concorrenciaDosTestes(cpus)), [["--test-concurrency=2"], ["--test-concurrency=2"], [], []]);
  const etapa = etapasDoCheck(["a.test.ts"], undefined, 2).find((e) => e.nome === "Testes unitários V1");
  assert.deepEqual(etapa.argumentos, ["--experimental-strip-types", "--test", "--test-concurrency=2", "a.test.ts"]);
});
