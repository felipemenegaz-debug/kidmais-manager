import type { NextRequest } from 'next/server';
import { naoEncontrada, responderArea } from '@/lib/area-familia/http';
import { withTransaction } from '@/lib/db/postgres';
import { abrirSessaoDaRequisicao, idDoPedido, rotaMeuPedido } from '@/lib/pre-reserva/http-familia';
import { comprovanteLigado, enviarComprovante, lerFormularioComprovante, listarComprovantesDaFamilia } from '@/lib/pre-reserva/comprovante';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Rota = { params: Promise<{ pedidoId: string }> };

// Comprovante do sinal (plano r3.1, 145). Desligado pela chave PRE_RESERVA_COMPROVANTE: 404, como se não existisse.
export const POST = rota("/api/meu-pedido/[pedidoId]/comprovante", async function POST(request: NextRequest, rota: Rota) {
  if (!comprovanteLigado()) return naoEncontrada();
  return rotaMeuPedido(request, async (contexto) => {
    const pedido = idDoPedido((await rota.params).pedidoId);
    // A sessão vem do cookie antes de ler até 10 MB do corpo.
    const sessao = abrirSessaoDaRequisicao(request, contexto);
    const envio = await lerFormularioComprovante(request);
    const data = await withTransaction(tx => enviarComprovante(tx, contexto.empresaId, sessao, pedido, envio, contexto.pepper));
    return responderArea({ ok: true, data }, 202);
  }, 'PEDIDO');
});

export const GET = rota("/api/meu-pedido/[pedidoId]/comprovante", async function GET(request: NextRequest, rota: Rota) {
  if (!comprovanteLigado()) return naoEncontrada();
  return rotaMeuPedido(request, async (contexto) => {
    const pedido = idDoPedido((await rota.params).pedidoId);
    const data = await withTransaction(tx =>
      listarComprovantesDaFamilia(tx, contexto.empresaId, abrirSessaoDaRequisicao(request, contexto), pedido, contexto.pepper));
    return responderArea({ ok: true, data });
  });
});
