'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { COOKIE_CONSENTIMENTO, cookieDeConsentimento, cookieDoFbclid, lerCookie } from '@/lib/marketing/meta/consentimento';
import styles from './PixelMeta.module.css';

/**
 * Aviso de cookies + pixel da Meta nas páginas públicas. Sem pixel configurado e ligado, não renderiza nada.
 * O script da Meta (connect.facebook.net) só é inserido depois do Aceitar; Recusar grava a escolha e nada carrega.
 * Os eventos da página (ViewContent, InitiateCheckout, Lead) passam por `eventoMeta`, que espera o pixel e some sem
 * consentimento.
 *
 * Várias empresas na mesma aba (navegação do Next sem recarregar): cada evento sai com `trackSingle` para o pixel da
 * página atual, nunca `track` (que iria para todos os pixels já iniciados). Ao trocar de página ou de pixel, os eventos
 * pendentes da página anterior são descartados. O envio confere o cookie 'aceito' na hora de sair.
 */

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; loaded: boolean; version: string; push: unknown };
type Pendente = { pixel: string | null; evento: string; dados: Record<string, unknown>; eventId?: string };
type EstadoMeta = { pixelAtual: string | null; iniciados: string[]; pendentes: Pendente[] };
type JanelaMeta = Window & { fbq?: Fbq; _fbq?: Fbq; __iafestMeta?: EstadoMeta };

export const SCRIPT_META = 'https://connect.facebook.net/en_US/fbevents.js';

function seguro() { return typeof location !== 'undefined' && location.protocol === 'https:'; }

function estado() {
  return ((window as JanelaMeta).__iafestMeta ??= { pixelAtual: null, iniciados: [], pendentes: [] });
}

function aceitoAgora() { return lerCookie(document.cookie, COOKIE_CONSENTIMENTO) === 'aceito'; }

function carregarPixel(pixelId: string, src: string) {
  const w = window as JanelaMeta;
  if (!w.fbq) {
    const fbq = function (...args: unknown[]) { if (fbq.callMethod) fbq.callMethod(...args); else fbq.queue.push(args); } as Fbq;
    fbq.push = fbq; fbq.loaded = true; fbq.version = '2.0'; fbq.queue = [];
    w.fbq = fbq; w._fbq = fbq;
    const s = document.createElement('script');
    s.async = true; s.src = src; s.dataset.metaPixel = '1';
    document.head.appendChild(s);
  }
  const m = estado();
  if (!m.iniciados.includes(pixelId)) { w.fbq!('init', pixelId); m.iniciados.push(pixelId); }
  w.fbq!('trackSingle', pixelId, 'PageView');
}

function descarregarPendentes() {
  const w = window as JanelaMeta;
  const m = w.__iafestMeta;
  if (!m || !w.fbq || !m.pixelAtual || !m.iniciados.includes(m.pixelAtual) || !aceitoAgora()) return;
  const pixel = m.pixelAtual;
  for (const p of m.pendentes.splice(0)) {
    if (p.pixel !== null && p.pixel !== pixel) continue; // de outra página/empresa: não sai
    w.fbq('trackSingle', pixel, p.evento, p.dados, p.eventId ? { eventID: p.eventId } : undefined);
  }
}

/** Dispara um evento padrão; antes do Aceitar fica guardado na página e só sai se a pessoa aceitar. */
export function eventoMeta(evento: 'ViewContent' | 'InitiateCheckout' | 'Lead', dados: Record<string, unknown> = {}, eventId?: string) {
  if (typeof window === 'undefined') return;
  if (lerCookie(document.cookie, COOKIE_CONSENTIMENTO) === 'recusado') return;
  // A fila existe mesmo antes do componente montar (efeitos dos filhos rodam antes); sem pixel na página, nada a lê.
  const m = estado();
  m.pendentes.push({ pixel: m.pixelAtual, evento, dados, eventId });
  if (m.pendentes.length > 20) m.pendentes.shift();
  descarregarPendentes();
}

/**
 * Id de uma ocorrência lógica (uma visita à tela, um início de pedido). Guardado num useRef pela tela, o mesmo id
 * volta se o efeito rodar de novo, e a Meta descarta a repetição.
 */
export function idDeOcorrenciaMeta(prefixo: 'view' | 'checkout') {
  const c = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefixo}-${c}`;
}

function guardarFbclid() {
  const fbclid = new URLSearchParams(location.search).get('fbclid');
  const cookie = fbclid ? cookieDoFbclid(fbclid, Date.now(), seguro()) : null;
  if (cookie) document.cookie = cookie;
}

function semAssinatura() { return () => {}; }

function decisaoDoCookie(): 'aceito' | 'recusado' | null {
  const atual = lerCookie(document.cookie, COOKIE_CONSENTIMENTO);
  return atual === 'aceito' || atual === 'recusado' ? atual : null;
}

/** `scriptSrc` existe só para a prova local (página de preview) trocar o script da Meta por um inerte. */
export default function PixelMeta({ pixelId, scriptSrc = SCRIPT_META }: { pixelId: string | null; scriptSrc?: string }) {
  // No servidor e na hidratação a decisão é 'lendo' (nada aparece); no navegador vem do cookie.
  const lida = useSyncExternalStore(semAssinatura, decisaoDoCookie, () => 'lendo' as const);
  const [escolha, setEscolha] = useState<'aceito' | 'recusado' | null>(null);
  const decisao = escolha ?? lida;

  useEffect(() => {
    const m = estado();
    // Pendentes de outro pixel (página anterior) não servem a esta; os sem pixel (filhos montados antes) passam a ser desta.
    m.pendentes = m.pendentes.filter((p) => p.pixel === null || p.pixel === pixelId).map((p) => ({ ...p, pixel: pixelId }));
    m.pixelAtual = pixelId;
    if (pixelId && lida === 'aceito') { guardarFbclid(); carregarPixel(pixelId, scriptSrc); descarregarPendentes(); }
    return () => {
      // Saiu da página (ou trocou de pixel): nada guardado aqui sai depois para outra empresa.
      const atual = estado();
      atual.pixelAtual = null;
      atual.pendentes = [];
    };
  }, [pixelId, scriptSrc, lida]);

  if (!pixelId || decisao !== null) return null;

  function decidir(valor: 'aceito' | 'recusado') {
    document.cookie = cookieDeConsentimento(valor, seguro());
    setEscolha(valor);
    // Relê o cookie: se o navegador não gravou (cookies bloqueados), nada carrega.
    if (decisaoDoCookie() === 'aceito' && pixelId) { guardarFbclid(); carregarPixel(pixelId, scriptSrc); descarregarPendentes(); }
    else estado().pendentes = [];
  }

  return <aside className={styles.aviso} role="dialog" aria-live="polite" aria-label="Aviso de cookies" data-aviso-cookies>
    <p>Usamos cookies da Meta para medir os anúncios que trouxeram você até aqui. Só ativamos se você aceitar.
      {' '}<a href="/privacidade" target="_blank" rel="noopener">Saiba mais</a></p>
    <div className={styles.botoes}>
      <button type="button" className={styles.recusar} onClick={() => decidir('recusado')}>Recusar</button>
      <button type="button" className={styles.aceitar} onClick={() => decidir('aceito')}>Aceitar</button>
    </div>
  </aside>;
}
