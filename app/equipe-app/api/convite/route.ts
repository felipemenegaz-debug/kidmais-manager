import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { responderConvitePeloApp } from '@/lib/equipe-app/convite';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A pessoa logada no app vê, aceita ou recusa um convite feito ao cadastro dela (B1b). Empresa e cadastro vêm da sessão. */
export const POST = rota("/equipe-app/api/convite", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const limite = await limitarPublico(request, 'IDENTIDADE');
    if (limite) return limite;
    return json({ ok: true, data: await responderConvitePeloApp(await lerCorpo(request), tokenDoApp(request)) });
  } catch (error) { return respostaDeErro(error); }
});
