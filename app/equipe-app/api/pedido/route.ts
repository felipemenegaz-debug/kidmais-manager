import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, verificarOrigem } from '@/lib/equipe-app/http';
import { empresaDoPedido, pedirCadastro } from '@/lib/equipe-app/pedidos';
import { limitarPedidoDeCadastro } from '@/lib/http/limite-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Pedido de cadastro com o código do buffet (M02-F5b). "ver" devolve só o nome do buffet; "enviar" conta no limite estrito. */
export const POST = rota("/equipe-app/api/pedido", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    // Toda chamada conta no limite contra enumeração: o código é curto. O envio conta também no limite por origem e por buffet.
    const admissao = await limitarPublico(request, 'IDENTIDADE');
    if (admissao) return admissao;
    const corpo = await lerCorpo(request);
    if ((corpo as { acao?: unknown } | null)?.acao !== 'ver') {
      const empresaId = await empresaDoPedido(corpo), limite = empresaId ? limitarPedidoDeCadastro(request, empresaId) : null;
      if (limite) return limite;
    }
    return json({ ok: true, data: await pedirCadastro(corpo) });
  } catch (error) { return respostaDeErro(error); }
});
