'use client';
import Script from 'next/script';
import { instalarAntesDeEnviar, NOME_ANTES_DE_ENVIAR, type ConfiguracaoUmami } from '@/lib/analytics/umami';

/**
 * Script do Umami do site de venda. A barreira (data-before-send) é instalada no render, antes do efeito do <Script>
 * que injeta o rastreador: nenhuma carga sai sem passar por ela. Detalhes de privacidade em lib/analytics/umami.ts.
 */
export default function UmamiVenda({ config }: { config: ConfiguracaoUmami | null }) {
    if (!config) return null;
    instalarAntesDeEnviar();
    return <Script
        id="umami-venda"
        src={config.src}
        strategy="afterInteractive"
        referrerPolicy="no-referrer"
        data-website-id={config.websiteId}
        data-exclude-hash="true"
        data-before-send={NOME_ANTES_DE_ENVIAR}
    />;
}
