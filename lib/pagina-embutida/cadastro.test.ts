import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import type { DbExecutor } from "../db/contracts.ts";
import { CODIGO_EMPRESA_PUBLICA } from "../http/empresas-publicas.ts";
import { MarketingError } from "../marketing/erros.ts";
import { ALTURA_MAXIMA, ALTURA_MINIMA, TIPO_MENSAGEM_ALTURA, mensagemDeAltura } from "./altura.ts";
import { esquemaSalvarOrigens, lerCadastro, normalizarOrigem, salvarCadastro } from "./cadastro.ts";
import { TELAS_DO_CODIGO, codigoParaColar, enderecoLegivel, linkSimples, parDoWww } from "./codigo.ts";
import { ORIGEM_PERMITIDA } from "./moldura.ts";

const ENV = { SITE_URL: "https://iafest.demerzellabs.com.br" };
const EMPRESA = "5c9aee96-4bde-4077-8f12-72d5a556c616";

function erroDe(f: () => unknown) {
  try { f(); } catch (e) { return e; }
  return null;
}

test("normalizar: aceita o que o buffet costuma digitar e devolve a origem da 155", () => {
  const casos: Array<[string, string]> = [
    ["www.buffetalegria.com.br", "https://www.buffetalegria.com.br"],
    ["  WWW.BuffetAlegria.com.br/ ", "https://www.buffetalegria.com.br"],
    ["https://buffetalegria.com.br", "https://buffetalegria.com.br"],
    ["https://buffetalegria.com.br/", "https://buffetalegria.com.br"],
    ["https://buffetalegria.com.br:443", "https://buffetalegria.com.br"],
    ["site.com:8443", "https://site.com:8443"],
    ["festançã.com.br", new URL("https://festançã.com.br").origin],
  ];
  for (const [digitado, origem] of casos) {
    const r = normalizarOrigem(digitado, ENV);
    assert.equal(r, origem, digitado);
    assert.ok(ORIGEM_PERMITIDA.test(r), `passa no CHECK da 155: ${r}`);
  }
});

test("normalizar: recusa http, página, busca, usuário, IP, localhost e endereços do iA.Fest", () => {
  const recusas: Array<[string, RegExp]> = [
    ["", /Escreva o endereço/],
    ["http://buffet.com.br", /https/],
    ["ftp://buffet.com.br", /sem página/],
    ["buffet.com.br/agenda", /sem página/],
    ["buffet.com.br?x=1", /sem página/],
    ["buffet.com.br#a", /sem página/],
    ["ana@buffet.com.br", /sem página/],
    ["buffet .com.br", /sem página/],
    ["buffet.com.br\\x", /sem página/],
    ["192.168.0.1", /não parece um site/],
    ["localhost:3000", /não parece um site/],
    ["buffet", /não parece um site/],
    ["iafest.demerzellabs.com.br", /é do iA\.Fest/],
    ["kidmais-manager.onrender.com", /é do iA\.Fest/],
    ["x".repeat(301), /sem página/],
  ];
  for (const [digitado, mensagem] of recusas) {
    const e = erroDe(() => normalizarOrigem(digitado, ENV));
    assert.ok(e instanceof MarketingError, digitado);
    assert.equal(e.httpStatus, 400);
    assert.match(e.message, mensagem, digitado);
  }
});

test("site da Kidmais Festas: só a empresa do endereço antigo libera; a plataforma continua recusada para todos", () => {
  const KIDMAIS = "d6d038c2-8e3a-47bb-a80a-d66908664a0c";
  const env = { ...ENV, AGENDA_PUBLICA_EMPRESA_ID: ` ${KIDMAIS.toUpperCase()} ` };
  for (const site of ["kidmaisfestas.com", "www.kidmaisfestas.com", "kidmaisfestas.com.br", "www.kidmais.com.br"]) {
    assert.equal(normalizarOrigem(site, env, KIDMAIS), `https://${site}`, site);
    for (const [quem, id] of [["outra empresa", EMPRESA], ["sem empresa", undefined]] as const) {
      const e = erroDe(() => normalizarOrigem(site, env, id));
      assert.ok(e instanceof MarketingError && /é do iA\.Fest/.test(e.message), `${site} (${quem})`);
    }
    const semConfig = erroDe(() => normalizarOrigem(site, ENV, KIDMAIS));
    assert.ok(semConfig instanceof MarketingError, `${site}: sem AGENDA_PUBLICA_EMPRESA_ID ninguém libera`);
  }
  for (const site of ["iafest.demerzellabs.com.br", "kidmais-manager.onrender.com", "staging.demerzellabs.com.br"]) {
    assert.ok(erroDe(() => normalizarOrigem(site, env, KIDMAIS)) instanceof MarketingError, `${site}: nem a Kidmais libera`);
  }
  const plataformaNaKidmais = { ...env, SITE_URL: "https://app.kidmais.com.br" };
  assert.ok(erroDe(() => normalizarOrigem("app.kidmais.com.br", plataformaNaKidmais, KIDMAIS)) instanceof MarketingError,
    "endereço da plataforma num domínio da Kidmais continua recusado");
});

