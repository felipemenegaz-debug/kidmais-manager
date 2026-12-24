import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { comandarHistoricoDoApp, consultarHistoricoDoApp, paginasPedidas } from '@/lib/equipe-app/historico';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Festas passadas e notas, por buffet aberto na sessão do aparelho (M02-F5b). */
export const GET = rota("/equipe-app/api/historico", async function GET(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    const limite = await limitarPublico(request, 'LEITURA');
    if (limite) return limite;
    return json({ ok: true, data: await consultarHistoricoDoApp(tokenDoApp(request), paginasPedidas(request.nextUrl.searchParams.get('paginas'))) });
  } catch (error) { return respostaDeErro(error); }
});

/** A pessoa registra que o buffet a dispensou, contesta um registro do buffet ou responde à contestação dele. */
export const POST = rota("/equipe-app/api/historico", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const limite = await limitarPublico(request, 'LEITURA');
    if (limite) return limite;
    return json({ ok: true, data: await comandarHistoricoDoApp(await lerCorpo(request), tokenDoApp(request), paginasPedidas(request.nextUrl.searchParams.get('paginas'))) });
  } catch (error) { return respostaDeErro(error); }
});
