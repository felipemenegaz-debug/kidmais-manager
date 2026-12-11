import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analisarProjeto,
  ARQUIVO_LINHA_DE_BASE,
  comparar,
  INFRAESTRUTURA,
  lerImports,
  linhaDeBaseDe,
  maiorBlocoCiclico,
  moduloDeLib,
  repositorioDoDisco,
  repositorioEmMemoria,
  resolver,
  serializarLinhaDeBase,
  type LinhaDeBase,
} from "./fronteiras-analise.ts";

/**
 * Catraca de imports entre módulos de `lib/` (pastas de primeiro nível). Proteção contra PIORA POR DESCUIDO, não
 * fronteira de segurança nem prova contra quem quer burlar: congela as dependências de hoje
 * (lib/arquitetura/fronteiras-linha-de-base.json) e reprova dependência nova, para a correção acontecer aos poucos.
 *
 * Regras:
 * 1. Grafo de imports estáticos (valor e tipo: `import`, `export ... from`, `import x = require()`, `import()` e
 *    `require()` com string literal, `import("x")` de tipo) entre módulos de lib/. Arquivos `*.test.*` ficam fora.
 * 2. Pares módulo→módulo congelados: par novo reprova; par da linha de base que sumiu reprova pedindo a remoção. A
 *    contagem de imports por par não entra (evita conflito entre PRs paralelas).
 * 3. Módulo novo em lib/ precisa ser acrescentado em "modulos", e seus pares em "pares", de propósito.
 * 4. Infraestrutura (INFRAESTRUTURA em fronteiras-analise.ts: db, http, imagens, ui, config) não importa domínio: as violações
 *    de hoje estão em "dividaInfraestrutura"; nova reprova com mensagem própria.
 * 5. Arquivo de app/ ou components/ que importa `pg` ou `lib/db/**` por valor (import direto): lista congelada em
 *    "bancoForaDeLib"; arquivo novo reprova; arquivo que saiu reprova pedindo a remoção.
 * 6. Arquivo com "use client" (em lib/, app/ ou components/) não alcança, por imports de valor transitivos, pg,
 *    lib/db/postgres, lib/config/flags, lib/config/ler, lib/config/subida (registro e leitor único das flags), server-only,
 *    next/headers, node:fs, node:child_process nem node:worker_threads (subcaminhos
 *    contam: node:fs/promises, pg/...). Sem linha de base: hoje zero. A mensagem traz a cadeia inteira.
 * 7. O maior bloco cíclico entre módulos não cresce; quando cai, o número da linha de base precisa descer junto.
 *
 * Resolução: `@/x` e relativos contra a raiz; arquivo exato, `x.<ext>` (`.js` acha `.ts`), `x/index.<ext>`; o resto é
 * pacote externo (folha), com embutidos do Node normalizados para `node:<nome>`. Import do repositório que não resolve
 * reprova (falha fechada).
 *
 * Limites (o que NÃO prova):
 * - imports escondidos de propósito: `import()`/`require()` com nome calculado ou string montada, `eval`, `new Function`,
 *   `createRequire`, `module.require`; são listados (os não literais) na saída do teste, mas não entram no grafo;
 * - import de valor cujo nome só é usado como tipo conta como valor (o bundler o apaga; aqui é tratado de forma
 *   conservadora): pode gerar falso positivo nas regras 5 e 6, nunca falso negativo;
 * - aliases de bundler além do `@/` do tsconfig, `exports`/`browser` de package.json e pastas com package.json não são
 *   resolvidos (só existe o `@/`); pacote externo é folha (o que ele importa por dentro não é seguido);
 * - regra 5 é import direto: app/components que chegam ao banco por um serviço de lib/ estão certos e não contam;
 * - regra 6 olha só o grafo de imports: não sabe de Server Actions (proibidas pelo guarda-rotas.test.ts) nem de código
 *   que o bundler elimina por `typeof window`;
 * - arquivos auxiliares de teste que não seguem `*.test.*` (ex.: `*.test-apoio.cjs`) entram no grafo como produto;
 * - imports de lib/ para app/ ou components/ não são regra aqui.
 *
 * Gerador (só de propósito): node --experimental-strip-types lib/arquitetura/fronteiras-gerar.ts [--gravar]
 */

