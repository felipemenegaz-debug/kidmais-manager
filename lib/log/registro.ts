import { codigoConforme, erroParaLog } from "../db/erro-seguro.ts";
import { camposDoContexto, ehIdDeRequisicao, ehMetodoHttp, ehModeloDeRota, ehUuid } from "./contexto.ts";

/**
 * Logger estruturado do servidor (observabilidade 6b-1, 12/12/2026). Linha `<prefixo> <evento> {json}`: prefixo e
 * evento são literais de quem chama; o JSON sai só por LISTA DE PERMISSÃO, nunca por máscara de texto.
 *
 * - Campos conhecidos: `req` (id da requisição), `rota` (modelo literal), `metodo` (lista fechada), `status` e `ms`
 *   (inteiros), `empresa` (uuid estrito) e `erro` (saída de erroParaLog, nunca texto livre).
 * - Demais campos do evento: só número finito, booleano, null ou texto no formato estrito de código já usado em
 *   lib/db/erro-seguro.ts (SQLSTATE ou código de aplicação, sem 8 dígitos seguidos). Qualquer outra coisa (texto livre,
 *   e-mail, caminho concreto, objeto, lista) vira `[omitido]`.
 * - O contexto da requisição aberto (lib/log/contexto.ts) entra sozinho: `req`, `rota`, `empresa`.
 *
 * Importa só node:async_hooks (pelo contexto) e lib/db/erro-seguro.ts, por caminho relativo com `.ts`: os crons o
 * carregam fora do Next (`node --experimental-strip-types`), sem o alias `@/`. Nunca lança.
 */

export const OMITIDO = "[omitido]";

type Saida = (linha: string) => void;

const NOME_DE_CAMPO = /^[a-z][A-Za-z0-9]{0,31}$/;
const CAMPOS_PROPRIOS = new Set(["req", "rota", "metodo", "status", "ms", "empresa", "erro"]);

function campoProprio(nome: string, valor: unknown): unknown {
  switch (nome) {
    case "req":
      return ehIdDeRequisicao(valor) ? valor : OMITIDO;
    case "rota":
      return ehModeloDeRota(valor) ? valor : OMITIDO;
    case "metodo":
      return ehMetodoHttp(valor) ? valor : OMITIDO;
    case "status":
    case "ms":
      return Number.isSafeInteger(valor) ? valor : valor === null ? null : OMITIDO;
    case "empresa":
      return ehUuid(valor) ? valor : valor === null ? null : OMITIDO;
    case "erro":
      return JSON.parse(erroParaLog(valor));
    default:
      return OMITIDO;
  }
}

function campoDoEvento(valor: unknown): unknown {
  if (valor === null || typeof valor === "boolean") return valor;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : OMITIDO;
  return codigoConforme(valor) ?? OMITIDO;
}

/**
 * Objeto JSON seguro da linha: os campos do evento, na ordem dada, e depois o que faltar do contexto aberto (`req`,
 * `rota`, `empresa`). Campo do contexto já informado pelo evento não se repete; ambos passam pelo mesmo formato estrito.
 */
export function camposSeguros(campos: unknown): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  let chaves: string[] = [];
  try {
    chaves = campos !== null && typeof campos === "object" && !Array.isArray(campos) ? Object.keys(campos) : [];
  } catch {
    chaves = [];
  }
  for (const chave of chaves.slice(0, 32)) {
    try {
      if (!NOME_DE_CAMPO.test(chave)) continue;
      if (Object.prototype.hasOwnProperty.call(saida, chave)) continue;
      const valor = (campos as Record<string, unknown>)[chave];
      saida[chave] = CAMPOS_PROPRIOS.has(chave) ? campoProprio(chave, valor) : campoDoEvento(valor);
    } catch {
      saida[chave] = OMITIDO;
    }
  }
  try {
    const contexto = camposDoContexto();
    if (contexto) for (const [chave, valor] of Object.entries(contexto)) if (!Object.prototype.hasOwnProperty.call(saida, chave)) saida[chave] = valor;
  } catch {
    // Sem contexto, segue.
  }
  return saida;
}

/** Prefixo `[Kidmais algo]` e evento `palavra` ou `palavras com espaço` (literais de código). */
const PREFIXO = /^\[Kidmais [A-Za-zÀ-ÿ0-9 _-]{1,40}\]$/;
const EVENTO = /^[a-zà-ÿ][a-zà-ÿ0-9 _-]{0,59}$/;

/** A linha inteira. Prefixo ou evento fora do formato viram marcadores fixos. Nunca lança. */
export function linhaDeLog(prefixo: string, evento: string, campos?: unknown): string {
  const p = typeof prefixo === "string" && PREFIXO.test(prefixo) ? prefixo : "[Kidmais log]";
  const e = typeof evento === "string" && EVENTO.test(evento) ? evento : "evento";
  try {
    return `${p} ${e} ${JSON.stringify(camposSeguros(campos))}`;
  } catch {
    return `${p} ${e} {}`;
  }
}

/**
 * Emite a linha. A saída padrão chama console.warn/console.error/console.info no momento do uso (não os guarda nem os
 * embrulha). Nunca lança: falha do logger nunca derruba quem chamou.
 */
export function registrar(prefixo: string, evento: string, campos?: unknown, nivel: "info" | "aviso" | "erro" = "aviso", saida?: Saida): void {
  try {
    const linha = linhaDeLog(prefixo, evento, campos);
    if (saida) saida(linha);
    else if (nivel === "erro") console.error(linha);
    else if (nivel === "info") console.info(linha);
    else console.warn(linha);
  } catch {
    // O log nunca muda o fluxo.
  }
}
