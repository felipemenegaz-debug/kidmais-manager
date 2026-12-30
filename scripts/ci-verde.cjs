/* eslint-disable @typescript-eslint/no-require-imports */
// Portão do deploy: o CI aprovou exatamente o conteúdo deste commit? (docs/DEPLOY_ENXUTO_20261230.md)
//
//   node scripts/ci-verde.cjs --sha <sha completo>   sai 0 só se aprovado; qualquer dúvida ou erro sai 1
//
// Vale uma destas provas, lida das execuções do ci.yml no GitHub:
//   1. push em staging: a última execução deste SHA terminou com sucesso;
//   2. merge de PR (production não tem CI de push): a última execução da ponta da PR terminou com sucesso e o merge que ela
//      testou tem os mesmos arquivos deste commit. O SHA testado vem no título da execução (`run-name` do ci.yml). Se a base
//      andou depois do CI, os arquivos diferem e o portão recusa.
const { execFileSync } = require("node:child_process");

const REPOSITORIO = "felipemenegaz-debug/kidmais-manager";
const WORKFLOW = ".github/workflows/ci.yml";
const SHA = /^[0-9a-f]{40}$/;

function criarApi(token, buscar = fetch) {
  return async (caminho) => {
    const resposta = await buscar(`https://api.github.com/repos/${REPOSITORIO}/${caminho}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!resposta.ok) throw new Error(`GitHub respondeu ${resposta.status} em ${caminho.split("?")[0]}`);
    return resposta.json();
  };
}

async function lerCommit(api, sha) {
  if (!SHA.test(sha)) throw new Error("informe o SHA completo, com 40 caracteres");
  const commit = await api(`git/commits/${sha}`);
  if (commit.sha !== sha || !SHA.test(commit.tree?.sha ?? "") || !Array.isArray(commit.parents)) throw new Error("commit não conferido no GitHub");
  return { arvore: commit.tree.sha, pais: commit.parents.map((pai) => pai.sha) };
}

/** A execução mais recente do CI para o SHA e o evento, só se ela e o job `ci` terminaram com sucesso. */
async function ultimaVerde(api, sha, evento) {
  const { workflow_runs: lista } = await api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=${evento}&per_page=100`);
  if (!Array.isArray(lista)) throw new Error("lista de execuções inválida");
  const [ultima] = lista
    .filter((run) => run.head_sha === sha && run.event === evento && run.path === WORKFLOW && run.head_repository?.full_name === REPOSITORIO
      && (evento !== "push" || run.head_branch === "staging"))
    .sort((a, b) => b.run_number - a.run_number);
  if (!ultima || ultima.status !== "completed" || ultima.conclusion !== "success") return null;
  const { jobs } = await api(`actions/runs/${ultima.id}/jobs?filter=latest&per_page=100`);
  const doCi = Array.isArray(jobs) ? jobs.filter((job) => job.name === "ci") : [];
  return doCi.length === 1 && doCi[0].conclusion === "success" ? ultima : null;
}

/** Devolve a execução que aprovou o conteúdo do commit, ou null. */
async function execucaoVerde(api, sha) {
  const commit = await lerCommit(api, sha);
  const push = await ultimaVerde(api, sha, "push");
  if (push) return push;
  if (commit.pais.length !== 2) return null;
  const ponta = commit.pais[1];
  const pr = await ultimaVerde(api, ponta, "pull_request");
  const testado = /^([0-9a-f]{40}) /.exec(pr?.display_title ?? "")?.[1];
  if (!testado) return null;
  const merge = await lerCommit(api, testado);
  return merge.pais.length === 2 && merge.pais[1] === ponta && merge.arvore === commit.arvore ? pr : null;
}

function tokenLocal(env = process.env) {
  return env.GITHUB_TOKEN || env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

async function principal(argumentos, { env = process.env, api, registrar = console.log } = {}) {
  if (argumentos.length !== 2 || argumentos[0] !== "--sha") {
    registrar("Uso: node scripts/ci-verde.cjs --sha <sha completo>");
    return 2;
  }
  try {
    const verde = await execucaoVerde(api ?? criarApi(tokenLocal(env)), argumentos[1]);
    registrar(verde ? `PASS: o CI aprovou o conteúdo de ${argumentos[1]} (${verde.html_url})` : `FAIL: nenhum CI verde para o conteúdo de ${argumentos[1]}. Não publicar.`);
    return verde ? 0 : 1;
  } catch (erro) {
    registrar(`FAIL: não foi possível conferir (${erro.message}). Não publicar.`);
    return 1;
  }
}

module.exports = { execucaoVerde, principal, REPOSITORIO, WORKFLOW };
if (require.main === module) principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; });
