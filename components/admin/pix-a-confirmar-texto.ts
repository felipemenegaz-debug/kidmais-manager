import { reaisDe } from '../../lib/financeiro/calculos.ts';

/**
 * C2: frase curta para a equipe a partir das evidências de uma linha "Precisa conferir" (códigos gravados pela
 * conciliação: `id:STATUS:valor[:DEVOLUCAO_n[:DEVOLVIDO_centavos]][:EXCLUIDA]...`, `LEITURA_CONTRADIZ:...`, `CONFIRMACAO_RECUSADA:...` etc.).
 * Nunca mostra o código cru; a primeira regra que casar vale.
 */
const GENERICA: [RegExp, string] = [/SEM_CONCLUSAO|LISTA_LONGA|AVISADOS_DEMAIS|NAO_ENCONTRADA|AVISO:/, 'O iA.Fest não conseguiu concluir sozinho.'];
// Só devolução de fato: o marcador DEVOLUCAO_ILEGIVEL quer dizer que o campo não pôde ser lido.
const DEVOLVIDO = /:DEVOLUCAO_(\d|NA_COBRANCA)|:(REFUND|PARTIALLY_REFUNDED)/;
/**
 * "uma devolução de R$ 9,21" ou "2 devoluções, que somam R$ 50,00": só quando a linha fala da devolução de UM pagamento e a leitura com mais devoluções dele traz um valor só. Na dúvida, sem número.
 */
function valorDevolvido(evidencias: readonly string[]): string | null {
  const lidas = evidencias.filter((e) => DEVOLVIDO.test(e)).map((e) => {
    const m = /^([^:]+):.*:DEVOLUCAO_(\d+)(?::DEVOLVIDO_(\d+))?/.exec(e);
    return { id: e.split(':')[0], vezes: Number(m?.[2] ?? 0), centavos: m?.[3] ? Number(m[3]) : null };
  });
  if (new Set(lidas.map((l) => l.id)).size !== 1) return null;
  const maior = Math.max(...lidas.map((l) => l.vezes));
  const valores = new Set(lidas.filter((l) => l.vezes === maior && l.centavos !== null).map((l) => l.centavos as number));
  if (valores.size !== 1) return null;
  const reais = reaisDe([...valores][0]);
  return maior > 1 ? `${maior} devoluções, que somam ${reais}` : `uma devolução de ${reais}`;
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
  const valor = valorDevolvido(evidencias);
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
  if (valor && regra?.[0] === DEVOLVIDO) return `O Asaas mostra ${valor} neste pagamento. Veja no Asaas antes de dar baixa.`;
  return `${regra ? regra[1] : 'O iA.Fest não conseguiu concluir sozinho.'} Veja no Asaas antes de dar baixa.`;
}
