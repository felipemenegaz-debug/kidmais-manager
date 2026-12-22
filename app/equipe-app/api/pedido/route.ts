import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, verificarOrigem } from '@/lib/equipe-app/http';
import { pedirCadastro } from '@/lib/equipe-app/pedidos';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Pedido de cadastro com o código do buffet (M02-F5b). "ver" devolve só o nome do buffet; "enviar" conta no limite estrito. */
export const POST = rota("/equipe-app/api/pedido", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    // Toda chamada conta no limite contra enumeração: o código é curto. O envio conta também no limite de pedidos.
    const admissao = await limitarPublico(request, 'IDENTIDADE');
    if (admissao) return admissao;
    const corpo = await lerCorpo(request);
    const limite = (corpo as { acao?: unknown } | null)?.acao === 'ver' ? null : await limitarPublico(request, 'PEDIDO');
    if (limite) return limite;
    return json({ ok: true, data: await pedirCadastro(corpo) });
  } catch (error) { return respostaDeErro(error); }
});
