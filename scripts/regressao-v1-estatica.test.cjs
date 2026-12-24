/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const {
  BANCO,
  OPT_IN,
  arquivosDoCheckEstatico,
  exigirListaPostgres,
  exigirOptInDescartavel,
  listarTestesEstaticos,
  listarTestesPostgres,
} = require("./regressao-v1-selecao.cjs");

const raiz = path.resolve(__dirname, "..");

const TITULOS = [
  "escopo comercial declarado no postgres descartável",
  "remediação de pacotes no postgres descartável",
  "atribuição controlada da Kidmais no postgres descartável",
  "catálogo HG-8 no postgres descartável",
  "ciclo da empresa no postgres descartável",
  "estrutura de tenant da 043 no postgres descartável",
  "ciclo da membership no postgres descartável",
  "provisionamento sintético no postgres descartável",
  "prova de tenant no postgres descartável",
];

test("o check estático não seleciona o postgres descartável", () => {
  const estaticos = listarTestesEstaticos(raiz);
  const postgres = listarTestesPostgres(raiz);
  const plano = arquivosDoCheckEstatico(raiz);
  const fonte = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-estatica.cjs"), "utf8");
  const pacote = JSON.parse(fs.readFileSync(path.join(raiz, "package.json"), "utf8"));

  assert.equal(pacote.scripts["check:v1:static"], "node scripts/regressao-v1-estatica.cjs");
  assert.match(fonte, /arquivosDoCheckEstatico\(raiz\)/);
  assert.equal(fonte.includes('.endsWith(".test.ts")'), false);
  assert.ok(postgres.length >= TITULOS.length);
  assert.equal(estaticos.some((arquivo) => arquivo.endsWith(".postgres.test.ts")), false);
  assert.equal(plano.some((arquivo) => arquivo.endsWith(".postgres.test.ts")), false);
  assert.equal(plano.includes(path.join(raiz, "scripts", "regressao-v1-estatica.test.cjs")), true);

  for (const arquivo of postgres) {
    assert.equal(estaticos.includes(arquivo), false, arquivo);
    assert.equal(plano.includes(arquivo), false, arquivo);
    const texto = fs.readFileSync(arquivo, "utf8");
    assert.match(texto, /postgres-descartavel/);
  }

  for (const arquivo of estaticos) {
    const texto = fs.readFileSync(arquivo, "utf8");
    assert.equal(texto.includes("postgres-descartavel"), false, arquivo);
    assert.equal(texto.includes("55498"), false, arquivo);
  }
});

test("a suíte dedicada reúne os testes do postgres descartável", () => {
  const postgres = listarTestesPostgres(raiz);
  const fonteRunner = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-postgres.cjs"), "utf8");
  const pacote = JSON.parse(fs.readFileSync(path.join(raiz, "package.json"), "utf8"));
  const corpus = postgres.map((arquivo) => fs.readFileSync(arquivo, "utf8")).join("\n");

  assert.equal(pacote.scripts["check:v1:postgres"], "node scripts/regressao-v1-postgres.cjs");
  assert.ok(fonteRunner.indexOf("exigirOptInDescartavel(process.env)") >= 0);
  assert.ok(
    fonteRunner.indexOf("exigirOptInDescartavel(process.env)")
      < fonteRunner.indexOf("spawnSync("),
  );
  exigirListaPostgres(postgres);
  for (const titulo of TITULOS) {
    assert.equal(corpus.includes(`test("${titulo}"`), true, titulo);
  }
});

test("sem opt-in a suíte dedicada falha fechada e não conecta", () => {
  assert.throws(() => exigirOptInDescartavel({}));
  assert.throws(() => exigirOptInDescartavel({ DATABASE_URL: `postgresql://nao-usar@127.0.0.1:55498/${BANCO}` }));
  assert.throws(() => exigirOptInDescartavel({ [OPT_IN]: "kidmais_pacotes_v1_rollback" }));
  assert.throws(() => exigirOptInDescartavel({
    [OPT_IN]: `postgresql://kidmais_descartavel@127.0.0.1:55498/${BANCO}`,
  }));
  assert.equal(
    exigirOptInDescartavel({
      [OPT_IN]: BANCO,
      DATABASE_URL: "postgresql://nao-usar@db.example/kidmais_manager",
    }),
    BANCO,
  );
  assert.throws(() => exigirListaPostgres([]));

  const env = { ...process.env, DATABASE_URL: `postgresql://nao-usar@127.0.0.1:55498/${BANCO}` };
  delete env[OPT_IN];
  const resultado = spawnSync(process.execPath, ["scripts/regressao-v1-postgres.cjs"], {
    cwd: raiz,
    env,
    encoding: "utf8",
  });
  const saida = `${resultado.stdout ?? ""}\n${resultado.stderr ?? ""}`;
  assert.notEqual(resultado.status, 0);
  assert.match(saida, /DATABASE_URL não autoriza/);
  assert.equal(saida.includes("# tests"), false);
  assert.equal(saida.includes("# pass"), false);
  assert.equal(saida.includes("escopo comercial declarado"), false);
  assert.equal(saida.includes("ECONNREFUSED"), false);
});

