'use client';
import { useSyncExternalStore } from 'react';
import { codigoDoTexto } from '@/lib/equipe-app/codigo';
import { segredoDoTexto } from '@/lib/equipe-app/textos';

/**
 * Segredo do link pessoal: chega no fragmento (#t=), que não vai ao servidor. É lido, tirado da barra de endereço e guardado só na
 * memória da página. Com o aplicativo já aberto, um link novo chega como hashchange.
 */
let segredo: string | null = null, codigo: string | null = null, lido = false;
const ouvintes = new Set<() => void>();
function lerFragmento() {
  const hash = window.location.hash;
  if (!hash) return;
  const novo = segredoDoTexto('/equipe-app' + hash);
  // O código do buffet não é segredo: fica no endereço, e recarregar a página não perde o pedido.
  if (hash.startsWith('#c=')) { codigo = codigoDoTexto('/equipe-app' + hash); if (codigo) return; }
  window.history.replaceState(null, '', window.location.pathname);
  if (novo) segredo = novo;
}
function assinarSegredo(avisar: () => void) {
  const mudou = () => { lerFragmento(); ouvintes.forEach(f => f()); };
  ouvintes.add(avisar); window.addEventListener('hashchange', mudou);
  return () => { ouvintes.delete(avisar); window.removeEventListener('hashchange', mudou); };
}
/** undefined na hidratação; depois o segredo ou null. */
export function useSegredo() {
  return useSyncExternalStore<string | null | undefined>(assinarSegredo, () => { if (!lido) { lido = true; lerFragmento(); } return segredo; }, () => undefined);
}
/** Código do buffet que chegou no link ou no QR de cadastro (#c=), ou null. */
export function useCodigo() { return useSyncExternalStore<string | null>(assinarSegredo, () => { if (!lido) { lido = true; lerFragmento(); } return codigo; }, () => null); }
export function trocarCodigo(novo: string | null) { codigo = novo; window.history.replaceState(null, '', window.location.pathname + (novo ? '#c=' + novo : '')); ouvintes.forEach(f => f()); }
export function trocarSegredo(novo: string | null) { segredo = novo; ouvintes.forEach(f => f()); }

/** Instalação: o Android avisa por beforeinstallprompt; no iPhone é pelo menu Compartilhar. */
type PedidoDeInstalar = Event & { prompt: () => Promise<unknown> };
let pedido: PedidoDeInstalar | null = null;
const instalacao = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); pedido = ev as PedidoDeInstalar; instalacao.forEach(f => f()); });
  window.addEventListener('appinstalled', () => { pedido = null; instalacao.forEach(f => f()); });
}
export type Instalacao = 'nada' | 'instalado' | 'botao' | 'iphone' | 'menu';
function comoInstalar(): Instalacao {
  if (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'instalado';
  if (pedido) return 'botao';
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'iphone' : 'menu';
}
export function useInstalacao() {
  return useSyncExternalStore<Instalacao>(f => { instalacao.add(f); return () => { instalacao.delete(f); }; }, comoInstalar, () => 'nada');
}
export async function instalar() { const p = pedido; if (!p) return; pedido = null; await p.prompt().catch(() => undefined); instalacao.forEach(f => f()); }
