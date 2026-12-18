import type { Metadata } from 'next';

/**
 * Convite da equipe (M02-F2). Título neutro (a pré-visualização do link não revela buffet, função nem valor), sem
 * indexação e sem Referer: o segredo vai no fragmento (#t=) e a página não carrega análise de visitas (o Umami é só das
 * rotas públicas do site e da agenda).
 */
export const metadata: Metadata = { title: 'Convite de trabalho · iA.Fest', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function ConviteEquipeLayout({ children }: { children: React.ReactNode }) { return children; }
