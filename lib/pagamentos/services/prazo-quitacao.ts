/**
 * Prazo de quitação do Pix parcelado (D-BX-5, aprovado por Felipe em 22/12/2026). Regra ÚNICA e PURA, usada pela proposta,
 * pela sugestão do Financeiro, pelo plano automático da assinatura e pelos avisos das telas.
 *
 * - `dias` é quantos dias antes da festa o Pix parcelado deve estar quitado (0 a 30; 0 = dia da festa).
 * - `null` = contrato anterior à regra (ou banco sem a 176): o limite é o dia da festa e nada muda.
 * - Prazo que já tinha passado na ASSINATURA: vale o dia da festa, com `prazoVencido` para a tela avisar a equipe.
 * - Prazo que valia na assinatura e passou antes de a equipe criar o plano: `prazoPerdido`. Não é a exceção acima: as datas até
 *   a festa só entram como escolha da equipe (D-PQ-1), com aviso próprio e confirmação explícita na tela.
 *
 * O limite DURO de vencimento continua sendo o dia da festa (validarVencimentoAteFesta): a equipe pode marcar à mão uma
 * parcela depois do prazo, só com aviso (D-PQ-1).
 */
export const PRAZO_QUITACAO_PADRAO_DIAS = 7;
export const PRAZO_QUITACAO_MAXIMO_DIAS = 30;

export type LimiteQuitacaoPix = { dias: number; dataPrazo: string; dataLimite: string; prazoVencido: boolean; prazoPerdido?: true };

export function somarDiasCivis(data: string, dias: number) {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function prazoQuitacaoValido(dias: unknown): dias is number {
  return typeof dias === 'number' && Number.isInteger(dias) && dias >= 0 && dias <= PRAZO_QUITACAO_MAXIMO_DIAS;
}

/** Data do prazo (festa menos os dias), ou null para contrato sem a regra. */
export function dataPrazoQuitacao(dataFesta: string, dias: number | null | undefined) {
  if (dias === null || dias === undefined) return null;
  if (!prazoQuitacaoValido(dias)) throw new RangeError('Prazo de quitação do Pix fora do intervalo de 0 a 30 dias.');
  return somarDiasCivis(dataFesta, -dias);
}

/** `dataAssinatura` decide a exceção; sem ela (proposta, assinatura em curso), a própria referência é a data da assinatura. */
export function limiteQuitacaoPix(dataFesta: string, dataReferencia: string, dias: number | null | undefined, dataAssinatura = dataReferencia): LimiteQuitacaoPix | null {
  const dataPrazo = dataPrazoQuitacao(dataFesta, dias);
  if (dataPrazo === null) return null;
  const prazoVencido = dataPrazo < dataAssinatura, prazoPerdido = !prazoVencido && dataPrazo < dataReferencia;
  return { dias: dias as number, dataPrazo, dataLimite: prazoVencido || prazoPerdido ? dataFesta : dataPrazo, prazoVencido, ...(prazoPerdido ? { prazoPerdido } : {}) };
}

const dataBr = (data: string) => data.split('-').reverse().join('/');

/**
 * Aviso à equipe quando alguma parcela vence depois do prazo e até a festa. Sem a regra ou sem parcela nessa faixa: null.
 * Prazo que já tinha passado na assinatura (`dataAssinatura`): só informa, porque o prazo nunca valeu para o contrato.
 */
export function avisoParcelaDepoisDoPrazo(vencimentos: readonly string[], dataFesta: string, dias: number | null | undefined, dataAssinatura?: string | null) {
  const prazo = dataPrazoQuitacao(dataFesta, dias);
  if (prazo === null) return null;
  const depois = vencimentos.filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && v > prazo && v <= dataFesta).length;
  if (!depois) return null;
  if (dataAssinatura && prazo < dataAssinatura) return `O prazo de quitação do Pix (${dataBr(prazo)}) já tinha passado na assinatura; as parcelas podem ir até o dia da festa.`;
  return `${depois === 1 ? 'Uma parcela vence' : `${depois} parcelas vencem`} depois do prazo de quitação deste contrato (${dataBr(prazo)}). É permitido até o dia da festa; confira se foi combinado com o cliente.`;
}

/** Aviso à equipe quando o prazo já passou: na assinatura (o limite volta a ser a festa) ou só depois dela (escolha da equipe). */
export function avisoPrazoVencido(limite: Pick<LimiteQuitacaoPix, 'dataPrazo' | 'prazoVencido' | 'prazoPerdido'> | null | undefined) {
  if (limite?.prazoPerdido) {
    return `O prazo de quitação deste contrato (${dataBr(limite.dataPrazo)}) passou depois da assinatura. As datas abaixo ficam depois do prazo, até o dia da festa: confirme só se foi combinado com o cliente.`;
  }
  return limite?.prazoVencido
    ? `O prazo de quitação do Pix (${dataBr(limite.dataPrazo)}) já passou. O limite das parcelas passa a ser o dia da festa.`
    : null;
}
