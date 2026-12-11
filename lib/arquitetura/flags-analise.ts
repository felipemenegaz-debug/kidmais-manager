import { posix } from "node:path";
import ts from "typescript";
import type { Flag, TipoFlag } from "../config/flags.ts";
import { ehCodigo, ehTeste, moduloDeLib, porCodigo, type Repositorio } from "./fronteiras-analise.ts";

/**
 * Analisador da catraca de variáveis de ambiente (flags.test.ts), por AST do TypeScript, sem tipo-checagem.
 *
 * Formas de leitura reconhecidas (nome = texto literal; `process` pode vir de `globalThis.process`):
 * - direta: `process.env.NOME`, `process.env?.NOME`, `process.env["NOME"]` (`process.env[x]` não literal = calculada);
 * - alias: `const env = process.env` (também `deps.env ?? process.env`, `a || process.env`, ternário, `as`, `!`,
 *   parênteses e alias de alias), depois `env.NOME` / `env["NOME"]` / `env[x]`;
 * - parâmetro com padrão: `function f(env: Ambiente = process.env)` e `{ env = process.env }`, depois `env.NOME`;
 * - desestruturação: `const { A, B: b, ["C"]: c, ...resto } = process.env` (também no parâmetro com padrão e de um
 *   alias); chave calculada = leitura calculada; o `...resto` vira alias;
 * - por nome (heurística): binding chamado `env` (parâmetro, variável, `{ env }` desestruturado de opções) ou com tipo
 *   que cita `ProcessEnv`, e a propriedade `.env` de qualquer objeto (`deps.env.NOME`). Nessas formas só conta nome
 *   em maiúsculas (`/^[A-Z][A-Z0-9_]*$/`), para não confundir com objeto comum que se chame `env`.
 * Escopo: cada identificador é resolvido para a declaração mais próxima (bloco, função, for, catch), então outro `env`
 * que sombreia o alias não conta. `var` declarado em bloco interno não é içado para a função (limite).
 * - leitor único: `flagLigada(NOME, ...)` e `modoDaFlag(NOME, ...)` importadas de lib/config/ler.ts (o identificador é
 *   resolvido até o import: alias conta; função homônima de outra origem não), com o nome literal ou resolvido
 *   como o índice calculado (constante, objeto de constantes...). Conta como leitura da flag (registro e dono), mas não
 *   como leitura direta: é o que a catraca "flagsLidasDireto" quer. Chamada com nome que não se resolve fica sem nome.
 * Arquivo "lê o ambiente direto" quando cita `process.env` em qualquer lugar (inclusive só para repassar o objeto).
 */

// ---------------------------------------------------------------------------------------------------------------------
// Leitura de um arquivo
// ---------------------------------------------------------------------------------------------------------------------

export type FormaLeitura = "direta" | "alias" | "parametro" | "desestruturacao" | "por-nome" | "indireta" | "leitor-unico";
export type Leitura = { nome: string; linha: number; forma: FormaLeitura };
export type AmbienteLido = {
  leituras: Leitura[];
  /** Linhas de leitura com nome calculado (`process.env[x]`, `env[x]`, chave calculada na desestruturação). */
  calculadas: number[];
  /** Linhas em que `process.env` aparece (leitura ou repasse do objeto). */
  diretas: number[];
};

const MAIUSCULO = /^[A-Z][A-Z0-9_]*$/;
/** Funções do leitor único de flags (lib/config/ler.ts). */
export const LEITOR_UNICO: ReadonlySet<string> = new Set(["flagLigada", "modoDaFlag"]);
/** Arquivo do leitor único, sem extensão. */
export const ARQUIVO_LEITOR_UNICO = "lib/config/ler";

/** O especificador de import, visto de `caminho`, aponta para lib/config/ler (relativo ou `@/`; com ou sem extensão). */
function apontaParaLeitor(caminho: string, especificador: string): boolean {
  let alvo: string;
  if (especificador.startsWith("@/")) alvo = especificador.slice(2);
  else if (especificador.startsWith(".")) alvo = posix.normalize(posix.join(posix.dirname(caminho), especificador));
  else return false;
  return alvo.replace(/\.(ts|tsx|js|mjs)$/, "") === ARQUIVO_LEITOR_UNICO;
}

function tipoDeScript(caminho: string): ts.ScriptKind {
  if (caminho.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (/\.(js|jsx|mjs|cjs)$/.test(caminho)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.TS;
}

const literal = (e: ts.Node | undefined): string | null =>
  e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;

/** Tira parênteses, `as`, `satisfies`, `!` e `<T>x`. */
function desembrulhar(e: ts.Expression): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    else return e;
  }
}

