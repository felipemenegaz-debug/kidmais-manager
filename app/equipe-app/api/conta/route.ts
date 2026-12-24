import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { comandarConta } from '@/lib/equipe-app/exclusao';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { cookieApagadoApp } from '@/lib/equipe-app/segredo';
import { exclusaoPermitida } from '@/lib/http/limite-publico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A pessoa confere o que acontece e exclui a própria conta. Excluída, o cookie deste aparelho sai junto. */
export const POST = rota("/equipe-app/api/conta", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const limite = await limitarPublico(request, 'LEITURA');
    if (limite) return limite;
    const data = await comandarConta(await lerCorpo(request), tokenDoApp(request), exclusaoPermitida);
    const res = json({ ok: true, data });
    if ('excluida' in data) res.cookies.set(cookieApagadoApp());
    return res;
  } catch (error) { return respostaDeErro(error); }
});
