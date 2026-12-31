'use client';
import { createContext, useContext, useLayoutEffect } from 'react';

/**
 * Tela inteira do painel (porta da festa, F1b): sem menu, avisos e atalhos por cima, e sem ir ao login enquanto a internet falha. A sessão
 * encerrada de verdade continua levando ao login. O AdminShell fornece o acionador; fora dele, nada acontece.
 */
export const TelaInteiraContext = createContext<(ativa: boolean) => void>(() => undefined);

export function useTelaInteira() {
  const acionar = useContext(TelaInteiraContext);
  useLayoutEffect(() => { acionar(true); return () => acionar(false); }, [acionar]);
}
