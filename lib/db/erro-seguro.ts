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

/** A forma segura em uma linha de JSON, para ir como argumento do console.error/warn. Nunca lança. */
export function erroParaLog(erro: unknown): string {
  try {
    return JSON.stringify(erroSeguro(erro));
  } catch {
    return '{"nome":"ERRO_ILEGIVEL"}';
  }
}
