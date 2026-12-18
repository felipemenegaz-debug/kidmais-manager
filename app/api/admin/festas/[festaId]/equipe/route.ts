import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { comandarEquipe, consultarEquipeDaFesta, equipeLigada } from '@/lib/equipe/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ festaId: string }> };
const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Equipe da festa (M02-F1): vagas, titulares, histórico e previsto (valores só para a Gestão). Desligada = 404. */
export const GET = rota("/api/admin/festas/[festaId]/equipe", async function GET(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await consultarEquipeDaFesta(festaId, contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Comandos da equipe: criar/editar/encerrar vaga, designar ou trocar titular, remover titular, confirmar valor, revisar turno. */
export const POST = rota("/api/admin/festas/[festaId]/equipe", async function POST(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await comandarEquipe(festaId, await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
