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
const [SHA, ARVORE, BASE, PONTA, TESTADO, OUTRA] = ["a", "b", "c", "d", "e", "f"].map((letra) => letra.repeat(40));
const commit = (sha, arvore, pais) => ({ sha, tree: { sha: arvore }, parents: pais.map((pai) => ({ sha: pai })) });
const execucao = (evento, mais = {}) => ({
  id: 7, run_number: 7, event: evento, path: WORKFLOW, status: "completed", conclusion: "success", html_url: "https://exemplo/7",
  head_sha: evento === "push" ? SHA : PONTA, head_branch: evento === "push" ? "staging" : "claude/x",
  display_title: "Título livre da PR", head_repository: { full_name: REPOSITORIO }, ...mais,
});
const passo = (sha, conclusion = "success") => ({ name: `SHA testado: ${sha}`, conclusion });
const jobCi = (steps, mais = {}) => [{ name: "ci", conclusion: "success", steps, ...mais }];
function apiFalsa({ push = [], pr = [], jobs = jobCi([passo(TESTADO)]), alvo = commit(SHA, ARVORE, [BASE, PONTA]), testado = commit(TESTADO, ARVORE, [BASE, PONTA]), total, base = BASE, estado = "open" } = {}) {
  return async (caminho) => {
    if (caminho === `git/commits/${SHA}`) return alvo;
    if (caminho === `git/commits/${TESTADO}`) return testado;
    if (caminho.startsWith("actions/workflows/ci.yml/runs?")) {
      const lista = caminho.includes("event=push") ? push : pr;
      return { total_count: total ?? lista.length, workflow_runs: lista };
    }
    if (caminho === "pulls/12") return { state: estado, head: { sha: PONTA }, base: { ref: "staging" } };
    if (caminho === "git/ref/heads/staging") return { object: { sha: base } };
    if (/^actions\/runs\/\d+\/jobs\?/.test(caminho)) return { jobs };
    throw new Error(`chamada inesperada: ${caminho}`);
  };
}
const rodar = (argumentos, api) => principal(argumentos, { api, registrar: () => {} });
const recusar = async (casos, argumentos = ["--sha", SHA]) => {
  for (const [nome, caso] of Object.entries(casos)) assert.equal(await rodar(argumentos, apiFalsa(caso)), 1, nome);
};

test("push em staging: vale só a última execução deste SHA, inteira e com o job ci aprovado", async () => {
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ push: [execucao("push")] })), 0);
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
    "verde antiga, última sem repositório": { push: [execucao("push"), execucao("push", { id: 8, run_number: 8, conclusion: "failure", head_repository: null })] },
    "verde antiga, última com repositório vazio": { push: [execucao("push"), execucao("push", { id: 8, run_number: 8, conclusion: "failure", head_repository: { full_name: "" } })] },
    "push com falha não cai na prova da PR": { push: [execucao("push", { conclusion: "failure" })], pr: [execucao("pull_request")] },
    "push em andamento não cai na prova da PR": { push: [execucao("push", { status: "in_progress", conclusion: null })], pr: [execucao("pull_request")] },
    "verde sem número para ordenar": { push: [execucao("push", { run_number: undefined })] },
    "lista cortada": { push: [execucao("push")], total: 101 },
    "job ci pulado": { push: [execucao("push")], jobs: [{ name: "ci", conclusion: "skipped" }] },
    "sem job ci": { push: [execucao("push")], jobs: [{ name: "b23-bases", conclusion: "success" }] },
  });
});

test("merge de PR: vale só se o merge que o CI testou tem os mesmos arquivos do commit", async () => {
  const pr = [execucao("pull_request")];
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ pr })), 0);
  await recusar({
    "a base andou: arquivos diferentes": { pr, testado: commit(TESTADO, OUTRA, [BASE, PONTA]) },
    "o SHA testado é de outra PR": { pr, testado: commit(TESTADO, ARVORE, [BASE, OUTRA]) },
    "o SHA testado não é um merge": { pr, testado: commit(TESTADO, ARVORE, [PONTA]) },
    "execução sem o passo, com SHA válido no título": { pr: [execucao("pull_request", { display_title: `${TESTADO} x` })], jobs: jobCi([{ name: "Checkout", conclusion: "success" }]) },
    "job sem lista de passos": { pr, jobs: jobCi(undefined) },
    "passo com falha": { pr, jobs: jobCi([passo(TESTADO, "failure")]) },
    "passo repetido": { pr, jobs: jobCi([passo(TESTADO), passo(OUTRA)]) },
    "PR com falha": { pr: [execucao("pull_request", { conclusion: "failure" })] },
    "PR de fork": { pr: [execucao("pull_request", { head_repository: { full_name: "x/y" } })] },
    "commit direto, sem merge": { pr, alvo: commit(SHA, ARVORE, [BASE]) },
  });
});

test("portão do deploy: sai 0 só com prova; dúvida ou erro sai 1", async () => {
  const verde = apiFalsa({ push: [execucao("push")] });
  assert.equal(await rodar(["--sha", SHA], verde), 0);
  assert.equal(await rodar(["--sha", SHA], apiFalsa()), 1);
  assert.equal(await rodar(["--sha", SHA.slice(0, 8)], verde), 1, "SHA curto");
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ push: [execucao("push")], alvo: commit(OUTRA, ARVORE, [BASE, PONTA]) })), 1, "commit trocado");
  assert.equal(await rodar(["--sha", SHA], async () => ({})), 1, "resposta vazia");
  assert.equal(await rodar(["--sha", SHA], async () => { throw new Error("rede"); }), 1, "erro de rede");
  for (const argumentos of [[], ["--sha"], ["--pr"], ["--sha", SHA, "x"], ["--outro", SHA], ["toString", "x"], ["constructor", "x"], ["__proto__", "x"]]) assert.equal(await rodar(argumentos, verde), 1, argumentos.join(" "));
});

test("portão do merge: a PR aberta foi testada sobre a ponta atual da base", async () => {
  const pr = [execucao("pull_request")];
  assert.equal(await rodar(["--pr", "12"], apiFalsa({ pr })), 0);
  await recusar({
    "a base andou": { pr, base: OUTRA },
    "sem CI": {},
    "CI em andamento": { pr: [execucao("pull_request", { status: "in_progress", conclusion: null })] },
    "execução sem o passo do SHA": { pr, jobs: jobCi([]) },
    "PR fechada": { pr, estado: "closed" },
  }, ["--pr", "12"]);
  assert.equal(await rodar(["--pr", "12/x"], apiFalsa({ pr })), 1);
});

test("ci.yml: o job ci registra o SHA testado e nunca é pulado", () => {
  const yaml = ler(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
  const job = yaml.slice(yaml.indexOf("\n  ci:\n"), yaml.indexOf("\n  b23-bases:\n"));
  assert.match(job, /\n    name: ci\n/);
  assert.ok(job.includes('\n      - name: "SHA testado: ${{ github.sha }}"\n        run: test "$(git rev-parse HEAD)" = "$GITHUB_SHA"\n'));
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
