import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { arquivosDoServidor } from "./arquivos-do-servidor.ts";
import {
  analisarConsole,
  ARQUIVO_LINHA_DE_BASE_CONSOLE,
  COMANDO_GERAR_CONSOLE,
  compararConsole,
  consoleNoTexto,
  entradasDoDisco,
  LEIA_ME_CONSOLE,
  linhaDeBaseConsoleDe,
  serializarLinhaDeBaseConsole,
  totaisConsole,
  type EntradaConsole,
  type LinhaDeBaseConsole,
} from "./console-analise.ts";

/**
 * Catraca do `console.*` no código de servidor (observabilidade 6b-2a, 12/12/2026). Linha de log nova no servidor sai
 * por `registrar()` de lib/log/registro.ts (linha estruturada, chaves de lista fechada), não por `console.*` direto.
 *
 * Alcance: o mesmo da catraca erros-no-log.test.ts (lib/arquitetura/arquivos-do-servidor.ts): `lib`, `app/api`, todo
 * `route.ts` de `app`, páginas e layouts de servidor (sem "use client"), `instrumentation.ts` e `proxy.ts`; sem testes,
 * `.d.ts`, `scripts/`, `components/` e `docs/`. O que conta (e o que reprova por não dar para contar) está no cabeçalho
 * de console-analise.ts.
 *
 * Regras, contra console-linha-de-base.json:
 * 1. Arquivo com mais acessos `console.*` que a linha de base reprova.
 * 2. Arquivo fora da linha de base (e fora das exceções) com acesso reprova.
 * 3. Linha de base maior que o real reprova: só diminui; regenere com o gerador.
 * 4. Arquivo da linha de base que não existe mais (ou saiu do alcance) reprova.
 * 5. Acesso ao console que a AST não sabe contar reprova, com mensagem própria.
 * 6. Exceções permanentes (lista fechada em "excecoes", com motivo; o gerador as copia sem mudar): exceção sem motivo,
 *    repetida, também em "arquivos", de arquivo inexistente ou sem nenhum console.* reprova.
 */

const raiz = join(import.meta.dirname, "..", "..");
const textoBase = readFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_CONSOLE), "utf8").replaceAll("\r\n", "\n");
const base = JSON.parse(textoBase) as LinhaDeBaseConsole;
const analise = analisarConsole(entradasDoDisco(raiz));
const comparacao = compararConsole(analise, base);

const COMO_RESOLVER =
  "Linha de log nova no servidor usa registrar() de lib/log/registro.ts (nunca console.* direto). " +
  `Se a linha nova for inevitável, regenere a linha de base (${COMANDO_GERAR_CONSOLE}) e justifique na PR.`;
const COMO_BAIXAR = `A linha de base só diminui: regenere-a (${COMANDO_GERAR_CONSOLE}) para baixar o teto e proponha o diff do JSON.`;

const vazia = (lista: readonly string[], titulo: string) => assert.equal(lista.length, 0, `${titulo}:\n- ${lista.join("\n- ")}`);

