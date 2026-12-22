import ts from "typescript";

/**
 * Analisador estático das guardas das rotas (`app/**\/route.ts`), por AST do TypeScript. Sem tipo-checagem: só sintaxe.
 *
 * Conceitos:
 * - "ref" é `módulo#nome`, com o módulo como caminho do repositório sem extensão (`lib/http/admin-crm-api`,
 *   `lib/x/index` quando o arquivo é o index) ou nome de pacote (`node:crypto`). `@/x` e caminhos relativos são
 *   resolvidos contra o arquivo que importa, até o ARQUIVO real: `./x` vira `x` ou `x/index` conforme o que existe, e
 *   os dois existindo é problema (ambíguo).
 * - Cada identificador é resolvido pelo escopo léxico em que aparece (parâmetros, blocos, funções, catch, for), e a
 *   identidade de um nome local é o nó da declaração: parâmetro homônimo num callback não apaga a chamada de fora.
 * - A análise junta as CHAMADAS de código alcançável a partir do binding: o corpo dele; funções internas só quando
 *   chamadas, passadas como argumento, devolvidas ou postas num objeto devolvido/passado; funções e constantes de nível
 *   superior do mesmo arquivo nas mesmas condições (ou como apelido: `export const GET = atender`). Instruções depois
 *   de `return`/`throw` incondicional no mesmo bloco e o ramo morto de `if (true|false)` ficam de fora. Tipos
 *   (anotações, `typeof` de tipo, lado de tipo de `as`/`satisfies`, genéricos) nunca contam.
 * - Reexport (`export { GET } from "./x"`, `export { a as GET }` de um import) é seguido até o arquivo de origem.
 *
 * Limites (documentados no cabeçalho do teste): a análise prova que a CHAMADA existe em código alcançável pela sintaxe,
 * não que roda em todos os caminhos (condição não literal), nem que o resultado é respeitado.
 */

export const METODOS_HTTP = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type MetodoHttp = (typeof METODOS_HTTP)[number];

/** Argumento de uma chamada. */
export type Argumento = {
  /** ref do import (ou função de nível superior) passado por nome: ex. a guarda passada a `rotaMarketing`. */
  ref: string | null;
  /** declaração do nome local passado (parâmetro, variável), por identidade. */
  local: ts.Identifier | null;
  /**
   * ref da função cuja CHAMADA é o próprio argumento (`atender(x, fabrica(request))`), ou a de `const d = fabrica(request)`
   * quando `d` é passado inteiro e, fora isso, só lido por propriedade (sem atribuição, cópia, espalhamento ou outro uso).
   */
  fabrica: string | null;
};
export type Chamada = { ref: string; argumentos: Argumento[] };
/** Chamada de método `receptor.propriedade()`, com a declaração do receptor quando ele é nome local. */
export type ChamadaDeMetodo = { receptor: ts.Identifier | null; propriedade: string };

export type Analise = {
  /** Chamadas a identificadores importados (diretas ou via namespace `ns.f()`) e a funções de nível superior. */
  chamadas: Chamada[];
  /** Declarações locais chamadas (ex.: o parâmetro `guarda(request)`), por identidade. */
  chamadasLocais: Set<ts.Identifier>;
  /** Chamadas de método (`deps.autenticar()`), com o receptor. */
  metodosChamados: ChamadaDeMetodo[];
  /** Parâmetros do binding analisado, quando ele é uma função (null para parâmetro desestruturado). */
  parametros: (ts.Identifier | null)[];
  /** Problemas que impedem a análise (reexport não resolvido, binding inexistente, import ambíguo...). */
  problemas: string[];
};

/** Lê o fonte de um módulo do repositório pela chave EXATA sem extensão (sem cair para `/index`); null quando não existe. */
export type LeitorFonte = (chave: string) => string | null;

/** Normaliza um caminho POSIX (resolve `.` e `..`). */
function normalizar(caminho: string): string {
  const partes: string[] = [];
  for (const parte of caminho.split("/")) {
    if (parte === "" || parte === ".") continue;
    if (parte === "..") partes.pop();
    else partes.push(parte);
  }
  return partes.join("/");
}

const EXTENSAO = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** Caminho do especificador (repositório sem extensão, sem resolver `/index`), ou o próprio nome do pacote. */
export function chaveDoModulo(especificador: string, chaveImportador: string): string {
  let caminho: string;
  if (especificador.startsWith("@/")) caminho = especificador.slice(2);
  else if (especificador.startsWith(".")) {
    const pasta = chaveImportador.includes("/") ? chaveImportador.slice(0, chaveImportador.lastIndexOf("/")) : "";
    caminho = `${pasta}/${especificador}`;
  } else return especificador;
  return normalizar(caminho).replace(EXTENSAO, "");
}

