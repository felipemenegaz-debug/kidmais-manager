import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  analisarExportacao,
  caminhoPublico,
  chaveDoModulo,
  diretivasUseServer,
  guardasCumpridas,
  handlersDoArquivo,
  justificativaDaGuarda,
  podeServirAdmin,
  refDe,
  type Analise,
  type Guarda,
  type LeitorFonte,
  type Primitiva,
} from "./guarda-rotas-analise.ts";
import { CATEGORIAS_ISENTAS, GUARDAS, ISENTAS, PRIMITIVAS } from "./guarda-rotas-registro.ts";
import { modeloDaRota, transformar } from "../../scripts/aplicar-rota-observada.mjs";

/**
 * Guarda de rotas: todo handler HTTP exportado por `app/**\/route.ts` chama uma guarda registrada ou está na lista
 * explícita de isentas (lib/arquitetura/guarda-rotas-registro.ts). O proxy.ts NÃO autentica; cada rota chama a própria
 * guarda, e este teste impede que uma rota nova nasça sem ela sem que alguém perceba.
 *
 * O que o teste prova:
 * - presença de uma CHAMADA (não só import) a uma guarda importada do módulo registrado (resolvido até o arquivo real:
 *   `x` ≠ `x/index`, os dois existindo é ambíguo), em código ALCANÇÁVEL pela sintaxe do handler: o corpo; funções
 *   internas e de nível superior do próprio route.ts só quando chamadas, passadas como argumento, devolvidas ou postas
 *   em objeto passado/devolvido; fora o que vem depois de `return`/`throw` incondicional e o ramo morto de
 *   `if (true|false)`. Nomes resolvidos por escopo léxico; referências só de tipo (`typeof`, `as`, anotações,
 *   genéricos) nunca contam. Reexports são seguidos;
 * - guarda passada como argumento (`rotaMarketing(request, guarda, ...)`) só conta se for registrada com
 *   `aceitaComoArgumento`; composição de IA só conta com a CHAMADA da fábrica como argumento do consumidor no índice
 *   registrado (ou `const d = fabrica(...)` passado inteiro e só lido por propriedade), e o consumidor chamando o método
 *   no próprio parâmetro desse índice;
 * - que cada guarda registrada chega, no próprio código, a uma primitiva (leitura de sessão/credencial) ou a outra guarda
 *   registrada (um nível de módulo; funções locais do módulo da guarda são seguidas);
 * - que a lista de isentas só diminui (entrada sem handler, ou handler que já chama guarda, falha) e que guarda sem uso
 *   sai do registro;
 * - que nenhuma rota cujo caminho PÚBLICO pode servir `/api/admin/**` (grupos `(x)` removidos; segmento dinâmico no
 *   lugar de "api"/"admin" conta) fica isenta ou protegida só por guarda que não seja de sessão administrativa;
 * - falha fechada no inventário: handler exportado por desestruturação, classe ou `export =`, `export *`, arquivo
 *   `route.<tsx|js|jsx|...>` (só `route.ts` é varrido), pasta `pages/`, `src/app` ou `src/pages`, `pageExtensions` no
 *   next.config, slot `@x` ou interceptação `(.)`/`(..)`/`(...)` no caminho de um route.ts, e qualquer diretiva
 *   "use server" (Server Action é endpoint público fora desta varredura) em .ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts de
 *   toda pasta da raiz, menos as de FORA_DA_VARREDURA (que código de produto não pode importar).
 * - `export default` de route.ts não vira handler no Next (só exports nomeados por método), por isso não é tratado.
 *
 * Limites honestos (o que NÃO prova):
 * - que a chamada roda em todos os caminhos: guarda atrás de condição não literal (`if (flag) await guarda(...)`),
 *   em `catch`, ou depois de um `return` dentro de condição, conta;
 * - que a função recebida chama o callback: função interna passada como argumento conta como executada;
 * - que o resultado é respeitado (ex.: `await guarda(request).catch(() => null)` conta);
 * - que a fábrica de IA monta `autenticar` sem trocá-la: a regra fecha a rota e o consumidor, não o corpo da fábrica
 *   (que só precisa chamar a guarda de `liga`);
 * - que o papel, a empresa ou a capacidade exigidos são os certos para aquela rota;
 * - nada sobre o que roda dentro das rotas isentas (PUBLICO_POR_TOKEN confia no serviço, sem verificação aqui);
 * - código fora de `route.ts` (páginas, Server Components) e chamadas por caminho dinâmico (`import()`, chave computada).
 * Não substitui revisão de classe A de rota nova ou de mudança no registro.
 */

