import HubConfiguracoes from '@/components/admin/HubConfiguracoes';
import { portaLigada } from '@/lib/porta/service';

/** Dinâmica: a chave da porta da festa é lida a cada pedido, não no build. */
export const dynamic = 'force-dynamic';

export default function Page() {
  return <HubConfiguracoes porta={portaLigada()} />;
}