test("D3: toda suíte PostgreSQL declara um estado da receita; o runner restaura por suíte e não herda banco", async () => {
  const { ESTADO_POSTGRES, estadoDaSuite } = require("./regressao-v1-selecao.cjs");
  const receita = require("./regressao-v1-postgres-receita.cjs");
  const relativas = listarTestesPostgres(raiz).map((arquivo) => path.relative(raiz, arquivo).split(path.sep).join("/")).sort();
  assert.deepEqual(relativas, Object.keys(ESTADO_POSTGRES).sort(), "declaração exata: nenhuma suíte sem estado, nenhum estado órfão");
  for (const [suite, estado] of Object.entries(ESTADO_POSTGRES)) {
    assert.ok(receita.MODELOS[estado.descartavel], `${suite}: estado ${estado.descartavel}`);
    if (estado.rollback) assert.ok(receita.MODELOS[estado.rollback], `${suite}: estado ${estado.rollback}`);
    for (const extra of estado.tambem ?? []) assert.ok(receita.MODELOS[extra], `${suite}: estado ${extra}`);
    for (const extra of estado.modelosExtras ?? []) assert.ok(receita.MODELOS[extra], `${suite}: modelo extra ${extra}`);
  }
  assert.deepEqual({ ate: receita.MODELOS["062"].ate, sem: receita.MODELOS["062"].sem }, { ate: "062", sem: [] }, "etapa 062 = inventário inteiro até a 062");
  assert.throws(() => estadoDaSuite(raiz, path.join(raiz, "lib", "nova", "nova.postgres.test.ts")), /sem estado declarado/);
  // Fidelidade 3b (Astra r3): as suítes de comportamento da área também rodam sobre a 160; link do cliente: também sobre a 161, e o mapa da guarda e a exportação rodam nas duas e na 162 (atribuição de anúncios).
  assert.deepEqual(ESTADO_POSTGRES["lib/guarda/mapa-dados.postgres.test.ts"], { descartavel: "162", tambem: ["160", "161", "165-sem-161", "165-161-depois", "165-161-164-depois", "177", "177-ordem-production", "166", "176"] });
  // Ordem real de production (17/12/2026): a 161 aplicada depois da 162, da 163 e da 165.
  assert.deepEqual([receita.MODELOS["165-sem-161"].sem, receita.MODELOS["165-161-depois"].sem, receita.MODELOS["165-161-depois"].depois], [["098", "161", "164"], ["098", "164"], ["161"]]);
  // A 164 por último, sobre a 161: a suíte da migration parte do banco sem ela; as de comportamento rodam nas duas pontas.
  assert.deepEqual([receita.MODELOS["165-161-164-depois"].sem, receita.MODELOS["165-161-164-depois"].depois], [["098"], ["161", "164"]]);
  // A 177 parte da 165 e do banco de production de hoje (161 e 164 aplicadas depois da 165).
  assert.deepEqual(ESTADO_POSTGRES["lib/comercial/migration-177.postgres.test.ts"], { descartavel: "165", tambem: ["165-161-164-depois"] });
  // A ordem do inventário (a do runner), não a do nome: a 166 e a 176 chegam depois da 177.
  const inventario = [...(await import("./production/check-migrations.mjs")).approvedFiles];
  for (const [modelo, fim] of [["165-161-164-depois", ["165", "161", "164"]], ["177", ["164", "165", "173", "177"]], ["177-ordem-production", ["165", "161", "164", "177", "173"]],
    ["166", ["165", "161", "164", "177", "173", "166"]], ["176", ["165", "161", "164", "177", "173", "166", "176"]]]) {
    assert.deepEqual(receita.listaDoModelo(receita.MODELOS[modelo], inventario).slice(-fim.length).map((a) => a.split("_")[1]), fim, `ordem efetiva do modelo ${modelo}`);
  }
  // Recorte do Pix das festas: a 166 parte do banco de production de hoje; o prazo (176) roda também sem ela.
  assert.equal(ESTADO_POSTGRES["lib/pagamentos/pix/parcela/migration-166.postgres.test.ts"].descartavel, "177-ordem-production");
  assert.deepEqual(ESTADO_POSTGRES["lib/pagamentos/pix/prazo-quitacao.postgres.test.ts"], { descartavel: "176", tambem: ["166", "177-ordem-production"] });
  assert.deepEqual(ESTADO_POSTGRES["lib/contratos/migration-164.postgres.test.ts"], { descartavel: "162", tambem: ["165-161-depois"] });
  assert.deepEqual(ESTADO_POSTGRES["lib/contratos/services/contrato-com-assinaturas.postgres.test.ts"], { descartavel: "164", tambem: ["162", "165-161-depois", "165-161-164-depois"] });
  assert.ok(ESTADO_POSTGRES["lib/exportacao/exportacao.postgres.test.ts"].tambem.includes("165-161-164-depois"), "exportação na ordem final de production");
  assert.ok(ESTADO_POSTGRES["lib/area-familia/migration-161.postgres.test.ts"].tambem.includes("165-sem-161"), "a 161 sobre a 165");
  for (const suite of ["area-familia/area-familia", "area-familia/link-cliente", "guarda/mapa-dados", "exportacao/exportacao"]) {
    for (const modelo of ["165-sem-161", "165-161-depois"]) assert.ok(ESTADO_POSTGRES[`lib/${suite}.postgres.test.ts`].tambem.includes(modelo), `${suite} em ${modelo}`);
  }
  // Contrato com assinaturas (164): a exportação também roda nela.
  for (const modelo of ["160", "161", "162", "164", "177", "177-ordem-production", "166", "176"]) assert.ok(ESTADO_POSTGRES["lib/exportacao/exportacao.postgres.test.ts"].tambem.includes(modelo), `exportação sobre a ${modelo}`);
  for (const suite of ["area-familia", "leitura", "acoes", "varias-festas", "festas-passadas"]) {
    assert.ok(ESTADO_POSTGRES[`lib/area-familia/${suite}.postgres.test.ts`].tambem.includes("160"), `${suite} sobre a 160`);
    assert.ok(ESTADO_POSTGRES[`lib/area-familia/${suite}.postgres.test.ts`].tambem.includes("161"), `${suite} sobre a 161`);
  }
  assert.deepEqual({ ate: receita.MODELOS.atual.ate, sem: receita.MODELOS.atual.sem }, { ate: "057", sem: ["055a", "055b", "055c", "055d"] }, "estado atual = inventário até a 057 sem a 055a–d (autorização própria)");
  const runner = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-postgres.cjs"), "utf8");
  assert.match(runner, /receita\.construirModelo\(admin, porta, modelo\)/, "modelos recriados do schema vazio a cada execução");
  assert.match(runner, /for \(const banco of receita\.TRABALHO\) await receita\.removerBanco\(admin, banco\);/, "bancos de trabalho removidos antes de cada suíte");
  assert.match(runner, /receita\.restaurar\(admin, trabalho, estado\.descartavel\)/);
  // 01/12/2026 (CI PostgreSQL): os únicos argumentos a mais são os reporters (spec na saída, JUnit em arquivo próprio).
  assert.match(runner, /\["--experimental-strip-types", "--test", "--test-reporter=spec", "--test-reporter-destination=stdout",\s+"--test-reporter=junit", `--test-reporter-destination=\$\{junit\}`, arquivo\]/, "uma suíte por processo");
  assert.match(runner, /timeout: estado\.limiteMs \?\? LIMITE_POR_SUITE_MS,/, "suíte que não termina falha, não trava o gate");
  // Limite próprio (D-LAN-4 r2, G-VAZIO): sempre finito e no máximo 60 min; o padrão segue valendo para as demais.
  for (const [suite, estado] of Object.entries(ESTADO_POSTGRES)) {
    if ("limiteMs" in estado) assert.ok(Number.isInteger(estado.limiteMs) && estado.limiteMs > 0 && estado.limiteMs <= 60 * 60 * 1000, `${suite}: limiteMs finito`);
  }
  assert.match(runner, /conexoesDeTrabalho\(admin, receita\.TRABALHO\)/, "suíte que deixa conexão aberta falha");
  assert.equal(runner.includes("--test-force-exit"), false, "sem encerramento forçado");
});

