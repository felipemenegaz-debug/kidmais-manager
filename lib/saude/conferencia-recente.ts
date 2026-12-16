/** Por quanto tempo vale o sucesso da conferência (constante de código, sem variável de ambiente). */
export const VALIDADE_CONFERENCIA_MS = 5 * 60 * 1000;

/**
 * Embrulha uma conferência cara e guarda na memória do processo só o sucesso, por 5 minutos contados do INÍCIO dela (o
 * que foi lido pode ter mudado enquanto ela corria). A falha sobe intacta e nunca é guardada. Chamadas simultâneas não
 * dividem a conferência em curso: uma consulta travada não prende as outras. Relógio monotônico, injetável nos testes.
 */
export function conferenciaRecente(conferir: () => Promise<void>, agora: () => number = () => performance.now()) {
  let inicioDoUltimoSucesso = -Infinity;
  return async (): Promise<void> => {
    const inicio = agora();
    if (inicio - inicioDoUltimoSucesso < VALIDADE_CONFERENCIA_MS) return;
    await conferir();
    // Conferência antiga que termina depois de uma mais nova não recua o prazo.
    inicioDoUltimoSucesso = Math.max(inicioDoUltimoSucesso, inicio);
  };
}
