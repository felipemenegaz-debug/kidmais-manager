/**
 * M02-F1c.1 r3 (P2 do Astra): festas em horário repetido ou inexistente de America/Sao_Paulo, com os instantes que o
 * `AT TIME ZONE` do PostgreSQL dá (a convenção do comando de vaga da F1). Os mesmos casos servem ao teste unitário
 * (regra-calculo.test.ts) e ao teste no PostgreSQL descartável (regra.postgres.test.ts), que confere estes instantes
 * contra o banco.
 *
 * - 17/02/2019 00:00 -02 virou 16/02/2019 23:00 -03: das 23:00 às 23:59 do dia 16 cada horário ocorre duas vezes; o
 *   PostgreSQL fica com a ocorrência posterior (-03).
 * - 04/11/2018 00:00 -03 virou 01:00 -02: das 00:00 às 00:59 do dia 4 nenhum horário existe; o PostgreSQL usa o desvio de
 *   antes da mudança (-03).
 */
export type CasoFuso = { nome: string; data: string; horaInicio: string; horaFim: string; inicio: string; fim: string };

export const CASOS_FUSO: CasoFuso[] = [
  { nome: "caso do Astra: começa em horário repetido", data: "2019-02-16", horaInicio: "23:30", horaFim: "01:00", inicio: "2019-02-17T02:30:00.000Z", fim: "2019-02-17T04:00:00.000Z" },
  { nome: "começa no primeiro minuto repetido e termina no último", data: "2019-02-16", horaInicio: "23:00", horaFim: "23:59", inicio: "2019-02-17T02:00:00.000Z", fim: "2019-02-17T02:59:00.000Z" },
  { nome: "termina em horário repetido", data: "2019-02-16", horaInicio: "22:00", horaFim: "23:30", inicio: "2019-02-17T00:00:00.000Z", fim: "2019-02-17T02:30:00.000Z" },
  { nome: "início e fim inexistentes (00:00 a 00:59)", data: "2018-11-04", horaInicio: "00:00", horaFim: "00:59", inicio: "2018-11-04T03:00:00.000Z", fim: "2018-11-04T03:59:00.000Z" },
  { nome: "começa em horário inexistente", data: "2018-11-04", horaInicio: "00:30", horaFim: "02:00", inicio: "2018-11-04T03:30:00.000Z", fim: "2018-11-04T04:00:00.000Z" },
  { nome: "termina em horário inexistente", data: "2018-11-03", horaInicio: "23:30", horaFim: "00:30", inicio: "2018-11-04T02:30:00.000Z", fim: "2018-11-04T03:30:00.000Z" },
  { nome: "horário comum, sem mudança de fuso", data: "2026-12-19", horaInicio: "22:00", horaFim: "02:00", inicio: "2026-12-20T01:00:00.000Z", fim: "2026-12-20T05:00:00.000Z" },
];
