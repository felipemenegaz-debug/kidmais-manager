/**
 * C2: frase curta para a equipe a partir das evidências de uma linha "Precisa conferir" (códigos gravados pela
 * conciliação: `id:STATUS:valor[:DEVOLUCAO_n][:EXCLUIDA]...`, `LEITURA_CONTRADIZ:...`, `CONFIRMACAO_RECUSADA:...` etc.).
 * Nunca mostra o código cru; a primeira regra que casar vale.
 */
const REGRAS: Array<[RegExp, string]> = [
  [/DEVOLUCAO/, 'O Asaas mostra uma devolução neste pagamento.'],
  [/EXCLUIDA/, 'A cobrança aparece como apagada no Asaas.'],
  [/NAO_PIX/, 'Este pagamento não foi feito por Pix.'],
  [/ID_DE_OUTRA_COBRANCA|OUTRA_REFERENCIA/, 'O pagamento aponta para outra cobrança.'],
  [/DIVERGENTE|LEITURA_CONTRADIZ|CONFIRMACAO_RECUSADA/, 'O Asaas mostrou uma informação diferente da que estava na lista.'],
  [/SEM_CONCLUSAO|LISTA_LONGA|AVISADOS_DEMAIS|NAO_ENCONTRADA|AVISO:/, 'O iA.Fest não conseguiu concluir sozinho.'],
];

export function motivoParaConferir(evidencias: readonly string[]): string {
  const texto = evidencias.join('\n');
  const regra = REGRAS.find(([padrao]) => padrao.test(texto));
  return `${regra ? regra[1] : 'O iA.Fest não conseguiu concluir sozinho.'} Veja no Asaas antes de dar baixa.`;
}
