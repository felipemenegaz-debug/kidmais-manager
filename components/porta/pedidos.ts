'use client';
import { contextoDaPagina } from '@/lib/http/contexto-empresa-cliente';
import { cabecalhoDaLeitura } from '@/lib/http/uso-da-pagina';
import type { Pedidos, Resposta } from '@/lib/porta/motor';
import type { Guarda } from '@/lib/porta/fila';

/**
 * Pedidos da porta. Não usa `adminFetch`: ele descarta a página quando não consegue confirmar a sessão depois da resposta, e a recepção
 * trabalha com internet que cai. Aqui a falha vira resultado, a marcação continua na fila e a repetição é segura (o mesmo id grava uma vez).
 * As proteções são as mesmas: sessão desta página (x-kidmais-sessao), CSRF lido na hora e origem, todas conferidas no servidor.
 */
const PRAZO_MS = 10_000;

async function pedir<T>(caminho: string, init: RequestInit = {}): Promise<Resposta<T>> {
  const controle = new AbortController(), prazo = setTimeout(() => controle.abort(), PRAZO_MS);
  let r: Response, corpo: { ok?: boolean; data?: T; erro?: string; codigo?: string } | null;
  try {
    r = await fetch(caminho, { cache: 'no-store', ...init, signal: controle.signal });
    corpo = await r.json().catch(() => null);
  } catch { return { tipo: 'rede' }; } finally { clearTimeout(prazo); }
  // 409 da sessão: a página é de outra sessão ou empresa. Nada mais sai daqui até abrir de novo.
  if (r.status === 401 || (r.status === 409 && corpo?.codigo === 'AUTENTICACAO_ADMINISTRATIVA')) return { tipo: 'sessao' };
  // Rota da porta sem código no 404: a chave foi desligada com a tela aberta.
  if (r.status === 404 && !corpo?.codigo && caminho.endsWith('/porta')) return { tipo: 'recusa', codigo: 'PORTA_DESLIGADA', erro: 'A marcação de chegadas foi desligada. Use a lista da porta.' };
  if (r.ok && corpo?.ok === true) return { tipo: 'ok', data: corpo.data as T };
  if (r.status >= 500 || r.status === 429 || !corpo?.erro || corpo.codigo === 'AUTENTICACAO_ADMINISTRATIVA') return { tipo: 'fora' };
  return { tipo: 'recusa', codigo: corpo.codigo ?? null, erro: corpo.erro };
}

export function pedidosDaPorta(festaId: string): Pedidos {
  const caminho = `/api/admin/festas/${encodeURIComponent(festaId)}/porta`;
  let sessaoId = '', csrf = '';
  return {
    async sessao() {
      const r = await pedir<{ usuarioId?: string | null; sessaoId?: string; csrf?: string; contexto?: { empresaAtual?: { id: string } | null } }>('/api/admin/autenticacao', { headers: cabecalhoDaLeitura() });
      if (r.tipo !== 'ok') return r;
      const { usuarioId, contexto } = r.data;
      if (!usuarioId || !r.data.sessaoId || contextoDaPagina() !== `${r.data.sessaoId}:${contexto?.empresaAtual?.id ?? ''}`) return { tipo: 'sessao' };
      sessaoId = r.data.sessaoId; csrf = r.data.csrf ?? '';
      return { tipo: 'ok', data: { usuarioId } };
    },
    ler: () => pedir(caminho, { headers: { ...cabecalhoDaLeitura(), 'x-kidmais-sessao': sessaoId } }),
    comandar: corpo => pedir(caminho, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-kidmais-sessao': sessaoId, 'x-csrf-token': csrf }, body: JSON.stringify(corpo) }),
  };
}

/** localStorage; navegador que não guarda (modo privado, cheio) devolve false e a tela avisa. */
export const guardaDoNavegador: Guarda = {
  chaves() { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? ''); } catch { return []; } },
  ler(chave) { try { return localStorage.getItem(chave); } catch { return null; } },
  gravar(chave, valor) { try { localStorage.setItem(chave, valor); return true; } catch { return false; } },
  apagar(chave) { try { localStorage.removeItem(chave); } catch { /* sem armazenamento */ } },
};
