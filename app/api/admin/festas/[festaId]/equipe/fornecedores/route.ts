import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { comandarFornecimentoDaFesta, consultarFornecedoresDaFesta } from '@/lib/fornecedores/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ festaId: string }> };
const idFesta = z.string().uuid().transform(v => v.toLowerCase());

/** Fornecedores da festa (M02-F6): o que cada um fornece, situação, histórico e valor combinado (só a Gestão). Desligada = 404. */
export const GET = rota("/api/admin/festas/[festaId]/equipe/fornecedores", async function GET(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await consultarFornecedoresDaFesta(festaId, contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Vincula fornecedor à festa ou edita o item (situação, observação e, só a Gestão, valor). Sem exclusão: cancelar é a situação. */
export const POST = rota("/api/admin/festas/[festaId]/equipe/fornecedores", async function POST(request: NextRequest, ctx: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const festaId = idFesta.parse((await ctx.params).festaId);
    return json({ ok: true, data: await comandarFornecimentoDaFesta(festaId, await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
