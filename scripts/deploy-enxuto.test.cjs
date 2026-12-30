/* eslint-disable @typescript-eslint/no-require-imports */
// Build enxuto do Render e portão do deploy (docs/DEPLOY_ENXUTO_20261230.md). Sem rede: API simulada.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { execucaoVerde, principal, REPOSITORIO, WORKFLOW } = require("./ci-verde.cjs");
const render = require("./build-render.cjs");
const { etapasDoCheck, concorrenciaDosTestes } = require("./regressao-v1-estatica.cjs");

const raiz = path.resolve(__dirname, "..");
const ler = (relativo) => fs.readFileSync(path.join(raiz, relativo), "utf8");
const [SHA, ARVORE, BASE, PONTA, TESTADO, OUTRA] = ["a", "b", "c", "d", "e", "f"].map((letra) => letra.repeat(40));
const commit = (sha, arvore, pais) => ({ sha, tree: { sha: arvore }, parents: pais.map((pai) => ({ sha: pai })) });
const execucao = (evento, mais = {}) => ({
  id: 7, run_number: 7, event: evento, path: WORKFLOW, status: "completed", conclusion: "success", html_url: "https://exemplo/7",
  head_sha: evento === "push" ? SHA : PONTA, head_branch: evento === "push" ? "staging" : "claude/x",
  display_title: evento === "push" ? `${SHA} staging` : `${TESTADO} Título da PR`, head_repository: { full_name: REPOSITORIO }, ...mais,
});
function apiFalsa({ push = [], pr = [], jobs = [{ name: "ci", conclusion: "success" }], alvo = commit(SHA, ARVORE, [BASE, PONTA]), testado = commit(TESTADO, ARVORE, [BASE, PONTA]) } = {}) {
  return async (caminho) => {
    if (caminho === `git/commits/${SHA}`) return alvo;
    if (caminho === `git/commits/${TESTADO}`) return testado;
    if (caminho.startsWith("actions/workflows/ci.yml/runs?")) return { workflow_runs: caminho.includes("event=push") ? push : pr };
    if (/^actions\/runs\/\d+\/jobs\?/.test(caminho)) return { jobs };
    throw new Error(`chamada inesperada: ${caminho}`);
  };
}
const recusar = async (casos) => {
  for (const [nome, caso] of Object.entries(casos)) assert.equal(await execucaoVerde(apiFalsa(caso), SHA), null, nome);
};

test("push em staging: vale só a última execução deste SHA, inteira e com o job ci aprovado", async () => {
  assert.equal((await execucaoVerde(apiFalsa({ push: [execucao("push")] }), SHA)).id, 7);
  await recusar({
    "sem execução": {},
    "falhou": { push: [execucao("push", { conclusion: "failure" })] },
    "cancelada": { push: [execucao("push", { conclusion: "cancelled" })] },
    "em andamento": { push: [execucao("push", { status: "in_progress", conclusion: null })] },
    "verde antiga, última com falha": { push: [execucao("push"), execucao("push", { id: 8, run_number: 8, conclusion: "failure" })] },
    "outro SHA": { push: [execucao("push", { head_sha: OUTRA })] },
    "outra branch": { push: [execucao("push", { head_branch: "claude/x" })] },
    "outro workflow": { push: [execucao("push", { path: ".github/workflows/postgres.yml" })] },
    "outro repositório": { push: [execucao("push", { head_repository: { full_name: "x/y" } })] },
    "job ci pulado": { push: [execucao("push")], jobs: [{ name: "ci", conclusion: "skipped" }] },
    "sem job ci": { push: [execucao("push")], jobs: [{ name: "b23-bases", conclusion: "success" }] },
  });
});

