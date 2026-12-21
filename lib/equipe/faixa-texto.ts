/**
 * Faixa de convidados em texto (M02-F1c.3): o ÚNICO formatador, usado pela tela da regra, pela prévia, pela equipe sugerida na
 * festa e pelas mensagens de validação, para o texto não divergir.
 *
 * Faixa sem teto ("51 em diante") é só convenção de tela e de texto: grava-se o maior número que o banco aceita
 * (CHECK kidmais169_faixas_limites_check) e, na leitura, esse número volta a ser "em diante". Nunca aparece "51 a 32767".
 */
export const CONVIDADOS_MAX = 32767;

export function faixaAberta(f: { ate: number }) { return f.ate === CONVIDADOS_MAX; }

/** Números gravados ou o texto que está nos campos. Vazio vira "?"; ate null = sem teto. */
export type FaixaTexto = { de: number | string; ate: number | string | null };
const semTeto = (f: FaixaTexto) => f.ate === null || (String(f.ate).trim() !== '' && Number(f.ate) === CONVIDADOS_MAX);
const ou = (v: number | string) => String(v).trim() || '?';

/** "de 1 a 50", "de 51 em diante", "de 51 a ?". */
export function textoFaixa(f: FaixaTexto) {
  return semTeto(f) ? `de ${ou(f.de)} em diante` : `de ${ou(f.de)} a ${ou(f.ate!)}`;
}

/** "de 1 a 50 convidados" ou "de 51 em diante" (sem teto, a frase já se basta). */
export function textoFaixaConvidados(f: FaixaTexto) { return semTeto(f) ? textoFaixa(f) : `${textoFaixa(f)} convidados`; }
