/* eslint-disable @typescript-eslint/no-require-imports */
// Rodada PostgreSQL no CI (01/12/2026): partes da rodada, leitura do JUnit e lista de falhas conhecidas. Sem banco.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const os = require("node:os");

const raiz = path.resolve(__dirname, "..");
const { parteDaRodada, modelosDaRodada, filtrarSuites, ESTADO_POSTGRES, listarTestesPostgres, estadoDaSuite } = require("./regressao-v1-selecao.cjs");
const { FALHAS_CONHECIDAS, lerJunit, classificar, aprovada } = require("./regressao-v1-postgres-falhas.cjs");

// A lista de falhas conhecidas só diminui: aumentar este teto é decisão de Felipe, visível no diff deste teste.
// 12 em 01/12/2026: falhas da base cd76b0bd medidas na rodada completa local (docs/CI_POSTGRES.md, seção 13).
// 11 em 01/12/2026: mapa-dados [130] saiu (operacao_migration_tentativas classificada em lib/guarda/mapa-dados.ts).
// 10 em 01/12/2026: sem-fonte [082] saiu (o teste passa o node:crypto real, como os vizinhos desde eb38e563).
// 4 em 02/12/2026: candidata-dormente-b19 (105) saiu nos 6 modelos (rota de conexões e falhasDisponiveis de a924a75d).
// 2 em 02/12/2026: comprovante-096 [089] saiu (teste 4 espera a identidade real dos textos legais R-5; o 5 dependia dele).
const TETO = 2;

function planosReais() {
  return listarTestesPostgres(raiz).flatMap((arquivo) => {
    const estado = estadoDaSuite(raiz, arquivo);
    return [estado, ...(estado.tambem ?? []).map((modelo) => ({ ...estado, descartavel: modelo }))].map((e) => ({ arquivo, estado: e }));
  });
}

const id = (p) => `${p.estado.relativo}@${p.estado.descartavel}`;

test("partes: disjuntas, cobrem a rodada inteira e têm tamanho quase igual", () => {
  const planos = planosReais();
  assert.ok(planos.length > 100);
  assert.deepEqual(parteDaRodada(planos, {}), planos, "sem a variável, tudo e na ordem original");
  for (const n of [1, 2, 3, 4, 6, 7]) {
    const partes = Array.from({ length: n }, (_, i) => parteDaRodada(planos, { KIDMAIS_POSTGRES_PARTE: `${i + 1}/${n}` }));
    const todos = partes.flat().map(id);
    assert.equal(todos.length, planos.length, `n=${n}: nenhuma execução some ou repete`);
    assert.equal(new Set(todos).size, new Set(planos.map(id)).size, `n=${n}: cobre tudo`);
    const tamanhos = partes.map((p) => p.length);
    assert.ok(Math.max(...tamanhos) - Math.min(...tamanhos) <= 1, `n=${n}: ${tamanhos}`);
  }
  // Determinística: a mesma entrada dá a mesma parte.
  assert.deepEqual(parteDaRodada(planos, { KIDMAIS_POSTGRES_PARTE: "2/5" }).map(id), parteDaRodada(planos, { KIDMAIS_POSTGRES_PARTE: "2/5" }).map(id));
});

test("partes: agrupadas por modelo (cada parte constrói poucos modelos)", () => {
  const planos = planosReais();
  const total = modelosDaRodada(planos).length;
  const n = 6;
  const soma = Array.from({ length: n }, (_, i) => modelosDaRodada(parteDaRodada(planos, { KIDMAIS_POSTGRES_PARTE: `${i + 1}/${n}` })).length).reduce((a, b) => a + b, 0);
  // Cortes contíguos: no máximo um modelo repetido por fronteira, mais os de rollback e os modelosExtras.
  assert.ok(soma <= total + n * 3, `modelos somados nas partes ${soma} para ${total} no total`);
});

