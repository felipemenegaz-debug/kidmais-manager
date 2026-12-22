import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { comandarAcessoAoApp, consultarAcessoAoApp } from '@/lib/equipe-app/painel';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ prestadorId: string }> };

/** Situação do acesso do profissional ao aplicativo (M02-F5a). Nunca devolve o link: ele só aparece ao ser gerado. */
export const GET = rota("/api/admin/equipe/prestadores/[prestadorId]/aplicativo", async function GET(request: NextRequest, { params }: Params) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarAcessoAoApp((await params).prestadorId, contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Gera o link pessoal (só a Gestão; o anterior deixa de valer) ou encerra o acesso. O sistema não envia nada. */
export const POST = rota("/api/admin/equipe/prestadores/[prestadorId]/aplicativo", async function POST(request: NextRequest, { params }: Params) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarAcessoAoApp((await params).prestadorId, await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
