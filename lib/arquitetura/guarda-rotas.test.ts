import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  analisarExportacao,
  diretivasUseServer,
  guardasCumpridas,
  handlersDoArquivo,
  justificativaDaGuarda,
  refDe,
  type Analise,
  type Guarda,
  type LeitorFonte,
  type Primitiva,
} from "./guarda-rotas-analise.ts";
import { CATEGORIAS_ISENTAS, GUARDAS, ISENTAS, PRIMITIVAS } from "./guarda-rotas-registro.ts";

/**
 * Guarda de rotas: todo handler HTTP exportado por `app/**\/route.ts` chama uma guarda registrada ou está na lista
 * explícita de isentas (lib/arquitetura/guarda-rotas-registro.ts). O proxy.ts NÃO autentica; cada rota chama a própria
 * guarda, e este teste impede que uma rota nova nasça sem ela sem que alguém perceba.
 *
 * O que o teste prova:
 * - presença de uma CHAMADA (não só import) a uma guarda importada do módulo registrado, no corpo do handler ou na
 *   expressão que o define, seguindo funções de nível superior do próprio route.ts e reexports;
 * - que cada guarda registrada chega, no próprio código, a uma primitiva (leitura de sessão/credencial) ou a outra guarda
 *   registrada (um nível de módulo; funções locais do módulo da guarda são seguidas);
 * - que a lista de isentas só diminui (entrada sem handler, ou handler que já chama guarda, falha) e que guarda sem uso
 *   sai do registro;
 * - que nenhuma rota de `app/api/admin/**` fica isenta ou protegida só por guarda que não seja de sessão administrativa;
 * - falha fechada no inventário: handler exportado por desestruturação, classe ou `export =`, `export *`, arquivo
 *   `route.<tsx|js|jsx|...>` (só `route.ts` é varrido), pasta `pages/`, `src/app` ou `src/pages`, `pageExtensions` no
 *   next.config, e qualquer diretiva "use server" (Server Action é endpoint público fora desta varredura).
 * - `export default` de route.ts não vira handler no Next (só exports nomeados por método), por isso não é tratado.
 *
 * Limites honestos (o que NÃO prova):
 * - que a chamada roda em todos os caminhos: uma guarda dentro de `if (false)` ou depois de um `return` antecipado conta;
 * - que a função que contém a chamada é invocada: `const nunca = async () => { await exigir(request) }; void nunca;`
 *   conta. Fechar isso quebraria o padrão legítimo de callback (`consultarFinanceiro(request, (tx, tenant) => ...)`);
 * - que o resultado é respeitado (ex.: `await guarda(request).catch(() => null)` conta);
 * - que o papel, a empresa ou a capacidade exigidos são os certos para aquela rota;
 * - nada sobre o que roda dentro das rotas isentas (PUBLICO_POR_TOKEN confia no serviço, sem verificação aqui);
 * - código fora de `route.ts` (páginas, Server Components) e chamadas por caminho dinâmico (`import()`, chave computada).
 * Não substitui revisão de classe A de rota nova ou de mudança no registro.
 */

const raiz = join(import.meta.dirname, "..", "..");
const REGISTRO = "lib/arquitetura/guarda-rotas-registro.ts";

const ler: LeitorFonte = (chave) => {
  for (const sufixo of [".ts", ".tsx", "/index.ts"]) {
    const caminho = join(raiz, chave + sufixo);
    if (existsSync(caminho)) return readFileSync(caminho, "utf8");
  }
  return null;
};

/** Arquivos sob `dir` (fora de node_modules e .next) cujo nome satisfaz `filtro`. */
function arquivos(dir: string, filtro: (nome: string) => boolean): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === "node_modules" || nome === ".next" ? [] : arquivos(caminho, filtro);
    return filtro(nome) ? [caminho] : [];
  });
}
const rotas = (dir: string) => arquivos(dir, (nome) => nome === "route.ts");
const relativo = (caminho: string) => relative(raiz, caminho).replaceAll("\\", "/");