/**
 * Resolve o especificador para o arquivo real: `x` quando só `x.<ext>` existe, `x/index` quando só a pasta com index
 * existe; os dois existindo é problema (o Node/bundler escolhe um, e a guarda pode estar no outro).
 */
export function resolverModulo(especificador: string, chaveImportador: string, ler?: LeitorFonte): { chave: string; problema: string | null } {
  const chave = chaveDoModulo(especificador, chaveImportador);
  const doRepositorio = especificador.startsWith("@/") || especificador.startsWith(".");
  if (!doRepositorio || !ler || EXTENSAO.test(especificador) || chave === "index" || chave.endsWith("/index")) return { chave, problema: null };
  const arquivo = ler(chave) !== null;
  const indice = ler(`${chave}/index`) !== null;
  if (arquivo && indice) {
    return { chave, problema: `${chaveImportador}: "${especificador}" é ambíguo (existem ${chave} e ${chave}/index); importe pelo caminho do arquivo ou remova um dos dois` };
  }
  return { chave: indice && !arquivo ? `${chave}/index` : chave, problema: null };
}

type Arquivo = {
  chave: string;
  fonte: ts.SourceFile;
  /** nome local → ref do import (`modulo#nome`, `modulo#default` ou `modulo#*` para namespace). */
  imports: Map<string, string>;
  /** declarações de nível superior (funções, variáveis e classes), exportadas ou não. */
  locais: Map<string, ts.Node>;
  exportadas: Map<string, { tipo: "local"; nome: string } | { tipo: "reexport"; modulo: string; nome: string }>;
  exportaTudo: string[];
  /** Exports que o analisador não sabe ler (desestruturação, classe, `export =`), com o nome exportado ou "=". */
  opacos: string[];
  /** Imports/reexports ambíguos (`x` e `x/index`). */
  problemas: string[];
};

/** Identificadores ligados por um padrão de desestruturação (objeto ou array, com renomeação e aninhamento). */
function idsDoPadrao(nome: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(nome)) return [nome];
  return nome.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : idsDoPadrao(el.name)));
}

const temExport = (no: ts.Node) => ts.canHaveModifiers(no) && (ts.getModifiers(no) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

export function lerArquivo(chave: string, codigo: string, ler?: LeitorFonte): Arquivo {
  const fonte = ts.createSourceFile(`${chave}.ts`, codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const arquivo: Arquivo = { chave, fonte, imports: new Map(), locais: new Map(), exportadas: new Map(), exportaTudo: [], opacos: [], problemas: [] };
  const resolver = (especificador: string) => {
    const { chave: modulo, problema } = resolverModulo(especificador, chave, ler);
    if (problema) arquivo.problemas.push(problema);
    return modulo;
  };
  for (const st of fonte.statements) {
    if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly && ts.isStringLiteral(st.moduleSpecifier)) {
      const modulo = resolver(st.moduleSpecifier.text);
      if (st.importClause.name) arquivo.imports.set(st.importClause.name.text, `${modulo}#default`);
      const ligacoes = st.importClause.namedBindings;
      if (ligacoes && ts.isNamespaceImport(ligacoes)) arquivo.imports.set(ligacoes.name.text, `${modulo}#*`);
      if (ligacoes && ts.isNamedImports(ligacoes)) {
        for (const e of ligacoes.elements) if (!e.isTypeOnly) arquivo.imports.set(e.name.text, `${modulo}#${(e.propertyName ?? e.name).text}`);
      }
    } else if (ts.isFunctionDeclaration(st) && st.name) {
      arquivo.locais.set(st.name.text, st);
      if (temExport(st)) arquivo.exportadas.set(st.name.text, { tipo: "local", nome: st.name.text });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) {
          // `export const { GET } = h` / `export const [GET] = l`: o nome existe para o Next, mas não há corpo a analisar.
          if (temExport(st)) arquivo.opacos.push(...idsDoPadrao(d.name).map((i) => i.text));
          continue;
        }
        arquivo.locais.set(d.name.text, d);
        if (temExport(st)) arquivo.exportadas.set(d.name.text, { tipo: "local", nome: d.name.text });
      }
    } else if (ts.isClassDeclaration(st) && st.name) {
      arquivo.locais.set(st.name.text, st);
      if (temExport(st)) arquivo.opacos.push(st.name.text);
    } else if (ts.isExportAssignment(st) && st.isExportEquals) {
      arquivo.opacos.push("=");
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      const modulo = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? resolver(st.moduleSpecifier.text) : null;
      if (!st.exportClause) {
        arquivo.exportaTudo.push(modulo ?? "?");
        continue;
      }
      if (!ts.isNamedExports(st.exportClause)) continue;
      for (const e of st.exportClause.elements) {
        if (e.isTypeOnly) continue;
        const origem = (e.propertyName ?? e.name).text;
        arquivo.exportadas.set(e.name.text, modulo ? { tipo: "reexport", modulo, nome: origem } : { tipo: "local", nome: origem });
      }
    }
  }
  return arquivo;
}

