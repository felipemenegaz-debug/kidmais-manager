import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * Catraca da observabilidade 6a (11/12/2026): erro do servidor não vai cru para o log. Reprova `console.*` (desde a r5:
 * error, warn, log, info, debug) no código de servidor (sem testes) que receba como argumento um identificador de erro
 * (`error`, `erro`, `err`, `e`, `falha`, `cause`, `reason`... nomes da lista abaixo), o `.message`/`.stack` dele (r4:
 * `detail`/`where`/`hint`/`query`/`internalQuery`/`parameters`; r5: `code`/`name`/`status`/`statusCode`, por ponto ou
 * por colchetes), ou que o interpole num template. O caminho é `erroParaLog(erro)` (lib/http/erros-do-servidor.ts, que
 * reexporta lib/db/erro-seguro.ts) ou um código fechado já sanitizado (`motivoSeguro`, `categoriaDaFalhaDeLeitura`).
 *
 * Código de servidor (r6): `lib`, `app/api`, todo `route.ts` de `app` (handlers fora de app/api, como os da área da
 * família em `app/b/[empresa]/minha-festa/api`), as páginas e layouts de servidor de `app` (sem "use client"),
 * `instrumentation.ts` e `proxy.ts`.
 *
 * É barata e de propósito estreita: só olha o nome do argumento, não o tipo. Não pega erro com outro nome nem erro
 * passado por função intermediária; serve contra regressão por descuido, não como prova de que nada vaza.
 */
// `causa` fica fora: no código ela costuma ser código fechado (worker do atendimento: `causa = motivoSeguro(erro)`).
const NOMES_DE_ERRO = /^(e|err|erro|error|ex|exc|exception|falha|cause|reason|problema)$/;

/**
 * Casos que ficam, com o motivo. Só diminui. Cada caso é a CHAMADA exata (texto da chamada no arquivo), não o arquivo
 * inteiro (r6): uma segunda chamada com erro cru no mesmo arquivo reprova.
 */
const LINHA_DE_BASE: ReadonlyArray<{ arquivo: string; chamada: string; motivo: string }> = [
  {
    arquivo: "lib/arquitetura/flags-gerar.ts",
    chamada: "console.error(erro instanceof Error ? erro.message : erro)",
    motivo: "CLI local de geração da linha de base (tsx no terminal de quem desenvolve), fora do servidor",
  },
  {
    arquivo: "lib/arquitetura/testes-orfaos-gerar.ts",
    chamada: "console.error(erro instanceof Error ? erro.message : erro)",
    motivo: "CLI local de geração da linha de base, fora do servidor",
  },
];

function arquivos(dir: string, aceitar: (nome: string) => boolean): string[] {
  let nomes: string[];
  try {
    nomes = readdirSync(dir);
  } catch {
    return [];
  }
  return nomes.flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === "node_modules" ? [] : arquivos(caminho, aceitar);
    return /\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome) && !nome.endsWith(".d.ts") && aceitar(nome) ? [caminho] : [];
  });
}

/** Arquivo de `app` fora de app/api que roda no servidor: handler de rota, ou página/layout sem "use client". */
export function ehDoServidorEmApp(nome: string, texto: string): boolean {
  if (/^route\.tsx?$/.test(nome)) return true;
  return /^(page|layout)\.tsx?$/.test(nome) && !/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(texto);
}

function arquivosDoServidor(raiz: string): string[] {
  const todosDoApp = arquivos(join(raiz, "app"), () => true);
  const api = join(raiz, "app", "api");
  const foraDaApi = todosDoApp.filter((caminho) => !caminho.startsWith(api + "\\") && !caminho.startsWith(api + "/"));
  const doApp = foraDaApi.filter((caminho) => ehDoServidorEmApp(caminho.split(/[\\/]/).pop() ?? "", readFileSync(caminho, "utf8")));
  const raizes = ["instrumentation.ts", "proxy.ts"].map((nome) => join(raiz, nome)).filter((caminho) => {
    try {
      return statSync(caminho).isFile();
    } catch {
      return false;
    }
  });
  return [...arquivos(api, () => true), ...arquivos(join(raiz, "lib"), () => true), ...doApp, ...raizes];
}

// r5: também `code`, `name`, `status` e `statusCode` sem validação (o `name` pode ser qualquer texto; o `code` pode ser
// objeto ou CPF). Nome e código saem só pelo sanitizador, que valida o formato.
const PROPRIEDADES_CRUAS = /^(message|stack|detail|where|hint|query|internalQuery|parameters|code|name|status|statusCode)$/;

