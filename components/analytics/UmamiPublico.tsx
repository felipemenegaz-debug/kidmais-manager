"use client";

import Script from "next/script";
import { useEffect } from "react";
import {
  configuracaoUmamiPublico,
  descarregarFilaPublica,
  instalarAntesDeEnviar,
  NOME_ANTES_DE_ENVIAR,
  registrarEventoPublico,
  registrarPaginaPublica,
  type EventoPublico,
  type RotaPublica,
} from "@/lib/analytics/umami-publico";

// Acesso literal para o Next embutir os valores no build do cliente. Sem os dois, o componente não renderiza nada.
const CONFIG = configuracaoUmamiPublico({
  NEXT_PUBLIC_UMAMI_SCRIPT_URL: process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL,
  NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: process.env.NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID,
});

/** Evento de abertura de cada página (leva o código do buffet; o page view não leva propriedades). */
const ABERTURA: Record<RotaPublica, EventoPublico> = {
  "/buffet": "buffet-visto",
  "/disponibilidade": "disponibilidade-vista",
  "/saloes": "saloes-vistos",
  "/orcamento": "orcamento-aberto",
  "/meu-pedido": "meu-pedido-aberto",
  "/minha-festa": "minha-festa-aberta",
  "/convite": "convite-aberto",
};

// Evita o page view duplicado do StrictMode (efeito montado duas vezes) sem impedir uma nova visita à mesma página.
let ultimaVista: { chave: string; em: number } | null = null;

/**
 * Umami das páginas públicas dos buffets: script sem envio automático (data-auto-track="false"), com o filtro
 * data-before-send e sem Referer no pedido do script. Registra o page view com o nome de rota e o evento de abertura
 * com o código público do buffet. Detalhes de privacidade em lib/analytics/umami-publico.ts.
 */
export default function UmamiPublico({ rota, empresa, dados }: {
  rota: RotaPublica;
  empresa?: string | null;
  /** Propriedades extras do evento de abertura (filtradas pela lista do evento). */
  dados?: Record<string, string>;
}) {
  const extras = dados ? JSON.stringify(dados) : "";
  useEffect(() => {
    if (!CONFIG) return;
    instalarAntesDeEnviar();
    const chave = `${rota}|${empresa ?? ""}|${extras}`;
    const agora = Date.now();
    if (ultimaVista && ultimaVista.chave === chave && agora - ultimaVista.em < 1000) return;
    ultimaVista = { chave, em: agora };
    registrarPaginaPublica(rota);
    registrarEventoPublico(ABERTURA[rota], { ...(extras ? JSON.parse(extras) : {}), empresa } as never, undefined, rota);
  }, [rota, empresa, extras]);

  if (!CONFIG) return null;
  return (
    <Script
      id="umami-publico"
      src={CONFIG.src}
      strategy="afterInteractive"
      referrerPolicy="no-referrer"
      data-website-id={CONFIG.websiteId}
      data-auto-track="false"
      data-exclude-search="true"
      data-exclude-hash="true"
      data-do-not-track="true"
      data-before-send={NOME_ANTES_DE_ENVIAR}
      onLoad={() => { descarregarFilaPublica(); }}
      onReady={() => { descarregarFilaPublica(); }}
    />
  );
}
