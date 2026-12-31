/* eslint-disable @typescript-eslint/no-require-imports */
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { arquivosDoCheckEstatico } = require("./regressao-v1-selecao.cjs");

const raiz = path.resolve(__dirname, "..");

// Travas de produto lidas de process.env não podem mudar o resultado dos testes: o build do Render roda este check com
// as variáveis do serviço. Com ASSINATURA_AVISOS_EMAIL=ligado no web, testes com banco simulado passavam a executar o
// gancho dos avisos (SAVEPOINT não modelado) e o build falhava (03/11/2026). Os testes dos avisos passam a trava
// explicitamente; aqui ela é sempre removida.
// IDENTIDADE_OTP_EMAIL_RESERVA (12/11/2026): ligada no web, mudaria os canais e o health nos testes da identidade.
// PLANO_FINANCEIRO_AUTOMATICO_ENABLED (07/12/2026): ligada no web, os testes de assinatura com banco simulado passariam
// a executar o gancho do plano automático (SAVEPOINT não modelado). Os testes do plano passam a chave explicitamente.
const TRAVAS_FORA_DOS_TESTES = Object.freeze(["ASSINATURA_AVISOS_EMAIL", "IDENTIDADE_OTP_EMAIL_RESERVA", "PLANO_FINANCEIRO_AUTOMATICO_ENABLED"]);
// A identidade do deploy também fica fora dos testes. A trava de cobrança (lib/assinatura/trava-cobranca.ts) fecha
// quando RENDER_SERVICE_ID é o web de production ou KIDMAIS_DEPLOY_ENV=production; no build de production, testes que
// exercitam a cobrança com banco simulado recebiam COBRANCA_TRAVADA e o deploy dep-dbqtpqmtlv9c739hcr4g falhou
// (12/11/2026). Os testes da trava passam o ambiente explicitamente. Só os testes perdem essas chaves; o build não.
const IDENTIDADE_DO_DEPLOY = Object.freeze(["RENDER", "RENDER_SERVICE_ID", "KIDMAIS_DEPLOY_ENV"]);
// Heap dos processos de teste (15/11/2026): a guarda estática de salão (lib/agenda/guarda-salao-estatica.test.ts) monta o
// programa TypeScript do repositório inteiro e passou de 2 GB; no build do Render o heap padrão do Node é 2 GB e o teste caiu
// com "JavaScript heap out of memory" (dep-dbse5agae00c73es56i0, dep-dbsf3c3l550s7389mdl0, dep-dbsfa48n74is739n2pr0).
// Só o limite sobe; quem usa pouco continua usando pouco. Um NODE_OPTIONS já existente é preservado.
// TypeScript e build (02/12/2026): o `next build` passou a cair em "Running TypeScript ..." depois de "✓ Compiled
// successfully", com o heap perto de 2 GB (dep-dc7ou4jlkjfs73bhlg80 e dep-dc7pqih7lnhs73fv2dig; um deploy entre eles
// passou, estava no limite). As etapas "TypeScript" e "Build de produção" recebem o mesmo teto, com a identidade do deploy
// intacta. O `npm run build` de production usa o mesmo teto por scripts/build-producao.cjs. O nome ficou para não quebrar
// quem importa (lib/agenda/guarda-salao-estatica.test.ts).
// 4 GB (03/12/2026): o aviso de 85% da guarda disparou (estimativa de 2.605 MiB em staging, 2.613 na #639, contra 2.611).
// Pico real medido da análise: cerca de 2.550 MiB com teto de 3 GB e 2.560 com teto de 4 GB, ou seja, o teto maior não
// aumenta o consumo. O build do Render (pipeline Starter: 2 CPU e 8 GB) roda um arquivo de teste por vez e as etapas em
// sequência, então 4 GB de heap cabem com folga. O teto só vale para o build e os testes; o `next start` não passa por aqui.
const HEAP_DOS_TESTES_MB = 4096;
function comHeap(nodeOptions = "") {
  if (/--max-old-space-size=/.test(nodeOptions)) return nodeOptions;
  return `${nodeOptions} --max-old-space-size=${HEAP_DOS_TESTES_MB}`.trim();
}
function ambienteDosTestes(base = process.env, { semIdentidadeDoDeploy = false, heap = semIdentidadeDoDeploy } = {}) {
  const env = { ...base, NEXT_TELEMETRY_DISABLED: "1" };
  for (const chave of TRAVAS_FORA_DOS_TESTES) delete env[chave];
  if (semIdentidadeDoDeploy) for (const chave of IDENTIDADE_DO_DEPLOY) delete env[chave];
  if (heap) env.NODE_OPTIONS = comHeap(env.NODE_OPTIONS);
  return env;
}

