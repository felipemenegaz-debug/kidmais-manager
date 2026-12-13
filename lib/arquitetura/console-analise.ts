import { readFileSync } from "node:fs";
import { relative } from "node:path";
import ts from "typescript";
import { arquivosDoServidor } from "./arquivos-do-servidor.ts";

/**
 * Catraca do `console.*` no código de servidor (observabilidade 6b-2a, 12/12/2026). Análise usada pelo teste
 * (console-no-servidor.test.ts) e pelo gerador (console-gerar.ts).
 *
 * Alcance: o mesmo de erros-no-log.test.ts (lib/arquitetura/arquivos-do-servidor.ts).
 *
 * O que conta, pela AST do TypeScript (comentário e texto nunca contam): todo acesso `console.<método>`, seja chamada
 * (`console.error(...)`), referência sem chamada (`= console.error`, `c ? console.warn : console.info`, `.bind`),
 * atribuição (`console.warn = ...`) ou com `?.`; e `console["<método>"]` com chave literal. Cada acesso vale 1.
 *
 * O que NÃO sabe contar e por isso REPROVA (lista `inseguros`, mensagem própria): `console` usado como valor
 * (`const c = console`, `f(console)`, `{ console }`, `const { error } = console`, `(console).log`), `console[chave]`
 * com chave calculada, `globalThis.console`/`global`/`window`/`self` (por ponto ou `["console"]`) e `console`
 * declarado como nome local (parâmetro, variável, desestruturação). Posições só de tipo (`typeof console.error`,
 * `typeof console`) e nome de propriedade de outro objeto (`opcoes.console`, `{ console: x }` como chave) não contam.
 */

export const ARQUIVO_LINHA_DE_BASE_CONSOLE = "lib/arquitetura/console-linha-de-base.json";

export const COMANDO_GERAR_CONSOLE = "node --experimental-strip-types lib/arquitetura/console-gerar.ts --gravar";

export type ExcecaoConsole = { arquivo: string; motivo: string };

export type LinhaDeBaseConsole = {
  leiaMe: string;
  arquivos: Record<string, number>;
  excecoes: ExcecaoConsole[];
};

export type Ocorrencia = { arquivo: string; linha: number; metodo: string; chamada: boolean; texto: string };
export type Inseguro = { arquivo: string; linha: number; texto: string; motivo: string };

export type AnaliseConsole = {
  /** Arquivos varridos (caminho relativo, com `/`). */
  varridos: string[];
  ocorrencias: Ocorrencia[];
  inseguros: Inseguro[];
};

export type EntradaConsole = { arquivo: string; texto: string };

const GLOBAIS = new Set(["globalThis", "global", "window", "self"]);

const ehChaveLiteral = (n: ts.Expression): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

/** O identificador `console` está numa posição que não é valor (nome de propriedade, membro ou posição de tipo)? */
function ehPosicaoSemValor(id: ts.Identifier): boolean {
  const pai = id.parent;
  if (ts.isQualifiedName(pai) || ts.isTypeQueryNode(pai)) return true;
  if (ts.isPropertyAccessExpression(pai) && pai.name === id) return true;
  if ((ts.isPropertyAssignment(pai) || ts.isPropertyDeclaration(pai) || ts.isPropertySignature(pai) ||
    ts.isMethodDeclaration(pai) || ts.isMethodSignature(pai) || ts.isGetAccessorDeclaration(pai) ||
    ts.isSetAccessorDeclaration(pai) || ts.isEnumMember(pai)) && pai.name === id) return true;
  if (ts.isBindingElement(pai) && pai.propertyName === id) return true;
  if (ts.isJsxAttribute(pai) && pai.name === id) return true;
  if ((ts.isImportSpecifier(pai) || ts.isExportSpecifier(pai)) && pai.propertyName === id) return true;
  if (ts.isLabeledStatement(pai) || ts.isBreakOrContinueStatement(pai)) return true;
  return false;
}

