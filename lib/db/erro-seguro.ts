/**
 * Erro do servidor em forma segura para o log (observabilidade 6a, 11/12/2026). O objeto cru não vai ao log: o `pg`
 * põe em `detail`, `where`, `hint` e `internalQuery` valores de coluna e trechos de SQL (ex.: `Key (email)=(...)`), e o
 * `console.error(objeto)` imprime tudo isso. NENHUMA mensagem de erro em texto livre vai ao log (r5): mensagens ecoam
 * valores de entrada, URLs com credencial e dados pessoais, e nenhuma máscara fecha todos os casos. Daqui sai só, por
 * LISTA DE PERMISSÃO com formato estrito por finalidade: nome (identificador), código (SQLSTATE ou código de
 * aplicação/Node), severidade, os nomes de objeto do schema que o Postgres manda à parte (`schema`, `table`, `column`,
 * `dataType`, `constraint`, `routine`), `syscall` de uma lista fechada (r6) e `onde`, o primeiro quadro da pilha em código do projeto reduzido a
 * `arquivo:linha` relativo. Fora do formato, omitido. Segue `cause` até 3 níveis, sem repetir objeto já visto. Nunca
 * lança: getter que lança, Proxy hostil ou valor que não é erro viram o que der para ler, no pior caso só o tipo.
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
  /** Operação de sistema do Node (`syscall`), só de uma lista fechada: separa EPIPE de leitura e de escrita. */
  syscall?: string;
  onde?: string;
  causa?: ErroSeguro;
};

export const PROFUNDIDADE_CAUSA = 3;
/** Quantos quadros da pilha são examinados à procura do primeiro em código do projeto. */
const QUADROS_EXAMINADOS = 30;

/**
 * Lista de permissão por finalidade: fora do formato, o campo não vai ao log. Valor que não é string também não.
 * Nenhum formato aceita 8 dígitos seguidos (CPF, telefone, CEP sem separador).
 */
/** SQLSTATE (5 caracteres) ou código de aplicação (FALHA_ENVIO_OTP) e de sistema do Node (EPIPE, ECONNRESET, ERR_*). */
const CODIGO = /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{2,63})$/;
/** Nome do erro: identificador JavaScript. */
const NOME_DO_ERRO = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
/** Nome de objeto do schema (tabela, coluna, restrição, tipo, rotina do Postgres). */
const NOME_DO_SCHEMA = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/;
/** Severidade do protocolo do Postgres (ERROR, FATAL, PANIC; ou a localizada, só letras). */
const SEVERIDADE = /^[A-Za-z]{1,16}$/;
/** Local no código: caminho relativo de arquivo-fonte e a linha. Sem espaço, query, `:` extra nem `..`. */
const LOCAL = /^[A-Za-z0-9_./()[\]-]{1,200}\.(?:js|ts|mjs|cjs|tsx):\d{1,7}$/;
/**
 * Operações de sistema que o Node põe em `syscall` (r6). Lista fechada e exata: `spawn git` (com o comando), caminho
 * ou qualquer outro texto não entra.
 */
const SYSCALLS = new Set([
  "read", "write", "writev", "connect", "accept", "listen", "bind", "shutdown", "close", "open", "getaddrinfo",
  "getnameinfo", "queryA", "queryAaaa", "spawn", "kill", "stat", "lstat", "fstat", "unlink", "rename", "mkdir", "rmdir",
  "scandir", "readlink", "fsync", "uv_os_homedir",
]);

function conforme(valor: unknown, formato: RegExp): string | undefined {
  return typeof valor === "string" && formato.test(valor) && !/\d{8}/.test(valor) ? valor : undefined;
}

/**
 * O texto, se estiver no formato estrito de código (SQLSTATE ou código de aplicação/Node); senão undefined. Exportado
 * para o logger de lib/log (6b-1) reusar o mesmo formato em vez de duplicar a expressão.
 */
