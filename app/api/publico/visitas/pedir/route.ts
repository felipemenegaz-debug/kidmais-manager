import { after, type NextRequest } from 'next/server';
import { avisarEquipeDaVisita } from '@/lib/visitas/aviso-equipe';
import { responderPedir } from '@/lib/visitas/http-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Pedido de visita da família (189). A equipe é avisada por e-mail depois de gravar. */
export const POST = rota("/api/publico/visitas/pedir", async function POST(request: NextRequest) {
  return responderPedir(request, (empresaId, motivo) => after(async () => { await avisarEquipeDaVisita(empresaId, motivo); }));
});