const ehErro = (n: ts.Node): boolean => {
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) return ehErro(n.expression);
  if (ts.isIdentifier(n)) return NOMES_DE_ERRO.test(n.text);
  // Propriedades que carregam texto livre ou valores (o `pg` põe valor de coluna e SQL em detail/where/hint/query...):
  // proibidas por ponto, por ponto opcional e por colchetes com chave literal.
  if (ts.isPropertyAccessExpression(n) && PROPRIEDADES_CRUAS.test(n.name.text)) return ehErro(n.expression);
  if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && PROPRIEDADES_CRUAS.test(n.argumentExpression.text)) {
    return ehErro(n.expression);
  }
  if (ts.isConditionalExpression(n)) return ehErro(n.whenTrue) || ehErro(n.whenFalse);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return ehErro(n.left) || ehErro(n.right);
  if (ts.isTemplateExpression(n)) return n.templateSpans.some((s) => ehErro(s.expression));
  if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String") return n.arguments.some(ehErro);
  return false;
};

type Achado = { arquivo: string; linha: number; chamada: string };

/** Chamadas `console.*` com erro cru num texto-fonte. */
export function errosCrusNoTexto(arquivo: string, texto: string): Achado[] {
  const achados: Achado[] = [];
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true);
  const visitar = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) &&
      n.expression.expression.text === "console" && /^(error|warn|log|info|debug)$/.test(n.expression.name.text) && n.arguments.some(ehErro)) {
      achados.push({ arquivo, linha: fonte.getLineAndCharacterOfPosition(n.getStart()).line + 1, chamada: n.getText(fonte) });
    }
    ts.forEachChild(n, visitar);
  };
  visitar(fonte);
  return achados;
}

/** Ocorrências no código de servidor do repositório. */
export function errosCrusNoLog(raiz: string): Achado[] {
  return arquivosDoServidor(raiz).flatMap((caminho) => errosCrusNoTexto(relative(raiz, caminho).replace(/\\/g, "/"), readFileSync(caminho, "utf8")));
}

/** Achados fora da linha de base: cada caso da base cobre UMA chamada exata no seu arquivo; o resto é novo. */
export function foraDaLinhaDeBase(achados: readonly Achado[], base = LINHA_DE_BASE) {
  const restantes = [...achados];
  const semUso: string[] = [];
  for (const caso of base) {
    const i = restantes.findIndex((a) => a.arquivo === caso.arquivo && a.chamada === caso.chamada);
    if (i < 0) semUso.push(`${caso.arquivo}: ${caso.chamada}`);
    else restantes.splice(i, 1);
  }
  return { novos: restantes.map((a) => `${a.arquivo}:${a.linha} ${a.chamada}`), semUso };
}

test("nenhum console.* novo com erro cru no código de servidor", () => {
  const { novos, semUso } = foraDaLinhaDeBase(errosCrusNoLog(process.cwd()));
  assert.deepEqual(novos, [], "Use erroParaLog(erro) de lib/http/erros-do-servidor.ts (nunca o objeto, .message ou .stack).");
  assert.deepEqual(semUso, [], "Caso da LINHA_DE_BASE sem a chamada correspondente: tire-o (só diminui).");
});

test("r6: a linha de base cobre a chamada exata; uma segunda chamada crua no mesmo arquivo reprova", () => {
  const texto = readFileSync("lib/arquitetura/flags-gerar.ts", "utf8");
  assert.deepEqual(foraDaLinhaDeBase(errosCrusNoTexto("lib/arquitetura/flags-gerar.ts", texto), LINHA_DE_BASE.slice(0, 1)), { novos: [], semUso: [] });
  const comOutra = `${texto}\nconsole.error("[x]", erro.detail);\n`;
  const r = foraDaLinhaDeBase(errosCrusNoTexto("lib/arquitetura/flags-gerar.ts", comOutra), LINHA_DE_BASE.slice(0, 1));
  assert.equal(r.novos.length, 1, r.novos.join("\n"));
  assert.match(r.novos[0], /^lib\/arquitetura\/flags-gerar\.ts:\d+ console\.error\("\[x\]", erro\.detail\)$/);
  // Trocar a chamada isenta por outra crua também reprova (a isenção não é do arquivo).
  const trocada = texto.replace("console.error(erro instanceof Error ? erro.message : erro)", "console.error(erro)");
  const t = foraDaLinhaDeBase(errosCrusNoTexto("lib/arquitetura/flags-gerar.ts", trocada), LINHA_DE_BASE.slice(0, 1));
  assert.equal(t.novos.length, 1);
  assert.equal(t.semUso.length, 1);
});

