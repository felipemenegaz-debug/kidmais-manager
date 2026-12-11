/**
 * Erro do servidor em forma segura para o log (observabilidade 6a, 11/12/2026). O objeto cru não vai ao log: o `pg`
 * põe em `detail`, `where`, `hint` e `internalQuery` valores de coluna e trechos de SQL (ex.: `Key (email)=(...)`), e o
 * `console.error(objeto)` imprime tudo isso. Daqui sai só, por LISTA DE PERMISSÃO com formato estrito por finalidade:
 * nome (identificador), código (SQLSTATE ou código de aplicação/Node), severidade e os nomes de objeto do schema que o
 * Postgres manda à parte (`schema`, `table`, `column`, `dataType`, `constraint`, `routine`); fora do formato, omitido.
 * Erro do Postgres (código SQLSTATE) NÃO leva a mensagem ao log: várias classes ecoam o valor de entrada. Nos demais, a
 * mensagem vai curta, com e-mail, sequências longas de dígitos (CPF, telefone, CEP), valor citado e URL com query ou
 * credencial mascarados antes do corte, e trecho entre aspas aberto pelo corte descartado. Segue `cause` até 3 níveis,
 * sem repetir objeto já visto. Nunca lança: getter que lança, Proxy hostil ou valor que não é erro viram o que der para
 * ler, no pior caso só o tipo.
 *
 * Mora em lib/db (infraestrutura, junto de errors.ts) e não importa nada: o pool usa direto, e app/ e os demais
 * módulos usam pelo reexport de lib/http/erros-do-servidor.ts (app/ importar lib/db/** conta como banco fora de lib/).
 */

export type ErroSeguro = {
  nome: string;
  codigo?: string;
  severidade?: string;
  schema?: string;
  tabela?: string;
  coluna?: string;
  tipoDeDado?: string;
  restricao?: string;
  rotina?: string;
  mensagem?: string;
  causa?: ErroSeguro;
};

export const LIMITE_MENSAGEM = 200;
export const PROFUNDIDADE_CAUSA = 3;
/** Teto do texto que passa pelas máscaras (custo das expressões); o corte final é LIMITE_MENSAGEM. */
const LIMITE_ENTRADA = 1_000;

/**
 * Lista de permissão por finalidade (r4): fora do formato, o campo não vai ao log. Valor que não é string também não.
 * Nenhum formato aceita 8 dígitos seguidos (CPF, telefone, CEP sem separador) nem ponto, hífen, barra ou espaço.
 */
const SQLSTATE = /^[0-9A-Z]{5}$/;
/** Código de aplicação (FALHA_ENVIO_OTP, PRE_RESERVA_INDISPONIVEL) e de sistema do Node (ECONNRESET, ERR_*). */
const CODIGO_DA_APLICACAO = /^[A-Z][A-Z0-9_]{2,63}$/;
/** Nome do erro: identificador JavaScript. */
const NOME_DO_ERRO = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
/** Nome de objeto do schema (tabela, coluna, restrição, tipo, rotina do Postgres). */
const NOME_DO_SCHEMA = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/;
/** Severidade do protocolo do Postgres (ERROR, FATAL, PANIC; ou a localizada, só letras). */
const SEVERIDADE = /^[A-Za-z]{1,16}$/;

function conforme(valor: unknown, formato: RegExp): string | undefined {
  return typeof valor === "string" && formato.test(valor) && !/\d{8}/.test(valor) ? valor : undefined;
}

/** Lê uma propriedade sem deixar getter ou Proxy lançar. */
function ler(alvo: unknown, chave: string): unknown {
  if (alvo === null || (typeof alvo !== "object" && typeof alvo !== "function")) return undefined;
  try {
    return (alvo as Record<string, unknown>)[chave];
  } catch {
    return undefined;
  }
}

/** `instanceof Error` sem deixar Proxy (getPrototypeOf) ou Proxy revogado lançar. */
function ehError(valor: unknown): boolean {
  try {
    return valor instanceof Error;
  } catch {
    return false;
  }
}

/** Corta a partir de uma aspa que ficou aberta (número ímpar de aspas): o valor citado nunca sai pela metade. */
function semAspaAberta(texto: string): string {
  const aspas = texto.split('"').length - 1;
  return aspas % 2 === 0 ? texto : texto.slice(0, texto.lastIndexOf('"')) + '"<valor>"';
}

