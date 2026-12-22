import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { sairDoApp } from '@/lib/equipe-app/conta';
import { desligada, json, lerJson, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { cookieApagadoApp } from '@/lib/equipe-app/segredo';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Sair deste aparelho (apaga o cookie, com ou sem sessão válida) ou encerrar só os outros aparelhos da pessoa. */
export const POST = rota("/equipe-app/api/sair", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const corpo = await lerJson(request);
    const data = await sairDoApp(corpo, tokenDoApp(request));
    const res = json({ ok: true, data });
    if ((corpo as { outros?: unknown }).outros !== true) res.cookies.set(cookieApagadoApp());
    return res;
  } catch (error) { return respostaDeErro(error); }
});
