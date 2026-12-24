import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { consultarRegra, consultarRegras, salvarRegra } from '@/lib/equipe/regra.service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Regra de equipe por pacote (M02-F1c.1). Sem ?pacoteId: pacotes vigentes e a situação da regra; com: a regra do pacote. */
export const GET = rota("/api/admin/equipe/regras", async function GET(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const pacoteId = request.nextUrl.searchParams.get('pacoteId');
    return json({ ok: true, data: pacoteId ? await consultarRegra(pacoteId, contexto(request)) : await consultarRegras(contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Grava a regra inteira do pacote (só a Gestão), exigindo a revisão que a tela viu. */
export const POST = rota("/api/admin/equipe/regras", async function POST(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await salvarRegra(await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