test("par do www: lembra o outro jeito só para o domínio principal", () => {
  assert.equal(parDoWww("https://www.buffet.com.br"), "https://buffet.com.br");
  assert.equal(parDoWww("https://buffet.com.br"), "https://www.buffet.com.br");
  assert.equal(parDoWww("https://buffet.com"), "https://www.buffet.com");
  assert.equal(parDoWww("https://www.buffet.com:8443"), "https://buffet.com:8443");
  assert.equal(parDoWww("https://agenda.buffet.com.br"), null, "subdomínio não ganha www");
  assert.equal(parDoWww("https://agenda.buffetalegria.com"), null);
  assert.equal(enderecoLegivel("https://www.buffet.com.br"), "www.buffet.com.br");
});

test("código e link: endereço do iA.Fest, código do buffet e tela", () => {
  assert.equal(codigoParaColar("https://iafest.demerzellabs.com.br", "buffet-a", "disponibilidade"),
    '<script src="https://iafest.demerzellabs.com.br/embed.js" data-buffet="buffet-a" data-pagina="disponibilidade"></script>');
  assert.deepEqual([...TELAS_DO_CODIGO], ["disponibilidade"], "Salões sozinho não tem o que mostrar sem a data");
  assert.equal(linkSimples("https://iafest.demerzellabs.com.br", "buffet-a", "disponibilidade"),
    "https://iafest.demerzellabs.com.br/b/buffet-a/disponibilidade?origem=site");
});

type Consulta = { sql: string; params: unknown[] };
function txFalsa(opcoes: { tabela?: boolean; atuais?: string[] } = {}) {
  const consultas: Consulta[] = [];
  let atuais = [...(opcoes.atuais ?? [])];
  const tx = {
    async query(sql: string, params: unknown[] = []) {
      consultas.push({ sql, params });
      if (sql.includes("to_regclass")) return { rows: [{ existe: opcoes.tabela !== false }] };
      if (sql.includes("FROM public.empresas")) return { rows: [{ codigo: "buffet-a" }] };
      if (sql.startsWith("SELECT origem")) return { rows: atuais.map((origem) => ({ origem })) };
      if (sql.startsWith("DELETE")) { atuais = []; return { rows: [] }; }
      if (sql.startsWith("INSERT")) { atuais.push(params[2] as string); return { rows: [] }; }
      return { rows: [] };
    },
  } as unknown as DbExecutor;
  return { tx, consultas };
}

test("salvar: o site da Kidmais Festas grava só na empresa do endereço antigo", async () => {
  const KIDMAIS = "d6d038c2-8e3a-47bb-a80a-d66908664a0c";
  const env = { ...ENV, AGENDA_PUBLICA_EMPRESA_ID: KIDMAIS };
  const kidmais = txFalsa();
  const r = await salvarCadastro(kidmais.tx, KIDMAIS, { anteriores: [], origens: ["kidmaisfestas.com"] }, env);
  assert.deepEqual(r.origens, ["https://kidmaisfestas.com"]);
  const outra = txFalsa();
  await assert.rejects(salvarCadastro(outra.tx, EMPRESA, { anteriores: [], origens: ["kidmaisfestas.com"] }, env), /é do iA\.Fest/);
  assert.equal(outra.consultas.filter((c) => c.sql.startsWith("INSERT")).length, 0, "outra empresa não grava nada");
});