type Handler = { arquivo: string; metodo: string; analise: Analise; guardas: Guarda[] };

const cache = new Map();
const problemasDeInventario: string[] = [];
const handlers: Handler[] = [];
for (const caminho of rotas(join(raiz, "app")).sort()) {
  const arquivo = relativo(caminho);
  const chave = arquivo.replace(/\.ts$/, "");
  const { metodos, problemas } = handlersDoArquivo(chave, readFileSync(caminho, "utf8"));
  problemasDeInventario.push(...problemas);
  for (const metodo of metodos) {
    const analise = analisarExportacao(chave, metodo, ler, cache);
    problemasDeInventario.push(...analise.problemas.map((p) => `${arquivo} ${metodo}: ${p}`));
    handlers.push({ arquivo, metodo, analise, guardas: guardasCumpridas(analise, GUARDAS) });
  }
}
const idDe = (h: { arquivo: string; metodo: string }) => `${h.arquivo} ${h.metodo}`;
const porId = new Map(handlers.map((h) => [idDe(h), h]));
const isentas = new Map(ISENTAS.map((i) => [idDe(i), i]));

test("inventário: todas as rotas analisadas, sem export * nem reexport quebrado", () => {
  assert.ok(handlers.length >= 300, `só ${handlers.length} handlers encontrados; a varredura de app/ quebrou?`);
  assert.deepEqual(problemasDeInventario, [], "rotas que o analisador não consegue ler");
});

test("roteadores: só app/**/route.ts existe como rota (sem outra extensão, pages/, src/ nem pageExtensions)", () => {
  // Extensões padrão do Next (pageExtensions: tsx, ts, jsx, js) e variantes de módulo; `route.test.ts` não casa.
  const outras = arquivos(join(raiz, "app"), (nome) => /^route\.(tsx|jsx|js|mjs|cjs|mts|cts)$/.test(nome))
    .map((c) => `${relativo(c)}: arquivo de rota fora da varredura; renomeie para route.ts (só route.ts é conferido por este teste).`);
  const roteadores = ["pages", "src/app", "src/pages"].filter((p) => existsSync(join(raiz, p)))
    .map((p) => `${p}/: roteador fora da varredura deste teste (só app/**/route.ts é conferido); mova para app/ ou estenda o teste antes.`);
  const configs = ["next.config.ts", "next.config.js", "next.config.mjs", "next.config.cjs"]
    .filter((n) => existsSync(join(raiz, n)) && readFileSync(join(raiz, n), "utf8").includes("pageExtensions"))
    .map((n) => `${n}: pageExtensions muda quais arquivos são rotas; ajuste a varredura deste teste antes.`);
  assert.deepEqual([...outras, ...roteadores, ...configs], []);
});

test('nenhuma Server Action ("use server") em app/, components/ ou lib/', () => {
  const achados = ["app", "components", "lib"].flatMap((pasta) =>
    arquivos(join(raiz, pasta), (nome) => /\.(ts|tsx)$/.test(nome)).flatMap((caminho) =>
      diretivasUseServer(caminho, readFileSync(caminho, "utf8")).map((linha) =>
        `${relativo(caminho)}:${linha}: diretiva "use server" cria Server Action, que é endpoint público fora de route.ts. ` +
        `Estenda este teste (guarda das Server Actions) antes de usar.`)));
  assert.deepEqual(achados, []);
});