// ---------------------------------------------------------------------------------------------------------------------
// Escopo léxico
// ---------------------------------------------------------------------------------------------------------------------

type FuncaoLike =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration;

const ehFuncao = (no: ts.Node): no is FuncaoLike =>
  ts.isFunctionDeclaration(no) || ts.isFunctionExpression(no) || ts.isArrowFunction(no) || ts.isMethodDeclaration(no) ||
  ts.isConstructorDeclaration(no) || ts.isGetAccessorDeclaration(no) || ts.isSetAccessorDeclaration(no);

function declaradosNoBloco(instrucoes: readonly ts.Statement[]): ts.Identifier[] {
  const ids: ts.Identifier[] = [];
  for (const st of instrucoes) {
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) ids.push(...idsDoPadrao(d.name));
    else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) ids.push(st.name);
  }
  return ids;
}

/** `var` içados no corpo de uma função (fora de funções e classes internas). */
function varsDaFuncao(corpo: ts.Block): ts.Identifier[] {
  const ids: ts.Identifier[] = [];
  const visitar = (no: ts.Node) => {
    if (ehFuncao(no) || ts.isClassLike(no)) return;
    if (ts.isVariableDeclarationList(no) && !(no.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const))) {
      for (const d of no.declarations) ids.push(...idsDoPadrao(d.name));
    }
    ts.forEachChild(no, visitar);
  };
  ts.forEachChild(corpo, visitar);
  return ids;
}

const declaracoesPorEscopo = new WeakMap<ts.Node, ts.Identifier[]>();

/** Nomes que o nó introduz como escopo (vazio quando o nó não é escopo). */
function declaradosNoEscopo(escopo: ts.Node): ts.Identifier[] {
  const cache = declaracoesPorEscopo.get(escopo);
  if (cache) return cache;
  let ids: ts.Identifier[] = [];
  if (ehFuncao(escopo)) {
    ids = escopo.parameters.flatMap((p) => idsDoPadrao(p.name));
    if (ts.isFunctionExpression(escopo) && escopo.name) ids.push(escopo.name);
    if (escopo.body && ts.isBlock(escopo.body)) ids.push(...varsDaFuncao(escopo.body));
  } else if (ts.isBlock(escopo) || ts.isModuleBlock(escopo)) ids = declaradosNoBloco(escopo.statements);
  else if (ts.isCaseBlock(escopo)) ids = escopo.clauses.flatMap((c) => declaradosNoBloco(c.statements));
  else if ((ts.isForStatement(escopo) || ts.isForInStatement(escopo) || ts.isForOfStatement(escopo)) && escopo.initializer && ts.isVariableDeclarationList(escopo.initializer)) {
    ids = escopo.initializer.declarations.flatMap((d) => idsDoPadrao(d.name));
  } else if (ts.isCatchClause(escopo) && escopo.variableDeclaration) ids = idsDoPadrao(escopo.variableDeclaration.name);
  else if (ts.isClassExpression(escopo) && escopo.name) ids = [escopo.name];
  declaracoesPorEscopo.set(escopo, ids);
  return ids;
}

type Resolucao = { tipo: "import"; ref: string } | { tipo: "topo"; nome: string } | { tipo: "local"; decl: ts.Identifier } | null;

/** Resolve um identificador (em posição de valor) pelo escopo léxico: declaração local, nível superior ou import. */
function resolver(arquivo: Arquivo, id: ts.Identifier): Resolucao {
  for (let no: ts.Node | undefined = id.parent; no && !ts.isSourceFile(no); no = no.parent) {
    const achado = declaradosNoEscopo(no).find((d) => d.text === id.text);
    if (achado) return { tipo: "local", decl: achado };
  }
  if (arquivo.locais.has(id.text)) return { tipo: "topo", nome: id.text };
  const ref = arquivo.imports.get(id.text);
  return ref ? { tipo: "import", ref } : null;
}

const ehEmbrulho = (no: ts.Node): no is ts.ParenthesizedExpression | ts.AsExpression | ts.SatisfiesExpression | ts.NonNullExpression | ts.TypeAssertion =>
  ts.isParenthesizedExpression(no) || ts.isAsExpression(no) || ts.isSatisfiesExpression(no) || ts.isNonNullExpression(no) || ts.isTypeAssertionExpression(no);

/** Sobe pelos embrulhos sem efeito em tempo de execução (parênteses, `as`, `satisfies`, `!`). */
function contexto(no: ts.Node): ts.Node {
  let e = no;
  while (e.parent && ehEmbrulho(e.parent)) e = e.parent;
  return e;
}

