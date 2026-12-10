import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import pg from "pg";
import { POOL_ORIGENS, observarErrosDoPool } from "../db/postgres.ts";
import { conexaoDescartavelDoPoolPg } from "../db/transacao-com-prazo.ts";
import { CODIGO_EMPRESA_PUBLICA } from "../http/empresas-publicas.ts";
import { paginaEmbutida, paginaPublica } from "../fechamentos/rota-publica.ts";
import { MAXIMO_ORIGENS, ORIGEM_PERMITIDA, POLITICA_FECHADA, caminhoEmbutido, codigoDoCaminhoEmbutido, politicaDaMoldura, politicaDaSaida } from "./moldura.ts";
import { navegacaoPublica } from "./navegacao.ts";
import { CACHE_ERRO_MS, CACHE_MS, PRAZO_MS, limparCacheDasOrigens, lerOrigensDoBanco, origensDaPaginaEmbutida } from "./origens.ts";

const { Pool } = pg;

test("navegação embutida: as três telas ficam em /e/<código>; o resto do fluxo não muda", () => {
  assert.equal(paginaEmbutida("buffet-a"), "/e/buffet-a");
  assert.equal(paginaPublica("/disponibilidade", "buffet-a", null, true), "/e/buffet-a/disponibilidade");
  assert.equal(paginaPublica("/saloes", "buffet-a", undefined, true), "/e/buffet-a/saloes");
  assert.equal(paginaPublica("/orcamento", "buffet-a", null, true), "/e/buffet-a/orcamento");
  assert.equal(paginaPublica("/fechamento", "buffet-a", null, true), "/e/buffet-a/orcamento", "na embutida o pedido é sempre /orcamento");
  // Sem empresa nem base, a embutida não se aplica. A empresa do endereço antigo (base) fica em /e/<base> (10/12/2026).
  assert.equal(paginaPublica("/orcamento", null, null, true), "/fechamento");
  assert.equal(paginaPublica("/disponibilidade", null, "kidmais", true), "/e/kidmais/disponibilidade");
  assert.equal(paginaPublica("/fechamento", null, "kidmais", true), "/e/kidmais/orcamento");
  assert.equal(paginaPublica("/disponibilidade", null, "kidmais", false), "/b/kidmais/disponibilidade", "fora da embutida, o legado não muda");
  assert.equal(paginaPublica("/fechamento", null, "kidmais"), "/b/kidmais/fechamento");
  assert.equal(paginaPublica("/orcamento", "buffet-a", null, false), "/b/buffet-a/orcamento");
  assert.equal(paginaPublica("/orcamento", "buffet-a"), "/b/buffet-a/orcamento");
});

test("código do caminho: só as três telas de /e/<código> no formato de empresas.codigo", () => {
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a/disponibilidade"), "buffet-a");
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a/saloes"), "buffet-a");
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a/orcamento"), "buffet-a");
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet%2Da/saloes"), "buffet-a");
  // Fora das três telas (inexistente, raiz do código, subcaminho, barra final, tela codificada): ninguém embute, e a 404
  // global com links do painel nunca fica num iframe de outro site.
  for (const c of ["/e/buffet-a", "/e/buffet-a/", "/e/buffet-a/x", "/e/buffet-a/admin", "/e/buffet-a/saloes/", "/e/buffet-a/saloes/x",
    "/e/buffet-a/Saloes", "/e/buffet-a/sal%6Fes", "/e/buffet-a/saloes%2Fx", "/e/buffet-a/meu-pedido", "/e/buffet-a/minha-festa"])
    assert.equal(codigoDoCaminhoEmbutido(c), null, c);
  for (const c of ["/e", "/e/", "/b/buffet-a/disponibilidade", "/e/Buffet/saloes", "/e/ab/saloes", "/e/%E0%A4%A/saloes", "/e/buffet-a%2Fx/saloes", "/ex/buffet-a/saloes", "/e//buffet-a/saloes"])
    assert.equal(codigoDoCaminhoEmbutido(c), null, c);
  assert.equal(caminhoEmbutido("/e"), true);
  assert.equal(caminhoEmbutido("/e/x"), true);
  assert.equal(caminhoEmbutido("/ex"), false);
  assert.equal(caminhoEmbutido("/b/e/x"), false);
  // Maiúsculas e caminho codificado: também são /e para o cabeçalho (o matcher do Next ignora maiúsculas), mas sem código.
  for (const c of ["/E", "/E/buffet-a/saloes", "/%65/buffet-a/saloes", "/%45/x"]) {
    assert.equal(caminhoEmbutido(c), true, c);
    assert.equal(codigoDoCaminhoEmbutido(c), null, c);
  }
  assert.equal(caminhoEmbutido("/Ex/buffet-a"), false);
  assert.equal(caminhoEmbutido("/%E0%A4%A"), false);
  assert.equal(CODIGO_EMPRESA_PUBLICA.test("buffet-a"), true);
});