test("todo handler chama uma guarda registrada ou está na lista de isentas", () => {
  const faltando = handlers.filter((h) => h.guardas.length === 0 && !isentas.has(idDe(h)));
  assert.deepEqual(
    faltando.map((h) =>
      `${h.arquivo} ${h.metodo}: handler sem guarda registrada. Resolva de um destes jeitos: ` +
      `(1) chame no handler uma guarda de ${REGISTRO} — rota administrativa: \`await exigirApiAdminCrmDisponivel(request)\` ` +
      `importada de "@/lib/http/admin-crm-api" (ou um invólucro registrado: rotaMarketing, consultarFinanceiro, rotaNoTenant...); ` +
      `(2) se a rota é pública de propósito, acrescente { arquivo: "${h.arquivo}", metodo: "${h.metodo}", categoria, motivo } em ISENTAS ` +
      `de ${REGISTRO} — isso pede revisão de classe A.`),
    [],
  );
});

test("rotas de app/api/admin/** só com guarda de sessão administrativa", () => {
  const erradas = handlers
    .filter((h) => h.arquivo.startsWith("app/api/admin/"))
    .filter((h) => isentas.has(idDe(h)) || !h.guardas.some((g) => g.tipo === "SESSAO_ADMIN"))
    .map((h) => `${idDe(h)}: rota administrativa precisa chamar uma guarda SESSAO_ADMIN (ex.: exigirApiAdminCrmDisponivel); não pode ser isenta.`);
  assert.deepEqual(erradas, []);
});

test("lista de isentas: só diminui (cada entrada existe, não tem guarda, sem repetição, categoria e motivo)", () => {
  const erros: string[] = [];
  const vistos = new Set<string>();
  for (const i of ISENTAS) {
    const id = idDe(i);
    if (vistos.has(id)) erros.push(`${id}: entrada repetida em ISENTAS.`);
    vistos.add(id);
    if (!(i.categoria in CATEGORIAS_ISENTAS)) erros.push(`${id}: categoria "${i.categoria}" fora de CATEGORIAS_ISENTAS.`);
    if (i.motivo.trim().length < 10) erros.push(`${id}: motivo vazio ou curto demais.`);
    const h = porId.get(id);
    if (!h) erros.push(`${id}: entrada de ISENTAS sem handler correspondente (arquivo ou método não existe mais). Remova a entrada.`);
    else if (h.guardas.length) erros.push(`${id}: o handler já chama ${h.guardas.map(refDe).join(", ")}. Remova a entrada de ISENTAS (a lista só diminui).`);
  }
  assert.deepEqual(erros, []);
});

test("cada guarda registrada chega a uma primitiva ou a outra guarda registrada", () => {
  const erros = GUARDAS.flatMap((g) => justificativaDaGuarda(g, GUARDAS, PRIMITIVAS, ler, cache));
  const refs = GUARDAS.map(refDe);
  for (const ref of refs) if (refs.indexOf(ref) !== refs.lastIndexOf(ref)) erros.push(`${ref}: guarda repetida.`);
  assert.deepEqual(erros, []);
});

test("toda guarda registrada está em uso por alguma rota (direto ou como ligação de uma guarda em uso)", () => {
  const emUso = new Set(handlers.flatMap((h) => h.guardas.map(refDe)));
  let cresceu = true;
  while (cresceu) {
    cresceu = false;
    for (const g of GUARDAS) {
      if (!emUso.has(refDe(g))) continue;
      for (const alvo of g.liga) if (!emUso.has(alvo)) { emUso.add(alvo); cresceu = true; }
    }
  }
  const semUso = GUARDAS.filter((g) => !emUso.has(refDe(g))).map((g) => `${refDe(g)}: nenhuma rota usa esta guarda. Remova-a de GUARDAS.`);
  const primitivasSemUso = PRIMITIVAS.filter((p) => !emUso.has(p.ref)).map((p) => `${p.ref}: nenhuma guarda em uso liga a esta primitiva. Remova-a de PRIMITIVAS.`);
  assert.deepEqual([...semUso, ...primitivasSemUso], []);
});

