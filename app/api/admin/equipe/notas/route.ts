import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { consultarNotas } from '@/lib/equipe-app/historico';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Nota do buffet e a dos profissionais dele (M02-F5b). */
export const GET = rota("/api/admin/equipe/notas", async function GET(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarNotas(contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