test("salvar: confere a lista da tela, trava por empresa e grava na ordem, sempre filtrando a empresa", async () => {
  const { tx, consultas } = txFalsa({ atuais: ["https://www.buffet.com.br"] });
  const r = await salvarCadastro(tx, EMPRESA, { anteriores: ["https://www.buffet.com.br"], origens: ["https://www.buffet.com.br", "buffet.com.br/", "BUFFET.com.br"] }, ENV);
  assert.deepEqual(r, { disponivel: true, origens: ["https://www.buffet.com.br", "https://buffet.com.br"], codigo: "buffet-a" }, "repetidas viram uma");
  const trava = consultas.findIndex((c) => c.sql.includes("pg_advisory_xact_lock"));
  const apagar = consultas.findIndex((c) => c.sql.startsWith("DELETE"));
  assert.ok(trava >= 0 && trava < apagar, "a trava vem antes de mexer na lista");
  assert.deepEqual(consultas[trava].params, [EMPRESA]);
  for (const c of consultas.filter((x) => /pagina_embutida_origens/.test(x.sql) && !x.sql.includes("to_regclass"))) {
    assert.match(c.sql, /empresa_id = \$1::uuid|VALUES \(\$1::uuid/, c.sql);
    assert.equal(c.params[0], EMPRESA);
  }
  const insercoes = consultas.filter((c) => c.sql.startsWith("INSERT")).map((c) => c.params.slice(1));
  assert.deepEqual(insercoes, [[1, "https://www.buffet.com.br"], [2, "https://buffet.com.br"]]);
});

test("salvar: lista da tela diferente da do banco vira conflito, sem apagar nada", async () => {
  const { tx, consultas } = txFalsa({ atuais: ["https://a.com.br"] });
  await assert.rejects(salvarCadastro(tx, EMPRESA, { anteriores: [], origens: ["b.com.br"] }, ENV), (e: unknown) => e instanceof MarketingError && e.httpStatus === 409);
  assert.equal(consultas.some((c) => c.sql.startsWith("DELETE") || c.sql.startsWith("INSERT")), false);
});

test("salvar: mais de 3, endereço inválido ou 155 ausente recusam antes de gravar", async () => {
  const quatro = { anteriores: [], origens: ["a.com.br", "b.com.br", "c.com.br", "d.com.br"] };
  const { tx, consultas } = txFalsa();
  await assert.rejects(salvarCadastro(tx, EMPRESA, quatro, ENV), /até 3 sites/);
  await assert.rejects(salvarCadastro(tx, EMPRESA, { anteriores: [], origens: ["http://a.com.br"] }, ENV), /https/);
  assert.equal(consultas.length, 0, "nem consulta o banco");
  const sem = txFalsa({ tabela: false });
  await assert.rejects(salvarCadastro(sem.tx, EMPRESA, { anteriores: [], origens: ["a.com.br"] }, ENV),
    (e: unknown) => e instanceof MarketingError && e.code === "PAGINA_EMBUTIDA_INDISPONIVEL");
  assert.equal(sem.consultas.some((c) => c.sql.startsWith("DELETE") || c.sql.startsWith("INSERT")), false);
  assert.deepEqual(await lerCadastro(sem.tx, EMPRESA), { disponivel: false, origens: [], codigo: "buffet-a" });
  assert.equal(esquemaSalvarOrigens.safeParse({ anteriores: [], origens: [], extra: 1 }).success, false, "campo a mais recusado");
});

test("rota: ler com MARKETING_VISUALIZAR, salvar só com MARKETING_SITE_EDITAR (D-E2-3)", () => {
  const rota = readFileSync("app/api/admin/marketing/site-embutido/route.ts", "utf8");
  assert.match(rota, /export async function GET[\s\S]*capacidade: "MARKETING_VISUALIZAR"/);
  assert.match(rota, /export async function POST[\s\S]*capacidade: "MARKETING_SITE_EDITAR"/);
  assert.match(rota, /tenant\.empresaComprovada/);
  const site = readFileSync("components/admin/marketing/MarketingSite.tsx", "utf8");
  assert.match(site, /\['publicacao', 'Publicação'\], \['nosite', 'No seu site'\]\]/, "aba própria depois de Publicação (D-E2-1)");
});

