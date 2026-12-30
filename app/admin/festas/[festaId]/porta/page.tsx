import ListaPorta from '@/components/convites/ListaPorta';
import PortaFesta from '@/components/porta/PortaFesta';
import { portaLigada } from '@/lib/porta/service';
// Porta da festa (F1b, PORTA_FESTA_ENABLED). Desligada, ou em ?visao=lista, é a lista só de leitura para imprimir (F0). A permissão é
// conferida na API das duas (FESTA_CONSULTAR), como no editor do convite.
export default async function Page({ params, searchParams }: { params: Promise<{ festaId: string }>; searchParams: Promise<{ visao?: string | string[] }> }) {
  const { festaId } = await params;
  if (!portaLigada() || (await searchParams).visao === 'lista') return <ListaPorta key={festaId} festaId={festaId} />;
  return <PortaFesta key={festaId} festaId={festaId} />;
}
