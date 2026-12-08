import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CODIGO_EMPRESA_PUBLICA } from "../http/empresas-publicas.ts";
import { paginaEmbutida, paginaPublica } from "../fechamentos/rota-publica.ts";
import { MAXIMO_ORIGENS, ORIGEM_PERMITIDA, POLITICA_FECHADA, caminhoEmbutido, codigoDoCaminhoEmbutido, politicaDaMoldura } from "./moldura.ts";
import { CACHE_ERRO_MS, CACHE_MS, PRAZO_MS, limparCacheDasOrigens, lerOrigensDoBanco, origensDaPaginaEmbutida } from "./origens.ts";

test("navegação embutida: as três telas ficam em /e/<código>; o resto do fluxo não muda", () => {
  assert.equal(paginaEmbutida("buffet-a"), "/e/buffet-a");
  assert.equal(paginaPublica("/disponibilidade", "buffet-a", null, true), "/e/buffet-a/disponibilidade");
  assert.equal(paginaPublica("/saloes", "buffet-a", undefined, true), "/e/buffet-a/saloes");
  assert.equal(paginaPublica("/orcamento", "buffet-a", null, true), "/e/buffet-a/orcamento");
  assert.equal(paginaPublica("/fechamento", "buffet-a", null, true), "/e/buffet-a/orcamento", "na embutida o pedido é sempre /orcamento");
  // Sem empresa, ou com a base do endereço antigo, a embutida não se aplica (a página /e/ recusa esses casos).
  assert.equal(paginaPublica("/orcamento", null, null, true), "/fechamento");
  assert.equal(paginaPublica("/disponibilidade", null, "kidmais", true), "/b/kidmais/disponibilidade");
  assert.equal(paginaPublica("/orcamento", "buffet-a", null, false), "/b/buffet-a/orcamento");
  assert.equal(paginaPublica("/orcamento", "buffet-a"), "/b/buffet-a/orcamento");
});

test("código do caminho: só /e/<código> no formato de empresas.codigo", () => {
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a/disponibilidade"), "buffet-a");
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet-a"), "buffet-a");
  assert.equal(codigoDoCaminhoEmbutido("/e/buffet%2Da/saloes"), "buffet-a");
  for (const c of ["/e", "/e/", "/b/buffet-a/disponibilidade", "/e/Buffet/x", "/e/ab/x", "/e/%E0%A4%A/x", "/e/buffet-a%2Fx/y", "/ex/buffet-a", "/e//buffet-a"])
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
  assert.equal(politicaDaMoldura(["http://localhost:3000"]), "frame-ancestors http://localhost:3000");
  assert.equal(politicaDaMoldura(["https://a.com.br:65535"]), "frame-ancestors https://a.com.br:65535");
  assert.equal(politicaDaMoldura(["https://a.com.br:65536"]), POLITICA_FECHADA, "porta acima de 65535");
});

test("a validação da origem é a mesma do CHECK kidmais155_origem da migration 155", () => {
  const sql = readFileSync("database/migrations/20261208_155_pagina_embutida_origens.sql", "utf8");
  const alternativas = [...sql.matchAll(/origem ~ '([^']+)'/g)].map((m) => new RegExp(m[1]));
  assert.equal(alternativas.length, 2);
  const banco = (o: string) => o.length <= 270 && alternativas.some((r) => r.test(o));
  const casos = ["https://a.com.br", "https://www.buffet-x.com.br", "https://a.b.c.d.com:65535", "https://a.com.br:99999", "http://localhost", "http://localhost:3000",
    "https://localhost", "http://a.com.br", "https://a.com.br/", "https://a", "https://-a.com", "https://a-.com", "https://a..com", "https://a.com:0", "https://a.com:01", "https://a.com:65536", "https://a.com:70000", "https://a.com:1", "https://a.com:9999", "https://a.com:10000", "https://a.com:59999", "https://a.com:64999", "https://a.com:65499", "https://a.com:65529", "http://localhost:65535", "http://localhost:65536",
    `https://${"a".repeat(63)}.com`, `https://${"a".repeat(64)}.com`, `https://${"a.".repeat(140)}com`, "HTTPS://a.com", "https://a.com\n", "https://a_b.com", "https://xn--bfet-0ra.com.br"];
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

test("páginas /e: só as três telas, cada uma pela guarda que exige a política do proxy; legado e /b intocados", () => {
  const guarda = readFileSync("app/e/[empresa]/pagina-embutida.ts", "utf8");
  assert.match(guarda, /\(await headers\(\)\)\.get\(CABECALHO_MOLDURA\) !== MOLDURA_CONFERIDA\) notFound\(\);/);
  assert.match(guarda, /if \(await codigoDaEmpresaLegada\(params\)\) notFound\(\);/);
  assert.match(guarda, /return exigirEmpresaPublica\(params\);/);
  for (const pagina of ["disponibilidade", "saloes", "orcamento"]) {
    const fonte = readFileSync(`app/e/[empresa]/${pagina}/page.tsx`, "utf8");
    assert.match(fonte, /const empresa = await exigirPaginaEmbutida\(params\);/, pagina);
    assert.match(fonte, /export \{ metadata \} from "\.\.\/pagina-embutida";/, pagina);
  }
  const layout = readFileSync("app/e/[empresa]/layout.tsx", "utf8");
  assert.match(layout, /<PaginaEmbutidaProvider>/);
  assert.match(layout, /href="\/conheca" target="_blank"/);
  const config = readFileSync("next.config.ts", "utf8");
  assert.match(config, /source: "\/:path\(\(\?!e\/\|e\$\)\.\*\)",\s*headers: \[\{ key: "X-Frame-Options", value: "SAMEORIGIN" \}\]/);
  assert.equal((config.match(/X-Frame-Options/g) ?? []).length, 1, "XFO só na regra que exclui /e");
});
