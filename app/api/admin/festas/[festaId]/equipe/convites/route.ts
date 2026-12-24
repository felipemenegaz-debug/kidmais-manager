import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { comandarConvites, consultarConvitesDaFesta } from '@/lib/equipe/convites';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ festaId: string }> };
const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Reservas e convites da equipe (M02-F2): por vaga, situação, reservas, convite e histórico (valores só para a Gestão). */
export const GET = rota("/api/admin/festas/[festaId]/equipe/convites", async function GET(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await consultarConvitesDaFesta(festaId, contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Comandos: reservas (adicionar, reordenar, remover, aprovar), convite (criar, gerar link novo, revogar). Não envia mensagem. */
export const POST = rota("/api/admin/festas/[festaId]/equipe/convites", async function POST(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await comandarConvites(festaId, await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
