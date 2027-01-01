import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { comandarConferencia, consultarConferencia } from '@/lib/porta/conferencia';
import { portaLigada } from '@/lib/porta/service';
import { contexto, desligada, json } from '@/lib/equipe/http';
import { respostaDaPorta } from '@/lib/porta/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ festaId: string }> };
const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Conferência da contagem (190), só para a Gestão: aqui aparece valor. Desligada = 404. */
export const GET = rota("/api/admin/festas/[festaId]/porta/conferencia", async function GET(request: NextRequest, ctx: Params) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarConferencia(idFesta.parse((await ctx.params).festaId), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});

/** Cobrar os convidados a mais, fechar sem cobrar ou cancelar a decisão. Repetir o mesmo id não cria outra cobrança. */
export const POST = rota("/api/admin/festas/[festaId]/porta/conferencia", async function POST(request: NextRequest, ctx: Params) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarConferencia(idFesta.parse((await ctx.params).festaId), await request.json(), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});