/** Acessos a `console.*` (e o que não dá para contar) num texto-fonte. */
export function consoleNoTexto(arquivo: string, texto: string): { ocorrencias: Ocorrencia[]; inseguros: Inseguro[] } {
  const ocorrencias: Ocorrencia[] = [];
  const inseguros: Inseguro[] = [];
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, arquivo.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const linha = (n: ts.Node) => fonte.getLineAndCharacterOfPosition(n.getStart(fonte)).line + 1;
  const trecho = (n: ts.Node) => n.getText(fonte).replace(/\s+/g, " ").slice(0, 160);
  const inseguro = (n: ts.Node, motivo: string) => inseguros.push({ arquivo, linha: linha(n), texto: trecho(n), motivo });
  const ehChamada = (acesso: ts.Expression) => {
    let atual: ts.Node = acesso;
    while (ts.isParenthesizedExpression(atual.parent) || ts.isNonNullExpression(atual.parent)) atual = atual.parent;
    return ts.isCallExpression(atual.parent) && atual.parent.expression === atual;
  };

  const visitar = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n.text === "console") {
      const pai = n.parent;
      if (ts.isPropertyAccessExpression(pai) && pai.expression === n) {
        ocorrencias.push({ arquivo, linha: linha(pai), metodo: pai.name.text, chamada: ehChamada(pai), texto: trecho(pai) });
      } else if (ts.isElementAccessExpression(pai) && pai.expression === n) {
        if (ehChaveLiteral(pai.argumentExpression)) {
          ocorrencias.push({ arquivo, linha: linha(pai), metodo: pai.argumentExpression.text, chamada: ehChamada(pai), texto: trecho(pai) });
        } else {
          inseguro(pai, "console[chave] com chave calculada");
        }
      } else if (ts.isPropertyAccessExpression(pai) && pai.name === n) {
        if (ts.isIdentifier(pai.expression) && GLOBAIS.has(pai.expression.text)) inseguro(pai, `console por ${pai.expression.text}`);
      } else if (!ehPosicaoSemValor(n)) {
        const declaracao = (ts.isParameter(pai) || ts.isVariableDeclaration(pai) || ts.isBindingElement(pai) ||
          ts.isFunctionDeclaration(pai) || ts.isClassDeclaration(pai) || ts.isImportSpecifier(pai) || ts.isImportClause(pai)) &&
          (pai as { name?: ts.Node }).name === n;
        inseguro(pai, declaracao ? "nome local console (sombra o global)" : "console usado como valor (não dá para contar os métodos)");
      }
    } else if (ts.isElementAccessExpression(n) && ehChaveLiteral(n.argumentExpression) && n.argumentExpression.text === "console") {
      inseguro(n, "console por chave literal de outro objeto");
    }
    ts.forEachChild(n, visitar);
  };
  visitar(fonte);
  return { ocorrencias, inseguros };
}

export function analisarConsole(entradas: readonly EntradaConsole[]): AnaliseConsole {
  const ocorrencias: Ocorrencia[] = [];
  const inseguros: Inseguro[] = [];
  for (const { arquivo, texto } of entradas) {
    const r = consoleNoTexto(arquivo, texto);
    ocorrencias.push(...r.ocorrencias);
    inseguros.push(...r.inseguros);
  }
  return { varridos: entradas.map((e) => e.arquivo).sort(), ocorrencias, inseguros };
}

/** Os arquivos de servidor do repositório, lidos do disco. */
export function entradasDoDisco(raiz: string): EntradaConsole[] {
  return arquivosDoServidor(raiz).map((caminho) => ({ arquivo: relative(raiz, caminho).replace(/\\/g, "/"), texto: readFileSync(caminho, "utf8") }));
}

