/**
 * Erro do servidor em forma segura para o log (observabilidade 6a, 11/12/2026). O objeto cru não vai ao log: o `pg`
 * põe em `detail`, `where`, `hint` e `internalQuery` valores de coluna e trechos de SQL (ex.: `Key (email)=(...)`), e o
 * `console.error(objeto)` imprime tudo isso. Daqui sai só: nome, código (SQLSTATE ou código do Node), os nomes de objeto
 * do schema que o Postgres manda à parte (`schema`, `table`, `column`, `dataType`, `constraint`: campos s/t/c/d/n do
 * protocolo, nomes e não valores) e a mensagem curta com e-mail, sequências longas de dígitos (CPF, telefone, CEP),
 * valor entre aspas depois de dois-pontos e URL com query ou credencial mascarados. Segue `cause` até 3 níveis. Nunca
 * lança: getter que lança, objeto estranho ou valor que não é erro viram o que der para ler, no pior caso só o tipo.
 *
 * Mora em lib/db (infraestrutura, junto de errors.ts) e não importa nada: o pool usa direto, e app/ e os demais
 * módulos usam pelo reexport de lib/http/erros-do-servidor.ts (app/ importar lib/db/** conta como banco fora de lib/).
 */

export type ErroSeguro = {
  nome: string;
  codigo?: string;
  schema?: string;
  tabela?: string;
  coluna?: string;
  tipoDeDado?: string;
  restricao?: string;
  mensagem?: string;
  causa?: ErroSeguro;
};

export const LIMITE_MENSAGEM = 200;
export const PROFUNDIDADE_CAUSA = 3;
const LIMITE_ENTRADA = 1_000;

/** Lê uma propriedade sem deixar getter ou Proxy lançar. */
function ler(alvo: unknown, chave: string): unknown {
  if (alvo === null || (typeof alvo !== "object" && typeof alvo !== "function")) return undefined;
  try {
    return (alvo as Record<string, unknown>)[chave];
  } catch {
    return undefined;
  }
}

/** Nome de objeto do schema (ou código): só o que parece identificador, curto. */
function identificador(valor: unknown, max = 63): string | undefined {
  if (typeof valor === "number" && Number.isInteger(valor)) valor = String(valor);
  return typeof valor === "string" && valor.length <= max && /^[\p{L}\p{N}_$.:-]+$/u.test(valor) ? valor : undefined;
}

/** Texto livre para o log: mascara antes de cortar, para nunca sobrar meio e-mail ou meio CPF. */
export function mascararTexto(valor: string, max = LIMITE_MENSAGEM): string {
  return valor
    .slice(0, LIMITE_ENTRADA)
    // Todo separador de espaço (U+00A0, U+202F, U+2000–U+200A...) e os de largura zero viram espaço comum antes das
    // máscaras: senão "98765<U+00A0>4321" escaparia da máscara de números.
    .replace(/[\s​-‍⁠]+/g, " ")
    // URL: credencial (usuario:senha@) e query/fragmento saem; esquema, host e caminho ficam (dígitos longos caem abaixo).
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1<credencial>@")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#][^\s]*/gi, "$1?<query>")
    // E-mail com a parte local entre aspas ("ana maria"@exemplo.com), antes da forma comum.
    .replace(/"[^"\n]{0,64}"@[^\s@"'<>()]+/g, "<email>")
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, "<email>")
    // Valor de entrada citado pelo Postgres (invalid input syntax for type uuid: "..."). Identificador citado fica.
    .replace(/: "[^"]*"/g, ': "<valor>"')
    // 8 ou mais dígitos, com ou sem separador (CPF, CNPJ, telefone, CEP, cartão); hífens tipográficos contam.
    .replace(/\+?\d[\d.\-‐-―/() ]*\d/g, (trecho) => (trecho.replace(/\D/g, "").length >= 8 ? "<numero>" : trecho))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const DATA_NO_INICIO = /^(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/;

/**
 * Texto livre que vai ao console (linha de log, motivo de rejeição, quadro de pilha): as mesmas máscaras de e-mail,
 * URL com credencial ou query e 8+ dígitos, mas sem cortar, sem juntar linhas e sem a máscara de valor citado (que
 * estragaria JSON formatado). Data (2026-12-11, 11/12/2026) no começo do trecho não conta como número. Sem '@',
 * dígito nem '://', devolve o próprio texto (custo de um teste por chamada).
 */
export function mascararTextoLivre(valor: string): string {
  if (!/[@\d]|:\/\//.test(valor)) return valor;
  return valor
    .replace(/[   -‍  ⁠　﻿]/g, " ")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1<credencial>@")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#][^\s]*/gi, "$1?<query>")
    // Parte local entre aspas, também escapada dentro de JSON (\"ana\"@...); o domínio para na barra invertida para
    // não engolir o escape de uma aspa (o JSON continua válido).
    .replace(/\\"[^"\\\n]{0,64}\\"@[^\s@"'<>()\\]+/g, "<email>")
    .replace(/"[^"\\\n]{0,64}"@[^\s@"'<>()\\]+/g, "<email>")
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()\\]+/g, "<email>")
    .replace(/\+?\d[\d.\-‐-―/() ]*\d/g, (trecho) => (trecho.replace(DATA_NO_INICIO, "").replace(/\D/g, "").length >= 8 ? "<numero>" : trecho));
}