const raiz = join(import.meta.dirname, "..", "..");
const REGISTRO = "lib/arquitetura/guarda-rotas-registro.ts";

const EXTENSOES_DE_CODIGO = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const lidos = new Map<string, string | null>();
/** Leitor exato: `chave` + extensão, sem cair para `chave/index` (a resolução de index é do analisador). */
const ler: LeitorFonte = (chave) => {
  if (!lidos.has(chave)) {
    const caminho = EXTENSOES_DE_CODIGO.map((ext) => join(raiz, chave + ext)).find((c) => existsSync(c) && statSync(c).isFile());
    lidos.set(chave, caminho ? readFileSync(caminho, "utf8") : null);
  }
  return lidos.get(chave)!;
};

/** Arquivos sob `dir` (fora de node_modules e .next) cujo nome satisfaz `filtro`. */
function arquivos(dir: string, filtro: (nome: string) => boolean): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === "node_modules" || nome === ".next" ? [] : arquivos(caminho, filtro);
    return filtro(nome) ? [caminho] : [];
  });
}

/**
 * Pastas da raiz fora da varredura de Server Actions, com o motivo. Qualquer outra pasta (inclusive uma nova) e os
 * arquivos de código soltos na raiz (proxy.ts, instrumentation.ts...) são varridos. O teste confere que nenhum arquivo
 * de produto varrido importa destas pastas (só testes `*.test.*` podem).
 */
const FORA_DA_VARREDURA: Record<string, string> = {
  node_modules: "dependências de terceiros, fora do código do app",
  ".next": "saída gerada pelo build",
  ".git": "metadados do git",
  ".tmp": "arquivos temporários locais",
  ".claude": "configuração e worktrees de agentes, fora do app",
  ".codex": "configuração de agentes, fora do app",
  scripts: "scripts de CLI/CI rodados pelo node, fora do bundle do Next (só testes os importam)",
  docs: "documentação; exemplos de código não entram no bundle",
};
const ehCodigo = (nome: string) => EXTENSOES_DE_CODIGO.some((ext) => nome.endsWith(ext)) && !nome.endsWith(".d.ts");

