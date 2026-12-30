import { notFound } from 'next/navigation';
import QuemNaoPaga from '@/components/porta/QuemNaoPaga';
import { portaLigada } from '@/lib/porta/service';

export const dynamic = 'force-dynamic';

/** "Quem não paga" (187, F1b): a regra do buffet para as próximas festas. Desligada: "não encontrado", como os Lembretes. */
export default function Page() {
  if (!portaLigada()) notFound();
  return <QuemNaoPaga />;
}