test("D3: a receita usa a mesma autorização de porta das suítes e recusa banco fora da lista", async () => {
  const receita = require("./regressao-v1-postgres-receita.cjs");
  const { portaDescartavel } = require("../lib/comercial/alvo-descartavel.ts");
  const resultado = (fn, env) => { try { return fn(env); } catch { return "RECUSA"; } };
  for (const env of [
    {},
    { KIDMAIS_DESCARTAVEL_PORTA: "55521", KIDMAIS_DESCARTAVEL_AUTORIZACAO: "127.0.0.1:55521/kidmais_pacotes_v1_descartavel" },
    { KIDMAIS_DESCARTAVEL_PORTA: "55521" },
    { KIDMAIS_DESCARTAVEL_PORTA: "55521", KIDMAIS_DESCARTAVEL_AUTORIZACAO: "127.0.0.1:55521/kidmais_manager" },
    { KIDMAIS_DESCARTAVEL_PORTA: "80", KIDMAIS_DESCARTAVEL_AUTORIZACAO: "127.0.0.1:80/kidmais_pacotes_v1_descartavel" },
    { DATABASE_URL: "postgresql://x@db.example:5432/kidmais_manager", PGPORT: "5432" },
  ]) assert.equal(resultado(receita.portaAutorizada, env), resultado(portaDescartavel, env), JSON.stringify(env));
  const consultas = [];
  const falso = { query: async (sql) => { consultas.push(sql); return { rows: [] }; } };
  await assert.rejects(receita.removerBanco(falso, "kidmais_manager"), /recusado/);
  await assert.rejects(receita.restaurar(falso, "kidmais_manager", "atual"), /recusada/);
  await assert.rejects(receita.restaurar(falso, "kidmais_pacotes_v1_descartavel", "inexistente"), /recusada/);
  assert.deepEqual(consultas, [], "nenhum SQL antes da recusa");
  const fonte = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-postgres-receita.cjs"), "utf8");
  assert.match(fonte, /current_setting\('cluster_name'\)/, "identidade do cluster provada antes de escrever");
  assert.match(fonte, /EXISTS \(SELECT 1 FROM pg_database WHERE lower\(datname\) = \$1\) AS tem_real/, "cluster com o banco real é recusado");
  assert.equal(/DATABASE_URL|process\.env\.PG/.test(fonte.replace(/DATABASE_URL e PG\* nunca participam/g, "")), false, "sem destino genérico");
});

