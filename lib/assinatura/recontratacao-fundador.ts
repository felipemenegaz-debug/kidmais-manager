/**
 * Interrupção do Fundador (decisão de Felipe em 01/12/2026, Termos 2026-12-01-termos): os 20% do 13º mês em diante valem
 * só enquanto a assinatura continuar sem interrupção. Interrupção é o encerramento da assinatura (cancelamento ou falta de
 * pagamento); quem volta usa a MESMA concessão (o gatilho da 074a deixa reaproveitá-la até o fim dos 12 meses), mantém os
 * 40% até esse fim e, depois, paga o preço do plano. Atraso pago antes do encerramento não cria contratação nova e não é
 * interrupção. No ANUAL, a recontratação com os 40% ainda vigentes sai sem Fundador (decisão de 01/12/2026, revisão do
 * Astra r1): um ano inteiro com 40% passaria dos 12 meses originais, e o anual proporcional exigiria migration.
 *
 * Sinal persistido, sem migration e sem depender de relógio (revisão do Astra r1): a contratação original é a que a 074a
 * amarra à concessão confirmada pelo MESMO `pagamento_confirmacao_id` (FK diferida `assinatura_fundadores_confirmacao_fk`).
 * A contratação `alias` é recontratação quando a concessão dela já está CONFIRMADA e o pagamento que a confirmou não é o da
 * própria `alias` (inclusive `alias` ainda em aberto, sem pagamento). A primeira contratação nunca é marcada: enquanto está
 * em aberto a concessão está RESERVADA, e depois de confirmada os dois pagamentos são iguais.
 *
 * A formalização de CPF para CNPJ é conduzida pelo atendimento e não é interrupção: se um dia ela criar contratação nova,
 * este sinal precisa ser revisto.
 */
export const sqlRecontratada = (alias: string) => `EXISTS (SELECT 1 FROM assinatura_fundadores concessao
    WHERE concessao.empresa_id = ${alias}.empresa_id AND concessao.id = ${alias}.fundador_id AND concessao.estado = 'CONFIRMADA'
      AND concessao.pagamento_confirmacao_id IS DISTINCT FROM ${alias}.pagamento_confirmacao_id)`;
