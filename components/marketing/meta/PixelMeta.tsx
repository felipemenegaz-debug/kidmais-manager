'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { COOKIE_CONSENTIMENTO, cookieDeConsentimento, cookieDoFbclid, lerCookie } from '@/lib/marketing/meta/consentimento';
import styles from './PixelMeta.module.css';

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  loaded: boolean;
  version: string;
  push: unknown;
};
type JanelaMeta = Window & { fbq?: Fbq; _fbq?: Fbq };
type EventoMeta = 'ViewContent' | 'InitiateCheckout' | 'Lead';
type Pendente = { evento: EventoMeta; dados: Record<string, unknown>; eventId: string };
type RegistrarEvento = (evento: EventoMeta, dados: Record<string, unknown>, eventId: string) => void;

export const SCRIPT_META = 'https://connect.facebook.net/en_US/fbevents.js';
const ContextoMeta = createContext<RegistrarEvento>(() => {});
const iniciados = new Set<string>();
let paginaAtual: symbol | null = null;
let carregamento: Promise<void> | undefined;

function seguro() { return location.protocol === 'https:'; }
function aceitoAgora() { return lerCookie(document.cookie, COOKIE_CONSENTIMENTO) === 'aceito'; }

function carregarSdk(src: string) {
  const w = window as JanelaMeta;
  if (w.fbq?.callMethod) return Promise.resolve();
  if (!w.fbq) {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
    } as Fbq;
    fbq.push = fbq; fbq.loaded = true; fbq.version = '2.0'; fbq.queue = [];
    w.fbq = fbq; w._fbq = fbq;
  }
  return carregamento ??= new Promise<void>((resolve) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = src;
    script.dataset.metaPixel = '1';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      carregamento = undefined;
      resolve();
    };
    document.head.appendChild(script);
  });
}

function criarPaginaMeta(pixelId: string) {
  const id = Symbol();
  const pendentes: Pendente[] = [];
  let pageViewEmitido = false;
  function ativa() { return paginaAtual === id; }
  function limpar() { pendentes.length = 0; }

  function executar(...args: unknown[]) {
    const fbq = (window as JanelaMeta).fbq;
    if (!ativa() || !fbq?.callMethod || !aceitoAgora()) return false;
    fbq(...args);
    return true;
  }

  function descarregarPendentes() {
    if (!ativa()) return;
    if (decisaoDoCookie() === 'recusado') limpar();
    if (!iniciados.has(pixelId)) {
      if (!executar('set', 'autoConfig', false, pixelId) || !executar('init', pixelId)) return;
      iniciados.add(pixelId);
    }
    if (!pageViewEmitido) {
      if (!executar('trackSingle', pixelId, 'PageView')) return;
      pageViewEmitido = true;
    }
    while (pendentes.length) {
      const p = pendentes[0];
      if (!executar('trackSingle', pixelId, p.evento, p.dados, { eventID: p.eventId })) return;
      pendentes.shift();
    }
  }

  const registrar: RegistrarEvento = (evento, dados, eventId) => {
    if (!ativa()) return;
    if (decisaoDoCookie() === 'recusado') {
      limpar();
      return;
    }
    if (!pendentes.some((p) => p.eventId === eventId)) pendentes.push({ evento, dados, eventId });
    if (pendentes.length > 20) pendentes.shift();
    descarregarPendentes();
  };
  return {
    ativa, limpar, registrar, descarregarPendentes,
    entrar() {
      paginaAtual = id;
      return () => {
        if (ativa()) paginaAtual = null;
        limpar();
      };
    },
  };
}

/** A função fica vinculada à página que a obteve, inclusive quando usada após um await. */
export function useEventoMeta() {
  return useContext(ContextoMeta);
}

/** Id de uma ocorrência lógica, preservado pela tela se o efeito rodar novamente. */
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

function PixelDaPagina({ pixelId, scriptSrc, children }: { pixelId: string; scriptSrc: string; children?: ReactNode }) {
  const [pagina] = useState(() => criarPaginaMeta(pixelId));
  const lida = useSyncExternalStore(semAssinatura, decisaoDoCookie, () => 'lendo' as const);
  const [escolha, setEscolha] = useState<'aceito' | 'recusado' | null>(null);
  const decisao = escolha ?? lida;

  useLayoutEffect(() => pagina.entrar(), [pagina]);

  useEffect(() => {
    if (!pagina.ativa()) return;
    if (decisaoDoCookie() === 'recusado') pagina.limpar();
    if (decisao !== 'aceito' || !aceitoAgora()) return;
    guardarFbclid();
    void carregarSdk(scriptSrc).then(pagina.descarregarPendentes);
  }, [pagina, scriptSrc, decisao]);

  function decidir(valor: 'aceito' | 'recusado') {
    document.cookie = cookieDeConsentimento(valor, seguro());
    if (valor === 'recusado') pagina.limpar();
    setEscolha(valor);
  }

  return <ContextoMeta.Provider value={pagina.registrar}>
    {children}
    {decisao === null && <aside className={styles.aviso} role="dialog" aria-live="polite" aria-label="Aviso de cookies" data-aviso-cookies>
      <p>Usamos cookies da Meta para medir os anúncios que trouxeram você até aqui. Só ativamos se você aceitar.
        {' '}<a href="/privacidade" target="_blank" rel="noopener">Saiba mais</a></p>
      <div className={styles.botoes}>
        <button type="button" className={styles.recusar} onClick={() => decidir('recusado')}>Recusar</button>
        <button type="button" className={styles.aceitar} onClick={() => decidir('aceito')}>Aceitar</button>
      </div>
    </aside>}
  </ContextoMeta.Provider>;
}

/** `scriptSrc` permite usar um SDK inerte na prova local. */
export default function PixelMeta({ pixelId, children, scriptSrc = SCRIPT_META }: {
  pixelId: string | null; children?: ReactNode; scriptSrc?: string;
}) {
  if (!pixelId) return children ?? null;
  return <PixelDaPagina key={pixelId} pixelId={pixelId} scriptSrc={scriptSrc}>{children}</PixelDaPagina>;
}
