'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';

export type SinalAguardando = { fechamentoId: string; cliente: string; desde: string; comprovantes: number };

export const ROTULO_SINAL_AGUARDANDO = 'Sinal aguardando conferência';

// Selo do comprovante do sinal (plano r3.1, S2). Busca própria: para quem não é Gestão (403), sem a 145 ou com falha,
// a lista fica vazia e as telas seguem como antes. `recarga` muda quando a tela recarrega os próprios dados
// (Atualizar, foco da janela): o selo é buscado de novo no mesmo ciclo, sem ficar com o estado da montagem.
export function useSinaisAguardando(recarga?: unknown): SinalAguardando[] {
  const [lista, setLista] = useState<SinalAguardando[]>([]);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const resposta = await adminFetch('/api/admin/pre-reserva/sinais-aguardando');
        const json = await resposta.json();
        if (!vivo) return;
        // Falha depois de uma carga boa (403, 503) não pode deixar como pendente um sinal que talvez já foi conferido.
        setLista(resposta.ok && json.ok && Array.isArray(json.data) ? json.data as SinalAguardando[] : []);
      } catch {
        // Selo é só um atalho: sem resposta, nada aparece (nem o da carga anterior).
        if (vivo) setLista([]);
      }
    })();
    return () => { vivo = false; };
  }, [recarga]);
  return lista;
}
