import { erroParaLog } from "../db/erro-seguro.ts";
import { camposDoContexto, ehMetodoHttp, type ContextoDaRequisicao } from "./contexto.ts";

/**
 * Logger estruturado do servidor (observabilidade 6b-1, 12/12/2026). Linha `<prefixo> <evento> {json}`: prefixo e
 * evento são literais de quem chama; o JSON sai só por LISTA FECHADA de chaves, nunca por máscara de texto.
 *
 * - `req`, `rota` e `empresa` saem SÓ do contexto da requisição: o aberto no fluxo assíncrono (lib/log/contexto.ts) ou
 *   o passado explicitamente no parâmetro interno `contexto` (objeto ContextoDaRequisicao criado só por lib/log/rota.ts,
 *   que o usa na linha `lenta`). Se vierem nos campos do evento, são descartados: o evento não informa nem sobrescreve
 *   esses três. Com contexto, saem `req` e `rota` (se no formato estrito) e `empresa` (uuid comprovado, ou null);
 *   sem contexto, nenhum dos três aparece.
 * - Chaves aceitas do evento na 6b-1: `metodo` (lista fechada, ou null), `status` e `ms` (inteiros, ou null) e `erro`
 *   (saída de erroParaLog, nunca texto livre). Valor fora da finalidade da chave vira `[omitido]`. QUALQUER outra chave
 *   é descartada (não entra na linha, nem como `[omitido]`): id de usuário, id de sessão, e-mail, caminho, texto livre.
 *   Eventos futuros (6b-2) declaram as suas chaves numa tabela por evento, cada uma com a validação da sua finalidade;
 *   nunca um campo de nome qualquer.
 *
 * Importa só node:async_hooks (pelo contexto) e lib/db/erro-seguro.ts, por caminho relativo com `.ts`: os crons o
 * carregam fora do Next (`node --experimental-strip-types`), sem o alias `@/`. Nunca lança.
 */

export const OMITIDO = "[omitido]";

type Saida = (linha: string) => void;

/** As chaves do evento aceitas na 6b-1, na ordem em que saem, cada uma com a validação da sua finalidade. */
const CHAVES_DO_EVENTO: ReadonlyArray<readonly [string, (valor: unknown) => unknown]> = [
  ["metodo", (valor) => (ehMetodoHttp(valor) ? valor : valor === null ? null : OMITIDO)],
  ["status", (valor) => (Number.isSafeInteger(valor) ? valor : valor === null ? null : OMITIDO)],
  ["ms", (valor) => (Number.isSafeInteger(valor) ? valor : valor === null ? null : OMITIDO)],
  ["erro", (valor) => JSON.parse(erroParaLog(valor))],
];

function lerProprio(campos: object, chave: string): { tem: boolean; valor?: unknown } {
  if (!Object.prototype.hasOwnProperty.call(campos, chave)) return { tem: false };
  return { tem: true, valor: (campos as Record<string, unknown>)[chave] };
}

/**
 * Objeto JSON seguro da linha: `req` e `rota` do contexto, as chaves aceitas do evento (na ordem fixa de
 * CHAVES_DO_EVENTO) e `empresa` do contexto. `contexto` é interno (lib/log/rota.ts); sem ele, vale o contexto aberto.
 */
export function camposSeguros(campos: unknown, contexto?: ContextoDaRequisicao): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  let doContexto: Record<string, string> | null = null;
  try {
    doContexto = contexto ? camposDoContexto(contexto) : camposDoContexto();
  } catch {
    doContexto = null;
  }
  if (doContexto?.req) saida.req = doContexto.req;
  if (doContexto?.rota) saida.rota = doContexto.rota;
  const objeto = campos !== null && typeof campos === "object" && !Array.isArray(campos) ? campos : null;
  if (objeto) {
    for (const [chave, validar] of CHAVES_DO_EVENTO) {
      try {
        const lido = lerProprio(objeto, chave);
        if (lido.tem) saida[chave] = validar(lido.valor);
      } catch {
        saida[chave] = OMITIDO;
      }
    }
  }
  if (doContexto) saida.empresa = doContexto.empresa ?? null;
  return saida;
}

/** Prefixo `[Kidmais algo]` e evento `palavra` ou `palavras com espaço` (literais de código). */
const PREFIXO = /^\[Kidmais [A-Za-zÀ-ÿ0-9 _-]{1,40}\]$/;
const EVENTO = /^[a-zà-ÿ][a-zà-ÿ0-9 _-]{0,59}$/;

/** A linha inteira. Prefixo ou evento fora do formato viram marcadores fixos. Nunca lança. */
export function linhaDeLog(prefixo: string, evento: string, campos?: unknown, contexto?: ContextoDaRequisicao): string {
  const p = typeof prefixo === "string" && PREFIXO.test(prefixo) ? prefixo : "[Kidmais log]";
  const e = typeof evento === "string" && EVENTO.test(evento) ? evento : "evento";
  try {
    return `${p} ${e} ${JSON.stringify(camposSeguros(campos, contexto))}`;
  } catch {
    return `${p} ${e} {}`;
  }
}

/**
 * Emite a linha. A saída padrão chama console.warn/console.error/console.info no momento do uso (não os guarda nem os
 * embrulha). `contexto` é interno: só lib/log/rota.ts o passa (o contexto capturado pelo invólucro, na linha `lenta`).
 * Nunca lança: falha do logger nunca derruba quem chamou.
 */
export function registrar(
  prefixo: string,
  evento: string,
  campos?: unknown,
  nivel: "info" | "aviso" | "erro" = "aviso",
  saida?: Saida,
  contexto?: ContextoDaRequisicao,
): void {
  try {
    const linha = linhaDeLog(prefixo, evento, campos, contexto);
    if (saida) saida(linha);
    else if (nivel === "erro") console.error(linha);
    else if (nivel === "info") console.info(linha);
    else console.warn(linha);
  } catch {
    // O log nunca muda o fluxo.
  }
}
