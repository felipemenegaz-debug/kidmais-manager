import Script from 'next/script';
import type { ConfiguracaoUmami } from '@/lib/analytics/umami';

/** Script do Umami só no site de venda (montado pelo SiteVenda). Sem configuração, não renderiza nada. */
export default function UmamiVenda({ config }: { config: ConfiguracaoUmami | null }) {
    if (!config) return null;
    return <Script id="umami-venda" src={config.src} data-website-id={config.websiteId} strategy="afterInteractive" />;
}