test("r6: handlers e páginas de servidor fora de app/api entram na varredura; componente cliente não", () => {
  assert.equal(ehDoServidorEmApp("route.ts", ""), true);
  assert.equal(ehDoServidorEmApp("page.tsx", "import x from 'y';\nexport default async function P() {}"), true);
  assert.equal(ehDoServidorEmApp("layout.tsx", "export default function L() {}"), true);
  assert.equal(ehDoServidorEmApp("page.tsx", '"use client";\nexport default function P() {}'), false);
  assert.equal(ehDoServidorEmApp("page.tsx", "// comentário\n'use client';\n"), false);
  assert.equal(ehDoServidorEmApp("Componente.tsx", "export function C() {}"), false);
  // Os arquivos reais: os sete handlers da área da família, a página de servidor dela, instrumentation.ts e proxy.ts.
  const varridos = new Set(arquivosDoServidor(process.cwd()).map((c) => relative(process.cwd(), c).replace(/\\/g, "/")));
  for (const rota of ["acao", "confirmar", "documento", "iniciar", "pix", "sair", "trocar"]) {
    assert.ok(varridos.has(`app/b/[empresa]/minha-festa/api/${rota}/route.ts`), rota);
  }
  for (const arquivo of ["app/b/[empresa]/minha-festa/page.tsx", "instrumentation.ts", "proxy.ts", "app/s/[slug]/whatsapp/route.ts"]) {
    assert.ok(varridos.has(arquivo), arquivo);
  }
  // Fixture de regressão: um handler fora de app/api com erro cru é achado.
  const fixture = 'export async function POST() {\n  try { await x(); } catch (error) {\n    console.error("[Kidmais Área da família] falha", error);\n  }\n}\n';
  assert.deepEqual(foraDaLinhaDeBase(errosCrusNoTexto("app/b/[empresa]/minha-festa/api/acao/route.ts", fixture)).novos,
    ['app/b/[empresa]/minha-festa/api/acao/route.ts:3 console.error("[Kidmais Área da família] falha", error)']);
});

test("a catraca pega as formas comuns e deixa passar as sanitizadas", () => {
  const casos: Array<[string, boolean]> = [
    ['console.error("[x] falhou", error);', true],
    ["console.warn('[x]', erro.message);", true],
    ["console.error('[x]', erro instanceof Error ? erro.message : erro);", true],
    ["console.error(`[x] ${e}`);", true],
    ["console.error('[x]', String(err));", true],
    ...["detail", "where", "hint", "query", "internalQuery", "parameters", "stack"].flatMap((p): Array<[string, boolean]> => [
      [`console.error('[x]', error.${p});`, true],
      [`console.warn('[x]', erro?.${p});`, true],
      [`console.error('[x]', e["${p}"]);`, true],
      [`console.error('[x]', (err as PgErro)['${p}']);`, true],
    ]),
    // r5: name, code e status crus também reprovam (inclusive por console.log/info).
    ...["code", "name", "status", "statusCode"].flatMap((p): Array<[string, boolean]> => [
      [`console.error('[x]', error.${p});`, true],
      [`console.log(\`[x] \${erro?.${p}}\`);`, true],
      [`console.info('[x]', (e as { ${p}?: string }).${p} ?? 'sem');`, true],
    ]),
    ["console.error('[x]', error instanceof Error ? error.name : typeof error);", true],
    ["console.warn(`[x] (${(erro as { code?: string }).code ?? 'sem código'})`);", true],
    ["console.error('[x]', resultado.detail);", false],
    ["console.error(`[x] serviço respondeu ${resposta.status}`);", false],
    ["console.error('[x]', erroParaLog(error));", false],
    ["console.warn(`[x] (${erroSeguro(erro).codigo ?? 'sem código'})`);", false],
    ["console.warn('[x] %s', motivoSeguro(erro));", false],
    ["console.error(`[x] ${categoriaDaFalhaDeLeitura(e)}`);", false],
  ];
  for (const [codigo, reprova] of casos) {
    const fonte = ts.createSourceFile("caso.ts", codigo, ts.ScriptTarget.Latest, true);
    const chamada = (fonte.statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
    assert.equal(chamada.arguments.some(ehErro), reprova, codigo);
  }
});
