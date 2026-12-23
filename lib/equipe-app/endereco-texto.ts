/** Endereço da pessoa: formato e texto, usados pela tela e pelo servidor. Sem dependência de servidor. */
export type Endereco = { cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string };
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'] as const;
export const ENDERECO_VAZIO: Endereco = { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' };
export function textoEndereco(e: Endereco) {
  return `${e.logradouro}, ${e.numero}${e.complemento ? `, ${e.complemento}` : ''}, ${e.bairro}, ${e.cidade}/${e.uf}, CEP ${e.cep.slice(0, 5)}-${e.cep.slice(5)}`;
}