function seguro(erro: unknown, profundidade: number): ErroSeguro {
  if (erro === null || (typeof erro !== "object" && typeof erro !== "function")) {
    // Valor lançado que não é objeto: string vira mensagem mascarada; o resto, só o tipo.
    const mensagem = typeof erro === "string" ? mascararTexto(erro) : "";
    return mensagem ? { nome: typeof erro, mensagem } : { nome: erro === null ? "null" : typeof erro };
  }
  const r: ErroSeguro = { nome: identificador(ler(erro, "name"), 60) ?? (erro instanceof Error ? "Error" : "object") };
  const campos: Array<[keyof ErroSeguro, string]> = [["codigo", "code"], ["schema", "schema"], ["tabela", "table"], ["coluna", "column"], ["tipoDeDado", "dataType"], ["restricao", "constraint"]];
  for (const [destino, origem] of campos) {
    const valor = identificador(ler(erro, origem), origem === "code" ? 40 : 63);
    if (valor !== undefined) (r as Record<string, unknown>)[destino] = valor;
  }
  const mensagem = ler(erro, "message");
  if (typeof mensagem === "string" && mensagem.trim()) r.mensagem = mascararTexto(mensagem);
  const causa = ler(erro, "cause");
  if (causa !== undefined && causa !== erro && profundidade > 1) r.causa = seguro(causa, profundidade - 1);
  return r;
}

/** Forma segura do erro (objeto). Nunca lança. */
export function erroSeguro(erro: unknown, profundidade = PROFUNDIDADE_CAUSA): ErroSeguro {
  try {
    return seguro(erro, profundidade);
  } catch {
    return { nome: "ERRO_ILEGIVEL" };
  }
}

/** Propriedades que continuam visíveis na cópia: códigos e nomes de objeto do schema (nunca valores) e o digest do Next. */
const CAMPOS_DA_COPIA = ["code", "severity", "schema", "table", "column", "dataType", "constraint", "digest"] as const;
const LIMITE_QUADROS = 30;
const LIMITE_ERROS_AGREGADOS = 10;

function fixar(alvo: object, chave: string | symbol, valor: unknown) {
  Object.defineProperty(alvo, chave, { value: valor, enumerable: false, writable: true, configurable: true });
}

