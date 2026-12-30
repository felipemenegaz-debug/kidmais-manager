/* eslint-disable @typescript-eslint/no-require-imports */
// O CI já aprovou exatamente este conteúdo? (docs/DEPLOY_ENXUTO_20261230.md)
//
// O job `ci` aprovado guarda um artefato `ci-verde-<árvore>`, em que a árvore é o hash git de todos os arquivos. O merge de
// uma PR cuja base não andou tem a mesma árvore que o CI testou, com outro SHA. Só vale artefato do ci.yml deste
// repositório cuja execução inteira terminou com sucesso.
//
//   node scripts/ci-arvore-verde.cjs --sha <sha completo>   portão do deploy: sai 0 só se aprovado; qualquer dúvida sai 1
//   node scripts/ci-arvore-verde.cjs --no-ci                no workflow: grava ja_verde/arvore em GITHUB_OUTPUT; em dúvida, roda o CI
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const REPOSITORIO = "felipemenegaz-debug/kidmais-manager";
const WORKFLOW = ".github/workflows/ci.yml";
const SHA = /^[0-9a-f]{40}$/;
const nomeDoArtefato = (arvore) => `ci-verde-${arvore}`;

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

/** Devolve a execução que aprovou a árvore, ou null. */
async function execucaoVerde(api, arvore) {
  if (!SHA.test(arvore)) throw new Error("árvore inválida");
  const nome = nomeDoArtefato(arvore);
  const { artifacts = [] } = await api(`actions/artifacts?name=${nome}&per_page=100`);
  for (const artefato of artifacts) {
    const id = artefato.workflow_run?.id;
    if (artefato.name !== nome || artefato.expired || !Number.isSafeInteger(id)) continue;
    const execucao = await api(`actions/runs/${id}`);
    if (execucao.path === WORKFLOW && execucao.status === "completed" && execucao.conclusion === "success"
      && execucao.head_repository?.full_name === REPOSITORIO) return execucao;
  }
  return null;
}

async function arvoreDoCommit(api, sha) {
  if (!SHA.test(sha)) throw new Error("informe o SHA completo, com 40 caracteres");
  const commit = await api(`git/commits/${sha}`);
  if (commit.sha !== sha || !SHA.test(commit.tree?.sha ?? "")) throw new Error("commit não conferido no GitHub");
  return commit.tree.sha;
}

function tokenLocal(env = process.env) {
  return env.GITHUB_TOKEN || env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

async function principal(argumentos, { env = process.env, api, registrar = console.log, arvoreAtual } = {}) {
  if (argumentos.length === 1 && argumentos[0] === "--no-ci") {
    const arvore = arvoreAtual ?? execFileSync("git", ["rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
    let verde = null;
    try {
      verde = await execucaoVerde(api ?? criarApi(env.GITHUB_TOKEN), arvore);
    } catch (erro) {
      registrar(`Consulta falhou (${erro.message}); o CI roda inteiro.`);
    }
    registrar(verde ? `Conteúdo já aprovado em ${verde.html_url}` : "Conteúdo ainda não aprovado: o CI roda inteiro.");
    fs.appendFileSync(env.GITHUB_OUTPUT, `ja_verde=${Boolean(verde)}\narvore=${arvore}\n`);
    return 0;
  }
  if (argumentos.length === 2 && argumentos[0] === "--sha") {
    try {
      const chamar = api ?? criarApi(tokenLocal(env));
      const verde = await execucaoVerde(chamar, await arvoreDoCommit(chamar, argumentos[1]));
      registrar(verde ? `PASS: CI verde para o conteúdo de ${argumentos[1]} (${verde.html_url})` : `FAIL: nenhum CI verde para o conteúdo de ${argumentos[1]}. Não publicar.`);
      return verde ? 0 : 1;
    } catch (erro) {
      registrar(`FAIL: não foi possível conferir (${erro.message}). Não publicar.`);
      return 1;
    }
  }
  registrar("Uso: --sha <sha completo> | --no-ci");
  return 2;
}

module.exports = { execucaoVerde, nomeDoArtefato, principal, REPOSITORIO, WORKFLOW };
if (require.main === module) principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; });
