'use client';

import { useEffect, useRef } from 'react';
import { JANELA_COTA_MS } from '@/lib/marketing/umami-cota';

export function useReconsultaVisitas(pendencia: object | null, recarregar: () => void, limite = Infinity) {
  const tentativas = useRef(0);
  useEffect(() => {
    if (!pendencia || tentativas.current >= limite) return;
    const timer = setTimeout(() => {
      tentativas.current++;
      recarregar();
    }, JANELA_COTA_MS);
    return () => clearTimeout(timer);
  }, [pendencia, recarregar, limite]);
}