const raiz = join(import.meta.dirname, "..", "..");
const inicio = performance.now();
const resultado = analisarProjeto(repositorioDoDisco(raiz));
const msAnalise = Math.round(performance.now() - inicio);
const textoBase = readFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE), "utf8").replaceAll("\r\n", "\n");
const base = JSON.parse(textoBase) as LinhaDeBase;
const comparacao = comparar(resultado, base);

test("inventário: lib/, app/ e components/ analisados e todo import do repositório resolve para arquivo", (t) => {
  t.diagnostic(`${resultado.arquivosLidos} arquivos lidos em ${msAnalise} ms; ${resultado.modulos.length} módulos, ${resultado.pares.size} pares, ` +
    `${resultado.bancoForaDeLib.size} arquivos de app/components com banco, ${resultado.clientes.length} componentes client ` +
    `(${resultado.alcancadosPorClientes} arquivos alcançados por eles), ${resultado.violacoesCliente.length} violações client`);
  if (resultado.dinamicos.length) t.diagnostic(`import()/require() não literais (fora do grafo, limite declarado): ${resultado.dinamicos.join(", ")}`);
  assert.ok(resultado.modulos.length >= 40, `só ${resultado.modulos.length} módulos em lib/; a varredura quebrou?`);
  assert.ok(resultado.pares.size >= 200, `só ${resultado.pares.size} pares; a leitura de imports quebrou?`);
  assert.ok(resultado.clientes.length >= 100, `só ${resultado.clientes.length} componentes client; a detecção de "use client" quebrou?`);
  assert.deepEqual(resultado.naoResolvidos, [], "imports do repositório que não resolvem (corrija o caminho ou estenda a resolução deste teste)");
});

test("linha de base: formato estável (gerador), ordenada, sem repetição e coerente", () => {
  assert.deepEqual(comparacao.coerencia, []);
  assert.equal(textoBase, serializarLinhaDeBase(base), `${ARQUIVO_LINHA_DE_BASE} fora do formato do gerador (JSON com 2 espaços, uma entrada por linha, LF).`);
});

test("regra 3: módulos de lib/ são os da linha de base (módulo novo entra de propósito)", () => {
  assert.deepEqual(comparacao.modulos, []);
});

test("regra 2: nenhuma dependência nova entre módulos de lib/", () => {
  assert.deepEqual(comparacao.paresNovos, []);
});

test("regra 2: a linha de base só diminui (par que deixou de existir sai dela)", () => {
  assert.deepEqual(comparacao.paresSumidos, []);
});

test("regra 4: infraestrutura não importa domínio (dívida de hoje congelada; nova reprova)", (t) => {
  t.diagnostic(`infraestrutura: ${Object.keys(INFRAESTRUTURA).join(", ")}; dívida congelada: ${base.dividaInfraestrutura.length} par(es)`);
  assert.deepEqual([...comparacao.infraNovas, ...comparacao.infraSumidas], []);
});

test("regra 5: banco (pg, lib/db/**) fora de lib/ só nos arquivos congelados de app/ e components/", (t) => {
  t.diagnostic(`${base.bancoForaDeLib.length} arquivo(s) de app/components com banco congelados`);
  assert.deepEqual([...comparacao.bancoNovos, ...comparacao.bancoSumidos], []);
});

test('regra 6: componente "use client" não alcança código de servidor por imports de valor', () => {
  assert.deepEqual(comparacao.clientes, []);
});

