/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * check:v1:postgres (D3) — suítes `*.postgres.test.ts` no cluster descartável, de forma reproduzível:
 *   1. opt-in explícito e lista de suítes (sem opt-in: recusa antes de qualquer conexão);
 *   2. cada suíte declara o estado de que precisa (regressao-v1-selecao.cjs: ESTADO_POSTGRES);
 *   3. a receita (regressao-v1-postgres-receita.cjs) prova a identidade do cluster e recria, do schema vazio,
 *      os modelos desses estados;
 *   4. uma suíte por vez: os bancos de trabalho são removidos e restaurados do modelo declarado, a suíte roda
 *      isolada e, ao terminar, não pode deixar conexão aberta; suíte que não termina no limite falha.
 * DATABASE_URL e PG* nunca participam; a porta segue a mesma autorização literal das suítes.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const guardaSalao = require("./guarda-salao-harness.cjs");
const {
  listarTestesPostgres,
  exigirOptInDescartavel,
  exigirListaPostgres,
  estadoDaSuite,
  ambienteDaSuite,
  filtrarSuites,
  parteDaRodada,
  variavelDeConexaoHerdada,
} = require("./regressao-v1-selecao.cjs");
const falhasConhecidas = require("./regressao-v1-postgres-falhas.cjs");

// Antes de qualquer conexão (inclusive a da receita, neste processo): nenhuma configuração herdada do driver.
for (const nome of Object.keys(process.env)) if (variavelDeConexaoHerdada(nome)) delete process.env[nome];

const raiz = path.resolve(__dirname, "..");
const LIMITE_POR_SUITE_MS = 15 * 60 * 1000;

function recusar(erro) {
  console.error(erro instanceof Error ? erro.message : String(erro));
  process.exit(1);
}

let planos;
try {
  exigirOptInDescartavel(process.env);
  // Uma execução por estado: o declarado e, quando houver, os de `tambem` (mesma suíte em outra etapa do schema).
  planos = filtrarSuites(exigirListaPostgres(listarTestesPostgres(raiz)).flatMap((arquivo) => {
    const estado = estadoDaSuite(raiz, arquivo);
    return [estado, ...(estado.tambem ?? []).map((modelo) => ({ ...estado, descartavel: modelo }))].map((e) => ({ arquivo, estado: e }));
  }), process.env);
  // CI (01/12/2026): KIDMAIS_POSTGRES_PARTE="k/n" roda uma parte da rodada (depois de KIDMAIS_POSTGRES_SOMENTE).
  planos = parteDaRodada(planos, process.env);
} catch (erro) {
  recusar(erro);
}

/**
 * Ambiente da suíte: explícito (ambienteDaSuite); o alvo da 054 só para a suíte que o declara. Liberar agenda com mais de
 * um salão (rev. 6–7): o preload da guarda dinâmica entra por NODE_OPTIONS (também nos subprocessos) e grava o registro
 * da suíte em `registro`.
 */
function ambiente(estado, porta, banco, registro, registroLimpeza) {
  // Barras normais: no NODE_OPTIONS a barra invertida é tratada como escape (o caminho tem espaços e vai entre aspas).
  const preload = path.join(__dirname, "guarda-salao-preload.cjs").replace(/\\/g, "/");
  const base = ambienteDaSuite(process.env, estado, porta, banco);
  return { ...base, NODE_OPTIONS: `${base.NODE_OPTIONS ?? ""} --require "${preload}"`.trim(), KIDMAIS_GUARDA_SALAO_ARQUIVO: registro,
    KIDMAIS_LIMPEZA_REGISTRO: registroLimpeza };
}

// Falhas da limpeza das conexões (ROLLBACK/unlock em encerrarDescartavel), registradas pela suíte com fase e SQLSTATE.
// Só aparecem no resumo: não mudam a situação da suíte, e a leitura nunca lança (lib/comercial/registro-limpeza.cjs).
const { lerLimpeza, resumoLimpeza } = require("../lib/comercial/registro-limpeza.cjs");
const PASTA_GUARDA = fs.mkdtempSync(path.join(os.tmpdir(), "kidmais-guarda-salao-"));