test("merge de PR: vale só se o merge que o CI testou tem os mesmos arquivos do commit", async () => {
  const pr = [execucao("pull_request")];
  assert.equal((await execucaoVerde(apiFalsa({ pr }), SHA)).id, 7);
  await recusar({
    "a base andou: arquivos diferentes": { pr, testado: commit(TESTADO, OUTRA, [BASE, PONTA]) },
    "o SHA do título é de outra PR": { pr, testado: commit(TESTADO, ARVORE, [BASE, OUTRA]) },
    "o SHA do título não é um merge": { pr, testado: commit(TESTADO, ARVORE, [PONTA]) },
    "título sem SHA": { pr: [execucao("pull_request", { display_title: "Título da PR" })] },
    "título ausente": { pr: [execucao("pull_request", { display_title: undefined })] },
    "PR com falha": { pr: [execucao("pull_request", { conclusion: "failure" })] },
    "PR de fork": { pr: [execucao("pull_request", { head_repository: { full_name: "x/y" } })] },
    "commit direto, sem merge": { pr, alvo: commit(SHA, ARVORE, [BASE]) },
  });
});

test("portão do deploy: sai 0 só com prova; dúvida ou erro sai 1", async () => {
  const rodar = (argumentos, api) => principal(argumentos, { api, registrar: () => {} });
  const verde = apiFalsa({ push: [execucao("push")] });
  assert.equal(await rodar(["--sha", SHA], verde), 0);
  assert.equal(await rodar(["--sha", SHA], apiFalsa()), 1);
  assert.equal(await rodar(["--sha", SHA.slice(0, 8)], verde), 1, "SHA curto");
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ push: [execucao("push")], alvo: commit(OUTRA, ARVORE, [BASE, PONTA]) })), 1, "commit trocado");
  assert.equal(await rodar(["--sha", SHA], async () => ({})), 1, "resposta vazia");
  assert.equal(await rodar(["--sha", SHA], async () => { throw new Error("rede"); }), 1, "erro de rede");
  assert.equal(await rodar([], verde), 2);
});

test("ci.yml: o título da execução começa pelo SHA testado e o job ci nunca é pulado", () => {
  const yaml = ler(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
  assert.match(yaml, /\nrun-name: \$\{\{ github\.sha \}\} \S/);
  const job = yaml.slice(yaml.indexOf("\n  ci:\n"), yaml.indexOf("\n  b23-bases:\n"));
  assert.match(job, /\n    name: ci\n/);
  assert.doesNotMatch(job, /\n    (if|needs|continue-on-error):|\n        continue-on-error:/);
  assert.match(job, /run: npm run check:v1:static\n/);
});

test("build do Render: ordem, parada na primeira falha e cache do Next fora da entrega", () => {
  const rodarCom = (falha) => {
    const passos = [];
    const passo = (nome) => { passos.push(nome); return nome === falha ? 9 : 0; };
    const codigo = render.principal({ rodar: ([script]) => passo(script), build: () => passo("build"), remover: (p) => passo(`rm ${p.replace(/\\/g, "/")}`) }, () => {});
    return { codigo, passos };
  };
  const completo = ["scripts/gerar-pdf-worker.cjs", "rm .next", "build", "scripts/verificar-pdf-worker-build.cjs", "rm .next/cache"];
  assert.deepEqual(rodarCom(null), { codigo: 0, passos: completo });
  assert.deepEqual(rodarCom("build"), { codigo: 9, passos: completo.slice(0, 3) });
  assert.deepEqual(rodarCom("scripts/verificar-pdf-worker-build.cjs"), { codigo: 9, passos: completo.slice(0, 4) });
});

test("staging usa o build enxuto e o CI continua com o check completo", () => {
  assert.equal(JSON.parse(ler("package.json")).scripts["build:render"], "node scripts/build-render.cjs");
  assert.match(ler("render.yaml"), /buildCommand: npm ci --include=dev && npm run build:render\r?\n/);
});

test("testes do check: dois arquivos por vez em máquina de até 2 CPUs; acima disso, o padrão do Node", () => {
  assert.deepEqual([1, 2, 3, 16].map((cpus) => concorrenciaDosTestes(cpus)), [["--test-concurrency=2"], ["--test-concurrency=2"], [], []]);
  const etapa = etapasDoCheck(["a.test.ts"], undefined, 2).find((e) => e.nome === "Testes unitários V1");
  assert.deepEqual(etapa.argumentos, ["--experimental-strip-types", "--test", "--test-concurrency=2", "a.test.ts"]);
});