test("inventário real: arquivos varridos e totais", (t) => {
  const totais = totaisConsole(analise, base.excecoes);
  t.diagnostic(`${analise.varridos.length} arquivos varridos; ${totais.total} acessos console.* (${Object.entries(totais.porMetodo).map(([m, n]) => `${m} ${n}`).join(", ")})`);
  t.diagnostic(`na linha de base: ${totais.naBase} em ${totais.arquivosNaBase} arquivos; nas exceções: ${totais.nasExcecoes}; referências sem chamada: ${totais.referenciasSemChamada.length}`);
  assert.ok(analise.varridos.length >= 1000, `só ${analise.varridos.length} arquivos varridos; a varredura quebrou?`);
  for (const arquivo of ["instrumentation.ts", "proxy.ts", "lib/log/registro.ts", "app/b/[empresa]/minha-festa/page.tsx", "app/b/[empresa]/minha-festa/api/acao/route.ts"]) {
    assert.ok(analise.varridos.includes(arquivo), `${arquivo} fora da varredura`);
  }
  assert.ok(!analise.varridos.some((a) => /^(scripts|components|docs)\//.test(a) || /\.test\.tsx?$/.test(a) || a.endsWith(".d.ts")), "a varredura pegou arquivo fora do alcance");
  // Piso só de sanidade: o total cai a cada fatia que troca console.* pelo registro (95 em production após a 6b-2d).
  assert.ok(totais.total >= 50, `só ${totais.total} acessos; a contagem quebrou?`);
});

test("linha de base: formato estável (gerador)", () => {
  assert.equal(textoBase, serializarLinhaDeBaseConsole(base), `${ARQUIVO_LINHA_DE_BASE_CONSOLE} fora do formato do gerador; rode ${COMANDO_GERAR_CONSOLE}`);
  assert.equal(base.leiaMe, LEIA_ME_CONSOLE, `leiaMe diferente do gerador; rode ${COMANDO_GERAR_CONSOLE}`);
  const chaves = Object.keys(base.arquivos);
  assert.deepEqual(chaves, [...chaves].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), "arquivos fora de ordem; regenere");
  assert.ok(Object.values(base.arquivos).every((n) => Number.isSafeInteger(n) && n > 0), "contagem que não é inteiro positivo; regenere");
});

test("regra 1 e 2: nenhum console.* novo no código de servidor", () => {
  vazia(comparacao.aMais, `arquivos com mais console.* que a linha de base. ${COMO_RESOLVER}`);
  vazia(comparacao.novos, `arquivos fora da linha de base com console.*. ${COMO_RESOLVER}`);
});

test("regra 3 e 4: a linha de base só diminui e não cita arquivo que sumiu", () => {
  vazia(comparacao.aMenos, `arquivos com menos console.* que a linha de base. ${COMO_BAIXAR}`);
  vazia(comparacao.sumidos, `arquivos da linha de base que não existem mais. ${COMO_BAIXAR}`);
});

test("regra 5: todo acesso ao console é contável", () => {
  vazia(comparacao.inseguros, "acesso ao console que a catraca não sabe contar; escreva console.<método> direto ou, melhor, use registrar() de lib/log/registro.ts");
});

test("regra 6: exceções permanentes válidas (motivo, existem e têm console.*)", () => {
  vazia(comparacao.excecoesInvalidas, "exceções inválidas em console-linha-de-base.json (a lista só muda por edição manual)");
  assert.deepEqual(base.excecoes.map((e) => e.arquivo), [
    "lib/arquitetura/flags-gerar.ts",
    "lib/arquitetura/fronteiras-gerar.ts",
    "lib/arquitetura/testes-orfaos-gerar.ts",
    "lib/comercial/diagnostico-timeout.ts",
    "lib/comercial/encerramento-descartavel.ts",
    "lib/convites/modelos-regressao.gerar.ts",
    "lib/http/erros-do-processo.ts",
    "lib/http/erros-do-servidor.ts",
    "lib/log/registro.ts",
  ], "lista fechada de exceções mudou: exceção nova é decisão de revisão (atualize esta lista e justifique na PR)");
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes sintéticos (fontes em memória; nada do repositório é tocado)
// ---------------------------------------------------------------------------------------------------------------------

const FONTE_A = [
  'import { x } from "./x.ts";',
  "export function a() {",
  '  console.error("[a] falhou");',
  '  console.warn("[a] aviso");',
  "}",
].join("\n");

const baseSintetica = (extra: Partial<LinhaDeBaseConsole> = {}): LinhaDeBaseConsole => ({
  leiaMe: LEIA_ME_CONSOLE,
  arquivos: { "lib/a.ts": 2 },
  excecoes: [{ arquivo: "lib/log/registro.ts", motivo: "é o logger estruturado" }],
  ...extra,
});

const LOGGER = 'export function registrar(l: string) { console.info(l); }';

const comparar = (entradas: EntradaConsole[], b = baseSintetica()) => compararConsole(analisarConsole(entradas), b);
const limpo = { aMais: [], novos: [], aMenos: [], sumidos: [], inseguros: [], excecoesInvalidas: [] };

test("autoteste: base igual ao real passa", () => {
  assert.deepEqual(comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }, { arquivo: "lib/log/registro.ts", texto: LOGGER }]), limpo);
});

test("autoteste (mutação): um console a mais reprova", () => {
  const c = comparar([{ arquivo: "lib/a.ts", texto: `${FONTE_A}\nconsole.log("x");\n` }, { arquivo: "lib/log/registro.ts", texto: LOGGER }]);
  assert.equal(c.aMais.length, 1);
  assert.match(c.aMais[0], /^lib\/a\.ts: 3 > 2 da linha de base — .*6 console\.log/);
  assert.deepEqual({ ...c, aMais: [] }, limpo);
});

