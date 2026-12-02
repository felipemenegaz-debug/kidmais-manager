/* eslint-disable @typescript-eslint/no-require-imports */
// `npm run build` (package.json). Production roda `npm run check:v1:static && npm run build`: o segundo `next build`
// precisa do mesmo teto de heap do check (02/12/2026, dep-dc7ou4jlkjfs73bhlg80 e dep-dc7pqih7lnhs73fv2dig caíram sem
// memória em "Running TypeScript ..."). NODE_OPTIONS vale em Linux e Windows sem dependência nova. O ambiente fica
// intacto (travas e identidade do deploy incluídas); só o teto entra, e um --max-old-space-size já presente é preservado.
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { comHeap } = require("./regressao-v1-estatica.cjs");

const raiz = path.resolve(__dirname, "..");

function ambienteDoBuild(base = process.env) {
  return { ...base, NODE_OPTIONS: comHeap(base.NODE_OPTIONS) };
}

// Devolve o código de saída do `next build`; argumentos extras (`npm run build -- --webpack`) são repassados.
function rodarBuild(extras = [], base = process.env, executar = spawnSync) {
  const resultado = executar(process.execPath, [require.resolve("next/dist/bin/next"), "build", ...extras], {
    cwd: raiz,
    env: ambienteDoBuild(base),
    stdio: "inherit",
  });
  if (resultado.error) throw resultado.error;
  return resultado.status ?? 1;
}

module.exports = { ambienteDoBuild, rodarBuild };
if (require.main === module) process.exit(rodarBuild(process.argv.slice(2)));
