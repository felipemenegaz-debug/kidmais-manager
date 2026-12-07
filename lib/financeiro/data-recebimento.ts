/**
 * Data civil dos lançamentos do Financeiro, compartilhada com quem lê recebimentos fora dele (conversão por campanha):
 * a MESMA expressão em todo lugar, para um recebimento nunca cair num dia no Financeiro e em outro numa leitura comercial.
 */

/** Data de Brasília de um horário real (estorno confirmado, devolução concluída). Não depende do timezone da sessão. */
export function dataBrasiliaSql(coluna: string) {
  return `(${coluna} AT TIME ZONE 'America/Sao_Paulo')::date`;
}

/**
 * Data civil da baixa. A baixa manual grava a data escolhida à meia-noite UTC; esse instante exato é a própria data.
 * Qualquer outro é um horário real e vale a data de Brasília. Só vale para `recebido_em`: estorno e devolução
 * gravam horário real, e meia-noite UTC neles é 21:00 de Brasília do dia anterior.
 */
export function dataCivilSql(coluna: string) {
  return `(CASE WHEN ${coluna} = (date_trunc('day', ${coluna} AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    THEN (${coluna} AT TIME ZONE 'UTC')::date
    ELSE (${coluna} AT TIME ZONE 'America/Sao_Paulo')::date END)`;
}

/**
 * A baixa do sinal da pré-reserva grava o instante real do Pix, nunca uma data escolhida: vale sempre a data de Brasília,
 * mesmo à meia-noite UTC, a mesma do sinal enquanto previsto. Ela é reconhecida pelo que o serviço de pagamento grava ao
 * aplicar o sinal: Pix, origem PRE_RESERVA no metadata e a chave inteira PRE_RESERVA:<contrato do próprio pagamento>.
 * Só a chave não basta, porque a API de recebimentos já aceitou chave enviada pelo cliente.
 * `rec` é o alias de pagamento_recebimentos e `ver` o de contrato_versoes (ligado por pagamentos).
 */
export function sqlBaixaSinalPreReserva(rec = "rec", ver = "ver") {
  return `(${rec}.meio_pagamento = 'PIX' AND ${rec}.metadata_provedor->>'origem' = 'PRE_RESERVA'
  AND ${rec}.chave_idempotencia = 'PRE_RESERVA:' || ${ver}.contrato_id::text)`;
}

/** Data civil de um recebimento (date): a do Financeiro (resumo, fluxo de caixa, extrato e conversão por campanha). */
export function sqlDataRecebimento(rec = "rec", ver = "ver") {
  return `(CASE WHEN ${sqlBaixaSinalPreReserva(rec, ver)} THEN ${dataBrasiliaSql(`${rec}.recebido_em`)}
  ELSE ${dataCivilSql(`${rec}.recebido_em`)} END)`;
}
