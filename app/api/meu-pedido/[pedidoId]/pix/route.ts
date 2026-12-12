import type { NextRequest } from 'next/server';
import { responderArea } from '@/lib/area-familia/http';
import { withTransaction } from '@/lib/db/postgres';
import { abrirSessaoDaRequisicao, idDoPedido, rotaMeuPedido } from '@/lib/pre-reserva/http-familia';
import { pixMeuPedido } from '@/lib/pre-reserva/meu-pedido';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = rota("/api/meu-pedido/[pedidoId]/pix", async function GET(request: NextRequest, rota: { params: Promise<{ pedidoId: string }> }) {
  return rotaMeuPedido(request, async (contexto) => {
    const pedido = idDoPedido((await rota.params).pedidoId);
    const data = await withTransaction(tx =>
      pixMeuPedido(tx, contexto.empresaId, abrirSessaoDaRequisicao(request, contexto), pedido, contexto.pepper));
    return responderArea({ ok: true, data });
  });
});
