import type { Metadata } from 'next';
import { cache } from 'react';
import ConvitePublico from '@/components/convites/ConvitePublico';
import { publico } from '@/lib/convites/service';
const base: Metadata = { title: 'Você está convidado!', description: 'Um momento especial espera por você.', robots: { index: false, follow: false }, referrer: 'no-referrer' };
const ICONE_NEUTRO: Metadata['icons'] = { icon: [{ url: '/icone-orcamento.svg', type: 'image/svg+xml' }] };
type Parametros = { params: Promise<{ token: string }> };
/** Uma leitura por pedido (metadata e página). */
const lerPublico = cache((token: string) => publico(token));
/** A própria Kidmais mantém o ícone da raiz; outro buffet, convite indisponível ou dúvida levam o ícone neutro. */
export async function generateMetadata({ params }: Parametros): Promise<Metadata> {
  const { token } = await params;
  try { if ((await lerPublico(token)).marcaKidmais) return base; } catch { /* Sem prova da empresa: neutro. */ }
  return { ...base, icons: ICONE_NEUTRO };
}
export default async function Page({ params }: Parametros) {
  const { token } = await params;
  // Só o código público do buffet vai à medição (Umami); o token nunca sai daqui para ela.
  const empresa = await lerPublico(token).then(({ c }) => c.empresa_codigo ?? null).catch(() => null);
  return <ConvitePublico token={token} empresaEvento={empresa} />;
}