/** Diretivas "use server" em todo o código importável pelo app sob `base` (ver FORA_DA_VARREDURA). */
function serverActions(base: string): string[] {
  const alvos = readdirSync(base).flatMap((nome) => {
    const caminho = join(base, nome);
    if (statSync(caminho).isDirectory()) return nome in FORA_DA_VARREDURA ? [] : arquivos(caminho, ehCodigo);
    return ehCodigo(nome) ? [caminho] : [];
  });
  return alvos.flatMap((caminho) =>
    diretivasUseServer(caminho, readFileSync(caminho, "utf8")).map((linha) =>
      `${relative(base, caminho).replaceAll("\\", "/")}:${linha}: diretiva "use server" cria Server Action, que é endpoint público fora de route.ts. ` +
      `Estenda este teste (guarda das Server Actions) antes de usar.`));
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

// Observabilidade 6b-1: todo método exportado de todo route.ts passa por rota("<modelo>", handler), com o modelo igual
// ao caminho do arquivo. A trava é o próprio transformador (scripts/aplicar-rota-observada.mjs): na árvore aplicada ele
// não muda nada, e qualquer método fora de rota() ou com modelo divergente mudaria.
test("observabilidade: todo método de todo route.ts usa rota() com o modelo literal igual ao caminho do arquivo", () => {
  const divergentes: string[] = [];
  const porArquivo = new Map<string, string[]>();
  for (const h of handlers) porArquivo.set(h.arquivo, [...(porArquivo.get(h.arquivo) ?? []), h.metodo]);
  let metodosComRota = 0;
  for (const caminho of rotas(join(raiz, "app")).sort()) {
    const arquivo = relativo(caminho);
    const fonte = readFileSync(caminho, "utf8");
    const r = transformar(arquivo, fonte);
    if (r.fonte !== fonte) divergentes.push(arquivo);
    for (const m of r.metodos) if (m.forma !== "aplicado") divergentes.push(`${arquivo} ${m.nome} (${m.forma})`);
    metodosComRota += r.metodos.length;
    // O transformador e o analisador de guardas veem os mesmos métodos (nenhum escapa por outra forma de export).
    assert.deepEqual(r.metodos.map((m: { nome: string }) => m.nome).sort(), [...(porArquivo.get(arquivo) ?? [])].sort(), arquivo);
    for (const m of r.metodos) assert.ok(fonte.includes(`export const ${m.nome} = rota(${JSON.stringify(modeloDaRota(arquivo))}, `), `${arquivo} ${m.nome}`);
  }
  assert.deepEqual(divergentes, [], "rode: node scripts/aplicar-rota-observada.mjs");
  assert.equal(metodosComRota, handlers.length);
});

test("observabilidade: transformador — função, const, idempotência, modelo corrigido, exports de configuração intactos", () => {
  const antes = [
    'import { NextResponse } from "next/server";',
    "",
    'export const runtime = "nodejs";',
    'export const dynamic = "force-dynamic";',
    "export const maxDuration = 30;",
    "",
    "/** Documentação do GET. */",
    "export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {",
    "  const { id } = await params; // corpo intacto",
    "  return NextResponse.json({ id });",
    "}",
    "",
    "export function HEAD() {",
    "  return new Response(null);",
    "}",
    "",
    "const naoPermitido = async () => new Response(null, { status: 405 });",
    "export const PUT = naoPermitido;",
    "export function auxiliar() {}",
    "",
  ].join("\n");
  const depois = [
    'import { NextResponse } from "next/server";',
    'import { rota } from "@/lib/log/rota";',
    "",
    'export const runtime = "nodejs";',
    'export const dynamic = "force-dynamic";',
    "export const maxDuration = 30;",
    "",
    "/** Documentação do GET. */",
    'export const GET = rota("/api/x/[id]", async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {',
    "  const { id } = await params; // corpo intacto",
    "  return NextResponse.json({ id });",
    "});",
    "",
    'export const HEAD = rota("/api/x/[id]", function HEAD() {',
    "  return new Response(null);",
    "});",
    "",
    "const naoPermitido = async () => new Response(null, { status: 405 });",
    'export const PUT = rota("/api/x/[id]", naoPermitido);',
    "export function auxiliar() {}",
    "",
  ].join("\n");
  const r = transformar("app/api/x/[id]/route.ts", antes);
  assert.equal(r.fonte, depois);
  assert.deepEqual(r.metodos, [{ nome: "GET", forma: "funcao" }, { nome: "HEAD", forma: "funcao" }, { nome: "PUT", forma: "const" }]);
  assert.equal(transformar("app/api/x/[id]/route.ts", depois).fonte, depois, "idempotente");
  // Arquivo movido: o modelo literal é corrigido para o caminho novo, nada mais muda.
  assert.equal(transformar("app/api/y/[id]/route.ts", depois).fonte, depois.replaceAll('rota("/api/x/[id]"', 'rota("/api/y/[id]"'));
  // Sem import nenhum: o import entra no começo; route.ts sem método fica intacto.
  assert.equal(transformar("app/route.ts", "export function GET() {\n  return new Response();\n}\n").fonte, 'import { rota } from "@/lib/log/rota";\n\nexport const GET = rota("/", function GET() {\n  return new Response();\n});\n');
  assert.equal(transformar("app/api/z/route.ts", 'export const runtime = "nodejs";\n').fonte, 'export const runtime = "nodejs";\n');
});

test("observabilidade: transformador falha fechado em reexport, desestruturação, let, várias variáveis e nome rota ocupado", () => {
  const casos: Array<[string, RegExp]> = [
    ['export { GET } from "./outro";\n', /reexport/],
    ["async function atender() { return new Response(); }\nexport { atender as POST };\n", /reexport/],
    ['export * from "./outro";\n', /export \*/],
    ["export const { GET } = fabrica();\n", /desestrutura/],
    ["export let GET = async () => new Response();\n", /let\/var/],
    ["export const GET = a, POST = b;\n", /mais de uma variável/],
    ['import { rota } from "./minha-rota";\nexport async function GET() { return new Response(); }\n', /rota.*ligado/],
    ["const rota = 1;\nexport async function GET() { return new Response(); }\n", /rota.*ligado/],
  ];
  for (const [fonte, motivo] of casos) assert.throws(() => transformar("app/api/x/route.ts", fonte), motivo, fonte);
  assert.throws(() => modeloDaRota("lib/x/route.ts"));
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

test('nenhuma Server Action ("use server") em código importável pelo app (todas as pastas da raiz, menos as excluídas)', () => {
  assert.deepEqual(serverActions(raiz), []);
});

test("pastas fora da varredura de Server Actions não são importadas por código de produto", () => {
  const excluidas = Object.keys(FORA_DA_VARREDURA).filter((p) => p !== "node_modules");
  const produto = readdirSync(raiz).flatMap((nome) => {
    const caminho = join(raiz, nome);
    if (statSync(caminho).isDirectory()) return nome in FORA_DA_VARREDURA ? [] : arquivos(caminho, ehCodigo);
    return ehCodigo(nome) ? [caminho] : [];
  }).filter((c) => !/\.test\.[a-z]+$/.test(c));
  const achados: string[] = [];
  for (const caminho of produto) {
    const arquivo = relativo(caminho);
    const codigo = readFileSync(caminho, "utf8");
    for (const m of codigo.matchAll(/(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)["']((?:@\/|\.)[^"']*)["']/g)) {
      const destino = chaveDoModulo(m[1], arquivo.replace(/\.[a-z]+$/, ""));
      const pasta = destino.split("/")[0];
      if (excluidas.includes(pasta)) achados.push(`${arquivo}: importa "${m[1]}", de ${pasta}/, que está fora da varredura de Server Actions (${FORA_DA_VARREDURA[pasta]}). Tire a pasta de FORA_DA_VARREDURA ou não importe dela.`);
    }
  }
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

test("caminho público de toda rota é mapeável (grupos saem; slot e interceptação reprovam)", () => {
  const problemas = [...new Set(handlers.map((h) => h.arquivo))].map((a) => caminhoPublico(a).problema).filter((p) => p !== null);
  assert.deepEqual(problemas, []);
});

test("rotas que servem /api/admin/** (pelo caminho público) só com guarda de sessão administrativa", () => {
  const erradas = handlers
    .filter((h) => {
      const { caminho } = caminhoPublico(h.arquivo);
      return caminho === null || podeServirAdmin(caminho);
    })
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
  { nome: "exigir", modulo: "lib/g", tipo: "SESSAO_ADMIN", liga: ["lib/p#lerCredencial"], aceitaComoArgumento: true, motivo: "sintética" },
  { nome: "envolver", modulo: "lib/g", tipo: "SESSAO_ADMIN", liga: [], argumentoGuarda: 1, motivo: "sintética" },
  { nome: "deps", modulo: "lib/d", tipo: "SESSAO_ADMIN", liga: ["lib/g#exigir"], consumidor: { ref: "lib/c#atender", parametro: 1, propriedades: ["autenticar"] }, motivo: "sintética" },
];
const LIB_SINT: Record<string, string> = {
  "lib/p": "export async function lerCredencial(token: string) { return token; }",
  "lib/g": [
    'import { lerCredencial } from "./p.ts";',
    "export async function exigir(r: Request) { return lerCredencial(r.url); }",
    "export async function envolver(r: Request, guarda: (r: Request) => Promise<unknown>, f: () => unknown) { await guarda(r); return f(); }",
  ].join("\n"),
  "lib/d": 'import { exigir } from "@/lib/g";\nexport function deps(r: Request) { return { autenticar: () => exigir(r) }; }',
  "lib/c": "export async function atender(x: unknown, d: { autenticar(): Promise<unknown> }) { await d.autenticar(); return x; }",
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

test("analisador: composição só conta com a CHAMADA da fábrica como argumento do consumidor no índice registrado", () => {
  const rota = (corpo: string) => guardasDe(`import { deps } from "@/lib/d";\nimport { atender } from "@/lib/c";\nexport async function POST(r: Request) { ${corpo} }`, "POST");
  assert.deepEqual(rota("return atender(r, deps(r));"), ["deps"]);
  // Exceção estreita: `const d = fabrica(...)`, passado inteiro e no resto só lido por propriedade.
  assert.deepEqual(rota("const d = deps(r); const limite = d.limite; return atender(limite, d);"), ["deps"]);
  // Fábrica chamada fora do consumidor, ou no índice errado.
  assert.deepEqual(rota("void atender; return deps(r);"), []);
  assert.deepEqual(rota("deps(r); return atender(r, null);"), []);
  assert.deepEqual(rota("return atender(deps(r), r);"), []);
  // Cópia com a propriedade trocada, direto ou pela constante.
  assert.deepEqual(rota("return atender(r, { ...deps(r), autenticar: async () => null });"), []);
  assert.deepEqual(rota("const d = deps(r); return atender(r, { ...d, autenticar: async () => null });"), []);
  assert.deepEqual(rota("const d = deps(r); d.autenticar = async () => null; return atender(r, d);"), []);
  assert.deepEqual(rota("const d = deps(r); return atender(r, Object.assign(d, { autenticar: async () => null }));"), []);
  // Variável intermediária que não é a exceção: `let`, outro uso inteiro, cópia.
  assert.deepEqual(rota("let d = deps(r); return atender(r, d);"), []);
  assert.deepEqual(rota("const d = deps(r); registrar(d); return atender(r, d);"), []);
  assert.deepEqual(rota("const d = deps(r); const e = d; return atender(r, e);"), []);
});

test("analisador: consumidor precisa chamar o método no PRÓPRIO parâmetro registrado", () => {
  const lerSint = (fontes: Record<string, string>): LeitorFonte => (c) => fontes[c] ?? null;
  const com = (consumidor: string) => justificativaDaGuarda(GUARDAS_SINT[2], GUARDAS_SINT, PRIM_SINT, lerSint({ ...LIB_SINT, "lib/c": consumidor }));
  const erro = ["lib/d#deps: o consumidor lib/c#atender não chama d.autenticar() no parâmetro de índice 1"];
  assert.deepEqual(com("export async function atender(x: any, d: any) { await d.autenticar(); return x; }"), []);
  // Receptor trocado: chama .autenticar() de outro objeto.
  assert.deepEqual(com("export async function atender(x: any, d: any) { await x.autenticar(); return d; }"), erro);
  // Cópia com a propriedade trocada dentro do consumidor.
  assert.deepEqual(com("export async function atender(x: any, d: any) { const e = { ...d, autenticar: async () => null }; await e.autenticar(); return x; }"), erro);
  // Parâmetro homônimo num callback interno não é o parâmetro do consumidor.
  assert.deepEqual(com("export async function atender(x: any, d: any) { await [x].map(async (d: any) => d.autenticar()); return d; }"), erro);
});

test("analisador: referência só de tipo não conta (anotação, typeof, as, satisfies, genérico)", () => {
  const cabecalho = 'import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { await exigir(r); return new Response(); }\n';
  assert.deepEqual(guardasDe(`${cabecalho}export const POST = GET;`, "POST"), ["exigir"]);
  assert.deepEqual(guardasDe(`${cabecalho}export const POST: typeof GET = async () => new Response();`, "POST"), []);
  assert.deepEqual(guardasDe(`${cabecalho}export const POST = (async () => new Response()) as typeof GET;`, "POST"), []);
  assert.deepEqual(guardasDe(`${cabecalho}export const POST = (async () => new Response()) satisfies typeof GET;`, "POST"), []);
  assert.deepEqual(guardasDe(`${cabecalho}function id<T>(x: T) { return x; }\nexport const POST = id<typeof GET>(async () => new Response());`, "POST"), []);
  assert.deepEqual(guardasDe(`${cabecalho}export async function PUT(r: Parameters<typeof GET>[0]): ReturnType<typeof GET> { return new Response(r.body); }`, "PUT"), []);
});

test("analisador: escopo léxico (parâmetro homônimo em callback não apaga a guarda; justificativa compara a declaração)", () => {
  // (a) `exigir` como parâmetro de um callback interno não sombreia a chamada de fora.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { await exigir(r); return [1].map((exigir) => exigir); }', "GET"), ["exigir"]);
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { return lista(r, async (tx: unknown) => { const exigir = async (x: unknown) => x; await exigir(tx); }); }', "GET"), []);
  // (b) chamar um homônimo do parâmetro da guarda dentro de callbacks aninhados não é chamar o parâmetro.
  const lerSint = (fontes: Record<string, string>): LeitorFonte => (c) => fontes[c] ?? null;
  const envolverCom = (corpo: string) => justificativaDaGuarda(GUARDAS_SINT[1], GUARDAS_SINT, PRIM_SINT, lerSint({
    ...LIB_SINT,
    "lib/g": `import { lerCredencial } from "./p.ts";\nexport async function exigir(r: Request) { return lerCredencial(r.url); }\nexport async function envolver(r: Request, guarda: (r: Request) => Promise<unknown>, f: () => unknown) { ${corpo} }`,
  }));
  const erro = ['lib/g#envolver: não chama o parâmetro "guarda" (guarda recebida) nem o repassa a outra guarda'];
  assert.deepEqual(envolverCom("await guarda(r); return f();"), []);
  assert.deepEqual(envolverCom("return f2(async (guarda: (r: Request) => unknown) => { await guarda(r); return f(); });"), erro);
  assert.deepEqual(envolverCom("return f2(async () => f3(async () => { const guarda = async (x: Request) => x; await guarda(r); return f(); }));"), erro);
  assert.deepEqual(envolverCom("return f2(async () => f3(async () => { await guarda(r); return f(); }));"), []);
});

test("analisador: só guarda que autentica direto pode ser passada como argumento (fábrica com consumidor não)", () => {
  assert.deepEqual(guardasDe('import { envolver, exigir } from "@/lib/g";\nexport const POST = (r: Request) => envolver(r, exigir, () => 1);', "POST"), ["envolver"]);
  assert.deepEqual(guardasDe('import { envolver } from "@/lib/g";\nimport { deps } from "@/lib/d";\nexport const POST = (r: Request) => envolver(r, deps, () => 1);', "POST"), []);
  // aceitaComoArgumento em guarda com consumidor é erro de registro.
  const lerSint: LeitorFonte = (c) => LIB_SINT[c] ?? null;
  assert.ok(justificativaDaGuarda({ ...GUARDAS_SINT[2], aceitaComoArgumento: true }, GUARDAS_SINT, PRIM_SINT, lerSint).some((e) => e.includes("aceitaComoArgumento")));
});

test("analisador: caminho público da rota (grupos saem; slot e interceptação reprovam; segmento dinâmico pode servir admin)", () => {
  assert.deepEqual(caminhoPublico("app/(interno)/api/admin/x/route.ts"), { caminho: "/api/admin/x", problema: null });
  assert.deepEqual(caminhoPublico("app/api/(grupo)/admin/x/route.ts"), { caminho: "/api/admin/x", problema: null });
  assert.deepEqual(caminhoPublico("app/api/publico/route.ts"), { caminho: "/api/publico", problema: null });
  for (const arquivo of ["app/api/@slot/admin/route.ts", "app/api/(.)admin/route.ts", "app/(..)api/admin/route.ts", "app/(...)api/route.ts", "app/api/(..)(..)x/route.ts"]) {
    assert.equal(caminhoPublico(arquivo).caminho, null, arquivo);
  }
  assert.equal(podeServirAdmin("/api/admin/x"), true);
  assert.equal(podeServirAdmin("/api/admin"), true);
  assert.equal(podeServirAdmin("/[a]/admin/x"), true);
  assert.equal(podeServirAdmin("/api/[...resto]"), true);
  assert.equal(podeServirAdmin("/[[...tudo]]"), true);
  assert.equal(podeServirAdmin("/api/adminx"), false);
  assert.equal(podeServirAdmin("/api/publico"), false);
});

test("analisador: módulo resolvido até o arquivo real (x vs x/index; os dois existindo é ambíguo)", () => {
  const falsa = "export async function exigir(r: Request) { return r; }";
  // `lib/g/index` é outro arquivo: a guarda registrada em lib/g não conta por ele.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/g/index";\nexport async function GET(r: Request) { await exigir(r); }', "GET", { "lib/g/index": falsa }), []);
  assert.deepEqual(guardasDe('import { exigir } from "../../lib/g/index.ts";\nexport async function GET(r: Request) { await exigir(r); }', "GET", { "lib/g/index": falsa }), []);
  // Só a pasta com index existe: resolve para ela.
  assert.deepEqual(guardasDe('import { exigir } from "@/lib/h";\nexport async function GET(r: Request) { await exigir(r); }', "GET", { "lib/h/index": 'export { exigir } from "../g";' }), []);
  // Os dois existindo, o especificador sem index é ambíguo.
  const fontes: Record<string, string> = { ...LIB_SINT, "lib/g/index": 'export { exigir } from "../g";', "app/x/route": 'import { exigir } from "@/lib/g";\nexport async function GET(r: Request) { await exigir(r); }' };
  assert.deepEqual(analisarExportacao("app/x/route", "GET", (c) => fontes[c] ?? null).problemas, ['app/x/route: "@/lib/g" é ambíguo (existem lib/g e lib/g/index); importe pelo caminho do arquivo ou remova um dos dois']);
});

test("analisador: código morto óbvio não conta (if literal, depois de return/throw, função interna nunca chamada)", () => {
  const get = (corpo: string, prefixo = "") => guardasDe(`import { exigir } from "@/lib/g";\n${prefixo}export async function GET(r: Request) { ${corpo} }`, "GET");
  assert.deepEqual(get("if (false as boolean) await exigir(r); return new Response();"), []);
  assert.deepEqual(get("if (false) { return null; } else { await exigir(r); } return new Response();"), ["exigir"]);
  assert.deepEqual(get("if (true) await exigir(r); return new Response();"), ["exigir"]);
  assert.deepEqual(get("if ((true)) { return new Response(); } else await exigir(r);"), []);
  assert.deepEqual(get("return new Response(); await exigir(r);"), []);
  assert.deepEqual(get("throw new Error('x'); await exigir(r);"), []);
  assert.deepEqual(get("if (r.url) { return null; } await exigir(r); return new Response();"), ["exigir"]);
  // Função interna: conta se chamada, passada como argumento, devolvida ou em objeto passado/devolvido.
  assert.deepEqual(get("const nunca = async () => { await exigir(r); }; void nunca; return new Response();"), []);
  assert.deepEqual(get("const o = { async ler() { await exigir(r); } }; void o; return new Response();"), []);
  assert.deepEqual(get("const f = async () => { await exigir(r); }; await f(); return new Response();"), ["exigir"]);
  assert.deepEqual(get("await f(); return new Response(); async function f() { await exigir(r); }"), ["exigir"]);
  assert.deepEqual(get("return consultar(r, async (tx: unknown, tenant: unknown) => { await exigir(r); return [tx, tenant]; });"), ["exigir"]);
  assert.deepEqual(get("return withTransacaoLeitura(async (tx: unknown) => { await exigir(r); return tx; });"), ["exigir"]);
  assert.deepEqual(get("const f = async () => { await exigir(r); }; return consultar(r, f);"), ["exigir"]);
  assert.deepEqual(get("return atenderX({ async ler() { await exigir(r); } });"), ["exigir"]);
  // Função de nível superior só referenciada (sem chamar nem passar) não conta.
  assert.deepEqual(get("void aux; return new Response();", "async function aux(r: Request) { await exigir(r); }\n"), []);
  assert.deepEqual(get("return aux(r);", "async function aux(r: Request) { await exigir(r); }\n"), ["exigir"]);
});

test("Server Actions: varredura cobre .js/.jsx/.mjs/.cjs/.mts/.cts e toda pasta da raiz, menos as excluídas com motivo", () => {
  const base = mkdtempSync(join(tmpdir(), "guarda-rotas-"));
  try {
    const escrever = (caminho: string, codigo: string) => {
      mkdirSync(join(base, caminho, ".."), { recursive: true });
      writeFileSync(join(base, caminho), codigo);
    };
    escrever("app/acoes.js", '"use server";\nexport async function salvar() {}');
    escrever("app/form.jsx", 'export function F() { async function acao() {\n"use server";\n}\nreturn <form action={acao} />; }');
    escrever("outra-raiz/acao.mts", '"use server";\nexport async function a() {}');
    escrever("outra-raiz/b.cjs", '"use server";\nmodule.exports = {};');
    escrever("acao-na-raiz.mjs", '"use server";\nexport async function a() {}');
    escrever("scripts/fora.ts", '"use server";');
    escrever("node_modules/pacote/x.js", '"use server";');
    assert.deepEqual(serverActions(base).map((a) => a.split(": ")[0]).sort(), ["acao-na-raiz.mjs:1", "app/acoes.js:1", "app/form.jsx:2", "outra-raiz/acao.mts:1", "outra-raiz/b.cjs:1"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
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
  const consumidorSemAutenticar = { ...LIB_SINT, "lib/c": "export async function atender(x: unknown, d: unknown) { return [x, d]; }" };
  assert.deepEqual(justificativaDaGuarda(GUARDAS_SINT[2], GUARDAS_SINT, PRIM_SINT, lerSint(consumidorSemAutenticar)), ["lib/d#deps: o consumidor lib/c#atender não chama d.autenticar() no parâmetro de índice 1"]);
  const ligaDesconhecida: Guarda = { ...GUARDAS_SINT[0], liga: ["lib/z#qualquer"] };
  assert.deepEqual(justificativaDaGuarda(ligaDesconhecida, GUARDAS_SINT, PRIM_SINT, lerSint(LIB_SINT)), ["lib/g#exigir: liga a lib/z#qualquer, que não é primitiva nem guarda registrada"]);
});
