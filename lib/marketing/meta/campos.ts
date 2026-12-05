/**
 * Formatos dos campos que a Gestão digita em Configurações → Meta. Ficam aqui, sem dependências de servidor, para a tela
 * conferir antes de pedir a senha e o servidor validar com a mesma regra e a mesma mensagem.
 */
export const PIXEL_ID_META = /^[0-9]{5,20}$/;
export const MENSAGEM_PIXEL_ID = 'O ID do conjunto de dados tem só números (de 5 a 20 dígitos).';
export const CODIGO_TESTE_META = /^[A-Za-z0-9_-]{4,40}$/;
export const MENSAGEM_CODIGO_TESTE = 'Código de teste inválido. Copie o código da aba Eventos de teste da Meta (ex.: TEST12345), sem espaços nem e-mail.';

/** Primeira mensagem de campo errado, ou null se os dois estão vazios ou certos. Vazio é permitido (null no servidor). */
export function erroDosCamposMeta(pixelId: string, codigoTeste: string): string | null {
  const p = pixelId.trim();
  const c = codigoTeste.trim();
  if (p && !PIXEL_ID_META.test(p)) return MENSAGEM_PIXEL_ID;
  if (c && !CODIGO_TESTE_META.test(c)) return MENSAGEM_CODIGO_TESTE;
  return null;
}