// Lotes (24/12/2026): o Windows recusa linha de comando acima de 32.767 caracteres e a lista de testes chegou lá
// (ENAMETOOLONG com 783 arquivos). Só no Windows ela é dividida, na mesma ordem; no CI e no Render continua uma chamada.
const MAXIMO_DA_LINHA = process.platform === "win32" ? 24_000 : Infinity;
function lotesDeTestes(testes, maximo = MAXIMO_DA_LINHA) {
  const lotes = [[]];
  let tamanho = 0;
  for (const teste of testes) {
    if (lotes.at(-1).length && tamanho + teste.length + 1 > maximo) { lotes.push([]); tamanho = 0; }
    lotes.at(-1).push(teste);
    tamanho += teste.length + 1;
  }
  return lotes;
}

// O Node roda "CPUs - 1" arquivos de teste por vez: um só no CI do GitHub (2 CPUs), onde cada arquivo é um processo curto.
// Dois por vez, em 2 núcleos, baixaram a amostra de 101 arquivos de 111 s para 72 s (30/12/2026); três não ajudaram.
function concorrenciaDosTestes(cpus = os.availableParallelism()) {
  return cpus <= 2 ? ["--test-concurrency=2"] : [];
}

// As etapas do check, em ordem. Função pura (só monta nome, argumentos e opções) para o teste conferir quem recebe o teto.
function etapasDoCheck(testes, maximo, cpus) {
  const lotes = lotesDeTestes(testes, maximo);
  return [
    { nome: "Worker de PDF atualizado", argumentos: ["scripts/gerar-pdf-worker.cjs", "--check"], opcoes: {} },
    ...lotes.map((lote, i) => ({
      nome: lotes.length === 1 ? "Testes unitários V1" : `Testes unitários V1 (${i + 1} de ${lotes.length})`,
      argumentos: ["--experimental-strip-types", "--test", ...concorrenciaDosTestes(cpus), ...lote], opcoes: { semIdentidadeDoDeploy: true },
    })),
    { nome: "Harness staging — somente mocks, sem rede/banco", argumentos: ["--test", "scripts/staging-smoke/smoke.test.mjs"], opcoes: { semIdentidadeDoDeploy: true } },
    { nome: "Lint", argumentos: [path.join(path.dirname(require.resolve("eslint/package.json")), "bin", "eslint.js"), "."], opcoes: {} },
    { nome: "TypeScript", argumentos: [require.resolve("typescript/lib/tsc.js"), "--noEmit"], opcoes: { heap: true } },
    { nome: "Build de produção", argumentos: [require.resolve("next/dist/bin/next"), "build"], opcoes: { heap: true } },
    { nome: "Leitura de PDF no asset de produção", argumentos: ["scripts/verificar-pdf-worker-build.cjs"], opcoes: {} },
  ];
}

function executar(nome, argumentos, opcoes = {}) {
  console.log(`\n=== ${nome} ===`);
  const resultado = spawnSync(process.execPath, argumentos, {
    cwd: raiz,
    env: ambienteDosTestes(process.env, opcoes),
    stdio: "inherit",
  });
  if (resultado.error) throw resultado.error;
  if (resultado.status !== 0) process.exit(resultado.status ?? 1);
}

// Exportado para scripts/regressao-v1-estatica.test.cjs travar o heap dos testes (15/11/2026) e do TypeScript/build
// (02/12/2026), e para scripts/build-producao.cjs reutilizar o teto; o check só roda como programa principal.
module.exports = { HEAP_DOS_TESTES_MB, ambienteDosTestes, comHeap, concorrenciaDosTestes, etapasDoCheck };
if (require.main === module) principal();

function principal() {
  // O filho já usa a raiz como cwd. Caminhos relativos evitam ENAMETOOLONG em worktrees Windows profundas.
  const testes = arquivosDoCheckEstatico(raiz).map(arquivo => path.relative(raiz, arquivo));

  for (const etapa of etapasDoCheck(testes)) executar(etapa.nome, etapa.argumentos, etapa.opcoes);

  console.log("\nPASS regressão estática V1: testes, lint, TypeScript e build aprovados.");
}