test("autoteste (mutação): um console a menos reprova (só diminui)", () => {
  const c = comparar([{ arquivo: "lib/a.ts", texto: FONTE_A.replace('  console.warn("[a] aviso");\n', "") }, { arquivo: "lib/log/registro.ts", texto: LOGGER }]);
  assert.deepEqual(c.aMenos, ["lib/a.ts: 1 < 2 da linha de base"]);
  const zerado = comparar([{ arquivo: "lib/a.ts", texto: "export const a = 1;" }, { arquivo: "lib/log/registro.ts", texto: LOGGER }]);
  assert.deepEqual(zerado.aMenos, ["lib/a.ts: 0 < 2 da linha de base"]);
});

test("autoteste (mutação): arquivo novo com console reprova; arquivo da base que sumiu reprova", () => {
  const c = comparar([
    { arquivo: "lib/a.ts", texto: FONTE_A },
    { arquivo: "lib/log/registro.ts", texto: LOGGER },
    { arquivo: "app/api/nova/route.ts", texto: 'export const GET = () => { console.info("[nova]"); return new Response(); };' },
  ]);
  assert.equal(c.novos.length, 1);
  assert.match(c.novos[0], /^app\/api\/nova\/route\.ts: 1 \(fora da linha de base\)/);
  const sumiu = comparar([{ arquivo: "lib/log/registro.ts", texto: LOGGER }]);
  assert.deepEqual(sumiu.sumidos, ["lib/a.ts: não existe mais ou saiu do alcance da varredura (base 2)"]);
});

test("autoteste: referência sem chamada conta (parâmetro padrão, ternário, atribuição, bind, colchetes literais)", () => {
  const texto = [
    "export function f(log: (l: string) => void = console.error) { log('x'); }",
    "export const g = (c: boolean) => (c ? console.warn : console.info);",
    "const original = console.warn;",
    "console.warn = () => {};",
    "console.warn = original;",
    'console["error"]("y");',
    "console?.log?.('z');",
    "(console.debug as (m: string) => void)('w');",
  ].join("\n");
  const { ocorrencias, inseguros } = consoleNoTexto("lib/f.ts", texto);
  assert.deepEqual(inseguros, []);
  assert.deepEqual(ocorrencias.map((o) => `${o.linha}:${o.metodo}:${o.chamada ? "chamada" : "referência"}`), [
    "1:error:referência",
    "2:warn:referência",
    "2:info:referência",
    "3:warn:referência",
    "4:warn:referência",
    "5:warn:referência",
    "6:error:chamada",
    "7:log:chamada",
    "8:debug:referência",
  ]);
});

test("autoteste: comentário, texto e posição de tipo não contam", () => {
  const texto = [
    "// console.log('comentário')",
    "/* console.error(erro) */",
    "/** use console.warn só no logger */",
    'const a = "console.log(1)";',
    "const b = `console.info(${a})`;",
    "type T = typeof console.error;",
    "let s: typeof console;",
    "const o = { console: 1 };",
    "const p = o.console;",
    "interface I { console: string }",
  ].join("\n");
  assert.deepEqual(consoleNoTexto("lib/c.ts", texto), { ocorrencias: [], inseguros: [] });
});

test("autoteste: o que a AST não sabe contar reprova com mensagem própria (não passa calado)", () => {
  const casos: Array<[string, RegExp]> = [
    ["const { error } = console;", /console usado como valor/],
    ["const c = console; c.log('x');", /console usado como valor/],
    ["registrar(console);", /console usado como valor/],
    ["const deps = { console };", /console usado como valor/],
    ["(console).log('x');", /console usado como valor/],
    ["const m = 'log'; console[m]('x');", /chave calculada/],
    ["globalThis.console.log('x');", /console por globalThis/],
    ["window.console.error('x');", /console por window/],
    ['globalThis["console"].log("x");', /chave literal de outro objeto/],
    ["function f(console: Console) { console.log('x'); }", /nome local console/],
  ];
  for (const [codigo, motivo] of casos) {
    const { inseguros } = consoleNoTexto("lib/i.ts", codigo);
    assert.ok(inseguros.length >= 1, `não reprovou: ${codigo}`);
    assert.match(inseguros[0].motivo, motivo, codigo);
    const c = comparar([{ arquivo: "lib/i.ts", texto: codigo }], baseSintetica({ arquivos: {}, excecoes: [] }));
    assert.ok(c.inseguros.length >= 1 && c.inseguros[0].startsWith("lib/i.ts:1 "), codigo);
  }
});

