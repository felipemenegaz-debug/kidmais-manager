import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { comandarPorta, consultarPorta, portaLigada } from '@/lib/porta/service';
import { contexto, desligada, json } from '@/lib/equipe/http';
import { respostaDaPorta } from '@/lib/porta/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ festaId: string }> };
const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Porta da festa (187): convidados, chegadas e contagem, sem nenhum valor. Desligada = 404. */
export const GET = rota("/api/admin/festas/[festaId]/porta", async function GET(request: NextRequest, ctx: Params) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarPorta(idFesta.parse((await ctx.params).festaId), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});

/** Marcar chegada, desfazer ou confirmar quem não paga nesta festa. Repetir o mesmo id não grava de novo. */
export const POST = rota("/api/admin/festas/[festaId]/porta", async function POST(request: NextRequest, ctx: Params) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarPorta(idFesta.parse((await ctx.params).festaId), await request.json(), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});
