import { after, type NextRequest } from 'next/server';
import { avisarEquipeDaVisita } from '@/lib/visitas/aviso-equipe';
import { responderComando } from '@/lib/visitas/http-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A família aceita, troca ou cancela pelo link (189). */
export const POST = rota("/api/publico/visitas/responder", async function POST(request: NextRequest) {
  return responderComando(request, (empresaId, motivo) => after(async () => { await avisarEquipeDaVisita(empresaId, motivo); }));
});
