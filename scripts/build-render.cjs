/* eslint-disable @typescript-eslint/no-require-imports */
// Build enxuto do Render (`npm run build:render`, docs/DEPLOY_ENXUTO_20261230.md). Testes, lint e `tsc` ficam no CI do
// GitHub: em 30/12/2026 eles ocupavam cerca de 24 dos 32 min de cada build do Render, pagos por minuto. Aqui só o que
// produz ou confere o que vai ao ar. O `next build` continua checando os tipos.
// Só publicar commit aprovado por `node scripts/ci-arvore-verde.cjs --sha <sha>`: este script não sabe se o CI passou.
//
// O Render guarda a pasta inteira do build como cache e a devolve no build seguinte; ela tinha chegado a 11 GiB em staging
// (o Render cancela o build acima de 16 GiB de disco). Por isso a saída anterior sai antes e o cache do Next sai depois.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { rodarBuild } = require("./build-producao.cjs");

const raiz = path.resolve(__dirname, "..");

function rodarScript(argumentos) {
  const resultado = spawnSync(process.execPath, argumentos, { cwd: raiz, stdio: "inherit" });
  if (resultado.error) throw resultado.error;
  return resultado.status ?? 1;
}

const apagar = (relativo) => fs.rmSync(path.join(raiz, relativo), { recursive: true, force: true });

function etapasDoBuildRender({ rodar = rodarScript, build = rodarBuild, remover = apagar } = {}) {
  return [
    ["Worker de PDF atualizado", () => rodar(["scripts/gerar-pdf-worker.cjs", "--check"])],
    ["Remover a saída do build anterior", () => { remover(".next"); return 0; }],
    ["Build de produção", () => build()],
    ["Leitura de PDF no asset de produção", () => rodar(["scripts/verificar-pdf-worker-build.cjs"])],
    ["Remover o cache do Next", () => { remover(path.join(".next", "cache")); return 0; }],
  ];
}

// Para na primeira falha e devolve o código dela.
function principal(dependencias, registrar = console.log) {
  for (const [nome, executar] of etapasDoBuildRender(dependencias)) {
    registrar(`\n=== ${nome} ===`);
    const codigo = executar();
    if (codigo !== 0) return codigo;
  }
  registrar("\nPASS build do Render. Testes, lint e tsc são do CI deste commit.");
  return 0;
}

module.exports = { etapasDoBuildRender, principal };
if (require.main === module) process.exit(principal());
