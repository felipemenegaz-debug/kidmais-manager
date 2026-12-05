export const POLITICA_PRE_RESERVA = {
  sinalPadraoCentavos: 10000,
  sinalMinimoCentavos: 1000,
  sinalMaximoCentavos: 50000,
  validadeHoras: 48,
  prazoDevolucao: 'em até 2 dias úteis',
} as const;

/** O fechamento sem oferta segue disponível, inclusive quando o total não alcança o piso. */
export function sinalDaOferta(habilitada: boolean, orcamentoOnline: boolean, sinalCentavos: number, precoAceitoCentavos: number) {
  const { sinalMinimoCentavos: piso, sinalMaximoCentavos: teto } = POLITICA_PRE_RESERVA;
  if (!habilitada || !orcamentoOnline || !Number.isSafeInteger(precoAceitoCentavos) || precoAceitoCentavos < piso ||
      !Number.isInteger(sinalCentavos) || sinalCentavos < piso || sinalCentavos > teto) return null;
  return Math.min(sinalCentavos, precoAceitoCentavos);
}

/** O sufixo do identificador do extrato distingue maiúsculas de minúsculas. */
export function referenciaTransferencia(valor: string): string {
  const referencia = valor.trim();
  if (!/^E[0-9]{20}[A-Za-z0-9]{11}$/.test(referencia)) throw new Error('Informe o código do Pix recebido: começa com E e tem 32 caracteres.');
  return referencia;
}

export function extrairCodigoPix(texto: string): string {
  if (texto.length > 5_000) throw new Error('Cole só o trecho do comprovante com o código.');

  const compacto = texto.replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, '');
  if (/^E[0-9]{20}[A-Za-z0-9]{11}$/.test(compacto)) return compacto;

  const [codigo, outroCodigo] = new Set(texto.match(/(?<![A-Za-z0-9])E[0-9]{20}[A-Za-z0-9]{11}(?![A-Za-z0-9])/g));
  if (outroCodigo) throw new Error('Achei mais de um código. Cole só o código do Pix recebido.');
  if (!codigo) throw new Error('Não achei o código do Pix. Ele começa com E e tem 32 caracteres.');
  return codigo;
}

export function vencimentoDaGarantia(confirmadoEm: Date, inicioEvento: Date): Date | null {
  if (inicioEvento.getTime() - confirmadoEm.getTime() < 24 * 3_600_000) return null;
  return new Date(Math.min(garantiaAte(confirmadoEm).getTime(), inicioEvento.getTime()));
}

export function garantiaAte(confirmadoEm: Date): Date {
  return new Date(confirmadoEm.getTime() + POLITICA_PRE_RESERVA.validadeHoras * 3_600_000);
}
