import { pacoteExtraDaDona } from '../../../comercial/pacotes-v1.ts';

/**
 * Como o sistema reconhece o Aluguel do Salão da Kidmais, sem importar o texto do contrato: `fonte.ts` roda também no
 * painel (componente cliente) e não deve levar o renderizador junto. O texto fica em `aluguel-salao.ts`.
 */
export const PERFIL_ALUGUEL_SALAO = Object.freeze({ modeloCodigo: 'KIDMAIS_ALUGUEL_SALAO_V1', templateVersao: 7 as const });

const NOME_ALUGUEL = 'aluguel do salao';
const normalizar = (nome: string) => nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function ehAluguelDoSalao(pacote: { codigo: string; nome?: string | null }): boolean {
  return pacoteExtraDaDona(pacote.codigo) && normalizar(pacote.nome ?? '') === NOME_ALUGUEL;
}