test("política: só origens válidas, sem repetição, no máximo 3; vazia = ninguém embute", () => {
  assert.equal(politicaDaMoldura([]), POLITICA_FECHADA);
  assert.equal(politicaDaMoldura(["https://a.com.br", "https://a.com.br", "https://b.com.br:8443"]), "frame-ancestors https://a.com.br https://b.com.br:8443");
  assert.equal(politicaDaMoldura(["https://a.com.br", "https://b.com.br", "https://c.com.br", "https://d.com.br"]).split(" ").length, 1 + MAXIMO_ORIGENS);
  for (const ruim of ["*", "'self'", "https:", "http://a.com.br", "https://a.com.br/", "https://A.com.br", "https://a.com.br; script-src *",
    "https://a.com.br https://b.com.br", "https://localhost", "https://a", "https://-a.com.br", "https://a.com.br:0", "javascript:alert(1)", "data:", null, 42])
    assert.equal(politicaDaMoldura([ruim]), POLITICA_FECHADA, String(ruim));
  assert.equal(politicaDaMoldura(["http://localhost:3000"], true), "frame-ancestors http://localhost:3000");
  // Build de produção: localhost http nunca sai (liberaria também https://localhost:3000); as https continuam.
  assert.equal(politicaDaMoldura(["http://localhost:3000"], false), POLITICA_FECHADA);
  assert.equal(politicaDaMoldura(["http://localhost:3000", "https://a.com.br"], false), "frame-ancestors https://a.com.br");
  assert.equal(politicaDaMoldura(["http://localhost:3000"]), process.env.NODE_ENV === "production" ? POLITICA_FECHADA : "frame-ancestors http://localhost:3000");
  assert.equal(politicaDaMoldura(["https://a.com.br:65535"]), "frame-ancestors https://a.com.br:65535");
  assert.equal(politicaDaMoldura(["https://a.com.br:65536"]), POLITICA_FECHADA, "porta acima de 65535");
  assert.equal(politicaDaMoldura(["https://buffet.123", "https://10.0.0.1"]), POLITICA_FECHADA, "último rótulo numérico (IP) não vale");
  assert.equal(politicaDaMoldura(["https://a.com.br:443", "http://localhost:80"]), POLITICA_FECHADA, "porta padrão escrita duplicaria a mesma origem");
  assert.ok(ORIGEM_PERMITIDA.test(`https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`) && !ORIGEM_PERMITIDA.test(`https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`), "hostname até 253 caracteres");
});

test("a validação da origem é a mesma do CHECK kidmais155_origem da migration 155", () => {
  const sql = readFileSync("database/migrations/20261208_155_pagina_embutida_origens.sql", "utf8");
  const alternativas = [...sql.matchAll(/origem ~ '([^']+)'/g)].map((m) => new RegExp(m[1]));
  assert.equal(alternativas.length, 2);
  const banco = (o: string) => o.length <= 270 && alternativas.some((r) => r.test(o));
  const casos = ["https://a.com.br", "https://www.buffet-x.com.br", "https://a.b.c.d.com:65535", "https://a.com.br:99999", "http://localhost", "http://localhost:3000",
    "https://localhost", "http://a.com.br", "https://a.com.br/", "https://a", "https://-a.com", "https://a-.com", "https://a..com", "https://a.com:0", "https://a.com:01", "https://a.com:65536", "https://a.com:70000", "https://a.com:1", "https://a.com:9999", "https://a.com:10000", "https://a.com:59999", "https://a.com:64999", "https://a.com:65499", "https://a.com:65529", "http://localhost:65535", "http://localhost:65536",
    `https://${"a".repeat(63)}.com`, `https://${"a".repeat(64)}.com`, `https://${"a.".repeat(140)}com`, "HTTPS://a.com", "https://a.com\n", "https://a_b.com", "https://xn--bfet-0ra.com.br", "https://buffet.123", "https://1.2.3.4", "https://a.b2c", "https://a.1com", "https://123.com", "https://a.xn--p1ai", "https://a.com:443", "https://a.com:4430", "https://a.com:8443", "http://localhost:80", "http://localhost:8080", "http://localhost:800",
    `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`, `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`, `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com:8443`, `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com:8443`];
  for (const o of casos) assert.equal(ORIGEM_PERMITIDA.test(o) && o.length <= 270, banco(o), o);
});