function desembrulhar(e: ts.Expression): ts.Expression {
  while (ehEmbrulho(e)) e = e.expression;
  return e;
}

/** Posição em que um valor (função ou objeto) é usado pelo código: argumento, devolvido, ou valor de objeto vivo. */
function posicaoViva(e: ts.Node): boolean {
  const p = e.parent;
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && (p.arguments ?? []).some((a) => a === e)) return true;
  if (ts.isReturnStatement(p)) return true;
  if (ts.isArrowFunction(p) && p.body === e) return true;
  if (ts.isPropertyAssignment(p) && p.initializer === e) return objetoVivo(p.parent);
  return false;
}

/** Objeto literal passado como argumento, devolvido, ou aninhado/espalhado em outro objeto vivo. */
function objetoVivo(obj: ts.Node): boolean {
  if (!ts.isObjectLiteralExpression(obj)) return false;
  const e = contexto(obj);
  if (ts.isSpreadAssignment(e.parent)) return objetoVivo(e.parent.parent);
  return posicaoViva(e);
}

/** Função interna que conta: chamada na hora (IIFE), passada como argumento, devolvida ou em objeto vivo. */
function funcaoAtiva(f: FuncaoLike): boolean {
  if ((ts.isMethodDeclaration(f) || ts.isGetAccessorDeclaration(f) || ts.isSetAccessorDeclaration(f)) && ts.isObjectLiteralExpression(f.parent)) return objetoVivo(f.parent);
  const e = contexto(f);
  if (ts.isCallExpression(e.parent) && e.parent.expression === e) return true;
  return posicaoViva(e);
}

/** Uso de um nome que ativa a função a que ele se refere: chamado, passado, devolvido ou posto em objeto vivo. */
function usoAtivador(id: ts.Identifier): boolean {
  if (ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id) return objetoVivo(id.parent.parent);
  const e = contexto(id);
  if (ts.isCallExpression(e.parent) && e.parent.expression === e) return true;
  return posicaoViva(e);
}

function funcaoDaDeclaracao(decl: ts.Identifier): FuncaoLike | null {
  const p = decl.parent;
  if (ts.isFunctionDeclaration(p) && p.name === decl) return p;
  if (ts.isVariableDeclaration(p) && p.name === decl && p.initializer) {
    const i = desembrulhar(p.initializer);
    if (ehFuncao(i)) return i;
  }
  return null;
}

