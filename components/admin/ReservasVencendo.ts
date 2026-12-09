'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';

export const ROTULO_RESERVAS_VENCENDO = 'Reservas que vencem em 24 h';

/** Texto curto do aviso: "1 contrato aguardando assinatura" ou "N contratos aguardando assinatura". */
export const detalheReservasVencendo = (n: number) => n === 1 ? '1 contrato aguardando assinatura' : `${n} contratos aguardando assinatura`;

// F4b (21.5): contagem própria, como o selo do sinal. Sem resposta, com falha ou sem a 146, fica zero e nada aparece.
export function useReservasVencendo(recarga?: unknown): number {
  const [quantidade, setQuantidade] = useState(0);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const resposta = await adminFetch('/api/admin/contratos/reservas-vencendo');
        const json = await resposta.json();
        if (!vivo) return;
        const n = resposta.ok && json.ok ? Number(json.data?.quantidade) : 0;
        setQuantidade(Number.isInteger(n) && n > 0 ? n : 0);
      } catch {
        if (vivo) setQuantidade(0);
      }
    })();
    return () => { vivo = false; };
  }, [recarga]);
  return quantidade;
}
