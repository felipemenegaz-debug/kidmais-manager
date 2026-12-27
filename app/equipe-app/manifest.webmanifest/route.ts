import { desligada } from '@/lib/equipe-app/http';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Manifesto do aplicativo do freelancer. Fica aqui, e não em app/manifest.ts, para só estas páginas serem instaláveis (o site e o
 * painel não mudam). O service worker (sw.js) só mostra a tela "Sem conexão": nenhum dado pessoal fica guardado fora do servidor.
 */
export const GET = rota("/equipe-app/manifest.webmanifest", async function GET() {
  if (!appLigado()) return desligada();
  return new Response(JSON.stringify({
    id: '/equipe-app', name: 'iA.Fest Equipe', short_name: 'iA.Fest', description: 'Seus convites e suas festas.', lang: 'pt-BR',
    start_url: '/equipe-app', scope: '/equipe-app', display: 'standalone', background_color: '#090D1B', theme_color: '#090D1B',
    icons: [
      { src: '/equipe-app/icone-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/equipe-app/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/equipe-app/icone-mascara-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' } });
});