function leitorFalso(respostas: Array<readonly string[] | Error | "pendurar">) {
  const chamadas: string[] = [];
  const ler = async (codigo: string) => {
    chamadas.push(codigo);
    const r = respostas.shift() ?? [];
    if (r === "pendurar") return new Promise<readonly string[]>(() => {});
    if (r instanceof Error) throw r;
    return r;
  };
  return { ler, chamadas };
}

test("cache das origens: 60 s no acerto, 10 s no erro, por código", async () => {
  limparCacheDasOrigens();
  const { ler, chamadas } = leitorFalso([["https://a.com.br"], new Error("fora"), ["https://b.com.br"], ["https://a2.com.br"]]);
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-a", ler, 0), ["https://a.com.br"]);
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-a", ler, CACHE_MS - 1), ["https://a.com.br"]);
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-b", ler, 0), [], "erro: ninguém embute");
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-b", ler, CACHE_ERRO_MS - 1), [], "erro fica pouco no cache");
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-b", ler, CACHE_ERRO_MS), ["https://b.com.br"]);
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-a", ler, CACHE_MS), ["https://a2.com.br"]);
  assert.deepEqual(chamadas, ["buffet-a", "buffet-b", "buffet-b", "buffet-a"]);
});

test("consulta que demora mais que o prazo: ninguém embute", async (t) => {
  limparCacheDasOrigens();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ler } = leitorFalso(["pendurar"]);
  const pendente = origensDaPaginaEmbutida("buffet-c", ler, 0);
  t.mock.timers.tick(PRAZO_MS);
  assert.deepEqual(await pendente, []);
});

