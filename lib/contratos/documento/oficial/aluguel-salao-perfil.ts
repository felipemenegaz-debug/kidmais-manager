import { pacoteExtraDaDona } from '../../../comercial/pacotes-v1.ts';

/**
 * Como o sistema reconhece o Aluguel do Salão da Kidmais, sem importar o texto do contrato: `fonte.ts` roda também no
 * painel (componente cliente) e não deve levar o renderizador junto. O texto fica em `aluguel-salao.ts`.
 */
const PERFIS = {
  7: Object.freeze({ modeloCodigo: 'KIDMAIS_ALUGUEL_SALAO_V1', templateVersao: 7 as const }),
  // 16/12/2026: mesmas cláusulas, com o dia da criação do contrato.
  8: Object.freeze({ modeloCodigo: 'KIDMAIS_ALUGUEL_SALAO_V2', templateVersao: 8 as const }),
  // 16/12/2026: mesmas cláusulas, com o bloco único de assinaturas.
  9: Object.freeze({ modeloCodigo: 'KIDMAIS_ALUGUEL_SALAO_V3', templateVersao: 9 as const }),
};

/** Perfil dos documentos novos. */
export const PERFIL_ALUGUEL_SALAO = PERFIS[9];

/** Perfil registrado no documento: o assinado nas versões 7 e 8 continua conferível. Antes da 7 não havia este contrato. */
export function perfilAluguelSalao(templateVersao: number) {
  return templateVersao === 7 || templateVersao === 8 || templateVersao === 9 ? PERFIS[templateVersao] : null;
}

const NOME_ALUGUEL = 'aluguel do salao';
const normalizar = (nome: string) => nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function ehAluguelDoSalao(pacote: { codigo: string; nome?: string | null }): boolean {
  return pacoteExtraDaDona(pacote.codigo) && normalizar(pacote.nome ?? '') === NOME_ALUGUEL;
}
