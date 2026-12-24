import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { consultarFestasDaEquipe } from '@/lib/equipe/lista-festas.service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Página Equipes (M02-F1b): próximas festas e a situação da equipe de cada uma. Só leitura, sem valores.
 * `?de=AAAA-MM-DD&ate=AAAA-MM-DD` (padrão: hoje a 60 dias; teto de 180) e `?incompletas=1`.
 * `depois`: quantas festas há depois do período e a data da próxima (null quando não há).
 */
export const GET = rota("/api/admin/equipe/festas", async function GET(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const q = request.nextUrl.searchParams;
    return json({ ok: true, data: await consultarFestasDaEquipe(contexto(request), { de: q.get('de'), ate: q.get('ate'), soIncompletas: q.get('incompletas') === '1' }) });
  } catch (error) { return respostaDeErro(error); }
});
