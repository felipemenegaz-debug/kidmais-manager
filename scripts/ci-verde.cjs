/* eslint-disable @typescript-eslint/no-require-imports */
// Portão do deploy: o CI aprovou exatamente este commit? (docs/DEPLOY_ENXUTO_20261230.md)
//
//   node scripts/ci-verde.cjs --sha <sha completo>
//
// Uma pergunta só, numa consulta só: a última execução de push do ci.yml para este commit terminou com sucesso?
// Sai 0 só com essa prova. Sem execução, em andamento, com falha, resposta incompleta ou erro: sai 1.
// O CI de PR não conta: ele testa a PR com a base daquela hora, não o commit que vai ao ar.
const { execFileSync } = require("node:child_process");

const REPOSITORIO = "felipemenegaz-debug/kidmais-manager";
const WORKFLOW = ".github/workflows/ci.yml";
const BRANCHES = ["staging", "production"];

function criarApi(token, buscar = fetch) {
  return async (caminho) => {
    const resposta = await buscar(`https://api.github.com/repos/${REPOSITORIO}/${caminho}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!resposta.ok) throw new Error(`GitHub respondeu ${resposta.status}`);
    return resposta.json();
  };
}

/** Devolve a última execução de push do commit se ela terminou com sucesso, ou null. Resposta que não dá para conferir é erro. */
async function execucaoVerde(api, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("informe o SHA completo, com 40 caracteres");
  const { workflow_runs: lista, total_count: total } = await api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=100`);
  if (!Array.isArray(lista) || total !== lista.length) throw new Error("lista de execuções incompleta");
  for (const run of lista) {
    if (run.head_sha !== sha || run.event !== "push" || run.path !== WORKFLOW || !BRANCHES.includes(run.head_branch)
      || run.head_repository?.full_name !== REPOSITORIO || !Number.isSafeInteger(run.run_number)) throw new Error("execução do CI sem identificação completa");
  }
  const [ultima] = lista.sort((a, b) => b.run_number - a.run_number);
  return ultima?.status === "completed" && ultima.conclusion === "success" ? ultima : null;
}

function tokenLocal(env = process.env) {
  return env.GITHUB_TOKEN || env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

async function principal(argumentos, { env = process.env, api, registrar = console.log } = {}) {
  const [modo, sha] = argumentos;
  if (argumentos.length !== 2 || modo !== "--sha") {
    registrar("Uso: node scripts/ci-verde.cjs --sha <sha completo>");
    return 1;
  }
  try {
    const verde = await execucaoVerde(api ?? criarApi(tokenLocal(env)), sha);
    registrar(verde ? `PASS: o CI aprovou ${sha} (${verde.html_url})` : `FAIL: a última execução de push para ${sha} não terminou com sucesso, ou não existe. Não publicar.`);
    return verde ? 0 : 1;
  } catch (erro) {
    registrar(`FAIL: não foi possível conferir (${erro.message}). Não publicar.`);
    return 1;
  }
}

module.exports = { principal, REPOSITORIO, WORKFLOW };
if (require.main === module) principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; });