test("primitivas existem e são exportadas pelo módulo registrado", () => {
  const erros: string[] = [];
  for (const p of PRIMITIVAS) {
    const [modulo, nome] = p.ref.split("#");
    if (modulo.startsWith("node:")) continue;
    const analise = analisarExportacao(modulo, nome, ler, cache);
    erros.push(...analise.problemas.map((x) => `${p.ref}: ${x}`));
  }
  assert.deepEqual(erros, []);
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes do analisador, com fontes sintéticas (sem tocar em app/).
// ---------------------------------------------------------------------------------------------------------------------

const PRIM_SINT: readonly Primitiva[] = [{ ref: "lib/p#lerCredencial", motivo: "primitiva sintética" }];
const GUARDAS_SINT: readonly Guarda[] = [
  { nome: "exigir", modulo: "lib/g", tipo: "SESSAO_ADMIN", liga: ["lib/p#lerCredencial"], motivo: "sintética" },
  { nome: "envolver", modulo: "lib/g", tipo: "SESSAO_ADMIN", liga: [], argumentoGuarda: 1, motivo: "sintética" },
  { nome: "deps", modulo: "lib/d", tipo: "SESSAO_ADMIN", liga: ["lib/g#exigir"], consumidor: { ref: "lib/c#atender", propriedades: ["autenticar"] }, motivo: "sintética" },
];
const LIB_SINT: Record<string, string> = {
  "lib/p": "export async function lerCredencial(token: string) { return token; }",
  "lib/g": [
    'import { lerCredencial } from "./p.ts";',
    "export async function exigir(r: Request) { return lerCredencial(r.url); }",
    "export async function envolver(r: Request, guarda: (r: Request) => Promise<unknown>, f: () => unknown) { await guarda(r); return f(); }",
  ].join("\n"),
  "lib/d": 'import { exigir } from "@/lib/g";\nexport function deps(r: Request) { return { autenticar: () => exigir(r) }; }',
  "lib/c": "export async function atender(d: { autenticar(): Promise<unknown> }) { await d.autenticar(); return 1; }",
};

function guardasDe(rota: string, metodo: string, extras: Record<string, string> = {}) {
  const fontes: Record<string, string> = { ...LIB_SINT, "app/x/route": rota, ...extras };
  const lerSint: LeitorFonte = (chave) => fontes[chave] ?? null;
  const analise = analisarExportacao("app/x/route", metodo, lerSint);
  assert.deepEqual(analise.problemas, [], `${metodo}: ${rota}`);
  return guardasCumpridas(analise, GUARDAS_SINT).map((g) => g.nome);
}

test("analisador: chamada da guarda importada conta; importar sem chamar não conta", () => {
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { await exigir(r); return new Response(); }', "GET"), ["exigir"]);
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { void exigir; return new Response(); }', "GET"), []);
  // Caminho relativo resolve para o mesmo módulo; namespace import também conta.
  assert.deepEqual(guardasDe('import { exigir } from "../../lib/g.ts";\nexport async function GET(r: Request) { await exigir(r); }', "GET"), ["exigir"]);
  assert.deepEqual(guardasDe('import * as g from "@/lib/g";\nexport async function GET(r: Request) { await g.exigir(r); }', "GET"), ["exigir"]);
  // Mesmo nome importado de OUTRO módulo não conta.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/outro";\nexport async function GET(r: Request) { await exigir(r); }', "GET"), []);
});

test("analisador: função local homônima e parâmetro que sombreia o import não contam", () => {
  assert.deepEqual(guardasDe("async function exigir(r: Request) { return r; }\nexport async function GET(r: Request) { await exigir(r); }", "GET"), []);
  assert.deepEqual(guardasDe('import { exigir as e } from "@/lib/g";\nexport async function GET(r: Request) { const e = async (x: Request) => x; await e(r); }', "GET"), []);
});

test("analisador: arquivo com GET protegido e POST sem guarda", () => {
  const rota = [
    'import { exigir } from "@/lib/g";',
    "export async function GET(r: Request) { await exigir(r); return new Response(); }",
    "export async function POST(r: Request) { return new Response(r.body); }",
  ].join("\n");
  assert.deepEqual(guardasDe(rota, "GET"), ["exigir"]);
  assert.deepEqual(guardasDe(rota, "POST"), []);
  assert.deepEqual(handlersDoArquivo("app/x/route", rota).metodos, ["GET", "POST"]);
});

test("analisador: export const POST = invólucro(...), handler por referência local e guarda por parâmetro", () => {
  // Invólucro que recebe a guarda por parâmetro: só conta com a guarda de sessão registrada no índice certo.
  assert.deepEqual(guardasDe('import { envolver, exigir } from "@/lib/g";\nexport const POST = (r: Request) => envolver(r, exigir, () => 1);', "POST"), ["envolver"]);
  assert.deepEqual(guardasDe('import { envolver } from "@/lib/g";\nconst falsa = async () => null;\nexport const POST = (r: Request) => envolver(r, falsa, () => 1);', "POST"), []);
  // `export const GET = atender` com a guarda dentro de uma função local.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nasync function atender(r: Request) { await exigir(r); }\nexport const GET = atender;', "GET"), ["exigir"]);
  // `export { atender as DELETE }` local.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nasync function atender(r: Request) { await exigir(r); }\nexport { atender as DELETE };', "DELETE"), ["exigir"]);
});

test("analisador: reexport é seguido até o arquivo de origem", () => {
  const outra = 'import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { await exigir(r); }\nexport async function POST() { return 1; }';
  assert.deepEqual(guardasDe('export { GET, POST } from "../y/route";', "GET", { "app/y/route": outra }), ["exigir"]);
  assert.deepEqual(guardasDe('export { GET, POST } from "../y/route";', "POST", { "app/y/route": outra }), []);
  assert.deepEqual(guardasDe('import { GET as h } from "../y/route";\nexport { h as PUT };', "PUT", { "app/y/route": outra }), ["exigir"]);
  // Reexport para arquivo inexistente vira problema (falha fechada).
  assert.deepEqual(analisarExportacao("app/x/route", "GET", (c) => (c === "app/x/route" ? 'export { GET } from "./nao-existe";' : null)).problemas, ["módulo app/x/nao-existe não encontrado"]);
  // export * esconde os métodos: o inventário reclama.
  assert.equal(handlersDoArquivo("app/x/route", 'export * from "../y/route";').problemas.length, 1);
});

test("analisador: guarda indireta por composição exige a fábrica E o consumidor", () => {
  const cabecalho = 'import { deps } from "@/lib/d";\nimport { atender } from "@/lib/c";\n';
  assert.deepEqual(guardasDe(`${cabecalho}export async function POST(r: Request) { return atender(deps(r)); }`, "POST"), ["deps"]);
  assert.deepEqual(guardasDe(`${cabecalho}export async function POST(r: Request) { void atender; return deps(r); }`, "POST"), []);
});

test("analisador (limite documentado): guarda em ramo morto conta como chamada", () => {
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { if (false as boolean) await exigir(r); return new Response(); }', "GET"), ["exigir"]);
});

test("analisador (limite documentado): guarda dentro de função interna nunca invocada conta como chamada", () => {
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { const nunca = async () => { await exigir(r); }; void nunca; return new Response(); }', "GET"), ["exigir"]);
});

test("analisador: handler exportado por desestruturação, classe ou export = vira problema de inventário", () => {
  const problemas = (codigo: string) => handlersDoArquivo("app/x/route", codigo).problemas;
  assert.equal(problemas('const h = { GET: async () => new Response("x") };\nexport const { GET } = h;').length, 1);
  assert.equal(problemas("const h = { a: async () => 1 };\nexport const { a: POST } = h;").length, 1);
  assert.equal(problemas("const l = [async () => 1];\nexport const [DELETE] = l;").length, 1);
  assert.equal(problemas("const h = { x: { y: async () => 1 } };\nexport const { x: { y: PUT } } = h;").length, 1);
  assert.equal(problemas("export class GET {}").length, 1);
  assert.equal(problemas("const h = { GET: async () => 1 };\nexport = h;").length, 1);
  // Nome que não é método HTTP desestruturado não é handler.
  assert.deepEqual(problemas("const c = { runtime: \"nodejs\" };\nexport const { runtime } = c;"), []);
  // `const { GET } = h; export { GET }` (local não analisável) também falha fechado, na análise.
  assert.deepEqual(analisarExportacao("app/x/route", "GET", (c) => (c === "app/x/route" ? "const h = { GET: async () => 1 };\nconst { GET } = h;\nexport { GET };" : null)).problemas, ['app/x/route: binding "GET" não encontrado']);
});

test('analisador: diretiva "use server" por AST (topo e inline), não por texto', () => {
  assert.deepEqual(diretivasUseServer("a.ts", '"use server";\nexport async function salvar() {}'), [1]);
  assert.deepEqual(diretivasUseServer("a.ts", "'use strict';\n'use server';\nexport async function salvar() {}"), [2]);
  assert.deepEqual(diretivasUseServer("a.tsx", 'export function F() { async function acao() {\n  "use server";\n}\n return <form action={acao} />; }'), [2]);
  assert.deepEqual(diretivasUseServer("a.ts", 'const acao = async () => { "use server"; };'), [1]);
  // A string em comentário, fora do prólogo ou como valor não é diretiva.
  assert.deepEqual(diretivasUseServer("a.ts", '// "use server";\nconst s = "use server";\nexport function f() { const x = 1; "use server"; return x + s.length; }'), []);
  assert.deepEqual(diretivasUseServer("a.ts", 'import x from "y";\n"use server";'), []);
});

test("analisador: justificativa da guarda falha quando ela não chega à primitiva nem chama a guarda recebida", () => {
  const lerSint = (fontes: Record<string, string>): LeitorFonte => (c) => fontes[c] ?? null;
  assert.deepEqual(GUARDAS_SINT.flatMap((g) => justificativaDaGuarda(g, GUARDAS_SINT, PRIM_SINT, lerSint(LIB_SINT))), []);
  const semPrimitiva = { ...LIB_SINT, "lib/g": LIB_SINT["lib/g"].replace("return lerCredencial(r.url);", "return r.url;") };
  assert.deepEqual(justificativaDaGuarda(GUARDAS_SINT[0], GUARDAS_SINT, PRIM_SINT, lerSint(semPrimitiva)), ["lib/g#exigir: o corpo não chama lib/p#lerCredencial"]);
  const semParametro = { ...LIB_SINT, "lib/g": LIB_SINT["lib/g"].replace("await guarda(r); ", "") };
  assert.deepEqual(justificativaDaGuarda(GUARDAS_SINT[1], GUARDAS_SINT, PRIM_SINT, lerSint(semParametro)), ['lib/g#envolver: não chama o parâmetro "guarda" (guarda recebida) nem o repassa a outra guarda']);
  const consumidorSemAutenticar = { ...LIB_SINT, "lib/c": "export async function atender() { return 1; }" };
  assert.deepEqual(justificativaDaGuarda(GUARDAS_SINT[2], GUARDAS_SINT, PRIM_SINT, lerSint(consumidorSemAutenticar)), ["lib/d#deps: o consumidor lib/c#atender não chama .autenticar()"]);
  const ligaDesconhecida: Guarda = { ...GUARDAS_SINT[0], liga: ["lib/z#qualquer"] };
  assert.deepEqual(justificativaDaGuarda(ligaDesconhecida, GUARDAS_SINT, PRIM_SINT, lerSint(LIB_SINT)), ["lib/g#exigir: liga a lib/z#qualquer, que não é primitiva nem guarda registrada"]);
});