const ordenar = <T>(registro: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(registro).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Contagem por arquivo (sem as exceções permanentes). */
export function contagemPorArquivo(analise: AnaliseConsole, excecoes: readonly ExcecaoConsole[]): Record<string, number> {
  const isentos = new Set(excecoes.map((e) => e.arquivo));
  const contagem: Record<string, number> = {};
  for (const o of analise.ocorrencias) if (!isentos.has(o.arquivo)) contagem[o.arquivo] = (contagem[o.arquivo] ?? 0) + 1;
  return ordenar(contagem);
}

export const LEIA_ME_CONSOLE =
  "Catraca do console.* no código de servidor (lib/arquitetura/console-no-servidor.test.ts): quantos acessos console.<método> " +
  "(chamada ou referência) cada arquivo tem hoje. Só diminui: linha nova de log usa registrar() de lib/log/registro.ts. " +
  "excecoes = lista fechada, editada à mão, com motivo; o gerador a copia sem mudar. Gerar: " + COMANDO_GERAR_CONSOLE;

/**
 * Linha de base do estado atual. As exceções vêm da linha de base anterior, copiadas sem mudança (o gerador não as cria
 * nem as tira: entram e saem só por edição manual do JSON). Acesso que não dá para contar faz o gerador falhar.
 */
export function linhaDeBaseConsoleDe(analise: AnaliseConsole, anterior: LinhaDeBaseConsole | null): LinhaDeBaseConsole {
  if (analise.inseguros.length) {
    throw new Error(`Acesso ao console que a catraca não sabe contar; corrija antes de gravar:\n- ${analise.inseguros.map(descreverInseguro).join("\n- ")}`);
  }
  const excecoes = anterior?.excecoes ?? [];
  return { leiaMe: LEIA_ME_CONSOLE, arquivos: contagemPorArquivo(analise, excecoes), excecoes };
}

export const serializarLinhaDeBaseConsole = (b: LinhaDeBaseConsole) => `${JSON.stringify(b, null, 2)}\n`;

export const descreverInseguro = (i: Inseguro) => `${i.arquivo}:${i.linha} ${i.texto} (${i.motivo})`;

export type ComparacaoConsole = {
  /** Arquivo da base com mais ocorrências que a base. */
  aMais: string[];
  /** Arquivo fora da base (e fora das exceções) com ocorrência. */
  novos: string[];
  /** Arquivo da base com menos ocorrências que a base (inclusive zero). */
  aMenos: string[];
  /** Arquivo da base que não existe mais (ou saiu do alcance da varredura). */
  sumidos: string[];
  /** Acessos que não dá para contar. */
  inseguros: string[];
  /** Exceção sem motivo, repetida, também em "arquivos", inexistente ou sem console. */
  excecoesInvalidas: string[];
};

/** Compara o estado atual com a linha de base. */
export function compararConsole(analise: AnaliseConsole, base: LinhaDeBaseConsole): ComparacaoConsole {
  const varridos = new Set(analise.varridos);
  const excecoes = base.excecoes ?? [];
  const atual = contagemPorArquivo(analise, excecoes);
  const comConsole = new Set(analise.ocorrencias.map((o) => o.arquivo));
  const linhasDe = (arquivo: string) => analise.ocorrencias.filter((o) => o.arquivo === arquivo).map((o) => `${o.linha} ${o.texto}`).join("; ");
  const aMais: string[] = [];
  const novos: string[] = [];
  const aMenos: string[] = [];
  const sumidos: string[] = [];
  for (const [arquivo, n] of Object.entries(atual)) {
    const teto = base.arquivos[arquivo];
    if (teto === undefined) novos.push(`${arquivo}: ${n} (fora da linha de base) — ${linhasDe(arquivo)}`);
    else if (n > teto) aMais.push(`${arquivo}: ${n} > ${teto} da linha de base — ${linhasDe(arquivo)}`);
  }
  for (const [arquivo, teto] of Object.entries(base.arquivos)) {
    if (!varridos.has(arquivo)) sumidos.push(`${arquivo}: não existe mais ou saiu do alcance da varredura (base ${teto})`);
    else if ((atual[arquivo] ?? 0) < teto) aMenos.push(`${arquivo}: ${atual[arquivo] ?? 0} < ${teto} da linha de base`);
  }
  const excecoesInvalidas: string[] = [];
  const vistas = new Set<string>();
  for (const ex of excecoes) {
    if (!ex || typeof ex.arquivo !== "string" || typeof ex.motivo !== "string" || ex.motivo.trim().length < 10) {
      excecoesInvalidas.push(`${JSON.stringify(ex)}: exceção sem arquivo ou sem motivo escrito`);
      continue;
    }
    if (vistas.has(ex.arquivo)) excecoesInvalidas.push(`${ex.arquivo}: exceção repetida`);
    vistas.add(ex.arquivo);
    if (ex.arquivo in base.arquivos) excecoesInvalidas.push(`${ex.arquivo}: está em "excecoes" e em "arquivos" ao mesmo tempo`);
    if (!varridos.has(ex.arquivo)) excecoesInvalidas.push(`${ex.arquivo}: exceção de arquivo que não existe mais (ou fora do alcance); tire-a`);
    else if (!comConsole.has(ex.arquivo)) excecoesInvalidas.push(`${ex.arquivo}: exceção sem nenhum console.*; tire-a`);
  }
  return { aMais, novos, aMenos, sumidos, inseguros: analise.inseguros.map(descreverInseguro), excecoesInvalidas };
}

/** Totais para o diagnóstico: geral, na base, nas exceções, por método e referências sem chamada. */
export function totaisConsole(analise: AnaliseConsole, excecoes: readonly ExcecaoConsole[]) {
  const isentos = new Set(excecoes.map((e) => e.arquivo));
  const porMetodo: Record<string, number> = {};
  for (const o of analise.ocorrencias) porMetodo[o.metodo] = (porMetodo[o.metodo] ?? 0) + 1;
  const porExcecao: Record<string, number> = {};
  for (const e of excecoes) porExcecao[e.arquivo] = analise.ocorrencias.filter((o) => o.arquivo === e.arquivo).length;
  const naBase = analise.ocorrencias.filter((o) => !isentos.has(o.arquivo));
  return {
    total: analise.ocorrencias.length,
    naBase: naBase.length,
    arquivosNaBase: new Set(naBase.map((o) => o.arquivo)).size,
    nasExcecoes: analise.ocorrencias.length - naBase.length,
    porMetodo: ordenar(porMetodo),
    porMetodoNaBase: ordenar(naBase.reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.metodo]: (acc[o.metodo] ?? 0) + 1 }), {})),
    referenciasSemChamada: analise.ocorrencias.filter((o) => !o.chamada).map((o) => `${o.arquivo}:${o.linha} ${o.texto}`),
    porExcecao,
  };
}
