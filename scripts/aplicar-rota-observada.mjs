#!/usr/bin/env node
/**
 * Aplica o invólucro de observabilidade (6b-1, 12/12/2026) em todo método HTTP exportado por `app/**\/route.ts`:
 *
 *   export async function GET(request, ctx) { ... }
 *     → export const GET = rota("/api/x/[id]", async function GET(request, ctx) { ... });
 *   export const POST = naoPermitido;
 *     → export const POST = rota("/api/x/[id]", naoPermitido);
 *
 * e acrescenta `import { rota } from "@/lib/log/rota";` depois do último import. Pela AST do compilador TypeScript;
 * só troca a declaração do método (o texto da função vai inteiro, corpo intacto) e o import. Exports que não são
 * método HTTP (runtime, dynamic, maxDuration...) não são tocados. Determinístico e idempotente: rodar de novo não muda
 * nada; o modelo de um `rota("...")` já aplicado é conferido e, se divergir do caminho, corrigido.
 *
 * Casos que falham fechado (o script para e diz o arquivo): método exportado por `export { X }`/`export { a as X }`
 * (reexport), declaração com mais de uma variável, desestruturação, `export default`, função sem corpo (sobrecarga), e
 * nome `rota` já declarado no topo do arquivo por outra coisa.
 *
 * Uso: node scripts/aplicar-rota-observada.mjs            (aplica e lista o que mudou)
 *      node scripts/aplicar-rota-observada.mjs --conferir (não grava; sai com 1 se algum arquivo mudaria)
 * O lib/arquitetura/guarda-rotas.test.ts importa `transformar` e confere a árvore inteira e casos sintéticos.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const METODOS_HTTP = Object.freeze(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
export const ESPECIFICADOR = "@/lib/log/rota";
export const IMPORT_ROTA = `import { rota } from "${ESPECIFICADOR}";`;

/** Modelo da rota pelo caminho do arquivo: `app/api/x/[id]/route.ts` → `/api/x/[id]`; `app/route.ts` → `/`. */
export function modeloDaRota(caminho) {
  const partes = caminho.replace(/\\/g, "/").split("/");
  if (partes[0] !== "app" || partes[partes.length - 1] !== "route.ts") throw new Error(`não é app/**/route.ts: ${caminho}`);
  return "/" + partes.slice(1, -1).join("/");
}

const temExport = (no) => (ts.canHaveModifiers(no) ? ts.getModifiers(no) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const temDefault = (no) => (ts.canHaveModifiers(no) ? ts.getModifiers(no) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

/** `rota("<literal>", x)` com exatamente dois argumentos e o primeiro string literal. */
function chamadaDeRota(no) {
  return (
    no &&
    ts.isCallExpression(no) &&
    ts.isIdentifier(no.expression) &&
    no.expression.text === "rota" &&
    no.arguments.length === 2 &&
    ts.isStringLiteral(no.arguments[0])
  );
}

/** Nomes ligados no topo do arquivo (declarações e imports), para não sombrear `rota`. */
function nomesDoTopo(arquivo) {
  const nomes = new Map();
  const anotar = (nome, no) => nomes.set(nome, no);
  for (const st of arquivo.statements) {
    if (ts.isImportDeclaration(st)) {
      const c = st.importClause;
      if (!c) continue;
      if (c.name) anotar(c.name.text, st);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) anotar(c.namedBindings.name.text, st);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) anotar(e.name.text, st);
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) anotar(st.name.text, st);
    else if (ts.isVariableStatement(st)) {
      const visitar = (n) => {
        if (ts.isIdentifier(n)) anotar(n.text, st);
        else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) for (const e of n.elements) if (!ts.isOmittedExpression(e)) visitar(e.name);
      };
      for (const d of st.declarationList.declarations) visitar(d.name);
    }
  }
  return nomes;
}

const ehImportDaRota = (st) =>
  ts.isImportDeclaration(st) &&
  ts.isStringLiteral(st.moduleSpecifier) &&
  st.moduleSpecifier.text === ESPECIFICADOR &&
  !st.importClause?.isTypeOnly &&
  !st.importClause?.name &&
  st.importClause?.namedBindings &&
  ts.isNamedImports(st.importClause.namedBindings) &&
  st.importClause.namedBindings.elements.length === 1 &&
  st.importClause.namedBindings.elements[0].name.text === "rota" &&
  !st.importClause.namedBindings.elements[0].propertyName;

/**
 * Transforma um route.ts. Devolve o texto novo (igual ao de entrada quando já aplicado) e o inventário: métodos por
 * forma (`funcao` — declaração de função; `const` — `export const X = <expressão>`; `aplicado` — já com rota()).
 * Lança em caso fora do suportado.
 */
