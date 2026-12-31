'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { usePermissoesAdmin } from '../admin/PermissoesAdmin';
import type { DadosVisitas, Visita } from './textos';

export const API_VISITAS = '/api/admin/visitas';
/** A tela aberta por horas não pode oferecer "Aprovar" num pedido já respondido: relê ao voltar para a aba e a cada 5 minutos. */
const RELER_MS = 5 * 60_000;
const RELER_AO_VOLTAR_MS = 30_000;
export type Lido = { dados: DadosVisitas | null; erro: string; podeTentar: boolean };

async function ler(): Promise<Lido> {
  try {
    const r = await adminFetch(API_VISITAS, { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (r.ok && corpo?.ok && Array.isArray(corpo.data?.itens)) return { dados: corpo.data as DadosVisitas, erro: '', podeTentar: false };
    if (r.status === 403) return { dados: null, erro: 'Você não tem acesso às visitas desta empresa. Peça ajuda à Gestão.', podeTentar: false };
    if (corpo?.codigo === 'VISITAS_INDISPONIVEIS' || r.status === 404) return { dados: null, erro: 'As visitas ainda não estão disponíveis neste ambiente.', podeTentar: false };
    return { dados: null, erro: 'Não foi possível carregar as visitas.', podeTentar: true };
  } catch {
    return { dados: null, erro: 'Não foi possível carregar as visitas. Confira a conexão.', podeTentar: true };
  }
}

/** Lista de visitas com releitura. `sinal`: quando muda (número do menu), lê de novo. A resposta mais nova sempre vence. */
export function useVisitas(ligado: boolean, sinal: unknown = null) {
  const [lido, setLido] = useState<Lido | null>(null);
  const pedido = useRef(0), lidoEm = useRef(0);
  const reler = useCallback(async () => {
    const meu = ++pedido.current, r = await ler();
    if (meu !== pedido.current) return null;
    lidoEm.current = Date.now();
    // Releitura que falhou não apaga a lista; perder o acesso apaga.
    setLido((antes) => (r.podeTentar && antes?.dados ? { ...r, dados: antes.dados, erro: 'Não foi possível atualizar. A lista pode estar desatualizada.' } : r));
    return r.dados;
  }, []);
  useEffect(() => {
    if (!ligado) return;
    const inicio = setTimeout(() => void reler(), 0);
    const voltou = () => { if (document.visibilityState === 'visible' && Date.now() - lidoEm.current > RELER_AO_VOLTAR_MS) void reler(); };
    const relogio = setInterval(() => { if (document.visibilityState === 'visible') void reler(); }, RELER_MS);
    document.addEventListener('visibilitychange', voltou);
    window.addEventListener('focus', voltou);
    return () => { clearTimeout(inicio); clearInterval(relogio); document.removeEventListener('visibilitychange', voltou); window.removeEventListener('focus', voltou); };
  }, [ligado, sinal, reler]);
  useEffect(() => () => { pedido.current++; }, []);
  return { lido, reler };
}

const NENHUMA: Visita[] = [];
/** Funil e Agenda: as visitas só quando o menu também as mostra (chave ligada, 189 aplicada e acesso). Sem isso, nenhum pedido é feito. */
export function useVisitasDoPainel(): Visita[] {
  const visitas = usePermissoesAdmin()?.visitas;
  const { lido } = useVisitas(typeof visitas === 'number', visitas);
  return typeof visitas === 'number' ? lido?.dados?.itens ?? NENHUMA : NENHUMA;
}
