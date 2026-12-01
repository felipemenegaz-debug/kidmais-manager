/**
 * Interrupção do Fundador (decisão de Felipe em 01/12/2026, Termos 2026-12-01-termos): os 20% do 13º mês em diante valem
 * só enquanto a assinatura continuar sem interrupção. Interrupção é o encerramento da assinatura (cancelamento ou falta de
 * pagamento); quem volta usa a MESMA concessão (o gatilho da 074a deixa reaproveitá-la até o fim dos 12 meses), mantém os
 * 40% até esse fim e, depois, paga o preço do plano. Atraso pago antes do encerramento não cria contratação nova e não é
 * interrupção.
 *
 * Sinal persistido, sem migration: a contratação `alias` é recontratação quando outra contratação CONFIRMADA da mesma
 * empresa e da mesma concessão foi confirmada antes dela (ou, se `alias` ainda está em aberto, a qualquer momento). Não
 * existe troca de plano nem nova contratação com a assinatura ativa, então uma segunda contratação confirmada só nasce
 * depois de um encerramento. A formalização de CPF para CNPJ é conduzida pelo atendimento e não é interrupção: se um dia
 * ela criar contratação nova, este sinal precisa ser revisto.
 */
export const sqlRecontratada = (alias: string) => `EXISTS (SELECT 1 FROM assinatura_contratacoes anterior
    WHERE anterior.empresa_id = ${alias}.empresa_id AND anterior.fundador_id = ${alias}.fundador_id AND anterior.id <> ${alias}.id
      AND anterior.estado = 'CONFIRMADA' AND (${alias}.confirmada_em IS NULL OR anterior.confirmada_em < ${alias}.confirmada_em))`;
