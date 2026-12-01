'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';

export type SinalAguardando = { fechamentoId: string; cliente: string; desde: string; comprovantes: number };

export const ROTULO_SINAL_AGUARDANDO = 'Sinal aguardando conferência';

// Selo do comprovante do sinal (plano r3.1, S2). Busca própria: para quem não é Gestão (403), sem a 145 ou com falha,
// a lista fica vazia e as telas seguem como antes.
export function useSinaisAguardando(): SinalAguardando[] {
  const [lista, setLista] = useState<SinalAguardando[]>([]);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const resposta = await adminFetch('/api/admin/pre-reserva/sinais-aguardando');
        const json = await resposta.json();
        if (vivo && resposta.ok && json.ok && Array.isArray(json.data)) setLista(json.data as SinalAguardando[]);
      } catch { /* selo é só um atalho: sem resposta, nada aparece */ }
    })();
    return () => { vivo = false; };
  }, []);
  return lista;
}
