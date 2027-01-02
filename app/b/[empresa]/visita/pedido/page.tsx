import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CONTATO_KIDMAIS } from '@/components/fechamento/data';
import PaginaDaProposta from '@/components/proposta/PaginaDaProposta';
import PedidoDaVisita from '@/components/visitas/familia/PedidoDaVisita';
import { marcaDoTopo } from '@/lib/convites/marca-do-topo';
import { visitasLigadas } from '@/lib/visitas/ligada';
import { whatsappDoBuffet } from '@/lib/visitas/pagina-publica';

export const dynamic = 'force-dynamic';

/** Fora dos buscadores e sem Referer: o link da família vem depois do #, que o navegador não manda ao servidor. */
export const metadata: Metadata = {
  title: 'Seu pedido de visita',
  description: 'Acompanhe, mude ou cancele o seu pedido.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  icons: { icon: [{ url: '/icone-orcamento.svg', type: 'image/svg+xml' }] },
};

/** Mesmo formato de empresas.codigo; fora dele, 404 sem ler o banco. */
const CODIGO_EMPRESA = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

/** A família acompanha o pedido (189). Chave desligada = 404. Quem decide se o buffet atende é a API. */
export default async function PedidoDaVisitaPage({ params }: { params: Promise<{ empresa: string }> }) {
  if (!visitasLigadas()) notFound();
  const { empresa } = await params;
  if (!CODIGO_EMPRESA.test(empresa)) notFound();
  const [marca, whatsapp] = await Promise.all([marcaDoTopo(empresa), whatsappDoBuffet(empresa, CONTATO_KIDMAIS.whatsappUrl)]);
  return <PaginaDaProposta marca={marca} assinatura="Seu pedido de visita"><PedidoDaVisita empresa={empresa} whatsapp={whatsapp} /></PaginaDaProposta>;
}
