import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { desligada, json, lerCorpo, respostaDeErro, verificarOrigem } from '@/lib/equipe-app/http';
import { codigoVale, cotaDoPedido, empresaDoPedido, pedirCadastro } from '@/lib/equipe-app/pedidos';
import { limitarConsultaDeCadastro, limitarConsultaSemOrigem, limitarPedidoDeCadastro } from '@/lib/http/limite-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Pedido de cadastro com o código do buffet (M02-F5b). "ver" devolve só o nome do buffet; "enviar" conta no limite estrito. */
export const POST = rota("/equipe-app/api/pedido", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    // Toda chamada conta no limite contra enumeração: o código é curto. Sem origem confiável, conta por buffet, e um buffet não gasta a cota do outro.
    const admissao = limitarConsultaDeCadastro(request);
    if (admissao) return admissao;
    const corpo = await lerCorpo(request);
    const consulta = await limitarConsultaSemOrigem(request, () => cotaDoPedido(corpo));
    if (consulta) return consulta;
    const empresaId = await empresaDoPedido(corpo);
    codigoVale(empresaId);
    const envio = (corpo as { acao?: unknown }).acao === 'ver' ? null : limitarPedidoDeCadastro(request, empresaId);
    if (envio) return envio;
    return json({ ok: true, data: await pedirCadastro(corpo) });
  } catch (error) { return respostaDeErro(error); }
});