test("altura: mensagem só com um número, com os mesmos limites do embed.js", () => {
  assert.deepEqual(mensagemDeAltura(812.2), { tipo: TIPO_MENSAGEM_ALTURA, altura: 813 });
  assert.equal(mensagemDeAltura(0), null);
  assert.equal(mensagemDeAltura(Number.NaN), null);
  const embed = readFileSync("public/embed.js", "utf8");
  assert.ok(embed.includes(`dados.tipo !== "${TIPO_MENSAGEM_ALTURA}"`));
  assert.ok(embed.includes(`Math.max(dados.altura, ${ALTURA_MINIMA}), ${ALTURA_MAXIMA}`));
  assert.ok(embed.includes(CODIGO_EMPRESA_PUBLICA.source), "mesmo formato de código de empresas.codigo");
});

/** Roda o public/embed.js num documento falso e devolve o iframe criado e o ouvinte de mensagens. */
function rodarEmbed(atributos: Record<string, string>, src = "https://iafest.demerzellabs.com.br/embed.js") {
  const inseridos: Array<Record<string, unknown>> = [];
  let ouvinte: ((e: unknown) => void) | null = null;
  const script = {
    src,
    getAttribute: (n: string) => atributos[n] ?? null,
    nextSibling: null,
    parentNode: { insertBefore: (el: Record<string, unknown>) => { inseridos.push(el); } },
  };
  const documento = {
    currentScript: script,
    createElement: () => {
      const atrib: Record<string, string> = {};
      return { style: {}, contentWindow: { janela: "do-iframe" }, setAttribute: (n: string, v: string) => { atrib[n] = v; }, atrib };
    },
  };
  const janela = { addEventListener: (tipo: string, f: (e: unknown) => void) => { if (tipo === "message") ouvinte = f; } };
  vm.runInNewContext(readFileSync("public/embed.js", "utf8"), { document: documento, window: janela, URL, Math, isFinite });
  return { iframe: inseridos[0] as { src: string; title: string; style: Record<string, string>; contentWindow: unknown; atrib: Record<string, string> } | undefined, ouvinte: ouvinte as ((e: unknown) => void) | null };
}

test("embed.js: cria o iframe da tela certa e só aceita a altura do próprio iframe", () => {
  const { iframe, ouvinte } = rodarEmbed({ "data-buffet": "buffet-a", "data-pagina": "saloes" });
  assert.ok(iframe && ouvinte);
  assert.equal(iframe.src, "https://iafest.demerzellabs.com.br/e/buffet-a/saloes");
  assert.equal(iframe.style.height, "720px");
  assert.equal(iframe.atrib.loading, "lazy");
  const base = "https://iafest.demerzellabs.com.br";
  ouvinte({ origin: base, source: iframe.contentWindow, data: { tipo: "iafest-altura", altura: 1500.4 } });
  assert.equal(iframe.style.height, "1500px");
  ouvinte({ origin: "https://outro.com", source: iframe.contentWindow, data: { tipo: "iafest-altura", altura: 900 } });
  ouvinte({ origin: base, source: { outra: true }, data: { tipo: "iafest-altura", altura: 900 } });
  ouvinte({ origin: base, source: iframe.contentWindow, data: { tipo: "outra", altura: 900 } });
  ouvinte({ origin: base, source: iframe.contentWindow, data: { tipo: "iafest-altura", altura: "900" } });
  ouvinte({ origin: base, source: iframe.contentWindow, data: null });
  assert.equal(iframe.style.height, "1500px", "mensagens de fora, de outra janela ou estranhas não mudam nada");
  ouvinte({ origin: base, source: iframe.contentWindow, data: { tipo: "iafest-altura", altura: 10 } });
  assert.equal(iframe.style.height, `${ALTURA_MINIMA}px`);
  ouvinte({ origin: base, source: iframe.contentWindow, data: { tipo: "iafest-altura", altura: 1e9 } });
  assert.equal(iframe.style.height, `${ALTURA_MAXIMA}px`);
});

test("embed.js: tela desconhecida vira datas livres; código inválido não cria nada", () => {
  assert.equal(rodarEmbed({ "data-buffet": "buffet-a", "data-pagina": "orcamento" }).iframe?.src, "https://iafest.demerzellabs.com.br/e/buffet-a/disponibilidade");
  assert.equal(rodarEmbed({ "data-buffet": "buffet-a" }).iframe?.src, "https://iafest.demerzellabs.com.br/e/buffet-a/disponibilidade");
  for (const codigo of ["", "Buffet", "a", "buffet-a/../admin", "buffet-a\"><script>"])
    assert.equal(rodarEmbed({ "data-buffet": codigo }).iframe, undefined, codigo);
});
