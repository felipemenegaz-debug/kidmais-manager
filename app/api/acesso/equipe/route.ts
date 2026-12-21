import type { NextRequest } from 'next/server';
import { verificarOrigem } from '@/lib/http/admin-crm-api';
import { limitarPublico } from '@/lib/http/limite-publico';
import { lerJson } from '@/lib/acessos/http';
import { equipeLigada } from '@/lib/equipe/service';
import { desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { responderConvitePublico } from '@/lib/equipe/convites-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Convite da equipe (M02-F2), público: quem tem o link vê, aceita ou recusa. Só POST (GET/HEAD caem em 405 sem corpo
 * e a página /acesso/equipe é genérica), com limite de tentativas e no-store. O segredo vem no corpo, nunca na URL,
 * e nunca vai a log: erro de validação responde só "Dados inválidos".
 */
export const POST = rota("/api/acesso/equipe", async function POST(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    verificarOrigem(request);
    const limite = await limitarPublico(request, 'IDENTIDADE');
    if (limite) return limite;
    return json({ ok: true, data: await responderConvitePublico(await lerJson(request)) });
  } catch (error) { return respostaDeErro(error); }
});
