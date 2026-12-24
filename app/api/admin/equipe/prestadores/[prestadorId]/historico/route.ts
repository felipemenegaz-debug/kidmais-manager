import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { comandarHistorico, consultarHistorico, paginasPedidas } from '@/lib/equipe-app/historico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ prestadorId: string }> };

/** Histórico de festas do profissional com este buffet e a nota calculada (M02-F5b). */
export const GET = rota("/api/admin/equipe/prestadores/[prestadorId]/historico", async function GET(request: NextRequest, { params }: Params) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarHistorico((await params).prestadorId, contexto(request), paginasPedidas(request.nextUrl.searchParams.get('paginas'))) });
  } catch (error) { return respostaDeErro(error); }
});

/** Registra o que aconteceu numa festa, contesta o registro da pessoa ou responde à contestação dela. */
export const POST = rota("/api/admin/equipe/prestadores/[prestadorId]/historico", async function POST(request: NextRequest, { params }: Params) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarHistorico((await params).prestadorId, await request.json(), contexto(request), paginasPedidas(request.nextUrl.searchParams.get('paginas'))) });
  } catch (error) { return respostaDeErro(error); }
});
