/* eslint-disable @typescript-eslint/no-require-imports */
// Portão do deploy: o CI aprovou exatamente este conteúdo? (docs/DEPLOY_ENXUTO_20261230.md)
//
//   node scripts/ci-verde.cjs --sha <sha completo>   antes do deploy: o commit que vai ao ar
//   node scripts/ci-verde.cjs --pr <número>          antes do merge: a PR foi testada sobre a ponta atual da base
//
// Sai 0 só com prova; dúvida, resposta incompleta ou erro sai 1. A prova vem das execuções do ci.yml no GitHub:
//   1. push em staging: a última execução deste SHA terminou com sucesso;
//   2. merge de PR (production não tem CI de push): a última execução da ponta da PR terminou com sucesso e o merge que ela
//      testou tem os mesmos arquivos deste commit. O SHA testado vem no título da execução (`run-name` do ci.yml), e só vale
//      se o ci.yml da ponta já escreve esse título. Se a base andou depois do CI, os arquivos diferem e o portão recusa.
const { execFileSync } = require("node:child_process");

const REPOSITORIO = "felipemenegaz-debug/kidmais-manager";
const WORKFLOW = ".github/workflows/ci.yml";
const SHA = /^[0-9a-f]{40}$/;
const TITULO = "\nrun-name: ${{ github.sha }} ";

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

/** A execução mais recente do CI para o SHA e o evento, só se ela e o job `ci` terminaram com sucesso. Campo faltando = erro. */
async function ultimaVerde(api, sha, evento) {
  const filtro = evento === "push" ? "&branch=staging" : "";
  const { workflow_runs: lista, total_count: total } = await api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=${evento}${filtro}&per_page=100`);
  if (!Array.isArray(lista) || total !== lista.length) throw new Error("lista de execuções incompleta");
  for (const run of lista) {
    if (run.head_sha !== sha || run.event !== evento || run.path !== WORKFLOW || !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_number)
      || typeof run.head_repository?.full_name !== "string" || (evento === "push" && run.head_branch !== "staging")) throw new Error("execução do CI sem identificação completa");
  }
  const [ultima] = lista.filter((run) => run.head_repository.full_name === REPOSITORIO).sort((a, b) => b.run_number - a.run_number);
  if (!ultima || ultima.status !== "completed" || ultima.conclusion !== "success") return null;
  const { jobs } = await api(`actions/runs/${ultima.id}/jobs?filter=latest&per_page=100`);
  const doCi = Array.isArray(jobs) ? jobs.filter((job) => job.name === "ci") : [];
  return doCi.length === 1 && doCi[0].conclusion === "success" ? ultima : null;
}

/** O ci.yml deste commit põe o SHA testado no título? Sem isso, o título é texto livre da PR. */
async function tituloConfiavel(api, sha) {
  const arquivo = await api(`contents/${WORKFLOW}?ref=${sha}`);
  if (arquivo.encoding !== "base64" || typeof arquivo.content !== "string") throw new Error("ci.yml não conferido no GitHub");
  return Buffer.from(arquivo.content, "base64").toString("utf8").replace(/\r\n/g, "\n").includes(TITULO);
}

/** Última execução verde da ponta da PR e o merge que ela testou, ou null. */
async function mergeTestado(api, ponta) {
  const run = await ultimaVerde(api, ponta, "pull_request");
  if (!run || !(await tituloConfiavel(api, ponta))) return null;
  const testado = /^([0-9a-f]{40}) /.exec(run.display_title ?? "")?.[1];
  if (!testado) return null;
  const merge = await lerCommit(api, testado);
  return merge.pais.length === 2 && merge.pais[1] === ponta ? { run, merge } : null;
}

/** Devolve a execução que aprovou o conteúdo do commit, ou null. */
async function execucaoVerde(api, sha) {
  const commit = await lerCommit(api, sha);
  const push = await ultimaVerde(api, sha, "push");
  if (push) return push;
  if (commit.pais.length !== 2) return null;
  const prova = await mergeTestado(api, commit.pais[1]);
  return prova?.merge.arvore === commit.arvore && (await tituloConfiavel(api, sha)) ? prova.run : null;
}

/** Devolve a execução que aprovou a PR sobre a ponta atual da base, ou null. */
async function prVerde(api, numero) {
  if (!/^[1-9]\d{0,6}$/.test(numero)) throw new Error("informe o número da PR");
  const pr = await api(`pulls/${numero}`);
  if (pr.state !== "open" || !SHA.test(pr.head?.sha ?? "") || !/^[\w./-]+$/.test(pr.base?.ref ?? "")) throw new Error("PR fechada ou não conferida no GitHub");
  const base = await api(`git/ref/heads/${pr.base.ref}`);
  if (!SHA.test(base.object?.sha ?? "")) throw new Error("ponta da base não conferida no GitHub");
  const prova = await mergeTestado(api, pr.head.sha);
  return prova?.merge.pais[0] === base.object.sha ? prova.run : null;
}

function tokenLocal(env = process.env) {
  return env.GITHUB_TOKEN || env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

async function principal(argumentos, { env = process.env, api, registrar = console.log } = {}) {
  const [modo, alvo] = argumentos;
  const conferir = { "--sha": execucaoVerde, "--pr": prVerde }[modo];
  if (argumentos.length !== 2 || !conferir) {
    registrar("Uso: node scripts/ci-verde.cjs --sha <sha completo> | --pr <número>");
    return 1;
  }
  const [oQue, proibido] = modo === "--sha" ? [`o conteúdo de ${alvo}`, "Não publicar."] : [`a PR ${alvo} sobre a ponta atual da base`, "Não juntar: atualize a branch com a base e espere o CI."];
  try {
    const verde = await conferir(api ?? criarApi(tokenLocal(env)), alvo);
    registrar(verde ? `PASS: o CI aprovou ${oQue} (${verde.html_url})` : `FAIL: nenhum CI verde para ${oQue}. ${proibido}`);
    return verde ? 0 : 1;
  } catch (erro) {
    registrar(`FAIL: não foi possível conferir (${erro.message}). ${proibido}`);
    return 1;
  }
}

module.exports = { principal, REPOSITORIO, WORKFLOW };
if (require.main === module) principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; });