export function codigoConforme(valor: unknown): string | undefined {
  return conforme(valor, CODIGO);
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

function raizDoProjeto(): string | undefined {
  try {
    const raiz = typeof process === "object" && typeof process.cwd === "function" ? process.cwd() : undefined;
    return typeof raiz === "string" && raiz ? raiz.replace(/\\/g, "/").replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

/** Caminho de um quadro (`file:///D:/x/y.ts`, `D:\x\y.ts`, `/x/y.js`) em forma comparável, com `/`. */
function caminhoDoQuadro(local: string): string {
  let caminho = local;
  if (caminho.startsWith("file://")) {
    caminho = caminho.slice("file://".length);
    if (/^\/[A-Za-z]:\//.test(caminho)) caminho = caminho.slice(1);
    try {
      caminho = decodeURIComponent(caminho);
    } catch {
      return "";
    }
  }
  return caminho.replace(/\\/g, "/");
}

const ABSOLUTO = /^(?:[A-Za-z]:\/|\/)/;

/**
 * Local de um quadro, já como caminho comparável. `função (local)`: o local começa no delimitador ` (` entre a função
 * e o arquivo, preservando parênteses internos do caminho (grupo de rota `app/(admin)/page.tsx`, r6); entre vários
 * ` (`, vale o primeiro cujo resto é caminho absoluto (função com parêntese no nome). Sem função, o quadro inteiro.
 */
function localDoQuadro(texto: string): string {
  if (texto.endsWith(")")) {
    for (let i = texto.indexOf(" ("); i >= 0; i = texto.indexOf(" (", i + 1)) {
      const caminho = caminhoDoQuadro(texto.slice(i + 2, -1));
      if (ABSOLUTO.test(caminho)) return caminho;
    }
  }
  return caminhoDoQuadro(texto);
}

/**
 * Primeiro quadro da pilha em código do projeto, como `arquivo:linha` relativo. Os quadros só são lidos DEPOIS do
 * cabeçalho exato `nome: mensagem` (ou, sem mensagem, `nome` ou `nome: `): a mensagem inteira é pulada, então um quadro forjado
 * dentro dela nunca vira `onde`. Cabeçalho que não confere, pilha estranha ou quadro fora do formato: omitido.
 */
function ondeNaPilha(erro: object): string | undefined {
  const pilha = ler(erro, "stack");
  const mensagem = ler(erro, "message");
  if (typeof pilha !== "string" || typeof mensagem !== "string") return undefined;
  let corpo: string;
  if (mensagem === "") {
    // Sem mensagem, o V8 escreve só `nome`; o Error.prepareStackTrace do Next em produção escreve `nome: ` (6a-2).
    const quebra = pilha.indexOf("\n");
    const cabecalho = quebra < 0 ? "" : pilha.slice(0, quebra);
    if (quebra < 0 || !NOME_DO_ERRO.test(cabecalho.endsWith(": ") ? cabecalho.slice(0, -2) : cabecalho)) return undefined;
    corpo = pilha.slice(quebra + 1);
  } else {
    // O nome não tem ": " (identificador): o primeiro ": " é o separador do cabeçalho.
    const separador = pilha.indexOf(": ");
    if (separador < 1 || !NOME_DO_ERRO.test(pilha.slice(0, separador))) return undefined;
    const inicio = separador + 2;
    if (!pilha.startsWith(mensagem + "\n", inicio)) return undefined;
    corpo = pilha.slice(inicio + mensagem.length + 1);
  }
  const raiz = raizDoProjeto();
  if (!raiz) return undefined;
  const linhas = corpo.split("\n", QUADROS_EXAMINADOS);
  for (const linha of linhas) {
    const quadro = /^\s+at (.+)$/.exec(linha);
    if (!quadro) return undefined;
    const partes = /^(.+):(\d{1,7}):\d{1,7}$/.exec(localDoQuadro(quadro[1]));
    if (!partes) continue;
    const caminho = partes[1];
    if (caminho.length <= raiz.length || caminho.slice(0, raiz.length + 1).toLowerCase() !== `${raiz}/`.toLowerCase()) continue;
    const relativo = caminho.slice(raiz.length + 1);
    if (relativo.startsWith("node_modules/") || relativo.includes("/node_modules/")) continue;
    // Primeiro quadro do projeto decide: fora do formato, nada de `onde` (não procura um "melhor").
    if (relativo.split("/").includes("..")) return undefined;
    return conforme(`${relativo}:${partes[2]}`, LOCAL);
  }
  return undefined;
}

function seguro(erro: unknown, profundidade: number, vistos: Set<unknown>): ErroSeguro {
  // Valor lançado que não é objeto: só o tipo (string lançada é texto livre e não vai ao log).
  if (erro === null || (typeof erro !== "object" && typeof erro !== "function")) return { nome: erro === null ? "null" : typeof erro };
  vistos.add(erro);
  const r: ErroSeguro = { nome: conforme(ler(erro, "name"), NOME_DO_ERRO) ?? (ehError(erro) ? "Error" : "object") };
  const codigo = conforme(ler(erro, "code"), CODIGO);
  if (codigo !== undefined) r.codigo = codigo;
  const severidade = conforme(ler(erro, "severity"), SEVERIDADE);
  if (severidade !== undefined) r.severidade = severidade;
  const campos: Array<[keyof ErroSeguro, string]> = [["schema", "schema"], ["tabela", "table"], ["coluna", "column"], ["tipoDeDado", "dataType"], ["restricao", "constraint"], ["rotina", "routine"]];
  for (const [destino, origem] of campos) {
    const valor = conforme(ler(erro, origem), NOME_DO_SCHEMA);
    if (valor !== undefined) (r as Record<string, unknown>)[destino] = valor;
  }
  const syscall = ler(erro, "syscall");
  if (typeof syscall === "string" && SYSCALLS.has(syscall)) r.syscall = syscall;
  const onde = ondeNaPilha(erro);
  if (onde !== undefined) r.onde = onde;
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
