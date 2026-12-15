import { camposDoContexto, type ContextoDaRequisicao } from "./contexto.ts";
import { OMITIDO, PREFIXOS_DECLARADOS, declaracaoDoEvento, validarChave } from "./eventos.ts";

/**
 * Logger estruturado do servidor (observabilidade 6b-1, 12/12/2026; tabela de eventos na 6b-2b, 13/12/2026). Linha
 * `<prefixo> <evento> {json}`: prefixo e evento são literais de quem chama; o JSON sai só por LISTA FECHADA de chaves,
 * declarada por evento em lib/log/eventos.ts, nunca por máscara de texto.
 *
 * - `req`, `rota` e `empresa` saem SÓ do contexto da requisição: o aberto no fluxo assíncrono (lib/log/contexto.ts) ou
 *   o passado explicitamente no parâmetro interno `contexto` (objeto ContextoDaRequisicao criado só por lib/log/rota.ts,
 *   que o usa na linha `lenta`). Se vierem nos campos do evento, são descartados: o evento não informa nem sobrescreve
 *   esses três. Com contexto, saem `req` e `rota` (se no formato estrito) e `empresa` (uuid comprovado, ou null);
 *   sem contexto, nenhum dos três aparece.
 * - Chaves do evento: só as declaradas para o par `prefixo + evento` na tabela EVENTOS (lib/log/eventos.ts), na ordem
 *   da declaração, cada uma com o validador da sua finalidade (`erro` por erroParaLog; `status` e `ms` inteiros;
 *   `metodo` lista fechada; `codigo` no formato CODIGO; `motivo` da enumeração do evento). Valor fora do validador vira
 *   `[omitido]`. QUALQUER chave não declarada é descartada (não entra na linha, nem como `[omitido]`). Evento fora da
 *   tabela sai só com o contexto. Não existe validador de texto livre: mensagem de erro nunca chega à linha.
 * - Prefixo: um dos PREFIXOS_DECLARADOS (os literais da tabela, como `[Festa]` ou `[Asaas webhook]`) ou o formato
 *   `[Kidmais …]`; fora disso, `[Kidmais log]`. Evento: minúscula inicial e até 60 caracteres de letras, dígitos,
 *   espaço, `_` e `-` (a maiúscula é aceita depois da primeira letra, como em "erro ao consultar CEP"); fora disso,
 *   `evento`.
 *
 * Evento novo: declare em lib/log/eventos.ts (o comentário de lá diz como) e chame registrar() com os mesmos literais.
 *
 * Importa só node:async_hooks (pelo contexto), lib/db/erro-seguro.ts (pela tabela) e os vizinhos de lib/log, por
 * caminho relativo com `.ts`: os crons o carregam fora do Next (`node --experimental-strip-types`), sem o alias `@/`.
 * Nunca lança.
 */

export { OMITIDO };

type Saida = (linha: string) => void;

function lerProprio(campos: object, chave: string): { tem: boolean; valor?: unknown } {
  if (!Object.prototype.hasOwnProperty.call(campos, chave)) return { tem: false };
  return { tem: true, valor: (campos as Record<string, unknown>)[chave] };
}

/**
 * Objeto JSON seguro da linha: `req` e `rota` do contexto, as chaves declaradas para `prefixo + evento` (na ordem da
 * declaração) e `empresa` do contexto. `contexto` é interno (lib/log/rota.ts); sem ele, vale o contexto aberto.
 */
export function camposSeguros(
  prefixo: string,
  evento: string,
  campos: unknown,
  contexto?: ContextoDaRequisicao,
): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  let doContexto: Record<string, string> | null = null;
  try {
    doContexto = contexto ? camposDoContexto(contexto) : camposDoContexto();
  } catch {
    doContexto = null;
  }
  if (doContexto?.req) saida.req = doContexto.req;
  if (doContexto?.rota) saida.rota = doContexto.rota;
  const declaracao = declaracaoDoEvento(prefixo, evento);
  const objeto = campos !== null && typeof campos === "object" && !Array.isArray(campos) ? campos : null;
  if (declaracao && objeto) {
    for (const chave of declaracao.chaves) {
      try {
        const lido = lerProprio(objeto, chave);
        if (lido.tem) saida[chave] = validarChave(chave, lido.valor, declaracao);
      } catch {
        saida[chave] = OMITIDO;
      }
    }
  }
  if (doContexto) saida.empresa = doContexto.empresa ?? null;
  return saida;
}

/** Prefixo `[Kidmais algo]` (os demais só pela lista declarada) e evento `palavra` ou `palavras com espaço`. */
const PREFIXO = /^\[Kidmais [A-Za-zÀ-ÿ0-9 _-]{1,40}\]$/;
const EVENTO = /^[a-zà-ÿ][A-Za-zÀ-ÿ0-9 _-]{0,59}$/;

function prefixoAceito(prefixo: unknown): prefixo is string {
  return typeof prefixo === "string" && (PREFIXOS_DECLARADOS.has(prefixo) || PREFIXO.test(prefixo));
}

/** A linha inteira. Prefixo ou evento fora do formato viram marcadores fixos (e sem campos). Nunca lança. */
export function linhaDeLog(prefixo: string, evento: string, campos?: unknown, contexto?: ContextoDaRequisicao): string {
  let p = "[Kidmais log]";
  let e = "evento";
  try {
    if (prefixoAceito(prefixo)) p = prefixo;
    if (typeof evento === "string" && EVENTO.test(evento)) e = evento;
    return `${p} ${e} ${JSON.stringify(camposSeguros(p, e, campos, contexto))}`;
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
