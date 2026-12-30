/* eslint-disable @typescript-eslint/no-require-imports */
// Build enxuto do Render e reaproveitamento do CI verde (docs/DEPLOY_ENXUTO_20261230.md). Sem rede: API simulada.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { execucaoVerde, nomeDoArtefato, principal, REPOSITORIO, WORKFLOW } = require("./ci-arvore-verde.cjs");
const render = require("./build-render.cjs");
const { etapasDoCheck, concorrenciaDosTestes } = require("./regressao-v1-estatica.cjs");

const raiz = path.resolve(__dirname, "..");
const ler = (relativo) => fs.readFileSync(path.join(raiz, relativo), "utf8");
const SHA = "a".repeat(40);
const ARVORE = "b".repeat(40);
const artefato = (mais = {}) => ({ name: nomeDoArtefato(ARVORE), expired: false, workflow_run: { id: 7 }, ...mais });
const execucao = (mais = {}) => ({ path: WORKFLOW, status: "completed", conclusion: "success", head_repository: { full_name: REPOSITORIO }, html_url: "https://exemplo/7", ...mais });
function apiFalsa({ artefatos = [artefato()], run = execucao(), commit = { sha: SHA, tree: { sha: ARVORE } } } = {}) {
  return async (caminho) => {
    if (caminho.startsWith("actions/artifacts?")) return { artifacts: artefatos };
    if (caminho === "actions/runs/7") return run;
    if (caminho === `git/commits/${SHA}`) return commit;
    throw new Error(`chamada inesperada: ${caminho}`);
  };
}

test("árvore verde: só com artefato vigente do ci.yml deste repositório e execução inteira aprovada", async () => {
  assert.equal((await execucaoVerde(apiFalsa(), ARVORE)).html_url, "https://exemplo/7");
  const recusas = {
    "sem artefato": { artefatos: [] },
    "artefato vencido": { artefatos: [artefato({ expired: true })] },
    "outra árvore": { artefatos: [artefato({ name: nomeDoArtefato("c".repeat(40)) })] },
    "sem execução": { artefatos: [artefato({ workflow_run: null })] },
    "execução falhou": { run: execucao({ conclusion: "failure" }) },
    "execução cancelada": { run: execucao({ conclusion: "cancelled" }) },
    "execução em andamento": { run: execucao({ status: "in_progress", conclusion: null }) },
    "outro workflow": { run: execucao({ path: ".github/workflows/postgres.yml" }) },
    "outro repositório": { run: execucao({ head_repository: { full_name: "x/y" } }) },
  };
  for (const [nome, caso] of Object.entries(recusas)) assert.equal(await execucaoVerde(apiFalsa(caso), ARVORE), null, nome);
});

test("portão do deploy: sai 0 só com CI verde; dúvida ou erro sai 1", async () => {
  const rodar = (argumentos, api) => principal(argumentos, { api, registrar: () => {} });
  assert.equal(await rodar(["--sha", SHA], apiFalsa()), 0);
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ artefatos: [] })), 1);
  assert.equal(await rodar(["--sha", SHA.slice(0, 8)], apiFalsa()), 1, "SHA curto");
  assert.equal(await rodar(["--sha", SHA], apiFalsa({ commit: { sha: "d".repeat(40), tree: { sha: ARVORE } } })), 1, "commit trocado");
  assert.equal(await rodar(["--sha", SHA], async () => { throw new Error("rede"); }), 1, "erro de rede");
  assert.equal(await rodar([], apiFalsa()), 2);
});

test("no workflow: em dúvida o CI roda inteiro", async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "kidmais-ci-verde-"));
  try {
    const casos = [[apiFalsa(), "true"], [apiFalsa({ artefatos: [] }), "false"], [async () => { throw new Error("rede"); }, "false"]];
    for (const [i, [api, esperado]] of casos.entries()) {
      const saida = path.join(pasta, String(i));
      assert.equal(await principal(["--no-ci"], { env: { GITHUB_OUTPUT: saida }, api, registrar: () => {}, arvoreAtual: ARVORE }), 0);
      assert.equal(fs.readFileSync(saida, "utf8"), `ja_verde=${esperado}\narvore=${ARVORE}\n`);
    }
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("ci.yml: o artefato só é guardado no fim do job ci, depois de todas as verificações", () => {
  const yaml = ler(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
  const job = yaml.slice(yaml.indexOf("\n  ci:\n"), yaml.indexOf("\n  b23-bases:\n"));
  assert.match(job, /\n    needs: arvore\n/);
  assert.match(job, /\n    if: needs\.arvore\.outputs\.ja_verde != 'true'\n/);
  assert.match(job, /name: ci-verde-\$\{\{ needs\.arvore\.outputs\.arvore \}\}/);
  assert.ok(job.lastIndexOf("run: node") < job.indexOf("actions/upload-artifact@"), "nenhum teste depois do artefato");
  assert.doesNotMatch(job, /continue-on-error|if: always\(\)/);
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