export function transformar(caminho, fonte) {
  const modelo = modeloDaRota(caminho);
  const literal = JSON.stringify(modelo);
  const arquivo = ts.createSourceFile(caminho, fonte, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const trocas = []; // { inicio, fim, texto }
  const metodos = [];
  const falhar = (motivo) => {
    throw new Error(`${caminho}: ${motivo}`);
  };

  for (const st of arquivo.statements) {
    if (ts.isExportDeclaration(st)) {
      if (!st.exportClause) falhar("`export *` não é suportado");
      if (ts.isNamedExports(st.exportClause))
        for (const e of st.exportClause.elements) if (METODOS_HTTP.includes(e.name.text)) falhar(`método ${e.name.text} por reexport (\`export { }\`) não é suportado`);
      continue;
    }
    if (ts.isExportAssignment(st)) continue; // export default/=: o Next não trata como método.
    if (!temExport(st)) continue;
    if (ts.isFunctionDeclaration(st)) {
      if (!st.name || !METODOS_HTTP.includes(st.name.text)) continue;
      if (temDefault(st)) continue;
      if (!st.body) falhar(`método ${st.name.text} sem corpo (sobrecarga) não é suportado`);
      const exportar = (ts.getModifiers(st) ?? []).find((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      const funcao = fonte.slice(exportar.end, st.end).replace(/^\s+/, "");
      trocas.push({ inicio: st.getStart(arquivo), fim: st.end, texto: `export const ${st.name.text} = rota(${literal}, ${funcao});` });
      metodos.push({ nome: st.name.text, forma: "funcao" });
      continue;
    }
    if (ts.isVariableStatement(st)) {
      const declaracoes = st.declarationList.declarations;
      const comMetodo = declaracoes.filter((d) => !ts.isIdentifier(d.name) || METODOS_HTTP.includes(d.name.text));
      if (comMetodo.length === 0) continue;
      if (declaracoes.length > 1) falhar("declaração com mais de uma variável e método HTTP não é suportada");
      const d = declaracoes[0];
      if (!ts.isIdentifier(d.name)) falhar("método HTTP por desestruturação não é suportado");
      if (!(st.declarationList.flags & ts.NodeFlags.Const)) falhar(`método ${d.name.text} declarado com let/var não é suportado`);
      if (!d.initializer) falhar(`método ${d.name.text} sem valor`);
      if (chamadaDeRota(d.initializer)) {
        const atual = d.initializer.arguments[0];
        if (atual.text !== modelo) trocas.push({ inicio: atual.getStart(arquivo), fim: atual.end, texto: literal });
        metodos.push({ nome: d.name.text, forma: "aplicado" });
        continue;
      }
      const ini = d.initializer;
      trocas.push({ inicio: ini.getStart(arquivo), fim: ini.end, texto: `rota(${literal}, ${fonte.slice(ini.getStart(arquivo), ini.end)})` });
      metodos.push({ nome: d.name.text, forma: "const" });
    }
  }

  if (metodos.length > 0) {
    const topo = nomesDoTopo(arquivo);
    const ligado = topo.get("rota");
    const importa = arquivo.statements.some(ehImportDaRota);
    if (ligado && !(importa && ehImportDaRota(ligado))) falhar("o nome `rota` já está ligado no topo do arquivo");
    if (!importa) {
      const imports = arquivo.statements.filter((s) => ts.isImportDeclaration(s));
      if (imports.length > 0) {
        const ultimo = imports[imports.length - 1];
        trocas.push({ inicio: ultimo.end, fim: ultimo.end, texto: `\n${IMPORT_ROTA}` });
      } else {
        // Sem import: depois de diretivas de topo ("use ..."), senão no começo.
        const diretivas = arquivo.statements.filter((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression));
        const fim = diretivas.length > 0 ? diretivas[diretivas.length - 1].end : 0;
        trocas.push({ inicio: fim, fim, texto: fim === 0 ? `${IMPORT_ROTA}\n\n` : `\n${IMPORT_ROTA}` });
      }
    }
  }

  let saida = fonte;
  for (const t of trocas.sort((a, b) => b.inicio - a.inicio)) saida = saida.slice(0, t.inicio) + t.texto + saida.slice(t.fim);
  return { fonte: saida, modelo, metodos };
}

export function arquivosDeRota(raiz) {
  const encontrados = [];
  const caminhar = (dir) => {
    for (const nome of readdirSync(dir).sort()) {
      const c = join(dir, nome);
      if (statSync(c).isDirectory()) caminhar(c);
      else if (nome === "route.ts") encontrados.push(relative(raiz, c).replace(/\\/g, "/"));
    }
  };
  caminhar(join(raiz, "app"));
  return encontrados.sort();
}

function principal() {
  const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const conferir = process.argv.includes("--conferir");
  const formas = { funcao: 0, const: 0, aplicado: 0 };
  const mudariam = [];
  const especiais = [];
  const arquivos = arquivosDeRota(raiz);
  for (const caminho of arquivos) {
    const absoluto = join(raiz, caminho);
    const fonte = readFileSync(absoluto, "utf8");
    const r = transformar(caminho, fonte);
    for (const m of r.metodos) formas[m.forma]++;
    for (const m of r.metodos) if (m.forma === "const") especiais.push(`${caminho} ${m.nome}`);
    if (r.fonte !== fonte) {
      mudariam.push(caminho);
      if (!conferir) writeFileSync(absoluto, r.fonte);
    }
  }
  const total = formas.funcao + formas.const + formas.aplicado;
  console.log(`route.ts: ${arquivos.length}; métodos: ${total} (função: ${formas.funcao}, const: ${formas.const}, já aplicados: ${formas.aplicado})`);
  if (especiais.length) console.log(`const embrulhados agora:\n  ${especiais.join("\n  ")}`);
  console.log(`${conferir ? "mudariam" : "alterados"}: ${mudariam.length}`);
  if (conferir && mudariam.length > 0) {
    for (const c of mudariam) console.log(`  ${c}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