test("D3: cada suíte recebe ambiente explícito — sem DATABASE_URL/PG* herdados, porta 55498 repassada com a autorização literal", async () => {
  const { ambienteDaSuite, filtrarSuites } = require("./regressao-v1-selecao.cjs");
  const receita = require("./regressao-v1-postgres-receita.cjs");
  const { portaDescartavel, exigirAmbienteSemConexaoHerdada } = require("../lib/comercial/alvo-descartavel.ts");
  const herdado = {
    DATABASE_URL: "postgresql://x@db.example:5432/kidmais_manager", PGHOST: "db.example", PGPORT: "5432", PGUSER: "real", PGDATABASE: "kidmais_manager",
    PGPASSWORD: "x", PGPASSFILE: "C:/pgpass.conf", PGOPTIONS: "-c search_path=outro", PGSERVICE: "real", PGSERVICEFILE: "C:/pg_service.conf",
    PGSYSCONFDIR: "C:/pg", PGSSLMODE: "disable", PGAPPNAME: "x", KIDMAIS_054_PG_HOST: "db.example", PATH: "mantido",
  };
  const env = ambienteDaSuite(herdado, {}, 55498, "kidmais_pacotes_v1_descartavel");
  assert.equal(env.KIDMAIS_POSTGRES_MODELO, undefined, "sem estado declarado, sem modelo");
  assert.equal(ambienteDaSuite(herdado, { descartavel: "b14-P4" }, 55498, "kidmais_pacotes_v1_descartavel").KIDMAIS_POSTGRES_MODELO, "b14-P4");
  assert.deepEqual(Object.keys(env).filter((k) => k === "DATABASE_URL" || /^PG/i.test(k) || k.startsWith("KIDMAIS_054_")), [], "nada herdado do driver nem alvo da 054");
  assert.equal(env.PATH, "mantido");
  assert.equal(env.KIDMAIS_DESCARTAVEL_PORTA, "55498");
  assert.equal(env.KIDMAIS_DESCARTAVEL_AUTORIZACAO, "127.0.0.1:55498/kidmais_pacotes_v1_descartavel");
  assert.equal(portaDescartavel(env), 55498, "a suíte chega a 55498 pela autorização explícita, não por PGPORT nem padrão");
  assert.equal(receita.portaAutorizada(env), 55498);
  assert.doesNotThrow(() => exigirAmbienteSemConexaoHerdada(env));
  assert.throws(() => exigirAmbienteSemConexaoHerdada({ PGOPTIONS: "-c x=y" }), /configuração de conexão herdada \(PGOPTIONS\)/);
  const e054 = ambienteDaSuite(herdado, { alvo054: true }, 55498, "kidmais_pacotes_v1_descartavel");
  assert.equal(e054.KIDMAIS_054_AUTORIZACAO, "127.0.0.1:55498/kidmais_pacotes_v1_descartavel");
  // Conectores: tudo explícito e nenhuma senha carregada.
  const conector = fs.readFileSync(path.join(raiz, "lib", "comercial", "postgres-descartavel.ts"), "utf8");
  assert.match(conector, /exigirAmbienteSemConexaoHerdada\(\);\s+const portaAutorizada = portaDescartavel\(\);/);
  assert.match(conector, /host: "127\.0\.0\.1",\s+port: portaAutorizada,\s+user: "kidmais_descartavel",\s+database,\s+password: senhaRecusada,/);
  await assert.rejects(require("../lib/comercial/alvo-descartavel.ts").senhaRecusada(), /nenhuma credencial é carregada/);
  assert.match(fs.readFileSync(path.join(raiz, "lib", "fechamentos", "postgres-descartavel-054.ts"), "utf8"), /password: senhaRecusada,/);
  assert.match(fs.readFileSync(path.join(raiz, "lib", "pagamentos", "gates-c2.postgres.test.ts"), "utf8"), /new pg\.Pool\(\{ host: "127\.0\.0\.1", port: porta, user: "kidmais_descartavel", database: "kidmais_pacotes_v1_descartavel", password: senhaRecusada,/);
  const runner = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-postgres.cjs"), "utf8");
  assert.match(runner, /for \(const nome of Object\.keys\(process\.env\)\) if \(variavelDeConexaoHerdada\(nome\)\) delete process\.env\[nome\];/, "o próprio runner limpa antes de conectar");
  // Repetição de suítes pertinentes só com caminhos exatos declarados.
  const planos = [{ estado: { relativo: "lib/a.postgres.test.ts" } }, { estado: { relativo: "lib/b.postgres.test.ts" } }];
  assert.equal(filtrarSuites(planos, {}).length, 2);
  assert.throws(() => filtrarSuites(planos, { KIDMAIS_POSTGRES_SOMENTE: "lib/inexistente.postgres.test.ts" }), /suíte desconhecida/);
});

test("isolamento: o conector exige opt-in antes de abrir conexão e confere a identidade antes de qualquer SQL; suítes não abrem conexão própria sem ele", () => {
  const conector = fs.readFileSync(path.join(raiz, "lib", "comercial", "postgres-descartavel.ts"), "utf8");
  const corpo = conector.slice(conector.indexOf("export async function conectarDescartavel("));
  assert.ok(corpo.indexOf("exigirOptInDescartavel()") >= 0 && corpo.indexOf("exigirOptInDescartavel()") < corpo.indexOf("new pg.Client("), "opt-in antes do socket");
  assert.match(corpo, /current_setting\('cluster_name'\)/);
  assert.match(corpo, /addr !== "127\.0\.0\.1" \|\| papel !== PAPEL_DESCARTAVEL \|\| cluster !== PAPEL_DESCARTAVEL/);
  const alvo = fs.readFileSync(path.join(raiz, "lib", "comercial", "alvo-descartavel.ts"), "utf8");
  assert.doesNotMatch(alvo, /return PORTA_PADRAO;/, "sem porta padrão implícita");
  for (const arquivo of listarTestesPostgres(raiz)) {
    const fonte = fs.readFileSync(arquivo, "utf8");
    const proprio = fonte.search(/new pg\.(Client|Pool)\(|new (Client|Pool)\(/);
    if (proprio < 0) continue;
    const guardado = Math.min(...["conectarDescartavel(", "conectar054("].map((g) => fonte.indexOf(g)).filter((i) => i >= 0));
    assert.ok(Number.isFinite(guardado) && guardado < proprio, `${arquivo}: conexão própria sem passar antes pelo conector guardado`);
  }
  // O orquestrador do cluster sintético não repassa nenhum *DATABASE_URL às suítes.
  assert.match(fs.readFileSync(path.join(raiz, "scripts", "pg-descartavel-061.cjs"), "utf8"), /variavelDeConexaoHerdada\(nome\) \|\| \/DATABASE_URL\$\/i\.test\(nome\)/);
  const env = require("./regressao-v1-selecao.cjs").ambienteDaSuite({ KIDMAIS_HOMOLOGACAO_DATABASE_URL: "x" }, {}, 55498, "kidmais_pacotes_v1_descartavel");
  assert.equal(env.KIDMAIS_POSTGRES_DESCARTAVEL, "kidmais_pacotes_v1_descartavel", "opt-in explícito por suíte");
});

// Heap dos testes (15/11/2026): a guarda estática de salão passou de 2 GB e o build do Render caiu sem memória
// (dep-dbsf3c3l550s7389mdl0). O teto está no runner; estes testes impedem que uma refatoração o tire sem ninguém ver.
test("heap: os passos de teste sobem o teto para HEAP_DOS_TESTES_MB e preservam um NODE_OPTIONS explícito", () => {
  const runner = require("./regressao-v1-estatica.cjs");
  assert.ok(runner.HEAP_DOS_TESTES_MB >= 4096, "o teto não pode voltar abaixo de 4 GB (03/12/2026)");
  const teto = `--max-old-space-size=${runner.HEAP_DOS_TESTES_MB}`;
  assert.equal(runner.ambienteDosTestes({}, { semIdentidadeDoDeploy: true }).NODE_OPTIONS, teto);
  assert.equal(runner.ambienteDosTestes({ NODE_OPTIONS: "--enable-source-maps" }, { semIdentidadeDoDeploy: true }).NODE_OPTIONS, `--enable-source-maps ${teto}`);
  assert.equal(runner.ambienteDosTestes({ NODE_OPTIONS: "--max-old-space-size=6144" }, { semIdentidadeDoDeploy: true }).NODE_OPTIONS, "--max-old-space-size=6144");
  // Sem opção, a etapa não recebe o teto (worker de PDF, lint, leitura do asset).
  assert.equal(runner.ambienteDosTestes({}).NODE_OPTIONS, undefined);
  // Só os dois passos de teste do check tiram a identidade do deploy.
  const etapas = runner.etapasDoCheck(["a.test.ts"]);
  assert.deepEqual(etapas.filter((etapa) => etapa.opcoes.semIdentidadeDoDeploy).map((etapa) => etapa.nome), [
    "Testes unitários V1",
    "Harness staging — somente mocks, sem rede/banco",
  ]);
  const fonte = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-estatica.cjs"), "utf8");
  assert.ok(fonte.includes("for (const etapa of etapasDoCheck(testes)) executar(etapa.nome, etapa.argumentos, etapa.opcoes);"), "o check executa as etapas da função pura");
  assert.ok(fonte.includes("if (require.main === module) principal();"), "o check só roda como programa principal");
});

// Heap do TypeScript e do build (02/12/2026): o `next build` caiu sem memória em "Running TypeScript ..." com o heap
// padrão de 2 GB do Render (dep-dc7ou4jlkjfs73bhlg80, dep-dc7pqih7lnhs73fv2dig).
test("heap: TypeScript e Build de produção recebem o teto e conservam identidade do deploy e travas do build", () => {
  const runner = require("./regressao-v1-estatica.cjs");
  const teto = `--max-old-space-size=${runner.HEAP_DOS_TESTES_MB}`;
  const etapas = runner.etapasDoCheck(["a.test.ts"]);
  const ambienteDe = (nome, base) => runner.ambienteDosTestes(base, etapas.find((etapa) => etapa.nome === nome).opcoes);
  assert.deepEqual(etapas.map((etapa) => etapa.nome), [
    "Worker de PDF atualizado",
    "Testes unitários V1",
    "Harness staging — somente mocks, sem rede/banco",
    "Lint",
    "TypeScript",
    "Build de produção",
    "Leitura de PDF no asset de produção",
  ]);
  const comTeto = etapas.filter((etapa) => ambienteDe(etapa.nome, {}).NODE_OPTIONS === teto).map((etapa) => etapa.nome);
  assert.deepEqual(comTeto, ["Testes unitários V1", "Harness staging — somente mocks, sem rede/banco", "TypeScript", "Build de produção"]);
  assert.deepEqual(etapas.find((etapa) => etapa.nome === "Build de produção").argumentos.slice(-1), ["build"]);
  assert.deepEqual(etapas.find((etapa) => etapa.nome === "TypeScript").argumentos.slice(-1), ["--noEmit"]);
  const deploy = { RENDER: "true", RENDER_SERVICE_ID: "srv-x", KIDMAIS_DEPLOY_ENV: "production", ASSINATURA_AVISOS_EMAIL: "ligado" };
  for (const nome of ["TypeScript", "Build de produção"]) {
    const env = ambienteDe(nome, deploy);
    assert.equal(env.RENDER, "true", nome);
    assert.equal(env.RENDER_SERVICE_ID, "srv-x", nome);
    assert.equal(env.KIDMAIS_DEPLOY_ENV, "production", nome);
    // As travas de produto continuam fora de todas as etapas, como antes.
    assert.equal(env.ASSINATURA_AVISOS_EMAIL, undefined, nome);
    assert.equal(env.NODE_OPTIONS, teto, nome);
    assert.equal(ambienteDe(nome, { NODE_OPTIONS: "--max-old-space-size=6144" }).NODE_OPTIONS, "--max-old-space-size=6144", nome);
    assert.equal(ambienteDe(nome, { NODE_OPTIONS: "--enable-source-maps" }).NODE_OPTIONS, `--enable-source-maps ${teto}`, nome);
  }
});

test("heap: npm run build passa por scripts/build-producao.cjs, que aplica o teto sem mexer no ambiente e repassa o código de saída", () => {
  const runner = require("./regressao-v1-estatica.cjs");
  const build = require("./build-producao.cjs");
  const pacote = JSON.parse(fs.readFileSync(path.join(raiz, "package.json"), "utf8"));
  assert.equal(pacote.scripts.build, "node scripts/build-producao.cjs");
  const teto = `--max-old-space-size=${runner.HEAP_DOS_TESTES_MB}`;
  const base = { RENDER: "true", RENDER_SERVICE_ID: "srv-x", KIDMAIS_DEPLOY_ENV: "production", ASSINATURA_AVISOS_EMAIL: "ligado", IDENTIDADE_OTP_EMAIL_RESERVA: "ligado" };
  assert.deepEqual(build.ambienteDoBuild(base), { ...base, NODE_OPTIONS: teto }, "ambiente intacto: só o teto entra");
  assert.equal(build.ambienteDoBuild({ NODE_OPTIONS: "--max-old-space-size=6144" }).NODE_OPTIONS, "--max-old-space-size=6144");
  const chamadas = [];
  const falso = (comando, argumentos, opcoes) => { chamadas.push({ comando, argumentos, opcoes }); return { status: 7 }; };
  assert.equal(build.rodarBuild(["--webpack"], base, falso), 7, "código de saída repassado");
  assert.equal(build.rodarBuild([], base, () => ({ status: null })), 1, "morte por sinal vira falha");
  assert.throws(() => build.rodarBuild([], base, () => ({ error: new Error("spawn falhou") })), /spawn falhou/);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].comando, process.execPath);
  assert.deepEqual(chamadas[0].argumentos.slice(1), ["build", "--webpack"]);
  assert.match(chamadas[0].argumentos[0], /next[\\/]dist[\\/]bin[\\/]next$/);
  assert.equal(chamadas[0].opcoes.stdio, "inherit");
  assert.equal(chamadas[0].opcoes.cwd, raiz);
  assert.deepEqual(chamadas[0].opcoes.env, { ...base, NODE_OPTIONS: teto });
});

test("heap: o arquivo de teste que o node --test executa recebe o teto de verdade", () => {
  // O runner chama `node --test`, que roda cada arquivo de teste num processo próprio (neto do runner). O teto precisa
  // chegar a esse processo, onde a guarda roda.
  const runner = require("./regressao-v1-estatica.cjs");
  const pasta = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "kidmais-heap-"));
  try {
    const saida = path.join(pasta, "limite.txt");
    const arquivo = path.join(pasta, "limite.test.cjs");
    fs.writeFileSync(arquivo, [
      "const fs = require(\"node:fs\");",
      "const test = require(\"node:test\");",
      "test(\"limite\", () => fs.writeFileSync(process.env.LIMITE_SAIDA, String(require(\"node:v8\").getHeapStatistics().heap_size_limit)));",
      "",
    ].join("\n"));
    const base = { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", LIMITE_SAIDA: saida };
    const env = runner.ambienteDosTestes(base, { semIdentidadeDoDeploy: true });
    const filho = spawnSync(process.execPath, ["--test", arquivo], { env, encoding: "utf8" });
    assert.equal(filho.status, 0, filho.stdout + filho.stderr);
    const limiteMb = Number(fs.readFileSync(saida, "utf8")) / 2 ** 20;
    // heap_size_limit = old space (o teto) + young generation (~192 MiB no Node 24). A faixa estreita impede que o heap
    // padrão da máquina (4 GiB aqui, 2 GiB no Render) passe por acaso.
    assert.ok(limiteMb >= runner.HEAP_DOS_TESTES_MB && limiteMb <= runner.HEAP_DOS_TESTES_MB + 512,
      `limite no arquivo de teste ${Math.round(limiteMb)} MiB fora do teto de ${runner.HEAP_DOS_TESTES_MB} MiB`);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("Astra r1 (P3): a 135 que falha dentro do BEGIN dela mostra o erro original (ROLLBACK antes do RESET do portão)", async () => {
  const receita = require("./regressao-v1-postgres-receita.cjs");
  const enviados = [];
  let abortada = false;
  const falso = {
    async query(texto) {
      enviados.push(/^\s*(SET|RESET|ROLLBACK)/.test(texto) ? texto : "<migration>");
      if (abortada && !/^ROLLBACK/.test(texto)) throw new Error("current transaction is aborted");
      if (/^ROLLBACK/.test(texto)) { abortada = false; return {}; }
      if (!/^\s*(SET|RESET)/.test(texto)) { abortada = true; throw new Error("erro original da migration"); }
      return {};
    },
  };
  await assert.rejects(receita.aplicarMigration(falso, "20261123_135_whatsapp_consumo_mensal.sql", () => []), /erro original da migration/);
  assert.deepEqual(enviados, ["SET kidmais.portao_135 = 'deploy-novo-live-sem-gravador-antigo'", "<migration>", "ROLLBACK", "RESET kidmais.portao_135"]);
  // 160 (Astra r1 da fidelidade 3b): o mesmo portão de deploy, com o nome e o valor dela.
  enviados.length = 0;
  abortada = false;
  await assert.rejects(receita.aplicarMigration(falso, "20261213_160_lembrete_aniversario.sql", () => []), /erro original da migration/);
  assert.deepEqual(enviados, ["SET kidmais.portao_160 = 'codigo-com-assinatura-160-live'", "<migration>", "ROLLBACK", "RESET kidmais.portao_160"]);
  // 161 (Astra r2 do link do cliente): idem.
  enviados.length = 0;
  await assert.rejects(receita.aplicarMigration(falso, "20261214_161_area_familia_link_cliente.sql", () => []), /erro original da migration/);
  assert.deepEqual(enviados, ["SET kidmais.portao_161 = 'codigo-com-inventario-161-live'", "<migration>", "ROLLBACK", "RESET kidmais.portao_161"]);
  // 163 (ocupação por festa): idem.
  enviados.length = 0;
  await assert.rejects(receita.aplicarMigration(falso, "20261216_163_ocupa_por_festa.sql", () => []), /erro original da migration/);
  assert.deepEqual(enviados, ["SET kidmais.portao_163 = 'codigo-com-conjunto-163-live'", "<migration>", "ROLLBACK", "RESET kidmais.portao_163"]);
});
