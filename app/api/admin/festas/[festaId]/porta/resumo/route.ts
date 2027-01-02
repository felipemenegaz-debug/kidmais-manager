import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { consultarResumoDaPorta, portaLigada } from '@/lib/porta/service';
import { contexto, desligada, json } from '@/lib/equipe/http';
import { respostaDaPorta } from '@/lib/porta/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Contagem da porta para a página da festa: só números, sem valor. Desligada = 404. */
export const GET = rota("/api/admin/festas/[festaId]/porta/resumo", async function GET(request: NextRequest, ctx: { params: Promise<{ festaId: string }> }) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarResumoDaPorta(idFesta.parse((await ctx.params).festaId), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});
