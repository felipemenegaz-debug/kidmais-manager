import type { NextRequest } from 'next/server';
import { responderPedido } from '@/lib/visitas/http-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Situação do pedido pelo link da família, só leitura (189). */
export const POST = rota("/api/publico/visitas/pedido", async function POST(request: NextRequest) {
  return responderPedido(request);
});
