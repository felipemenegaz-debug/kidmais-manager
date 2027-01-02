import { useEffect, useSyncExternalStore } from 'react';
import { apiPublica } from '@/lib/fechamentos/rota-publica';

/** Erro que o servidor explicou, com o código dele. Falha de rede sai como TypeError do fetch. */
export class ErroDaVisita extends Error { codigo: string | null; constructor(mensagem: string, codigo: string | null) { super(mensagem); this.codigo = codigo; } }

/** O link e o convite vão no corpo, nunca na URL. */
export async function chamar<T>(rota: 'horarios' | 'pedir' | 'pedido' | 'responder', empresa: string, corpo: unknown): Promise<T> {
  const r = await fetch(apiPublica(`/api/publico/visitas/${rota}`, empresa), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), cache: 'no-store' });
  const json = await r.json().catch(() => null) as { ok: true; data: T } | { ok: false; erro?: string; codigo?: string } | null;
  if (json?.ok) return json.data;
  throw new ErroDaVisita((json && r.status < 500 && json.erro) || 'Não foi possível concluir agora. Tente de novo em instantes.', json?.codigo ?? null);
}
export const textoDoErro = (e: unknown, semRede: string) => (e instanceof ErroDaVisita ? e.message : semRede);

/** O navegador pode devolver a página inteira da memória ao tocar em Voltar, com tudo como estava: quem usa recomeça do zero. */
export function useVoltouPeloNavegador(voltou: () => void) {
  useEffect(() => {
    const mostrar = (e: PageTransitionEvent) => { if (e.persisted) voltou(); };
    window.addEventListener('pageshow', mostrar);
    return () => window.removeEventListener('pageshow', mostrar);
  });
}

const ouvir = (mudou: () => void) => { window.addEventListener('hashchange', mudou); return () => window.removeEventListener('hashchange', mudou); };
/** O que vem depois do # no endereço; null até a página abrir no navegador. O navegador não manda esta parte ao servidor. */
export const useFragmento = () => useSyncExternalStore<string | null>(ouvir, () => window.location.hash.slice(1), () => null);