test("modelos da rodada: estado, rollback e modelosExtras, sem repetir", () => {
  const plano = (estado) => ({ arquivo: "x", estado });
  assert.deepEqual(modelosDaRodada([
    plano({ descartavel: "146", modelosExtras: ["146", "151"] }),
    plano({ descartavel: "151" }),
    plano({ descartavel: "039", rollback: "atual" }),
  ]), ["146", "151", "039", "atual"]);
  assert.deepEqual(modelosDaRodada([]), []);
  // O executor constrói esta lista, e não outra.
  const runner = fs.readFileSync(path.join(raiz, "scripts", "regressao-v1-postgres.cjs"), "utf8");
  assert.match(runner, /const modelos = modelosDaRodada\(planos\);\s[\s\S]*?for \(const modelo of modelos\) \{[\s\S]*?receita\.construirModelo\(admin, porta, modelo\)/);
});

// 15/12/2026 (PR #839): a migration-146 clonava o modelo 151, que só existia quando outra suíte da mesma parte o pedia.
test("modelos citados: cada execução garante sozinha todo kidmais_v1_modelo_* que o arquivo cita", () => {
  const { MODELOS } = require("./regressao-v1-postgres-receita.cjs");
  const nomePorBanco = new Map(Object.entries(MODELOS).map(([nome, m]) => [m.banco, nome]));
  const faltas = [];
  let citacoes = 0;
  for (const plano of planosReais()) {
    const garantidos = modelosDaRodada([plano]);
    for (const banco of new Set(fs.readFileSync(plano.arquivo, "utf8").match(/kidmais_v1_modelo_\w*/g) ?? [])) {
      citacoes++;
      const nome = nomePorBanco.get(banco);
      if (!nome) faltas.push(`${id(plano)}: ${banco} não é um modelo da receita`);
      else if (!garantidos.includes(nome)) faltas.push(`${id(plano)}: cita o modelo ${nome}; declare modelosExtras em ESTADO_POSTGRES`);
    }
  }
  assert.ok(citacoes > 0, "a varredura encontrou as suítes que clonam modelos");
  assert.deepEqual(faltas, []);
});

test("partes: valor inválido é recusado antes de qualquer conexão", () => {
  const planos = planosReais();
  for (const v of ["0/3", "4/3", "1", "a/b", "1/0", "1/100", " 1/2", "1/2/3"]) {
    assert.throws(() => parteDaRodada(planos, { KIDMAIS_POSTGRES_PARTE: v }), /KIDMAIS_POSTGRES_PARTE inválida/, v);
  }
  // Depois de KIDMAIS_POSTGRES_SOMENTE: a parte corta só o que foi pedido.
  const pedidas = Object.keys(ESTADO_POSTGRES).slice(0, 3);
  const filtrados = filtrarSuites(planos, { KIDMAIS_POSTGRES_SOMENTE: pedidas.join(",") });
  const juntas = [1, 2].flatMap((k) => parteDaRodada(filtrados, { KIDMAIS_POSTGRES_PARTE: `${k}/2` }));
  assert.equal(juntas.length, filtrados.length);
  assert.ok(juntas.every((p) => pedidas.includes(p.estado.relativo)));
});

test("o executor recusa parte inválida antes de conectar", () => {
  const env = { ...process.env, KIDMAIS_POSTGRES_DESCARTAVEL: "kidmais_pacotes_v1_descartavel", KIDMAIS_POSTGRES_PARTE: "9/3" };
  for (const nome of Object.keys(env)) if (nome === "DATABASE_URL" || /^PG/i.test(nome)) delete env[nome];
  delete env.KIDMAIS_DESCARTAVEL_PORTA;
  const r = spawnSync(process.execPath, ["scripts/regressao-v1-postgres.cjs"], { cwd: raiz, env, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /KIDMAIS_POSTGRES_PARTE inválida/);
  assert.equal(`${r.stdout}`.includes("=== PostgreSQL descartável"), false, "nenhuma conexão tentada");
});

const XML = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testcase name="folha ok" time="0.1" classname="test" file="C:\\x\\a.test.ts"/>
	<testsuite name="pai &amp; &lt;x>" time="0.1" disabled="0" errors="0" tests="2" failures="1" skipped="0">
		<testcase name="filho falha" time="0.1" classname="test" file="a" failure="W15: explica a &amp;quot;pendência&amp;quot; &lt;b>">
			<failure type="testCodeFailure" message="W15: explica a &amp;quot;pendência&amp;quot; &lt;b>">
Error [ERR_TEST_FAILURE]: W15
			</failure>
		</testcase>
		<testcase name="filho ok" time="0.1" classname="test" file="a"/>
	</testsuite>
	<testcase name="unico falha" time="0.1" classname="test" file="a" failure="caso 10: msg&#10;&#10;1 !== 2&#10;">
		<failure type="testCodeFailure" message="caso 10: msg&#10;&#10;1 !== 2">
[Error]
		</failure>
	</testcase>
	<testcase name="pulado" time="0.1" classname="test" file="a">
		<skipped type="skipped" message="true"/>
	</testcase>
</testsuites>`;

test("JUnit: lê casos folha com o caminho dos pais, situação e mensagem decodificada", () => {
  assert.deepEqual(lerJunit(XML), [
    { teste: "folha ok", situacao: "passou", mensagem: "" },
    { teste: "pai & <x> > filho falha", situacao: "falhou", mensagem: "W15: explica a \"pendência\" <b>" },
    { teste: "pai & <x> > filho ok", situacao: "passou", mensagem: "" },
    { teste: "unico falha", situacao: "falhou", mensagem: "caso 10: msg\n\n1 !== 2" },
    { teste: "pulado", situacao: "pulado", mensagem: "" },
  ]);
  assert.deepEqual(lerJunit(""), []);
});

test("JUnit real: o reporter do node em uso produz o formato que o leitor entende", () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "kidmais-junit-"));
  try {
    const arquivo = path.join(pasta, "a.test.cjs");
    fs.writeFileSync(arquivo, [
      "const test = require(\"node:test\"); const assert = require(\"node:assert/strict\");",
      "test(\"ok\", () => {});",
      "test(\"pai\", async (t) => { await t.test(\"filho\", () => assert.ok(false, \"W15: explica a pendência\")); });",
    ].join("\n"));
    const destino = path.join(pasta, "r.xml");
    // Ambiente mínimo: sem NODE_TEST_CONTEXT do node --test que roda este arquivo (senão o filho reporta ao pai).
    const env = { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" };
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=junit", `--test-reporter-destination=${destino}`, arquivo], { env, encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.deepEqual(lerJunit(fs.readFileSync(destino, "utf8")).map((c) => [c.teste, c.situacao, c.mensagem]), [
      ["ok", "passou", ""],
      ["pai > filho", "falhou", "W15: explica a pendência"],
    ]);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

const ITEM = { suite: "lib/x.postgres.test.ts", modelo: "124", teste: "unico falha", mensagem: "caso 10:", motivo: "m", desde: "d" };
const casos = lerJunit(XML).filter((c) => c.teste !== "pai & <x> > filho falha");

test("classificação: só a falha listada (teste e mensagem) vira FALHA CONHECIDA; o resto continua vermelho", () => {
  const base = { suite: ITEM.suite, modelo: ITEM.modelo, lista: [ITEM] };
  assert.equal(classificar({ ...base, situacao: "FALHOU", casos }).situacao, "FALHA CONHECIDA");
  assert.equal(aprovada("FALHA CONHECIDA"), true);
  // Outra falha no mesmo arquivo: vermelho.
  assert.equal(classificar({ ...base, situacao: "FALHOU", casos: lerJunit(XML) }).situacao, "FALHOU");
  // Mesmo teste com outra mensagem: vermelho.
  const outra = casos.map((c) => (c.teste === "unico falha" ? { ...c, mensagem: "W3: outra asserção" } : c));
  assert.equal(classificar({ ...base, situacao: "FALHOU", casos: outra }).situacao, "FALHOU");
  // Outro modelo da mesma suíte: a lista não vale.
  assert.equal(classificar({ ...base, modelo: "125", situacao: "FALHOU", casos }).situacao, "FALHOU");
  // Sem relatório, limite estourado ou erro: nunca vira conhecida.
  assert.equal(classificar({ ...base, situacao: "FALHOU", casos: null }).situacao, "FALHOU");
  assert.equal(classificar({ ...base, situacao: "NÃO TERMINOU NO LIMITE", casos }).situacao, "NÃO TERMINOU NO LIMITE");
  // Processo falhou sem falha no relatório (ex.: erro fora de teste): vermelho.
  const semFalhaNoRelatorio = casos.map((c) => (c.situacao === "falhou" ? { ...c, situacao: "passou", mensagem: "" } : c));
  assert.equal(aprovada(classificar({ ...base, situacao: "FALHOU", casos: semFalhaNoRelatorio }).situacao), false);
  // Sem item para a suíte: situação básica intacta.
  assert.equal(classificar({ suite: "lib/y.postgres.test.ts", modelo: "124", lista: [ITEM], situacao: "OK", casos }).situacao, "OK");
});

test("classificação: item que volta a passar ou some do relatório reprova (a lista só diminui)", () => {
  const base = { suite: ITEM.suite, modelo: ITEM.modelo, lista: [ITEM] };
  const passou = casos.map((c) => (c.teste === "unico falha" ? { ...c, situacao: "passou", mensagem: "" } : c));
  const r = classificar({ ...base, situacao: "OK", casos: passou }).situacao;
  assert.match(r, /^CONHECIDA PASSOU/);
  assert.equal(aprovada(r), false);
  const sumiu = classificar({ ...base, situacao: "OK", casos: passou.filter((c) => c.teste !== "unico falha") }).situacao;
  assert.match(sumiu, /^CONHECIDA AUSENTE/);
  assert.equal(aprovada(sumiu), false);
  assert.match(classificar({ ...base, situacao: "OK", casos: null }).situacao, /^CONHECIDA AUSENTE/);
});

test("lista de falhas conhecidas: explícita, com motivo, apontando suíte e modelo reais, e nunca maior que o teto", () => {
  assert.ok(FALHAS_CONHECIDAS.length <= TETO, `a lista só diminui: ${FALHAS_CONHECIDAS.length} itens, teto ${TETO}`);
  const vistos = new Set();
  for (const f of FALHAS_CONHECIDAS) {
    const estado = ESTADO_POSTGRES[f.suite];
    assert.ok(estado, `${f.suite}: suíte declarada`);
    assert.ok([estado.descartavel, ...(estado.tambem ?? [])].includes(f.modelo), `${f.suite}: modelo ${f.modelo} é um dos estados dela`);
    for (const campo of ["teste", "mensagem", "motivo", "desde"]) assert.ok(typeof f[campo] === "string" && f[campo].trim().length >= 3, `${f.suite}: ${campo}`);
    const chave = `${f.suite}|${f.modelo}|${f.teste}`;
    assert.equal(vistos.has(chave), false, `duplicado: ${chave}`);
    vistos.add(chave);
  }
});
