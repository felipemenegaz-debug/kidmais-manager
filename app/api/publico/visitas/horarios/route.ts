import type { NextRequest } from 'next/server';
import { responderHorarios } from '@/lib/visitas/http-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Horários de visita para a família escolher (189). Sem dado de outra pessoa; convite da degustação no corpo. */
export const POST = rota("/api/publico/visitas/horarios", async function POST(request: NextRequest) {
  return responderHorarios(request);
});