async function conexoesDeTrabalho(admin, bancos) {
  for (let tentativa = 0; tentativa < 40; tentativa++) {
    const r = await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = ANY($1::text[]) AND pid <> pg_backend_pid()", [bancos]);
    if (r.rows[0].n === 0) return 0;
    await new Promise((fim) => setTimeout(fim, 50));
  }
  return (await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = ANY($1::text[])", [bancos])).rows[0].n;
}

async function principal() {
  const receita = require("./regressao-v1-postgres-receita.cjs");
  const [trabalho] = receita.TRABALHO;
  const parte = process.env.KIDMAIS_POSTGRES_PARTE ? ` — parte ${process.env.KIDMAIS_POSTGRES_PARTE}` : "";
  console.log(`\n=== PostgreSQL descartável (${planos.length} arquivos${parte}) ===`);
  const { porta, admin } = await receita.conectarAdmin(process.env);
  const resultados = [];
  const ordensDeTeste = [];
  const ordensDeAplicador = [];
  const escritas = [];
  const ordensOk = new Map();
  const semGuardaAplicada = [];
  try {
    const modelos = [...new Set(planos.flatMap((p) => [p.estado.descartavel, p.estado.rollback].filter(Boolean)))];
    const inicioModelos = Date.now();
    for (const modelo of modelos) {
      const inicioModelo = Date.now();
      await receita.construirModelo(admin, porta, modelo);
      console.log(`modelo ${modelo} construído em ${Math.round((Date.now() - inicioModelo) / 1000)}s`);
    }
    console.log(`${modelos.length} modelo(s) construído(s) em ${Math.round((Date.now() - inicioModelos) / 1000)}s`);
    for (const { arquivo, estado } of planos) {
      for (const banco of receita.TRABALHO) await receita.removerBanco(admin, banco);
      await receita.restaurar(admin, trabalho, estado.descartavel);
      if (estado.rollback) await receita.restaurar(admin, "kidmais_pacotes_v1_rollback", estado.rollback);
      // Guarda dinâmica (só no cluster descartável): gatilhos kidmais_teste_* nos bancos de trabalho desta suíte, não no
      // modelo, para que `semGuardaSalao` (suítes que comparam o retrato do catálogo com o staging) valha só para ela.
      const semGuarda = estado.semGuardaSalao?.modelos.includes(estado.descartavel) ? estado.semGuardaSalao.motivo : null;
      if (semGuarda) {
        console.log(`guarda de escritores de salão NÃO instalada nesta suíte: ${semGuarda}`);
        semGuardaAplicada.push({ suite: estado.relativo, modelo: estado.descartavel, motivo: semGuarda });
      } else {
        for (const banco of [trabalho, ...(estado.rollback ? ["kidmais_pacotes_v1_rollback"] : [])]) {
          const cliente = await receita.conectar(porta, banco);
          try { await guardaSalao.instalar(cliente); } finally { await cliente.end(); }
        }
      }
      const descricao = `${estado.relativo} [${estado.descartavel}${estado.rollback ? ` + ${estado.rollback}` : ""}]`;
      console.log(`\n--- ${descricao}`);
      const inicio = Date.now();
      const registro = path.join(PASTA_GUARDA, `${resultados.length}.jsonl`);
      const registroLimpeza = path.join(PASTA_GUARDA, `${resultados.length}-limpeza.jsonl`);
      // Relatório JUnit por execução (além do spec na saída): a falha conhecida é reconhecida por teste e mensagem.
      const junit = path.join(PASTA_GUARDA, `${resultados.length}.junit.xml`);
      const r = spawnSync(process.execPath, ["--experimental-strip-types", "--test", "--test-reporter=spec", "--test-reporter-destination=stdout",
        "--test-reporter=junit", `--test-reporter-destination=${junit}`, arquivo], {
        cwd: raiz,
        env: ambiente(estado, porta, trabalho, registro, registroLimpeza),
        stdio: "inherit",
        timeout: estado.limiteMs ?? LIMITE_POR_SUITE_MS,
      });
      const abertas = await conexoesDeTrabalho(admin, receita.TRABALHO);
      const eventos = guardaSalao.lerRegistro(registro);
      const problemas = eventos.some((e) => e.tipo === "PRELOAD") ? guardaSalao.avaliar(eventos) : ["registro da guarda ausente (preload não carregou)"];
      for (const p of problemas) console.error(`GUARDA ${estado.relativo}: ${p}`);
      // Rodada 3: ordens de aplicador de migration anterior à 114 (auditadas no preload) ficam numa lista à parte.
      ordensDeTeste.push(...eventos.filter((e) => e.tipo === "ORDEM" && !e.producao && e.emissor !== "APLICADOR_MIGRACAO").map((e) => ({ suite: estado.relativo, ...e })));
      ordensDeAplicador.push(...eventos.filter((e) => e.tipo === "ORDEM" && e.emissor === "APLICADOR_MIGRACAO").map((e) => ({ suite: estado.relativo, ...e })));
      for (const e of eventos.filter((x) => x.tipo === "ORDEM_OK")) {
        const k = e.quadros.join(" < ") || "(sem quadro de produção)";
        const atual = ordensOk.get(k) ?? { n: 0, suites: new Set() };
        atual.n += 1; atual.suites.add(estado.relativo); ordensOk.set(k, atual);
      }
      escritas.push(...eventos.filter((e) => e.tipo === "ESCRITA").map((e) => ({ suite: estado.relativo, marca: e.marca.replace(/:[0-9a-f]{32}$/, ""), tabela: e.tabela, valor: e.valor })));
      const situacaoBase = r.error?.code === "ETIMEDOUT" ? "NÃO TERMINOU NO LIMITE" : r.error ? `ERRO ${r.error.code ?? r.error.message}` : r.status !== 0 ? "FALHOU" : abertas ? `DEIXOU ${abertas} CONEXÃO(ÕES) ABERTA(S)` : problemas.length ? `GUARDA: ${problemas.length} violação(ões)` : "OK";
      const limpeza = lerLimpeza(registroLimpeza);
      for (const f of limpeza) console.error(`LIMPEZA ${estado.relativo}: ${f.fase} ${f.sqlstate ?? "sem SQLSTATE"} ${f.mensagem}`);
      // Falha conhecida só vale para processo que terminou sozinho, sem conexão aberta e sem violação da guarda.
      const casos = fs.existsSync(junit) ? falhasConhecidas.lerJunit(fs.readFileSync(junit, "utf8")) : null;
      const situacao = abertas || problemas.length ? situacaoBase
        : falhasConhecidas.classificar({ situacao: situacaoBase, casos, suite: estado.relativo, modelo: estado.descartavel }).situacao;
      const falhasDoJunit = (casos ?? []).filter((c) => c.situacao === "falhou").map((c) => ({ teste: c.teste, mensagem: c.mensagem.split("\n")[0].slice(0, 300) }));
      resultados.push({ descricao, suite: estado.relativo, modelo: estado.descartavel, situacao, segundos: Math.round((Date.now() - inicio) / 1000), limpeza,
        testes: casos ? casos.length : null, falhas: falhasDoJunit });
    }
  } finally {
    await admin.end();
  }
  // Fase 0: o que a guarda viu (escritas por marca; ordens fora do padrão originadas no próprio teste), para o pacote.
  const contagem = new Map();
  for (const e of escritas) { const k = `${e.marca} → ${e.tabela} (${e.valor})`; contagem.set(k, (contagem.get(k) ?? 0) + 1); }
  const relatorio = { escritas: Object.fromEntries([...contagem].sort()), ordensDeTeste, ordensDeAplicador, semGuardaSalao: semGuardaAplicada,
    ordensOk: Object.fromEntries([...ordensOk].sort().map(([k, v]) => [k, { n: v.n, suites: [...v.suites].sort() }])) };
  const destino = process.env.KIDMAIS_GUARDA_RELATORIO ?? path.join(PASTA_GUARDA, "relatorio.json");
  fs.writeFileSync(destino, JSON.stringify(relatorio, null, 1));
  console.log(`guarda de escritores de salão: ${escritas.length} escritas marcadas, ${ordensDeTeste.length} ordens fora do padrão em código de teste, ${ordensDeAplicador.length} de aplicador de migration anterior à 114; relatório ${destino}`);
  console.log("\n=== Resumo PostgreSQL descartável ===");
  for (const r of resultados) console.log(`${r.situacao === "OK" ? "ok  " : r.situacao === "FALHA CONHECIDA" ? "conh " : "FALHA"} ${r.descricao} — ${r.situacao} (${r.segundos}s)${r.limpeza.length ? ` · limpeza: ${r.limpeza.length} falha(s) (${resumoLimpeza(r.limpeza)})` : ""}`);
  const comLimpeza = resultados.filter((r) => r.limpeza.length);
  console.log(`limpeza das conexões: ${comLimpeza.reduce((n, r) => n + r.limpeza.length, 0)} falha(s) em ${comLimpeza.length} arquivo(s), pelo registro; sem reprovar. Falha ao gravar o registro aparece só no stderr (LIMPEZA_DESCARTAVEL_FALHOU).`);
  for (const r of resultados) {
    for (const f of r.falhas) console.log(`  ${r.situacao === "FALHA CONHECIDA" ? "conhecida" : "falha"} ${r.descricao} :: ${f.teste} :: ${f.mensagem}`);
  }
  // Resultado por execução em JSON (tempo, situação, falhas do JUnit), para o relatório da rodada e o resumo do CI.
  if (process.env.KIDMAIS_POSTGRES_RESULTADOS) fs.writeFileSync(process.env.KIDMAIS_POSTGRES_RESULTADOS, JSON.stringify(resultados, null, 1));
  const conhecidas = resultados.filter((r) => r.situacao === "FALHA CONHECIDA");
  if (conhecidas.length) {
    console.log(`falhas conhecidas (lista em scripts/regressao-v1-postgres-falhas.cjs; não reprovam): ${conhecidas.length} — ${conhecidas.map((r) => r.descricao).join("; ")}`);
  }
  const falhas = resultados.filter((r) => !falhasConhecidas.aprovada(r.situacao));
  if (falhas.length) {
    console.error(`\nFALHA suíte PostgreSQL descartável: ${falhas.length} de ${resultados.length} arquivos.`);
    process.exit(1);
  }
  console.log(`\nPASS suíte PostgreSQL descartável: ${resultados.length} arquivos, cada um no estado declarado${conhecidas.length ? ` (${conhecidas.length} com falha conhecida)` : ""}.`);
}

principal().catch(recusar);
