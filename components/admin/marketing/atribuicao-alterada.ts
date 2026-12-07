'use client';
import { useEffect } from 'react';

/**
 * Origem ou campanha salva em qualquer painel de origem: avisa a página inteira. A fila comercial, o resumo de
 * pendências, o resumo de Marketing e a conversão por campanha recarregam juntos, e a mesma oportunidade não aparece
 * com duas campanhas logo depois de salvar.
 */
export const EVENTO_ATRIBUICAO_ALTERADA = 'iafest:atribuicao';

type Alvo = Pick<EventTarget, 'dispatchEvent'>;
type Ouvinte = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
const janela = () => (typeof window === 'undefined' ? null : window);

export function avisarAtribuicaoAlterada(alvo: Alvo | null = janela()) {
  alvo?.dispatchEvent(new Event(EVENTO_ATRIBUICAO_ALTERADA));
}

/** Recarrega a leitura quando uma origem ou campanha muda em outro painel da mesma página. */
export function useRecarregarComAtribuicao(recarregar: () => void, alvo: Ouvinte | null = janela()) {
  useEffect(() => {
    if (!alvo) return;
    alvo.addEventListener(EVENTO_ATRIBUICAO_ALTERADA, recarregar);
    return () => alvo.removeEventListener(EVENTO_ATRIBUICAO_ALTERADA, recarregar);
  }, [recarregar, alvo]);
}
