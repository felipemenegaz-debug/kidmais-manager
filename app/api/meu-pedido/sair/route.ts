import type { NextRequest } from 'next/server';
import { responderArea } from '@/lib/area-familia/http';
import { cookieSaidaMeuPedido } from '@/lib/pre-reserva/acesso-pedido';
import { rotaMeuPedido } from '@/lib/pre-reserva/http-familia';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Encerra o acesso neste aparelho. Não exige sessão válida: sair de novo, ou com a sessão vencida, também responde ok.
export async function POST(request: NextRequest) {
  return rotaMeuPedido(request, async ({ empresaId }) => {
    const resposta = responderArea({ ok: true });
    resposta.cookies.set(cookieSaidaMeuPedido(empresaId));
    return resposta;
  });
}