/**
 * Texto livre para o log (só de erro que NÃO é do Postgres): mascara antes de cortar, para nunca sobrar meio e-mail ou
 * meio CPF; o trecho entre aspas que o corte deixar aberto sai inteiro.
 */
export function mascararTexto(valor: string, max = LIMITE_MENSAGEM): string {
  const mascarado = semAspaAberta(valor.slice(0, LIMITE_ENTRADA))
    // Todo separador de espaço (U+00A0, U+202F, U+2000–U+200A...) e os de largura zero viram espaço comum antes das
    // máscaras: senão "98765<U+00A0>4321" escaparia da máscara de números.
    .replace(/[\s​-‍⁠]+/g, " ")
    // URL: credencial (usuario:senha@) e query/fragmento saem; esquema, host e caminho ficam (dígitos longos caem abaixo).
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1<credencial>@")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#][^\s]*/gi, "$1?<query>")
    // E-mail com a parte local entre aspas ("ana maria"@exemplo.com), antes da forma comum.
    .replace(/"[^"\n]{0,64}"@[^\s@"'<>()]+/g, "<email>")
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, "<email>")
    // Valor citado depois de dois-pontos (forma das mensagens de entrada inválida). Identificador citado fica.
    .replace(/: "[^"]*"/g, ': "<valor>"')
    // 8 ou mais dígitos, com ou sem separador (CPF, CNPJ, telefone, CEP, cartão); hífens tipográficos contam.
    .replace(/\+?\d[\d.\-‐-―/() ]*\d/g, (trecho) => (trecho.replace(/\D/g, "").length >= 8 ? "<numero>" : trecho))
    .replace(/\s+/g, " ")
    .trim();
  // Aspa aberta pelo corte: o trecho sai e entra o marcador `"<valor>"` (no máximo max + 9 caracteres).
  return semAspaAberta(mascarado.slice(0, max));
}

function seguro(erro: unknown, profundidade: number, vistos: Set<unknown>): ErroSeguro {
  if (erro === null || (typeof erro !== "object" && typeof erro !== "function")) {
    // Valor lançado que não é objeto: string vira mensagem mascarada; o resto, só o tipo.
    const mensagem = typeof erro === "string" ? mascararTexto(erro) : "";
    return mensagem ? { nome: typeof erro, mensagem } : { nome: erro === null ? "null" : typeof erro };
  }
  vistos.add(erro);
  const r: ErroSeguro = { nome: conforme(ler(erro, "name"), NOME_DO_ERRO) ?? (ehError(erro) ? "Error" : "object") };
  const codigo = ler(erro, "code");
  // Erro do Postgres (SQLSTATE): a mensagem NÃO vai ao log. Várias classes (22xxx, 23xxx...) ecoam o valor de entrada.
  const sqlstate = conforme(codigo, SQLSTATE);
  const codigoSeguro = sqlstate ?? conforme(codigo, CODIGO_DA_APLICACAO);
  if (codigoSeguro !== undefined) r.codigo = codigoSeguro;
  const severidade = conforme(ler(erro, "severity"), SEVERIDADE);
  if (severidade !== undefined) r.severidade = severidade;
  const campos: Array<[keyof ErroSeguro, string]> = [["schema", "schema"], ["tabela", "table"], ["coluna", "column"], ["tipoDeDado", "dataType"], ["restricao", "constraint"], ["rotina", "routine"]];
  for (const [destino, origem] of campos) {
    const valor = conforme(ler(erro, origem), NOME_DO_SCHEMA);
    if (valor !== undefined) (r as Record<string, unknown>)[destino] = valor;
  }
  if (sqlstate === undefined) {
    const mensagem = ler(erro, "message");
    if (typeof mensagem === "string" && mensagem.trim()) {
      const texto = mascararTexto(mensagem);
      if (texto) r.mensagem = texto;
    }
  }
  const causa = ler(erro, "cause");
  if (causa !== undefined && !vistos.has(causa) && profundidade > 1) r.causa = seguro(causa, profundidade - 1, vistos);
  return r;
}

/** Forma segura do erro (objeto). Nunca lança. */
export function erroSeguro(erro: unknown, profundidade = PROFUNDIDADE_CAUSA): ErroSeguro {
  try {
    return seguro(erro, profundidade, new Set());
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