/** `process.env`, `process["env"]`, `globalThis.process.env`. */
function ehProcessEnv(e: ts.Expression): boolean {
  const x = desembrulhar(e);
  let obj: ts.Expression;
  if (ts.isPropertyAccessExpression(x) && x.name.text === "env") obj = x.expression;
  else if (ts.isElementAccessExpression(x) && literal(x.argumentExpression) === "env") obj = x.expression;
  else return false;
  obj = desembrulhar(obj);
  if (ts.isIdentifier(obj)) return obj.text === "process";
  return ts.isPropertyAccessExpression(obj) && obj.name.text === "process" && ts.isIdentifier(obj.expression) && obj.expression.text === "globalThis";
}

/** Nomes declarados diretamente por um nó de escopo (null = não é escopo). */
function declaradosPor(no: ts.Node): Map<string, ts.Identifier> | null {
  const m = new Map<string, ts.Identifier>();
  const anotar = (n: ts.BindingName) => {
    if (ts.isIdentifier(n)) m.set(n.text, n);
    else for (const el of n.elements) if (!ts.isOmittedExpression(el)) anotar(el.name);
  };
  const lista = (l: ts.VariableDeclarationList) => l.declarations.forEach((d) => anotar(d.name));
  let instrucoes: readonly ts.Statement[] = [];
  if (ts.isSourceFile(no) || ts.isBlock(no) || ts.isModuleBlock(no)) instrucoes = no.statements;
  else if (ts.isCaseBlock(no)) instrucoes = no.clauses.flatMap((c) => [...c.statements]);
  else if (ts.isFunctionLike(no)) {
    no.parameters.forEach((p) => anotar(p.name));
    if ((ts.isFunctionExpression(no) || ts.isClassExpression(no)) && no.name) m.set(no.name.text, no.name);
  } else if (ts.isForStatement(no) || ts.isForInStatement(no) || ts.isForOfStatement(no)) {
    if (no.initializer && ts.isVariableDeclarationList(no.initializer)) lista(no.initializer);
  } else if (ts.isCatchClause(no)) {
    if (no.variableDeclaration) anotar(no.variableDeclaration.name);
  } else return null;
  for (const st of instrucoes) {
    if (ts.isVariableStatement(st)) lista(st.declarationList);
    else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) m.set(st.name.text, st.name);
    else if (ts.isImportDeclaration(st) && st.importClause) {
      const c = st.importClause;
      if (c.name) m.set(c.name.text, c.name);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) m.set(c.namedBindings.name.text, c.namedBindings.name);
      else if (c.namedBindings) for (const e of c.namedBindings.elements) m.set(e.name.text, e.name);
    }
  }
  return m;
}

/** Tipo de fonte do ambiente: "certa" (vem de process.env) ou "nome" (heurística pelo nome `env`/tipo ProcessEnv). */
type Fonte = "certa" | "nome";

