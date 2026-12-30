/** Pacote já usado em festa ou contrato: por aqui passam as três tabelas que guardam a revisão contratada. */
export function sqlPacoteUsado(alias: string) {
  return `EXISTS (SELECT 1 FROM fechamentos f WHERE f.pacote_id = ${alias}.id)
  OR EXISTS (SELECT 1 FROM fechamento_pacote_snapshots s WHERE s.pacote_id = ${alias}.id)
  OR EXISTS (SELECT 1 FROM fechamento_revisoes r WHERE r.pacote_id = ${alias}.id)`;
}

/**
 * D-EX-1 (Felipe, 29/12/2026): "Excluir" um pacote arquivado que nunca foi usado faz ele sumir de todas as telas. O preço
 * publicado é protegido pelo banco e não se apaga; quando existe um, a linha de pacotes fica guardada fora de vista: nem
 * vigente, nem arquivada. Outras linhas também não são vigentes nem arquivadas, e não são pacote excluído:
 * - a revisão substituída, que tem uma sucessora;
 * - a revisão usada cuja sucessora foi apagada (r2, P2 do Astra): só pacote sem uso se exclui, e só pacote usado ganha revisão;
 * - a revisão nova antes de ser promovida (só dentro da transação que a cria), cuja anterior ainda é a vigente.
 *
 * Quem lê por `vigente` ou por `arquivado_em IS NOT NULL` já não vê o pacote excluído. Este trecho é para as outras leituras.
 */
export function sqlPacoteExcluido(alias: string) {
  return `(NOT ${alias}.vigente AND ${alias}.arquivado_em IS NULL
        AND NOT EXISTS (SELECT 1 FROM pacotes sucessora WHERE sucessora.revisao_anterior_id = ${alias}.id)
        AND NOT EXISTS (SELECT 1 FROM pacotes anterior WHERE anterior.id = ${alias}.revisao_anterior_id AND anterior.vigente)
        AND NOT (${sqlPacoteUsado(alias)}))`;
}
