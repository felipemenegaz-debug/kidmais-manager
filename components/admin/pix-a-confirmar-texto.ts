import { reaisDe } from '../../lib/financeiro/calculos.ts';

/**
 * C2: frase curta para a equipe a partir das evidências de uma linha "Precisa conferir" (códigos gravados pela
 * conciliação: `id:STATUS:valor[:DEVOLUCAO_n][:EXCLUIDA]...`, `LEITURA_CONTRADIZ:...`, `CONFIRMACAO_RECUSADA:...`,
 * `VALOR_DEVOLVIDO:quantas:centavos` etc.).
 * Nunca mostra o código cru; a primeira regra que casar vale.
 */
const GENERICA: [RegExp, string] = [/SEM_CONCLUSAO|LISTA_LONGA|AVISADOS_DEMAIS|NAO_ENCONTRADA|AVISO:/, 'O iA.Fest não conseguiu concluir sozinho.'];
// Só devolução de fato: o marcador DEVOLUCAO_ILEGIVEL quer dizer que o campo não pôde ser lido.
const DEVOLVIDO = /:DEVOLUCAO_(\d|NA_COBRANCA)|:(REFUND|PARTIALLY_REFUNDED)/;
/** "uma devolução de R$ 9,21" ou "2 devoluções, que somam R$ 50,00"; null = o Asaas não deu certeza do valor na última leitura. */
function devolucaoComValor(evidencias: readonly string[], noPagamento = ''): string | null {
  const m = evidencias.map((e) => /^VALOR_DEVOLVIDO:([1-9]\d*):([1-9]\d*)$/.exec(e)).find(Boolean);
  if (!m) return null;
  const reais = reaisDe(Number(m[2]));
  return m[1] === '1' ? `uma devolução de ${reais}${noPagamento}` : `${m[1]} devoluções${noPagamento}, que somam ${reais}`;
}
const DISPUTA = /:[A-Z_]*CHARGEBACK/;
const REGRAS: Array<[RegExp, string]> = [
  [DISPUTA, 'O Asaas mostra que este pagamento está em disputa.'],
  [DEVOLVIDO, 'O Asaas mostra uma devolução neste pagamento.'],
  [/EXCLUIDA/, 'A cobrança aparece como apagada no Asaas.'],
  [/NAO_PIX/, 'Este pagamento não foi feito por Pix.'],
  [/ID_DE_OUTRA_COBRANCA|OUTRA_REFERENCIA/, 'O pagamento aponta para outra cobrança.'],
  [/DIVERGENTE|LEITURA_CONTRADIZ|CONFIRMACAO_RECUSADA/, 'O Asaas mostrou uma informação diferente da que estava na lista.'],
  GENERICA,
];

/** `cobrancaEstado`: a situação da cobrança aqui; a já confirmada (PAGA) e a encerrada têm frase própria. */
export function motivoParaConferir(evidencias: readonly string[], cobrancaEstado?: string): string {
  const texto = evidencias.join('\n');
  const valor = devolucaoComValor(evidencias);
  if (cobrancaEstado === 'PAGA') {
    if (DISPUTA.test(texto)) {
      return `Este Pix já foi confirmado aqui, mas o Asaas mostra que ele está em disputa. Veja a disputa no Asaas${DEVOLVIDO.test(texto) ? ' e confira se a devolução já está registrada na parcela' : ''}.`;
    }
    return DEVOLVIDO.test(texto)
      ? `Este Pix já foi confirmado aqui, mas o Asaas mostra ${valor ?? 'uma devolução'}. Veja no Asaas e confira se o estorno já está registrado na parcela${valor ? ' com esse valor' : ''}.`
      : 'Este Pix já foi confirmado aqui, mas o Asaas mostra algo diferente. Veja no Asaas.';
  }
  const regra = REGRAS.find(([padrao]) => padrao.test(texto));
  // Só cede às regras específicas: o aviso que chegou junto (genérica) não esconde o que aconteceu.
  if ((!regra || regra === GENERICA) && (cobrancaEstado === 'CANCELADA' || cobrancaEstado === 'EXPIRADA')
      && /:(RECEIVED|CONFIRMED|RECEIVED_IN_CASH|DUNNING_RECEIVED):/.test(texto)) {
    return texto.includes(':RECEIVED:')
      ? 'Entrou um Pix numa cobrança antiga, que já está encerrada aqui. Veja no Asaas antes de dar baixa.'
      : 'O Asaas mostra um pagamento numa cobrança antiga, que já está encerrada aqui. Veja no Asaas se o dinheiro entrou antes de dar baixa.';
  }
  if (valor && regra?.[0] === DEVOLVIDO) return `O Asaas mostra ${devolucaoComValor(evidencias, ' neste pagamento')}. Veja no Asaas antes de dar baixa.`;
  return `${regra ? regra[1] : 'O iA.Fest não conseguiu concluir sozinho.'} Veja no Asaas antes de dar baixa.`;
}