/** Leituras de variáveis de ambiente de um arquivo. */
export function lerAmbiente(caminho: string, codigo: string): AmbienteLido {
  const lido: AmbienteLido = { leituras: [], calculadas: [], diretas: [] };
  if (!/\bprocess\b|\benv\b|ProcessEnv|\bflagLigada\b|\bmodoDaFlag\b/.test(codigo)) return lido;
  const fonte = ts.createSourceFile(caminho, codigo, ts.ScriptTarget.Latest, true, tipoDeScript(caminho));
  const linhaDe = (no: ts.Node) => fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;

  const escopos = new Map<ts.Node, Map<string, ts.Identifier> | null>();
  const declaracaoDe = (id: ts.Identifier): ts.Identifier | null => {
    for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
      if (!escopos.has(n)) escopos.set(n, declaradosPor(n));
      const m = escopos.get(n);
      const d = m?.get(id.text);
      if (d) return d;
    }
    return null;
  };
  /**
   * O identificador chamado é flagLigada/modoDaFlag importado de lib/config/ler (o nome local pode ser alias:
   * `import { flagLigada as ligada }`). Função local homônima, ou importada de outro arquivo, não conta.
   */
  const ehLeitorUnico = (id: ts.Identifier): boolean => {
    const d = declaracaoDe(id);
    const imp = d?.parent;
    if (!imp || !ts.isImportSpecifier(imp) || imp.isTypeOnly || !LEITOR_UNICO.has((imp.propertyName ?? imp.name).text)) return false;
    const declaracao = imp.parent.parent.parent;
    if (declaracao.importClause?.isTypeOnly) return false;
    const especificador = literal(declaracao.moduleSpecifier);
    return especificador !== null && apontaParaLeitor(caminho, especificador);
  };
  /** Bindings que apontam para o ambiente (nó do nome declarado → fonte e forma das leituras por ele). */
  const bindings = new Map<ts.Identifier, { fonte: Fonte; forma: FormaLeitura }>();

  const fonteDe = (e: ts.Expression): Fonte | null => {
    const x = desembrulhar(e);
    if (ehProcessEnv(x)) return "certa";
    if (ts.isIdentifier(x)) {
      const d = declaracaoDe(x);
      return d ? (bindings.get(d)?.fonte ?? null) : null;
    }
    if (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || x.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      const a = fonteDe(x.left);
      const b = fonteDe(x.right);
      return a === "certa" || b === "certa" ? "certa" : (a ?? b);
    }
    if (ts.isConditionalExpression(x)) {
      const a = fonteDe(x.whenTrue);
      const b = fonteDe(x.whenFalse);
      return a === "certa" || b === "certa" ? "certa" : (a ?? b);
    }
    if (ts.isPropertyAccessExpression(x) && x.name.text === "env") return "nome";
    return null;
  };
  const formaDe = (e: ts.Expression, padrao: FormaLeitura): FormaLeitura => {
    const x = desembrulhar(e);
    if (ehProcessEnv(x)) return padrao === "alias" ? "direta" : padrao;
    if (ts.isIdentifier(x)) {
      const d = declaracaoDe(x);
      const b = d && bindings.get(d);
      if (b) return padrao === "alias" ? b.forma : padrao;
    }
    return padrao === "alias" ? "por-nome" : padrao;
  };

  const anotarNome = (nome: string, no: ts.Node, f: Fonte, forma: FormaLeitura) => {
    if ((f === "certa" && forma !== "indireta") || MAIUSCULO.test(nome)) lido.leituras.push({ nome, linha: linhaDe(no), forma });
  };

  // Nome calculado: tenta achar, no próprio arquivo, as strings que podem chegar ao índice (constante, objeto de
  // constantes, array percorrido por for-of, parâmetro de função local chamada com literal, propriedade de objeto
  // literal com o mesmo nome). Sempre entra na lista de calculadas; os nomes achados entram como leitura "indireta".
  let chamadas: ts.CallExpression[] | null = null;
  const todasAsChamadas = () => {
    if (!chamadas) {
      const lista: ts.CallExpression[] = [];
      const juntar = (n: ts.Node): void => {
        if (ts.isCallExpression(n)) lista.push(n);
        ts.forEachChild(n, juntar);
      };
      juntar(fonte);
      chamadas = lista;
    }
    return chamadas;
  };
  let propriedades: Map<string, ts.Expression[]> | null = null;
  const valoresDaPropriedade = (nome: string) => {
    if (!propriedades) {
      const m = new Map<string, ts.Expression[]>();
      const juntar = (n: ts.Node): void => {
        if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) {
          if (!m.has(n.name.text)) m.set(n.name.text, []);
          m.get(n.name.text)!.push(n.initializer);
        }
        ts.forEachChild(n, juntar);
      };
      juntar(fonte);
      propriedades = m;
    }
    return propriedades.get(nome) ?? [];
  };
  const valoresDoObjeto = (e: ts.Expression, prof: number): string[] => {
    const x = desembrulhar(e);
    if (ts.isCallExpression(x) && x.arguments.length === 1 && /freeze$/.test(x.expression.getText(fonte))) return valoresDoObjeto(x.arguments[0], prof);
    if (ts.isObjectLiteralExpression(x)) return x.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? avaliar(p.initializer, prof) : []));
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((el) => avaliar(el, prof));
    if (ts.isIdentifier(x)) {
      const d = declaracaoDe(x);
      if (d && ts.isVariableDeclaration(d.parent) && d.parent.initializer) return valoresDoObjeto(d.parent.initializer, prof + 1);
    }
    return [];
  };
  /** Strings que podem chegar à expressão (vazio = não se sabe). */
  const avaliar = (e: ts.Expression, prof = 0): string[] => {
    if (prof > 6) return [];
    const x = desembrulhar(e);
    const lit = literal(x);
    if (lit !== null) return [lit];
    if (ts.isConditionalExpression(x)) return [...avaliar(x.whenTrue, prof + 1), ...avaliar(x.whenFalse, prof + 1)];
    if (ts.isElementAccessExpression(x)) return valoresDoObjeto(x.expression, prof + 1);
    if (ts.isPropertyAccessExpression(x)) {
      const obj = desembrulhar(x.expression);
      if (ts.isIdentifier(obj)) {
        const d = declaracaoDe(obj);
        if (d && ts.isVariableDeclaration(d.parent) && d.parent.initializer) {
          const ini = desembrulhar(d.parent.initializer);
          if (ts.isObjectLiteralExpression(ini)) {
            const p = ini.properties.find((q) => ts.isPropertyAssignment(q) && ts.isIdentifier(q.name) && q.name.text === x.name.text);
            if (p && ts.isPropertyAssignment(p)) return avaliar(p.initializer, prof + 1);
          }
        }
      }
      return valoresDaPropriedade(x.name.text).flatMap((v) => avaliar(v, prof + 1));
    }
    if (!ts.isIdentifier(x)) return [];
    const d = declaracaoDe(x);
    if (!d) return [];
    const decl = d.parent;
    if (ts.isVariableDeclaration(decl)) {
      const lista = decl.parent;
      const laco = lista.parent;
      if ((ts.isForOfStatement(laco) || ts.isForInStatement(laco)) && laco.initializer === lista) return ts.isForOfStatement(laco) ? valoresDoObjeto(laco.expression, prof + 1) : [];
      return decl.initializer && ts.isVariableDeclarationList(lista) && lista.flags & ts.NodeFlags.Const ? avaliar(decl.initializer, prof + 1) : [];
    }
    if (ts.isParameter(decl) && decl.name === d) {
      const funcao = decl.parent;
      const i = funcao.parameters.indexOf(decl);
      const nomeFuncao = ts.isFunctionDeclaration(funcao) ? funcao.name
        : (ts.isArrowFunction(funcao) || ts.isFunctionExpression(funcao)) && ts.isVariableDeclaration(funcao.parent) && ts.isIdentifier(funcao.parent.name) ? funcao.parent.name : undefined;
      if (!nomeFuncao) return [];
      return todasAsChamadas()
        .filter((c) => ts.isIdentifier(c.expression) && c.expression.text === nomeFuncao.text && declaracaoDe(c.expression) === nomeFuncao)
        .flatMap((c) => (c.arguments[i] ? avaliar(c.arguments[i], prof + 1) : []));
    }
    return [];
  };
  const anotarCalculada = (indice: ts.Expression, no: ts.Node, f: Fonte) => {
    lido.calculadas.push(linhaDe(no));
    for (const nome of new Set(avaliar(indice))) anotarNome(nome, no, f, "indireta");
  };

  /** Declaração (variável, parâmetro ou elemento) com valor inicial/padrão `inicial`. */
  const declarar = (nome: ts.BindingName, inicial: ts.Expression | undefined, ehParametro: boolean, tipo: ts.TypeNode | undefined) => {
    const f = inicial ? fonteDe(inicial) : null;
    if (ts.isIdentifier(nome)) {
      if (f) bindings.set(nome, { fonte: f, forma: ehParametro ? "parametro" : "alias" });
      else if (nome.text === "env" || (tipo && /\bProcessEnv\b/.test(tipo.getText(fonte)))) bindings.set(nome, { fonte: "nome", forma: "por-nome" });
      return;
    }
    if (!f || !ts.isObjectBindingPattern(nome)) return;
    for (const el of nome.elements) {
      if (el.dotDotDotToken) {
        if (ts.isIdentifier(el.name)) bindings.set(el.name, { fonte: f, forma: "alias" });
        continue;
      }
      const chave = el.propertyName ?? el.name;
      if (ts.isIdentifier(chave) || ts.isStringLiteral(chave) || ts.isNoSubstitutionTemplateLiteral(chave)) anotarNome(chave.text, el, f, "desestruturacao");
      else if (ts.isComputedPropertyName(chave)) {
        const texto = literal(chave.expression);
        if (texto === null) anotarCalculada(chave.expression, el, f);
        else anotarNome(texto, el, f, "desestruturacao");
      }
    }
  };

  const visitar = (no: ts.Node): void => {
    if (ts.isVariableDeclaration(no)) {
      if (no.initializer) visitar(no.initializer);
      declarar(no.name, no.initializer, false, no.type);
      if (!ts.isIdentifier(no.name)) visitar(no.name);
      return;
    }
    if (ts.isParameter(no)) {
      if (no.initializer) visitar(no.initializer);
      declarar(no.name, no.initializer, true, no.type);
      if (!ts.isIdentifier(no.name)) visitar(no.name);
      return;
    }
    if (ts.isBindingElement(no)) {
      if (no.initializer) visitar(no.initializer);
      // `{ env = process.env }` e `{ env }` em parâmetro/variável de opções.
      if (ts.isIdentifier(no.name)) declarar(no.name, no.initializer, true, undefined);
      else visitar(no.name);
      return;
    }
    if (ts.isImportSpecifier(no) && (no.propertyName ?? no.name).text === "env") {
      const modulo = literal(no.parent.parent.parent.moduleSpecifier);
      if (modulo === "process" || modulo === "node:process") bindings.set(no.name, { fonte: "certa", forma: "alias" });
    }
    if (ts.isCallExpression(no) && ts.isIdentifier(no.expression) && ehLeitorUnico(no.expression) && no.arguments.length) {
      for (const nome of new Set(avaliar(no.arguments[0]))) lido.leituras.push({ nome, linha: linhaDe(no), forma: "leitor-unico" });
    }
    if (ts.isPropertyAccessExpression(no) || ts.isElementAccessExpression(no)) {
      if (ehProcessEnv(no)) lido.diretas.push(linhaDe(no));
      const f = fonteDe(no.expression);
      if (f) {
        const forma = formaDe(no.expression, "alias");
        if (ts.isPropertyAccessExpression(no)) {
          if (ts.isIdentifier(no.name)) anotarNome(no.name.text, no, f, forma);
        } else {
          const nome = literal(no.argumentExpression);
          if (nome !== null) anotarNome(nome, no, f, forma);
          else anotarCalculada(no.argumentExpression, no, f);
        }
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  lido.diretas = [...new Set(lido.diretas)];
  lido.calculadas = [...new Set(lido.calculadas)];
  return lido;
}

// ---------------------------------------------------------------------------------------------------------------------
// Análise do projeto
// ---------------------------------------------------------------------------------------------------------------------

/** Pastas varridas e arquivos soltos da raiz. Arquivos `*.test.*` ficam fora. */
export const RAIZES_AMBIENTE = ["app", "components", "lib"] as const;
export const ARQUIVOS_DA_RAIZ = ["proxy.ts", "next.config.ts", "instrumentation.ts"] as const;
export const ARQUIVO_REGISTRO = "lib/config/flags.ts";

/**
 * Nomes que parecem flag pelo sufixo (liga/desliga/modo). Levantamento de 10/12/2026: `_ENABLED`, `_DISABLED`,
 * `_ATIVO(S)`, `_ATIVA(S)`, `_LIGADO(A)`, `_DESLIGADO(A)`, `_HABILITADO(A)`, `_MODE`, `_MODO`, `_FLAG`.
 */
export const SUFIXO_DE_FLAG = /_(ENABLED|DISABLED|ATIVOS?|ATIVAS?|LIGADOS?|LIGADAS?|DESLIGADOS?|DESLIGADAS?|HABILITADOS?|HABILITADAS?|MODE|MODO|FLAG)$/;

export type OcorrenciaEnv = { arquivo: string; linha: number; forma: FormaLeitura };

export type ResultadoAmbiente = {
  /** Nome → ocorrências (ordem de arquivo e linha). */
  leituras: Map<string, OcorrenciaEnv[]>;
  /** Arquivo que cita `process.env` → linhas. */
  diretos: Map<string, number[]>;
  /** Arquivo com leitura de nome calculado → linhas. */
  calculadas: Map<string, number[]>;
  /** Módulos de lib/ com código. */
  modulos: string[];
  /** Leituras do próprio registro de flags (precisa ser zero: o registro é só dado). */
  registroLe: string[];
  arquivosLidos: number;
};

/** Analisa o repositório. Um parse por arquivo que cita `process`, `env` ou `ProcessEnv`. */
export function analisarAmbiente(repo: Repositorio): ResultadoAmbiente {
  const leituras = new Map<string, OcorrenciaEnv[]>();
  const diretos = new Map<string, number[]>();
  const calculadas = new Map<string, number[]>();
  const modulos = new Set<string>();
  const registroLe: string[] = [];
  const todos = [...RAIZES_AMBIENTE.flatMap((r) => repo.listar(r)), ...ARQUIVOS_DA_RAIZ.filter((a) => repo.existe(a))];
  for (const c of todos) {
    const m = moduloDeLib(c);
    if (m) modulos.add(m);
  }
  const produto = todos.filter((c) => ehCodigo(c) && !ehTeste(c)).sort(porCodigo);
  for (const caminho of produto) {
    const codigo = repo.ler(caminho);
    if (codigo === null) continue;
    const lido = lerAmbiente(caminho, codigo);
    if (caminho === ARQUIVO_REGISTRO) {
      registroLe.push(...lido.diretas.map((l) => `${caminho}:${l}`), ...lido.leituras.map((l) => `${caminho}:${l.linha} (${l.nome})`));
      continue;
    }
    for (const l of lido.leituras) {
      if (!leituras.has(l.nome)) leituras.set(l.nome, []);
      leituras.get(l.nome)!.push({ arquivo: caminho, linha: l.linha, forma: l.forma });
    }
    if (lido.diretas.length) diretos.set(caminho, lido.diretas);
    if (lido.calculadas.length) calculadas.set(caminho, lido.calculadas);
  }
  const ordenar = <T>(m: Map<string, T>) => new Map([...m].sort(([a], [b]) => porCodigo(a, b)));
  return { leituras: ordenar(leituras), diretos, calculadas, modulos: [...modulos].sort(porCodigo), registroLe, arquivosLidos: produto.length };
}

// ---------------------------------------------------------------------------------------------------------------------
// Linha de base e comparação
// ---------------------------------------------------------------------------------------------------------------------

export const ARQUIVO_LINHA_DE_BASE_FLAGS = "lib/arquitetura/flags-linha-de-base.json";

export type LinhaDeBaseFlags = {
  leiaMe: string;
  /** Variáveis lidas que não são flag (as flags ficam em lib/config/flags.ts). Sem contagem de leituras. */
  variaveis: string[];
  /** Arquivos que citam `process.env` hoje. */
  arquivosDiretos: string[];
  /** Arquivos com leitura de nome calculado hoje. */
  leiturasCalculadas: string[];
  /** Flags do registro ainda lidas direto do ambiente (fora do leitor único de lib/config/ler.ts). Só diminui. */
  flagsLidasDireto: string[];
};

/** Ocorrências de leitura direta (qualquer forma fora do leitor único). */
const diretasDe = (o: readonly OcorrenciaEnv[]) => o.filter((x) => x.forma !== "leitor-unico");

/** Mensagem da regra 8 (flag do registro lida direto fora de "flagsLidasDireto"); a mesma no teste e no gerador. */
function mensagemLidaDireto(nome: string, diretas: readonly OcorrenciaEnv[], ficha: Flag): string {
  const leitor = ficha.leitura?.forma === "modo" ? "modoDaFlag" : "flagLigada";
  return `${ondeEnv(diretas)} lê a flag ${nome} direto do ambiente. Flag do registro é lida pelo leitor único: ` +
    `use ${leitor}("${nome}", env) de lib/config/ler.ts no módulo dono (a interpretação vem do campo leitura da ficha em ${ARQUIVO_REGISTRO}). ` +
    `Flag nova já nasce no leitor único; "flagsLidasDireto" de ${ARQUIVO_LINHA_DE_BASE_FLAGS} só diminui.`;
}

/**
 * Linha de base que corresponde ao repositório analisado (para o gerador; o teste nunca grava). Com `anterior`, a
 * lista "flagsLidasDireto" dela é o teto: regenerar só tira nomes. Flag do registro lida direto que não está na lista
 * anterior (migrada que voltou a ser lida direto, ou flag nova) faz o gerador falhar com a mensagem da regra 8, sem
 * gravar. Sem `anterior` (ou sem o campo nela) não há teto: só para criar a lista a primeira vez.
 */
export function linhaDeBaseFlagsDe(r: ResultadoAmbiente, registro: readonly Flag[], anterior?: Pick<LinhaDeBaseFlags, "flagsLidasDireto"> | null): LinhaDeBaseFlags {
  const flags = new Set(registro.map((f) => f.nome));
  const lidasDireto = [...r.leituras].filter(([n, o]) => flags.has(n) && diretasDe(o).length).map(([n]) => n).sort(porCodigo);
  if (anterior?.flagsLidasDireto) {
    const teto = new Set(anterior.flagsLidasDireto);
    const fichas = new Map(registro.map((f) => [f.nome, f]));
    const novas = lidasDireto.filter((n) => !teto.has(n)).map((n) => mensagemLidaDireto(n, diretasDe(r.leituras.get(n)!), fichas.get(n)!));
    if (novas.length) throw new Error(`Linha de base NÃO gravada: "flagsLidasDireto" só diminui (regra 8).\n- ${novas.join("\n- ")}`);
  }
  return {
    leiaMe:
      "Catraca de variáveis de ambiente (lib/arquitetura/flags.test.ts). Só diminui: entrada nova aqui é decisão que o revisor vê no diff. " +
      "Flags (liga/desliga/modo) não entram em variaveis: têm ficha em lib/config/flags.ts; flagsLidasDireto = flags ainda lidas sem o leitor único (lib/config/ler.ts). " +
      "Gerar: node --experimental-strip-types lib/arquitetura/flags-gerar.ts --gravar",
    variaveis: [...r.leituras.keys()].filter((n) => !flags.has(n)).sort(porCodigo),
    arquivosDiretos: [...r.diretos.keys()].sort(porCodigo),
    leiturasCalculadas: [...r.calculadas.keys()].sort(porCodigo),
    flagsLidasDireto: lidasDireto,
  };
}

/** JSON estável: uma entrada por linha, LF, newline final. */
export const serializarLinhaDeBaseFlags = (b: LinhaDeBaseFlags) => `${JSON.stringify(b, null, 2)}\n`;

export type ComparacaoFlags = {
  /** Regra 1: nome lido fora da linha de base e do registro. */
  novas: string[];
  /** Regra 1: nome da linha de base que ninguém lê. */
  sumidas: string[];
  /** Regra 2: nome com sufixo de flag sem ficha. */
  semFicha: string[];
  /** Regra 3: registro (morta, repetida, data, dono, tipo, campos). */
  registro: string[];
  /** Regra 5. */
  diretosNovos: string[];
  diretosSumidos: string[];
  /** Regra 6. */
  calculadasNovas: string[];
  calculadasSumidas: string[];
  /** Regra 8 (leitor único): flag do registro lida direto fora da lista congelada; entrada da lista que já não é lida direto. */
  lidasDiretoNovas: string[];
  lidasDiretoSumidas: string[];
  coerencia: string[];
  /** Regra 4: revisão vencida (não reprova). */
  avisos: string[];
};

export const TIPOS_DE_FLAG: readonly TipoFlag[] = ["trava-de-seguranca", "liberacao-gradual", "permanente", "desenvolvimento", "a-remover"];
/** Tipos que precisam de revisão em até 90 dias. */
export const TIPOS_COM_PRAZO: readonly TipoFlag[] = ["liberacao-gradual", "a-remover"];
export const PRAZO_MAXIMO_DIAS = 90;

const DIA_MS = 86_400_000;
/** Data ISO `AAAA-MM-DD` real (sem 2026-02-30), em ms UTC; null se inválida. */
export function dataIso(texto: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === texto ? ms : null;
}

const ondeEnv = (o: readonly OcorrenciaEnv[]) => `${o[0].arquivo}:${o[0].linha}${o.length > 1 ? ` (e mais ${o.length - 1} leitura(s))` : ""}`;

/**
 * Compara a análise com a linha de base e o registro. Cada lista vazia (fora `avisos`) = regra cumprida.
 * `hoje` = data ISO usada para revisão vencida e prazo de 90 dias.
 */
export function compararFlags(r: ResultadoAmbiente, base: LinhaDeBaseFlags, registro: readonly Flag[], hoje: string): ComparacaoFlags {
  const B = ARQUIVO_LINHA_DE_BASE_FLAGS;
  const R = ARQUIVO_REGISTRO;
  const c: ComparacaoFlags = { novas: [], sumidas: [], semFicha: [], registro: [], diretosNovos: [], diretosSumidos: [], calculadasNovas: [], calculadasSumidas: [], lidasDiretoNovas: [], lidasDiretoSumidas: [], coerencia: [], avisos: [] };
  const flags = new Map(registro.map((f) => [f.nome, f]));
  const variaveis = new Set(base.variaveis);
  const registrado = (n: string) => flags.has(n) || variaveis.has(n);

  // Regras 1 e 2.
  for (const [nome, ocorrencias] of r.leituras) {
    if (SUFIXO_DE_FLAG.test(nome) && !flags.has(nome)) {
      c.semFicha.push(`${ondeEnv(ocorrencias)} lê ${nome}, que pelo sufixo é flag (liga/desliga/modo) e não tem ficha em ${R}. ` +
        `Acrescente uma entrada com nome, tipo, dono, convencao e revisarEm${variaveis.has(nome) ? ` e tire "${nome}" de "variaveis" de ${B}` : ""}. ` +
        `Se não for flag, troque o nome para não terminar no sufixo de flag.`);
      continue;
    }
    if (registrado(nome)) continue;
    c.novas.push(`${ondeEnv(ocorrencias)} lê a variável de ambiente nova ${nome}, fora do inventário. Resolva de um destes jeitos: ` +
      `(1) use uma variável que já existe; (2) se ela liga, desliga ou escolhe modo, é flag: dê a ela uma ficha em ${R}; ` +
      `(3) se é segredo, URL, identificador ou ajuste numérico, acrescente "${nome}" em "variaveis" de ${B} — a mudança aparece no diff para o revisor.`);
  }
  for (const nome of base.variaveis) {
    if (!r.leituras.has(nome)) c.sumidas.push(`"${nome}" está em "variaveis" de ${B}, mas nenhum código lê mais essa variável. Remova a linha (a linha de base só diminui).`);
    if (flags.has(nome)) c.coerencia.push(`"${nome}" está em "variaveis" de ${B} e também no registro ${R}. Flag fica só no registro: tire-a de "variaveis".`);
  }

  // Regra 3.
  const vistos = new Set<string>();
  const hojeMs = dataIso(hoje);
  for (const f of registro) {
    const id = `${R}: "${f.nome}"`;
    if (vistos.has(f.nome)) c.registro.push(`${id} aparece mais de uma vez. Deixe uma entrada só.`);
    vistos.add(f.nome);
    if (!MAIUSCULO.test(f.nome)) c.registro.push(`${id}: nome de variável precisa ser em maiúsculas com _ (ex.: X_ENABLED).`);
    if (!TIPOS_DE_FLAG.includes(f.tipo)) c.registro.push(`${id}: tipo "${f.tipo}" inválido; use um de ${TIPOS_DE_FLAG.join(", ")}.`);
    if (!f.leitura?.forma) c.registro.push(`${id}: falta "leitura" (liga, invertida, modo ou propria) descrevendo como o código de hoje interpreta o valor.`);
    if (!f.convencao?.trim()) c.registro.push(`${id}: "convencao" vazia; diga como o valor é interpretado hoje e o padrão quando ausente.`);
    const ocorrencias = r.leituras.get(f.nome);
    if (!ocorrencias) c.registro.push(`${id} não é lida por nenhum código (entrada morta). Remova a entrada do registro (ou, se o leitor foi removido por engano, restaure-o).`);
    if (!r.modulos.includes(f.dono)) c.registro.push(`${id}: dono "${f.dono}" não é módulo existente de lib/ (pasta de primeiro nível com código). Use o módulo que lê a flag.`);
    else if (ocorrencias) {
      const leitores = [...new Set(ocorrencias.map((o) => moduloDeLib(o.arquivo)).filter((m): m is string => m !== null))].sort(porCodigo);
      if (leitores.length && !leitores.includes(f.dono)) c.registro.push(`${id}: dono "${f.dono}" não lê a flag; quem lê em lib/ é ${leitores.join(", ")}. Use um deles.`);
    }
    const revisar = dataIso(f.revisarEm);
    if (revisar === null) c.registro.push(`${id}: revisarEm "${f.revisarEm}" não é data ISO válida (AAAA-MM-DD).`);
    else if (hojeMs !== null) {
      if (revisar < hojeMs) c.avisos.push(`${id} (${f.tipo}): revisão vencida em ${f.revisarEm}. Reveja a flag (remover, promover a permanente ou nova data) e atualize a ficha.`);
      else if (TIPOS_COM_PRAZO.includes(f.tipo) && revisar - hojeMs > PRAZO_MAXIMO_DIAS * DIA_MS) {
        c.registro.push(`${id} (${f.tipo}): revisarEm ${f.revisarEm} passa de ${PRAZO_MAXIMO_DIAS} dias a partir de hoje (${hoje}). Flag ${f.tipo} é revista em até ${PRAZO_MAXIMO_DIAS} dias; aproxime a data.`);
      }
    }
  }

  // Regra 5.
  const baseDiretos = new Set(base.arquivosDiretos);
  for (const [arquivo, linhas] of r.diretos) {
    if (baseDiretos.has(arquivo)) continue;
    if (!arquivo.startsWith("lib/")) {
      c.diretosNovos.push(`${arquivo}:${linhas[0]} lê process.env direto. Fora de lib/ o ambiente é lido por um serviço de lib/<módulo> (que também diz o padrão e a convenção do valor); ` +
        `chame esse serviço daqui. Só por decisão explícita, acrescente "${arquivo}" em "arquivosDiretos" de ${B}.`);
      continue;
    }
    const naoRegistrados = [...r.leituras].filter(([n, o]) => !registrado(n) && o.some((x) => x.arquivo === arquivo)).map(([n]) => n);
    if (naoRegistrados.length) {
      c.diretosNovos.push(`${arquivo}:${linhas[0]} é arquivo novo de lib/ lendo process.env e lê nome(s) sem registro: ${naoRegistrados.join(", ")}. ` +
        `Arquivo novo em lib/ só pode ler variável já registrada: registre-a primeiro (ficha em ${R} ou "variaveis" de ${B}) ou leia pelo serviço que já a lê.`);
    }
  }
  for (const arquivo of base.arquivosDiretos) {
    if (!r.diretos.has(arquivo)) c.diretosSumidos.push(`"${arquivo}" está em "arquivosDiretos" de ${B}, mas não cita mais process.env (ou não existe). Remova a linha (a lista só diminui).`);
  }

  // Regra 6.
  const baseCalc = new Set(base.leiturasCalculadas);
  for (const [arquivo, linhas] of r.calculadas) {
    if (baseCalc.has(arquivo)) continue;
    c.calculadasNovas.push(`${arquivo}:${linhas[0]} lê o ambiente com nome calculado (ex.: process.env[nome]); a catraca não sabe qual variável é. ` +
      `Leia cada variável pelo nome literal (process.env.NOME). Só por decisão explícita, acrescente "${arquivo}" em "leiturasCalculadas" de ${B}.`);
  }
  for (const arquivo of base.leiturasCalculadas) {
    if (!r.calculadas.has(arquivo)) c.calculadasSumidas.push(`"${arquivo}" está em "leiturasCalculadas" de ${B}, mas não tem mais leitura de nome calculado (ou não existe). Remova a linha (a lista só diminui).`);
  }

  // Regra 8: leitor único.
  const baseLidas = new Set(base.flagsLidasDireto ?? []);
  for (const [nome, ocorrencias] of r.leituras) {
    const diretas = diretasDe(ocorrencias);
    if (!flags.has(nome) || !diretas.length || baseLidas.has(nome)) continue;
    c.lidasDiretoNovas.push(mensagemLidaDireto(nome, diretas, flags.get(nome)!));
  }
  for (const nome of base.flagsLidasDireto ?? []) {
    const o = r.leituras.get(nome);
    if (!flags.has(nome)) c.lidasDiretoSumidas.push(`"${nome}" está em "flagsLidasDireto" de ${B}, mas não tem ficha em ${R}. Remova a linha.`);
    else if (!o || !diretasDe(o).length) c.lidasDiretoSumidas.push(`"${nome}" está em "flagsLidasDireto" de ${B}, mas já não é lida direto (só pelo leitor único). Remova a linha (a lista só diminui).`);
  }

  if (r.registroLe.length) c.coerencia.push(`${R} precisa ser só dados e tipos, sem ler o ambiente: ${r.registroLe.join(", ")}.`);
  const ordenada = (nome: string, lista: string[]) => {
    const sorted = [...lista].sort(porCodigo);
    if (lista.some((x, i) => x !== sorted[i]) || new Set(lista).size !== lista.length) c.coerencia.push(`"${nome}" de ${B} precisa estar ordenada (por código) e sem repetição; rode o gerador.`);
  };
  ordenada("variaveis", base.variaveis);
  ordenada("arquivosDiretos", base.arquivosDiretos);
  ordenada("leiturasCalculadas", base.leiturasCalculadas);
  ordenada("flagsLidasDireto", base.flagsLidasDireto ?? []);
  return c;
}
