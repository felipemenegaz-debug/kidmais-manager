import ts from "typescript";

/**
 * Analisador estático das guardas das rotas (`app/**\/route.ts`), por AST do TypeScript. Sem tipo-checagem: só sintaxe.
 *
 * Conceitos:
 * - "ref" é `módulo#nome`, com o módulo normalizado como caminho do repositório sem extensão (`lib/http/admin-crm-api`)
 *   ou nome de pacote (`node:crypto`). `@/x` e caminhos relativos são resolvidos contra o arquivo que importa.
 * - Para cada binding exportado (handler HTTP ou guarda), a análise junta as CHAMADAS a identificadores importados que
 *   aparecem no corpo dele, seguindo funções/constantes de nível superior do MESMO arquivo que ele chama ou referencia
 *   (ex.: `export const POST = atender;`, ou um `processar()` local). Nomes declarados dentro do corpo analisado
 *   (parâmetros, variáveis, funções internas) sombreiam o import: chamada a eles não conta como chamada do import.
 * - Reexport (`export { GET } from "./x"`, `export { a as GET }` de um import) é seguido até o arquivo de origem.
 *
 * Limites (documentados no cabeçalho do teste): a análise prova que a CHAMADA existe no texto, não que ela roda em todos
 * os caminhos (um `if (false) guarda()` conta), nem que o resultado é respeitado.
 */

export const METODOS_HTTP = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type MetodoHttp = (typeof METODOS_HTTP)[number];

/** Argumento de uma chamada: ref do import passado (ex.: a guarda passada a `rotaMarketing`) ou nome local. */
export type Argumento = { ref: string | null; local: string | null };
export type Chamada = { ref: string; argumentos: Argumento[] };

export type Analise = {
  /** Chamadas a identificadores importados (diretas ou via namespace `ns.f()`), com os argumentos. */
  chamadas: Chamada[];
  /** Chamadas a nomes declarados dentro do corpo analisado (ex.: o parâmetro `guarda(request)`). */
  chamadasLocais: Set<string>;
  /** Nomes de propriedades chamadas como método (`deps.autenticar()` → `autenticar`). */
  metodosChamados: Set<string>;
  /** Parâmetros do binding analisado, quando ele é uma função. */
  parametros: string[];
  /** Problemas que impedem a análise (reexport não resolvido, binding inexistente...). */
  problemas: string[];
};

/** Lê o fonte de um módulo do repositório pela chave sem extensão; null quando não existe. */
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

/** Resolve o especificador de import para a chave do módulo (repositório sem extensão, ou nome do pacote). */
export function chaveDoModulo(especificador: string, chaveImportador: string): string {
  let caminho: string;
  if (especificador.startsWith("@/")) caminho = especificador.slice(2);
  else if (especificador.startsWith(".")) {
    const pasta = chaveImportador.includes("/") ? chaveImportador.slice(0, chaveImportador.lastIndexOf("/")) : "";
    caminho = `${pasta}/${especificador}`;
  } else return especificador;
  return normalizar(caminho).replace(/\.(ts|tsx|mts|js|mjs)$/, "").replace(/\/index$/, "");
}

type Arquivo = {
  chave: string;
  fonte: ts.SourceFile;
  /** nome local → ref do import (`modulo#nome`, `modulo#default` ou `modulo#*` para namespace). */
  imports: Map<string, string>;
  /** declarações de nível superior (funções e variáveis), exportadas ou não. */
  locais: Map<string, ts.Node>;
  exportadas: Map<string, { tipo: "local"; nome: string } | { tipo: "reexport"; modulo: string; nome: string }>;
  exportaTudo: string[];
  /** Exports que o analisador não sabe ler (desestruturação, classe, `export =`), com o nome exportado ou "=". */
  opacos: string[];
};

/** Nomes ligados por um padrão de desestruturação (objeto ou array, com renomeação e aninhamento). */
function nomesDoPadrao(nome: ts.BindingName): string[] {
  if (ts.isIdentifier(nome)) return [nome.text];
  return nome.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : nomesDoPadrao(el.name)));
}