/**
 * Quadros da pilha só quando dá para separá-los da mensagem com certeza. Linha com "    at ..." pode vir da própria
 * mensagem (multilinha, "    at sint@exemplo.com (x.js:1:1)" tem o formato exato de quadro do V8), então filtrar por
 * forma não basta. O V8 monta a pilha como `nome: mensagem` (o Error.prototype.toString da hora em que a pilha é lida
 * pela primeira vez) seguido dos quadros; os quadros entram só se a pilha começa exatamente com esse cabeçalho, cru,
 * mais uma quebra de linha, e o cabeçalho é cortado inteiro. Mensagem trocada depois da pilha, pilha formatada por
 * outro, nome ou mensagem que não são texto: nenhum quadro (falha para o lado seguro). Cada quadro ainda passa pela
 * máscara de texto livre. Mantidos porque arquivo:linha é o que permite depurar a falha em production.
 */
function quadrosDaPilha(erro: Error): string[] {
  const pilha = ler(erro, "stack");
  const nome = ler(erro, "name");
  const mensagem = ler(erro, "message");
  if (typeof pilha !== "string" || (nome !== undefined && typeof nome !== "string") || (mensagem !== undefined && typeof mensagem !== "string")) return [];
  const n = nome ?? "Error";
  const m = mensagem ?? "";
  const cabecalho = n === "" ? m : m === "" ? n : `${n}: ${m}`;
  if (!pilha.startsWith(`${cabecalho}\n`)) return [];
  return pilha.slice(cabecalho.length + 1).split("\n").slice(0, LIMITE_QUADROS).filter((l) => /^ {4}at \S/.test(l)).map(mascararTextoLivre);
}

function copia(erro: Error, profundidade: number): Error {
  const resultado = Object.create(Object.getPrototypeOf(erro) ?? Error.prototype) as Error;
  const nome = identificador(ler(erro, "name"), 60) ?? "Error";
  const textoDaMensagem = ler(erro, "message");
  const mensagem = typeof textoDaMensagem === "string" ? mascararTexto(textoDaMensagem) : "";
  fixar(resultado, "name", nome);
  fixar(resultado, "message", mensagem);
  fixar(resultado, "stack", [`${nome}: ${mensagem}`, ...quadrosDaPilha(erro)].join("\n"));
  for (const campo of CAMPOS_DA_COPIA) {
    const valor = identificador(ler(erro, campo), campo === "code" ? 40 : 63);
    if (valor !== undefined) (resultado as unknown as Record<string, unknown>)[campo] = valor;
  }
  // Marca do React que os filtros do Next consultam (postpone): mantida para a cópia ser tratada igual ao original.
  const tipoReact = ler(erro, "$$typeof");
  if (typeof tipoReact === "symbol") fixar(resultado, "$$typeof", tipoReact);
  const causa = ler(erro, "cause");
  if (causa !== undefined && causa !== erro && profundidade > 1) {
    fixar(resultado, "cause", causa instanceof Error ? copia(causa, profundidade - 1) : erroParaLog(causa));
  }
  const agregados = ler(erro, "errors");
  if (Array.isArray(agregados)) {
    fixar(resultado, "errors", agregados.slice(0, LIMITE_ERROS_AGREGADOS).map((e) => (e instanceof Error && profundidade > 1 ? copia(e, profundidade - 1) : erroParaLog(e))));
  }
  return resultado;
}

/**
 * Cópia do erro que pode ir inteira ao console: mesmo protótipo (instanceof e o formatador do Next continuam valendo),
 * mesmo nome, código, digest e nomes de objeto do pg; mensagem mascarada; pilha só com os quadros; nenhuma outra
 * propriedade (detail, where, hint, internalQuery, query, parameters...). O original não é tocado. Nunca lança.
 */
export function copiaSeguraDoErro(erro: Error, profundidade = PROFUNDIDADE_CAUSA): Error {
  try {
    return copia(erro, profundidade);
  } catch {
    const ilegivel = new Error("ERRO_ILEGIVEL");
    fixar(ilegivel, "stack", "Error: ERRO_ILEGIVEL");
    return ilegivel;
  }
}

/** A forma segura em uma linha de JSON, para ir como argumento do console.error/warn. Nunca lança. */
export function erroParaLog(erro: unknown): string {
  try {
    return JSON.stringify(erroSeguro(erro));
  } catch {
    return '{"nome":"ERRO_ILEGIVEL"}';
  }
}
