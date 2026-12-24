import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { consultarRemocao, removerDados } from '@/lib/equipe/remocao-dados';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ prestadorId: string }> };

/** O que a remoção vai fazer, para a Gestão conferir antes (D-EF-8). Não muda nada. */
export const GET = rota("/api/admin/equipe/prestadores/[prestadorId]/remover-dados", async function GET(request: NextRequest, { params }: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarRemocao((await params).prestadorId, contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Remove os dados do profissional a pedido dele. Só a Gestão; não tem volta. */
export const POST = rota("/api/admin/equipe/prestadores/[prestadorId]/remover-dados", async function POST(request: NextRequest, { params }: Params) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await removerDados((await params).prestadorId, await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