const temExport = (no: ts.Node) => ts.canHaveModifiers(no) && (ts.getModifiers(no) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

export function lerArquivo(chave: string, codigo: string): Arquivo {
  const fonte = ts.createSourceFile(`${chave}.ts`, codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const arquivo: Arquivo = { chave, fonte, imports: new Map(), locais: new Map(), exportadas: new Map(), exportaTudo: [], opacos: [] };
  for (const st of fonte.statements) {
    if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly && ts.isStringLiteral(st.moduleSpecifier)) {
      const modulo = chaveDoModulo(st.moduleSpecifier.text, chave);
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
          if (temExport(st)) arquivo.opacos.push(...nomesDoPadrao(d.name));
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
      const modulo = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? chaveDoModulo(st.moduleSpecifier.text, chave) : null;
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

/** Nomes declarados dentro de um nó (parâmetros, variáveis, funções e classes internas, catch). */
function declaradosDentro(raiz: ts.Node): Set<string> {
  const nomes = new Set<string>();
  const nomesDoPadrao = (nome: ts.BindingName) => {
    if (ts.isIdentifier(nome)) nomes.add(nome.text);
    else for (const el of nome.elements) if (!ts.isOmittedExpression(el)) nomesDoPadrao(el.name);
  };
  const visitar = (no: ts.Node) => {
    if (ts.isParameter(no) || ts.isVariableDeclaration(no)) nomesDoPadrao(no.name);
    else if ((ts.isFunctionDeclaration(no) || ts.isFunctionExpression(no) || ts.isClassDeclaration(no) || ts.isClassExpression(no)) && no !== raiz && no.name) nomes.add(no.name.text);
    else if (ts.isCatchClause(no) && no.variableDeclaration) nomesDoPadrao(no.variableDeclaration.name);
    ts.forEachChild(no, visitar);
  };
  visitar(raiz);
  return nomes;
}

function parametrosDe(no: ts.Node): string[] {
  let funcao: ts.Node | undefined = no;
  if (ts.isVariableDeclaration(no)) funcao = no.initializer;
  while (funcao && (ts.isParenthesizedExpression(funcao) || ts.isAsExpression(funcao) || ts.isSatisfiesExpression(funcao))) funcao = funcao.expression;
  if (funcao && (ts.isFunctionDeclaration(funcao) || ts.isFunctionExpression(funcao) || ts.isArrowFunction(funcao))) {
    return funcao.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ""));
  }
  return [];
}

/** Junta as chamadas de um binding de nível superior, seguindo os locais de nível superior que ele usa. */
function analisarLocal(arquivo: Arquivo, nome: string, analise: Analise, vistos: Set<string>) {
  if (vistos.has(nome)) return;
  vistos.add(nome);
  const raiz = arquivo.locais.get(nome);
  if (!raiz) {
    analise.problemas.push(`${arquivo.chave}: binding "${nome}" não encontrado`);
    return;
  }
  const sombreados = declaradosDentro(raiz);
  const refDe = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && !sombreados.has(expr.text)) {
      const ref = arquivo.imports.get(expr.text);
      return ref && !ref.endsWith("#*") ? ref : null;
    }
    if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && !sombreados.has(expr.expression.text)) {
      const ref = arquivo.imports.get(expr.expression.text);
      if (ref?.endsWith("#*")) return `${ref.slice(0, -2)}#${expr.name.text}`;
    }
    return null;
  };
  const visitar = (no: ts.Node) => {
    if (ts.isCallExpression(no)) {
      // Chamada a outro binding de nível superior do mesmo arquivo conta como `este-arquivo#nome` (assim uma guarda pode
      // ligar a outra guarda do próprio módulo). Numa rota isso nunca coincide com um módulo registrado de lib/.
      const doArquivo = ts.isIdentifier(no.expression) && !sombreados.has(no.expression.text) && arquivo.locais.has(no.expression.text)
        ? `${arquivo.chave}#${no.expression.text}` : null;
      const ref = refDe(no.expression) ?? doArquivo;
      if (ref) {
        analise.chamadas.push({
          ref,
          argumentos: no.arguments.map((a) => ({ ref: refDe(a), local: ts.isIdentifier(a) && sombreados.has(a.text) ? a.text : null })),
        });
      } else if (ts.isIdentifier(no.expression) && sombreados.has(no.expression.text)) {
        analise.chamadasLocais.add(no.expression.text);
      }
      if (ts.isPropertyAccessExpression(no.expression)) analise.metodosChamados.add(no.expression.name.text);
    }
    // Referência a outro binding de nível superior do mesmo arquivo (chamada, callback ou `export const GET = atender`).
    if (ts.isIdentifier(no) && !sombreados.has(no.text) && arquivo.locais.has(no.text) && no.text !== nome) {
      const pai = no.parent;
      const ehNomeDePropriedade = pai && ((ts.isPropertyAccessExpression(pai) && pai.name === no) || (ts.isPropertyAssignment(pai) && pai.name === no));
      if (!ehNomeDePropriedade) analisarLocal(arquivo, no.text, analise, vistos);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(raiz);
}

/**
 * Analisa o binding exportado `nome` do módulo `chave`. Segue reexports (até 5 saltos). `cache` evita reparsear.
 */
export function analisarExportacao(chave: string, nome: string, ler: LeitorFonte, cache: Map<string, Arquivo> = new Map(), saltos = 0): Analise {
  const analise: Analise = { chamadas: [], chamadasLocais: new Set(), metodosChamados: new Set(), parametros: [], problemas: [] };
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
    arquivo = lerArquivo(chave, codigo);
    cache.set(chave, arquivo);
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
  analise.parametros = parametrosDe(arquivo.locais.get(exportada.nome) ?? arquivo.fonte);
  analisarLocal(arquivo, exportada.nome, analise, new Set());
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
 * Diretivas "use server" de um arquivo, por AST: no prólogo do arquivo ou no prólogo do corpo de uma função (Server
 * Action inline). Diretiva = expression statement de string literal no início do bloco; a mesma string em comentário,
 * em outra posição ou dentro de outra expressão não conta. Devolve as linhas (1-based).
 */
export function diretivasUseServer(nomeArquivo: string, codigo: string): number[] {
  const tsx = nomeArquivo.endsWith(".tsx") || nomeArquivo.endsWith(".jsx");
  const fonte = ts.createSourceFile(nomeArquivo, codigo, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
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
   * primitiva (a ref da própria guarda está em PRIMITIVAS).
   */
  liga: readonly string[];
  /**
   * Guarda recebida por parâmetro (ex.: `rotaMarketing(request, exigirApiAdminCrmDisponivel, ...)`): a chamada na rota só
   * conta se o argumento desse índice for uma guarda SESSAO_ADMIN registrada (importada, não local); e o corpo da guarda
   * precisa chamar o próprio parâmetro desse índice (ou repassá-lo a outra guarda com parâmetro, no índice dela).
   */
  argumentoGuarda?: number;
  /**
   * Guarda indireta por composição: a rota só conta como protegida se chamar TAMBÉM `consumidor.ref`, e o corpo do
   * consumidor precisa chamar como método TODAS as `propriedades` (ex.: `deps.autenticar()`).
   */
  consumidor?: { ref: string; propriedades: readonly string[] };
  motivo: string;
};

export type Primitiva = { ref: string; motivo: string };

export const refDe = (g: { modulo: string; nome: string }) => `${g.modulo}#${g.nome}`;

/** Guardas cumpridas pelo handler analisado, conforme a regra do registro. */
export function guardasCumpridas(analise: Analise, guardas: readonly Guarda[]): Guarda[] {
  const porRef = new Map(guardas.map((g) => [refDe(g), g]));
  const sessaoDireta = (ref: string | null) => {
    const g = ref ? porRef.get(ref) : undefined;
    return g !== undefined && g.tipo === "SESSAO_ADMIN" && g.argumentoGuarda === undefined;
  };
  const chamadas = new Set(analise.chamadas.map((c) => c.ref));
  const cumpridas: Guarda[] = [];
  for (const chamada of analise.chamadas) {
    const g = porRef.get(chamada.ref);
    if (!g || cumpridas.includes(g)) continue;
    if (g.argumentoGuarda !== undefined && !sessaoDireta(chamada.argumentos[g.argumentoGuarda]?.ref ?? null)) continue;
    if (g.consumidor && !chamadas.has(g.consumidor.ref)) continue;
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
  const chamadas = new Set(analise.chamadas.map((c) => c.ref));
  for (const alvo of g.liga) {
    if (!conhecidas.has(alvo)) erros.push(`${ref}: liga a ${alvo}, que não é primitiva nem guarda registrada`);
    else if (alvo === ref) erros.push(`${ref}: liga a si mesma`);
    else if (!chamadas.has(alvo)) erros.push(`${ref}: o corpo não chama ${alvo}`);
  }
  if (g.argumentoGuarda !== undefined) {
    const parametro = analise.parametros[g.argumentoGuarda];
    const repassa = analise.chamadas.some((c) => {
      const outra = guardas.find((x) => refDe(x) === c.ref && x.argumentoGuarda !== undefined);
      return outra !== undefined && outra !== g && c.argumentos[outra.argumentoGuarda!]?.local === parametro;
    });
    if (!parametro) erros.push(`${ref}: não tem parâmetro no índice ${g.argumentoGuarda}`);
    else if (!analise.chamadasLocais.has(parametro) && !repassa) erros.push(`${ref}: não chama o parâmetro "${parametro}" (guarda recebida) nem o repassa a outra guarda`);
  }
  if (g.consumidor) {
    const [modulo, nome] = g.consumidor.ref.split("#");
    const consumidor = analisarExportacao(modulo, nome, ler, cache);
    erros.push(...consumidor.problemas.map((p) => `${ref} (consumidor ${g.consumidor!.ref}): ${p}`));
    for (const prop of g.consumidor.propriedades) {
      if (!consumidor.problemas.length && !consumidor.metodosChamados.has(prop)) erros.push(`${ref}: o consumidor ${g.consumidor.ref} não chama .${prop}()`);
    }
  }
  return erros;
}
