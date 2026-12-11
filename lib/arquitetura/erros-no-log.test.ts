import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * Catraca da observabilidade 6a (11/12/2026): erro do servidor não vai cru para o log. Reprova `console.*` (desde a r5:
 * error, warn, log, info, debug) em `app/api` e `lib` (sem testes) que receba como argumento um identificador de erro
 * (`error`, `erro`, `err`, `e`, `falha`, `cause`, `reason`... nomes da lista abaixo), o `.message`/`.stack` dele (r4:
 * `detail`/`where`/`hint`/`query`/`internalQuery`/`parameters`; r5: `code`/`name`/`status`/`statusCode`, por ponto ou
 * por colchetes), ou
 * que o interpole num template. O caminho é `erroParaLog(erro)` (lib/http/erros-do-servidor.ts, que reexporta
 * lib/db/erro-seguro.ts) ou um código fechado já sanitizado (`motivoSeguro`, `categoriaDaFalhaDeLeitura`).
 *
 * É barata e de propósito estreita: só olha o nome do argumento, não o tipo. Não pega erro com outro nome nem erro
 * passado por função intermediária; serve contra regressão por descuido, não como prova de que nada vaza.
 */
// `causa` fica fora: no código ela costuma ser código fechado (worker do atendimento: `causa = motivoSeguro(erro)`).
const NOMES_DE_ERRO = /^(e|err|erro|error|ex|exc|exception|falha|cause|reason|problema)$/;
/** Casos que ficam, com o motivo. Só diminui. Chave: caminho relativo com "/". */
const LINHA_DE_BASE: Record<string, string> = {
  "lib/arquitetura/flags-gerar.ts": "CLI local de geração da linha de base (tsx no terminal de quem desenvolve), fora do servidor",
  "lib/arquitetura/testes-orfaos-gerar.ts": "CLI local de geração da linha de base, fora do servidor",
  // r5: lista de imports fechada (lib/inteligencia/arquitetura.test.ts) impede o sanitizador; o name passa por regex de identificador inline.
  "app/api/admin/inteligencia/modelo-contrato/route.ts": "rota de IA com imports fechados; error.name validado inline como identificador",
  "app/api/admin/inteligencia/tabela-precos/route.ts": "rota de IA com imports fechados; error.name validado inline como identificador",
};

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === "node_modules" ? [] : arquivos(caminho);
    return /\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome) && !nome.endsWith(".d.ts") ? [caminho] : [];
  });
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

/** Ocorrências "arquivo:linha" de console.error/warn com erro cru. */
export function errosCrusNoLog(raiz: string): string[] {
  const achados: string[] = [];
  for (const arquivo of [...arquivos(join(raiz, "app", "api")), ...arquivos(join(raiz, "lib"))]) {
    const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "console" && /^(error|warn|log|info|debug)$/.test(n.expression.name.text) && n.arguments.some(ehErro)) {
        achados.push(`${relative(raiz, arquivo).replace(/\\/g, "/")}:${fonte.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
      ts.forEachChild(n, visitar);
    };
    visitar(fonte);
  }
  return achados;
}

test("nenhum console.error/warn novo com erro cru em app/api e lib", () => {
  const achados = errosCrusNoLog(process.cwd());
  const novos = achados.filter((a) => !(a.slice(0, a.lastIndexOf(":")) in LINHA_DE_BASE));
  assert.deepEqual(novos, [], "Use erroParaLog(erro) de lib/http/erros-do-servidor.ts (nunca o objeto, .message ou .stack).");
  for (const arquivo of Object.keys(LINHA_DE_BASE)) {
    assert.ok(achados.some((a) => a.startsWith(`${arquivo}:`)), `${arquivo} não tem mais erro cru: tire-o da LINHA_DE_BASE (só diminui).`);
  }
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