/** Conexão falsa do pool: registra as consultas; `pendurar` deixa a SELECT da lista sem resposta. */
function conexaoFalsa(estado: { existe: boolean; pendurar?: boolean }) {
  const consultas: Array<{ sql: string; valores?: readonly unknown[] }> = [];
  const fim = { liberada: 0, descartada: 0 };
  const conexao = {
    liberar: () => { fim.liberada++; },
    descartar: () => { fim.descartada++; },
    query: async (sql: string, valores?: readonly unknown[]) => {
      consultas.push({ sql, valores });
      if (sql.includes("to_regclass")) return { rows: [{ existe: estado.existe }], rowCount: 1 };
      if (sql.includes("pagina_embutida_origens o")) {
        if (estado.pendurar) return new Promise(() => {});
        return { rows: [{ origem: "https://a.com.br" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const abrir = async (registrar: (c: any) => void) => { registrar(conexao); return conexao as any; };
  return { abrir, consultas, fim };
}

test("consulta ao banco: transação só de leitura com prazo; tabela ausente = lista vazia; só a empresa do código, em ordem e no máximo 3", async () => {
  const estado = { existe: false };
  const { abrir, consultas, fim } = conexaoFalsa(estado);
  const ler = lerOrigensDoBanco(abrir);
  assert.deepEqual(await ler("buffet-a"), []);
  assert.deepEqual(consultas.map((c) => c.sql.trim()),
    ["BEGIN", "SET TRANSACTION READ ONLY", `SET LOCAL statement_timeout = ${PRAZO_MS}`, `SET LOCAL lock_timeout = ${PRAZO_MS}`,
      "SELECT to_regclass('public.pagina_embutida_origens') IS NOT NULL AS existe", "COMMIT"]);
  assert.deepEqual(fim, { liberada: 1, descartada: 0 });
  estado.existe = true;
  consultas.length = 0;
  assert.deepEqual(await ler("buffet-a"), ["https://a.com.br"]);
  const sql = consultas.find((c) => c.sql.includes("pagina_embutida_origens o"))!;
  assert.deepEqual(sql.valores, ["buffet-a"]);
  assert.match(sql.sql, /WHERE e\.codigo = \$1/);
  assert.match(sql.sql, /ORDER BY o\.posicao/);
  assert.match(sql.sql, /LIMIT 3/);
});

test("consulta ao banco sem resposta: no prazo a conexão é descartada (não volta ao pool) e ninguém embute", async (t) => {
  limparCacheDasOrigens();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { abrir, fim } = conexaoFalsa({ existe: true, pendurar: true });
  const pendente = origensDaPaginaEmbutida("buffet-p", lerOrigensDoBanco(abrir), 0);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  t.mock.timers.tick(PRAZO_MS);
  assert.deepEqual(await pendente, []);
  assert.deepEqual(fim, { liberada: 0, descartada: 1 });
});

/** Cliente falso do pg para um Pool real: conecta na hora; a consulta do to_regclass responde que a tabela não existe. */
class ClienteFalso extends EventEmitter {
  _queryable = true;
  _ending = false;
  connect(cb: (err?: Error) => void) { setImmediate(() => cb()); }
  query(sql: string) { return Promise.resolve(sql.includes("to_regclass") ? { rows: [{ existe: false }], rowCount: 1 } : { rows: [], rowCount: 0 }); }
  end(cb?: () => void) { this._ending = true; this.emit("end"); if (cb) setImmediate(cb); return Promise.resolve(); }
}

test("pool das origens cheio: o pedido sai da fila antes do prazo e não toma nem destrói conexão de ninguém", async () => {
  assert.ok(POOL_ORIGENS.connectionTimeoutMillis < PRAZO_MS, "a obtenção desiste antes do prazo da leitura");
  assert.ok(POOL_ORIGENS.max <= 2);
  limparCacheDasOrigens();
  const pool = new Pool({ max: 1, connectionTimeoutMillis: 150, idleTimeoutMillis: 0, Client: ClienteFalso as never });
  try {
    const presa = await pool.connect();
    const inicio = Date.now();
    const ler = lerOrigensDoBanco((registrar) => conexaoDescartavelDoPoolPg(pool as never, registrar), 1_000);
    assert.deepEqual(await origensDaPaginaEmbutida("buffet-f", ler, 0), []);
    assert.ok(Date.now() - inicio < 1_000, "desistiu pela obtenção, antes do prazo");
    assert.equal(pool.waitingCount, 0, "ninguém ficou na fila");
    presa.release();
    assert.equal(pool.totalCount, 1);
    assert.equal(pool.idleCount, 1, "a conexão presa volta ao pool, sem ser destruída");
    limparCacheDasOrigens();
    assert.deepEqual(await origensDaPaginaEmbutida("buffet-f", ler, 0), [], "com o pool livre, a leitura passa (tabela ausente)");
    assert.equal(pool.idleCount, 1);
  } finally {
    await pool.end();
  }
});

test("pool das origens: conexão parada que cai não derruba o processo e a próxima leitura abre outra", async (t) => {
  const avisos = t.mock.method(console, "warn", () => undefined);
  const pool = observarErrosDoPool(new Pool({ max: 1, connectionTimeoutMillis: 150, idleTimeoutMillis: 0, Client: ClienteFalso as never }));
  try {
    const ler = lerOrigensDoBanco((registrar) => conexaoDescartavelDoPoolPg(pool as never, registrar), 1_000);
    limparCacheDasOrigens();
    assert.deepEqual(await origensDaPaginaEmbutida("buffet-q", ler, 0), []);
    assert.equal(pool.idleCount, 1);
    const parada = (pool as unknown as { _idle: Array<{ client: ClienteFalso }> })._idle[0].client;
    const erro = Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" });
    parada.emit("error", erro);
    await new Promise((ok) => setImmediate(ok));
    assert.equal(pool.totalCount, 0, "o pg-pool tirou a conexão caída");
    assert.equal(avisos.mock.callCount(), 1);
    assert.match(String(avisos.mock.calls[0].arguments[0]), /\(57P01\)$/, "só o código do erro no log");
    limparCacheDasOrigens();
    assert.deepEqual(await origensDaPaginaEmbutida("buffet-q", ler, 0), [], "a próxima leitura abre outra conexão");
    assert.equal(pool.idleCount, 1);
  } finally {
    await pool.end();
  }
  assert.match(readFileSync("lib/db/postgres.ts", "utf8"), /__kidmaisPgPoolOrigens = observarErrosDoPool\(new Pool\(/, "o pool das origens nasce com o ouvinte");
  assert.equal(new Pool().listenerCount("error"), 0, "sem observarErrosDoPool o pool não tem ouvinte (o evento derrubaria o processo)");
});

test("pedidos simultâneos do mesmo código esperam a mesma leitura", async () => {
  limparCacheDasOrigens();
  let chamadas = 0;
  let soltar: (v: readonly string[]) => void = () => undefined;
  const ler = () => { chamadas++; return new Promise<readonly string[]>((ok) => { soltar = ok; }); };
  const varias = [origensDaPaginaEmbutida("buffet-s", ler, 0), origensDaPaginaEmbutida("buffet-s", ler, 0), origensDaPaginaEmbutida("buffet-s", ler, 0)];
  await Promise.resolve();
  soltar(["https://s.com.br"]);
  for (const r of await Promise.all(varias)) assert.deepEqual(r, ["https://s.com.br"]);
  assert.equal(chamadas, 1);
  assert.deepEqual(await origensDaPaginaEmbutida("buffet-s", ler, 1), ["https://s.com.br"], "depois, do cache");
  assert.equal(chamadas, 1);
});

test("páginas /e: só as três telas, cada uma pela guarda que exige a política do proxy; o legado abre Datas livres e pedido", () => {
  const guarda = readFileSync("app/e/[empresa]/pagina-embutida.ts", "utf8");
  assert.match(guarda, /\(await headers\(\)\)\.get\(CABECALHO_MOLDURA\) !== MOLDURA_CONFERIDA\) notFound\(\);/);
  assert.equal((guarda.match(/await exigirMoldura\(\);/g) ?? []).length, 2, "as duas guardas exigem a política do proxy primeiro");
  assert.match(guarda, /if \(legada\) return \{ tipo: "legada", codigo: legada \} as const;\s*return \{ tipo: "empresa", empresa: await exigirEmpresaPublica\(params\) \} as const;/);
  assert.match(guarda, /if \(await codigoDaEmpresaLegada\(params\)\) notFound\(\);\s*return exigirEmpresaPublica\(params\);/, "Salões: legado fora, como em /b/");
  const saloes = readFileSync("app/e/[empresa]/saloes/page.tsx", "utf8");
  assert.match(saloes, /const empresa = await exigirPaginaEmbutida\(params\);/);
  for (const pagina of ["disponibilidade", "orcamento"]) {
    const fonte = readFileSync(`app/e/[empresa]/${pagina}/page.tsx`, "utf8");
    assert.match(fonte, /const pagina = await exigirPaginaEmbutidaOuLegada\(params\);/, pagina);
    assert.match(fonte, /if \(pagina\.tipo === "legada"\) \{[\s\S]*?base=\{pagina\.codigo\}/, `${pagina}: legado com a base, igual a /b/`);
  }
  for (const pagina of ["disponibilidade", "saloes", "orcamento"]) {
    assert.match(readFileSync(`app/e/[empresa]/${pagina}/page.tsx`, "utf8"), /export \{ metadata \} from "\.\.\/pagina-embutida";/, pagina);
  }
  const layout = readFileSync("app/e/[empresa]/layout.tsx", "utf8");
  assert.match(layout, /<PaginaEmbutidaProvider>/);
  assert.match(layout, /href="\/conheca" target="_blank"/);
  const config = readFileSync("next.config.ts", "utf8");
  assert.match(config, /source: "\/:path\(\(\?!e\/\|e\$\)\.\*\)",\s*headers: \[\{ key: "X-Frame-Options", value: "SAMEORIGIN" \}\]/);
  assert.equal((config.match(/X-Frame-Options/g) ?? []).length, 1, "XFO só na regra que exclui /e");
  assert.match(config, /source: "\/:path\(e\/\.\*\|e\)",\s*headers: \[\{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" \}\]/,
    "padrão fechado em /e, trocado pelo proxy na página canônica");
});

test("404 da página embutida: recusa da guarda cai numa página sem nenhum link do painel nem do App Router", () => {
  const pagina = readFileSync("app/e/[empresa]/not-found.tsx", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(pagina, /<a\b|<Link\b|next\/link|href|\/admin|useRouter/);
  // A 404 global tem links do painel: por isso ela só aparece em /e com a política 'none' (caminho fora das três telas).
  assert.match(readFileSync("app/not-found.tsx", "utf8"), /href="\/admin\//);
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a/nao-existe"), null);
});

test("troca de tela na página embutida carrega o documento de novo; fora dela segue o router", () => {
  const chamadas: string[] = [];
  const router = { push: (d: string) => { chamadas.push(`router.push ${d}`); }, replace: (d: string) => { chamadas.push(`router.replace ${d}`); } };
  const antes = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { location: { assign: (d: string) => chamadas.push(`assign ${d}`), replace: (d: string) => chamadas.push(`replace ${d}`) } };
  try {
    navegacaoPublica(true, router).push("/e/buffet-a/saloes");
    navegacaoPublica(true, router).replace("/e/buffet-a/disponibilidade");
    navegacaoPublica(false, router).push("/b/buffet-a/saloes");
    navegacaoPublica(false, router).replace("/b/buffet-a/disponibilidade");
  } finally {
    (globalThis as { window?: unknown }).window = antes;
  }
  assert.deepEqual(chamadas, ["assign /e/buffet-a/saloes", "replace /e/buffet-a/disponibilidade", "router.push /b/buffet-a/saloes", "router.replace /b/buffet-a/disponibilidade"]);
  for (const f of ["components/disponibilidade/DisponibilidadePublica.tsx", "components/fechamento/FechamentoWizard.tsx", "components/saloes/ConhecaSaloes.tsx"]) {
    const fonte = readFileSync(f, "utf8");
    assert.doesNotMatch(fonte, /router\.(push|replace)\(/, `${f}: toda troca de tela passa por navegacaoPublica`);
    assert.match(fonte, /navegacaoPublica\(embutida, router\)/, f);
  }
});

test("saídas do proxy: só a página /e (ou o 307 para ela) consulta e leva a lista do buffet", async () => {
  const lista = "frame-ancestors https://a.com.br";
  let consultas = 0;
  const consultar = async () => { consultas++; return lista; };
  assert.equal(await politicaDaSaida("passar", true, consultar), lista, "host da plataforma: a página /e recebe a lista");
  assert.equal(await politicaDaSaida("redirecionar", true, consultar), lista, "307 vazio para a mesma página /e");
  assert.equal(consultas, 2);
  assert.equal(await politicaDaSaida("dominio", true, consultar), POLITICA_FECHADA, "reescrita (ex.: /sd/<host>/404): ninguém embute");
  assert.equal(await politicaDaSaida("neutra", true, consultar), POLITICA_FECHADA, "HTML de ajuste (503): ninguém embute");
  assert.equal(consultas, 2, "saídas fechadas nem consultam o banco");
  for (const saida of ["passar", "dominio", "redirecionar", "neutra"] as const) assert.equal(await politicaDaSaida(saida, false, consultar), null, "fora de /e nada muda");
  assert.equal(consultas, 2);
});

test("404 da página embutida: título neutro, sem a marca Kidmais, e o fundo cobre o iframe", () => {
  const pagina = readFileSync("app/e/[empresa]/not-found.tsx", "utf8");
  assert.match(pagina, /title: "Página indisponível"/);
  assert.match(pagina, /robots: \{ index: false, follow: false \}/);
  // E2: o embed.js dá ao iframe a altura do conteúdo; o bloco medido não estica (senão a altura cresceria sem fim).
  const css = readFileSync("app/e/[empresa]/pagina-embutida.module.css", "utf8");
  assert.match(css, /\.naoEncontrada \{[^}]*min-height: 320px;/);
  assert.match(css, /\.conteudo \{\s*display: flow-root;\s*\}/);
  assert.doesNotMatch(css, /flex: 1|100vh|100dvh/);
  // Botão ocupado: o prazo de segurança solta a trava se a próxima tela não abrir; o botão dos salões esmaece.
  const marca = readFileSync("components/fechamento/MarcaPublica.tsx", "utf8");
  assert.match(marca, /prazo\.current = setTimeout\(soltar, PRAZO_DA_TROCA_MS\)/);
  assert.match(marca, /clearTimeout\(prazo\.current\)/);
  assert.match(readFileSync("components/saloes/ConhecaSaloes.module.css", "utf8"), /\.barra button:disabled \{[^}]*cursor: progress/);
});