test("regra 7: o maior bloco cíclico entre módulos não cresce", (t) => {
  t.diagnostic(`maior bloco cíclico: ${resultado.maiorBloco.length} módulos (linha de base ${base.maiorBlocoCiclico}): ${resultado.maiorBloco.join(", ")}`);
  assert.deepEqual(comparacao.bloco, []);
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes do analisador, com fontes sintéticas.
// ---------------------------------------------------------------------------------------------------------------------

test("analisador: formas de import, valor × tipo, e import()/require() não literais", () => {
  const lido = lerImports("lib/a/x.ts", [
    'import { a } from "./v1";',
    'import type { T } from "./t1";',
    'import { type U, type V } from "./t2";',
    'import { type W, w } from "./v2";',
    'import "./v3";',
    'import * as ns from "./v4";',
    'export { b } from "./v5";',
    'export type { X } from "./t3";',
    'export * from "./v6";',
    'export type * from "./t4";',
    'import eq = require("./v7");',
    "type Y = typeof import(\"./t5\");",
    "const c = () => import(\"./v8\");",
    "const d = require(`./v9`);",
    "const nome = './x'; const e = import(nome); const f = require('./' + nome);",
    "// import { z } from \"./comentario\";",
    "const s = 'import(\"./string\")';",
  ].join("\n"));
  const por = (tipo: boolean) => lido.imports.filter((i) => i.tipo === tipo).map((i) => i.especificador).sort();
  assert.deepEqual(por(false), ["./v1", "./v2", "./v3", "./v4", "./v5", "./v6", "./v7", "./v8", "./v9"]);
  assert.deepEqual(por(true), ["./t1", "./t2", "./t3", "./t4", "./t5"]);
  assert.deepEqual(lido.dinamicos, [15, 15]);
  assert.equal(lido.imports.find((i) => i.especificador === "./v8")?.linha, 13);
  assert.equal(lido.useClient, false);
});

test('analisador: "use client" só no prólogo do arquivo', () => {
  assert.equal(lerImports("c.tsx", '"use client";\nimport x from "y";\nexport const A = () => <div>{x}</div>;').useClient, true);
  assert.equal(lerImports("c.tsx", "'use strict';\n'use client';\nexport const A = 1;").useClient, true);
  assert.equal(lerImports("c.tsx", 'import x from "y";\n"use client";\nexport const A = x;').useClient, false);
  assert.equal(lerImports("c.tsx", '// "use client";\nexport const A = 1;').useClient, false);
  assert.equal(lerImports("c.tsx", 'export function f() { "use client"; return 1; }').useClient, false);
});

test("analisador: resolução (@/, relativo, .js → .ts, index, arquivo exato, pacote, embutido do Node)", () => {
  const repo = repositorioEmMemoria({ "lib/a/x.ts": "", "lib/a/y.tsx": "", "lib/b/index.ts": "", "lib/c/dados.json": "", "lib/d.ts": "", "lib/d/index.ts": "" });
  const r = (esp: string, de = "lib/a/z.ts") => resolver(esp, de, repo);
  assert.deepEqual(r("@/lib/a/x"), { tipo: "arquivo", caminho: "lib/a/x.ts" });
  assert.deepEqual(r("./x"), { tipo: "arquivo", caminho: "lib/a/x.ts" });
  assert.deepEqual(r("./x.ts"), { tipo: "arquivo", caminho: "lib/a/x.ts" });
  assert.deepEqual(r("./x.js"), { tipo: "arquivo", caminho: "lib/a/x.ts" });
  assert.deepEqual(r("./y"), { tipo: "arquivo", caminho: "lib/a/y.tsx" });
  assert.deepEqual(r("../b"), { tipo: "arquivo", caminho: "lib/b/index.ts" });
  assert.deepEqual(r("@/lib/c/dados.json"), { tipo: "arquivo", caminho: "lib/c/dados.json" });
  // Arquivo antes de pasta com index, como o TypeScript.
  assert.deepEqual(r("@/lib/d"), { tipo: "arquivo", caminho: "lib/d.ts" });
  assert.deepEqual(r("./nao-existe"), { tipo: "nao-resolvido" });
  assert.deepEqual(r("pg"), { tipo: "pacote", nome: "pg" });
  assert.deepEqual(r("fs"), { tipo: "pacote", nome: "node:fs" });
  assert.deepEqual(r("fs/promises"), { tipo: "pacote", nome: "node:fs/promises" });
  assert.deepEqual(r("node:child_process"), { tipo: "pacote", nome: "node:child_process" });
  assert.deepEqual(r("next/headers"), { tipo: "pacote", nome: "next/headers" });
  assert.equal(moduloDeLib("lib/agenda/services/x.ts"), "agenda");
  assert.equal(moduloDeLib("lib/solto.ts"), "solto");
  assert.equal(moduloDeLib("app/x/page.tsx"), null);
});

test("analisador: maior bloco cíclico (Tarjan) e desempate determinístico", () => {
  assert.deepEqual(maiorBlocoCiclico(["a -> b", "b -> c", "c -> a", "c -> d", "d -> e"]), ["a", "b", "c"]);
  assert.deepEqual(maiorBlocoCiclico(["x -> y", "y -> x", "a -> b", "b -> a"]), ["a", "b"]);
  assert.deepEqual(maiorBlocoCiclico(["a -> b", "b -> c"]), []);
});

/** Repositório sintético pequeno, com linha de base gerada dele. */
const FONTES_BASE: Record<string, string> = {
  "lib/db/postgres.ts": 'import { Pool } from "pg";\nexport const pool = new Pool();',
  "lib/db/errors.ts": "export class ErroBanco extends Error {}",
  "lib/http/resposta.ts": 'import { ErroBanco } from "@/lib/db/errors";\nexport const responder = (e: unknown) => e instanceof ErroBanco;',
  "lib/agenda/servico.ts": 'import { pool } from "../db/postgres";\nimport type { Festa } from "@/lib/festas/tipos";\nexport const listar = (f: Festa) => pool.query(String(f));',
  "lib/festas/tipos.ts": "export type Festa = { id: string };",
  "lib/festas/regra.ts": 'import { listar } from "@/lib/agenda/servico";\nexport const r = listar;',
  "lib/festas/regra.test.ts": 'import { responder } from "@/lib/http/resposta";\nvoid responder;',
  "lib/util/formato.ts": "export const formatar = (s: string) => s.trim();",
  "app/api/x/route.ts": 'import { pool } from "@/lib/db/postgres";\nexport async function GET() { return Response.json(await pool.query("select 1")); }',
  "app/api/y/route.ts": 'import type { pool } from "@/lib/db/postgres";\nimport { listar } from "@/lib/agenda/servico";\nexport async function GET() { return Response.json(listar as unknown as typeof pool); }',
  "components/Lista.tsx": '"use client";\nimport { formatar } from "@/lib/util/formato";\nimport type { Festa } from "@/lib/festas/tipos";\nexport const Lista = (p: { f: Festa }) => <p>{formatar(p.f.id)}</p>;',
};
const INFRA_SINT = { db: "sintético", http: "sintético" };
const analisarSint = (extras: Record<string, string | null> = {}, baseAlterada?: (b: LinhaDeBase) => LinhaDeBase) => {
  const baseSint = linhaDeBaseDe(analisarProjeto(repositorioEmMemoria(FONTES_BASE)), INFRA_SINT);
  const fontes = Object.fromEntries(Object.entries({ ...FONTES_BASE, ...extras }).filter((e): e is [string, string] => e[1] !== null));
  const r = analisarProjeto(repositorioEmMemoria(fontes));
  return { r, c: comparar(r, baseAlterada ? baseAlterada(baseSint) : baseSint, INFRA_SINT), base: baseSint };
};

test("autoteste: linha de base sintética (tipo conta no grafo, teste fica fora, determinística)", () => {
  const { r, c, base: b } = analisarSint();
  assert.deepEqual(b.pares, ["agenda -> db", "agenda -> festas", "festas -> agenda", "http -> db"]);
  assert.deepEqual(b.modulos, ["agenda", "db", "festas", "http", "util"]);
  assert.deepEqual(b.bancoForaDeLib, ["app/api/x/route.ts"]);
  assert.deepEqual(b.dividaInfraestrutura, []);
  assert.equal(b.maiorBlocoCiclico, 2);
  assert.deepEqual(r.clientes, ["components/Lista.tsx"]);
  assert.deepEqual(Object.values(c).flat(), []);
  // Ordem de entrada não muda a saída.
  const invertido = Object.fromEntries(Object.entries(FONTES_BASE).reverse());
  assert.equal(serializarLinhaDeBase(linhaDeBaseDe(analisarProjeto(repositorioEmMemoria(invertido)), INFRA_SINT)), serializarLinhaDeBase(b));
});

test("autoteste: par novo reprova com arquivo, linha e as três saídas", () => {
  const { c } = analisarSint({ "lib/util/formato.ts": 'import type { Festa } from "@/lib/festas/tipos";\n\nexport const formatar = (s: string, f?: Festa) => s.trim() + (f?.id ?? "");' });
  assert.equal(c.paresNovos.length, 1);
  assert.match(c.paresNovos[0], /^lib\/util\/formato\.ts:1 importa "@\/lib\/festas\/tipos": dependência nova entre módulos util -> festas/);
  assert.match(c.paresNovos[0], /acrescente "util -> festas" em "pares" de lib\/arquitetura\/fronteiras-linha-de-base\.json/);
  assert.deepEqual(c.paresSumidos, []);
});

test("autoteste: módulo novo reprova (em modulos e no par), e par sumido pede remoção", () => {
  const novo = analisarSint({ "lib/novo/x.ts": 'import { pool } from "@/lib/db/postgres";\nexport const y = pool;' }).c;
  assert.equal(novo.modulos.length, 1);
  assert.match(novo.modulos[0], /^lib\/novo\/: módulo novo/);
  assert.match(novo.paresNovos[0], /novo -> db \(módulo novo: novo\)/);
  const sumido = analisarSint({ "lib/festas/regra.ts": "export const r = 1;" }).c;
  assert.deepEqual(sumido.paresSumidos, ['"festas -> agenda" está em "pares" de lib/arquitetura/fronteiras-linha-de-base.json, mas nenhum import cria mais esse par. Remova a linha (a linha de base só diminui).']);
  assert.match(sumido.bloco[0], /caiu de 2 para 0/);
  const removido = analisarSint({}, (b) => ({ ...b, pares: b.pares.filter((p) => p !== "agenda -> festas") })).c;
  assert.match(removido.paresNovos[0], /^lib\/agenda\/servico\.ts:2 .*agenda -> festas/);
});

test("autoteste: infraestrutura importando domínio tem mensagem própria; dívida congelada passa", () => {
  const extra = { "lib/db/errors.ts": 'import { listar } from "@/lib/agenda/servico";\nexport class ErroBanco extends Error {}\nvoid listar;' };
  const { c } = analisarSint(extra);
  assert.deepEqual(c.paresNovos, []);
  assert.equal(c.infraNovas.length, 1);
  assert.match(c.infraNovas[0], /^lib\/db\/errors\.ts:1 importa "@\/lib\/agenda\/servico": db é infraestrutura \(sintético\) e não pode depender do domínio agenda/);
  assert.match(c.bloco[0], /cresceu de 2 para 3/);
  // Só em "pares" (sem dívida) continua reprovando; nos dois, passa.
  const soPares = analisarSint(extra, (b) => ({ ...b, pares: [...b.pares, "db -> agenda"].sort(), maiorBlocoCiclico: 3 })).c;
  assert.match(soPares.infraNovas[0], /só em "pares"/);
  const congelada = analisarSint(extra, (b) => ({ ...b, pares: [...b.pares, "db -> agenda"].sort(), dividaInfraestrutura: ["db -> agenda"], maiorBlocoCiclico: 3 })).c;
  assert.deepEqual(Object.values(congelada).flat(), []);
  // Dívida paga pede remoção; dívida que não é par é incoerência.
  const paga = analisarSint({}, (b) => ({ ...b, pares: [...b.pares, "db -> agenda"].sort(), dividaInfraestrutura: ["db -> agenda"] })).c;
  assert.equal(paga.infraSumidas.length, 1);
  const incoerente = analisarSint({}, (b) => ({ ...b, dividaInfraestrutura: ["http -> festas"] })).c;
  assert.match(incoerente.coerencia[0], /não em "pares"/);
});

test("autoteste: banco fora de lib/ (pg ou lib/db por valor, direto); tipo e serviço não contam", () => {
  const { c } = analisarSint({
    "app/novo/page.tsx": 'import { Client } from "pg";\nexport default function P() { return String(Client); }',
    "components/Painel.tsx": 'import type { Pool } from "pg";\nimport { listar } from "@/lib/agenda/servico";\nexport const P = (p: Pool) => listar(p as never);',
    "app/api/z/route.test.ts": 'import { pool } from "@/lib/db/postgres";\nvoid pool;',
  });
  assert.equal(c.bancoNovos.length, 1);
  assert.match(c.bancoNovos[0], /^app\/novo\/page\.tsx:1 importa "pg": acesso ao banco fora de lib\//);
  const saiu = analisarSint({ "app/api/x/route.ts": "export async function GET() { return new Response(); }" }).c;
  assert.match(saiu.bancoSumidos[0], /"app\/api\/x\/route\.ts" está em "bancoForaDeLib"/);
});

test("autoteste: client alcançando servidor, com a cadeia inteira; import de tipo não conta", () => {
  const cadeia = analisarSint({ "lib/util/formato.ts": 'import { listar } from "@/lib/agenda/servico";\nexport const formatar = (s: string) => s.trim();\nvoid listar;' });
  assert.deepEqual(cadeia.c.clientes.length, 1);
  assert.match(cadeia.c.clientes[0], /^components\/Lista\.tsx \("use client"\) alcança lib\/db\/postgres por imports de valor: components\/Lista\.tsx:2 → lib\/util\/formato\.ts:1 → lib\/agenda\/servico\.ts:1 → lib\/db\/postgres\.ts\./);
  // Só de tipo: não alcança.
  assert.deepEqual(analisarSint({ "lib/util/formato.ts": 'import type { listar } from "@/lib/agenda/servico";\nexport const formatar = (s: string): ReturnType<typeof listar> | string => s.trim();' }).c.clientes, []);
  // Pacote de servidor (subcaminho), via index e import() dinâmico literal.
  const pacote = analisarSint({
    "lib/util/formato.ts": 'export { ler } from "../util2";\nexport const formatar = (s: string) => s;',
    "lib/util2/index.ts": 'export const ler = () => import("node:fs/promises");',
  }, (b) => ({ ...b, modulos: [...b.modulos, "util2"].sort(), pares: [...b.pares, "util -> util2"].sort() }));
  assert.deepEqual(pacote.c.paresNovos, []);
  assert.match(pacote.c.clientes[0], /alcança node:fs por imports de valor: components\/Lista\.tsx:2 → lib\/util\/formato\.ts:1 → lib\/util2\/index\.ts:1 → node:fs\/promises\./);
  // server-only e next/headers por "fs" sem prefixo também casam.
  const direto = analisarSint({ "components/Outro.tsx": '"use client";\nimport "server-only";\nexport const O = 1;', "app/x/Cli.tsx": '"use client";\nimport { readFileSync } from "fs";\nexport const C = readFileSync;' });
  assert.deepEqual(direto.c.clientes.map((m) => m.split(" por ")[0]), ['app/x/Cli.tsx ("use client") alcança node:fs', 'components/Outro.tsx ("use client") alcança server-only']);
  // Leitor único e registro de flags (lib/config): nomes, convenções e notas internas não vão para o navegador.
  const config = analisarSint({
    "lib/config/flags.ts": 'export const FLAGS = [] as const;',
    "lib/config/ler.ts": 'import { FLAGS } from "./flags.ts";\nexport const flagLigada = (n: string) => FLAGS.length > 0 && !!n;',
    "components/Painel.tsx": '"use client";\nimport { flagLigada } from "@/lib/config/ler";\nexport const P = flagLigada;',
    "components/Registro.tsx": '"use client";\nimport { FLAGS } from "@/lib/config/flags";\nexport const R = FLAGS;',
  }, (b) => ({ ...b, modulos: [...b.modulos, "config"].sort() }));
  assert.deepEqual(config.c.clientes.map((m) => m.split(" por ")[0]), ['components/Painel.tsx ("use client") alcança lib/config/ler', 'components/Registro.tsx ("use client") alcança lib/config/flags']);
});

test("autoteste: linha de base fora de ordem ou repetida é incoerente", () => {
  const { c } = analisarSint({}, (b) => ({ ...b, pares: [...b.pares].reverse() }));
  assert.match(c.coerencia[0], /"pares" .* precisa estar ordenada/);
  const repetida = analisarSint({}, (b) => ({ ...b, bancoForaDeLib: [...b.bancoForaDeLib, ...b.bancoForaDeLib] })).c;
  assert.match(repetida.coerencia[0], /"bancoForaDeLib" .* sem repetição/);
});
