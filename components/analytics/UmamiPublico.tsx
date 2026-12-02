"use client";

import { useEffect, useRef } from "react";
import {
  montarUmamiPublico,
  registrarEntradaMinhaFestaPendente,
  registrarEventoPublico,
  registrarPaginaPublica,
  type EventoPublico,
  type RotaPublica,
} from "@/lib/analytics/umami-publico";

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
  const ultimaVista = useRef<string | null>(null);
  const extras = dados ? JSON.stringify(dados) : "";
  useEffect(() => {
    const chave = `${rota}|${empresa ?? ""}|${extras}`;
    if (ultimaVista.current === chave) return;
    const montado = montarUmamiPublico(empresa);
    if (rota === "/minha-festa") registrarEntradaMinhaFestaPendente(empresa);
    if (!montado) return;
    ultimaVista.current = chave;
    registrarPaginaPublica(rota);
    registrarEventoPublico(ABERTURA[rota], { ...(extras ? JSON.parse(extras) : {}), empresa } as never, undefined, rota);
  }, [rota, empresa, extras]);

  return null;
}
