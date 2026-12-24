import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'iA.Fest Equipe', description: 'Seus convites e suas festas.', manifest: '/equipe-app/manifest.webmanifest', referrer: 'no-referrer',
  robots: { index: false, follow: false }, appleWebApp: { capable: true, title: 'iA.Fest', statusBarStyle: 'black' },
  icons: { icon: [{ url: '/equipe-app/icone-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/equipe-app/icone-apple-180.png', sizes: '180x180', type: 'image/png' }] },
};
export const viewport: Viewport = { themeColor: '#090D1B', viewportFit: 'cover' };

export default function LayoutAppEquipe({ children }: { children: ReactNode }) { return children; }
