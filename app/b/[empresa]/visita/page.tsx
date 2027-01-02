import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CONTATO_KIDMAIS } from '@/components/fechamento/data';
import PaginaDaProposta from '@/components/proposta/PaginaDaProposta';
import PedirVisita from '@/components/visitas/familia/PedirVisita';
import { marcaDoTopo } from '@/lib/convites/marca-do-topo';
import { visitasLigadas } from '@/lib/visitas/ligada';
import { whatsappDoBuffet } from '@/lib/visitas/pagina-publica';

export const dynamic = 'force-dynamic';

/** Fora dos buscadores e sem Referer: o convite da degustação vem depois do #, que o navegador não manda ao servidor. */
export const metadata: Metadata = {
  title: 'Visita ao buffet',
  description: 'Escolha um dia e um horário para conhecer o buffet.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  icons: { icon: [{ url: '/icone-orcamento.svg', type: 'image/svg+xml' }] },
};

/** Mesmo formato de empresas.codigo; fora dele, 404 sem ler o banco. */
const CODIGO_EMPRESA = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

/** A família escolhe o horário da visita (189). Chave desligada = 404. Quem decide se o buffet atende é a API. */
export default async function PedirVisitaPage({ params }: { params: Promise<{ empresa: string }> }) {
  if (!visitasLigadas()) notFound();
  const { empresa } = await params;
  if (!CODIGO_EMPRESA.test(empresa)) notFound();
  const [marca, whatsapp] = await Promise.all([marcaDoTopo(empresa), whatsappDoBuffet(empresa, CONTATO_KIDMAIS.whatsappUrl)]);
  return <PaginaDaProposta marca={marca} assinatura="Visita ao espaço"><PedirVisita empresa={empresa} whatsapp={whatsapp} /></PaginaDaProposta>;
}