function literalBooleano(expr: ts.Expression): boolean | null {
  const e = desembrulhar(expr);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

const ehNomeDePropriedade = (id: ts.Identifier) => {
  const p = id.parent;
  return ((ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) ||
    ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && p.name === id) || (ts.isBindingElement(p) && p.propertyName === id);
};

/** Todas as referências (em posição de valor) a uma declaração local, dentro do escopo em que ela é declarada. */
function referenciasDe(arquivo: Arquivo, decl: ts.Identifier): ts.Identifier[] {
  let escopo: ts.Node | undefined = decl.parent;
  while (escopo && !ts.isSourceFile(escopo) && !declaradosNoEscopo(escopo).includes(decl)) escopo = escopo.parent;
  const refs: ts.Identifier[] = [];
  const visitar = (no: ts.Node) => {
    if (ts.isTypeNode(no)) return;
    if (ts.isIdentifier(no) && no !== decl && no.text === decl.text && !ehNomeDePropriedade(no)) {
      const r = resolver(arquivo, no);
      if (r?.tipo === "local" && r.decl === decl) refs.push(no);
    }
    ts.forEachChild(no, visitar);
  };
  if (escopo) visitar(escopo);
  return refs;
}

/** `id.x` / `id[x]` lido, sem atribuir, incrementar nem apagar a propriedade. */
function leituraDePropriedade(id: ts.Identifier): boolean {
  const e = contexto(id);
  const p = e.parent;
  if (!(ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) || p.expression !== e) return false;
  const acesso = contexto(p);
  const q = acesso.parent;
  if (ts.isBinaryExpression(q) && q.left === acesso && q.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && q.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false;
  if ((ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) && (q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken)) return false;
  if (ts.isDeleteExpression(q)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Coleta das chamadas
// ---------------------------------------------------------------------------------------------------------------------

/** Junta as chamadas de um binding de nível superior, seguindo o que é alcançável a partir dele no mesmo arquivo. */
function coletar(arquivo: Arquivo, nomeRaiz: string, analise: Analise) {
  const topoVistos = new Set<string>();
  const funcoesVistas = new Set<ts.Node>();

  const refDoChamado = (expr: ts.Expression): string | null => {
    const e = desembrulhar(expr);
    if (ts.isIdentifier(e)) {
      const r = resolver(arquivo, e);
      if (r?.tipo === "import" && !r.ref.endsWith("#*")) return r.ref;
      if (r?.tipo === "topo") return `${arquivo.chave}#${r.nome}`;
      return null;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const alvo = desembrulhar(e.expression);
      if (!ts.isIdentifier(alvo)) return null;
      const r = resolver(arquivo, alvo);
      if (r?.tipo === "import" && r.ref.endsWith("#*")) return `${r.ref.slice(0, -2)}#${e.name.text}`;
    }
    return null;
  };

  /** `const d = fabrica(...)` passado inteiro em `uso`, e no resto só lido por propriedade. */
  const fabricaDoApelido = (decl: ts.Identifier, uso: ts.Identifier): string | null => {
    const d = decl.parent;
    if (!ts.isVariableDeclaration(d) || d.name !== decl || !d.initializer) return null;
    if (!ts.isVariableDeclarationList(d.parent) || !(d.parent.flags & ts.NodeFlags.Const)) return null;
    const inicial = desembrulhar(d.initializer);
    if (!ts.isCallExpression(inicial)) return null;
    if (referenciasDe(arquivo, decl).some((r) => r !== uso && !leituraDePropriedade(r))) return null;
    return refDoChamado(inicial.expression);
  };

  const argumento = (a: ts.Expression): Argumento => {
    const e = desembrulhar(a);
    const r = ts.isIdentifier(e) ? resolver(arquivo, e) : null;
    const local = r?.tipo === "local" ? r.decl : null;
    let fabrica: string | null = null;
    if (ts.isCallExpression(e)) fabrica = refDoChamado(e.expression);
    else if (local && ts.isIdentifier(e)) fabrica = fabricaDoApelido(local, e);
    return { ref: refDoChamado(e), local, fabrica };
  };

  const registrarChamada = (c: ts.CallExpression) => {
    const chamado = desembrulhar(c.expression);
    let ref: string | null = null;
    if (ts.isIdentifier(chamado)) {
      const r = resolver(arquivo, chamado);
      if (r?.tipo === "local") analise.chamadasLocais.add(r.decl);
      else ref = refDoChamado(chamado);
    } else if (ts.isPropertyAccessExpression(chamado)) {
      ref = refDoChamado(chamado);
      const alvo = desembrulhar(chamado.expression);
      const r = ts.isIdentifier(alvo) ? resolver(arquivo, alvo) : null;
      analise.metodosChamados.push({ receptor: r?.tipo === "local" ? r.decl : null, propriedade: chamado.name.text });
    }
    if (ref) analise.chamadas.push({ ref, argumentos: c.arguments.map(argumento) });
  };

  const visitarFuncao = (f: FuncaoLike) => {
    if (funcoesVistas.has(f)) return;
    funcoesVistas.add(f);
    if (f.body) visitar(f.body);
  };

  const ativarTopo = (nome: string) => {
    if (topoVistos.has(nome)) return;
    topoVistos.add(nome);
    const no = arquivo.locais.get(nome);
    if (!no) {
      analise.problemas.push(`${arquivo.chave}: binding "${nome}" não encontrado`);
      return;
    }
    if (ts.isFunctionDeclaration(no)) visitarFuncao(no);
    else if (ts.isVariableDeclaration(no) && no.initializer) {
      const inicial = desembrulhar(no.initializer);
      if (ehFuncao(inicial)) visitarFuncao(inicial);
      else {
        // `export const GET = atender` (apelido) ou `export const POST = invólucro(...)`.
        if (ts.isIdentifier(inicial)) ativar(inicial);
        visitar(no.initializer);
      }
    }
    // Classe: opaca (o inventário já reclama de handler exportado como classe).
  };

  const ativar = (id: ts.Identifier) => {
    const r = resolver(arquivo, id);
    if (r?.tipo === "topo") ativarTopo(r.nome);
    else if (r?.tipo === "local") {
      const f = funcaoDaDeclaracao(r.decl);
      if (f) visitarFuncao(f);
    }
  };

  const visitarInstrucoes = (instrucoes: readonly ts.Statement[]) => {
    for (const st of instrucoes) {
      visitar(st);
      // Código depois de return/throw incondicional no mesmo bloco não roda (declarações de função içadas só contam
      // quando chamadas, pela resolução de escopo).
      if (ts.isReturnStatement(st) || ts.isThrowStatement(st)) break;
    }
  };

  const visitar = (no: ts.Node): void => {
    if (ts.isTypeNode(no) || ts.isTypeParameterDeclaration(no) || ts.isInterfaceDeclaration(no) || ts.isTypeAliasDeclaration(no) || ts.isClassLike(no)) return;
    if (ehFuncao(no)) {
      if (funcaoAtiva(no)) visitarFuncao(no);
      return;
    }
    if (ts.isBlock(no) || ts.isModuleBlock(no)) return visitarInstrucoes(no.statements);
    if (ts.isCaseClause(no)) {
      visitar(no.expression);
      return visitarInstrucoes(no.statements);
    }
    if (ts.isDefaultClause(no)) return visitarInstrucoes(no.statements);
    if (ts.isIfStatement(no)) {
      const literal = literalBooleano(no.expression);
      if (literal === null) visitar(no.expression);
      if (literal !== false) visitar(no.thenStatement);
      if (literal !== true && no.elseStatement) visitar(no.elseStatement);
      return;
    }
    if (ts.isCallExpression(no)) registrarChamada(no);
    if (ts.isIdentifier(no)) {
      if (usoAtivador(no)) ativar(no);
      return;
    }
    ts.forEachChild(no, visitar);
  };

  ativarTopo(nomeRaiz);
}

function parametrosDe(no: ts.Node | undefined): (ts.Identifier | null)[] {
  let f: ts.Node | undefined = no;
  if (f && ts.isVariableDeclaration(f)) f = f.initializer ? desembrulhar(f.initializer) : undefined;
  return f && ehFuncao(f) ? f.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name : null)) : [];
}

/**
 * Analisa o binding exportado `nome` do módulo `chave`. Segue reexports (até 5 saltos). `cache` evita reparsear (use o
 * mesmo cache só com o mesmo leitor).
 */
export function analisarExportacao(chave: string, nome: string, ler: LeitorFonte, cache: Map<string, Arquivo> = new Map(), saltos = 0): Analise {
  const analise: Analise = { chamadas: [], chamadasLocais: new Set(), metodosChamados: [], parametros: [], problemas: [] };
  if (saltos > 5) {
    analise.problemas.push(`${chave}: reexport com mais de 5 saltos`);
    return analise;
  }
  let arquivo = cache.get(chave);
  if (!arquivo) {
    const codigo = ler(chave);
    if (codigo === null) {
      analise.problemas.push(`módulo ${chave} não encontrado`);
      return analise;
    }
    arquivo = lerArquivo(chave, codigo, ler);
    cache.set(chave, arquivo);
  }
  if (arquivo.problemas.length) {
    analise.problemas.push(...arquivo.problemas);
    return analise;
  }
  const exportada = arquivo.exportadas.get(nome);
  if (!exportada) {
    analise.problemas.push(`${chave} não exporta "${nome}"${arquivo.exportaTudo.length ? " (export * não é seguido)" : ""}`);
    return analise;
  }
  if (exportada.tipo === "reexport") return analisarExportacao(exportada.modulo, exportada.nome, ler, cache, saltos + 1);
  // `import { x } from "m"; export { x as GET }`: reexport disfarçado de local.
  const importado = arquivo.imports.get(exportada.nome);
  if (importado && !arquivo.locais.has(exportada.nome)) {
    const [modulo, origem] = importado.split("#");
    return analisarExportacao(modulo, origem, ler, cache, saltos + 1);
  }
  analise.parametros = parametrosDe(arquivo.locais.get(exportada.nome));
  coletar(arquivo, exportada.nome, analise);
  return analise;
}

/** Handlers HTTP exportados por um route.ts, e os problemas que impedem enumerá-los (ex.: `export *`). */
export function handlersDoArquivo(chave: string, codigo: string): { metodos: MetodoHttp[]; problemas: string[] } {
  const arquivo = lerArquivo(chave, codigo);
  const metodos = METODOS_HTTP.filter((m) => arquivo.exportadas.has(m));
  const problemas = arquivo.exportaTudo.map((m) => `${chave}: "export * from ${m}" esconde quais métodos a rota exporta; exporte cada handler pelo nome`);
  const ehMetodo = (n: string) => (METODOS_HTTP as readonly string[]).includes(n);
  for (const nome of arquivo.opacos) {
    if (nome === "=") problemas.push(`${chave}: "export =" pode expor handlers que o analisador não enxerga; exporte cada handler pelo nome (export async function GET...)`);
    else if (ehMetodo(nome)) problemas.push(`${chave}: o handler ${nome} é exportado por desestruturação ou classe, que o analisador não lê; declare "export async function ${nome}(...)" (ou "export const ${nome} = ...") e chame a guarda nele`);
  }
  return { metodos, problemas };
}

/**
 * Caminho público (URL) de um `app/**\/route.ts`: grupos `(x)` saem do caminho. Convenções que este teste não mapeia
 * com segurança (slot `@x` de rota paralela, interceptação `(.)`, `(..)`, `(...)`) viram problema.
 */
export function caminhoPublico(arquivo: string): { caminho: string | null; problema: string | null } {
  const partes = arquivo.split("/");
  if (partes[0] !== "app") return { caminho: null, problema: `${arquivo}: fora de app/` };
  const segmentos: string[] = [];
  for (const seg of partes.slice(1, -1)) {
    let motivo: string | null = null;
    if (seg.startsWith("@")) motivo = `slot de rota paralela "${seg}"`;
    else if (seg.startsWith("(.")) motivo = `rota interceptadora "${seg}"`;
    else if (/^\([^()]+\)$/.test(seg)) continue;
    else if (seg.includes("(") || seg.includes(")")) motivo = `segmento "${seg}" com parênteses fora da convenção de grupo`;
    if (motivo) return { caminho: null, problema: `${arquivo}: ${motivo} em caminho de route.ts; o teste não sabe mapear a URL pública. Mova a rota ou estenda o teste antes.` };
    segmentos.push(seg);
  }
  return { caminho: `/${segmentos.join("/")}`, problema: null };
}

/**
 * O caminho público pode servir `/api/admin/**`: literal, ou por segmento dinâmico (`[x]`, `[...x]`, `[[...x]]`) que
 * casa com "api" ou "admin".
 */
export function podeServirAdmin(caminho: string): boolean {
  const segmentos = caminho.split("/").filter(Boolean);
  const alvo = ["api", "admin"];
  for (let i = 0; i < alvo.length; i += 1) {
    const seg = segmentos[i];
    if (seg === undefined) return false;
    if (/^\[\[?\.\.\..+\]\]?$/.test(seg)) return true;
    if (seg !== alvo[i] && !/^\[.+\]$/.test(seg)) return false;
  }
  return true;
}

/**
 * Diretivas "use server" de um arquivo, por AST: no prólogo do arquivo ou no prólogo do corpo de uma função (Server
 * Action inline). Diretiva = expression statement de string literal no início do bloco; a mesma string em comentário,
 * em outra posição ou dentro de outra expressão não conta. Devolve as linhas (1-based).
 */
export function diretivasUseServer(nomeArquivo: string, codigo: string): number[] {
  const jsx = /\.(tsx|jsx|js)$/.test(nomeArquivo);
  const fonte = ts.createSourceFile(nomeArquivo, codigo, ts.ScriptTarget.Latest, true, jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const linhas: number[] = [];
  const prologo = (instrucoes: ts.NodeArray<ts.Statement>) => {
    for (const st of instrucoes) {
      if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) break;
      if (st.expression.text === "use server") linhas.push(fonte.getLineAndCharacterOfPosition(st.getStart(fonte)).line + 1);
    }
  };
  prologo(fonte.statements);
  const visitar = (no: ts.Node) => {
    if (ts.isFunctionLike(no) && "body" in no && no.body && ts.isBlock(no.body)) prologo(no.body.statements);
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return linhas;
}

// ---------------------------------------------------------------------------------------------------------------------
// Registro: tipos e regra de cobertura
// ---------------------------------------------------------------------------------------------------------------------

export type TipoGuarda =
  | "SESSAO_ADMIN"
  | "SESSAO_FAMILIA"
  | "SESSAO_EQUIPE"
  | "WEBHOOK_ASSINATURA"
  | "CRON_SEGREDO"
  | "TOKEN_PUBLICO"
  | "OAUTH_BEARER";

export type Guarda = {
  nome: string;
  modulo: string;
  tipo: TipoGuarda;
  /**
   * Refs (primitivas ou outras guardas registradas) que o corpo da guarda precisa CHAMAR, todas. Lista vazia só para
   * primitiva (a ref da própria guarda está em PRIMITIVAS) ou guarda que recebe a guarda por parâmetro.
   */
  liga: readonly string[];
  /**
   * Guarda recebida por parâmetro (ex.: `rotaMarketing(request, exigirApiAdminCrmDisponivel, ...)`): a chamada na rota só
   * conta se o argumento desse índice for uma guarda registrada com `aceitaComoArgumento` (importada, não local); e o
   * corpo da guarda precisa chamar o próprio parâmetro desse índice (ou repassá-lo a outra guarda com parâmetro).
   */
  argumentoGuarda?: number;
  /**
   * Guarda SESSAO_ADMIN que autentica direto quando chamada com o request, e por isso pode ser passada como argumento a
   * uma guarda com `argumentoGuarda`. Nunca em guarda com `consumidor` (fábrica) nem com `argumentoGuarda`.
   */
  aceitaComoArgumento?: boolean;
  /**
   * Guarda indireta por composição (fábrica de dependências): a rota só conta como protegida se a CHAMADA da fábrica for
   * o argumento `parametro` de uma chamada a `consumidor.ref` (direto, ou por `const d = fabrica(...)` passado inteiro e
   * só lido por propriedade); e o corpo do consumidor precisa chamar TODAS as `propriedades` como método do próprio
   * parâmetro desse índice (ex.: `deps.autenticar()`).
   */
  consumidor?: { ref: string; parametro: number; propriedades: readonly string[] };
  motivo: string;
};

export type Primitiva = { ref: string; motivo: string };

export const refDe = (g: { modulo: string; nome: string }) => `${g.modulo}#${g.nome}`;

/** Guardas cumpridas pelo handler analisado, conforme a regra do registro. */
export function guardasCumpridas(analise: Analise, guardas: readonly Guarda[]): Guarda[] {
  const porRef = new Map(guardas.map((g) => [refDe(g), g]));
  const passavel = (ref: string | null) => {
    const g = ref ? porRef.get(ref) : undefined;
    return g !== undefined && g.tipo === "SESSAO_ADMIN" && g.aceitaComoArgumento === true && !g.consumidor && g.argumentoGuarda === undefined;
  };
  const cumpridas: Guarda[] = [];
  for (const chamada of analise.chamadas) {
    const g = porRef.get(chamada.ref);
    if (!g || cumpridas.includes(g)) continue;
    if (g.argumentoGuarda !== undefined && !passavel(chamada.argumentos[g.argumentoGuarda]?.ref ?? null)) continue;
    if (g.consumidor) {
      const { ref, parametro } = g.consumidor;
      if (!analise.chamadas.some((c) => c.ref === ref && c.argumentos[parametro]?.fabrica === refDe(g))) continue;
    }
    cumpridas.push(g);
  }
  return cumpridas;
}

/** Problemas da justificativa de uma guarda: o corpo dela precisa chegar a uma primitiva ou outra guarda registrada. */
export function justificativaDaGuarda(g: Guarda, guardas: readonly Guarda[], primitivas: readonly Primitiva[], ler: LeitorFonte, cache?: Map<string, Arquivo>): string[] {
  const erros: string[] = [];
  const ref = refDe(g);
  const conhecidas = new Set([...guardas.map(refDe), ...primitivas.map((p) => p.ref)]);
  const ehPrimitiva = primitivas.some((p) => p.ref === ref);
  const analise = analisarExportacao(g.modulo, g.nome, ler, cache);
  erros.push(...analise.problemas.map((p) => `${ref}: ${p}`));
  if (analise.problemas.length) return erros;
  if (g.liga.length === 0 && !ehPrimitiva && g.argumentoGuarda === undefined) erros.push(`${ref}: guarda sem "liga" precisa estar em PRIMITIVAS ou receber a guarda por parâmetro`);
  if (g.aceitaComoArgumento && (g.consumidor || g.argumentoGuarda !== undefined || g.tipo !== "SESSAO_ADMIN")) {
    erros.push(`${ref}: aceitaComoArgumento só vale para guarda SESSAO_ADMIN que autentica direto (sem consumidor nem argumentoGuarda)`);
  }
  const chamadas = new Set(analise.chamadas.map((c) => c.ref));
  for (const alvo of g.liga) {
    if (!conhecidas.has(alvo)) erros.push(`${ref}: liga a ${alvo}, que não é primitiva nem guarda registrada`);
    else if (alvo === ref) erros.push(`${ref}: liga a si mesma`);
    else if (!chamadas.has(alvo)) erros.push(`${ref}: o corpo não chama ${alvo}`);
  }
  if (g.argumentoGuarda !== undefined) {
    const parametro = analise.parametros[g.argumentoGuarda];
    const repassa = parametro && analise.chamadas.some((c) => {
      const outra = guardas.find((x) => refDe(x) === c.ref && x.argumentoGuarda !== undefined);
      return outra !== undefined && outra !== g && c.argumentos[outra.argumentoGuarda!]?.local === parametro;
    });
    if (!parametro) erros.push(`${ref}: não tem parâmetro (identificador simples) no índice ${g.argumentoGuarda}`);
    else if (!analise.chamadasLocais.has(parametro) && !repassa) erros.push(`${ref}: não chama o parâmetro "${parametro.text}" (guarda recebida) nem o repassa a outra guarda`);
  }
  if (g.consumidor) {
    const { ref: refConsumidor, parametro: indice, propriedades } = g.consumidor;
    const [modulo, nome] = refConsumidor.split("#");
    const consumidor = analisarExportacao(modulo, nome, ler, cache);
    erros.push(...consumidor.problemas.map((p) => `${ref} (consumidor ${refConsumidor}): ${p}`));
    if (!consumidor.problemas.length) {
      const parametro = consumidor.parametros[indice];
      if (!parametro) erros.push(`${ref}: o consumidor ${refConsumidor} não tem parâmetro (identificador simples) no índice ${indice}`);
      else {
        for (const prop of propriedades) {
          if (!consumidor.metodosChamados.some((m) => m.receptor === parametro && m.propriedade === prop)) {
            erros.push(`${ref}: o consumidor ${refConsumidor} não chama ${parametro.text}.${prop}() no parâmetro de índice ${indice}`);
          }
        }
      }
    }
  }
  return erros;
}
