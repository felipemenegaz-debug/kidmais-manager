import type { DbExecutor, DbQueryResult } from "./contracts.ts";

/**
 * Sondagem de catálogo: "a função/tabela X existe?", sem parâmetros e sem ler dado de empresa. Só estas formas exatas
 * (uma única to_regprocedure/to_regclass com nome literal) são reaproveitadas; qualquer outra consulta vai ao banco.
 */
const SONDAGEM_DE_CATALOGO = /^SELECT to_reg(?:procedure|class)\('[A-Za-z0-9_.(), ]+'\) IS NOT NULL AS [a-z0-9_]+$/;

/**
 * U2r passo 1 (01/12/2026): a sondagem da agenda por unidade lê numa ida só a 062 (agenda por escopo) e a 139
 * (regime de unidades). Reconhecida pelo texto EXATO (não por padrão), para a Agenda continuar com as mesmas idas ao
 * banco de antes. `instalada` fica por último: quem só procura a 062 continua achando "...AS instalada" no fim.
 */
export const SONDAGEM_AGENDA_UNIDADES =
  "SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL AS regime, to_regprocedure('public.kidmais062_ocupacoes_escopo(date,date)') IS NOT NULL AS instalada";

export function ehSondagemDeCatalogo(sql: string, params?: readonly unknown[]): boolean {
  return !params?.length && (SONDAGEM_DE_CATALOGO.test(sql) || sql === SONDAGEM_AGENDA_UNIDADES);
}

/**
 * Agenda lenta F1 (23/11/2026): dentro de UMA requisição de leitura, a mesma sondagem de catálogo (062, 094, 133,
 * pré-reserva…) era repetida até 7 vezes, cada uma uma ida ao banco. Este executor guarda a resposta da primeira e
 * devolve a mesma às seguintes. Vale só para o executor devolvido (uma requisição): nada fica entre requisições, e uma
 * migration aplicada passa a valer na requisição seguinte, como antes. Use só em leitura: sem DDL no meio, o catálogo
 * visto pela transação não muda até o fim dela.
 */
export function comSondagensDeCatalogoReutilizadas(executor: DbExecutor): DbExecutor {
  const lidas = new Map<string, Promise<DbQueryResult<object>>>();
  return {
    query<Row extends object>(sql: string, params?: readonly unknown[]) {
      if (!ehSondagemDeCatalogo(sql, params)) return executor.query<Row>(sql, params);
      const lida = lidas.get(sql);
      if (lida) return lida as Promise<DbQueryResult<Row>>;
      const consulta = executor.query<Row>(sql, params);
      lidas.set(sql, consulta);
      // Falha não fica guardada: a próxima chamada tenta de novo (e a transação abortada responde o próprio erro).
      consulta.catch(() => { if (lidas.get(sql) === consulta) lidas.delete(sql); });
      return consulta;
    },
  };
}
