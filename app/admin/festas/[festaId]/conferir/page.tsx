import { notFound } from 'next/navigation';
import ConferirFesta from '@/components/porta/ConferirFesta';
import { portaLigada } from '@/lib/porta/service';
// Conferência da contagem (F2, PORTA_FESTA_ENABLED). A permissão é da API: só a Gestão (FESTA_CORRIGIR).
export default async function Page({ params }: { params: Promise<{ festaId: string }> }) {
  if (!portaLigada()) notFound();
  const { festaId } = await params;
  return <ConferirFesta key={festaId} festaId={festaId} />;
}
