import { createHash } from "node:crypto";
import {
  definirObservadorDeConsulta,
  type ConsultaLenta,
  type EsperaPorConexao,
  type ObservadorDeConsulta,
} from "../db/observador-de-consulta.ts";
import { TIPOS_DE_CONSULTA } from "./eventos.ts";
import { registrar } from "./registro.ts";

/**
 * Linhas da consulta lenta do web (observabilidade 6c-1, 15/12/2026). O instrumentation.ts instala o observador uma vez
 * por processo (runtime nodejs); lib/db/postgres.ts o chama a partir de LIMIAR_CONSULTA_LENTA_MS (500 ms):
 *
 *   [db] consulta lenta {req, rota, ms, via, tipo, consulta, resultado, empresa}
 *   [db] espera por conexão {req, rota, ms, via, empresa}
 *
 * `req`, `rota` e `empresa` vêm do contexto da requisição (lib/log/contexto.ts), quando houver. `tipo` é a primeira
 * palavra do SQL numa lista fechada; `consulta` são os 12 primeiros hexadecimais do SHA-256 do texto do SQL (agrupa a
 * mesma consulta sem mostrá-la), calculados só quando passou do limiar. Nunca o SQL, parâmetros nem mensagem de erro.
 * Import relativo com `.ts`, como lib/log/registro.ts. Nunca lança.
 */

export type TipoDeConsulta = (typeof TIPOS_DE_CONSULTA)[number];

const COMANDOS_COM_TIPO: ReadonlySet<string> = new Set(TIPOS_DE_CONSULTA.filter((t) => t !== "outro"));

/** Posição logo depois do comentário de bloco que começa em 0 (o PostgreSQL aninha blocos); -1 se não fecha. */
function fimDoBloco(sql: string): number {
  let profundidade = 0;
  for (const marca of sql.matchAll(/\/\*|\*\//g)) {
    profundidade += marca[0] === "/*" ? 1 : -1;
    if (profundidade === 0) return marca.index + 2;
  }
  return -1;
}

/**
 * Primeira palavra do SQL depois de espaços e comentários iniciais, como o PostgreSQL os lê (`-- ...` até CR ou LF;
 * `/* ... *\/` aninhável); fora da lista, `outro`.
 */
export function tipoDaConsulta(sql: unknown): TipoDeConsulta {
  try {
    if (typeof sql !== "string") return "outro";
    let resto = sql;
    for (;;) {
      const antes = resto;
      resto = resto.replace(/^\s+/, "");
      if (resto.startsWith("--")) {
        const fim = resto.search(/[\r\n]/);
        resto = fim < 0 ? "" : resto.slice(fim + 1);
      } else if (resto.startsWith("/*")) {
        const fim = fimDoBloco(resto);
        if (fim < 0) return "outro";
        resto = resto.slice(fim);
      }
      if (resto === antes) break;
    }
    const palavra = /^[A-Za-z]+/.exec(resto)?.[0]?.toUpperCase() ?? "";
    // A palavra precisa terminar ali (SELECTX não é SELECT).
    if (/^[A-Za-z0-9_$]/.test(resto.slice(palavra.length))) return "outro";
    return COMANDOS_COM_TIPO.has(palavra) ? (palavra as TipoDeConsulta) : "outro";
  } catch {
    return "outro";
  }
}

/** 12 primeiros hexadecimais do SHA-256 (UTF-8) do texto do SQL. */
export function hashDaConsulta(sql: string): string {
  return createHash("sha256").update(sql, "utf8").digest("hex").slice(0, 12);
}

export function registrarConsultaLenta(consulta: ConsultaLenta, saida?: (linha: string) => void): void {
  try {
    registrar(
      "[db]",
      "consulta lenta",
      {
        ms: Math.round(consulta.ms),
        via: consulta.via,
        tipo: tipoDaConsulta(consulta.sql),
        consulta: hashDaConsulta(String(consulta.sql)),
        resultado: consulta.resultado,
      },
      "aviso",
      saida,
    );
  } catch {
    // O log nunca muda a consulta.
  }
}

export function registrarEsperaPorConexao(espera: EsperaPorConexao, saida?: (linha: string) => void): void {
  try {
    registrar("[db]", "espera por conexão", { ms: Math.round(espera.ms), via: espera.via }, "aviso", saida);
  } catch {
    // O log nunca muda a obtenção da conexão.
  }
}

/** O observador que o instrumentation.ts instala (lib/db/observador-de-consulta.ts). */
export const OBSERVADOR_DE_CONSULTA_LENTA: ObservadorDeConsulta = Object.freeze({
  consultaLenta: (consulta: ConsultaLenta) => registrarConsultaLenta(consulta),
  esperaPorConexao: (espera: EsperaPorConexao) => registrarEsperaPorConexao(espera),
});

/** Instala o observador do processo. Nunca lança. */
export function instalarObservadorDeConsultaLenta(): void {
  definirObservadorDeConsulta(OBSERVADOR_DE_CONSULTA_LENTA);
}
