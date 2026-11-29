/**
 * Data civil da baixa. A baixa manual grava a data escolhida à meia-noite UTC; esse instante exato é a própria data.
 * Qualquer outro é um horário real e vale a data de Brasília. Só vale para `recebido_em` (e para o instante do Pix do
 * sinal da pré-reserva, que vira o `recebido_em` da baixa PRE_RESERVA): estorno e devolução gravam horário real, e
 * meia-noite UTC neles é 21:00 de Brasília do dia anterior.
 */
export function dataCivilSql(coluna: string) {
  return `(CASE WHEN ${coluna} = (date_trunc('day', ${coluna} AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    THEN (${coluna} AT TIME ZONE 'UTC')::date
    ELSE (${coluna} AT TIME ZONE 'America/Sao_Paulo')::date END)`;
}