test("autoteste: exceções — arquivo isento não conta; exceção sem console, inexistente, sem motivo ou repetida reprova", () => {
  const comMuito = 'export function registrar(l: string) { console.info(l); console.warn(l); console.error(l); }';
  assert.deepEqual(comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }, { arquivo: "lib/log/registro.ts", texto: comMuito }]), limpo);
  const semConsole = comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }, { arquivo: "lib/log/registro.ts", texto: "export const x = 1;" }]);
  assert.deepEqual(semConsole.excecoesInvalidas, ["lib/log/registro.ts: exceção sem nenhum console.*; tire-a"]);
  const inexistente = comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }]);
  assert.deepEqual(inexistente.excecoesInvalidas, ["lib/log/registro.ts: exceção de arquivo que não existe mais (ou fora do alcance); tire-a"]);
  const malFeitas = comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }, { arquivo: "lib/log/registro.ts", texto: LOGGER }], baseSintetica({
    excecoes: [{ arquivo: "lib/log/registro.ts", motivo: "é o logger estruturado" }, { arquivo: "lib/log/registro.ts", motivo: "repetida de propósito" }, { arquivo: "lib/a.ts", motivo: "" }],
  }));
  assert.deepEqual(malFeitas.excecoesInvalidas, [
    "lib/log/registro.ts: exceção repetida",
    '{"arquivo":"lib/a.ts","motivo":""}: exceção sem arquivo ou sem motivo escrito',
  ]);
  const nasDuas = comparar([{ arquivo: "lib/a.ts", texto: FONTE_A }, { arquivo: "lib/log/registro.ts", texto: LOGGER }], baseSintetica({ arquivos: { "lib/a.ts": 2, "lib/log/registro.ts": 1 } }));
  assert.ok(nasDuas.excecoesInvalidas.includes('lib/log/registro.ts: está em "excecoes" e em "arquivos" ao mesmo tempo'));
});

test("autoteste: o gerador copia as exceções sem mudar e recusa gravar com acesso que não dá para contar", () => {
  const anterior = baseSintetica({ arquivos: { "lib/velho.ts": 9 } });
  const gerada = linhaDeBaseConsoleDe(analisarConsole([
    { arquivo: "lib/a.ts", texto: FONTE_A },
    { arquivo: "lib/log/registro.ts", texto: LOGGER },
    { arquivo: "lib/b.ts", texto: "console.log(1); console.log(2); // console.log(3)" },
  ]), anterior);
  assert.deepEqual(gerada, { leiaMe: LEIA_ME_CONSOLE, arquivos: { "lib/a.ts": 2, "lib/b.ts": 2 }, excecoes: anterior.excecoes });
  assert.equal(linhaDeBaseConsoleDe(analisarConsole([]), null).excecoes.length, 0, "sem linha de base anterior, nenhuma exceção é inventada");
  assert.throws(() => linhaDeBaseConsoleDe(analisarConsole([{ arquivo: "lib/i.ts", texto: "const { log } = console;" }]), anterior), /não sabe contar[\s\S]*lib\/i\.ts:1/);
});

test("autoteste: \"use client\", scripts/, components/, docs/, testes e .d.ts ficam fora da varredura", () => {
  const dir = mkdtempSync(join(tmpdir(), "console-no-servidor-"));
  try {
    const arquivosSinteticos: Record<string, string> = {
      "lib/a.ts": 'console.log("lib");',
      "lib/a.test.ts": 'console.log("teste");',
      "lib/tipos.d.ts": "declare const x: number;",
      "app/api/r/route.ts": 'console.log("api");',
      "app/b/[empresa]/x/route.ts": 'console.log("rota fora da api");',
      "app/servidor/page.tsx": 'export default function P() { console.log("servidor"); return null; }',
      "app/cliente/page.tsx": '"use client";\nexport default function P() { console.log("cliente"); return null; }',
      "app/cliente/Componente.tsx": 'console.log("componente de app");',
      "components/C.tsx": 'console.log("componente");',
      "scripts/s.ts": 'console.log("script");',
      "docs/d.ts": 'console.log("doc");',
      "instrumentation.ts": 'console.info("raiz");',
      "proxy.ts": 'console.log("proxy");',
    };
    for (const [arquivo, texto] of Object.entries(arquivosSinteticos)) {
      mkdirSync(dirname(join(dir, arquivo)), { recursive: true });
      writeFileSync(join(dir, arquivo), texto);
    }
    const varridos = arquivosDoServidor(dir).map((c) => relative(dir, c).replace(/\\/g, "/")).sort();
    assert.deepEqual(varridos, ["app/api/r/route.ts", "app/b/[empresa]/x/route.ts", "app/servidor/page.tsx", "instrumentation.ts", "lib/a.ts", "proxy.ts"]);
    const contagem = linhaDeBaseConsoleDe(analisarConsole(entradasDoDisco(dir)), null).arquivos;
    assert.deepEqual(Object.keys(contagem), varridos);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
